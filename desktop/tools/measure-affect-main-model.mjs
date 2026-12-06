/**
 * วัดว่า "โมเดลหลัก" (เช่น nemotron reasoning) ทำหน้าที่ AFFECT ได้จริงไหม
 * → ใช้ affect-llm.js ตัวจริง (prompt เดียวกัน · max_tokens เดียวกัน · timeout เดียวกัน)
 * → วัด: ตอบ JSON ได้ไหม · ใช้เวลาเท่าไร · content ว่างไหม
 *
 * รัน: node desktop/tools/measure-affect-main-model.mjs
 * (ห้ามพิมพ์ค่า key — อ่านจากไฟล์แล้วใช้เฉย ๆ)
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const affectLlm = require(path.join(ROOT, "affect-llm.js"));

const MODEL = process.env.AFFECT_TEST_MODEL || "nvidia/nemotron-3.5-super-vl:free";
const BASE = process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
const keyFile = path.join(ROOT, ".openrouter_key");
let apiKey = process.env.OPENROUTER_API_KEY || "";
if (!apiKey) {
  try {
    apiKey = readFileSync(keyFile, "utf8").trim();
  } catch {
    /* ไม่มีไฟล์ key */
  }
}
if (!apiKey) {
  console.log("ไม่พบ API key — ข้ามการวัด");
  process.exit(2);
}

const CASES = [
  { text: "อ่านไฟล์ big.txt ให้หน่อย แล้วบอกว่ามีกี่บรรทัด", history: [] },
  {
    text: "ทำต่อ",
    history: [
      ["user", "เพิ่มฟีเจอร์ล็อกอินให้หน่อย ใช้ SQLite"],
      ["assistant", "ได้ เริ่มจากโครงสร้างตาราง users"],
    ],
  },
  {
    text: "มันพังอีกแล้ววะ กูบอกแล้วให้แก้ ทำไมยังไม่ดี",
    history: [],
  },
];

console.log(`โมเดลที่ทดสอบ: ${MODEL}`);
console.log(`AFFECT_MAX_TOKENS = ${affectLlm.AFFECT_MAX_TOKENS} · timeout = ${affectLlm.AFFECT_TIMEOUT_MS} ms\n`);

for (const c of CASES) {
  const t0 = Date.now();
  const r = await affectLlm.analyze({
    userText: c.text,
    history: c.history,
    model: MODEL,
    baseUrl: BASE,
    apiKey,
  });
  const ms = Date.now() - t0;
  console.log(`ข้อความ: "${c.text.slice(0, 48)}"`);
  if (r.ok) {
    const p = r.parsed;
    console.log(
      `  ✅ ok ${ms} ms · tone=${p.tone} · hasRequest=${p.has_request ?? p.hasRequest} · goal="${String(p.goal).slice(0, 60)}" · pending=${JSON.stringify(p.pending).slice(0, 60)} · done=${p.done}`,
    );
  } else {
    console.log(`  ❌ fail ${ms} ms · error=${r.error}`);
  }
  console.log("");
}
