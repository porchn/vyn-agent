// วัดขนาด token ของแต่ละชิ้นใน system prompt (รอบ #13 — หาต้นตอ token bloat)
// ใช้: node desktop/tools/measure-prompt-tokens.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const ra = require("../../research-agent.js");

const est = (s) => Math.ceil([...String(s)].length / 4);
const estChars = (n) => Math.ceil(n / 4);

const toolsCode = ra.getTools("code", { trusted: true, save: false, done: false, task: "x" });
const toolsJson = JSON.stringify(toolsCode);

const parts = {
  "SYSTEM_PROMPT (research)": ra.SYSTEM_PROMPT ? ra.SYSTEM_PROMPT.length : "(ไม่ export)",
  "CODE_SYSTEM_PROMPT (code)": ra.CODE_SYSTEM_PROMPT ? ra.CODE_SYSTEM_PROMPT.length : "(ไม่ export)",
  "tool schema (code mode, trusted)": toolsJson.length,
  "tool schema (research mode)": JSON.stringify(ra.getTools("research", { trusted: true, task: "x" })).length,
};

console.log("=== ขนาดอักขระ (โดยประมาณ token = chars/4) ===");
for (const [k, v] of Object.entries(parts)) {
  console.log(`${k.padEnd(36)} ${String(v).padStart(8)} chars  ≈ ${String(estChars(v)).padStart(5)} tok`);
}

console.log("\n=== รายการ tool แต่ละตัว ===");
const byName = {};
for (const t of toolsCode) {
  const s = JSON.stringify(t);
  byName[t.function?.name ?? "?"] = s.length;
}
const rows = Object.entries(byName).sort((a, b) => b[1] - a[1]);
for (const [n, len] of rows) console.log(`  ${n.padEnd(22)} ${String(len).padStart(6)} chars ≈ ${String(estChars(len)).padStart(4)} tok`);
console.log("รวม tool schema ≈", estChars(toolsJson.length), "tok");

// ---- ประมาณต้นทุนต่อ step (system + tools + history + ผล tool ล่าสุด) ----
const HISTORY_TOK = 500; // ประวัติแชทที่ trim แล้ว
const TOOL_RESULT_TOK = 2000; // file_read 1 หน้า (8,000 chars)
console.log("\n=== ประมาณ input ต่อ step ===");
const sysCodeTok = estChars(ra.CODE_SYSTEM_PROMPT.length);
const sysResTok = estChars(ra.SYSTEM_PROMPT.length);
const toolsCodeTok = estChars(toolsJson.length);
const toolsResTok = estChars(JSON.stringify(ra.getTools("research", { trusted: true, task: "x" })).length);
console.log(`  code mode    : system ${sysCodeTok} + tools ${toolsCodeTok} + history ${HISTORY_TOK} + tool ${TOOL_RESULT_TOK} ≈ ${sysCodeTok + toolsCodeTok + HISTORY_TOK + TOOL_RESULT_TOK} tok`);
console.log(`  research mode: system ${sysResTok} + tools ${toolsResTok} + history ${HISTORY_TOK} + tool ${TOOL_RESULT_TOK} ≈ ${sysResTok + toolsResTok + HISTORY_TOK + TOOL_RESULT_TOK} tok`);
