// ตรวจ parity ระหว่าง Rust ↔ JS (รอบ #12 + #13) — prompt/ข้อความต้องตรงทุกตัวอักษร
// ใช้: node tools/parity-check.mjs
import { readFileSync } from "node:fs";

const ROOT = "D:\\Github\\thai-agentic";
const read = (p) => readFileSync(ROOT + "\\" + p, "utf8").replace(/\r\n/g, "\n");

const rustAffectLlm = read("desktop\\src-tauri\\src\\agent\\affect_llm.rs");
const rustAffect = read("desktop\\src-tauri\\src\\agent\\affect.rs");
const rustPrompt = read("desktop\\src-tauri\\src\\agent\\prompt.rs");
const rustExec = read("desktop\\src-tauri\\src\\agent\\exec.rs");
const rustTools = read("desktop\\src-tauri\\src\\agent\\tools.rs");
const rustState = read("desktop\\src-tauri\\src\\state.rs");
const rustConfig = read("desktop\\src-tauri\\src\\config.rs");
const jsAffectLlm = read("affect-llm.js");
const jsAffect = read("affect.js");
const jsAgent = read("research-agent.js");
const jsServer = read("server.js");

let bad = 0;
const ok = (name) => console.log("OK   " + name);
const fail = (name, detail) => {
  bad++;
  console.log("DIFF " + name + (detail ? "  :: " + detail : ""));
};

// ---------------------------------------------------------------- exact equality
function cmpExact(name, a, b) {
  if (a === b) ok(name + " (" + a.length + " chars)");
  else {
    fail(name);
    const la = a.split("\n");
    const lb = b.split("\n");
    for (let i = 0; i < Math.max(la.length, lb.length); i++) {
      if (la[i] !== lb[i]) {
        console.log("  line " + (i + 1));
        console.log("  rust: " + JSON.stringify(la[i]));
        console.log("  js  : " + JSON.stringify(lb[i]));
      }
    }
  }
}

const rustSys = rustAffectLlm.match(/pub const AFFECT_SYSTEM: &str = r#"([\s\S]*?)"#;/)[1];
const jsSys = jsAffectLlm.match(/const AFFECT_SYSTEM = `([\s\S]*?)`;/)[1];
cmpExact("AFFECT_SYSTEM", rustSys, jsSys);

const rustRe = rustAffect.match(/pub const REFRAMED_TASK: &str = "(.*?)";/s)[1];
const jsRe = jsAffect.match(/const REFRAMED_TASK =\s*"(.*?)";/s)[1];
cmpExact("REFRAMED_TASK", rustRe, jsRe);

// ---------------------------------------------------------------- shared literals
// ข้อความที่ต้องอยู่ในทั้ง 2 ฝั่งเหมือนกันทุกตัวอักษร
const pairs = [
  ["tone_block: no-request", rustAffect, jsAffect, "grounded in the SESSION GOAL & PENDING WORK block below. Do not call tools."],
  ["goal block header", rustAffect, jsAffect, "== SESSION GOAL & PENDING WORK =="],
  ["goal block: pending none", rustAffect, jsAffect, "- Pending: (none)"],
  ["goal block: status done", rustAffect, jsAffect, "เสร็จแล้ว"],
  ["goal block: status pending", rustAffect, jsAffect, "ยังไม่เสร็จ"],
  [
    "goal block: instruction",
    rustAffect,
    jsAffect,
    "- Continue working on the goal and the pending items above. Do NOT ask the user what you are working on or which project this is. If the goal is already satisfied, say so plainly.",
  ],
  ["project block header", rustPrompt, jsAgent, "== PROJECT =="],
  ["project block: files", rustPrompt, jsAgent, "- Files at root: "],
  ["project block: files none", rustPrompt, jsAgent, "- Files at root: (none visible)"],
  [
    "project block: can read",
    rustPrompt,
    jsAgent,
    "- Every file tool is relative to this directory. You CAN read and edit these files.",
  ],
  [
    "project block: never say cannot see",
    rustPrompt,
    jsAgent,
    "Never say you cannot see the project, and never ask the user which project this is",
  ],
  ["loop guard head", rustExec, jsAgent, "[LOOP GUARD] You called "],
  [
    "loop guard advice",
    rustExec,
    jsAgent,
    "Change your approach: use file_grep to find a line number, then file_read with offset, or edit the file directly.",
  ],
  ["file_read header", rustExec, jsAgent, "### FILE "],
  ["file_read chars", rustExec, jsAgent, "(chars "],
  ["file_read next offset", rustExec, jsAgent, "[next offset="],
  ["file_read eof", rustExec, jsAgent, "[end of file]"],
  ["file_read offset error", rustExec, jsAgent, "offset past end of file ("],
  // ---- รอบ #13: system prompt แยก research / code ----
  [
    "code system prompt: verification gate",
    rustPrompt,
    jsAgent,
    "VERIFICATION GATE: before claiming anything is fixed/done/works, run it with run_command",
  ],
  [
    "code system prompt: header",
    rustPrompt,
    jsAgent,
    "You are a careful coding agent working inside the user's project.",
  ],
  [
    "member code system prompt: admin-only",
    rustPrompt,
    jsAgent,
    "Verification: inspect the edited files with file_read. Do not claim runtime verification; run_command is admin-only.",
  ],
  ["research system prompt: header", rustPrompt, jsAgent, "You are a careful web-research agent."],
  // ---- รอบ #13: scope (state ต่อโปรเจค) ----
  ["scope: scope file name", rustState, jsAgent, "agent_playbook.json"],
  ["scope: eval file name", rustState, jsAgent, "agent_evals.json"],
  ["scope: memory file name", rustState, jsAgent, ".agent_memory.json"],
];

// ข้อความที่ฝั่ง Rust/JS เขียนคนละสไตล์ แต่ต้องแปลว่าเหมือนกัน (เช็คแยกทีละฝั่ง)
const pairsSplit = [
  ["scope: scope key hash 8 ตัว", rustState, "&digest[..8]", jsAgent, "digest.slice(0, 8)"],
  ["scope: ป้ายกฎ project", rustState, "# {label} rules", jsAgent, "# project rules"],
  ["scope: ป้ายกฎ app", rustState, "# {label} rules", jsAgent, "# app rules"],
  ["scope: โฟลเดอร์ projects", rustState, "\"projects\"", jsAgent, "projects"],
];

for (const [name, r, rLit, j, jLit] of pairsSplit) {
  const inR = r.includes(rLit);
  const inJ = j.includes(jLit);
  if (inR && inJ) ok(name);
  else fail(name, "rust=" + inR + " js=" + inJ);
}

for (const [name, r, j, lit] of pairs) {
  const inR = r.includes(lit);
  const inJ = j.includes(lit);
  if (inR && inJ) ok(name);
  else fail(name, "rust=" + inR + " js=" + inJ);
}

// ---------------------------------------------------------------- tool descriptions ตรงกันทุกตัว
function rustToolDescs(src) {
  const map = new Map();
  const re = /spec\(\s*"([a-z_]+)",\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(src))) map.set(m[1], m[2].replace(/\\"/g, '"'));
  return map;
}
function jsToolDescs(src) {
  const map = new Map();
  const re = /name:\s*"([a-z_]+)",\s*\n?\s*description:\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(src))) map.set(m[1], m[2].replace(/\\"/g, '"'));
  return map;
}
const rTools = rustToolDescs(rustTools);
const jTools = jsToolDescs(jsAgent);
const allNames = [...new Set([...rTools.keys(), ...jTools.keys()])].sort();
if (!allNames.length) {
  fail("tool descriptions: อ่านไม่ได้เลย");
} else {
  let toolDiff = 0;
  for (const n of allNames) {
    const a = rTools.get(n);
    const b = jTools.get(n);
    if (a === undefined) {
      fail("tool desc (rust ขาด): " + n);
      toolDiff++;
    } else if (b === undefined) {
      fail("tool desc (js ขาด): " + n);
      toolDiff++;
    } else if (a !== b) {
      fail("tool desc: " + n);
      console.log("  rust: " + JSON.stringify(a));
      console.log("  js  : " + JSON.stringify(b));
      toolDiff++;
    }
  }
  if (!toolDiff) ok("tool descriptions ตรงทุกตัว (" + allNames.length + " tools)");
}

// ---------------------------------------------------------------- ค่าคงที่ (รอบ #13)
function num(re, src) {
  const m = src.match(re);
  return m ? m[1] : null;
}
const consts = [
  ["FILE_READ_CHARS", num(/pub const FILE_READ_CHARS: usize = ([\d_]+);/, rustExec), num(/const FILE_READ_CHARS = (\d+);/, jsAgent)],
  ["FILE_READ_CHARS_MAX", num(/pub const FILE_READ_CHARS_MAX: usize = ([\d_]+);/, rustExec), num(/const FILE_READ_CHARS_MAX = (\d+);/, jsAgent)],
  ["list_root_entries MAX", num(/const MAX: usize = (\d+);/, rustExec), num(/function listRootEntries\(root\) \{\s*const MAX = (\d+);/, jsAgent)],
  ["trim_old_tool_chars", num(/trim_old_tool_chars: (\d+),/, rustConfig), num(/trimOldToolChars: (\d+),/, jsAgent)],
  ["CTX_TAIL_MSGS", num(/pub const CTX_TAIL_MSGS: usize = (\d+);/, rustAffectLlm), num(/const CTX_TAIL_MSGS = (\d+);/, jsAffectLlm)],
  ["CTX_TOTAL_CHARS", num(/pub const CTX_TOTAL_CHARS: usize = ([\d_]+);/, rustAffectLlm), num(/const CTX_TOTAL_CHARS = (\d+);/, jsAffectLlm)],
  ["CTX_HEAD_MSGS", num(/pub const CTX_HEAD_MSGS: usize = (\d+);/, rustAffectLlm), num(/const CTX_HEAD_MSGS = (\d+);/, jsAffectLlm)],
  ["RECENT_CTX_CHARS", num(/pub const RECENT_CTX_CHARS: usize = (\d+);/, rustAffectLlm), num(/const RECENT_CTX_CHARS = (\d+);/, jsAffectLlm)],
];
for (const [name, a, b] of consts) {
  const na = a === null ? null : String(a).replace(/_/g, "");
  const nb = b === null ? null : String(b).replace(/_/g, "");
  if (na === null || nb === null) fail("const: " + name, "rust=" + a + " js=" + b);
  else if (na !== nb) fail("const: " + name, "rust=" + a + " js=" + b);
  else ok("const: " + name + " = " + na);
}

// ---------------------------------------------------------------- route ฝั่ง server (scope)
for (const [name, lit] of [
  ["server: playbook route scope", "/api/playbook"],
  ["server: evals route scope", "/api/evals"],
  ["server: agents route scope", "/api/agents"],
  ["server: ws query param", "?ws="],
]) {
  if (jsServer.includes(lit)) ok(name);
  else fail(name, "ไม่พบใน server.js");
}

// ---------------------------------------------------------------- รอบ #14: โมเดลเดียว (ตัด "โมเดลอ่านอารมณ์")
// AFFECT ยังทำงานแยกกันเหมือนเดิม แต่ใช้โมเดลหลักเสมอ → ผู้ใช้ไม่ต้องเลือกโมเดลที่ 2
const rustMod = read("desktop\\src-tauri\\src\\agent\\mod.rs");
const rustLib = read("desktop\\src-tauri\\src\\lib.rs");
const rustCommands = read("desktop\\src-tauri\\src\\commands.rs");
const uiTypes = read("desktop\\src\\types.ts");
const uiApi = read("desktop\\src\\api.ts");
const uiModelPicker = read("desktop\\src\\components\\ModelPicker.tsx");
const uiInputBar = read("desktop\\src\\components\\InputBar.tsx");
const uiHtml = read("ui.html");

// (ก) ต้องไม่มีตัวเลือกโมเดลที่ 2 ที่ไหนเลย
for (const [name, src, lit] of [
  ["ui: ไม่มี dropdown โมเดลอ่านอารมณ์ (types)", uiTypes, "affectModel: string"],
  ["ui: ไม่มี affectModel ใน API", uiApi, "affectModel?:"],
  ["ui: ไม่มี AffectModelPicker", uiModelPicker, "AffectModelPicker"],
  ["ui: ไม่เรียก AffectModelPicker", uiInputBar, "AffectModelPicker"],
  ["ui.html: ไม่มี select affectModel", uiHtml, 'id="affectModel"'],
  ["ui.html: ไม่ส่ง affectModel", uiHtml, "affectModel:"],
  ["server: ไม่ parse affectModel", jsServer, "parsed.affectModel"],
  ["js: ไม่มี option affectModel", jsAgent, "affectModel"],
  ["rust: ไม่มี affect_model ใน config", rustConfig, "affect_model"],
  ["rust: ไม่มี affect_model ใน QueuedRun", rustLib, "affect_model"],
  ["rust: ไม่มี affect_model ในคำสั่ง ask", rustCommands, "affect_model"],
]) {
  if (src.includes(lit)) fail(name, "ยังมี '" + lit + "'");
  else ok(name);
}

// (ข) AFFECT ใช้โมเดลหลักเสมอ (2 ฝั่ง)
if (rustMod.includes("let affect_model = cfg.model.clone();")) ok("rust: AFFECT ใช้โมเดลของ run");
else fail("rust: AFFECT ใช้โมเดลของ run", "ไม่พบ let affect_model = cfg.model.clone();");
if (jsAgent.includes("model: CONFIG.model,")) ok("js: AFFECT ใช้โมเดลหลัก");
else fail("js: AFFECT ใช้โมเดลหลัก", "ไม่พบ model: CONFIG.model,");

// (ค) fallback goal ต้องรับข้อความปัจจุบัน (แชทใหม่ไม่มีประวัติ)
if (rustAffect.includes("pub fn fallback_goal(prepared: &[Msg], current: &str) -> String"))
  ok("rust: fallback_goal รับข้อความปัจจุบัน");
else fail("rust: fallback_goal รับข้อความปัจจุบัน");
if (jsAffect.includes("function fallbackGoal(prepared, current)"))
  ok("js: fallbackGoal รับข้อความปัจจุบัน");
else fail("js: fallbackGoal รับข้อความปัจจุบัน");

console.log(bad ? "\nFAIL " + bad : "\nPASS — parity ตรงทุกจุด");
process.exit(bad ? 1 : 0);
