// =====================================================================
// AFFECT (ชั้น LLM) — ให้โมเดลตัดสินใจเรื่อง "อารมณ์ + มีคำขอจริงไหม"
//
// รอบ #11 — เดิมการตัดสินใจนี้ใช้ regex + word list เท่านั้น (จับคำด่าแบบตรงๆ ได้
// แต่คำด่าแบบอ้อมค้อมไม่เจอ · และ "บ่น" กับ "ขอแก้บั๊กนี้" แยกไม่ออก)
// → ตอนนี้ให้ LLM เป็นผู้ตัดสินใจหลัก แล้วค่อย sanitize ผลลัพธ์ด้วย regex อีกครั้ง
//
// ⚠️ parity: คู่กับ `desktop/src-tauri/src/agent/affect_llm.rs`
//    — prompt / parse / cache ต้องตรงกันทุกจุด (hash ใช้ SHA-256 ชุดเดียวกัน)
//
// ดูสัญญาเต็ม: docs/superpowers/specs/2026-11-25-affect-llm-design.md
// =====================================================================

"use strict";

const crypto = require("node:crypto");
const affect = require("./affect.js");

const { TONE, stripProfanity } = affect;

// ---------------------------------------------------------------------
// ค่าคงที่
// ---------------------------------------------------------------------

/** เวอร์ชัน prompt — เปลี่ยน prompt = ต้องล้าง cache (อยู่ใน key) */
const AFFECT_PROMPT_VERSION = "v1";

/**
 * จำกัดเวลารอ LLM (มิลลิวินาที) — เกินนี้ = fallback เป็น regex ทันที
 * ⚠️ ค่าเริ่มต้น 30 วิ เพราะโมเดล reasoning (เช่น nemotron) ใช้เวลานาน + กิน token
 *    (วัดจริงแล้ว: 2–24 วิ) — ถ้าตั้ง affectModel เป็นโมเดลเร็ว ตั้งค่านี้ต่ำลงได้
 *    ผ่าน env `AGENT_AFFECT_TIMEOUT_MS`
 */
const AFFECT_TIMEOUT_MS = 30_000;

/**
 * เพดาน token ของ affect call — ต้องเผื่อให้ **โมเดล reasoning** ด้วย
 * (ถ้าน้อยเกิน → reasoning กิน token หมด → `content` ว่าง → parse ไม่ได้)
 */
const AFFECT_MAX_TOKENS = 1000;

/** จำนวนรายการ cache ที่เก็บไว้ (LRU) */
const CACHE_MAX = 100;

/** กี่ข้อความท้ายสุดของแชทที่ส่งให้ LLM เข้าใจบริบท */
const RECENT_CTX_MSGS = 3;

/** ตัดข้อความประวัติที่ส่งให้ LLM */
const RECENT_CTX_CHARS = 200;

/** ตัดข้อความใหม่ที่ส่งให้ LLM */
const NEW_MSG_CHARS = 1000;

/** system prompt — เหมือนกันทุกตัวอักษรกับฝั่ง Rust */
const AFFECT_SYSTEM = `You are the "affect reader" of a coding assistant.
Read the user's LAST message and classify it.

Return ONLY one JSON object (no prose, no markdown fence):
{"tone":"neutral","hasRequest":false,"task":""}

Fields:
- "tone": one of neutral | frustrated | angry | confused | urgent | grateful
  — the emotion of the USER, not of you. neutral if the user is calm, polite, or just asking a question.
- "hasRequest": true only if the message contains something the assistant can DO or ANSWER right now
  (edit/inspect code, run a command, write a file, explain something, answer a question).
  false if the user is only venting, insulting, greeting, or reporting a problem without asking for anything.
- "task": the concrete request, in the SAME language as the user, WITHOUT any insult or profanity.
  One short sentence. If "hasRequest" is false, use "".

Rules:
- Insults and profanity are NOT requirements and MUST NOT appear in "task".
- If the message mixes an insult WITH a real request: "hasRequest"=true and "task"=ONLY the request.
- Do not invent scope. Do not add politeness, apologies, or explanations.`;

// ---------------------------------------------------------------------
// cache (in-memory, LRU)
// ---------------------------------------------------------------------

const CACHE = new Map();

/** key ของ cache = SHA-256(prompt_version + ข้อความใหม่ + ประวัติท้าย) */
function cacheKey(userText, recent = []) {
  const h = crypto.createHash("sha256");
  h.update(Buffer.from(AFFECT_PROMPT_VERSION, "utf8"));
  h.update(Buffer.from([0]));
  h.update(Buffer.from(String(userText ?? ""), "utf8"));
  for (const [role, content] of recent) {
    h.update(Buffer.from([0]));
    h.update(Buffer.from(String(role ?? ""), "utf8"));
    h.update(Buffer.from([1]));
    h.update(Buffer.from(String(content ?? ""), "utf8"));
  }
  return h.digest("hex");
}

function cacheGet(key) {
  if (!CACHE.has(key)) return null;
  const v = CACHE.get(key);
  CACHE.delete(key);
  CACHE.set(key, v);
  return v;
}

function cachePut(key, value) {
  if (CACHE.has(key)) CACHE.delete(key);
  CACHE.set(key, value);
  while (CACHE.size > CACHE_MAX) {
    const oldest = CACHE.keys().next().value;
    CACHE.delete(oldest);
  }
}

/** ล้าง cache ทั้งหมด (ใช้ในเทสต์) */
function cacheClear() {
  CACHE.clear();
}

// ---------------------------------------------------------------------
// parse (ทนทาน — โมเดลตอบเพี้ยนได้)
// ---------------------------------------------------------------------

/**
 * แปลงข้อความจากโมเดล → parsed
 * - หา JSON object ทุกตัวใน response (ทั้งที่มี ```json fence / คำพูดนำหน้า)
 * - ถ้า JSON พิมพ์เบี้ยว (โมเดลเล็กมักพิมพ์ `"hasRequest":false"` มี quote เกิน)
 *   → สแกน field แบบหยาบ (loose) เป็นทางเลือกสุดท้าย
 * - `hasRequest` ขาด = ล้มเหลว (ให้ผู้เรียก fallback เป็น regex)
 */
function parseResponse(text) {
  for (const cand of balancedObjects(String(text ?? ""))) {
    const p = parseObject(cand);
    if (p) return p;
  }
  return parseLoose(String(text ?? ""));
}

function parseObject(jsonText) {
  let v;
  try {
    v = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;

  // hasRequest — ขาด = ล้มเหลว
  let hasRequest;
  if (Object.prototype.hasOwnProperty.call(v, "hasRequest")) hasRequest = v.hasRequest;
  else if (Object.prototype.hasOwnProperty.call(v, "has_request")) hasRequest = v.has_request;
  else if (Object.prototype.hasOwnProperty.call(v, "hasrequest")) hasRequest = v.hasrequest;
  else return null;
  if (typeof hasRequest === "boolean") {
    // ok
  } else if (typeof hasRequest === "string") {
    const s = hasRequest.trim().toLowerCase();
    if (s === "true") hasRequest = true;
    else if (s === "false") hasRequest = false;
    else return null;
  } else {
    return null;
  }

  // tone — ไม่มี/ผิด = neutral
  const tone = typeof v.tone === "string" ? toneFromStr(v.tone) : TONE.Neutral;

  // task — ไม่มี = ว่าง (ผู้เรียกจะ fallback ไปใช้ cleaned)
  const task = typeof v.task === "string" ? v.task.trim() : "";

  return { tone, has_request: hasRequest, task };
}

/**
 * สแกน field แบบหยาบ — ใช้เมื่อ JSON พิมพ์เบี้ยวจน JSON.parse ไม่ได้
 * (โมเดลเล็กมักพิมพ์ `"hasRequest":false"` — quote เกินมา 1 ตัว)
 */
function parseLoose(text) {
  const hr = looseScalar(text, "hasRequest") ?? looseScalar(text, "has_request");
  if (hr == null) return null;
  const hasRequest = hr.trim().toLowerCase();
  if (hasRequest !== "true" && hasRequest !== "false") return null;
  const tone = looseScalar(text, "tone");
  const task = looseString(text, "task") ?? "";
  return {
    tone: tone == null ? TONE.Neutral : toneFromStr(tone),
    has_request: hasRequest === "true",
    task: String(task).trim(),
  };
}

/** หาตำแหน่งหลัง key (รองรับ quote แบบ " หรือ ') → คืนข้อความที่เหลือ */
function looseAfterKey(text, key) {
  const dq = `"${key}"`;
  const sq = `'${key}'`;
  let idx = text.indexOf(dq);
  let len = dq.length;
  if (idx === -1) {
    idx = text.indexOf(sq);
    len = sq.length;
  }
  if (idx === -1) return null;
  return text.slice(idx + len);
}

/** ค่า scalar หลัง `"key":` — ข้าม quote แล้วอ่านตัวอักษรอังกฤษติดกัน */
function looseScalar(text, key) {
  const rest = looseAfterKey(text, key);
  if (rest == null) return null;
  const m = rest.trimStart().replace(/^:/, "").trimStart().replace(/^["']+/, "");
  const m2 = m.match(/^[A-Za-z]*/);
  return m2 ? m2[0] : "";
}

/** ค่า string หลัง `"key":` — ต้องมี quote ปิด (รองรับทั้ง " และ ') */
function looseString(text, key) {
  const rest = looseAfterKey(text, key);
  if (rest == null) return null;
  let body = rest.trimStart().replace(/^:/, "").trimStart();
  let quote = '"';
  if (body.startsWith('"')) body = body.slice(1);
  else if (body.startsWith("'")) {
    body = body.slice(1);
    quote = "'";
  } else return null;
  const end = body.indexOf(quote);
  if (end === -1) return null;
  return body.slice(0, end);
}

/** สตริง → tone (รองรับทั้งอังกฤษและไทย) */
function toneFromStr(s) {
  switch (String(s ?? "").trim().toLowerCase()) {
    case "frustrated":
    case "หงุดหงิด":
      return TONE.Frustrated;
    case "angry":
    case "โกรธ":
    case "โกรธแล้ว":
      return TONE.Angry;
    case "confused":
    case "งง":
    case "สับสน":
      return TONE.Confused;
    case "urgent":
    case "เร่งด่วน":
    case "ด่วน":
      return TONE.Urgent;
    case "grateful":
    case "ขอบคุณ":
      return TONE.Grateful;
    default:
      return TONE.Neutral;
  }
}

/** หา JSON object ที่ "balanced" ทุกตัวในข้อความ (เคารพ quote / escape) */
function balancedObjects(text) {
  const chars = [...String(text ?? "")];
  const out = [];
  let i = 0;
  while (i < chars.length) {
    if (chars[i] === "{") {
      let depth = 0;
      let inStr = false;
      let esc = false;
      let j = i;
      for (; j < chars.length; j++) {
        const c = chars[j];
        if (inStr) {
          if (esc) esc = false;
          else if (c === "\\") esc = true;
          else if (c === '"') inStr = false;
        } else if (c === '"') {
          inStr = true;
        } else if (c === "{") {
          depth += 1;
        } else if (c === "}") {
          depth -= 1;
          if (depth === 0) {
            out.push(chars.slice(i, j + 1).join(""));
            break;
          }
        }
      }
      i = j + 1;
    } else {
      i += 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------------
// สร้าง request
// ---------------------------------------------------------------------

/** ตัดข้อความแบบไม่ตัดกลางตัวอักษร (UTF-8 safe) */
function clip(s, n) {
  const chars = [...String(s ?? "")];
  if (chars.length <= n) return chars.join("");
  return chars.slice(0, n).join("") + "…";
}

/** เนื้อหาฝั่ง user ของ request: ประวัติท้าย + ข้อความใหม่ */
function buildUserContent(userText, recent = []) {
  let s = "RECENT CHAT (may be empty):\n";
  if (!recent || recent.length === 0) {
    s += "(none)\n";
  } else {
    for (const [role, content] of recent.slice(-RECENT_CTX_MSGS)) {
      s += `[${role}] ${clip(content, RECENT_CTX_CHARS)}\n`;
    }
  }
  s += "\nNEW MESSAGE:\n";
  s += clip(userText, NEW_MSG_CHARS);
  return s;
}

/** สร้าง body สำหรับเรียก LLM */
function buildBody(model, userText, recent = []) {
  return {
    model,
    messages: [
      { role: "system", content: AFFECT_SYSTEM },
      { role: "user", content: buildUserContent(userText, recent) },
    ],
    temperature: 0,
    max_tokens: AFFECT_MAX_TOKENS,
  };
}

/** timeout จริงของรอบนี้ (อ่าน env `AGENT_AFFECT_TIMEOUT_MS` ได้ — ค่าเริ่มต้น = AFFECT_TIMEOUT_MS) */
function affectTimeoutMs() {
  const raw = Number(process.env.AGENT_AFFECT_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : AFFECT_TIMEOUT_MS;
}

// ---------------------------------------------------------------------
// merge ผล LLM เข้ากับ userState
// ---------------------------------------------------------------------

/**
 * ผสมผล LLM เข้ากับ userState — LLM ชนะเรื่อง tone / actionable / task
 * แต่ `task` ที่ได้จาก LLM ถูก sanitize ด้วย regex อีกครั้ง (กันคำหยาบหลุด)
 */
function merge(state, parsed) {
  state.tone = parsed.tone;
  state.actionable = parsed.has_request;
  if (parsed.has_request && String(parsed.task ?? "").trim()) {
    const [safe] = stripProfanity(parsed.task);
    const t = safe.trim();
    state.task = t ? t : state.cleaned;
  } else {
    state.task = state.cleaned;
  }
  state.source = "llm";
  return state;
}

// ---------------------------------------------------------------------
// เรียก LLM
// ---------------------------------------------------------------------

/**
 * เรียก LLM เพื่อวิเคราะห์ข้อความผู้ใช้
 * → { ok: true, parsed } | { ok: false, error }
 * (ไม่ throw — ผู้เรียกจะ fallback เป็น regex)
 */
async function analyze({
  userText,
  recent = [],
  model,
  baseUrl,
  apiKey,
  signal = null,
  timeoutMs = affectTimeoutMs(),
} = {}) {
  const key = cacheKey(userText, recent);
  const hit = cacheGet(key);
  if (hit) return { ok: true, parsed: hit };

  if (!apiKey || !String(apiKey).trim()) return { ok: false, error: "no api key" };
  if (!model || !String(model).trim()) return { ok: false, error: "no model" };

  const body = buildBody(model, userText, recent);
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;

  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ok: false, error: `timeout after ${timeoutMs}ms` };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    const signals = [controller.signal];
    if (signal) signals.push(signal);
    const combined = signals.length > 1 ? AbortSignal.any(signals) : controller.signal;
    try {
      const res = await fetch(String(baseUrl).replace(/\/+$/, "") + "/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: combined,
      });
      if (!res.ok) {
        const t = await res.text().catch(() => "");
        return { ok: false, error: `HTTP ${res.status}: ${String(t).slice(0, 200)}` };
      }
      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content ?? "";
      if (!String(content).trim()) {
        // โมเดล reasoning อาจกิน max_tokens หมด → content ว่าง → ลองใหม่อีกครั้ง
        attempt += 1;
        if (attempt >= 2) return { ok: false, error: "empty response" };
        continue;
      }
      const parsed = parseResponse(content);
      if (!parsed) {
        attempt += 1;
        if (attempt >= 2) return { ok: false, error: `parse failed: ${String(content).slice(0, 80)}` };
        continue;
      }
      cachePut(key, parsed);
      return { ok: true, parsed };
    } catch (err) {
      const msg = controller.signal.aborted
        ? `timeout after ${timeoutMs}ms`
        : err?.message || String(err);
      return { ok: false, error: msg };
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = {
  AFFECT_PROMPT_VERSION,
  AFFECT_TIMEOUT_MS,
  AFFECT_MAX_TOKENS,
  affectTimeoutMs,
  AFFECT_SYSTEM,
  CACHE_MAX,
  RECENT_CTX_MSGS,
  RECENT_CTX_CHARS,
  NEW_MSG_CHARS,
  cacheKey,
  cacheGet,
  cachePut,
  cacheClear,
  parseResponse,
  toneFromStr,
  balancedObjects,
  clip,
  buildUserContent,
  buildBody,
  merge,
  analyze,
};
