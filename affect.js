// =====================================================================
// AFFECT — เข้าใจอารมณ์ผู้ใช้ + บริบทจริงของแชท
// =====================================================================
// ปัญหาที่แก้: ผู้ใช้คุยเรื่องเขียนโค้ด แล้วด่า agent → agent กลับมาอธิบายคำด่า
// เพราะ (1) โมเดลไม่รู้ว่าต้องแยก "อารมณ์" ออกจาก "เนื้อหางาน"
//         (2) คำหยาบยังอยู่ในข้อความ → โมเดลเอาไป "ค้นความหมาย" แทนที่จะทำงาน
//
// วิธีแก้ (ไม่กิน LLM call เพิ่ม — token thrift):
// 1. ตัดคำหยาบออกจากข้อความ (เก็บ code span ไว้) → โมเดลไม่เห็นคำที่จะไปอธิบาย
// 2. ตรวจอารมณ์ (โกรธ/หงุดหงิด/งง/เร่งด่วน/ขอบคุณ) → แปลงเป็นคำสั่งใน system prompt
//    "รับอารมณ์ 1 ประโยค แล้วทำงานต่อทันที" (ไม่อธิบาย ไม่ทะเลาะ ไม่ขอโทษซ้ำ)
// 3. เก็บ anchor ของแชท (เป้าหมายเดิม) + ข้อความล่าสุด → inject เป็น SESSION FOCUS
//    เพื่อให้โมเดลรู้ว่ากำลังคุยเรื่องอะไรจริง ๆ
//
// ⚠️ parity: คู่กับ `desktop/src-tauri/src/agent/affect.rs` (ฝั่ง Rust)
//    — ค่า/คำ/ลำดับต้องเหมือนกันทุกจุด (มี test ยืนยันทั้งสองฝั่ง)
// =====================================================================

"use strict";

// ---------------------------------------------------------------------
// อารมณ์ของผู้ใช้ที่ตรวจจับได้ (เรียงตามลำดับความสำคัญ)
// ---------------------------------------------------------------------
const TONE = {
  Neutral: "neutral",
  Frustrated: "frustrated",
  Angry: "angry",
  Confused: "confused",
  Urgent: "urgent",
  Grateful: "grateful",
};

// ---------------------------------------------------------------------
// คำหยาบ / คำด่า (ตัดออกจากข้อความก่อนส่งให้โมเดล)
// ---------------------------------------------------------------------
// คำหยาบภาษาไทย (match แบบ substring)
const PROFANITY_THAI = [
  "เหี้ย",
  "สัส",
  "ควาย",
  "ควย",
  "โง่",
  "ปัญญาอ่อน",
  "ห่วย",
  "ไร้ประโยชน์",
  "โหดหมา",
  "มึง",
];

// คำหยาบภาษาอังกฤษ (match แบบ whole-word แบบ ASCII)
const PROFANITY_EN = [
  "fuck",
  "fucking",
  "shit",
  "idiot",
  "stupid",
  "moron",
  "useless",
  "dumb",
  "asshole",
  "bitch",
];

// ---------------------------------------------------------------------
// คำที่บอกว่า "มีคำขอจริง" (actionable)
// ---------------------------------------------------------------------
const ACTION_THAI = [
  "แก้",
  "ทำ",
  "ช่วย",
  "เพิ่ม",
  "เปลี่ยน",
  "ปรับ",
  "สร้าง",
  "ลบ",
  "ย้าย",
  "แยก",
  "โฟกัส",
  "สนใจ",
  "ตรวจ",
  "ทดสอบ",
  "รัน",
  "เปิด",
  "ปิด",
  "ต่อ",
  "พัฒนา",
  "ต้อง",
  "ควร",
  "อยาก",
  "ปัญหา",
  "บั๊ก",
  "พัง",
  "ผิด",
  "ไม่ผ่าน",
  // คำขอที่พบบ่อยที่รายการเดิมพลาด (เช่น "คำนวณ 7*6 ให้ฉัน")
  "คำนวณ",
  "ใช้",
  "อ่าน",
  "เขียน",
  "ค้นหา",
  "สรุป",
  "แสดง",
  "บอก",
  "อธิบาย",
  "วิเคราะห์",
  "ออกแบบ",
  "ติดตั้ง",
  "แปลง",
  "เช็ค",
  "เรียก",
  "เครื่องมือ",
  "รีวิว",
  "ดึง",
  "บันทึก",
  "วาง",
  "ให้ฉัน",
  "ให้แก้",
  "ให้ทำ",
  "ให้หน่อย",
  "ให้ด้วย",
  "รบกวน",
  "ขอให้",
];

const ACTION_EN = [
  "error",
  "fail",
  "bug",
  "issue",
  "fix",
  "add",
  "change",
  "update",
  "build",
  "create",
  "remove",
  "move",
  "check",
  "test",
  "run",
  "need",
  "should",
  "please",
  "want",
  "broken",
  // เพิ่มเติม: คำสั่งที่พบบ่อยในงานจริง (ไม่ตรงกับคำเดียวในไทย)
  "calculate",
  "compute",
  "search",
  "summarize",
  "translate",
  "convert",
  "analyze",
  "install",
  "download",
  "display",
  "show",
  "help",
  "describe",
  "explain",
  "review",
  "deploy",
  "commit",
  "merge",
  "refactor",
  "debug",
  "generate",
  "fetch",
  "parse",
  "optimize",
];

// ---------------------------------------------------------------------
// คำบอกอารมณ์
// ---------------------------------------------------------------------
const FRUSTRATION_THAI = [
  "โกรธ",
  "หงุดหงิด",
  "ใช้ไม่ได้",
  "ไม่ทำงาน",
  "พัง",
  "ยังไม่",
  "อีกแล้ว",
  "เบื่อ",
  "โหด",
  "ปวดหัว",
  "เสียความ",
];

const FRUSTRATION_EN = [
  "still not",
  "not working",
  "doesn't work",
  "broken",
  "frustrat",
  "annoying",
  "ridiculous",
];

const CONFUSION_THAI = ["งง", "ไม่เข้าใจ", "สงสัย", "ไม่รู้ว่า", "เข้าใจไหม"];

const CONFUSION_EN = [
  "confused",
  "don't understand",
  "not sure",
  "unclear",
  "how does",
  "how do i",
];

const URGENT_THAI = ["ด่วน", "เดี๋ยวนี้", "ด่วนๆ", "เร็ว", "รีบ", "ตอนนี้", "ทันที"];

const URGENT_EN = ["asap", "urgent", "quickly", "right now", "hurry", "immediately"];

const GRATITUDE_THAI = ["ขอบคุณ", "ขอบใจ", "ดีมาก"];

const GRATITUDE_EN = ["thanks", "thank you", "appreciate"];

// ---------------------------------------------------------------------
// helper: whole-word แบบ ASCII (เหมือน \b ของ JS ที่ใช้ [A-Za-z0-9_])
// ---------------------------------------------------------------------
const isWordChar = (c) => /[A-Za-z0-9_]/.test(c);

// เทียบ ASCII แบบ case-insensitive โดยไม่เปลี่ยนความยาวสตริง
// (toLowerCase() บางตัวให้ความยาวไม่เท่าเดิม → index เลื่อน)
const asciiLower = (c) => (c >= "A" && c <= "Z" ? c.toLowerCase() : c);

function findAsciiWord(hay, needleLower) {
  const n = needleLower.length;
  if (!n || hay.length < n) return -1;
  for (let i = 0; i + n <= hay.length; i++) {
    let ok = true;
    for (let k = 0; k < n; k++) {
      if (asciiLower(hay[i + k]) !== needleLower[k]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const beforeOk = i === 0 || !isWordChar(hay[i - 1]);
    const afterOk = i + n === hay.length || !isWordChar(hay[i + n]);
    if (beforeOk && afterOk) return i;
  }
  return -1;
}

// ---------------------------------------------------------------------
// แยก code span ออกจากข้อความธรรมดา (เก็บไว้ไม่ให้ถูกตัดคำหยาบ)
// ---------------------------------------------------------------------
// คืนรายการส่วนของข้อความ: [เป็น code span หรือไม่, ข้อความ]
function splitCodeSpans(text) {
  const parts = [];
  let i = 0;
  let last = 0;
  while (i < text.length) {
    // ```...``` (fenced)
    if (text.slice(i, i + 3) === "```") {
      const rel = text.indexOf("```", i + 3);
      if (rel !== -1) {
        const end = rel + 3;
        if (last < i) parts.push([false, text.slice(last, i)]);
        parts.push([true, text.slice(i, end)]);
        last = end;
        i = end;
        continue;
      }
    }
    // `...` (inline)
    if (text[i] === "`") {
      const rel = text.indexOf("`", i + 1);
      if (rel !== -1) {
        const end = rel + 1;
        if (last < i) parts.push([false, text.slice(last, i)]);
        parts.push([true, text.slice(i, end)]);
        last = end;
        i = end;
        continue;
      }
    }
    i++;
  }
  if (last < text.length) parts.push([false, text.slice(last)]);
  if (!parts.length) parts.push([false, text]);
  return parts;
}

// ---------------------------------------------------------------------
// รวมช่องว่าง + เอา space หน้าเครื่องหมายวรรคตอนออก
// ---------------------------------------------------------------------
function collapseSpaces(s) {
  let t = "";
  let prevSpace = false;
  for (const ch of s) {
    if (ch === " " || ch === "\t") {
      if (!prevSpace) t += " ";
      prevSpace = true;
    } else {
      t += ch;
      prevSpace = false;
    }
  }
  // space ก่อน , . ! ? ; : → ตัด
  let out = "";
  const chars = [...t];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c === " " && i + 1 < chars.length && ",.!?;:".includes(chars[i + 1])) {
      i++;
      continue;
    }
    out += c;
  }
  return out.trim();
}

// ---------------------------------------------------------------------
// ตัดคำหยาบออกจากส่วนที่ไม่ใช่ code
// ---------------------------------------------------------------------
function stripProfanitySegment(seg) {
  let s = seg;
  let hit = false;
  for (;;) {
    let best = null; // {start, end, isThai}
    for (const t of PROFANITY_THAI) {
      const i = s.indexOf(t);
      if (i !== -1 && (best === null || i < best.start)) {
        best = { start: i, end: i + t.length, isThai: true };
      }
    }
    for (const t of PROFANITY_EN) {
      const i = findAsciiWord(s, t);
      if (i !== -1 && (best === null || i < best.start)) {
        best = { start: i, end: i + t.length, isThai: false };
      }
    }
    if (!best) break;
    hit = true;
    let start = best.start;
    if (best.isThai) {
      // JS: `(?:ไอ้\s*)?(?:เหี้ย|...)` → ตัดคำนำหน้า "ไอ้" ติดไปด้วย
      const before = s.slice(0, start);
      const trimmed = before.replace(/\s+$/, "");
      if (trimmed.endsWith("ไอ้")) {
        start = trimmed.length - "ไอ้".length;
      }
    }
    s = s.slice(0, start) + " " + s.slice(best.end);
  }
  return [s, hit];
}

// ---------------------------------------------------------------------
// ตัดคำหยาบออกจากข้อความทั้งข้อความ (เก็บ code span ไว้)
// → [ข้อความใหม่, เจอคำหยาบไหม]
// ---------------------------------------------------------------------
function stripProfanity(text) {
  let out = "";
  let hit = false;
  for (const [isCode, seg] of splitCodeSpans(String(text ?? ""))) {
    if (isCode) {
      out += seg;
    } else {
      const [cleaned, h] = stripProfanitySegment(seg);
      hit = hit || h;
      out += collapseSpaces(cleaned);
    }
  }
  return [out, hit];
}

// ---------------------------------------------------------------------
// ทำความสะอาดข้อความ: ถ้าเป็นแค่คำบ่น (ไม่มีคำขอจริง) → คืนค่าว่าง
// ---------------------------------------------------------------------
function hasActionableRequest(text) {
  const s = String(text ?? "");
  for (const k of ACTION_THAI) {
    if (s.includes(k)) return true;
  }
  const lower = s.toLowerCase();
  for (const k of ACTION_EN) {
    if (lower.includes(k.toLowerCase())) return true;
  }
  return false;
}

function cleanProjectContext(value) {
  const [cleaned, hit] = stripProfanity(value);
  if (hit && !hasActionableRequest(cleaned)) return "";
  return cleaned;
}

// ---------------------------------------------------------------------
// ตรวจอารมณ์
// ---------------------------------------------------------------------
const containsTh = (text, list) => list.some((k) => text.includes(k));
const containsEn = (text, list) => list.some((k) => findAsciiWord(text, k) !== -1);

// ตรวจอารมณ์จากข้อความ (โกรธ > งง > เร่งด่วน > ขอบคุณ > หงุดหงิด > ปกติ)
function detectTone(text, profanity) {
  if (profanity) return TONE.Angry;
  if (containsTh(text, CONFUSION_THAI) || containsEn(text, CONFUSION_EN)) return TONE.Confused;
  if (containsTh(text, URGENT_THAI) || containsEn(text, URGENT_EN)) return TONE.Urgent;
  if (containsTh(text, GRATITUDE_THAI) || containsEn(text, GRATITUDE_EN)) return TONE.Grateful;
  if (containsTh(text, FRUSTRATION_THAI) || containsEn(text, FRUSTRATION_EN)) return TONE.Frustrated;
  return TONE.Neutral;
}

// วิเคราะห์ข้อความผู้ใช้ล่าสุด → อารมณ์ + เนื้อหาที่สะอาดแล้ว
function analyze(text) {
  const original = String(text ?? "");
  const [cleaned, profanity] = stripProfanity(original);
  const actionable = hasActionableRequest(cleaned);
  const tone = detectTone(original, profanity);
  // task/source: รอบ #11 — LLM จะเติมทับภายหลัง (affect-llm.js) · ตอนนี้ = regex
  return { tone, profanity, actionable, cleaned, task: cleaned, original, source: "regex" };
}

// ---------------------------------------------------------------------
// SESSION FOCUS — เป้าหมายเดิมของแชท + ข้อความล่าสุด
// ---------------------------------------------------------------------
function clip(s, n) {
  const chars = [...String(s ?? "")];
  if (chars.length <= n) return String(s ?? "");
  return chars.slice(0, n).join("") + "…";
}

// สร้างบล็อก SESSION FOCUS → string | null (ไม่มีข้อความผู้ใช้เลย = ไม่ต้อง inject)
function focusBlock(prepared) {
  const anchor = prepared.find((m) => m.role === "user");
  if (!anchor) return null;
  let lastUser = "";
  for (let i = prepared.length - 1; i >= 0; i--) {
    if (prepared[i].role === "user") {
      lastUser = prepared[i].content;
      break;
    }
  }
  let b = "== SESSION FOCUS ==\n";
  b += `- Original goal of this chat: "${clip(anchor.content, 300)}"\n`;
  if (lastUser !== anchor.content) {
    b += `- Most recent thing the user said: "${clip(lastUser, 200)}"\n`;
  }
  b += "- Later messages refine that goal; only a clear topic change replaces it. Use this focus to understand short or emotional follow-ups instead of restarting from scratch.";
  return b;
}

// ---------------------------------------------------------------------
// ข้อความสั่งโมเดล
// ---------------------------------------------------------------------
// ข้อความที่ส่งแทนงาน เมื่อผู้ใช้บ่นแต่ไม่ได้บอกว่าจะให้ทำอะไร
const REFRAMED_TASK =
  "(The user's latest message carried emotion but contained no concrete request. Reply in the SAME language the user used (Thai message -> reply in Thai), in 1-3 short sentences: first acknowledge the emotion naturally and briefly — do not repeat the profanity, do not lecture, do not apologise repeatedly — then ask ONE specific question about what to do next, grounded in the SESSION FOCUS below. Do not call any tools.)";

// กฎใน system prompt เมื่อผู้ใช้มีอารมณ์
function toneBlock(state) {
  if (state.tone === TONE.Neutral && !state.profanity) return null;
  let b = "== USER TONE & REAL CONTEXT ==\n";
  b += `- The user's latest message carries emotion: ${state.tone} (profanity present: ${state.profanity ? "yes" : "no"}).\n`;
  b += "- That emotion is NOT a request and NOT feedback about the project. Never explain, translate, define, quote or repeat the profanity. Never scold the user and never lecture them about their tone.\n";
  b += "- Reply in the SAME language the user used (Thai message -> answer in Thai; English message -> answer in English).\n";
  if (state.actionable) {
    b += "- The message DOES contain a concrete request: acknowledge the emotion in ONE short sentence (max ~12 words), then do the work immediately. One acknowledgement only, no repeated apologies.\n";
  } else {
    b += "- The message contains NO concrete request: reply in 1-3 short sentences — acknowledge briefly, then ask ONE specific question about what to do next, grounded in the SESSION FOCUS below. Do not call tools.\n";
  }
  b += "- Whatever the mood, the work itself still matters more than the mood.";
  return b;
}

// ---------------------------------------------------------------------
// เตรียมประวัติแชท (anchor + ท้าย + งบตัวอักษร)
// ---------------------------------------------------------------------
// ⚠️ parity: คู่กับ prepare_session_history ใน affect.rs — ค่าเท่ากันทุกจุด
// ค่า default = CONFIG.maxHistoryMsgs / maxHistoryChars / maxHistoryTotalChars (JS)
function prepareSessionHistory(history, maxMsgs = 8, maxChars = 1200, maxTotalChars = 8000) {
  const valid = (Array.isArray(history) ? history : [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: clip(cleanProjectContext(m.content), maxChars) }))
    .filter((m) => m.content.length > 0);
  if (!valid.length) return [];

  // anchor = ข้อความผู้ใช้แรกของแชท (เป้าหมายเดิม)
  const anchorIdx = valid.findIndex((m) => m.role === "user");
  const anchor = anchorIdx === -1 ? null : valid[anchorIdx];

  // ท้ายสุด (ใหม่สุดก่อน) + anchor
  const recent = valid.slice(Math.max(0, valid.length - maxMsgs));
  let ordered;
  if (anchor && !recent.includes(anchor)) {
    const keep = Math.max(0, maxMsgs - 1);
    ordered = [anchor, ...recent.slice(Math.max(0, recent.length - keep))];
  } else {
    ordered = recent;
  }

  const selected = [];
  let budget = maxTotalChars;
  if (anchor) {
    selected.push(anchor);
    budget -= [...anchor.content].length;
  }
  const tail = [];
  for (let i = ordered.length - 1; i >= 0 && budget > 0; i--) {
    const msg = ordered[i];
    if (msg === anchor) continue;
    const room = Math.min(maxChars, budget);
    const content = [...msg.content].slice(0, room).join("");
    if (!content) continue;
    tail.unshift({ role: msg.role, content });
    budget -= [...content].length;
  }
  return anchor ? [anchor, ...tail] : tail;
}

// ---------------------------------------------------------------------
// ย่อผล tool ให้เหลือ 1 บรรทัดเดียว (streaming tool-output)
// ⚠️ parity: คู่กับ preview_tool_result ใน mod.rs
// ---------------------------------------------------------------------
function previewToolResult(s, n) {
  const flat = String(s ?? "")
    .replace(/[\r\n]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  const chars = [...flat];
  if (chars.length <= n) return flat;
  return chars.slice(0, n).join("") + "…";
}

module.exports = {
  TONE,
  PROFANITY_THAI,
  PROFANITY_EN,
  ACTION_THAI,
  ACTION_EN,
  FRUSTRATION_THAI,
  FRUSTRATION_EN,
  CONFUSION_THAI,
  CONFUSION_EN,
  URGENT_THAI,
  URGENT_EN,
  GRATITUDE_THAI,
  GRATITUDE_EN,
  REFRAMED_TASK,
  splitCodeSpans,
  collapseSpaces,
  stripProfanitySegment,
  stripProfanity,
  hasActionableRequest,
  cleanProjectContext,
  detectTone,
  analyze,
  clip,
  focusBlock,
  toneBlock,
  prepareSessionHistory,
  previewToolResult,
};
