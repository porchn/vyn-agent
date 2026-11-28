// Bisect the JSX return block of a .tsx file by keeping one section at a time.
const fs = require("fs");
const path = require("path");
const ts = require("D:/Github/thai-agentic/desktop/node_modules/typescript");

const target = process.argv[2];
const dir = path.dirname(target);
const out = path.join(dir, "__scratch.tsx");
const src = fs.readFileSync(target, "utf8");
const L = src.split(/\r?\n/);

function check(name, text) {
  fs.writeFileSync(out, text, "utf8");
  const prog = ts.createProgram([out], {
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    skipLibCheck: true,
    noEmit: true,
    strict: true,
    types: ["vite/client"],
  });
  const d = ts
    .getPreEmitDiagnostics(prog)
    .filter((x) => x.file && x.file.fileName.includes("__scratch"));
  const msg = d.length
    ? d
        .map((x) => {
          const p = x.file.getLineAndCharacterOfPosition(x.start);
          return `TS${x.code} @${p.line + 1}:${p.character} ${ts.flattenDiagnosticMessageText(x.messageText, " ")}`;
        })
        .join(" | ")
    : "OK";
  console.log(name + " => " + msg);
  return d.length === 0;
}

const retIdx = L.findIndex((l) => l.trim() === "return (");
const head = L.slice(0, retIdx).join("\n");

// find top-level sections inside the return (6-space indent, opening tag)
const sections = [];
for (let i = retIdx + 2; i < L.length; i++) {
  if (/^ {6}<[a-zA-Z]/.test(L[i])) sections.push(i);
}
console.log("sections at lines:", sections.map((s) => s + 1).join(", "));

for (const s of sections) {
  // find matching close by counting < and > at 6-space indent
  let end = s;
  for (let i = s; i < L.length; i++) {
    if (/^ {4}<\//.test(L[i])) {
      end = i;
      break;
    }
    if (L[i] === "  );") {
      end = i - 1;
      break;
    }
  }
  const frag = "  return (\n    <>\n" + L.slice(s, end + 1).join("\n") + "\n    </>\n  );\n}\n";
  check(`section@${s + 1} ${L[s].trim().slice(0, 30)}`, head + "\n" + frag);
}
