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
pub const AFFECT_PROMPT_VERSION: &str = "v1";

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

/// กี่ข้อความท้ายสุดของแชทที่ส่งให้ LLM เข้าใจบริบท
pub const RECENT_CTX_MSGS: usize = 3;

/// ตัดข้อความประวัติที่ส่งให้ LLM
pub const RECENT_CTX_CHARS: usize = 200;

/// ตัดข้อความใหม่ที่ส่งให้ LLM
pub const NEW_MSG_CHARS: usize = 1000;

/// system prompt — เหมือนกันทุกตัวอักษรกับฝั่ง JS
pub const AFFECT_SYSTEM: &str = r#"You are the "affect reader" of a coding assistant.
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

    Some(Parsed {
        tone,
        has_request,
        task,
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
    Some(Parsed {
        tone,
        has_request,
        task,
    })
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

/// เนื้อหาฝั่ง user ของ request: ประวัติท้าย + ข้อความใหม่
pub fn build_user_content(user_text: &str, recent: &[(String, String)]) -> String {
    let mut s = String::from("RECENT CHAT (may be empty):\n");
    if recent.is_empty() {
        s.push_str("(none)\n");
    } else {
        for (role, content) in recent.iter().rev().take(RECENT_CTX_MSGS).rev() {
            s.push_str(&format!("[{}] {}\n", role, clip(content, RECENT_CTX_CHARS)));
        }
    }
    s.push_str("\nNEW MESSAGE:\n");
    s.push_str(&clip(user_text, NEW_MSG_CHARS));
    s
}

/// สร้าง body สำหรับเรียก LLM
pub fn build_body(model: &str, user_text: &str, recent: &[(String, String)]) -> Value {
    json!({
        "model": model,
        "messages": [
            { "role": "system", "content": AFFECT_SYSTEM },
            { "role": "user", "content": build_user_content(user_text, recent) }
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
    recent: &[(String, String)],
    signal: &Arc<AtomicBool>,
) -> Result<Parsed, String> {
    let key = cache_key(user_text, recent);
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

    let body = build_body(model, user_text, recent);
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
            },
        );
        assert!(!st.actionable);
        assert_eq!(st.task, before);
    }
}
