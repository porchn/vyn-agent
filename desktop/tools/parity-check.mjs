// ตรวจ parity ระหว่าง Rust ↔ JS (รอบ #12 + #13) — prompt/ข้อความต้องตรงทุกตัวอักษร
// ใช้: node tools/parity-check.mjs
import { readFileSync } from "node:fs";

const read = p => readFileSync(new URL("../../" + p.replaceAll("\\", "/"), import.meta.url), "utf8").replace(/\r\n/g, "\n");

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

// ---------------------------------------------------------------- รอบ #15: main/sub delegation
const rustDelegate = read("desktop\\src-tauri\\src\\agent\\delegate.rs");
const uiStore = read("desktop\\src\\store.ts");

// Round 19 keeps the shortened instructions identical across both engines.
for (const key of ["SYSTEM_PROMPT", "CODE_SYSTEM_PROMPT", "MEMBER_CODE_SYSTEM_PROMPT",
  "TOOL_RULES", "SESSION_FOCUS_RULES", "SPARK_RULES"]) {
  const rust = rustPrompt.split('pub const ' + key + ': &str = r#"')[1]?.split('"#;')[0];
  const js = jsAgent.split('const ' + key + ' = `')[1]?.split('`;')[0];
  if (!rust || !js) fail(key + " missing");
  else cmpExact(key, rust, js);
}

// (ก) prompt 2 ชุด ต้องตรงกันทุกตัวอักษร
const rustDelRules = rustPrompt.match(/pub const DELEGATE_RULES: &str = r#"([\s\S]*?)"#;/)?.[1];
const jsDelRules = jsAgent.match(/const DELEGATE_RULES = `([\s\S]*?)`;/)?.[1];
if (rustDelRules === undefined || jsDelRules === undefined) fail("DELEGATE_RULES: อ่านไม่ได้");
else cmpExact("DELEGATE_RULES", rustDelRules, jsDelRules);

const rustSubRules = rustPrompt.match(/pub const SUB_RULES: &str = r#"([\s\S]*?)"#;/)?.[1];
const jsSubRules = jsAgent.match(/const SUB_RULES = `([\s\S]*?)`;/)?.[1];
if (rustSubRules === undefined || jsSubRules === undefined) fail("SUB_RULES: อ่านไม่ได้");
else cmpExact("SUB_RULES", rustSubRules, jsSubRules);

// prompt คู่งาน = system prompt ของ research + กฎคู่งาน (ทั้ง 2 ฝั่ง)
if (rustPrompt.includes("format!(\"{SYSTEM_PROMPT}{SUB_RULES}\")")) ok("rust: sub_system_prompt = SYSTEM_PROMPT + SUB_RULES");
else fail("rust: sub_system_prompt = SYSTEM_PROMPT + SUB_RULES");
if (jsAgent.includes("const SUB_SYSTEM_PROMPT = SYSTEM_PROMPT + SUB_RULES;")) ok("js: SUB_SYSTEM_PROMPT = SYSTEM_PROMPT + SUB_RULES");
else fail("js: SUB_SYSTEM_PROMPT = SYSTEM_PROMPT + SUB_RULES");

// (ข) tool spec: research_subagent รับ brief/goal/scope/accept + มี task_verify
for (const [name, lit] of [
  ["research_subagent: goal", 'overall chat goal'],
  ["research_subagent: id", "unique, reuse after rollback only"],
  ["research_subagent: scope", "≤5 relative write paths, empty = read-only"],
  ["research_subagent: accept", "file:<path> exists | contains:<text> | not-contains:<text>"],
  ["research_subagent: brief", "self-contained task, files, output, limits"],
  ["task_verify: description", "Review a task with file:line evidence."],
  ["task_verify: id", "task id from research_subagent"],
]) {
  const inR = rustTools.includes(lit);
  const inJ = jsAgent.includes(lit);
  if (inR && inJ) ok("tool spec: " + name);
  else fail("tool spec: " + name, "rust=" + inR + " js=" + inJ);
}

// (ค) จำนวน tool ต้องตรงกัน: code 15 / research 13 / sub 8 (รอบ #16: sub ได้ file_write เพิ่ม)
const rustCounts = {
  code: num(/assert_eq!\(code\.len\(\), (\d+)/, rustTools),
  research: num(/assert_eq!\(research\.len\(\), (\d+)/, rustTools),
  sub: num(/assert_eq!\(names\.len\(\), (\d+)/, rustTools),
};
let jsCounts = null;
let jsSubNames = [];
try {
  const { createRequire } = await import("node:module");
  const req = createRequire(import.meta.url);
  const ra = req("../../research-agent.js");
  jsCounts = {
    code: String(ra.getTools("code").length),
    research: String(ra.getTools("research").length),
    sub: String(ra.SUBAGENT_TOOLS.length),
  };
  jsSubNames = ra.SUBAGENT_TOOLS.map((t) => t.function.name);
} catch (e) {
  fail("js tool counts: โหลด research-agent.js ไม่ได้", String(e.message || e));
}
if (jsCounts) {
  for (const k of ["code", "research", "sub"]) {
    if (rustCounts[k] === jsCounts[k]) ok("tool count: " + k + " = " + rustCounts[k]);
    else fail("tool count: " + k, "rust=" + rustCounts[k] + " js=" + jsCounts[k]);
  }
  // (ง) ชุด tool ของ sub-agent: มี file_edit + file_write · ไม่มี run_command/task_verify
  const want = [
    ["file_edit", true],
    ["file_write", true],
    ["run_command", false],
    ["task_verify", false],
    ["memory_save", false],
    ["js_eval", false],
  ];
  for (const [n, shouldHave] of want) {
    const has = jsSubNames.includes(n);
    if (has === shouldHave) ok("sub tools: " + n + (has ? " มี" : " ไม่มี"));
    else fail("sub tools: " + n, "js ควรเป็น " + (shouldHave ? "มี" : "ไม่มี"));
  }
}

// (ง2) รายการ exclude ของ sub-agent ต้องตรงกันทั้ง 2 ฝั่ง
const rustExcludeSrc = rustTools.match(/const SUBAGENT_EXCLUDE: &\[&str\] = &\[([\s\S]*?)\];/)?.[1] || "";
const jsExcludeSrc = jsAgent.match(/const SUBAGENT_EXCLUDE = new Set\(\[([\s\S]*?)\]\);/)?.[1] || "";
const rustEx = [...rustExcludeSrc.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort();
const jsEx = [...jsExcludeSrc.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort();
if (rustEx.length && rustEx.join(",") === jsEx.join(",")) ok("SUBAGENT_EXCLUDE ตรงกัน (" + rustEx.length + " ตัว)");
else fail("SUBAGENT_EXCLUDE ตรงกัน", "rust=" + rustEx.join(",") + " js=" + jsEx.join(","));
for (const [name, lit] of [
  ["rust: sub ได้ file_edit", 'assert!(names.contains(&"file_edit")'],
  ["rust: sub ได้ file_write", 'assert!(names.contains(&"file_write")'],
  ["rust: sub ไม่ได้ run_command", 'assert!(!names.contains(&"run_command")'],
  ["rust: sub ไม่ได้ task_verify", 'assert!(!names.contains(&"task_verify")'],
]) {
  if (rustTools.includes(lit)) ok(name);
  else fail(name, "ไม่พบ '" + lit + "'");
}

// (ง3) รอบ #16: file_write เขียนได้เฉพาะใน scope ของ sub-agent (สร้างไฟล์ใหม่ได้)
const rustCkpt = read("desktop\\src-tauri\\src\\agent\\checkpoint.rs");
for (const [name, lit] of [
  ["file_write: description ใหม่", "Write text. Main: reports/ only. Worker: scope only."],
  ["file_write: path description ใหม่", "relative path"],
  ["file_write: บังคับ scope", "รอบ #16: sub-agent เขียนได้เฉพาะใน scope ที่ main อนุญาต"],
  ["file_write: ข้อความ scope violation", "scope violation: "],
  ["file_write: ข้อความ reports/ ของ main", "Writes are only allowed inside reports/ (e.g. reports/my-report.md)"],
  ["file_write: ไฟล์ใหม่ = created", "created"],
]) {
  const inR = (rustExec + rustTools + rustCkpt).includes(lit);
  const inJ = jsAgent.includes(lit);
  if (inR && inJ) ok(name);
  else fail(name, "rust=" + inR + " js=" + inJ);
}

// (ง4) รอบ #17: auto-revert เมื่อ verify ไม่ผ่าน + re-plan gate
for (const [name, lit] of [
  ["รอบ 17: log ย้อนกลับ", "↩️ verify "],
  ["รอบ 17: ย้อนกลับแล้ว", "ย้อนกลับแล้ว "],
  ["รอบ 17: ย้อนกลับไม่ได้", "ย้อนกลับไม่ได้ (ไม่มี checkpoint)"],
  ["รอบ 17: escalate แจ้งว่าไม่ได้ย้อนกลับ", "ไฟล์ที่งานนี้แตะยังอยู่ ไม่ได้ย้อนกลับ"],
  ["รอบ 17: log re-plan", "🔁 re-plan: งานที่ escalate ต้องระบุแผนใหม่: "],
  ["รอบ 17: ข้อความบังคับ re-plan", "มีงานที่ไม่ผ่านและต้องปรับแผน: "],
  ["รอบ 17: re-plan ต้องอยู่ในคำตอบ", "ต้องระบุในคำตอบสุดท้ายว่าจะปรับแผนอย่างไร"],
]) {
  const inR = (rustMod + rustExec + rustDelegate + rustCkpt).includes(lit);
  const inJ = jsAgent.includes(lit);
  if (inR && inJ) ok(name);
  else fail(name, "rust=" + inR + " js=" + inJ);
}
// prompt รอบ #17 (อยู่ใน prompt.rs / research-agent.js)
for (const [name, lit] of [
  ["รอบ 17: prompt ไฟล์ใหม่ถูกลบ", "ไฟล์ที่สร้างใหม่จะถูกลบ"],
  ["รอบ 17: prompt escalate คงไฟล์ไว้", "escalate = ปิดงานและคงไฟล์ไว้"],
  ["รอบ 17: prompt สั่งใหม่หลังย้อนกลับ", "ระบบย้อนกลับไฟล์ที่งานนั้นแตะให้เอง"],
]) {
  const inR = rustPrompt.includes(lit);
  const inJ = jsAgent.includes(lit);
  if (inR && inJ) ok(name);
  else fail(name, "rust=" + inR + " js=" + inJ);
}
for (const [name, re, jre] of [
  ["MAX_REPLAN_HITS", /pub const MAX_REPLAN_HITS: u32 = (\d+);/, /const MAX_REPLAN_HITS = (\d+);/],
]) {
  const a = num(re, rustMod);
  const b = num(jre, jsAgent);
  if (a !== null && b !== null && a === b) ok("const: " + name + " = " + a);
  else fail("const: " + name, "rust=" + a + " js=" + b);
}
// ชื่อฟังก์ชัน/ฟิลด์ ต่างฝั่งกันได้ แต่ต้องมีทั้งคู่
for (const [name, rLit, jLit, rSrc, jSrc] of [
  ["rust: restore_many (ย้อนกลับหลาย checkpoint)", "pub fn restore_many(", "function revertCheckpoints(", rustCkpt, jsAgent],
  ["rust: Delegated เก็บ checkpoint ทุกอัน", "pub ckpt_ids: Vec<String>,", "entry.checkpoints = ckptIds", rustMod + rustDelegate, jsAgent],
]) {
  const inR = rSrc.includes(rLit);
  const inJ = jSrc.includes(jLit);
  if (inR && inJ) ok(name);
  else fail(name, "rust=" + inR + " js=" + inJ);
}

// (ง5) รอบ #17: cache เฉพาะ tool ที่อ่านอย่างเดียว (กัน agent อ่านไฟล์เก่าแล้ววนจนเตะ maxSteps)
for (const [name, rLit, rSrc, jLit, jSrc] of [
  ["รอบ 17: รายชื่อ tool อ่านอย่างเดียว", "pub const READ_ONLY_TOOLS: &[&str] = &[", rustTools, "const READ_ONLY_TOOLS = [", jsAgent],
  ["รอบ 17: ตัดสินว่า cache ได้ไหม", "pub fn is_read_only_tool(", rustTools, "function isReadOnlyTool(", jsAgent],
  ["รอบ 17: ล้าง cache เมื่อมีการแก้ state", "cache.clear()", rustMod, "ctx.cache.clear()", jsAgent],
]) {
  const inR = rSrc.includes(rLit);
  const inJ = jSrc.includes(jLit);
  if (inR && inJ) ok(name);
  else fail(name, "rust=" + inR + " js=" + inJ);
}
// รายชื่อ tool ที่อ่านอย่างเดียว ต้องตรงกันทุกตัว
const rustRO = [...rustTools.match(/pub const READ_ONLY_TOOLS: &\[&str\] = &\[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const jsRO = [...jsAgent.match(/const READ_ONLY_TOOLS = \[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
if (rustRO.length && rustRO.length === jsRO.length && rustRO.every((x, i) => x === jsRO[i]))
  ok("รอบ 17: READ_ONLY_TOOLS ตรงกัน (" + rustRO.length + " tool)");
else fail("รอบ 17: READ_ONLY_TOOLS", "rust=" + rustRO.join(",") + " js=" + jsRO.join(","));

// (จ) ค่าคงที่ของ delegation ต้องตรงกัน
for (const [name, re, jre] of [
  ["MAX_TASKS_PER_ROUND", /pub const MAX_TASKS_PER_ROUND: usize = (\d+);/, /const MAX_TASKS_PER_ROUND = (\d+);/],
  ["MAX_SCOPE_FILES", /pub const MAX_SCOPE_FILES: usize = (\d+);/, /const MAX_SCOPE_FILES = (\d+);/],
  ["MAX_ACCEPT", /pub const MAX_ACCEPT: usize = (\d+);/, /const MAX_ACCEPT = (\d+);/],
  ["MAX_RETRIES", /pub const MAX_RETRIES: u8 = (\d+);/, /const MAX_RETRIES = (\d+);/],
  ["MAX_GATE_HITS", /pub const MAX_GATE_HITS: u32 = (\d+);/, /const MAX_GATE_HITS = (\d+);/],
]) {
  const a = num(re, rustDelegate + rustMod);
  const b = num(jre, jsAgent);
  if (a !== null && b !== null && a === b) ok("const: " + name + " = " + a);
  else fail("const: " + name, "rust=" + a + " js=" + b);
}

// (ฉ) ข้อความสำคัญต้องตรงกัน (scope violation · gate · task_verify)
for (const [name, lit] of [
  ["ข้อความ: scope violation", "scope violation: "],
  ["ข้อความ: scope violation ท้าย", "is outside the delegated scope ("],
  ["ข้อความ: gate ยังตรวจไม่ครบ", "ยังตรวจงานที่มอบหมดไม่ครบ: "],
  ["ข้อความ: gate บอกวิธีตรวจ", "escalate เมื่อผ่านไม่ได้ใน 1 รอบ"],
  ["ข้อความ: task_verify ผ่าน", "แล้ว (ผ่าน)"],
  ["ข้อความ: delegated log", "delegated "],
  ["ข้อความ: machine verify ผ่าน", "ผ่าน (เครื่องตรวจ): "],
  ["ข้อความ: delegation ปิด", "delegation is off"],
]) {
  const inR = (rustMod + rustExec + rustDelegate).includes(lit);
  const inJ = jsAgent.includes(lit);
  if (inR && inJ) ok(name);
  else fail(name, "rust=" + inR + " js=" + inJ);
}

// (ช) plumbing ของสวิตช์ (Rust → UI และ JS)
for (const [name, src, lit] of [
  ["rust: ask รับ delegate", rustCommands, "delegate: Option<bool>"],
  ["rust: QueuedRun มี delegate", rustLib, "pub delegate: Option<bool>,"],
  ["rust: RunOptions ส่ง delegate", rustCommands, "delegate: run.delegate.unwrap_or(false)"],
  ["rust: env ปิด delegation", rustConfig, "AGENT_NO_DELEGATION"],
  ["rust: RunOptions มีฟิลด์ delegate", rustMod, "pub delegate: bool,"],
  ["rust: scope enforcement ใน exec", rustExec, "scope violation:"],
  ["js: server ส่ง delegate", jsServer, "delegate: useDelegate"],
  ["js: server parse delegate", jsServer, "parsed.delegate"],
  ["ui.html: ปุ่มมอบงาน", uiHtml, "มอบงาน"],
  ["ui.html: ส่ง delegate", uiHtml, "delegate: delegateOn"],
  ["ui: types มี delegate", uiTypes, "delegate: boolean;"],
  ["ui: types default delegate", uiTypes, "delegate: true,"],
  ["ui: api ส่ง delegate", uiApi, "delegate?: boolean"],
  ["ui: store ส่ง delegate", uiStore, "delegate: this.state.settings.delegate"],
  ["ui: input bar ปุ่มมอบงาน", uiInputBar, "มอบงาน"],
]) {
  if (src.includes(lit)) ok(name);
  else fail(name, "ไม่พบ '" + lit + "'");
}

console.log(bad ? "\nFAIL " + bad : "\nPASS — parity ตรงทุกจุด");
process.exit(bad ? 1 : 0);
