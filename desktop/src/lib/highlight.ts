/**
 * Zero-dependency syntax highlighter.
 *
 * - one single left-to-right pass per language family (no per-char regex storms)
 * - every plain text chunk is HTML-escaped before it is wrapped in a token span
 * - only these token classes exist: tok-comment tok-string tok-number tok-keyword
 *   tok-builtin tok-function tok-type tok-constant tok-operator tok-punct tok-tag
 *   tok-attr tok-property tok-heading tok-bold tok-link tok-list
 * - results are cached by (lang, source) so typing does not re-highlight the file
 */

export type Lang =
  | "js"
  | "ts"
  | "json"
  | "md"
  | "css"
  | "html"
  | "rust"
  | "python"
  | "shell"
  | "yaml"
  | "text";

/* ------------------------------------------------------------------ *
 * language detection
 * ------------------------------------------------------------------ */

const EXT_LANG: Record<string, Lang> = {
  js: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  ts: "ts",
  tsx: "ts",
  json: "json",
  md: "md",
  markdown: "md",
  mdx: "md",
  css: "css",
  html: "html",
  xml: "html",
  svg: "html",
  vue: "html",
  rs: "rust",
  py: "python",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  yml: "yaml",
  yaml: "yaml",
};

/** Guess the language of a file from its extension. */
export function detectLang(path: string): Lang {
  const file = path.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = file.lastIndexOf(".");
  if (dot <= 0 || dot === file.length - 1) return "text";
  return EXT_LANG[file.slice(dot + 1).toLowerCase()] ?? "text";
}

/* ------------------------------------------------------------------ *
 * primitives
 * ------------------------------------------------------------------ */

interface Tok {
  /** raw source text of the token */
  t: string;
  /** token class, "" means plain text */
  c: string;
}

const HTML_ESC: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => HTML_ESC[c]);
}

function isWs(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v";
}

function isDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

function isHex(c: string): boolean {
  return isDigit(c) || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
}

function isIdentStart(c: string): boolean {
  if (!c) return false;
  const k = c.charCodeAt(0);
  return (
    (k >= 97 && k <= 122) ||
    (k >= 65 && k <= 90) ||
    c === "_" ||
    c === "$" ||
    k > 127
  );
}

function isIdentPart(c: string): boolean {
  if (!c) return false;
  const k = c.charCodeAt(0);
  return isIdentStart(c) || (k >= 48 && k <= 57);
}

function isUpper(c: string): boolean {
  return c >= "A" && c <= "Z";
}

/** index right after the closing quote (or end of input) */
function scanQuoted(s: string, i: number, quote: string): number {
  const n = s.length;
  let j = i + 1;
  while (j < n) {
    const c = s[j];
    if (c === "\\") {
      j += 2;
      continue;
    }
    if (c === quote) return j + 1;
    j++;
  }
  return n;
}

/** index right after a triple quoted block */
function scanTriple(s: string, i: number, quote: string): number {
  const close = quote + quote + quote;
  const idx = s.indexOf(close, i + 3);
  return idx === -1 ? s.length : idx + 3;
}

/** index right after a rust raw string (r"..", r#".."#, ...), -1 when not one */
function scanRustRaw(s: string, i: number): number {
  let j = i + 1;
  let hashes = 0;
  while (s[j] === "#") {
    hashes++;
    j++;
  }
  if (s[j] !== '"') return -1;
  const close = '"' + "#".repeat(hashes);
  const idx = s.indexOf(close, j + 1);
  return idx === -1 ? s.length : idx + close.length;
}

/** index right after a number literal */
function scanNumber(s: string, i: number): number {
  const n = s.length;
  let j = i;
  if (s[j] === "-" || s[j] === "+") j++;
  if (s[j] === "0" && (s[j + 1] === "x" || s[j + 1] === "X")) {
    j += 2;
    while (j < n && (isHex(s[j]) || s[j] === "_")) j++;
    return j;
  }
  if (s[j] === "0" && (s[j + 1] === "b" || s[j + 1] === "B")) {
    j += 2;
    while (j < n && (s[j] === "0" || s[j] === "1" || s[j] === "_")) j++;
    return j;
  }
  if (s[j] === "0" && (s[j + 1] === "o" || s[j + 1] === "O")) {
    j += 2;
    while (j < n && ((s[j] >= "0" && s[j] <= "7") || s[j] === "_")) j++;
    return j;
  }
  while (j < n && (isDigit(s[j]) || s[j] === "_")) j++;
  if (s[j] === ".") {
    j++;
    while (j < n && (isDigit(s[j]) || s[j] === "_")) j++;
  }
  if (s[j] === "e" || s[j] === "E") {
    let k = j + 1;
    if (s[k] === "+" || s[k] === "-") k++;
    if (isDigit(s[k])) {
      j = k;
      while (j < n && isDigit(s[j])) j++;
    }
  }
  return j;
}

/* ------------------------------------------------------------------ *
 * word tables
 * ------------------------------------------------------------------ */

const JS_KEYWORDS = new Set(
  (
    "break case catch class const continue debugger default delete do else export extends " +
    "finally for function if import in instanceof let new return super switch this throw try " +
    "typeof var void while with yield async await of static as from get set"
  ).split(" ")
);

const TS_EXTRA = new Set(
  (
    "interface type enum implements declare namespace module abstract public private " +
    "protected readonly satisfies keyof infer is asserts override accessor"
  ).split(" ")
);

const TS_TYPES = new Set(
  (
    "string number boolean any unknown never void object symbol bigint Array Record Partial " +
    "Required Readonly Pick Omit Exclude Extract ReturnType Parameters Awaited"
  ).split(" ")
);

const JS_CONSTANTS = new Set(
  "true false null undefined NaN Infinity".split(" ")
);

const JS_BUILTINS = new Set(
  (
    "console window document globalThis Math JSON Object Array String Number Boolean Promise " +
    "Map Set WeakMap WeakSet Symbol BigInt parseInt parseFloat isNaN isFinite require module " +
    "exports process Buffer fetch localStorage sessionStorage structuredClone queueMicrotask"
  ).split(" ")
);

const RUST_KEYWORDS = new Set(
  (
    "as async await break const continue crate dyn else enum extern fn for if impl in let loop " +
    "match mod move mut pub ref return self static struct super trait type unsafe use where " +
    "while box macro"
  ).split(" ")
);

const RUST_CONSTANTS = new Set("true false None Some Ok Err".split(" "));

const RUST_BUILTINS = new Set(
  (
    "println print format vec panic assert assert_eq assert_ne write writeln dbg todo " +
    "unimplemented include_str include_bytes matches unreachable drop size_of"
  ).split(" ")
);

const RUST_TYPES = new Set(
  (
    "bool char str String Vec Option Result Box Rc Arc RefCell Cell Mutex HashMap HashSet " +
    "BTreeMap VecDeque i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 usize isize f32 f64 Self"
  ).split(" ")
);

const PY_KEYWORDS = new Set(
  (
    "and as assert async await break class continue def del elif else except finally for from " +
    "global if import in is lambda nonlocal not or pass raise return try while with yield match case"
  ).split(" ")
);

const PY_CONSTANTS = new Set("True False None NotImplemented Ellipsis".split(" "));

const PY_BUILTINS = new Set(
  (
    "print len range str int float bool list dict set tuple open type isinstance super " +
    "enumerate zip map filter sum min max abs any all round sorted reversed hasattr getattr " +
    "setattr repr format vars dir id hash iter next bytes bytearray frozenset property"
  ).split(" ")
);

const PY_PREFIX = new Set(
  "r b f u rb br fr rf rb".split(" ")
);

const SH_KEYWORDS = new Set(
  (
    "if then else elif fi for while until do done case esac in function select time coproc " +
    "return break continue local export readonly declare eval exec exit set unset trap shift " +
    "source alias"
  ).split(" ")
);

const SH_BUILTINS = new Set(
  (
    "echo cd pwd ls cp mv rm mkdir rmdir touch cat grep sed awk find sort uniq head tail wc " +
    "xargs tee tar gzip curl wget git npm npx pnpm yarn node deno bun python pip cargo rustc " +
    "go docker kubectl make cmake chmod chown ps kill df du env printf read test sleep date jq"
  ).split(" ")
);

const YAML_CONST = new Set(
  "true false null yes no on off".split(" ")
);

const CSS_VALUE_WORDS = new Set(
  (
    "none auto inherit initial unset revert solid block flex grid inline inline-block " +
    "absolute relative fixed sticky hidden visible center left right top bottom bold normal " +
    "pointer transparent currentcolor uppercase lowercase"
  ).split(" ")
);

/* ------------------------------------------------------------------ *
 * C-like languages (js / ts / rust)
 * ------------------------------------------------------------------ */

interface LangSpec {
  kw: Set<string>;
  konst: Set<string>;
  types: Set<string>;
  builtins: Set<string>;
  /** line comment prefixes */
  line: string[];
  block: boolean;
  /** backtick template literals */
  tick: boolean;
  /** hash line comments (rust) */
  hash: boolean;
  rust: boolean;
}

const JS_SPEC: LangSpec = {
  kw: JS_KEYWORDS,
  konst: JS_CONSTANTS,
  types: new Set<string>(),
  builtins: JS_BUILTINS,
  line: ["//"],
  block: true,
  tick: true,
  hash: false,
  rust: false,
};

const TS_SPEC: LangSpec = {
  kw: new Set([...JS_KEYWORDS, ...TS_EXTRA]),
  konst: JS_CONSTANTS,
  types: TS_TYPES,
  builtins: JS_BUILTINS,
  line: ["//"],
  block: true,
  tick: true,
  hash: false,
  rust: false,
};

const RUST_SPEC: LangSpec = {
  kw: RUST_KEYWORDS,
  konst: RUST_CONSTANTS,
  types: RUST_TYPES,
  builtins: RUST_BUILTINS,
  line: ["//"],
  block: true,
  tick: false,
  hash: true,
  rust: true,
};

const OPER_CHARS = "<>=!+-*/%&|^~?:.";

function tokenizeCLike(code: string, spec: LangSpec): Tok[] {
  const out: Tok[] = [];
  const n = code.length;
  let i = 0;

  while (i < n) {
    const c = code[i];

    if (isWs(c)) {
      const s = i;
      while (i < n && isWs(code[i])) i++;
      out.push({ t: code.slice(s, i), c: "" });
      continue;
    }

    // ---- comments
    let matched = false;
    for (const p of spec.line) {
      if (code.startsWith(p, i)) {
        const s = i;
        while (i < n && code[i] !== "\n") i++;
        out.push({ t: code.slice(s, i), c: "tok-comment" });
        matched = true;
        break;
      }
    }
    if (matched) continue;

    if (spec.block && c === "/" && code[i + 1] === "*") {
      const s = i;
      const end = code.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
      out.push({ t: code.slice(s, i), c: "tok-comment" });
      continue;
    }

    if (spec.hash && c === "#") {
      // rust attribute (#![...] / #[...]) vs rust comment
      if (code[i + 1] === "[" || (code[i + 1] === "!" && code[i + 2] === "[")) {
        const s = i;
        i++;
        while (i < n && code[i] !== "]") i++;
        if (i < n) i++;
        out.push({ t: code.slice(s, i), c: "tok-builtin" });
        continue;
      }
      const s = i;
      while (i < n && code[i] !== "\n") i++;
      out.push({ t: code.slice(s, i), c: "tok-comment" });
      continue;
    }

    // ---- strings
    if (c === '"' || c === "'") {
      if (spec.rust && c === "'") {
        const close = code.indexOf("'", i + 1);
        const isChar =
          close !== -1 && close - i <= 6 && !code.slice(i, close).includes("\n");
        if (!isChar) {
          // lifetime: 'a
          const s = i;
          i++;
          while (i < n && isIdentPart(code[i])) i++;
          out.push({ t: code.slice(s, i), c: "tok-type" });
          continue;
        }
      }
      const s = i;
      i = scanQuoted(code, i, c);
      out.push({ t: code.slice(s, i), c: "tok-string" });
      continue;
    }

    if (spec.tick && c === "`") {
      const s = i;
      i = scanQuoted(code, i, "`");
      out.push({ t: code.slice(s, i), c: "tok-string" });
      continue;
    }

    if (spec.rust && c === "r") {
      const end = scanRustRaw(code, i);
      if (end !== -1) {
        out.push({ t: code.slice(i, end), c: "tok-string" });
        i = end;
        continue;
      }
    }

    // ---- numbers
    if (isDigit(c) || (c === "." && isDigit(code[i + 1] || ""))) {
      const s = i;
      i = scanNumber(code, i);
      out.push({ t: code.slice(s, i), c: "tok-number" });
      continue;
    }

    // ---- identifiers
    if (isIdentStart(c)) {
      const s = i;
      while (i < n && isIdentPart(code[i])) i++;
      const word = code.slice(s, i);
      let cls = "";
      if (spec.kw.has(word)) cls = "tok-keyword";
      else if (spec.konst.has(word)) cls = "tok-constant";
      else if (spec.types.has(word)) cls = "tok-type";
      else if (spec.builtins.has(word)) cls = "tok-builtin";
      else {
        let j = i;
        while (j < n && isWs(code[j])) j++;
        if (code[j] === "(") cls = "tok-function";
        else if (spec.rust && code[j] === "!") cls = "tok-builtin";
        else if (isUpper(word[0])) cls = "tok-type";
      }
      out.push({ t: word, c: cls });
      continue;
    }

    // ---- punctuation and operators
    if ("{}[]();,".indexOf(c) !== -1) {
      out.push({ t: c, c: "tok-punct" });
      i++;
      continue;
    }
    if (OPER_CHARS.indexOf(c) !== -1) {
      const s = i;
      i++;
      while (i < n && i - s < 3 && OPER_CHARS.indexOf(code[i]) !== -1) i++;
      out.push({ t: code.slice(s, i), c: "tok-operator" });
      continue;
    }

    out.push({ t: c, c: "" });
    i++;
  }

  return out;
}

/* ------------------------------------------------------------------ *
 * json
 * ------------------------------------------------------------------ */

function tokenizeJson(code: string): Tok[] {
  const out: Tok[] = [];
  const n = code.length;
  let i = 0;
  while (i < n) {
    const c = code[i];
    if (isWs(c)) {
      const s = i;
      while (i < n && isWs(code[i])) i++;
      out.push({ t: code.slice(s, i), c: "" });
      continue;
    }
    if (c === '"') {
      const s = i;
      i = scanQuoted(code, i, '"');
      let j = i;
      while (j < n && isWs(code[j])) j++;
      const isKey = j < n && code[j] === ":";
      out.push({ t: code.slice(s, i), c: isKey ? "tok-property" : "tok-string" });
      continue;
    }
    if (isDigit(c) || ((c === "-" || c === "+") && isDigit(code[i + 1] || ""))) {
      const s = i;
      i = scanNumber(code, i);
      out.push({ t: code.slice(s, i), c: "tok-number" });
      continue;
    }
    if (isIdentStart(c)) {
      const s = i;
      while (i < n && isIdentPart(code[i])) i++;
      const w = code.slice(s, i);
      const cls = w === "true" || w === "false" || w === "null" ? "tok-constant" : "";
      out.push({ t: w, c: cls });
      continue;
    }
    out.push({ t: c, c: "tok-punct" });
    i++;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * css
 * ------------------------------------------------------------------ */

function tokenizeCss(code: string): Tok[] {
  const out: Tok[] = [];
  const n = code.length;
  let i = 0;
  let inBlock = false;
  let inValue = false;

  while (i < n) {
    const c = code[i];

    if (isWs(c)) {
      const s = i;
      while (i < n && isWs(code[i])) i++;
      out.push({ t: code.slice(s, i), c: "" });
      continue;
    }
    if (c === "/" && code[i + 1] === "*") {
      const s = i;
      const end = code.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
      out.push({ t: code.slice(s, i), c: "tok-comment" });
      continue;
    }
    if (c === '"' || c === "'") {
      const s = i;
      i = scanQuoted(code, i, c);
      out.push({ t: code.slice(s, i), c: "tok-string" });
      continue;
    }
    if (c === "{") {
      inBlock = true;
      inValue = false;
      out.push({ t: c, c: "tok-punct" });
      i++;
      continue;
    }
    if (c === "}") {
      inBlock = false;
      inValue = false;
      out.push({ t: c, c: "tok-punct" });
      i++;
      continue;
    }
    if (c === ":") {
      inValue = true;
      out.push({ t: c, c: "tok-punct" });
      i++;
      continue;
    }
    if (c === ";") {
      inValue = false;
      out.push({ t: c, c: "tok-punct" });
      i++;
      continue;
    }
    if (c === "@") {
      const s = i;
      i++;
      while (i < n && (isIdentPart(code[i]) || code[i] === "-")) i++;
      out.push({ t: code.slice(s, i), c: "tok-keyword" });
      continue;
    }
    if (c === "#" && isHex(code[i + 1] || "")) {
      const s = i;
      i++;
      while (i < n && (isHex(code[i]) || code[i] === "#")) i++;
      out.push({ t: code.slice(s, i), c: "tok-number" });
      continue;
    }
    if (
      isDigit(c) ||
      (c === "." && isDigit(code[i + 1] || "")) ||
      ((c === "-" || c === "+") && isDigit(code[i + 1] || ""))
    ) {
      const s = i;
      i = scanNumber(code, i);
      while (i < n && /[a-z%]/i.test(code[i])) i++;
      out.push({ t: code.slice(s, i), c: "tok-number" });
      continue;
    }
    if (isIdentStart(c) || c === "-") {
      const s = i;
      while (i < n && (isIdentPart(code[i]) || code[i] === "-")) i++;
      const word = code.slice(s, i);
      let cls = "";
      if (inBlock) {
        if (!inValue) cls = "tok-property";
        else {
          let j = i;
          while (j < n && isWs(code[j])) j++;
          if (code[j] === "(") cls = "tok-function";
          else if (CSS_VALUE_WORDS.has(word.toLowerCase())) cls = "tok-keyword";
        }
      }
      out.push({ t: word, c: cls });
      continue;
    }
    if (c === "!") {
      const s = i;
      i++;
      while (i < n && isIdentPart(code[i])) i++;
      out.push({ t: code.slice(s, i), c: "tok-keyword" });
      continue;
    }
    out.push({ t: c, c: "tok-punct" });
    i++;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * html (script/style bodies are highlighted too)
 * ------------------------------------------------------------------ */

function tokenizeHtml(code: string): Tok[] {
  const out: Tok[] = [];
  const n = code.length;
  let i = 0;

  while (i < n) {
    if (code[i] !== "<") {
      const s = i;
      while (i < n && code[i] !== "<") i++;
      out.push({ t: code.slice(s, i), c: "" });
      continue;
    }
    if (code.startsWith("<!--", i)) {
      const end = code.indexOf("-->", i + 4);
      const stop = end === -1 ? n : end + 3;
      out.push({ t: code.slice(i, stop), c: "tok-comment" });
      i = stop;
      continue;
    }
    if (code.startsWith("<!", i) || code.startsWith("<?", i)) {
      const end = code.indexOf(">", i);
      const stop = end === -1 ? n : end + 1;
      out.push({ t: code.slice(i, stop), c: "tok-comment" });
      i = stop;
      continue;
    }

    // opening tag
    out.push({ t: "<", c: "tok-punct" });
    i++;
    if (code[i] === "/") {
      out.push({ t: "/", c: "tok-punct" });
      i++;
    }
    const nameStart = i;
    while (i < n && (isIdentPart(code[i]) || code[i] === "-" || code[i] === ":")) i++;
    const tagName = code.slice(nameStart, i);
    out.push({ t: tagName, c: "tok-tag" });

    let selfClosed = false;
    let closed = false;
    while (i < n && !closed) {
      const gapStart = i;
      while (i < n && isWs(code[i])) i++;
      if (i > gapStart) out.push({ t: code.slice(gapStart, i), c: "" });
      if (i >= n) break;
      if (code[i] === ">") {
        out.push({ t: ">", c: "tok-punct" });
        i++;
        closed = true;
        break;
      }
      if (code[i] === "/" && code[i + 1] === ">") {
        out.push({ t: "/>", c: "tok-punct" });
        i += 2;
        selfClosed = true;
        closed = true;
        break;
      }
      if (code[i] === "/") {
        out.push({ t: "/", c: "tok-punct" });
        i++;
        continue;
      }
      const attrStart = i;
      while (
        i < n &&
        !isWs(code[i]) &&
        code[i] !== "=" &&
        code[i] !== ">" &&
        code[i] !== "/"
      ) {
        i++;
      }
      if (i === attrStart) {
        out.push({ t: code[i], c: "tok-punct" });
        i++;
        continue;
      }
      out.push({ t: code.slice(attrStart, i), c: "tok-attr" });
      let j = i;
      const preEq = j;
      while (j < n && isWs(code[j])) j++;
      if (code[j] === "=") {
        if (j > preEq) out.push({ t: code.slice(preEq, j), c: "" });
        out.push({ t: "=", c: "tok-punct" });
        j++;
        const postEq = j;
        while (j < n && isWs(code[j])) j++;
        if (j > postEq) out.push({ t: code.slice(postEq, j), c: "" });
        if (code[j] === '"' || code[j] === "'") {
          const q = code[j];
          const vStart = j;
          j++;
          while (j < n && code[j] !== q) j++;
          j = Math.min(j + 1, n);
          out.push({ t: code.slice(vStart, j), c: "tok-string" });
          i = j;
        } else {
          const vStart = j;
          while (j < n && !isWs(code[j]) && code[j] !== ">" && code[j] !== "/") j++;
          out.push({ t: code.slice(vStart, j), c: "tok-string" });
          i = j;
        }
      }
    }

    // embedded script / style
    const lower = tagName.toLowerCase();
    if (!selfClosed && (lower === "script" || lower === "style")) {
      const closeIdx = indexOfCI(code, "</" + lower, i);
      const stop = closeIdx === -1 ? n : closeIdx;
      const inner = code.slice(i, stop);
      if (inner) {
        const sub = lower === "script" ? tokenizeCLike(inner, JS_SPEC) : tokenizeCss(inner);
        for (const t of sub) out.push(t);
      }
      i = stop;
    }
  }
  return out;
}

/** case insensitive indexOf */
function indexOfCI(hay: string, needle: string, from: number): number {
  const h = hay.toLowerCase();
  const n = needle.toLowerCase();
  return h.indexOf(n, from);
}

/* ------------------------------------------------------------------ *
 * python
 * ------------------------------------------------------------------ */

function tokenizePython(code: string): Tok[] {
  const out: Tok[] = [];
  const n = code.length;
  let i = 0;
  let decorator = false;

  while (i < n) {
    const c = code[i];

    if (isWs(c)) {
      const s = i;
      while (i < n && isWs(code[i])) i++;
      out.push({ t: code.slice(s, i), c: "" });
      continue;
    }
    if (c === "#") {
      const s = i;
      while (i < n && code[i] !== "\n") i++;
      out.push({ t: code.slice(s, i), c: "tok-comment" });
      continue;
    }
    if (c === "@" && isIdentStart(code[i + 1] || "")) {
      out.push({ t: "@", c: "tok-operator" });
      i++;
      decorator = true;
      continue;
    }
    if (isIdentStart(c)) {
      const s = i;
      while (i < n && isIdentPart(code[i])) i++;
      const word = code.slice(s, i);
      const q = code[i];
      if ((q === '"' || q === "'") && PY_PREFIX.has(word.toLowerCase())) {
        if (code.startsWith(q + q + q, i)) i = scanTriple(code, i, q);
        else i = scanQuoted(code, i, q);
        out.push({ t: code.slice(s, i), c: "tok-string" });
        continue;
      }
      let cls = "";
      if (decorator) {
        cls = "tok-function";
        decorator = false;
      } else if (PY_KEYWORDS.has(word)) cls = "tok-keyword";
      else if (PY_CONSTANTS.has(word)) cls = "tok-constant";
      else if (PY_BUILTINS.has(word)) cls = "tok-builtin";
      else {
        let j = i;
        while (j < n && isWs(code[j])) j++;
        if (code[j] === "(") cls = "tok-function";
        else if (isUpper(word[0])) cls = "tok-type";
      }
      out.push({ t: word, c: cls });
      continue;
    }
    if (c === '"' || c === "'") {
      const s = i;
      if (code.startsWith(c + c + c, i)) i = scanTriple(code, i, c);
      else i = scanQuoted(code, i, c);
      out.push({ t: code.slice(s, i), c: "tok-string" });
      continue;
    }
    if (isDigit(c)) {
      const s = i;
      i = scanNumber(code, i);
      out.push({ t: code.slice(s, i), c: "tok-number" });
      continue;
    }
    if ("{}[]();,".indexOf(c) !== -1) {
      out.push({ t: c, c: "tok-punct" });
      i++;
      continue;
    }
    if (OPER_CHARS.indexOf(c) !== -1) {
      const s = i;
      i++;
      while (i < n && i - s < 3 && OPER_CHARS.indexOf(code[i]) !== -1) i++;
      out.push({ t: code.slice(s, i), c: "tok-operator" });
      continue;
    }
    out.push({ t: c, c: "" });
    i++;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * shell
 * ------------------------------------------------------------------ */

function tokenizeShell(code: string): Tok[] {
  const out: Tok[] = [];
  const n = code.length;
  let i = 0;

  while (i < n) {
    const c = code[i];

    if (isWs(c)) {
      const s = i;
      while (i < n && isWs(code[i])) i++;
      out.push({ t: code.slice(s, i), c: "" });
      continue;
    }
    if (c === "#") {
      const s = i;
      while (i < n && code[i] !== "\n") i++;
      out.push({ t: code.slice(s, i), c: "tok-comment" });
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const s = i;
      i = scanQuoted(code, i, c);
      out.push({ t: code.slice(s, i), c: "tok-string" });
      continue;
    }
    if (c === "$") {
      const s = i;
      i++;
      if (code[i] === "{") {
        while (i < n && code[i] !== "}") i++;
        if (i < n) i++;
      } else if (code[i] === "(") {
        while (i < n && code[i] !== ")") i++;
        if (i < n) i++;
      } else {
        while (i < n && isIdentPart(code[i])) i++;
      }
      out.push({ t: code.slice(s, i), c: "tok-constant" });
      continue;
    }
    if (isIdentStart(c)) {
      const s = i;
      while (i < n && isIdentPart(code[i])) i++;
      const w = code.slice(s, i);
      let cls = "";
      if (SH_KEYWORDS.has(w)) cls = "tok-keyword";
      else if (SH_BUILTINS.has(w)) cls = "tok-builtin";
      out.push({ t: w, c: cls });
      continue;
    }
    if (c === "-" && isIdentStart(code[i + 1] || "")) {
      const s = i;
      i++;
      while (i < n && isIdentPart(code[i])) i++;
      out.push({ t: code.slice(s, i), c: "tok-attr" });
      continue;
    }
    if (isDigit(c)) {
      const s = i;
      i = scanNumber(code, i);
      out.push({ t: code.slice(s, i), c: "tok-number" });
      continue;
    }
    out.push({ t: c, c: "tok-punct" });
    i++;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * yaml
 * ------------------------------------------------------------------ */

function yamlCommentIndex(s: string): number {
  let q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) q = "";
      continue;
    }
    if (c === '"' || c === "'") {
      q = c;
      continue;
    }
    if (c === "#" && (i === 0 || isWs(s[i - 1]))) return i;
  }
  return -1;
}

/** index of the ":" that separates a mapping key from its value, -1 when none */
function yamlKeyColon(s: string): number {
  let q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) q = "";
      continue;
    }
    if (c === '"' || c === "'") {
      q = c;
      continue;
    }
    if (c === "#" && (i === 0 || isWs(s[i - 1]))) return -1;
    if (c === ":" && (i + 1 >= s.length || isWs(s[i + 1]))) return i;
  }
  return -1;
}

function pushScalar(out: Tok[], s: string): void {
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'") {
      const start = i;
      i++;
      while (i < s.length && s[i] !== c) i++;
      i = Math.min(i + 1, s.length);
      out.push({ t: s.slice(start, i), c: "tok-string" });
      continue;
    }
    if (
      isDigit(c) ||
      (c === "." && isDigit(s[i + 1] || "")) ||
      ((c === "-" || c === "+") && isDigit(s[i + 1] || ""))
    ) {
      const start = i;
      i = scanNumber(s, i);
      out.push({ t: s.slice(start, i), c: "tok-number" });
      continue;
    }
    if (c === "&" || c === "*") {
      const start = i;
      i++;
      while (i < s.length && isIdentPart(s[i])) i++;
      out.push({ t: s.slice(start, i), c: "tok-constant" });
      continue;
    }
    if (isIdentStart(c)) {
      const start = i;
      while (i < s.length && isIdentPart(s[i])) i++;
      const w = s.slice(start, i);
      out.push({ t: w, c: YAML_CONST.has(w.toLowerCase()) ? "tok-constant" : "" });
      continue;
    }
    out.push({ t: c, c: "" });
    i++;
  }
}

function tokenizeYaml(code: string): Tok[] {
  const out: Tok[] = [];
  const lines = code.split("\n");

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const cut = yamlCommentIndex(line);
    const body = cut === -1 ? line : line.slice(0, cut);
    const comment = cut === -1 ? "" : line.slice(cut);

    const indent = /^\s*/.exec(body)![0];
    let rest = body.slice(indent.length);
    out.push({ t: indent, c: "" });

    if (rest.startsWith("- ") || rest === "-") {
      out.push({ t: "-", c: "tok-list" });
      rest = rest.slice(1);
      const gap = /^[ \t]+/.exec(rest);
      if (gap) {
        out.push({ t: gap[0], c: "" });
        rest = rest.slice(gap[0].length);
      }
    }

    const colon = yamlKeyColon(rest);
    if (colon !== -1) {
      const head = rest.slice(0, colon);
      const key = head.replace(/\s+$/, "");
      const gap = head.slice(key.length);
      out.push({ t: key, c: "tok-property" });
      if (gap) out.push({ t: gap, c: "" });
      out.push({ t: ":", c: "tok-punct" });
      pushScalar(out, rest.slice(colon + 1));
    } else {
      pushScalar(out, rest);
    }

    if (comment) out.push({ t: comment, c: "tok-comment" });
    if (li < lines.length - 1) out.push({ t: "\n", c: "" });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * markdown
 * ------------------------------------------------------------------ */

function pushInline(out: Tok[], s: string): void {
  let i = 0;
  let buf = "";
  const flush = () => {
    if (buf) {
      out.push({ t: buf, c: "" });
      buf = "";
    }
  };

  while (i < s.length) {
    const c = s[i];

    // inline code
    if (c === "`") {
      const end = s.indexOf("`", i + 1);
      if (end !== -1) {
        flush();
        out.push({ t: s.slice(i, end + 1), c: "tok-string" });
        i = end + 1;
        continue;
      }
    }

    // bold **text** or __text__
    if ((c === "*" || c === "_") && s[i + 1] === c) {
      const marker = c + c;
      const end = s.indexOf(marker, i + 2);
      if (end !== -1) {
        flush();
        out.push({ t: marker, c: "tok-punct" });
        out.push({ t: s.slice(i + 2, end), c: "tok-bold" });
        out.push({ t: marker, c: "tok-punct" });
        i = end + 2;
        continue;
      }
    }

    // italic *text* or _text_
    if (c === "*" || c === "_") {
      const prev = i > 0 ? s[i - 1] : "";
      if (!isIdentPart(prev) && !isWs(s[i + 1] || "")) {
        const end = s.indexOf(c, i + 1);
        if (end !== -1 && end > i + 1) {
          const after = s[end + 1] || "";
          if (!isIdentPart(after) && !s.slice(i + 1, end).includes("\n")) {
            flush();
            out.push({ t: c, c: "tok-punct" });
            out.push({ t: s.slice(i + 1, end), c: "tok-bold" });
            out.push({ t: c, c: "tok-punct" });
            i = end + 1;
            continue;
          }
        }
      }
    }

    // link [text](url)
    if (c === "[") {
      const close = s.indexOf("]", i + 1);
      if (close !== -1 && s[close + 1] === "(") {
        const close2 = s.indexOf(")", close + 2);
        if (close2 !== -1) {
          flush();
          out.push({ t: s.slice(i, close2 + 1), c: "tok-link" });
          i = close2 + 1;
          continue;
        }
      }
    }

    buf += c;
    i++;
  }
  flush();
}

function tokenizeMarkdown(code: string): Tok[] {
  const out: Tok[] = [];
  const lines = code.split("\n");

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const heading = /^(\s{0,3})(#{1,6})(\s+)(.*)$/.exec(line);
    if (heading) {
      out.push({ t: heading[1], c: "" });
      out.push({ t: heading[2], c: "tok-heading" });
      out.push({ t: heading[3], c: "tok-heading" });
      pushInline(out, heading[4]);
    } else {
      const item = /^(\s*)([-*+])(\s+)(.*)$/.exec(line);
      if (item) {
        out.push({ t: item[1], c: "" });
        out.push({ t: item[2], c: "tok-list" });
        out.push({ t: item[3], c: "" });
        pushInline(out, item[4]);
      } else {
        pushInline(out, line);
      }
    }
    if (li < lines.length - 1) out.push({ t: "\n", c: "" });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * dispatch + render + cache
 * ------------------------------------------------------------------ */

function tokenize(code: string, lang: Lang): Tok[] {
  switch (lang) {
    case "js":
      return tokenizeCLike(code, JS_SPEC);
    case "ts":
      return tokenizeCLike(code, TS_SPEC);
    case "rust":
      return tokenizeCLike(code, RUST_SPEC);
    case "json":
      return tokenizeJson(code);
    case "css":
      return tokenizeCss(code);
    case "html":
      return tokenizeHtml(code);
    case "python":
      return tokenizePython(code);
    case "shell":
      return tokenizeShell(code);
    case "yaml":
      return tokenizeYaml(code);
    case "md":
      return tokenizeMarkdown(code);
    default:
      return [{ t: code, c: "" }];
  }
}

function render(toks: Tok[]): string {
  let out = "";
  for (const t of toks) {
    if (t.c) out += '<span class="' + t.c + '">' + esc(t.t) + "</span>";
    else out += esc(t.t);
  }
  return out;
}

const CACHE = new Map<string, string>();
const CACHE_MAX = 48;

/** Highlight `code` and return an HTML string safe to inject into the DOM. */
export function highlight(code: string, lang: Lang): string {
  const key = lang + "\u0000" + code;
  const hit = CACHE.get(key);
  if (hit !== undefined) {
    // refresh LRU position
    CACHE.delete(key);
    CACHE.set(key, hit);
    return hit;
  }
  const html = render(tokenize(code, lang));
  CACHE.set(key, html);
  if (CACHE.size > CACHE_MAX) {
    const oldest = CACHE.keys().next().value;
    if (oldest !== undefined) CACHE.delete(oldest);
  }
  return html;
}
