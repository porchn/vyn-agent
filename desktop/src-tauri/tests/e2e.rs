//! E2E จริง — ยิง LLM จริงผ่าน OpenRouter
//!
//! รัน: `cargo test --test e2e -- --ignored --nocapture`
//!
//! ข้ามอัตโนมัติถ้าไม่มีคีย์ (ไม่มี `OPENROUTER_API_KEY` และไม่มีไฟล์ `.openrouter_key`)
//! ไฟล์ key อ่านอย่างเดียว — ไม่ถูกแก้ไข
//!
//! สิ่งที่พิสูจน์: LLM call → ส่ง tool spec → รัน tool → ยัดผลกลับ → คำตอบสุดท้าย
//! รวมถึง project tools (file_list) บนโปรเจกต์จริง

use std::path::PathBuf;
use std::sync::Arc;

use parking_lot::RwLock;
use thai_agentic_lib::agent::{self, Agent, AgentEvent, EventSink, RunOptions};
use thai_agentic_lib::config::Config;
use thai_agentic_lib::state::Store;

/// หาคีย์ — env ก่อน แล้วค่อยไฟล์ .openrouter_key ที่รากโปรเจกต์ (อ่านอย่างเดียว)
fn find_api_key() -> Option<String> {
    if let Ok(k) = std::env::var("OPENROUTER_API_KEY") {
        let t = k.trim().to_string();
        if !t.is_empty() {
            return Some(t);
        }
    }
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    for rel in ["../../.openrouter_key", "../../.env"] {
        let p = manifest.join(rel);
        if let Ok(raw) = std::fs::read_to_string(&p) {
            for line in raw.lines() {
                let line = line.trim();
                let v = if let Some(rest) = line.strip_prefix("OPENROUTER_API_KEY=") {
                    rest.trim().trim_matches('"').trim_matches('\'')
                } else if line.starts_with("sk-or-") {
                    line
                } else {
                    continue;
                };
                if !v.is_empty() {
                    return Some(v.to_string());
                }
            }
        }
    }
    None
}

fn setup() -> (Agent, PathBuf) {
    let tmp = std::env::temp_dir().join(format!(
        "ta-e2e-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    ));
    std::fs::create_dir_all(&tmp).expect("สร้าง data dir ชั่วคราว");

    let mut cfg = Config::default();
    cfg.data_dir = tmp.clone();
    cfg.api_key = find_api_key();
    cfg.max_steps = 6;

    let store = Store::new(tmp.clone());
    let config = Arc::new(RwLock::new(cfg));
    let agent = Agent::new(config, store);
    (agent, tmp)
}

fn collector() -> (EventSink, Arc<parking_lot::Mutex<Vec<AgentEvent>>>) {
    let seen = Arc::new(parking_lot::Mutex::new(Vec::<AgentEvent>::new()));
    let sink: EventSink = {
        let seen = seen.clone();
        Arc::new(move |e: AgentEvent| seen.lock().push(e))
    };
    (sink, seen)
}

#[tokio::test]
#[ignore = "ต้องมีคีย์จริง + ต้องต่อเน็ต"]
async fn e2e_llm_uses_calculator_tool() {
    let Some(_key) = find_api_key() else {
        eprintln!("SKIP: ไม่พบ API key");
        return;
    };

    let (agent, tmp) = setup();
    let (sink, seen) = collector();

    let opts = RunOptions {
        emit: sink,
        mode: "research".into(),
        max_steps: 5,
        trusted: true,
        ..Default::default()
    };

    let answer = agent::agent_loop(
        &agent,
        "ใช้เครื่องมือ calculator คำนวณ 1234 * 5678 แล้วตอบเฉพาะตัวเลขผลลัพธ์",
        opts,
    )
    .await
    .expect("agent loop ต้องไม่พัง");

    println!("── ANSWER ──\n{answer}\n─────────────");

    // คำตอบต้องมีตัวเลข 7006652 (1234 * 5678)
    assert!(
        answer.contains("7006652") || answer.contains("7,006,652"),
        "คำตอบไม่มีผลคูณที่ถูกต้อง: {answer}"
    );

    // ต้องมี event: log (ทุก step) + answer-delta (streaming สด)
    // หมายเหตุ: event "answer" (คำตอบสุดท้าย) ถูก emit ที่ layer commands — เหมือน server.js
    // ที่ส่ง send("answer", answer) หลัง agentLoop คืนค่า — ไม่ใช่ใน agent loop
    let events = seen.lock().clone();
    let has_log = events.iter().any(|e| matches!(e, AgentEvent::Log(_)));
    let has_delta = events
        .iter()
        .any(|e| matches!(e, AgentEvent::AnswerDelta(_)));
    println!("events: log={has_log} delta={has_delta}");

    assert!(has_log, "ไม่มี log event");
    assert!(has_delta, "ไม่มี answer-delta event (streaming ไม่ทำงาน)");

    let _ = std::fs::remove_dir_all(&tmp);
}

/// พิสูจน์ว่า desktop หา API key จากโฟลเดอร์โปรเจกต์ได้
/// (เหมือนเวอร์ชัน JS ที่อ่าน `__dirname/.openrouter_key`)
/// — ไฟล์ key อ่านอย่างเดียว ไม่ถูกแก้ไข
#[test]
fn resolves_key_from_project_dir() {
    let proj = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .canonicalize()
        .expect("canonicalize โปรเจกต์");
    let key_file = proj.join(".openrouter_key");
    if !key_file.exists() {
        eprintln!("SKIP: ไม่มีไฟล์ .openrouter_key ที่รากโปรเจกต์");
        return;
    }

    // 1) ค้นจากโฟลเดอร์โปรเจกต์ได้ (วิธีเดียวกับ JS)
    let (key, path) = thai_agentic_lib::config::find_key_in_dirs(&[proj.clone()])
        .expect("ต้องเจอไฟล์ .openrouter_key ในโฟลเดอร์โปรเจกต์");
    assert_eq!(path.file_name(), Some(".openrouter_key".as_ref()));
    assert!(key.starts_with("sk-or-v1-"), "key ผิดรูปแบบ: {key}");

    // 2) resolve_key ต้องได้ key ที่ใช้ยิงได้จริง
    let info = thai_agentic_lib::config::resolve_key(None, &[proj]);
    assert!(info.key.is_some(), "resolve_key ต้องได้ key");
}

/// พิสูจน์ flow ของเดสก์ท็อปจริง:
///   หา key จากโฟลเดอร์โปรเจกต์ (แบบเดียวกับที่ `commands::ask` ทำ) → ยิง LLM → ได้คำตอบ (ไม่ 401)
#[tokio::test]
#[ignore = "ต้องมีคีย์จริง + ต้องต่อเน็ต"]
async fn e2e_desktop_key_flow() {
    let proj = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .canonicalize()
        .expect("canonicalize โปรเจกต์");
    if !proj.join(".openrouter_key").exists() {
        eprintln!("SKIP: ไม่มีไฟล์ .openrouter_key ที่รากโปรเจกต์");
        return;
    }

    // ---- เหมือน commands.rs: resolve_key(None, [workspace dirs]) ----
    let info = thai_agentic_lib::config::resolve_key(None, &[proj.clone()]);
    let key = info.key.expect("ต้องหา key เจอ");
    println!("key source: {:?}", info.source);
    assert!(key.starts_with("sk-or-v1-"), "key ผิดรูปแบบ");

    let tmp = std::env::temp_dir().join(format!(
        "ta-e2e-key-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    ));
    std::fs::create_dir_all(&tmp).expect("สร้าง data dir ชั่วคราว");

    let mut cfg = Config::default();
    cfg.data_dir = tmp.clone();
    cfg.api_key = Some(key);
    cfg.max_steps = 5;

    let store = Store::new(tmp.clone());
    let config = Arc::new(RwLock::new(cfg));
    let agent = Agent::new(config, store);
    let (sink, _seen) = collector();

    let opts = RunOptions {
        emit: sink,
        mode: "research".into(),
        max_steps: 5,
        trusted: true,
        ..Default::default()
    };

    let answer = agent::agent_loop(
        &agent,
        "ใช้เครื่องมือ calculator คำนวณ 1234 * 5678 แล้วตอบเฉพาะตัวเลขผลลัพธ์",
        opts,
    )
    .await
    .expect("agent loop ต้องไม่พัง (ถ้าได้ 401 = key ไม่ถูกใช้)");

    println!("── ANSWER ──\n{answer}\n─────────────");
    assert!(
        answer.contains("7006652") || answer.contains("7,006,652"),
        "คำตอบไม่มีผลคูณที่ถูกต้อง: {answer}"
    );

    let _ = std::fs::remove_dir_all(&tmp);
}

#[tokio::test]
#[ignore = "ต้องมีคีย์จริง + ต้องต่อเน็ต"]
async fn e2e_llm_lists_project_files() {
    let Some(_key) = find_api_key() else {
        eprintln!("SKIP: ไม่พบ API key");
        return;
    };

    let (agent, tmp) = setup();

    // โปรเจกต์ตัวอย่างที่ agent จะสำรวจ
    let proj = tmp.join("proj");
    std::fs::create_dir_all(&proj).unwrap();
    std::fs::write(proj.join("hello.txt"), "สวัสดี").unwrap();
    std::fs::write(proj.join("data.json"), "{}").unwrap();

    let (sink, _seen) = collector();
    let opts = RunOptions {
        emit: sink,
        mode: "research".into(),
        max_steps: 5,
        trusted: true,
        root: Some(proj.clone()),
        ..Default::default()
    };

    let answer = agent::agent_loop(&agent, "เรียก file_list แล้วบอกชื่อไฟล์ทั้งหมดที่เห็น", opts)
        .await
        .expect("agent loop ต้องไม่พัง");

    println!("── ANSWER ──\n{answer}\n─────────────");
    assert!(
        answer.contains("hello.txt"),
        "คำตอบไม่มีไฟล์ที่ file_list เจอ: {answer}"
    );

    let _ = std::fs::remove_dir_all(&tmp);
}
