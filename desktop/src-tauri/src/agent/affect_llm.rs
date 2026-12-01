//! AFFECT (ชั้น LLM) — ให้โมเดลตัดสินใจเรื่อง "อารมณ์ + มีคำขอจริงไหม"
//!
//! รอบ #11 — เดิมการตัดสินใจนี้ใช้ regex + word list เท่านั้น (จับคำด่าแบบตรงๆ ได้
//! แต่คำด่าแบบอ้อมค้อมไม่เจอ · และ "บ่น" กับ "ขอแก้บั๊กนี้" แยกไม่ออก)
//! → ตอนนี้ให้ LLM เป็นผู้ตัดสินใจหลัก แล้วค่อย sanitize ผลลัพธ์ด้วย regex อีกครั้ง
//!
//! ⚠️ parity: คู่กับ `affect-llm.js` — prompt / parse / cache ต้องตรงกันทุกจุด
//!    (hash ใช้ SHA-256 ชุดเดียวกัน → ค่า key เท่ากันทั้ง 2 ฝั่ง)
//!
//! ดูสัญญาเต็ม: docs/superpowers/specs/2026-11-25-affect-llm-design.md

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::affect::{strip_profanity, Tone, UserState};
use super::llm::LlmClient;
use crate::config::Config;

// ---------------------------------------------------------------------
// ค่าคงที่
// ---------------------------------------------------------------------

/// เวอร์ชัน prompt — เปลี่ยน prompt = ต้องล้าง cache (อยู่ใน key)
pub const AFFECT_PROMPT_VERSION: &str = "v2";

/// จำกัดเวลารอ LLM (มิลลิวินาที) — เกินนี้ = fallback เป็น regex ทันที
/// ⚠️ ค่าเริ่มต้น 30 วิ เพราะโมเดล reasoning (เช่น nemotron) ใช้เวลานาน + กิน token
///    (วัดจริงแล้ว: 2–24 วิ) — ถ้าตั้ง affectModel เป็นโมเดลเร็ว ตั้งค่านี้ต่ำลงได้
///    ผ่าน env `AGENT_AFFECT_TIMEOUT_MS`
pub const AFFECT_TIMEOUT_MS: u64 = 30_000;

/// เพดาน token ของ affect call — ต้องเผื่อให้ **โมเดล reasoning** ด้วย
/// (ถ้าน้อยเกิน → reasoning กิน token หมด → `content` ว่าง → parse ไม่ได้)
pub const AFFECT_MAX_TOKENS: u32 = 1000;

/// จำนวนรายการ cache ที่เก็บไว้ (LRU)
pub const CACHE_MAX: usize = 100;

/// กี่ข้อความแรกของแชทที่ส่งให้ LLM (จุดที่ผู้ใช้มักบอกเป้าหมาย)
pub const CTX_HEAD_MSGS: usize = 3;

/// กี่ข้อความท้ายสุดของแชทที่ส่งให้ LLM (จุดที่เห็นว่างานยังไม่เสร็จไหม)
pub const CTX_TAIL_MSGS: usize = 12;

/// งบตัวอักษรรวมของหน้าต่างประวัติที่ส่งให้ LLM
pub const CTX_TOTAL_CHARS: usize = 6_000;

/// กี่ข้อความท้ายสุดของแชทที่ส่งให้ LLM เข้าใจบริบท
pub const RECENT_CTX_MSGS: usize = 3;

/// ตัดข้อความประวัติที่ส่งให้ LLM (ต่อข้อความ)
pub const RECENT_CTX_CHARS: usize = 400;

/// ตัดข้อความใหม่ที่ส่งให้ LLM
pub const NEW_MSG_CHARS: usize = 1000;

/// system prompt — เหมือนกันทุกตัวอักษรกับฝั่ง JS
pub const AFFECT_SYSTEM: &str = r#"You are the "affect reader" of a coding assistant.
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
- Do not invent scope. Do not add politeness, apologies, or explanations."#;

// ---------------------------------------------------------------------
// ผลลัพธ์
// ---------------------------------------------------------------------

/// ผลที่ LLM ตอบ (ผ่านการ parse แล้ว)
#[derive(Debug, Clone, PartialEq)]
pub struct Parsed {
    /// อารมณ์ของผู้ใช้
    pub tone: Tone,
    /// มีคำขอที่ลงมือทำได้ไหม
    pub has_request: bool,
    /// คำขอที่สกัดมา (ยังไม่ sanitize — ให้ผู้เรียก sanitize เอง)
    pub task: String,
    /// เป้าหมายของแชท (ว่าง = ยังไม่มีเป้าหมายชัด)
    pub goal: String,
    /// งานที่ยังค้างอยู่
    pub pending: Vec<String>,
    /// เป้าหมายหลักเสร็จแล้วหรือยัง
    pub done: bool,
}

// ---------------------------------------------------------------------
// cache (in-memory, LRU)
// ---------------------------------------------------------------------

static CACHE: Lazy<Mutex<Vec<(String, Parsed)>>> = Lazy::new(|| Mutex::new(Vec::new()));

/// key ของ cache = SHA-256(prompt_version + ข้อความใหม่ + ประวัติท้าย)
pub fn cache_key(user_text: &str, recent: &[(String, String)]) -> String {
    let mut h = Sha256::new();
    h.update(AFFECT_PROMPT_VERSION.as_bytes());
    h.update([0u8]);
    h.update(user_text.as_bytes());
    for (role, content) in recent {
        h.update([0u8]);
        h.update(role.as_bytes());
        h.update([1u8]);
        h.update(content.as_bytes());
    }
    hex::encode(h.finalize())
}

fn cache_get(key: &str) -> Option<Parsed> {
    let mut c = CACHE.lock();
    let idx = c.iter().position(|(k, _)| k == key)?;
    let (_, v) = c.remove(idx);
    c.push((key.to_string(), v.clone()));
    Some(v)
}

fn cache_put(key: String, v: Parsed) {
    let mut c = CACHE.lock();
    if let Some(i) = c.iter().position(|(k, _)| *k == key) {
        c.remove(i);
    }
    c.push((key, v));
    while c.len() > CACHE_MAX {
        c.remove(0);
    }
}

/// ล้าง cache ทั้งหมด (ใช้ในเทสต์)
pub fn cache_clear() {
    CACHE.lock().clear();
}

// ---------------------------------------------------------------------
// parse (ทนทาน — โมเดลตอบเพี้ยนได้)
// ---------------------------------------------------------------------

/// แปลงข้อความจากโมเดล → Parsed
/// - หา JSON object ทุกตัวใน response (ทั้งที่มี ```json fence / คำพูดนำหน้า)
/// - ถ้า JSON พิมพ์เบี้ยว (โมเดลเล็กมักพิมพ์ `"hasRequest":false"` มี quote เกิน)
///   → สแกน field แบบหยาบ (loose) เป็นทางเลือกสุดท้าย
/// - `hasRequest` ขาด = ล้มเหลว (ให้ผู้เรียก fallback เป็น regex)
pub fn parse_response(text: &str) -> Option<Parsed> {
    for cand in balanced_objects(text) {
        if let Some(p) = parse_object(&cand) {
            return Some(p);
        }
    }
    parse_loose(text)
}

fn parse_object(json_text: &str) -> Option<Parsed> {
    let v: Value = serde_json::from_str(json_text).ok()?;
    let obj = v.as_object()?;

    // hasRequest — ขาด = ล้มเหลว
    let raw = obj
        .get("hasRequest")
        .or_else(|| obj.get("has_request"))
        .or_else(|| obj.get("hasrequest"))?;
    let has_request = match raw {
        Value::Bool(b) => *b,
        Value::String(s) => match s.trim().to_ascii_lowercase().as_str() {
            "true" => true,
            "false" => false,
            _ => return None,
        },
        _ => return None,
    };

    // tone — ไม่มี/ผิด = neutral
    let tone = obj
        .get("tone")
        .and_then(|t| t.as_str())
        .map(tone_from_str)
        .unwrap_or(Tone::Neutral);

    // task — ไม่มี = ว่าง (ผู้เรียกจะ fallback ไปใช้ cleaned)
    let task = obj
        .get("task")
        .and_then(|t| t.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    // goal — ไม่มี = ว่าง (ข้อมูลเสริม → ไม่ทำให้ทั้งรอบล้ม)
    let goal = obj
        .get("goal")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    // pending — ไม่มี = ว่าง
    let pending: Vec<String> = obj
        .get("pending")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .take(5)
                .collect()
        })
        .unwrap_or_default();

    // done — ไม่มี = false
    let done = match obj.get("done") {
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => s.trim().eq_ignore_ascii_case("true"),
        _ => false,
    };

    Some(Parsed {
        tone,
        has_request,
        task,
        goal,
        pending,
        done,
    })
}

/// สแกน field แบบหยาบ — ใช้เมื่อ JSON พิมพ์เบี้ยวจน serde_json parse ไม่ได้
/// (โมเดลเล็กมักพิมพ์ `"hasRequest":false"` — quote เกินมา 1 ตัว)
fn parse_loose(text: &str) -> Option<Parsed> {
    let hr = loose_scalar(text, "hasRequest").or_else(|| loose_scalar(text, "has_request"))?;
    let has_request = match hr.trim().to_ascii_lowercase().as_str() {
        "true" => true,
        "false" => false,
        _ => return None,
    };
    let tone = loose_scalar(text, "tone")
        .map(|t| tone_from_str(&t))
        .unwrap_or(Tone::Neutral);
    let task = loose_string(text, "task")
        .unwrap_or_default()
        .trim()
        .to_string();
    let goal = loose_string(text, "goal")
        .unwrap_or_default()
        .trim()
        .to_string();
    let pending = loose_array(text, "pending");
    let done = loose_scalar(text, "done")
        .map(|d| d.trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    Some(Parsed {
        tone,
        has_request,
        task,
        goal,
        pending,
        done,
    })
}

/// อ่าน array ของ string หลัง `"key":[...]` (loose) — เก็บเฉพาะข้อความใน quote
fn loose_array(text: &str, key: &str) -> Vec<String> {
    let Some(rest) = loose_after_key(text, key) else {
        return Vec::new();
    };
    let rest = rest.trim_start();
    let Some(rest) = rest.strip_prefix(':') else {
        return Vec::new();
    };
    let rest = rest.trim_start();
    let Some(open) = rest.find('[') else {
        return Vec::new();
    };
    let rest = &rest[open + 1..];
    let Some(close) = rest.find(']') else {
        return Vec::new();
    };
    rest[..close]
        .split(',')
        .filter_map(|part| {
            let p = part.trim();
            let p = p.strip_prefix('"').or_else(|| p.strip_prefix('\''))?;
            let p = p.strip_suffix('"').or_else(|| p.strip_suffix('\''))?;
            let p = p.trim();
            if p.is_empty() {
                None
            } else {
                Some(p.to_string())
            }
        })
        .take(5)
        .collect()
}

/// หาตำแหน่งหลัง key (รองรับ quote แบบ " หรือ ') → คืนข้อความที่เหลือ
fn loose_after_key<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    let dq = format!("\"{key}\"");
    let sq = format!("'{key}'");
    let idx = text.find(&dq).or_else(|| text.find(&sq))?;
    let len = if text[idx..].starts_with(dq.as_str()) {
        dq.len()
    } else {
        sq.len()
    };
    Some(&text[idx + len..])
}

/// ค่า scalar หลัง `"key":` — ข้าม quote แล้วอ่านตัวอักษรอังกฤษติดกัน
fn loose_scalar(text: &str, key: &str) -> Option<String> {
    let rest = loose_after_key(text, key)?;
    let rest = rest.trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    let rest = rest.trim_start_matches(['"', '\'']);
    Some(
        rest.chars()
            .take_while(|c| c.is_ascii_alphabetic())
            .collect(),
    )
}

/// ค่า string หลัง `"key":` — ต้องมี quote ปิด (รองรับทั้ง " และ ')
fn loose_string(text: &str, key: &str) -> Option<String> {
    let rest = loose_after_key(text, key)?;
    let rest = rest.trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    let (body, quote) = if let Some(b) = rest.strip_prefix('"') {
        (b, '"')
    } else {
        (rest.strip_prefix('\'')?, '\'')
    };
    let end = body.find(quote)?;
    Some(body[..end].to_string())
}

/// สตริง → Tone (รองรับทั้งอังกฤษและไทย)
pub fn tone_from_str(s: &str) -> Tone {
    match s.trim().to_ascii_lowercase().as_str() {
        "frustrated" | "หงุดหงิด" => Tone::Frustrated,
        "angry" | "โกรธ" | "โกรธแล้ว" => Tone::Angry,
        "confused" | "งง" | "สับสน" => Tone::Confused,
        "urgent" | "เร่งด่วน" | "ด่วน" => Tone::Urgent,
        "grateful" | "ขอบคุณ" => Tone::Grateful,
        _ => Tone::Neutral,
    }
}

/// หา JSON object ที่ "balanced" ทุกตัวในข้อความ (เคารพ quote / escape)
fn balanced_objects(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut out: Vec<String> = Vec::new();
    let mut i = 0usize;
    while i < chars.len() {
        if chars[i] == '{' {
            let mut depth = 0i32;
            let mut in_str = false;
            let mut esc = false;
            let mut j = i;
            while j < chars.len() {
                let c = chars[j];
                if in_str {
                    if esc {
                        esc = false;
                    } else if c == '\\' {
                        esc = true;
                    } else if c == '"' {
                        in_str = false;
                    }
                } else {
                    match c {
                        '"' => in_str = true,
                        '{' => depth += 1,
                        '}' => {
                            depth -= 1;
                            if depth == 0 {
                                out.push(chars[i..=j].iter().collect());
                                break;
                            }
                        }
                        _ => {}
                    }
                }
                j += 1;
            }
            i = j + 1;
        } else {
            i += 1;
        }
    }
    out
}

// ---------------------------------------------------------------------
// สร้าง request
// ---------------------------------------------------------------------

/// ตัดข้อความแบบไม่ตัดกลางตัวอักษร (UTF-8 safe)
fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        return s.to_string();
    }
    let cut: String = s.chars().take(n).collect();
    format!("{cut}…")
}

/// เนื้อหาฝั่ง user ของ request: หัวแชท + ท้ายแชท + ข้อความใหม่
/// หัว 3 + ท้าย 12 (รวม ≤ 6,000 ตัวอักษร) — เห็นทั้งจุดเริ่มและจุดล่าสุด
pub fn build_user_content(user_text: &str, history: &[(String, String)]) -> String {
    let mut s = String::from("RECENT CHAT (may be empty):\n");
    let window = ctx_window(history);
    if window.is_empty() {
        s.push_str("(none)\n");
    } else {
        for (role, content) in &window {
            s.push_str(&format!("[{}] {}\n", role, clip(content, RECENT_CTX_CHARS)));
        }
    }
    s.push_str("\nNEW MESSAGE:\n");
    s.push_str(&clip(user_text, NEW_MSG_CHARS));
    s
}

/// เลือกข้อความที่ส่งให้ LLM — หัว 3 + ท้าย 12 (รวม ≤ CTX_TOTAL_CHARS)
pub fn ctx_window(history: &[(String, String)]) -> Vec<(String, String)> {
    let n = history.len();
    let head_end = CTX_HEAD_MSGS.min(n);
    let tail_start = n.saturating_sub(CTX_TAIL_MSGS);
    let mut out: Vec<(String, String)> = Vec::new();
    for i in 0..head_end {
        out.push(history[i].clone());
    }
    for i in tail_start..n {
        if i < head_end {
            continue;
        }
        out.push(history[i].clone());
    }
    let mut total = 0usize;
    out.retain(|(_, c)| {
        let len = c.chars().count();
        if total + len > CTX_TOTAL_CHARS && total > 0 {
            return false;
        }
        total += len;
        true
    });
    out
}

/// สร้าง body สำหรับเรียก LLM
pub fn build_body(model: &str, user_text: &str, history: &[(String, String)]) -> Value {
    json!({
        "model": model,
        "messages": [
            { "role": "system", "content": AFFECT_SYSTEM },
            { "role": "user", "content": build_user_content(user_text, history) }
        ],
        "temperature": 0,
        "max_tokens": AFFECT_MAX_TOKENS
    })
}

/// timeout จริงของรอบนี้ (อ่าน env `AGENT_AFFECT_TIMEOUT_MS` ได้ — ค่าเริ่มต้น = AFFECT_TIMEOUT_MS)
pub fn timeout_ms() -> u64 {
    std::env::var("AGENT_AFFECT_TIMEOUT_MS")
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(AFFECT_TIMEOUT_MS)
}

// ---------------------------------------------------------------------
// เรียก LLM
// ---------------------------------------------------------------------

/// เตือนครั้งเดียวต่อโปรเซสว่า affect ใช้โมเดลหลัก (ช้า) — ให้ตั้ง affectModel แยก
static WARNED_MAIN_MODEL: AtomicBool = AtomicBool::new(false);

pub fn warn_main_model_once() -> bool {
    !WARNED_MAIN_MODEL.swap(true, Ordering::Relaxed)
}

/// เรียก LLM เพื่อวิเคราะห์ข้อความผู้ใช้
///
/// - ใช้ cache ก่อนเสมอ
/// - timeout `AFFECT_TIMEOUT_MS` → คืน Err เพื่อให้ผู้เรียก fallback เป็น regex
/// - คืน Ok(Parsed) เมื่อสำเร็จเท่านั้น
pub async fn analyze(
    client: &LlmClient,
    cfg: &Config,
    model: &str,
    user_text: &str,
    history: &[(String, String)],
    signal: &Arc<AtomicBool>,
) -> Result<Parsed, String> {
    let key = cache_key(user_text, history);
    if let Some(p) = cache_get(&key) {
        return Ok(p);
    }

    // ไม่มี key = ยิงไม่ได้ → ให้ผู้เรียก fallback
    let has_key = cfg
        .api_key
        .as_ref()
        .map(|k| !k.trim().is_empty())
        .unwrap_or(false);
    if !has_key {
        return Err("no api key".to_string());
    }

    let body = build_body(model, user_text, history);
    let wait_ms = timeout_ms();
    let start = std::time::Instant::now();
    let deadline = Duration::from_millis(wait_ms);
    let mut attempt = 0u32;
    loop {
        let remaining = deadline.saturating_sub(start.elapsed());
        if remaining.is_zero() {
            return Err(format!("timeout after {wait_ms}ms"));
        }
        let mut on_retry = |_: &str| {};
        let fut = client.call(cfg, &body, signal, &mut on_retry);
        match tokio::time::timeout(remaining, fut).await {
            Ok(Ok(msg)) => {
                if msg.content.trim().is_empty() {
                    // โมเดล reasoning อาจกิน max_tokens หมด → content ว่าง → ลองใหม่อีกครั้ง
                    attempt += 1;
                    if attempt >= 2 {
                        return Err("empty response".to_string());
                    }
                    continue;
                }
                match parse_response(&msg.content) {
                    Some(p) => {
                        cache_put(key, p.clone());
                        return Ok(p);
                    }
                    None => {
                        attempt += 1;
                        if attempt >= 2 {
                            return Err(format!(
                                "parse failed: {}",
                                crate::agent::exec::truncate(&msg.content, 80)
                            ));
                        }
                        continue;
                    }
                }
            }
            Ok(Err(e)) => return Err(e.to_string()),
            Err(_) => return Err(format!("timeout after {wait_ms}ms")),
        }
    }
}

// ---------------------------------------------------------------------
// merge ผล LLM เข้ากับ UserState
// ---------------------------------------------------------------------

/// ผสมผล LLM เข้ากับ UserState — LLM ชนะเรื่อง tone / actionable / task
/// แต่ `task` ที่ได้จาก LLM ถูก sanitize ด้วย regex อีกครั้ง (กันคำหยาบหลุด)
pub fn merge(state: &mut UserState, parsed: &Parsed) {
    state.tone = parsed.tone;
    state.actionable = parsed.has_request;
    if parsed.has_request && !parsed.task.trim().is_empty() {
        let (safe, _) = strip_profanity(&parsed.task);
        let safe = safe.trim().to_string();
        state.task = if safe.is_empty() {
            state.cleaned.clone()
        } else {
            safe
        };
    } else {
        state.task = state.cleaned.clone();
    }
    // เป้าหมาย/งานค้างของแชท (รอบ #12) — มาจาก LLM ถ้ามี · goal ว่าง = ยังไม่มีเป้าหมายชัด
    if !parsed.goal.trim().is_empty() {
        state.goal = parsed.goal.trim().to_string();
    }
    state.pending = parsed.pending.clone();
    state.done = parsed.done;
    state.source = "llm";
}

// ---------------------------------------------------------------------
// เทสต์
// ---------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn p() -> Parsed {
        Parsed {
            tone: Tone::Neutral,
            has_request: false,
            task: String::new(),
            goal: String::new(),
            pending: Vec::new(),
            done: false,
        }
    }

    #[test]
    fn parses_plain_json() {
        let got = parse_response(r#"{"tone":"frustrated","hasRequest":true,"task":"คำนวณ 7*6"}"#)
            .expect("parse");
        assert_eq!(got.tone, Tone::Frustrated);
        assert!(got.has_request);
        assert_eq!(got.task, "คำนวณ 7*6");
    }

    #[test]
    fn parses_markdown_fence() {
        let got =
            parse_response("```json\n{\"tone\":\"angry\",\"hasRequest\":false,\"task\":\"\"}\n```")
                .expect("parse");
        assert_eq!(got.tone, Tone::Angry);
        assert!(!got.has_request);
    }

    #[test]
    fn parses_with_prose_around() {
        let got = parse_response(
            "ได้เลยครับ:\n{\"tone\":\"urgent\",\"hasRequest\":true,\"task\":\"แก้บั๊ก\"}\nหวังว่าจะช่วยได้",
        )
        .expect("parse");
        assert_eq!(got.tone, Tone::Urgent);
        assert_eq!(got.task, "แก้บั๊ก");
    }

    #[test]
    fn parses_json_with_brace_outside() {
        let got = parse_response(
            "ผลคือ { ok: true } แล้วก็ {\"tone\":\"neutral\",\"hasRequest\":true,\"task\":\"อ่านไฟล์\"}",
        )
        .expect("parse");
        assert!(got.has_request);
        assert_eq!(got.task, "อ่านไฟล์");
    }

    #[test]
    fn parses_string_boolean() {
        let got =
            parse_response(r#"{"tone":"neutral","hasRequest":"true","task":"x"}"#).expect("parse");
        assert!(got.has_request);
    }

    #[test]
    fn missing_has_request_is_failure() {
        assert!(parse_response(r#"{"tone":"neutral","task":"x"}"#).is_none());
    }

    #[test]
    fn bad_tone_defaults_to_neutral() {
        let got =
            parse_response(r#"{"tone":"banana","hasRequest":false,"task":""}"#).expect("parse");
        assert_eq!(got.tone, Tone::Neutral);
    }

    #[test]
    fn garbage_is_failure() {
        assert!(parse_response("ไม่ใช่ JSON เลย").is_none());
        assert!(parse_response("").is_none());
        assert!(parse_response("{broken").is_none());
    }

    #[test]
    fn parses_malformed_json_with_stray_quote() {
        // เคสจริงจากโมเดลเล็ก: `"hasRequest":false"` (quote เกินมา 1 ตัว)
        let got = parse_response(r#"{"tone":"frustrated","hasRequest":false","task":""}"#)
            .expect("parse");
        assert_eq!(got.tone, Tone::Frustrated);
        assert!(!got.has_request);
        assert_eq!(got.task, "");
    }

    #[test]
    fn parses_malformed_json_unquoted_value() {
        let got = parse_response(r#"{"tone": frustrated, "hasRequest": true, "task": "แก้บั๊ก"}"#)
            .expect("parse");
        assert_eq!(got.tone, Tone::Frustrated);
        assert!(got.has_request);
        assert_eq!(got.task, "แก้บั๊ก");
    }

    #[test]
    fn parses_malformed_json_single_quotes() {
        let got =
            parse_response(r#"{'tone':'angry','hasRequest':false,'task':''}"#).expect("parse");
        assert_eq!(got.tone, Tone::Angry);
        assert!(!got.has_request);
    }

    #[test]
    fn loose_requires_has_request() {
        // ไม่มี hasRequest → ต้องล้มเหลว (fallback regex) แม้จะมี tone
        assert!(parse_response(r#"{"tone":"frustrated","task":""}"#).is_none());
    }

    #[test]
    fn tone_from_str_accepts_thai() {
        assert_eq!(tone_from_str("หงุดหงิด"), Tone::Frustrated);
        assert_eq!(tone_from_str("Grateful"), Tone::Grateful);
        assert_eq!(tone_from_str("???"), Tone::Neutral);
    }

    #[test]
    fn cache_key_is_stable_and_sensitive() {
        let a = cache_key("hello", &[("user".into(), "x".into())]);
        let b = cache_key("hello", &[("user".into(), "x".into())]);
        let c = cache_key("hello2", &[("user".into(), "x".into())]);
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert_eq!(a.len(), 64);
    }

    #[test]
    fn cache_roundtrip() {
        cache_clear();
        let key = cache_key("cache-test", &[]);
        assert!(cache_get(&key).is_none());
        cache_put(
            key.clone(),
            Parsed {
                tone: Tone::Grateful,
                has_request: true,
                task: "ทำ".into(),
                goal: String::new(),
                pending: Vec::new(),
                done: false,
            },
        );
        let got = cache_get(&key).expect("cached");
        assert_eq!(got.tone, Tone::Grateful);
        assert_eq!(got.task, "ทำ");
        cache_clear();
    }

    #[test]
    fn build_user_content_has_history_and_message() {
        let c = build_user_content(
            "ทำต่อ",
            &[
                ("user".into(), "ทำฟีเจอร์ A".into()),
                ("assistant".into(), "ได้".into()),
            ],
        );
        assert!(c.contains("RECENT CHAT"));
        assert!(c.contains("ทำฟีเจอร์ A"));
        assert!(c.contains("NEW MESSAGE"));
        assert!(c.contains("ทำต่อ"));
    }

    #[test]
    fn build_user_content_handles_empty_history() {
        let c = build_user_content("สวัสดี", &[]);
        assert!(c.contains("(none)"));
        assert!(c.contains("สวัสดี"));
    }

    #[test]
    fn body_has_model_and_system() {
        let b = build_body("m/x", "hi", &[]);
        assert_eq!(b.get("model").and_then(|v| v.as_str()), Some("m/x"));
        let msgs = b
            .get("messages")
            .and_then(|v| v.as_array())
            .expect("messages");
        assert_eq!(msgs.len(), 2);
        assert_eq!(msgs[0].get("role").and_then(|v| v.as_str()), Some("system"));
    }

    #[test]
    fn body_leaves_room_for_reasoning_tokens() {
        // โมเดล reasoning กิน token ไปกับ reasoning → ต้องเผื่อ (ไม่งั้น content ว่าง)
        let b = build_body("m/x", "hi", &[]);
        assert_eq!(
            b.get("max_tokens").and_then(|v| v.as_u64()),
            Some(AFFECT_MAX_TOKENS as u64)
        );
        assert!(
            AFFECT_MAX_TOKENS >= 800,
            "เพดาน token ต้องพอให้ reasoning model"
        );
    }

    #[test]
    fn timeout_has_room_for_slow_models() {
        assert!(AFFECT_TIMEOUT_MS >= 20_000);
        assert!(timeout_ms() > 0);
    }

    #[test]
    fn parsed_default_is_neutral() {
        assert_eq!(p().tone, Tone::Neutral);
    }

    #[test]
    fn merge_uses_llm_tone_and_task() {
        let mut st = super::super::affect::analyze("โหดหมา ช่วยคำนวณ 7*6 ด้วย");
        assert_eq!(st.source, "regex");
        merge(
            &mut st,
            &Parsed {
                tone: Tone::Frustrated,
                has_request: true,
                task: "คำนวณ 7*6".into(),
                goal: String::new(),
                pending: Vec::new(),
                done: false,
            },
        );
        assert_eq!(st.tone, Tone::Frustrated);
        assert!(st.actionable);
        assert_eq!(st.task, "คำนวณ 7*6");
        assert_eq!(st.source, "llm");
    }

    #[test]
    fn merge_sanitizes_profanity_out_of_task() {
        let mut st = super::super::affect::analyze("ทำให้เร็ว");
        merge(
            &mut st,
            &Parsed {
                tone: Tone::Angry,
                has_request: true,
                task: "แก้บั๊ก โหดหมา".into(),
                goal: String::new(),
                pending: Vec::new(),
                done: false,
            },
        );
        assert!(!st.task.contains("โหดหมา"));
        assert!(st.task.contains("แก้บั๊ก"));
    }

    #[test]
    fn merge_without_request_falls_back_to_cleaned() {
        let mut st = super::super::affect::analyze("โหดหมา ทำไมมันพัง");
        let before = st.cleaned.clone();
        merge(
            &mut st,
            &Parsed {
                tone: Tone::Angry,
                has_request: false,
                task: String::new(),
                goal: String::new(),
                pending: Vec::new(),
                done: false,
            },
        );
        assert!(!st.actionable);
        assert_eq!(st.task, before);
    }

    // ---- v2: goal / pending / done (รอบ #12) ----

    #[test]
    fn parse_v2_reads_goal_pending_done() {
        let p = parse_response(
            r#"{"tone":"frustrated","hasRequest":true,"task":"fix game","goal":"make the game playable","pending":["add game loop"],"done":false}"#,
        )
        .expect("parse");
        assert_eq!(p.tone, Tone::Frustrated);
        assert!(p.has_request);
        assert_eq!(p.task, "fix game");
        assert_eq!(p.goal, "make the game playable");
        assert_eq!(p.pending, vec!["add game loop".to_string()]);
        assert!(!p.done);
    }

    #[test]
    fn parse_v2_missing_optional_fields_is_ok() {
        // goal/pending/done ขาด = ข้อมูลเสริม → ไม่ล้ม
        let p =
            parse_response(r#"{"tone":"neutral","hasRequest":false,"task":""}"#).expect("parse");
        assert!(p.goal.is_empty());
        assert!(p.pending.is_empty());
        assert!(!p.done);
    }

    #[test]
    fn parse_v2_missing_has_request_still_fails() {
        // hasRequest ขาด = ต้องล้ม (fallback regex)
        assert!(parse_response(r#"{"tone":"neutral","task":"x"}"#).is_none());
    }

    #[test]
    fn parse_v2_loose_handles_broken_json() {
        let p = parse_response(
            r#"{"tone":"frustrated","hasRequest":true,"task":"x","goal":"make it work","pending":["step one","step two"],"done":false"#,
        )
        .expect("parse");
        assert!(p.has_request);
        assert_eq!(p.goal, "make it work");
        assert_eq!(p.pending.len(), 2);
    }

    #[test]
    fn ctx_window_keeps_head_and_tail() {
        let hist: Vec<(String, String)> = (0..40)
            .map(|i| ("user".to_string(), format!("m{i}")))
            .collect();
        let c = build_user_content("new", &hist);
        assert!(c.contains("m0"), "must see the head of the chat: {c}");
        assert!(c.contains("m39"), "must see the tail of the chat: {c}");
        assert!(!c.contains("m20"), "middle messages should be dropped: {c}");
    }

    #[test]
    fn ctx_window_respects_total_budget() {
        let big = "x".repeat(3000);
        let hist: Vec<(String, String)> =
            (0..20).map(|_| ("user".to_string(), big.clone())).collect();
        let w = ctx_window(&hist);
        let total: usize = w.iter().map(|(_, c)| c.chars().count()).sum();
        assert!(total <= CTX_TOTAL_CHARS, "window too big: {total}");
        assert!(!w.is_empty());
    }

    #[test]
    fn prompt_v2_mentions_goal_and_pending() {
        assert!(AFFECT_SYSTEM.contains("\"goal\""));
        assert!(AFFECT_SYSTEM.contains("\"pending\""));
        assert!(AFFECT_SYSTEM.contains("\"done\""));
        assert!(AFFECT_SYSTEM.contains("hasRequest"));
        assert_eq!(AFFECT_PROMPT_VERSION, "v2");
    }

    #[test]
    fn merge_carries_goal_pending_done() {
        let mut st = super::super::affect::analyze("ยังทำงานไม่ได้");
        merge(
            &mut st,
            &Parsed {
                tone: Tone::Frustrated,
                has_request: true,
                task: "make the game playable".into(),
                goal: "make the game playable".into(),
                pending: vec!["add game loop".into()],
                done: false,
            },
        );
        assert_eq!(st.goal, "make the game playable");
        assert_eq!(st.pending.len(), 1);
        assert!(!st.done);
    }
}
