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
const AFFECT_PROMPT_VERSION = "v2";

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

/** กี่ข้อความแรกของแชทที่ส่งให้ LLM (จุดที่ผู้ใช้มักบอกเป้าหมาย) */
const CTX_HEAD_MSGS = 3;

/** กี่ข้อความท้ายสุดของแชทที่ส่งให้ LLM (จุดที่เห็นว่างานยังไม่เสร็จไหม) */
const CTX_TAIL_MSGS = 12;

/** งบตัวอักษรรวมของหน้าต่างประวัติที่ส่งให้ LLM */
const CTX_TOTAL_CHARS = 6000;

/** กี่ข้อความท้ายสุดของแชทที่ส่งให้ LLM เข้าใจบริบท */
const RECENT_CTX_MSGS = 3;

/** ตัดข้อความประวัติที่ส่งให้ LLM (ต่อข้อความ) */
const RECENT_CTX_CHARS = 400;

/** ตัดข้อความใหม่ที่ส่งให้ LLM */
const NEW_MSG_CHARS = 1000;

/** system prompt — เหมือนกันทุกตัวอักษรกับฝั่ง Rust */
const AFFECT_SYSTEM = `You are the "affect reader" of a coding assistant.
Read the user's LAST message, using the chat history for context, and classify it.

Return ONLY one JSON object (no prose, no markdown fence):
{"tone":"neutral","hasRequest":false,"task":"","goal":"","pending":[],"done":true}

Fields:
- "tone": one of neutral | frustrated | angry | confused | urgent | grateful
  — the emotion of the USER, not of you. neutral if the user is calm, polite, or just asking a question.
- "hasRequest": true if there is something the assistant can DO or ANSWER right now
  (edit/inspect code, run a command, write a file, explain something, answer a question).
- "task": the concrete request, in the SAME language as the user, WITHOUT any insult or profanity.
  One short sentence. If "hasRequest" is false, use "".
- "goal": the objective of this whole chat, in the SAME language as the user, WITHOUT profanity.
  Look back through the chat history for the objective. If the latest messages report that it is
  still not working yet, keep the SAME goal — do not invent a new one. Use "" if there is no goal yet.
- "pending": the concrete things still left to do, as a short list of strings (max 5).
  Include the goal itself when it is not finished yet. Use [] when everything is done.
- "done": true only if the goal is fully achieved and nothing is left pending.

Rules:
- Insults and profanity are NOT requirements and MUST NOT appear in "task", "goal" or "pending".
- If the message mixes an insult WITH a real request: "hasRequest"=true and "task"=ONLY the request.
- IMPORTANT: if the chat has a goal and the user says the result is still not working
  ("ยังทำงานไม่ได้", "ยังไม่ได้", "ยังพัง", "ก็มันเล่นไม่ได้", "ยังไม่เสร็จ") then the goal is NOT done:
  set "hasRequest"=true, "task"=the goal, "done"=false and "pending"=[the goal].
  Do NOT set hasRequest=false for such a message.
- "hasRequest"=false ONLY for greetings, pure venting/insults, or thanks/acknowledgements.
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

  // goal — ไม่มี = ว่าง (ข้อมูลเสริม → ไม่ทำให้ทั้งรอบล้ม)
  const goal = typeof v.goal === "string" ? v.goal.trim() : "";

  // pending — ไม่มี = ว่าง
  const pending = Array.isArray(v.pending)
    ? v.pending
        .filter((x) => typeof x === "string")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .slice(0, 5)
    : [];

  // done — ไม่มี = false
  let done = false;
  if (typeof v.done === "boolean") done = v.done;
  else if (typeof v.done === "string") done = v.done.trim().toLowerCase() === "true";

  return { tone, has_request: hasRequest, task, goal, pending, done };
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
  const goal = looseString(text, "goal") ?? "";
  const pending = looseArray(text, "pending");
  const doneRaw = looseScalar(text, "done");
  return {
    tone: tone == null ? TONE.Neutral : toneFromStr(tone),
    has_request: hasRequest === "true",
    task: String(task).trim(),
    goal: String(goal).trim(),
    pending,
    done: doneRaw != null && String(doneRaw).trim().toLowerCase() === "true",
  };
}

/** อ่าน array ของ string หลัง `"key":[...]` (loose) — เก็บเฉพาะข้อความใน quote */
function looseArray(text, key) {
  const rest = looseAfterKey(text, key);
  if (rest == null) return [];
  const body = rest.trimStart().replace(/^:/, "").trimStart();
  const open = body.indexOf("[");
  if (open === -1) return [];
  const inner = body.slice(open + 1);
  const close = inner.indexOf("]");
  if (close === -1) return [];
  return inner
    .slice(0, close)
    .split(",")
    .map((part) => {
      let p = part.trim();
      if (p.startsWith('"')) p = p.slice(1);
      else if (p.startsWith("'")) p = p.slice(1);
      if (p.endsWith('"')) p = p.slice(0, -1);
      else if (p.endsWith("'")) p = p.slice(0, -1);
      return p.trim();
    })
    .filter((s) => s.length > 0)
    .slice(0, 5);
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

/** เนื้อหาฝั่ง user ของ request: หัวแชท + ท้ายแชท + ข้อความใหม่ */
function buildUserContent(userText, history = []) {
  let s = "RECENT CHAT (may be empty):\n";
  const window = ctxWindow(history);
  if (!window || window.length === 0) {
    s += "(none)\n";
  } else {
    for (const [role, content] of window) {
      s += `[${role}] ${clip(content, RECENT_CTX_CHARS)}\n`;
    }
  }
  s += "\nNEW MESSAGE:\n";
  s += clip(userText, NEW_MSG_CHARS);
  return s;
}

/** เลือกข้อความที่ส่งให้ LLM — หัว 3 + ท้าย 12 (รวม ≤ CTX_TOTAL_CHARS) */
function ctxWindow(history = []) {
  const n = history.length;
  const headEnd = Math.min(CTX_HEAD_MSGS, n);
  const tailStart = Math.max(0, n - CTX_TAIL_MSGS);
  const out = [];
  for (let i = 0; i < headEnd; i++) out.push(history[i]);
  for (let i = tailStart; i < n; i++) {
    if (i < headEnd) continue;
    out.push(history[i]);
  }
  let total = 0;
  return out.filter(([, c]) => {
    const len = [...String(c ?? "")].length;
    if (total + len > CTX_TOTAL_CHARS && total > 0) return false;
    total += len;
    return true;
  });
}

/** สร้าง body สำหรับเรียก LLM */
function buildBody(model, userText, history = []) {
  return {
    model,
    messages: [
      { role: "system", content: AFFECT_SYSTEM },
      { role: "user", content: buildUserContent(userText, history) },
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
  // เป้าหมาย/งานค้างของแชท (รอบ #12) — มาจาก LLM ถ้ามี · goal ว่าง = ยังไม่มีเป้าหมายชัด
  if (String(parsed.goal ?? "").trim()) state.goal = String(parsed.goal).trim();
  state.pending = Array.isArray(parsed.pending) ? parsed.pending.slice() : [];
  state.done = !!parsed.done;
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
  history = [],
  model,
  baseUrl,
  apiKey,
  signal = null,
  timeoutMs = affectTimeoutMs(),
} = {}) {
  const key = cacheKey(userText, history);
  const hit = cacheGet(key);
  if (hit) return { ok: true, parsed: hit };

  if (!apiKey || !String(apiKey).trim()) return { ok: false, error: "no api key" };
  if (!model || !String(model).trim()) return { ok: false, error: "no model" };

  const body = buildBody(model, userText, history);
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
  CTX_HEAD_MSGS,
  CTX_TAIL_MSGS,
  CTX_TOTAL_CHARS,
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
  ctxWindow,
  buildBody,
  merge,
  analyze,
};
