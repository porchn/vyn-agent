/**
 * test-affect.js — เทสต์โมดูล AFFECT (อารมณ์ + บริบทจริงของแชท)
 *
 * ⚠️ parity: เทสต์ชุดนี้คู่กับ unit test ใน
 *    desktop/src-tauri/src/agent/affect.rs — ค่าที่คาดหวังต้องตรงกันทุกจุด
 *    ถ้าแก้ฝั่งใดฝั่งหนึ่ง ต้องแก้อีกฝั่งให้ตรงด้วย
 *
 * วิธีรัน:  node test-affect.js
 */
"use strict";

const assert = require("node:assert");
const {
  TONE,
  stripProfanity,
  hasActionableRequest,
  cleanProjectContext,
  detectTone,
  analyze,
  goalBlock,
  fallbackGoal,
  toneBlock,
  prepareSessionHistory,
  previewToolResult,
  REFRAMED_TASK,
} = require("../affect.js");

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

console.log("== AFFECT: ตัดคำหยาบ (stripProfanity) ==");

check("ตัดคำหยาบไทย แต่คงคำขอไว้", () => {
  const [out, hit] = stripProfanity("โหดหมา แก้บั๊กนี้ให้หน่อย");
  assert.strictEqual(hit, true);
  assert.ok(!out.includes("โหดหมา"), "ต้องไม่เหลือคำหยาบ");
  assert.ok(out.includes("แก้บั๊กนี้ให้หน่อย"), "ต้องเก็บคำขอไว้");
});

check("ตัดคำหยาบอังกฤษแบบ whole-word เท่านั้น", () => {
  const [out, hit] = stripProfanity("this shit is broken");
  assert.strictEqual(hit, true);
  assert.ok(!out.includes("shit"));
  assert.ok(out.includes("broken"));
  // คำที่มี shit เป็นส่วนหนึ่งของคำอื่น → ไม่ต้องถูกตัด
  const [out2, hit2] = stripProfanity("shitload");
  assert.strictEqual(hit2, false);
  assert.strictEqual(out2, "shitload");
});

check("เก็บ code span ไว้ไม่ให้ถูกตัด", () => {
  const [out, hit] = stripProfanity("ดูโค้ดนี้ `const x = shit;` แล้วแก้ให้");
  // คำหยาบที่อยู่ใน code = ผู้ใช้กำลังโชว์โค้ด ไม่ใช่ด่า agent → ไม่นับเป็นคำหยาบ
  assert.strictEqual(hit, false);
  assert.ok(out.includes("const x = shit;"), "code ต้องไม่ถูกแตะ");
});

check("คำหยาบนอก code ถูกตัด · ใน code ยังอยู่", () => {
  const [out, hit] = stripProfanity("โหดหมา ดู `const x = shit;` แล้วแก้ให้");
  assert.strictEqual(hit, true);
  assert.ok(!out.includes("โหดหมา"), "คำหยาบนอก code ต้องถูกตัด");
  assert.ok(out.includes("const x = shit;"), "code ต้องไม่ถูกแตะ");
});

check("ตัดคำนำหน้า 'ไอ้' ติดไปด้วย", () => {
  const [out, hit] = stripProfanity("ไอ้เหี้ยทำงานไม่ได้");
  assert.strictEqual(hit, true);
  assert.ok(!out.includes("เหี้ย"));
  assert.ok(out.includes("ทำงานไม่ได้"));
});

console.log("== AFFECT: ตรวจคำขอจริง (hasActionableRequest) ==");

check("คำขอภาษาไทย = actionable", () => {
  assert.strictEqual(hasActionableRequest("แก้บั๊กนี้ให้หน่อย"), true);
  assert.strictEqual(hasActionableRequest("ช่วยสรุปบทความนี้"), true);
});

check("คำขอภาษาอังกฤษ = actionable (substring เหมือน JS regex)", () => {
  assert.strictEqual(hasActionableRequest("please fix the bug"), true);
  assert.strictEqual(hasActionableRequest("running the tests"), true);
  assert.strictEqual(hasActionableRequest("build failed"), true);
});

check("บ่นลอย ๆ ไม่มีคำขอ = ไม่ actionable", () => {
  assert.strictEqual(hasActionableRequest("โหดหมา"), false);
  assert.strictEqual(hasActionableRequest("วันนี้อากาศดี"), false);
});

check("คำขอที่รายการเดิมพลาด (คำนวณ/เครื่องมือ/ให้ฉัน) = actionable", () => {
  assert.strictEqual(hasActionableRequest("คำนวณ 7*6 ด้วยเครื่องมือ calculator ให้ฉัน"), true);
  assert.strictEqual(hasActionableRequest("อ่านไฟล์นี้ให้ฉันหน่อย"), true);
  assert.strictEqual(hasActionableRequest("สรุปผลให้ฉัน"), true);
  assert.strictEqual(hasActionableRequest("calculate 7*6 for me"), true);
});

check("คำบ่นล้วนยังไม่ actionable หลังเพิ่มคำใหม่", () => {
  assert.strictEqual(hasActionableRequest("โหดหมา ห่าบาท"), false);
  assert.strictEqual(hasActionableRequest("fuck this shit"), false);
});

console.log("== AFFECT: cleanProjectContext ==");

check("คำบ่นล้วน → ทิ้งทั้งข้อความ (คืนค่าว่าง)", () => {
  assert.strictEqual(cleanProjectContext("โหดหมา"), "");
});

check("คำบ่น + มีคำขอ → เก็บเฉพาะส่วนที่มีคำขอ", () => {
  const out = cleanProjectContext("โหดหมา แก้บั๊กนี้ให้หน่อย");
  assert.ok(!out.includes("โหดหมา"));
  assert.ok(out.includes("แก้บั๊กนี้ให้หน่อย"));
});

check("ข้อความปกติ → คงเดิม", () => {
  assert.strictEqual(cleanProjectContext("ช่วยสรุปบทความนี้"), "ช่วยสรุปบทความนี้");
});

console.log("== AFFECT: ตรวจอารมณ์ (detectTone / analyze) ==");

check("มีคำหยาบ → angry", () => {
  const st = analyze("โหดหมา ทำไมมันพัง");
  assert.strictEqual(st.tone, TONE.Angry);
  assert.strictEqual(st.profanity, true);
  assert.strictEqual(st.actionable, true);
});

check("คำขอปกติ → neutral", () => {
  const st = analyze("ช่วยสรุปบทความนี้ให้หน่อย");
  assert.strictEqual(st.tone, TONE.Neutral);
  assert.strictEqual(st.profanity, false);
  assert.strictEqual(st.actionable, true);
});

check("งง มาก่อน หงุดหงิด", () => {
  assert.strictEqual(analyze("งง ไม่เข้าใจว่าทำไมถึงพัง").tone, TONE.Confused);
});

check("เร่งด่วน / ขอบคุณ", () => {
  assert.strictEqual(analyze("ด่วนๆ ช่วยเดี๋ยวนี้").tone, TONE.Urgent);
  assert.strictEqual(analyze("ขอบคุณครับ ดีมาก").tone, TONE.Grateful);
});

check("บ่นล้วน → ไม่ actionable", () => {
  const st = analyze("โหดหมา");
  assert.strictEqual(st.actionable, false);
  assert.strictEqual(st.profanity, true);
});

check("หงุดหงิด (ไม่มีคำหยาบ)", () => {
  assert.strictEqual(analyze("ยังไม่เสร็จอีกแล้ว ใช้ไม่ได้").tone, TONE.Frustrated);
});

console.log("== AFFECT: tone block ==");

check("tone = neutral → ไม่มี block", () => {
  assert.strictEqual(toneBlock(analyze("ช่วยเช็คโค้ดหน่อย")), null);
});

check("tone = angry → มี block พร้อมคำสั่งทำงานต่อ", () => {
  const b = toneBlock(analyze("โหดหมา แก้ให้เร็ว"));
  assert.ok(b, "ต้องมี tone block");
  assert.ok(b.includes("angry"), "ต้องบอกอารมณ์");
  assert.ok(b.includes("Never explain"), "ต้องห้ามอธิบายคำหยาบ");
  assert.ok(b.includes("do the work immediately"), "ต้องสั่งให้ลงมือต่อ");
});

check("บ่นล้วน → บอกให้ถามกลับ 1 คำถาม", () => {
  const b = toneBlock(analyze("โหดหมา"));
  assert.ok(b.includes("NO concrete request"), "ต้องบอกว่าไม่มีคำขอ");
  assert.ok(b.includes("ask ONE specific question"), "ต้องถามกลับ 1 คำถาม");
});

console.log("== AFFECT: GOAL & PENDING ==");

const histGoal = [
  { role: "user", content: "พอร์ตระบบเป็น Rust" },
  { role: "assistant", content: "เริ่มแล้ว" },
  { role: "user", content: "ทำต่อ" },
];

check("goal block บอกเป้าหมาย + งานค้าง + ข้อความล่าสุด", () => {
  const b = goalBlock("พอร์ตระบบเป็น Rust", ["แก้โมดูล auth"], false, "ทำต่อ");
  assert.ok(b, "ต้องมี goal block");
  assert.ok(b.includes("พอร์ตระบบเป็น Rust"), "ต้องมีเป้าหมาย");
  assert.ok(b.includes("แก้โมดูล auth"), "ต้องมีงานค้าง");
  assert.ok(b.includes("ยังไม่เสร็จ"), "ต้องบอกสถานะ");
  assert.ok(b.includes("ทำต่อ"), "ต้องมีข้อความล่าสุด");
});

check("goal ว่าง → ไม่มี block", () => {
  assert.strictEqual(goalBlock("", [], false, "สวัสดี"), null);
});

check("goal เสร็จแล้ว → สถานะเสร็จแล้ว", () => {
  const b = goalBlock("สร้างแอป", [], true, "ใช้ได้แล้ว");
  assert.ok(b.includes("เสร็จแล้ว"), b);
});

check("fallback goal ข้ามคำบ่น ไปหางานจริง", () => {
  const p = prepareSessionHistory(
    [
      { role: "user", content: "ฮ่วย" },
      { role: "assistant", content: "อะไรผิดพลาดครับ" },
      { role: "user", content: "ช่วยแก้บั๊กในเกมให้ฉันด้วย" },
    ],
    8,
    1200,
    8000
  );
  const g = fallbackGoal(p, "ทำต่อ");
  assert.ok(g.includes("แก้บั๊ก"), "ต้องเลือกข้อความที่ actionable: " + g);
  assert.ok(!g.includes("ฮ่วย"), "ต้องไม่ใช้คำบ่น: " + g);
});

check("ไม่มีข้อความ actionable → fallback = ว่าง", () => {
  const p = prepareSessionHistory([{ role: "assistant", content: "สวัสดี" }], 8, 1200, 8000);
  assert.strictEqual(fallbackGoal(p, "สวัสดี"), "");
});

check("ข้อความที่ไม่มีคำขอเลย → goal ยังว่าง (ปลอดภัย ไม่เดา)", () => {
  // "แล้ว" อยู่ในลิสต์คำขอ → "มันพังอีกแล้ว" ถือเป็นงาน (ผู้ใช้บ่น = สั่งให้แก้)
  const p = prepareSessionHistory([], 8, 1200, 8000);
  assert.ok(fallbackGoal(p, "มันพังอีกแล้ว").includes("พัง"), "ข้อความที่บ่นแต่มีคำขอต้องเป็น goal");
  assert.strictEqual(fallbackGoal(p, "หวัดดี"), "");
});

check("แชทใหม่ (ไม่มีประวัติ) → goal = ข้อความปัจจุบัน", () => {
  const p = prepareSessionHistory([], 8, 1200, 8000);
  const g = fallbackGoal(p, "ช่วยแก้บั๊กในเกมให้ฉันด้วย");
  assert.ok(g.includes("แก้บั๊ก"), "แชทใหม่ต้องได้ goal: " + g);
});

check("มีประวัติ → ใช้เป้าหมายเดิม ไม่ใช่ข้อความล่าสุด", () => {
  const p = prepareSessionHistory(
    [
      { role: "user", content: "ช่วยแก้บั๊กในเกมให้ฉันด้วย" },
      { role: "assistant", content: "แก้แล้วครับ" },
      { role: "user", content: "ทำต่อ" },
    ],
    8,
    1200,
    8000
  );
  const g = fallbackGoal(p, "ทำต่อ");
  assert.ok(g.includes("แก้บั๊ก"), "ต้องยึดเป้าหมายเดิม: " + g);
});

console.log("== AFFECT: เตรียมประวัติแชท (prepareSessionHistory) ==");

check("เก็บ anchor (เป้าหมายเดิม) + ข้อความท้าย", () => {
  const p = prepareSessionHistory(
    [
      { role: "user", content: "สร้างระบบล็อกอินให้หน่อย" },
      { role: "assistant", content: "เริ่มแล้ว" },
      { role: "user", content: "ทำต่อ" },
      { role: "assistant", content: "เสร็จส่วนแรก" },
    ],
    8,
    1200,
    8000
  );
  assert.strictEqual(p.length, 4);
  assert.ok(p[0].content.includes("สร้างระบบล็อกอิน"));
  assert.ok(p.some((m) => m.content.includes("ทำต่อ")));
});

check("เก็บข้อความใหม่สุดไว้เสมอ (ไม่โดน anchor ดันออก)", () => {
  const long = [];
  for (let i = 0; i < 20; i++) {
    long.push({ role: "user", content: `เป้าหมายเดิมของแชทนี้คือการพอร์ตระบบทั้งหมด ข้อความเก่า ${i}` });
    long.push({ role: "assistant", content: `คำตอบเก่า ${i}` });
  }
  long.push({ role: "user", content: "ข้อความใหม่สุดที่ต้องเห็น" });
  const p = prepareSessionHistory(long, 8, 1200, 8000);
  assert.ok(p[0].content.includes("เป้าหมายเดิม"), "ต้องมี anchor");
  assert.ok(
    p.some((m) => m.content.includes("ข้อความใหม่สุด")),
    "ต้องมีข้อความใหม่สุด"
  );
});

check("งบตัวอักษรรวมไม่เกิน 8000", () => {
  const long = [{ role: "user", content: "เป้าหมายเดิมของแชทนี้คือการพอร์ตระบบทั้งหมด" }];
  for (let i = 0; i < 20; i++) {
    long.push({ role: "user", content: `ข้อความทดสอบลำดับที่ ${i} ยาวพอสมควร` });
    long.push({ role: "assistant", content: `คำตอบลำดับที่ ${i} ยาวพอสมควร` });
  }
  const p = prepareSessionHistory(long, 8, 1200, 8000);
  const total = p.reduce((n, m) => n + [...m.content].length, 0);
  assert.ok(total <= 8000, `งบเกิน: ${total}`);
  assert.ok(p[0].content.includes("เป้าหมายเดิม"));
  assert.ok(p.length <= 9, `ข้อความเยอะเกิน: ${p.length}`);
});

check("ข้อความคำบ่นล้วนถูกทิ้ง (ไม่ปลอมเป็นงาน)", () => {
  const p = prepareSessionHistory(
    [
      { role: "user", content: "โหดหมา" },
      { role: "assistant", content: "เริ่มแล้ว" },
      { role: "user", content: "ทำต่อ" },
    ],
    8,
    1200,
    8000
  );
  assert.ok(!p.some((m) => m.content.includes("โหดหมา")), "ต้องทิ้งข้อความคำบ่น");
});

console.log("== AFFECT: REFRAMED_TASK ==");

check("REFRAMED_TASK มีครบเงื่อนไข (รับอารมณ์ + ถามกลับ 1 คำถาม)", () => {
  assert.ok(REFRAMED_TASK.includes("acknowledge"), "ต้องสั่งรับอารมณ์");
  assert.ok(REFRAMED_TASK.includes("ONE specific question"), "ต้องถามกลับ 1 คำถาม");
  assert.ok(REFRAMED_TASK.includes("Do not call any tools"), "ต้องห้ามเรียก tool");
  assert.ok(REFRAMED_TASK.includes("do not lecture"), "ต้องห้ามสั่งสอน");
});

console.log("== AFFECT: preview tool result (streaming tool-output) ==");

check("ย่อผล tool เป็น 1 บรรทัด", () => {
  assert.strictEqual(previewToolResult("a\nb\nc", 240), "a b c");
});

check("ตัดเกินความยาวแล้วเติม …", () => {
  const out = previewToolResult("x".repeat(300), 240);
  assert.strictEqual([...out].length, 241);
  assert.ok(out.endsWith("…"));
});

check("ไม่เกินความยาว = ไม่เติม …", () => {
  assert.strictEqual(previewToolResult("short", 240), "short");
});

console.log("");
console.log(`ผล: ${pass} ผ่าน · ${fail} ไม่ผ่าน`);
if (fail) {
  console.log("\nรายละเอียดที่ไม่ผ่าน:");
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
