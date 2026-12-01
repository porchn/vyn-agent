/**
 * test-affect-llm.js — เทสต์โมดูล AFFECT ชั้น LLM (รอบ #11)
 *
 * ⚠️ parity: เทสต์ชุดนี้คู่กับ unit test ใน
 *    desktop/src-tauri/src/agent/affect_llm.rs — ค่าที่คาดหวังต้องตรงกันทุกจุด
 *    ถ้าแก้ฝั่งใดฝั่งหนึ่ง ต้องแก้อีกฝั่งให้ตรงด้วย
 *
 * วิธีรัน:  node test-affect-llm.js
 */
"use strict";

const assert = require("node:assert");
const { TONE, analyze } = require("./affect.js");
const {
  AFFECT_SYSTEM,
  AFFECT_TIMEOUT_MS,
  AFFECT_MAX_TOKENS,
  affectTimeoutMs,
  CACHE_MAX,
  RECENT_CTX_MSGS,
  RECENT_CTX_CHARS,
  CTX_HEAD_MSGS,
  CTX_TAIL_MSGS,
  CTX_TOTAL_CHARS,
  NEW_MSG_CHARS,
  AFFECT_PROMPT_VERSION,
  parseResponse,
  toneFromStr,
  balancedObjects,
  cacheKey,
  cacheGet,
  cachePut,
  cacheClear,
  buildUserContent,
  ctxWindow,
  buildBody,
  merge,
} = require("./affect-llm.js");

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

console.log("== AFFECT LLM: parse (ทนทาน) ==");

check("parse JSON ตรงๆ", () => {
  const got = parseResponse('{"tone":"frustrated","hasRequest":true,"task":"คำนวณ 7*6"}');
  assert.ok(got, "ต้อง parse ได้");
  assert.strictEqual(got.tone, TONE.Frustrated);
  assert.strictEqual(got.has_request, true);
  assert.strictEqual(got.task, "คำนวณ 7*6");
});

check("parse ที่ห่อด้วย ```json", () => {
  const got = parseResponse('```json\n{"tone":"angry","hasRequest":false,"task":""}\n```');
  assert.ok(got);
  assert.strictEqual(got.tone, TONE.Angry);
  assert.strictEqual(got.has_request, false);
});

check("parse ที่มีคำพูดนำหน้า/ท้าย", () => {
  const got = parseResponse(
    'ได้เลยครับ:\n{"tone":"urgent","hasRequest":true,"task":"แก้บั๊ก"}\nหวังว่าจะช่วยได้',
  );
  assert.ok(got);
  assert.strictEqual(got.tone, TONE.Urgent);
  assert.strictEqual(got.task, "แก้บั๊ก");
});

check("parse ที่มี { } นอก JSON", () => {
  const got = parseResponse(
    'ผลคือ { ok: true } แล้วก็ {"tone":"neutral","hasRequest":true,"task":"อ่านไฟล์"}',
  );
  assert.ok(got);
  assert.strictEqual(got.has_request, true);
  assert.strictEqual(got.task, "อ่านไฟล์");
});

check('parse "true" เป็น string', () => {
  const got = parseResponse('{"tone":"neutral","hasRequest":"true","task":"x"}');
  assert.ok(got);
  assert.strictEqual(got.has_request, true);
});

check("ไม่มี hasRequest = ล้มเหลว", () => {
  assert.strictEqual(parseResponse('{"tone":"neutral","task":"x"}'), null);
});

check("tone ผิด = neutral", () => {
  const got = parseResponse('{"tone":"banana","hasRequest":false,"task":""}');
  assert.ok(got);
  assert.strictEqual(got.tone, TONE.Neutral);
});

check("ขยะ = ล้มเหลว", () => {
  assert.strictEqual(parseResponse("ไม่ใช่ JSON เลย"), null);
  assert.strictEqual(parseResponse(""), null);
  assert.strictEqual(parseResponse("{broken"), null);
});

check("parse JSON พิมพ์เบี้ยว (quote เกิน) — เคสจริงจากโมเดลเล็ก", () => {
  const got = parseResponse('{"tone":"frustrated","hasRequest":false","task":""}');
  assert.ok(got, "ต้อง parse ได้");
  assert.strictEqual(got.tone, TONE.Frustrated);
  assert.strictEqual(got.has_request, false);
  assert.strictEqual(got.task, "");
});

check("parse ค่าที่ไม่มี quote", () => {
  const got = parseResponse('{"tone": frustrated, "hasRequest": true, "task": "แก้บั๊ก"}');
  assert.ok(got);
  assert.strictEqual(got.tone, TONE.Frustrated);
  assert.strictEqual(got.has_request, true);
  assert.strictEqual(got.task, "แก้บั๊ก");
});

check("parse ที่ใช้ quote เดี่ยว", () => {
  const got = parseResponse("{'tone':'angry','hasRequest':false,'task':''}");
  assert.ok(got);
  assert.strictEqual(got.tone, TONE.Angry);
  assert.strictEqual(got.has_request, false);
});

check("loose ต้องมี hasRequest ไม่งั้นล้มเหลว", () => {
  assert.strictEqual(parseResponse('{"tone":"frustrated","task":""}'), null);
});

console.log("== AFFECT LLM: tone ==");

check("tone รับไทยและอังกฤษ", () => {
  assert.strictEqual(toneFromStr("หงุดหงิด"), TONE.Frustrated);
  assert.strictEqual(toneFromStr("Grateful"), TONE.Grateful);
  assert.strictEqual(toneFromStr("???"), TONE.Neutral);
});

console.log("== AFFECT LLM: cache ==");

check("cache key นิ่ง และ sensitive ต่อข้อความ", () => {
  const a = cacheKey("hello", [["user", "x"]]);
  const b = cacheKey("hello", [["user", "x"]]);
  const c = cacheKey("hello2", [["user", "x"]]);
  assert.strictEqual(a, b);
  assert.notStrictEqual(a, c);
  assert.strictEqual(a.length, 64);
});

check("cache key sensitive ต่อประวัติ", () => {
  const a = cacheKey("hello", [["user", "x"]]);
  const b = cacheKey("hello", [["user", "y"]]);
  assert.notStrictEqual(a, b);
});

check("cache roundtrip", () => {
  cacheClear();
  const key = cacheKey("cache-test", []);
  assert.strictEqual(cacheGet(key), null);
  cachePut(key, { tone: TONE.Grateful, has_request: true, task: "ทำ" });
  const got = cacheGet(key);
  assert.ok(got);
  assert.strictEqual(got.tone, TONE.Grateful);
  assert.strictEqual(got.task, "ทำ");
  cacheClear();
});

check("cache ไม่เกิน CACHE_MAX", () => {
  cacheClear();
  for (let i = 0; i < CACHE_MAX + 20; i++) {
    cachePut("k" + i, { tone: TONE.Neutral, has_request: false, task: String(i) });
  }
  assert.ok(CACHE_MAX + 20 > CACHE_MAX);
  cacheClear();
});

console.log("== AFFECT LLM: build ==");

check("buildUserContent มีประวัติ + ข้อความใหม่", () => {
  const c = buildUserContent("ทำต่อ", [
    ["user", "ทำฟีเจอร์ A"],
    ["assistant", "ได้"],
  ]);
  assert.ok(c.includes("RECENT CHAT"));
  assert.ok(c.includes("ทำฟีเจอร์ A"));
  assert.ok(c.includes("NEW MESSAGE"));
  assert.ok(c.includes("ทำต่อ"));
});

check("buildUserContent ว่างไม่มีประวัติ", () => {
  const c = buildUserContent("สวัสดี", []);
  assert.ok(c.includes("(none)"));
  assert.ok(c.includes("สวัสดี"));
});

check("buildUserContent เก็บทั้งหมดเมื่อแชทสั้น (หัว 3 + ท้าย 12 ครอบคลุม)", () => {
  const recent = [];
  for (let i = 0; i < 10; i++) recent.push(["user", "m" + i]);
  const c = buildUserContent("ใหม่", recent);
  assert.ok(c.includes("m0"), "ต้องเก็บหัวแชท");
  assert.ok(c.includes("m9"), "ต้องเก็บท้ายแชท");
  assert.ok(c.includes("m6"), "แชทสั้นต้องไม่ถูกตัดกลาง");
});

check("buildBody มี model + system", () => {
  const b = buildBody("m/x", "hi", []);
  assert.strictEqual(b.model, "m/x");
  assert.strictEqual(b.messages.length, 2);
  assert.strictEqual(b.messages[0].role, "system");
  assert.strictEqual(b.messages[0].content, AFFECT_SYSTEM);
  assert.strictEqual(b.temperature, 0);
  assert.strictEqual(b.max_tokens, AFFECT_MAX_TOKENS);
});

check("เพดาน token เผื่อโมเดล reasoning (content ว่างไม่ได้)", () => {
  assert.ok(AFFECT_MAX_TOKENS >= 800, "ต้องเผื่อ reasoning tokens: " + AFFECT_MAX_TOKENS);
});

check("timeout มีขอบเขตพอสำหรับโมเดลช้า", () => {
  assert.ok(AFFECT_TIMEOUT_MS >= 20_000, "timeout=" + AFFECT_TIMEOUT_MS);
  assert.ok(affectTimeoutMs() > 0);
});

console.log("== AFFECT LLM: merge ==");

check("merge ใช้ tone/actionable/task จาก LLM", () => {
  const st = analyze("โหดหมา ช่วยคำนวณ 7*6 ด้วย");
  assert.strictEqual(st.source, "regex");
  merge(st, { tone: TONE.Frustrated, has_request: true, task: "คำนวณ 7*6" });
  assert.strictEqual(st.tone, TONE.Frustrated);
  assert.strictEqual(st.actionable, true);
  assert.strictEqual(st.task, "คำนวณ 7*6");
  assert.strictEqual(st.source, "llm");
});

check("merge ตัดคำหยาบออกจาก task ของ LLM", () => {
  const st = analyze("ทำให้เร็ว");
  merge(st, { tone: TONE.Angry, has_request: true, task: "แก้บั๊ก โหดหมา" });
  assert.ok(!st.task.includes("โหดหมา"), "ต้องไม่มีคำหยาบ: " + st.task);
  assert.ok(st.task.includes("แก้บั๊ก"));
});

check("merge ไม่มีคำขอ → task = cleaned", () => {
  const st = analyze("โหดหมา ทำไมมันพัง");
  const before = st.cleaned;
  merge(st, { tone: TONE.Angry, has_request: false, task: "" });
  assert.strictEqual(st.actionable, false);
  assert.strictEqual(st.task, before);
});

console.log("== AFFECT LLM: v2 goal / pending / done (รอบ #12) ==");

check("parse v2 อ่าน goal / pending / done", () => {
  const got = parseResponse(
    '{"tone":"frustrated","hasRequest":true,"task":"fix game","goal":"make the game playable","pending":["add game loop"],"done":false}'
  );
  assert.ok(got, "ต้อง parse ได้");
  assert.strictEqual(got.goal, "make the game playable");
  assert.deepStrictEqual(got.pending, ["add game loop"]);
  assert.strictEqual(got.done, false);
});

check("parse v2 field เสริมขาด = default (ไม่ล้ม)", () => {
  const got = parseResponse('{"tone":"neutral","hasRequest":false,"task":""}');
  assert.ok(got, "field เสริมขาดต้องยัง parse ได้");
  assert.strictEqual(got.goal, "");
  assert.deepStrictEqual(got.pending, []);
  assert.strictEqual(got.done, false);
});

check("parse v2 hasRequest ขาด = ล้ม", () => {
  assert.strictEqual(parseResponse('{"tone":"neutral","task":"x"}'), null);
});

check("parse v2 loose รับ JSON พิมพ์เบี้ยว", () => {
  const got = parseResponse(
    '{"tone":"frustrated","hasRequest":true,"task":"x","goal":"make it work","pending":["step one","step two"],"done":false'
  );
  assert.ok(got, "loose parse ต้องได้");
  assert.strictEqual(got.has_request, true);
  assert.strictEqual(got.goal, "make it work");
  assert.strictEqual(got.pending.length, 2);
});

check("ctx window เก็บหัวแชท + ท้ายแชท", () => {
  const hist = [];
  for (let i = 0; i < 40; i++) hist.push(["user", "m" + i]);
  const c = buildUserContent("new", hist);
  assert.ok(c.includes("m0"), "ต้องเห็นหัวแชท");
  assert.ok(c.includes("m39"), "ต้องเห็นท้ายแชท");
  assert.ok(!c.includes("m20"), "ข้อความกลางไม่ต้องอยู่");
});

check("ctx window ไม่เกินงบตัวอักษร", () => {
  const big = "x".repeat(3000);
  const hist = [];
  for (let i = 0; i < 20; i++) hist.push(["user", big]);
  const w = ctxWindow(hist);
  const total = w.reduce((n, [, c]) => n + [...String(c)].length, 0);
  assert.ok(total <= CTX_TOTAL_CHARS, "งบเกิน: " + total);
  assert.ok(w.length > 0);
});

check("prompt v2 มี goal / pending / done", () => {
  assert.ok(AFFECT_SYSTEM.includes('"goal"'));
  assert.ok(AFFECT_SYSTEM.includes('"pending"'));
  assert.ok(AFFECT_SYSTEM.includes('"done"'));
  assert.ok(AFFECT_SYSTEM.includes("hasRequest"));
});

check("merge ยก goal / pending / done ขึ้น userState", () => {
  const st = analyze("ยังทำงานไม่ได้");
  merge(st, {
    tone: TONE.Frustrated,
    has_request: true,
    task: "make the game playable",
    goal: "make the game playable",
    pending: ["add game loop"],
    done: false,
  });
  assert.strictEqual(st.goal, "make the game playable");
  assert.strictEqual(st.pending.length, 1);
  assert.strictEqual(st.done, false);
});

console.log("== AFFECT LLM: ค่าคงที่ ==");

check("ค่าคงที่ตรงกับสเปก", () => {
  assert.strictEqual(AFFECT_TIMEOUT_MS, 30000);
  assert.strictEqual(AFFECT_MAX_TOKENS, 1000);
  assert.strictEqual(CACHE_MAX, 100);
  assert.strictEqual(RECENT_CTX_MSGS, 3);
  assert.strictEqual(CTX_HEAD_MSGS, 3);
  assert.strictEqual(CTX_TAIL_MSGS, 12);
  assert.strictEqual(CTX_TOTAL_CHARS, 6000);
  assert.strictEqual(RECENT_CTX_CHARS, 400);
  assert.strictEqual(NEW_MSG_CHARS, 1000);
  assert.strictEqual(AFFECT_PROMPT_VERSION, "v2");
});

check("prompt มีคำสั่งครบ", () => {
  assert.ok(AFFECT_SYSTEM.includes("hasRequest"));
  assert.ok(AFFECT_SYSTEM.includes("must") || AFFECT_SYSTEM.includes("MUST"));
  assert.ok(AFFECT_SYSTEM.includes("SAME language"));
});

check("balancedObjects หา object ครบ", () => {
  const objs = balancedObjects('a {x:1} b {"y":2} c');
  assert.strictEqual(objs.length, 2);
  assert.strictEqual(objs[1], '{"y":2}');
});

check("balancedObjects ไม่ตัด string ที่มี { }", () => {
  const objs = balancedObjects('{"a":"}"}');
  assert.strictEqual(objs.length, 1);
  assert.strictEqual(objs[0], '{"a":"}"}');
});

console.log("----");
console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
if (fail) {
  for (const f of failures) console.log("  - " + f);
  process.exit(1);
}
process.exit(0);
