/**
 * test-skills.js — เทสต์ progressive disclosure (skill ตรงงาน = โหลดเต็ม · ที่เหลือ = catalog)
 *
 * ⚠️ parity: เทสต์ชุดนี้คู่กับ unit test ใน
 *    desktop/src-tauri/src/agent/skills.rs — ค่าที่คาดหวังต้องตรงกันทุกจุด
 *
 * วิธีรัน:  node test-skills.js
 */
"use strict";

const assert = require("node:assert");
require("./tests/test-env.js");
const { relevantSkillsForTask, skillCatalog, skillUsageText, SKILL_LOAD_SPEC } = require("./research-agent.js");

let pass = 0;
let fail = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    fail++;
    failures.push(`${name}: ${e.message}`);
    console.log(`FAIL  ${name}\n      ${e.message}`);
  }
}

const mk = (name, description, params) => ({
  name,
  description,
  params: params || { type: "object", properties: {} },
});

console.log("== SKILLS: relevantSkillsForTask (เลือก skill ที่ตรงงาน) ==");

check("ชื่อ skill ปรากฏในงาน → ตรง", () => {
  const skills = [mk("t10_probe_tool", "คืนค่า ZEBRA-9")];
  assert.strictEqual(relevantSkillsForTask("เรียก t10_probe_tool หน่อย", skills).length, 1);
});

check("คำสำคัญในคำอธิบายปรากฏในงาน → ตรง", () => {
  const skills = [mk("my_tool", "คำนวณ ผลรวม ตัวเลข")];
  assert.strictEqual(relevantSkillsForTask("ช่วยคำนวณ 2+2", skills).length, 1);
});

check("คำอธิบายภาษาอังกฤษ → ตรง", () => {
  const skills = [mk("lottery_tool", "Check the latest lottery results")];
  assert.strictEqual(relevantSkillsForTask("run the lottery check now", skills).length, 1);
});

check("คำอธิบายไทยต้องไม่ถูกตัดเป็นเศษคำมั่ว (เคย match ผิด)", () => {
  // เดิม Rust ใช้ is_alphanumeric() → "เครื่องมือ" ถูกตัดเหลือ "อง" (4 ตัวอักษร)
  // → ไป match กับคำอื่นมั่ว → skill ถูกโหลดเต็มทั้งที่ไม่ตรงงาน
  const skills = [mk("t10_probe_tool", "คืนค่า ZEBRA-9 เพื่อทดสอบตัวโหลดเครื่องมือ")];
  const task =
    "เรียก skill_load ด้วยชื่อเครื่องมือที่อยู่ในรายการ SKILL CATALOG ตัวเดียวในนั้น แล้วเรียกเครื่องมือนั้นต่อ";
  assert.strictEqual(relevantSkillsForTask(task, skills).length, 0);
});

check("skill ที่ไม่เกี่ยวข้องเลย → ไม่ตรง", () => {
  const skills = [mk("weather_tool", "Get the weather forecast for a city")];
  assert.strictEqual(relevantSkillsForTask("แก้บั๊กในไฟล์ python", skills).length, 0);
});

check("ไม่มีงาน → ไม่มี skill ที่ตรง", () => {
  const skills = [mk("weather_tool", "Get the weather forecast")];
  assert.strictEqual(relevantSkillsForTask("", skills).length, 0);
});

console.log("== SKILLS: แคตตาล็อก (skillCatalog) ==");

check("แคตตาล็อกมีหัวข้อ + 1 บรรทัดต่อ skill", () => {
  const cat = skillCatalog([mk("a_tool", "ทำอย่าง A"), mk("b_tool", "ทำอย่าง B")]);
  assert.ok(cat.includes("== SKILL CATALOG (progressive disclosure) =="));
  assert.ok(cat.includes("- a_tool — ทำอย่าง A"));
  assert.ok(cat.includes("- b_tool — ทำอย่าง B"));
  assert.ok(cat.includes("skill_load"), "ต้องบอกวิธีโหลด");
});

check("แคตตาล็อกว่าง → คืนค่าว่าง", () => {
  assert.strictEqual(skillCatalog([]), "");
});

console.log("== SKILLS: คำอธิบายการใช้ (skillUsageText) ==");

check("usage มีชื่อ + คำอธิบาย + schema", () => {
  const u = skillUsageText(
    mk("a_tool", "ทำอย่าง A", { type: "object", properties: { x: { type: "string" } } }),
  );
  assert.ok(u.includes("SKILL: a_tool"));
  assert.ok(u.includes("DESCRIPTION: ทำอย่าง A"));
  assert.ok(u.includes("x"), "ต้องมีชื่อพารามิเตอร์");
});

check("usage ของ tool ที่ไม่มีพารามิเตอร์ → บอกว่าไม่มี", () => {
  const u = skillUsageText(mk("a_tool", "ทำอย่าง A", {}));
  assert.ok(u.includes("none"));
});

console.log("== SKILLS: spec ของ tool skill_load ==");

check("skill_load มี name เป็นพารามิเตอร์ที่บังคับ", () => {
  const p = SKILL_LOAD_SPEC.function.parameters;
  assert.strictEqual(SKILL_LOAD_SPEC.function.name, "skill_load");
  assert.deepStrictEqual(p.required, ["name"]);
  assert.strictEqual(p.properties.name.type, "string");
});

console.log("");
console.log(`ผล: ${pass} ผ่าน · ${fail} ไม่ผ่าน`);
if (fail) {
  console.log("\nรายละเอียดที่ไม่ผ่าน:");
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
