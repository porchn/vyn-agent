// ตรวจ parity ระหว่าง Rust ↔ JS (รอบ #12) — prompt/ข้อความต้องตรงทุกตัวอักษร
// ใช้: node tools/parity-check.mjs
import { readFileSync } from "node:fs";

const ROOT = "D:\\Github\\thai-agentic";
const read = (p) => readFileSync(ROOT + "\\" + p, "utf8").replace(/\r\n/g, "\n");

const rustAffectLlm = read("desktop\\src-tauri\\src\\agent\\affect_llm.rs");
const rustAffect = read("desktop\\src-tauri\\src\\agent\\affect.rs");
const rustPrompt = read("desktop\\src-tauri\\src\\agent\\prompt.rs");
const rustExec = read("desktop\\src-tauri\\src\\agent\\exec.rs");
const jsAffectLlm = read("affect-llm.js");
const jsAffect = read("affect.js");
const jsAgent = read("research-agent.js");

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
];

for (const [name, r, j, lit] of pairs) {
  const inR = r.includes(lit);
  const inJ = j.includes(lit);
  if (inR && inJ) ok(name);
  else fail(name, "rust=" + inR + " js=" + inJ);
}

console.log(bad ? "\nFAIL " + bad : "\nPASS — parity ตรงทุกจุด");
process.exit(bad ? 1 : 0);
