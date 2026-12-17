//! หัวใจของ agent — agent loop (เทียบ agentLoopCore ใน research-agent.js)
//!
//! วงจร: ส่ง (task + ประวัติ + tools) → โมเดลตอบ → รัน tool → ยัดผลกลับ → ตัดของเก่า → วน
//! orchestrator (depth 0) และ sub-agent (depth 1) ใช้ฟังก์ชันเดียวกัน

pub mod affect;
pub mod affect_llm;
pub mod budget;
pub mod calc;
pub mod checkpoint;
pub mod compress;
pub mod delegate;
pub mod evals;
pub mod exec;
pub mod llm;
pub mod playbook;
pub mod prompt;
mod review;
pub mod sandbox;
pub mod skills;
mod task_manager;
pub mod tools;

use crate::config::Config;
use crate::error::{AppError, Result};
use crate::state::{PlanFile, Store};
use exec::ToolCtx;
use llm::{est_tok, LlmClient, LlmMessage};
use parking_lot::RwLock;
use prompt::PlanInjection;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

pub const MAX_SUBAGENT_DEPTH: u32 = 1;

/// จำนวนครั้งสูงสุดที่ gate บังคับให้ main ตรวจงานที่มอบหมดก่อนจบรอบ (กันวนไม่จบ)
pub const MAX_GATE_HITS: u32 = 3;

/// รอบ #17: จำนวนครั้งสูงสุดที่บังคับให้ main ระบุแผนใหม่ก่อนจบรอบ (งานที่ escalate)
pub const MAX_REPLAN_HITS: u32 = 1;

/// เหตุการณ์ที่ส่งไป UI — ชื่อ type ตรงกับ SSE ของเวอร์ชัน JS
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", content = "data", rename_all = "kebab-case")]
pub enum AgentEvent {
    Log(String),
    Answer(String),
    AnswerDelta(String),
    AnswerReset,
    Error(String),
    Run(exec::RunResult),
    Plan(PlanFile),
    Queued,
}

pub type EventSink = Arc<dyn Fn(AgentEvent) + Send + Sync>;

/// ข้อความในประวัติแชท (จาก UI)
#[derive(Debug, Clone)]
pub struct ChatMsg {
    pub role: String,
    pub content: String,
}

/// ตัวเลือกของการรัน 1 ครั้ง
pub struct RunOptions {
    pub depth: u32,
    /// ถ้าไม่ระบุ → สร้างจาก get_tools(mode)
    pub tools: Option<Vec<Value>>,
    pub max_steps: usize,
    pub no_banner: bool,
    pub temp: Option<f32>,
    pub history: Vec<ChatMsg>,
    pub mode: String,
    pub plan_mode: bool,
    /// spec mode (Kiro): requirements → design → tasks ก่อนลงมือ (งานใหญ่)
    pub spec_mode: bool,
    pub approved_plan: Option<PlanInjection>,
    pub root: Option<PathBuf>,
    /// ชื่อโปรเจกต์ที่แชทนี้ผูกไว้ (ไว้แสดงในบล็อก == PROJECT ==)
    pub ws_name: Option<String>,
    pub trusted: bool,
    pub signal: Arc<AtomicBool>,
    /// โมเดลของ run นี้ (ถ้าไม่ระบุ → ใช้ของ config กลาง)
    /// — ต้องเป็นราย-run เพราะแต่ละแชทรันพร้อมกันได้ (ค่ากลางจะถูกเขียนทับ)
    pub model: Option<String>,
    /// API key ของ run นี้ (key ของผู้ใช้ → key ของเครื่อง)
    pub api_key: Option<String>,
    pub emit: EventSink,
    /// ส่งผล run_command เข้าแผง run ของ UI
    pub on_run: Option<exec::RunSink>,
    /// ส่งแผนที่อัปเดตเข้า UI (การ์ดแผน)
    pub on_plan: Option<exec::PlanSink>,
    /// เปิดโหมดมอบงานย่อย (รอบ #15) — main แตกงานเป็นชิ้นเล็กแล้วให้ sub-agent ทำ
    pub delegate: bool,
    /// ขอบเขตไฟล์ที่ sub-agent ปัจจุบันแก้ได้ (None = ไม่จำกัด)
    pub scope: Option<Vec<String>>,
    /// sub-agent ต้องใช้ prompt คู่งาน (กฎจบงาน) ไหม
    pub worker_system: bool,
    /// งานย่อยที่มอบหมดใน run นี้ (ใช้ทำ gate — ต้องตรวจครบก่อนจบรอบ)
    pub delegated: Arc<parking_lot::Mutex<Vec<delegate::Delegated>>>,
    /// checkpoint ที่สร้างใน run นี้ (ไว้ผูกกับงานย่อย + ใช้ย้อนกลับในเฟส 2)
    pub checkpoints: Arc<parking_lot::Mutex<Vec<String>>>,
    pub review: Option<Arc<parking_lot::Mutex<review::EditReview>>>,
    pub written: Arc<parking_lot::Mutex<checkpoint::WrittenFiles>>,
    /// แชร์เฉพาะ main และ sub ของรอบเดียวกัน จนกว่าจะตรวจงานเสร็จ
    pub checkpoint_pins: Arc<parking_lot::Mutex<Vec<checkpoint::RunPin>>>,
    pub budget: Arc<budget::TokenBudget>,
}

impl Default for RunOptions {
    fn default() -> Self {
        RunOptions {
            depth: 0,
            tools: None,
            max_steps: 12,
            no_banner: false,
            temp: None,
            history: Vec::new(),
            mode: "research".to_string(),
            plan_mode: false,
            spec_mode: false,
            approved_plan: None,
            root: None,
            ws_name: None,
            trusted: true,
            signal: Arc::new(AtomicBool::new(false)),
            model: None,
            api_key: None,
            emit: Arc::new(|_| {}),
            on_run: None,
            on_plan: None,
            delegate: false,
            scope: None,
            worker_system: false,
            delegated: Arc::new(parking_lot::Mutex::new(Vec::new())),
            checkpoints: Arc::new(parking_lot::Mutex::new(Vec::new())),
            review: None,
            written: Default::default(),
            checkpoint_pins: Default::default(),
            budget: Default::default(),
        }
    }
}

/// โครงสร้างหลักของ agent (แชร์กันทั้งแอป)
#[derive(Clone)]
pub struct Agent {
    pub config: Arc<RwLock<Config>>,
    pub store: Store,
    pub llm: Arc<LlmClient>,
}

impl Agent {
    pub fn new(config: Arc<RwLock<Config>>, store: Store) -> Self {
        Agent {
            config,
            store,
            llm: Arc::new(LlmClient::new()),
        }
    }
}

/// ตัดผล tool เก่าให้สั้นลง (token thrift) — เทียบ trimToolResults ใน JS
fn trim_tool_results(messages: &mut [Value], tight: bool, trim_chars: usize) {
    let is_tool = |m: &Value| m["role"] == "tool";
    let Some(end) = messages.iter().rposition(is_tool) else { return };
    let start = messages[..=end].iter().rposition(|m| !is_tool(m)).map_or(0, |i| i + 1);
    let (older, latest) = messages.split_at_mut(start);
    let mut recent = true;
    for m in older.iter_mut().rev().filter(|m| is_tool(m)) {
        let limit = if tight { 120 } else if recent { 600 } else { trim_chars };
        recent = false;
        let content = m["content"].as_str().unwrap_or_default();
        if let Some(id) = latest[..=end-start].iter().rev()
            .find(|t| t["content"] == m["content"]).and_then(|t| t["tool_call_id"].as_str()) {
            let reference = format!("[same as tool_call_id={id}]");
            if reference.len() < content.len() {
                m["content"] = json!(reference);
                continue;
            }
        }
        let chars = content.chars().count();
        if chars > limit {
            let usable = limit.saturating_sub(11);
            let tail = usable / 3;
            let head: String = content.chars().take(usable - tail).collect();
            let last: String = content.chars().skip(chars - tail).collect();
            m["content"] = json!(format!("{head}…[trimmed]…{last}"));
        }
    }
}

fn budget_summary(opts: &RunOptions, steps: u32) -> String {
    let totals = opts.budget.used();
    let pending: Vec<_> = opts.delegated.lock().iter()
        .filter(|d| d.status != delegate::VerifyStatus::Passed)
        .map(|d| format!("{} ({})", d.id, d.status.label())).collect();
    let remaining = if pending.is_empty() {
        "ยังต้องตรวจผลงานหลัก".to_owned()
    } else {
        format!("งานที่ต้องตรวจต่อ {}", pending.join(", "))
    };
    format!("Stopped: token budget · หยุดหลัง {steps} ขั้นตอน ใช้ {} จาก {} โทเคน · {remaining} · เก็บไฟล์ที่แก้ไว้เพื่อให้ตรวจต่อ", totals.total(), opts.budget.limit)
}

// ---------------------------------------------------------------------
// agent loop
// ---------------------------------------------------------------------
pub async fn agent_loop(agent: &Agent, user_task: &str, opts: RunOptions) -> Result<String> {
    let mut opts = opts;
    let main_work = opts.depth == 0 && !opts.plan_mode && !opts.spec_mode;
    if main_work && opts.mode == "code" {
        let tracker = Arc::new(parking_lot::Mutex::new(review::EditReview::default()));
        opts.review = Some(tracker.clone());
        let sink = opts.on_run.take();
        opts.on_run = Some(Arc::new(move |run| {
            tracker.lock().record(&run.cmd, run.code);
            if let Some(sink) = &sink { sink(run); }
        }));
    }
    let _cleanup = task_manager::RunCleanup(&opts);
    // snapshot ค่าเริ่มต้น + ทับด้วยค่าของ run นี้ (model/key รายแชท → รันพร้อมกันได้
    // โดยไม่ต้องแตะ config กลาง ซึ่งเดิมถูกเขียนทับจนแชทหนึ่งไปแย่งโมเดลของอีกแชท)
    let mut cfg = agent.config.read().clone();
    if let Some(m) = opts.model.as_ref().filter(|m| !m.trim().is_empty()) {
        cfg.model = m.clone();
    }
    if let Some(k) = opts.api_key.as_ref().filter(|k| !k.trim().is_empty()) {
        cfg.api_key = Some(k.clone());
    }

    let emit = opts.emit.clone();
    // log ของ sub-agent ติดป้าย [sub d1] — ให้แยก token ของ main กับ sub ได้ (คู่กับ tag ใน JS)
    let tag = if opts.depth > 0 {
        format!("[sub d{}] ", opts.depth)
    } else {
        String::new()
    };
    let emit_log = emit.clone();
    let log = move |line: String| emit_log(AgentEvent::Log(format!("{tag}{line}")));

    // ---- root ของโปรเจคที่กำลังรัน ----
    // ใช้ผูก state ต่อโปรเจค (AGENTS.md · memory · playbook · evals)
    // → agent ที่อยู่โปรเจค A ไม่เห็น/ไม่เรียนรู้จากโปรเจค B (รอบ #13)
    let root = opts
        .root
        .clone()
        .unwrap_or_else(|| agent.config.read().data_dir.clone());

    // ---- AFFECT: แยกอารมณ์ผู้ใช้ออกจากเนื้อหางาน + เตรียมบริบทแชท ----
    // (orchestrator เท่านั้น — sub-agent ไม่ต้องรู้บริบทของแชท)
    let prepared_history: Vec<affect::Msg> = affect::prepare_session_history(
        &opts
            .history
            .iter()
            .map(|m| (m.role.clone(), m.content.clone()))
            .collect::<Vec<_>>(),
        cfg.max_history_msgs,
        cfg.max_history_chars,
        cfg.max_history_total_chars,
    );
    let mut user_state = affect::analyze(user_task);

    // ---- AFFECT ชั้น LLM (รอบ #11): ให้โมเดลตัดสินใจเรื่องอารมณ์ + มีคำขอจริงไหม ----
    // regex ยัง sanitize คำหยาบเสมอ · ถ้า LLM พัง/ช้า/ตอบผิดรูป → ใช้ผลแบบ regex (ไม่ล้มแอป)
    if opts.depth == 0 {
        // AFFECT ใช้โมเดลหลักเสมอ (รอบ 14 — ตัดตัวเลือก "โมเดลอ่านอารมณ์" ออกจาก UI)
        // งานยังแยกกันเหมือนเดิม: วิเคราะห์อารมณ์ = 1 call แยก ก่อนเข้า loop หลัก
        // (cfg.model ถูกทับด้วยโมเดลของ run นี้ไว้แล้ว → เป็นโมเดลเดียวกับที่วิ่งจริง)
        let affect_model = cfg.model.clone();
        // ส่งประวัติทั้งก้อนให้ affect LLM — การเลือกหน้าต่าง (หัว 3 + ท้าย 8) ทำใน build_user_content
        let recent: Vec<(String, String)> = prepared_history.clone();
        match affect_llm::analyze(
            &agent.llm,
            &cfg,
            &affect_model,
            user_task,
            &recent,
            &opts.signal,
        )
        .await
        {
            Ok(p) => {
                affect_llm::merge(&mut user_state, &p);
                log(format!(
                    "🧠 affect จาก LLM: tone={} · มีคำขอ={}",
                    user_state.tone.label(),
                    if user_state.actionable { "yes" } else { "no" }
                ));
            }
            Err(e) => {
                log(format!("⚠️ affect LLM ไม่สำเร็จ ({e}) → ใช้ regex"));
            }
        }
        // ถ้า LLM ไม่ได้ให้เป้าหมาย → หา anchor ที่ actionable จากประวัติแชท (fallback)
        // (ข้อความที่เพิ่งส่ง = เป้าหมายของแชทใหม่ — แชทใหม่ยังไม่มีประวัติให้หา anchor)
        if user_state.goal.trim().is_empty() {
            user_state.goal = affect::fallback_goal(&prepared_history, user_task);
            if !user_state.goal.trim().is_empty() && user_state.pending.is_empty() {
                user_state.pending = vec![user_state.goal.clone()];
            }
        }
    }

    // บล็อกเป้าหมาย/งานค้าง — มาจาก AFFECT LLM (อ่านประวัติแชท) ไม่ใช่ "ข้อความผู้ใช้คนแรก"
    let last_user_msg = prepared_history
        .iter()
        .rev()
        .find(|(role, _)| role == "user")
        .map(|(_, c)| c.clone())
        .unwrap_or_default();
    let session_focus = if opts.depth == 0 {
        affect::goal_block(
            &user_state.goal,
            &user_state.pending,
            user_state.done,
            &last_user_msg,
        )
    } else {
        None
    };
    // บล็อกโปรเจกต์ — บอกโมเดลว่า "อยู่ที่ไหน" (ไม่งั้นมันจะบอกว่ามองไม่เห็นโปรเจกต์)
    let project_block = if opts.depth == 0 {
        let name = opts.ws_name.clone().unwrap_or_else(|| {
            root.file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default()
        });
        let files = exec::list_root_entries(&root);
        Some(prompt::project_block(
            &name,
            &root.to_string_lossy(),
            &files,
        ))
    } else {
        None
    };
    let tone_block = if opts.depth == 0 {
        affect::tone_block(&user_state)
    } else {
        None
    };
    // งานที่ส่งให้โมเดล: ตัดคำหยาบแล้ว · ถ้าไม่มีคำขอจริง → reframe ให้โมเดลตอบรับอารมณ์ + ถามกลับ
    let task_text = if user_state.actionable {
        user_state.task.clone()
    } else if user_state.profanity || user_state.tone != affect::Tone::Neutral {
        affect::REFRAMED_TASK.to_string()
    } else {
        user_state.task.clone()
    };

    // ---- PROGRESSIVE DISCLOSURE: skill ที่ตรงกับงานโหลดเต็ม · ที่เหลืออยู่ในแคตตาล็อก ----
    // (orchestrator เท่านั้น — sub-agent ไม่ต้องรู้เรื่อง skill)
    let all_skills = skills::load_skills(&agent.store);
    let relevant_skills = if opts.depth == 0 {
        // ⚠️ ใช้ "task" (คำขอที่ LLM สกัดมา / หรือ cleaned ตอน fallback) ไม่ใช่ REFRAMED_TASK
        // (ตอน reframe, task_text คือข้อความอังกฤษ → คำในนั้นเช่น "session/request" อาจไป match skill ผิดตัว)
        skills::relevant_for_task(&user_state.task, &all_skills)
    } else {
        Vec::new()
    };
    let hidden_count = if opts.depth == 0 {
        all_skills.len().saturating_sub(relevant_skills.len())
    } else {
        0
    };
    let skill_catalog = if opts.depth == 0 && hidden_count > 0 {
        let hidden: Vec<crate::state::SkillEntry> = all_skills
            .iter()
            .filter(|s| !relevant_skills.iter().any(|r| r.name == s.name))
            .cloned()
            .collect();
        Some(skills::catalog(&hidden))
    } else {
        None
    };

    let mut tools = match &opts.tools {
        Some(t) => t.clone(),
        None => tools::get_tools(
            &opts.mode,
            &tools::ToolOptions {
                trusted: opts.trusted,
                save: opts.plan_mode || opts.spec_mode,
                done: opts.approved_plan.is_some(),
                has_hidden_skills: hidden_count > 0,
                ..Default::default()
            },
            &relevant_skills,
        ),
    };

    // ---- system prompt (orchestrator เท่านั้นที่ได้ playbook/evals/AGENTS.md) ----
    if !opts.delegate {
        tools.retain(|t| !matches!(t.pointer("/function/name").and_then(Value::as_str),
            Some("research_subagent" | "task_verify")));
    }
    let (mut system, sys_logs) = build_system(
        agent,
        &task_text,
        &opts,
        &root,
        session_focus.as_deref(),
        project_block.as_deref(),
        tone_block.as_deref(),
        skill_catalog.as_deref(),
    );
    if main_work {
        system.push('\n');
        system.push_str(review::GOAL);
    }
    let mut prompted = false;
    for l in sys_logs {
        log(l);
    }

    let mut messages: Vec<Value> = vec![json!({ "role": "system", "content": system })];
    for (role, content) in &prepared_history {
        messages.push(json!({ "role": role, "content": content }));
    }
    messages.push(json!({ "role": "user", "content": task_text }));

    if !opts.no_banner {
        log(format!("Task: {user_task}"));
        log(format!(
            "Model: {} | maxSteps: {}{}{}",
            cfg.model,
            opts.max_steps,
            opts.temp
                .map(|t| format!(" | temp: {t}"))
                .unwrap_or_default(),
            if opts.mode == "code" {
                " | mode: 💻 code"
            } else {
                ""
            }
        ));
    }

    let mut specs_tok = est_tok(&serde_json::to_string(&tools).unwrap_or_default());

    // ---- สถานะของ run (ใช้เรียนรู้หลังจบ) ----

    let mut errors: Vec<String> = Vec::new();
    let mut tools_used: HashMap<String, u32> = HashMap::new();
    let mut cache: HashMap<String, String> = HashMap::new();
    // loop guard: นับการเรียก (tool, path) เดิมในรอบนี้ — กันโมเดลวนจนกิน token
    let mut call_counts: HashMap<String, u32> = HashMap::new();
    let mut steps_used = 0u32;
    let outcome: Option<&'static str>;
    let run_id = format!("{:x}-{:016x}", playbook::now_ms(), rand::random::<u64>());
    if opts.depth > 0 {
        opts.checkpoint_pins
            .lock()
            .push(checkpoint::RunPin::new(&agent.store, &run_id));
    }
    let live_specs = Arc::new(parking_lot::Mutex::new(Vec::<Value>::new()));
    // รอบ #15: จำนวนครั้งที่ gate บังคับให้ตรวจงานที่มอบหมด (กันวนไม่จบ)
    let mut gate_hits: u32 = 0;
    let mut failed_rounds = 0u32;
    let mut successful_path:Vec<String>=Vec::new();
    // รอบ #17: จำนวนครั้งที่บังคับให้ main ระบุแผนใหม่ (งาน escalate → ต้อง re-plan)
    let mut replan_hits: u32 = 0;

    for step in 1..=opts.max_steps {
        trim_tool_results(&mut messages, opts.budget.trim_more(), cfg.trim_old_tool_chars);
        let msgs_json = serde_json::to_string(&messages).unwrap_or_default();
        let estimated = specs_tok.saturating_add(est_tok(&msgs_json));
        let Some(reservation) = opts.budget.reserve(estimated, opts.depth > 0, &opts.signal).await else {
            break;
        };
        steps_used = step as u32;
        if !opts.no_banner {
            log(format!("── step {step} ───────────────────────────────"));
        }
        let mut body = json!({
            "model": cfg.model,
            "messages": messages,
            "tools": tools,
        });
        if let Some(max_tokens) = reservation.max_tokens {
            body["max_tokens"] = json!(max_tokens);
        }
        if let Some(t) = opts.temp {
            body["temperature"] = json!(t);
        }

        // ---- เรียกโมเดล ----
        let msg: LlmMessage = {
            let emit2 = emit.clone();
            let mut on_delta = move |t: Option<&str>| match t {
                Some(s) => emit2(AgentEvent::AnswerDelta(s.to_string())),
                None => emit2(AgentEvent::AnswerReset),
            };
            let emit3 = emit.clone();
            let mut on_retry = move |line: &str| emit3(AgentEvent::Log(line.to_string()));

            let r = agent
                .llm
                .call_stream(&cfg, &body, &opts.signal, &mut on_delta, &mut on_retry)
                .await;
            match r {
                Ok(m) => m,
                Err(_) if opts.signal.load(Ordering::Relaxed) || opts.budget.stopped() => break,
                Err(_e) => {
                    // stream พัง → ลองแบบไม่ stream ก่อนยอมแพ้
                    let emit4 = emit.clone();
                    let mut on_retry2 = move |line: &str| emit4(AgentEvent::Log(line.to_string()));
                    match agent
                        .llm
                        .call(&cfg, &body, &opts.signal, &mut on_retry2)
                        .await
                    {
                        Ok(m2) => {
                            emit(AgentEvent::AnswerReset);
                            m2
                        }
                        Err(e2) => {
                            outcome = Some(if opts.signal.load(Ordering::Relaxed) {
                                "stopped"
                            } else {
                                "crashed"
                            });
                            finalize(
                                agent,
                                &opts,
                                user_task,
                                &run_id,
                                &cfg,
                                steps_used,
                                &tools_used,
                                &errors,
                                outcome.unwrap(),
                                &emit,
                            )
                            .await;
                            return Err(e2);
                        }
                    }
                }
            }
        };

        let (in_tok, out_tok) = reservation.settle(&msg);
        let in_mark = if msg.usage.and_then(|u| u.prompt_tokens).is_some() { "" } else { "~" };
        let out_mark = if msg.usage.and_then(|u| u.completion_tokens).is_some() { "" } else { "~" };
        log(format!("  ⛁ {in_mark}{in_tok} tok in"));
        log(format!("  ⛁ {out_mark}{out_tok} tok out"));
        if opts.budget.stopped() || opts.signal.load(Ordering::Relaxed) {
            emit(AgentEvent::AnswerReset);
            break;
        }

        let mut assistant = json!({ "role": "assistant", "content": msg.content });
        if !msg.tool_calls.is_empty() {
            let tcs: Vec<Value> = msg
                .tool_calls
                .iter()
                .map(|tc| {
                    json!({
                        "id": tc.id,
                        "type": tc.kind,
                        "function": { "name": tc.function.name, "arguments": tc.function.arguments }
                    })
                })
                .collect();
            assistant["tool_calls"] = json!(tcs);
        }
        messages.push(assistant);

        // ---- โมเดลขอใช้ tool ----
        if !msg.tool_calls.is_empty() {
            emit(AgentEvent::AnswerReset);
            log(format!(
                "  Model requests: {}",
                msg.tool_calls
                    .iter()
                    .map(|t| t.function.name.clone())
                    .collect::<Vec<_>>()
                    .join(", ")
            ));

            if main_work {
                if step == 1 {
                    if let Some(goal) = msg.content.trim().strip_prefix("🎯 ")
                        .filter(|s| !s.contains(['\n', '\r']) && s.chars().count() <= 160) {
                        log(format!("◈ goal {}", playbook::scrub_secrets(goal)));
                    }
                }
                if let Some((_, label)) = review::PHASES.iter().find(|(name, _)|
                    msg.tool_calls.iter().any(|tc| tc.function.name == *name)) {
                    log(format!("◈ phase {label}"));
                }
            }
            let results = run_tool_calls(
                agent,
                &cfg,
                &opts,
                &msg.tool_calls,
                &mut cache,
                &mut call_counts,
                &mut errors,
                &mut tools_used,
                &live_specs,
                &emit,
                &run_id,
            )
            .await;

            if opts.budget.stopped() || opts.signal.load(Ordering::Relaxed) {
                break;
            }
            if main_work {
                if let Some(status) = opts.review.as_ref().and_then(|r| r.lock().finish_batch()) {
                    log(format!("◈ check {status}"));
                }
            }
            let mut sent = HashMap::new();
            for r in &results {
                let content = if r.result.len()>256 && !r.result.starts_with("Error:") {
                    match sent.insert(r.result.as_str(),r.id.as_str()) {
                        Some(id)=>format!("Identical output to tool call {id} in this batch."),
                        None=>exec::truncate(&r.result,8000),
                    }
                } else {exec::truncate(&r.result,8000)};
                messages.push(json!({
                    "role": "tool",
                    "tool_call_id": r.id,
                    "content": content
                }));
            }
            // live-spec: tool ที่เพิ่งสร้างสำเร็จ → ใช้ได้ทันทีใน run เดียวกัน
            let fresh = live_specs.lock().clone();
            let old_count = tools.len();
            for spec in fresh {
                if !tools
                    .iter()
                    .any(|t| t.pointer("/function/name") == spec.pointer("/function/name"))
                {
                    tools.push(spec);
                }
            }

            if main_work {
                let mut failures=Vec::new();
                for result in &results {
                    if let Some(call)=msg.tool_calls.iter().find(|tc|tc.id==result.id) {
                        let name=&call.function.name;
                        if result.result.starts_with("Error:") || (result.result.starts_with("### SANDBOX RUN") && result.result.lines().nth(1)!=Some("exit 0")) {
                            failures.push(name.clone());
                        } else if successful_path.last()!=Some(name) && successful_path.len()<12 && tools::built_in_names().contains(name) {
                            successful_path.push(name.clone());
                        }
                    }
                }
                failed_rounds=if failures.is_empty(){0}else{failed_rounds+1};
                if failed_rounds==1 || failed_rounds==2 {
                    let next=if failed_rounds==1 {"Inspect the failure and revise only the blocked step."}else{"Switch approach or report the exact blocker. Do not repeat a failing action."};
                    let guidance=format!("{} failed. {next} Preserve completed work. Never bypass denial or permissions.",failures.join(", "));
                    log(format!("Replan: {guidance}"));
                    messages.push(json!({"role":"user","content":guidance}));
                }
            }
            if tools.len() != old_count {
                specs_tok = est_tok(&serde_json::to_string(&tools).unwrap_or_default());
            }
            // ---- โหมดแผน/สเปก: บันทึกแผนเสร็จ → จบรอบที่นี้ รอผู้ใช้อนุมัติ ----
            // (ไม่ให้โมเดลกิน step ต่อจนชน maxSteps แล้วตอบว่า "Stopped: reached max steps")
            if opts.plan_mode || opts.spec_mode {
                let saved = msg.tool_calls.iter().any(|tc| {
                    tc.function.name == "save_plan"
                        && results
                            .iter()
                            .any(|r| r.id == tc.id && r.result.contains("saved"))
                });
                if saved {
                    let note = if opts.spec_mode {
                        "สเปกพร้อมอนุมัติแล้ว — กดปุ่มอนุมัติในแชตเพื่อให้ผมลงมือทำตามงาน"
                    } else {
                        "แผนพร้อมอนุมัติแล้ว — กดปุ่มอนุมัติในแชตเพื่อให้ผมลงมือทำตามแผน"
                    };
                    log("  แผนบันทึกแล้ว — จบรอบรอผู้ใช้อนุมัติ".to_string());
                    outcome = Some(if errors.is_empty() {
                        "ok"
                    } else {
                        "answered-with-errors"
                    });
                    finalize(
                        agent,
                        &opts,
                        user_task,
                        &run_id,
                        &cfg,
                        steps_used,
                        &tools_used,
                        &errors,
                        outcome.unwrap(),
                        &emit,
                    )
                    .await;
                    return Ok(note.to_string());
                }
            }
            continue;
        }

        // ---- GATE (รอบ #15): ยังตรวจงานที่มอบหมดไม่ครบ → บังคับให้ตรวจก่อนจบรอบ ----
        // (งานย่อยที่ผ่านชั้นเครื่องแล้วถูกปิดอัตโนมัติ · ที่เหลือ = main ต้องตัดสินเอง)
        let open: Vec<String> = {
            let list = opts.delegated.lock();
            list.iter()
                .filter(|d| d.is_open())
                .map(|d| d.id.clone())
                .collect()
        };
        if !open.is_empty() {
            if gate_hits < MAX_GATE_HITS {
                gate_hits += 1;
                log(format!(
                    "  🔎 gate: ยังตรวจงานที่มอบหมดไม่ครบ: {}",
                    open.join(", ")
                ));
                messages.push(json!({
                    "role": "user",
                    "content": format!(
                        "ยังตรวจงานที่มอบหมดไม่ครบ: {}\n- ตรวจงานที่ไม่ผ่านด้วย task_verify (pass | fail | escalate)\n- escalate เมื่อผ่านไม่ได้ใน 1 รอบ → ระบุว่าจะปรับแผนอย่างไร",
                        open.join(", ")
                    )
                }));
                continue; // ไม่จบรอบ — ต้องตรวจงานให้ครบก่อน
            }
            // เกิน cap → ปิดงานค้างเป็น escalate แล้วจบรอบ (กันวนไม่จบ)
            {
                let mut list = opts.delegated.lock();
                for d in list.iter_mut() {
                    if d.is_open() {
                        d.status = delegate::VerifyStatus::Escalated;
                        d.lease.take();
                        task_manager::log(&emit, &d.id, d.status);
                    }
                }
            }
            log(format!(
                "  ⚠️ gate: ตรวจงานค้างเกิน {} ครั้ง → escalate แล้วจบรอบ: {}",
                MAX_GATE_HITS,
                open.join(", ")
            ));
        }

        // ---- RE-PLAN GATE (รอบ #17): มีงานที่ escalate → บังคับให้ main ระบุแผนใหม่ก่อนจบรอบ ----
        // (งานที่ verify ไม่ผ่านแล้วหมดโควตา/ถูก escalate → ต้องบอกผู้ใช้ว่าจะปรับแผนอย่างไร)
        let escalated: Vec<String> = {
            let list = opts.delegated.lock();
            list.iter()
                .filter(|d| d.status == delegate::VerifyStatus::Escalated)
                .map(|d| d.id.clone())
                .collect()
        };
        if !escalated.is_empty() && replan_hits < MAX_REPLAN_HITS {
            replan_hits += 1;
            log(format!(
                "  🔁 re-plan: งานที่ escalate ต้องระบุแผนใหม่: {}",
                escalated.join(", ")
            ));
            messages.push(json!({
                "role": "user",
                "content": format!(
                    "มีงานที่ไม่ผ่านและต้องปรับแผน: {}\n- [re-plan] ต้องระบุในคำตอบสุดท้ายว่าจะปรับแผนอย่างไร (หัวข้อ 'ต่างจากแผน:')",
                    escalated.join(", ")
                )
            }));
            continue; // ไม่จบรอบ — ต้องระบุแผนใหม่ก่อน
        }

        let gap = if main_work { opts.review.as_ref().and_then(|r| r.lock().gap()) } else { None };
        if let Some(reason) = gap {
            if !prompted && step < opts.max_steps && opts.trusted
                && tools.iter().any(|t| t.pointer("/function/name").and_then(Value::as_str) == Some("run_command")) {
                prompted = true;
                emit(AgentEvent::AnswerReset);
                log("◈ phase กำลังทบทวนผลตรวจและสิ่งที่ยังขาด".into());
                messages.push(json!({"role":"user", "content":review::RETRY}));
                continue;
            }
            log(format!("◈ check {reason}"));
        }
        // ---- โมเดลตอบจบ ----
        if !opts.no_banner {
            log("══════════ FINAL ANSWER ══════════".to_string());
        }
        outcome = Some(if errors.is_empty() && gap.is_none() && escalated.is_empty() {
            "ok"
        } else {
            "answered-with-errors"
        });

        if main_work && outcome==Some("ok") && successful_path.len()>=2 && opts.root.is_some() && !crate::config::evals_off() {
            let keys: Vec<_>=evals::task_words(&playbook::scrub_secrets(user_task)).into_iter().take(6).collect();
            if !keys.is_empty() && !evals::load_evals_for(&agent.store,&root).iter().any(|e|evals::jac(&keys,&e.keywords)>=0.8) {
                let hint=format!("Prior tools (verify again): {}",successful_path.join(" -> "));
                evals::add_eval_for(&agent.store,&root,&keys,&[hint]);
            }
        }
        finalize(
            agent,
            &opts,
            user_task,
            &run_id,
            &cfg,
            steps_used,
            &tools_used,
            &errors,
            outcome.unwrap(),
            &emit,
        )
        .await;

        if !escalated.is_empty() {
            let warning = gap.unwrap_or("");
            return Ok(format!("ยังมีงานย่อยที่ไม่ผ่านการตรวจรับ: {} {warning}\n\n{}", escalated.join(", "), msg.content));
        }
        return Ok(match gap {
            Some(reason) => format!("ข้อจำกัดในการตรวจงาน — {reason}\n\n{}", msg.content),
            None => msg.content,
        });
    }

    let stopped = opts.signal.load(Ordering::Relaxed);
    let stop_msg = if stopped {
        outcome = Some("stopped");
        "Stopped: cancelled.".to_string()
    } else if opts.budget.stopped() {
        outcome = Some("budget");
        budget_summary(&opts, steps_used)
    } else {
        outcome = Some("maxsteps");
        format!("Stopped: reached max steps ({}).", opts.max_steps)
    };
    log(stop_msg.clone());
    finalize(
        agent,
        &opts,
        user_task,
        &run_id,
        &cfg,
        steps_used,
        &tools_used,
        &errors,
        outcome.unwrap(),
        &emit,
    )
    .await;
    if stopped || (opts.depth > 0 && opts.budget.stopped()) {
        return Err(AppError::msg(stop_msg));
    }
    Ok(stop_msg)
}

// ---------------------------------------------------------------------
// system prompt
// ---------------------------------------------------------------------
fn build_system(
    agent: &Agent,
    user_task: &str,
    opts: &RunOptions,
    root: &Path,
    session_focus: Option<&str>,
    project_block: Option<&str>,
    tone_block: Option<&str>,
    skill_catalog: Option<&str>,
) -> (String, Vec<String>) {
    if opts.depth != 0 {
        // sub-agent → ใช้ prompt คู่งาน (กฎจบงาน) เพื่อให้จบงานใน context เดียว
        let p = if opts.worker_system {
            prompt::sub_system_prompt()
        } else {
            prompt::SYSTEM_PROMPT.to_string()
        };
        let scope = opts.scope.as_deref().unwrap_or_default();
        return (format!("{p}\nWRITE_SCOPE: {}", json!(scope)), Vec::new());
    }
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    // ย้าย state แบบ global (เดิม) เข้า scope ของโปรเจคนี้ — ครั้งเดียวทั้งระบบ
    agent.store.migrate_legacy_scope_state(root);
    let _=crate::memory::import_once(&agent.store,root);
    let memory_keys: Vec<String> = if agent.store.db().ok().flatten().is_some(){Vec::new()}else{agent
        .store
        .load_memory_for(root)
        .iter()
        .map(|m| m.key.clone())
        .collect()};
    let pb = playbook::load_playbook_for_task(&agent.store, root, user_task);
    let ev = evals::load_evals_for_task(&agent.store, root, user_task);
    let ag = agent.store.read_agents_rules_for(root);

    let (mut prompt,meta)=prompt::build_system_prompt(
        &opts.mode,
        opts.trusted,
        opts.plan_mode,
        opts.spec_mode,
        opts.approved_plan.as_ref(),
        &memory_keys,
        if pb.is_empty() {
            None
        } else {
            Some(pb.as_str())
        },
        if ev.is_empty() {
            None
        } else {
            Some(ev.as_str())
        },
        ag.as_deref(),
        &today,
        session_focus,
        project_block,
        tone_block,
        skill_catalog,
        opts.delegate,
    );
    prompt.push_str(&crate::memory::context(&agent.store,Some(root),user_task));
    (prompt,meta)
}

// ---------------------------------------------------------------------
// STREAMING TOOL-OUTPUT (§5 #3) — ส่งผล tool ออกไปให้ผู้ใช้เห็น "สด"
// ---------------------------------------------------------------------
/// ย่อผล tool ให้เหลือ 1 บรรทัดเดียว (ไม่เกิน n ตัวอักษร) — ไม่มี newlines
/// ⚠️ parity: คู่กับ previewToolResult ใน research-agent.js
pub fn preview_tool_result(s: &str, n: usize) -> String {
    let flat: String = s
        .chars()
        .map(|c| if c == '\n' || c == '\r' { ' ' } else { c })
        .collect();
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= n {
        flat
    } else {
        let cut: String = flat.chars().take(n).collect();
        format!("{cut}…")
    }
}

// ---------------------------------------------------------------------
// เรียก tool ทั้งชุด (ขนาน + dedupe cache)
// ---------------------------------------------------------------------
fn shared_read(name: &str) -> bool {
    matches!(name, "file_read" | "file_list" | "file_grep" | "calculator" | "memory_recall" | "web_search" | "web_fetch")
}

fn batch_sources(calls: &[llm::ToolCall]) -> Vec<usize> {
    let mut seen = HashMap::new();
    let pure = calls.iter().all(|t| shared_read(&t.function.name));
    calls.iter().enumerate().map(|(i, t)| {
        if !pure { return i; }
        let Ok(args) = serde_json::from_str::<Value>(&t.function.arguments) else { return i };
        *seen.entry((&t.function.name, args.to_string())).or_insert(i)
    }).collect()
}

#[test]
fn duplicate_batch_reads_share_only_identical_inputs() {
    let call = |name: &str, args: &str| llm::ToolCall { id: String::new(), kind:"function".into(),
        function:llm::ToolCallFn{name:name.into(),arguments:args.into()} };
    let mut batch=vec![call("file_read",r#"{"path":"x"}"#); 50];
    batch.push(call("file_read",r#"{"path":"x","offset":5}"#));
    let sources=batch_sources(&batch);
    assert_eq!(sources.iter().enumerate().filter(|(i,s)| *i==**s).count(),2);
    batch.push(call("file_write","{}"));
    assert_eq!(batch_sources(&batch),(0..52).collect::<Vec<_>>());
}

#[derive(Clone)]
struct ToolResult {
    id: String,
    result: String,
    /// คำเตือน loop guard (แยกจาก result เพื่อไม่ให้ติด cache)
    warn: String,
}

#[allow(clippy::too_many_arguments)]
async fn run_tool_calls(
    agent: &Agent,
    cfg: &Config,
    opts: &RunOptions,
    tool_calls: &[llm::ToolCall],
    cache: &mut HashMap<String, String>,
    call_counts: &mut HashMap<String, u32>,
    errors: &mut Vec<String>,
    tools_used: &mut HashMap<String, u32>,
    live_specs: &Arc<parking_lot::Mutex<Vec<Value>>>,
    emit: &EventSink,
    run_id: &str,
) -> Vec<ToolResult> {
    static WORKER_TOOLS: once_cell::sync::Lazy<Vec<String>> = once_cell::sync::Lazy::new(|| {
        tools::subagent_specs().iter().filter_map(|spec| {
            spec.pointer("/function/name")?.as_str().map(str::to_owned)
        }).collect()
    });
    let root = opts
        .root
        .clone()
        .unwrap_or_else(|| agent.config.read().data_dir.clone());
    // รอบ #15: เก็บ id ของ checkpoint ที่สร้างใน run นี้ (หลักฐานว่าแก้ไฟล์อะไร)
    let ckpts = opts.checkpoints.clone();

    let sources = batch_sources(tool_calls);
    let pure = tool_calls.iter().all(|t| shared_read(&t.function.name));
    let mut futs = Vec::new();
    for (index, tc) in tool_calls.iter().enumerate() {
        if sources[index] != index { continue; }
        let args: Value =
            serde_json::from_str(&tc.function.arguments).unwrap_or_else(|_| json!({}));
        let key = format!(
            "{}::{}",
            tc.function.name,
            serde_json::to_string(&args).unwrap_or_default()
        );

        emit(AgentEvent::Log(format!(
            "  → {}({})",
            tc.function.name,
            exec::truncate(&serde_json::to_string(&args).unwrap_or_default(), 120)
        )));

        // ---- loop guard (รอบ #12): นับการเรียก (tool, path) เดิมในรอบนี้ ----
        // (เคยเกิด: ยิง file_read ไฟล์เดิม 20+ ครั้งด้วย offset ต่างๆ → ครบ max steps + กิน 230k token)
        let path_for_count = args
            .get("path")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let count_key = key.clone();
        let cnt = call_counts.entry(count_key).or_insert(0);
        *cnt += 1;
        let count = *cnt;

        // ---- dedupe: เคยเรียกเดียวกันใน run นี้ → ใช้ผลเดิม (เฉพาะ tool ที่อ่านอย่างเดียว) ----
        // รอบ #17: tool ที่เปลี่ยน state (file_edit/file_write/run_command/มอบงานย่อย) → ไม่ cache
        // และต้องล้าง cache เดิมทิ้ง (ไม่งั้น agent จะอ่านไฟล์เก่าแล้ววนแก้ผิดจนเตะ maxSteps)
        let read_only = tools::is_read_only_tool(&tc.function.name);
        let cached = if pure && read_only && (crate::commands::web_enabled() || !tc.function.name.starts_with("web_")) { cache.get(&key).cloned() } else { None };
        if cached.is_some() {
            emit(AgentEvent::Log(format!(
                "  ↻ cached ({}) — reused to save cost",
                tc.function.name
            )));
        }

        let ctx = ToolCtx {
            root: root.clone(),
            trusted: opts.trusted,
            depth: opts.depth,
            fetch_chars: if opts.depth > 0 {
                cfg.subagent_fetch_chars
            } else {
                cfg.fetch_max_chars
            },
            signal: opts.signal.clone(),
            store: agent.store.clone(),
            config: Arc::new(RwLock::new(cfg.clone())),
            llm: agent.llm.clone(),
            on_run: opts.on_run.clone(),
            on_plan: opts.on_plan.clone(),
            live_specs: live_specs.clone(),
            scope: opts.scope.clone(),
            written: opts.written.clone(),
        };

        let name = tc.function.name.clone();
        let id = tc.id.clone();
        let emit2 = emit.clone();
        let run_id = run_id.to_string();
        let ckpts = ckpts.clone();

        futs.push(async move {
            let start=std::time::Instant::now();
            let label=name.clone();
            let hit=cached.is_some();
            let outcome:Option<ToolResult>=async move {
            if ctx.depth > 0 && !WORKER_TOOLS.contains(&name) {
                return Some(ToolResult {
                    id,
                    result: format!("Error: tool {name} is not available to sub-agents"),
                    warn: String::new(),
                });
            }
            let result = match cached {
                Some(hit) => hit,
                None => {
                    // ---- รอบ #15: มอบงานย่อย / ปิดงานย่อย ----
                    if name == "research_subagent" {
                        let r = match delegate_tasks(agent, &args, opts, &emit2, &run_id).await {
                            Ok(txt) => txt,
                            Err(e) => {
                                let m = format!("Error: {e}");
                                emit2(AgentEvent::Log(format!("  ✗ {m}")));
                                m
                            }
                        };
                        return Some(ToolResult {
                            id,
                            result: r,
                            warn: String::new(),
                        });
                    }
                    if name == "task_verify" {
                        let r = task_verify(&args, &ctx.store, opts, &emit2);
                        return Some(ToolResult {
                            id,
                            result: r,
                            warn: String::new(),
                        });
                    }
                    // ให้ main จองไฟล์ระหว่าง snapshot และ write ด้วย เพื่อไม่ชน sub ในแชทอื่น
                    let mut args = args;
                    let mut _write_guard = None;
                    if matches!(name.as_str(), "file_write" | "file_edit") {
                        let path = args.get("path").and_then(Value::as_str).unwrap_or("");
                        let reservation = task_manager::relative(path).and_then(|rel| {
                            if ctx.depth == 0 {
                                _write_guard = Some(task_manager::Lease::main_write(&ctx.root, &run_id, &rel)?);
                            } else if !delegate::check_scope(&rel, ctx.scope.as_deref().unwrap_or_default()) {
                                return Err(AppError::msg(format!("scope violation: {rel} is outside the delegated scope")));
                            }
                            Ok(rel)
                        });
                        match reservation {
                            Ok(rel) => args["path"] = json!(rel),
                            Err(e) => return Some(ToolResult {
                                id, result: format!("Error: {e}"), warn: String::new(),
                            }),
                        }
                    }
                    let rec = checkpoint::checkpoint_before(
                        &ctx.store, &name, &args, &ctx.root, &run_id,
                    );
                    if let Some(rec) = &rec {
                        emit2(AgentEvent::Log(format!(
                            "  🔒 checkpoint ({} file{}) ก่อน {name}",
                            rec.files.len(),
                            if rec.files.len() > 1 { "s" } else { "" }
                        )));
                    } else if ctx.depth > 0
                        && matches!(name.as_str(), "file_edit" | "file_write")
                        && !crate::config::checkpoints_off()
                    {
                        return Some(ToolResult {
                            id,
                            result: format!("Error: ไม่สามารถสร้าง checkpoint ก่อน {name} จึงงดแก้ไฟล์"),
                            warn: String::new(),
                        });
                    }
                    match exec::run_tool(&name, &args, &ctx).await {
                        Ok(r) => {
                            if matches!(name.as_str(), "file_edit" | "file_write") {
                                if let Some(review) = &opts.review { review.lock().changed = true; }
                            }
                            // ไม่ผูก checkpoint ของการเขียนที่ถูกปฏิเสธกับงานนี้
                            if let Some(rec) = rec {
                                ckpts.lock().push(rec.id);
                            }
                            // ---- STREAMING TOOL-OUTPUT: ส่งผล tool ออกไปทีละตัวทันที ----
                            // ผู้ใช้เห็นผลลัพธ์ของแต่ละ tool ขณะที่ยังรันอยู่ ไม่ต้องรอจนจบ
                            if !r.trim().is_empty() {
                                emit2(AgentEvent::Log(format!(
                                    "  ← {}: {}",
                                    name,
                                    preview_tool_result(&r, 240)
                                )));
                            }
                            r
                        }
                        Err(e) => {
                            let msg = format!("Error: {}", e);
                            emit2(AgentEvent::Log(format!("  ✗ {msg}")));
                            msg
                        }
                    }
                }
            };
            // ---- loop guard (รอบ #12): เตือนเมื่อเรียก tool+path เดิมซ้ำเกิน 3 ครั้งในรอบนี้ ----
            // (แยกไว้ ไม่ปนใน cache — cache เก็บผลลัพธ์จริง)
            let warn = if count >= 3 && !path_for_count.is_empty() {
                exec::repeat_warning(&name, &path_for_count, count)
            } else {
                String::new()
            };
            Some(ToolResult { id, result, warn })
            }.await;
            let failed = outcome.as_ref().map_or(true, |v| v.result.starts_with("Error:") || (v.result.starts_with("### SANDBOX RUN") && v.result.lines().nth(1).is_some_and(|line| line != "exit 0")));
            if failed {crate::observe::error("tool");}
            crate::observe::event("tool",&label,if failed{"failed"}else if hit{"cached"}else{"ok"},start.elapsed().as_millis() as u64,Value::Null);
            outcome
        });
    }

    let mut unique = futures_util::future::join_all(futs).await.into_iter();
    let mut results: Vec<Option<ToolResult>> = Vec::with_capacity(sources.len());
    for (i, source) in sources.into_iter().enumerate() {
        if i == source {
            results.push(unique.next().flatten());
        } else {
            let mut copy = results[source].clone();
            if let Some(r) = &mut copy { r.id = tool_calls[i].id.clone(); }
            results.push(copy);
        }
    }

    let mut out = Vec::new();
    let mut dirty_cache = false; // รอบ #17: มี tool ที่เปลี่ยน state → ล้าง cache เดิมทิ้ง
    for (i, r) in results.into_iter().enumerate() {
        let Some(r) = r else { continue };
        // cache + error accounting
        let tc = &tool_calls[i];
        let args: Value =
            serde_json::from_str(&tc.function.arguments).unwrap_or_else(|_| json!({}));
        let key = format!(
            "{}::{}",
            tc.function.name,
            serde_json::to_string(&args).unwrap_or_default()
        );
        if r.result.starts_with("Error: ") {
            let msg = playbook::scrub_secrets(&r.result.chars().skip(7).collect::<String>());
            errors.push(msg.chars().take(200).collect());
            if errors.len() > 8 {
                errors.remove(0);
            }
        }
        // รอบ #17: cache เฉพาะ tool ที่อ่านอย่างเดียว — tool ที่แก้ state ไม่ cache (และล้าง cache เดิม)
        if shared_read(&tc.function.name) && !r.result.starts_with("Error:") {
            cache.insert(key, r.result.clone());
        } else {
            dirty_cache = true;
        }
        *tools_used.entry(tc.function.name.clone()).or_insert(0) += 1;
        let mut r = r;
        if !r.warn.is_empty() {
            r.result.push_str(&r.warn);
        }
        out.push(r);
    }
    // รอบ #17: พอมีอะไรไปแก้ไฟล์/มอบงานย่อย → ผลลัพธ์ที่ cache ไว้อาจเก่า → ทิ้งให้อ่านใหม่
    if dirty_cache {
        cache.clear();
    }
    out
}

// ---------------------------------------------------------------------
// ปิดงาน: event log + circuit 1 (reflect) + circuit 3 (eval)
// ---------------------------------------------------------------------
#[allow(clippy::too_many_arguments)]
async fn finalize(
    agent: &Agent,
    opts: &RunOptions,
    user_task: &str,
    run_id: &str,
    cfg: &Config,
    steps: u32,
    tools_used: &HashMap<String, u32>,
    errors: &[String],
    outcome: &str,
    emit: &EventSink,
) {
    if opts.depth != 0 {
        return;
    }

    let usage = opts.budget.used();
    let tok = usage.total();
    let mark = if usage.estimated { "~" } else { "" };
    emit(AgentEvent::Log(format!("  ⛁ session total {mark}{tok} tok")));
    emit(AgentEvent::Log(format!("⛁ usage main={} sub={} total={tok} budget={}",
        usage.main, usage.sub, opts.budget.limit)));
    // event log (append-only)
    let ev = crate::state::RunEvent {
        run_id: run_id.to_string(),
        ts: playbook::now_ms(),
        task: user_task.to_string(),
        steps,
        tools: json!(tools_used),
        outcome: outcome.to_string(),
        errors: errors.to_vec(),
        tok,
        own_tok: usage.main,
        child_tok: usage.sub,
        input_tok: usage.input,
        output_tok: usage.output,
        token_budget: opts.budget.limit,
        estimated: usage.estimated,
        model: cfg.model.clone(),
    };
    let _ = agent.store.append_event(&ev);
    agent.store.trim_events(playbook::EVENTS_CAP);
    if matches!(outcome, "stopped" | "budget") {
        return;
    }

    // circuit 1: reflect (เฉพาะ run ที่มี error) — 1 LLM call
    // ⚠️ กฎที่เรียนรู้ → scope ของโปรเจคที่กำลังรันเท่านั้น (รอบ #13)
    let root = opts
        .root
        .clone()
        .unwrap_or_else(|| agent.config.read().data_dir.clone());
    if !errors.is_empty() {
        let reflect = reflect_on_run(agent, cfg, user_task, errors, opts, &root).await;
        if let Some((bumped, rule)) = reflect {
            let _=crate::memory::remember(&agent.store,&root,"lesson",&rule.tag,&rule.rule);
            emit(AgentEvent::Log(format!(
                "  📓 playbook {}: {}",
                if bumped { "⬆ bump" } else { "➕ new rule" },
                exec::truncate(&rule.rule, 120)
            )));
        }
    }

    // circuit 3: eval (เฉพาะงานสำเร็จ + ≥3 steps + ใช้ tool)
    if !crate::config::evals_off() && outcome == "ok" && steps >= 3 && !tools_used.is_empty() {
        let keys: Vec<_>=evals::task_words(&playbook::scrub_secrets(user_task)).into_iter().take(6).collect();
        if evals::load_evals_for(&agent.store,&root).iter().any(|e|evals::jac(&keys,&e.keywords)>=0.8) { return; }
        if let Some((keywords, check)) = eval_on_run(agent, cfg, user_task, opts).await {
            let (bumped, entry) = evals::add_eval_for(&agent.store, &root, &keywords, &check);
            emit(AgentEvent::Log(format!(
                "  🎯 eval {}: {}",
                if bumped {
                    "⬆ bump"
                } else {
                    "➕ new checklist"
                },
                exec::truncate(&entry.check.join(" → "), 90)
            )));
        }
    }
}

async fn reflect_on_run(
    agent: &Agent,
    cfg: &Config,
    user_task: &str,
    errors: &[String],
    opts: &RunOptions,
    root: &Path,
) -> Option<(bool, crate::state::Rule)> {
    let errs = errors.join("; ");
    let body = json!({
        "model": cfg.model,
        "messages": [
            { "role": "system", "content": prompt::REFLECT_SYSTEM },
            { "role": "user", "content": format!(
                "Task: {}\nErrors: {}",
                exec::truncate(user_task, 200),
                exec::truncate(&errs, 600)
            ) }
        ],
        "temperature": 0,
        "max_tokens": 120
    });
    let msg = agent
        .llm
        .call(cfg, &body, &opts.signal, &mut |_| {})
        .await
        .ok()?;
    let text = msg.content.trim();
    // รูปแบบ: "TAG: rule-text"
    let (tag, rule) = text.split_once(':')?;
    let tag = tag.trim().to_lowercase();
    let rule = rule.trim();
    if rule.is_empty() {
        return None;
    }
    playbook::add_rule_for(&agent.store, root, rule, &tag)
}

async fn eval_on_run(
    agent: &Agent,
    cfg: &Config,
    user_task: &str,
    opts: &RunOptions,
) -> Option<(Vec<String>, Vec<String>)> {
    let body = json!({
        "model": cfg.model,
        "messages": [
            { "role": "system", "content": prompt::EVAL_SYSTEM },
            { "role": "user", "content": format!("Task: {}", exec::truncate(user_task, 200)) }
        ],
        "temperature": 0,
        "max_tokens": 120
    });
    let msg = agent
        .llm
        .call(cfg, &body, &opts.signal, &mut |_| {})
        .await
        .ok()?;
    let text = msg.content.trim();

    // "PATTERN: keywords | CHECK: step1; step2; step3"
    let (pattern, check) = text.split_once('|')?;
    let pattern = pattern
        .trim()
        .strip_prefix("PATTERN:")
        .unwrap_or(pattern.trim())
        .trim();
    let check = check
        .trim()
        .strip_prefix("CHECK:")
        .unwrap_or(check.trim())
        .trim();

    let keywords = evals::task_words(pattern);
    let checks: Vec<String> = check
        .split(';')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(3)
        .map(|s| s.chars().take(80).collect())
        .collect();
    if keywords.is_empty() || checks.is_empty() {
        return None;
    }
    Some((keywords, checks))
}

// ---------------------------------------------------------------------
// มอบงานย่อย (delegation) — main แตกงาน → sub ลงมือ → main ตรวจ
// ⚠️ parity: คู่กับ runSubagent/delegateTasks/taskVerify ใน research-agent.js
// ---------------------------------------------------------------------
/// เรียก sub-agent ทำงานย่อยหนึ่งชิ้น (context สะอาด · ไม่มีประวัติแชท)
/// - system prompt = prompt คู่งาน (research + กฎจบงาน)
/// - tool = ชุดย่อย (มี file_edit / file_write · ไม่มี run_command / task_verify)
/// - scope = ไฟล์ที่ main อนุญาตให้แตะ
/// - คืน (รายงาน, checkpoint ids ของไฟล์ที่ sub แก้, ลายนิ้วมือไฟล์หลังเขียน)
pub async fn run_subagent(
    agent: &Agent,
    task: &delegate::SubTask,
    opts: &RunOptions,
    emit: &EventSink,
) -> Result<(String, Vec<String>, checkpoint::WrittenFiles)> {
    if opts.depth + 1 > MAX_SUBAGENT_DEPTH {
        return Err(AppError::msg(
            "Depth limit reached: this agent cannot spawn further sub-agents",
        ));
    }
    emit(AgentEvent::Log(format!(
        "  spawning d{} for brief: \"{}\"...",
        opts.depth + 1,
        exec::truncate(&task.brief, 80)
    )));

    // goal anchoring — บรรทัดแรกของ prompt คือเป้าหมายของแชท (ไม่หลุด)
    let sub_prompt = if task.goal.trim().is_empty() {
        task.brief.trim().to_string()
    } else {
        format!("GOAL: {}\n\n{}", task.goal.trim(), task.brief.trim())
    };

    let sub_tools = tools::subagent_specs();
    // checkpoint ของ sub แยกชุด → ใช้เป็น "หลักฐานว่าแตะไฟล์อะไร"
    let sub_ckpts = Arc::new(parking_lot::Mutex::new(Vec::<String>::new()));

    let mut sub_opts = RunOptions {
        depth: opts.depth + 1,
        tools: Some(sub_tools),
        max_steps: 5,
        no_banner: true,
        temp: opts.temp,
        trusted: opts.trusted,
        signal: opts.signal.clone(),
        model: opts.model.clone(),
        api_key: opts.api_key.clone(),
        emit: emit.clone(),
        root: opts.root.clone(),
        // Some([]) = อ่านได้อย่างเดียว ส่วน None สงวนไว้ให้ main
        scope: Some(task.scope.clone()),
        worker_system: true,
        review: opts.review.clone(),
        checkpoints: sub_ckpts.clone(),
        checkpoint_pins: opts.checkpoint_pins.clone(),
        budget: opts.budget.clone(),
        ..Default::default()
    };
    sub_opts.mode = "research".to_string();

    let written = sub_opts.written.clone();
    let report = agent_loop(agent, &sub_prompt, sub_opts).await?;
    let ckpts = sub_ckpts.lock().clone();
    let written = written.lock().clone();
    Ok((report, ckpts, written))
}

/// ไฟล์ที่ถูกแก้ (จาก checkpoint) → หลักฐานว่า sub แตะอะไรบ้าง
fn changed_files(store: &Store, ckpt_ids: &[String]) -> Vec<String> {
    if ckpt_ids.is_empty() {
        return Vec::new();
    }
    let recs = checkpoint::load_ckpts(store);
    let mut out: Vec<String> = Vec::new();
    for id in ckpt_ids {
        if let Some(r) = recs.iter().find(|r| &r.id == id) {
            for f in &r.files {
                if !out.contains(&f.rel) {
                    out.push(f.rel.clone());
                }
            }
        }
    }
    out
}

/// จัดการ tool `research_subagent` — main มอบงานย่อยหนึ่งชิ้น
async fn delegate_tasks(
    agent: &Agent,
    args: &Value,
    opts: &RunOptions,
    emit: &EventSink,
    owner: &str,
) -> Result<String> {
    if !opts.delegate {
        return Err(AppError::msg(
            "delegation is off — ทำงานนี้เอง (เปิดสวิตช์ 'มอบงาน' ใน UI ถ้าต้องการแตกงาน)",
        ));
    }
    let root = opts
        .root
        .clone()
        .unwrap_or_else(|| agent.config.read().data_dir.clone());

    if !opts.budget.can_delegate() {
        return Err(AppError::msg("ใช้โทเคนถึง 80% แล้ว งดมอบงานใหม่ ให้ตรวจงานค้างด้วย task_verify"));
    }
    let mut job = task_manager::Job::reserve(opts, args)?;
    let lease = job.start(&root, owner, emit).await?;
    let task = &job.task;

    emit(AgentEvent::Log(delegate::log_delegated(
        &task.id,
        &task.scope,
        &task.accept,
    )));

    // ---- สั่ง sub-agent ----
    let child=crate::observe::token(&task.id)[..12].to_owned();
    let clock=std::time::Instant::now();
    let result=crate::observe::CHILD.scope(child.clone(),run_subagent(agent, task, opts, emit)).await;
    let stopped=opts.signal.load(Ordering::Relaxed)||opts.budget.stopped();
    if result.is_err()&&!stopped{crate::observe::error("subagent");}
    crate::observe::event("subagent",&child,if stopped{"stopped"}else if result.is_err(){"failed"}else{"completed"},clock.elapsed().as_millis() as u64,Value::Null);
    let (report, ckpts, written) = result
        .map_err(|e| AppError::msg(format!("task {} escalated: {e}; ตรวจไฟล์ก่อนแก้ต่อ", task.id)))?;
    if opts.signal.load(Ordering::Relaxed) || opts.budget.stopped() {
        return Err(AppError::msg(format!("task {} cancelled, escalated", task.id)));
    }
    task_manager::log(emit, &task.id, delegate::VerifyStatus::Verifying);

    // ---- ชั้นเครื่องตรวจก่อน (ไม่กินโทเคนของ main) ----
    let checks = task.machine_checks();
    let semantic = task.semantic_checks();
    let (passed, failed) = delegate::run_machine_check(&root, &checks);
    if !checks.is_empty(){crate::observe::event("verification",&child,if failed.is_empty(){"passed"}else{"failed"},0,json!({"source":"machine","passed":passed.len(),"failed":failed.len()}));}
    if !passed.is_empty() {
        emit(AgentEvent::Log(delegate::log_machine_pass(&task.id, &passed)));
    }
    if !failed.is_empty() {
        emit(AgentEvent::Log(delegate::log_machine_fail(&task.id, &failed)));
    }

    // ผ่านเต็มทุกเกณฑ์ (ไม่เหลือเกณฑ์ที่ต้องให้ main ตัดสิน) → ปิดงานอัตโนมัติ
    let status = if !report.starts_with("Stopped:") && !checks.is_empty() && failed.is_empty() && semantic.is_empty() {
        delegate::VerifyStatus::Passed
    } else {
        delegate::VerifyStatus::Verifying
    };

    let changes = changed_files(&agent.store, &ckpts);

    job.finish(lease, status, &report, ckpts, written);
    let task = &job.task;
    if status == delegate::VerifyStatus::Passed {
        task_manager::log(emit, &task.id, status);
    }

    // ---- รายงานกลับให้ main ----
    let notes = if report.starts_with("Stopped:") {
        "Worker stopped before completion. Inspect partial changes before accepting, retrying or escalating.".to_owned()
    } else if semantic.is_empty() {
        if status == delegate::VerifyStatus::Passed {
            "ผ่านเกณฑ์เครื่องครบ — ไม่ต้องตรวจซ้ำ".to_string()
        } else if checks.is_empty() {
            "ไม่มีเกณฑ์ที่ตรวจได้ด้วยเครื่อง — main ต้องตรวจเอง".to_string()
        } else {
            "เกณฑ์เครื่องไม่ผ่าน — main ต้องตรวจเองจาก diff".to_string()
        }
    } else if failed.is_empty() {
        format!(
            "ผ่านเกณฑ์เครื่องแล้ว แต่มีเกณฑ์ที่ต้องให้ main ตัดสิน: {}",
            semantic.join(" | ")
        )
    } else {
        format!(
            "เกณฑ์เครื่องไม่ผ่าน และมีเกณฑ์ที่ต้องให้ main ตัดสิน: {}",
            semantic.join(" | ")
        )
    };
    let mut out = delegate::build_report(
        &task.id,
        &exec::truncate(&report, 1200),
        &changes,
        &passed,
        &failed,
        &notes,
    );
    if status != delegate::VerifyStatus::Passed {
        out.push_str(&format!(
            "\nnext: ตรวจงาน {} ด้วย task_verify (pass | fail | escalate) พร้อมเหตุผลและหลักฐาน file:line",
            task.id
        ));
    }
    Ok(out)
}

/// จัดการ tool `task_verify` — main ปิดงานย่อยที่ตรวจแล้ว
/// รอบ #17: `fail` → ย้อนกลับไฟล์ที่งานนั้นแตะ (จาก checkpoint) ก่อนเปิดให้สั่งใหม่
fn task_verify(args: &Value, store: &Store, opts: &RunOptions, emit: &EventSink) -> String {
    let id = args
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let result = args
        .get("result")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let reason = args
        .get("reason")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let evidence: Vec<String> = args
        .get("evidence")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();

    if id.is_empty() {
        return "Error: task_verify ต้องมี id".to_string();
    }

    let mut list = opts.delegated.lock();
    let Some(d) = list.iter_mut().find(|d| d.id == id) else {
        return format!("Error: ไม่พบงานย่อย id={id}");
    };
    if d.rollback_blocked {
        return format!("Error: งาน {id} ย้อนกลับไม่ครบ → escalate ห้าม retry");
    }

    let escalating = matches!(result.as_str(), "escalate" | "escalated");
    if d.status != delegate::VerifyStatus::Verifying
        && !(d.status == delegate::VerifyStatus::Reverted && escalating)
    {
        return format!("Error: task {id} อยู่ในสถานะ {} ตรวจซ้ำไม่ได้", d.status.label());
    }

    let detail = if reason.is_empty() {
        String::new()
    } else {
        format!(" · {}", exec::truncate(&reason, 200))
    };
    let ev = if evidence.is_empty() {
        String::new()
    } else {
        format!(" · evidence: {}", evidence.join(", "))
    };

    let verdict=match result.as_str(){"pass"|"passed"|"ok"=>Some("passed"),"fail"|"failed"=>Some("failed"),"escalate"|"escalated"=>Some("escalated"),_=>None};
    if let Some(v)=verdict{crate::observe::event("verification",&crate::observe::token(&id)[..12],v,0,json!({"source":"main"}));}
    match result.as_str() {
        "pass" | "passed" | "ok" => {
            if evidence.is_empty() {
                return format!("Error: task {id} requires evidence such as file:line or check output");
            }
            let checks: Vec<_> = d.accept.iter().filter_map(|a| delegate::parse_accept(a)).collect();
            if !checks.is_empty() {
                let Some(root) = opts.root.as_deref() else {
                    return format!("Error: task {id} cannot verify files without a project root");
                };
                let (_, failures) = delegate::run_machine_check(root, &checks);
                if !failures.is_empty() {
                    return format!("Error: task {id} failed checks: {}. Use fail to roll back and retry, or escalate.", failures.join(", "));
                }
            }
            d.status = delegate::VerifyStatus::Passed;
            d.lease.take();
            task_manager::log(emit, &d.id, d.status);
            emit(AgentEvent::Log(format!(
                "✅ verify {} ผ่าน (main ตรวจเอง){detail}",
                d.id
            )));
            format!("ปิดงาน {} แล้ว (ผ่าน){detail}{ev}", d.id)
        }
        "fail" | "failed" => {
            // รอบ #17: ย้อนกลับไฟล์ที่งานนี้แตะ (ก่อนสั่งใหม่) → งานพังไม่ค้างในโปรเจกต์
            d.status = delegate::VerifyStatus::Reverting;
            task_manager::log(emit, &d.id, d.status);
            let rollback = d.written.verify(d.ckpt_ids.len())
                .and_then(|()| checkpoint::restore_many(store, &d.ckpt_ids));
            let reverted = match rollback {
                Ok(files) => files,
                Err(e) => {
                    d.status = delegate::VerifyStatus::Escalated;
                    d.rollback_blocked = true;
                    d.lease.take();
                    task_manager::log(emit, &d.id, d.status);
                    let note = format!(
                        "งาน {} ย้อนกลับไม่ครบ ({e}) → escalate: หยุด retry และตรวจไฟล์ก่อนแก้ต่อ",
                        d.id
                    );
                    emit(AgentEvent::Log(note.clone()));
                    return note;
                }
            };
            d.lease.take();
            if !reverted.is_empty() {
                if let Some(review) = &opts.review { review.lock().changed = true; }
            }
            d.status = delegate::VerifyStatus::Reverted;
            task_manager::log(emit, &d.id, d.status);
            d.ckpt_ids.clear();
            d.written = Default::default();
            d.checkpoint = None;
            let revert_note = if reverted.is_empty() {
                emit(AgentEvent::Log(format!(
                    "↩️ verify {} ไม่ผ่าน → ไม่มี checkpoint ให้ย้อนกลับ (ต้องแก้เอง){detail}",
                    d.id
                )));
                "ย้อนกลับไม่ได้ (ไม่มี checkpoint)".to_string()
            } else {
                emit(AgentEvent::Log(format!(
                    "↩️ verify {} ไม่ผ่าน → ย้อนกลับ {} ไฟล์: {}{detail}",
                    d.id,
                    reverted.len(),
                    reverted.join(", ")
                )));
                format!("ย้อนกลับแล้ว {} ไฟล์: {}", reverted.len(), reverted.join(", "))
            };
            if d.retries < delegate::MAX_RETRIES {
                emit(AgentEvent::Log(format!(
                    "⚠️ verify {} ไม่ผ่าน (main ตรวจเอง){detail} → สั่งใหม่ได้อีก {} ครั้ง",
                    d.id,
                    delegate::MAX_RETRIES - d.retries
                )));
                format!(
                    "งาน {} ไม่ผ่าน{detail}{ev} → {revert_note} · สั่งใหม่ได้อีก {} ครั้ง (ใส่เหตุผลใน brief)",
                    d.id,
                    delegate::MAX_RETRIES - d.retries
                )
            } else {
                d.status = delegate::VerifyStatus::Escalated;
                task_manager::log(emit, &d.id, d.status);
                emit(AgentEvent::Log(format!(
                    "🚨 verify {} ไม่ผ่านและหมดโควตา retry{detail} → escalate",
                    d.id
                )));
                format!(
                    "งาน {} ไม่ผ่านและหมดโควตา retry{detail}{ev} → {revert_note} · escalate: ปรับแผนหรือทำเอง",
                    d.id
                )
            }
        }
        "escalate" | "escalated" => {
            d.status = delegate::VerifyStatus::Escalated;
            d.lease.take();
            task_manager::log(emit, &d.id, d.status);
            emit(AgentEvent::Log(format!(
                "🚨 verify {} escalate{detail} → main ต้องปรับแผน",
                d.id
            )));
            format!(
                "งาน {} escalate{detail}{ev} → ปรับแผนหรือทำเอง (ไฟล์ที่งานนี้แตะยังอยู่ ไม่ได้ย้อนกลับ — ถ้าจะทำใหม่ให้แก้ทับ)",
                d.id
            )
        }
        _ => format!("Error: result ต้องเป็น pass | fail | escalate (ได้ '{result}')"),
    }
}

// ---------------------------------------------------------------------
// sub-agent (multi-agent) — ดู run_subagent ด้านบน
// ---------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn event_type_names_match_js() {
        let cases = [
            (AgentEvent::Log("x".into()), "log"),
            (AgentEvent::Answer("x".into()), "answer"),
            (AgentEvent::AnswerDelta("x".into()), "answer-delta"),
            (AgentEvent::AnswerReset, "answer-reset"),
            (AgentEvent::Error("x".into()), "error"),
            (AgentEvent::Queued, "queued"),
        ];
        for (ev, want) in cases {
            let v = serde_json::to_value(&ev).unwrap();
            assert_eq!(v.get("type").unwrap().as_str().unwrap(), want);
        }
    }

    #[test]
    fn trims_old_tool_results_only() {
        let mut msgs = vec![
            json!({"role":"tool","content":"x".repeat(500)}),
            json!({"role":"assistant","content":"tool batch"}),
            json!({"role":"tool","content":"y".repeat(500)}),
            json!({"role":"tool","content":"z".repeat(500)}),
            json!({"role":"user","content":"hello"}),
        ];
        trim_tool_results(&mut msgs, false, 300);
        // ผลก่อนหน้าตัดเพิ่มเมื่อใช้งบถึง 60% แต่ batch ล่าสุดยังครบ
        assert_eq!(msgs[0]["content"].as_str().unwrap().len(), 500);
        trim_tool_results(&mut msgs, true, 300);
        assert!(msgs[0]["content"].as_str().unwrap().contains("trimmed"));
        assert_eq!(msgs[3]["content"].as_str().unwrap().len(), 500);
        assert_eq!(msgs[2]["content"].as_str().unwrap().len(), 500);
        assert_eq!(msgs[4]["content"].as_str().unwrap(), "hello");
    }

    #[test]
    fn trim_keeps_whole_latest_batch_and_references_duplicates() {
        let long = "ก".repeat(900);
        let mut messages = vec![
            json!({"role":"tool", "content":long}),
            json!({"role":"tool", "content":"ก่อน".repeat(300)}),
            json!({"role":"tool", "content":format!("start{long}end")}),
            json!({"role":"assistant", "content":"batch"}),
            json!({"role":"tool", "content":long, "tool_call_id":"latest"}),
            json!({"role":"tool", "content":"b".repeat(900)}),
            json!({"role":"tool", "content":"c".repeat(900)}),
        ];
        let last = messages[4..].to_vec();
        trim_tool_results(&mut messages, false, 200);
        assert!(messages[0]["content"].as_str().unwrap().contains("latest"));
        assert_eq!(messages[1]["content"].as_str().unwrap().chars().count(), 200);
        let recent = messages[2]["content"].as_str().unwrap();
        assert_eq!(recent.chars().count(), 600);
        assert!(recent.starts_with("start") && recent.ends_with("end"));
        assert_eq!(messages[4..], last);
        trim_tool_results(&mut messages, true, 200);
        assert_eq!(messages[2]["content"].as_str().unwrap().chars().count(), 120);
        assert_eq!(messages[4..], last);
    }

    #[tokio::test]
    async fn repeated_read_dispatch_preserves_ids_and_recovers_after_error() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join("state"));
        let cfg = Config { base_url: "disabled".into(), data_dir: store.dir.clone(), ..Default::default() };
        let agent = Agent::new(Arc::new(RwLock::new(cfg.clone())), store);
        let opts=RunOptions {root:Some(dir.path().to_path_buf()),..Default::default()};
        let calls:Vec<_>=(0..50).map(|i|llm::ToolCall{id:i.to_string(),kind:"function".into(),
            function:llm::ToolCallFn{name:"file_read".into(),arguments:r#"{"path":"sample.txt"}"#.into()}}).collect();
        let mut cache=HashMap::new();
        for pass in 0..2 {
            if pass==1 {std::fs::write(dir.path().join("sample.txt"),"sample-ok").unwrap();}
            let mut counts=HashMap::new();
            let output=run_tool_calls(&agent,&cfg,&opts,&calls,&mut cache,&mut counts,&mut Vec::new(),&mut HashMap::new(),
                &Arc::new(parking_lot::Mutex::new(vec![])),&opts.emit,"batch").await;
            assert_eq!(counts.values().sum::<u32>(),1);
            assert_eq!(output.len(),50);
            for (i,r) in output.iter().enumerate(){
                assert_eq!(r.id,i.to_string());
                if pass==0 {assert!(r.result.starts_with("Error:"));} else {assert!(r.result.contains("sample-ok"));}
            }
            assert_eq!(cache.len(),pass);
        }
    }

    #[tokio::test]
    async fn insufficient_budget_stops_before_first_call_and_reports_pending_tasks() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join("state"));
        let cfg = Config { base_url: "disabled".into(), data_dir: store.dir.clone(), ..Default::default() };
        let agent = Agent::new(Arc::new(RwLock::new(cfg)), store);
        let logs = Arc::new(parking_lot::Mutex::new(Vec::new()));
        let sink = logs.clone();
        let opts = RunOptions {
            budget: Arc::new(budget::TokenBudget::new(1)),
            emit: Arc::new(move |event| {
                if let AgentEvent::Log(line) = event { sink.lock().push(line); }
            }),
            ..Default::default()
        };
        opts.delegated.lock().push(delegate::Delegated::new("unfinished", vec![], vec![]));
        let answer = agent_loop(&agent, "check", opts).await.unwrap();
        assert!(answer.starts_with("Stopped: token budget") && answer.contains("unfinished"));
        assert!(logs.lock().iter().any(|s| s == "⛁ usage main=0 sub=0 total=0 budget=1"));
        let events = agent.store.load_events();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].outcome, "budget");
        assert_eq!(events[0].steps, 0);
        let event = json!(events[0]);
        assert_eq!(event["tokenBudget"], 1);
        assert_eq!(event["inputTok"], 0);
        assert_eq!(event["outputTok"], 0);
    }

    // ---- รอบ #15: delegation lifecycle ----

    #[test]
    fn delegated_task_lifecycle() {
        let mut d =
            delegate::Delegated::new("t1", vec!["file:a.rs exists".into()], vec!["a.rs".into()]);
        assert_eq!(d.status, delegate::VerifyStatus::Verifying);
        assert!(d.is_open());
        d.status = delegate::VerifyStatus::Passed;
        assert_eq!(d.status, delegate::VerifyStatus::Passed);
        assert!(!d.is_open());
    }

    /// task_verify: pass → ปิดงาน · fail → ยัง retry ได้ 1 ครั้ง · escalate → ปิดแบบ escalate
    #[test]
    fn manual_approval_requires_evidence_and_current_files() {
        let dir = tempfile::tempdir().unwrap();
        let opts = RunOptions { root: Some(dir.path().to_owned()), ..Default::default() };
        let store = Store::new(dir.path().to_owned());
        opts.delegated.lock().push(delegate::Delegated::new("x", vec!["file:a.txt contains:ready".into()], vec![]));
        let approve = |proof: Value| task_verify(&json!({"id":"x","result":"pass","evidence":proof}), &store, &opts, &opts.emit);
        assert!(approve(json!(["a.txt:1"])).contains("failed checks"));
        std::fs::write(dir.path().join("a.txt"), "ready").unwrap();
        assert!(approve(json!([" "])).contains("requires evidence"));
        assert!(!approve(json!(["a.txt:1"])).starts_with("Error"));
        assert_eq!(opts.delegated.lock()[0].status, delegate::VerifyStatus::Passed);
    }

    #[test]
    fn task_verify_updates_status() {
        let opts = RunOptions::default();
        opts.delegated.lock().push(delegate::Delegated::new("t1", vec![], vec![]));

        let emit: EventSink = Arc::new(|_| {});
        let store = Store::new(
            std::env::temp_dir().join(format!("ta-r17-verify-{}", std::process::id())),
        );

        // pass
        let r = task_verify(
            &json!({"id":"t1","result":"pass","reason":"ดีแล้ว","evidence":["a.rs:1"]}),
            &store,
            &opts,
            &emit,
        );
        assert!(r.contains("ปิดงาน"), "{r}");
        assert_eq!(
            opts.delegated.lock()[0].status,
            delegate::VerifyStatus::Passed
        );

        // fail (ยัง retry ได้)
        opts.delegated.lock()[0].status = delegate::VerifyStatus::Verifying;
        let r = task_verify(&json!({"id":"t1","result":"fail"}), &store, &opts, &emit);
        assert!(r.contains("สั่งใหม่ได้อีก"), "{r}");
        assert_eq!(
            opts.delegated.lock()[0].status,
            delegate::VerifyStatus::Reverted
        );

        // escalate
        let r = task_verify(&json!({"id":"t1","result":"escalate"}), &store, &opts, &emit);
        assert!(r.contains("escalate"), "{r}");
        assert_eq!(
            opts.delegated.lock()[0].status,
            delegate::VerifyStatus::Escalated
        );

        // id ไม่มีจริง → error
        let r = task_verify(&json!({"id":"zz","result":"pass"}), &store, &opts, &emit);
        assert!(r.starts_with("Error:"), "{r}");

        // result ผิดรูป → error
        let r = task_verify(&json!({"id":"t1","result":"maybe"}), &store, &opts, &emit);
        assert!(r.starts_with("Error:"), "{r}");
    }

    /// รอบ #17: verify ไม่ผ่าน → ย้อนกลับไฟล์ที่งานย่อยแตะ (ไฟล์ที่ถูกสร้างใหม่ถูกลบทิ้ง)
    #[test]
    fn task_verify_fail_reverts_task_files() {
        let dir = std::env::temp_dir().join(format!("ta-r17-revert-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("proj")).unwrap();
        let store = Store::new(dir.join("state"));
        let root = dir.join("proj");

        // ไฟล์เดิม (checkpoint ถูกสร้างก่อนแก้) + ไฟล์ใหม่ (ยังไม่มีตอนถ่าย snapshot)
        let file = root.join("a.txt");
        std::fs::write(&file, "เดิม").unwrap();
        let rec = checkpoint::checkpoint_before(
            &store,
            "file_edit",
            &json!({"path": "a.txt"}),
            &root,
            "run-1",
        )
        .expect("checkpoint เดิม");
        std::fs::write(&file, "แก้แล้ว").unwrap();
        let new_file = root.join("new.txt");
        let rec2 = checkpoint::checkpoint_before(
            &store,
            "file_write",
            &json!({"path": "new.txt"}),
            &root,
            "run-1",
        )
        .expect("checkpoint ไฟล์ใหม่");
        std::fs::write(&new_file, "ใหม่").unwrap();

        let opts = RunOptions::default();
        let mut d = delegate::Delegated::new("t1", vec![], vec!["a.txt".into()]);
        d.ckpt_ids = vec![rec.id.clone(), rec2.id.clone()];
        opts.delegated.lock().push(d);

        let emit: EventSink = Arc::new(|_| {});
        let r = task_verify(&json!({"id":"t1","result":"fail"}), &store, &opts, &emit);
        assert!(r.contains("ย้อนกลับแล้ว"), "{r}");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "เดิม");
        assert!(!new_file.exists(), "ไฟล์ที่ถูกสร้างใหม่ต้องถูกลบทิ้ง");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn rollback_of_one_task_restores_repeated_edits_at_history_cap() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join("state"));
        let root = dir.path().join("proj");
        std::fs::create_dir_all(&root).unwrap();
        let snapshot = |run: &str, file: &str, tool: &str| {
            checkpoint::checkpoint_before(&store, tool, &json!({"path": file}), &root, run)
                .expect("snapshot").id
        };
        let a = root.join("a.txt");
        let b = root.join("b.txt");
        let c = root.join("c.txt");
        std::fs::write(&a, "v0").unwrap();
        std::fs::write(&b, "b0").unwrap();
        for _ in 0..checkpoint::CKPT_CAP {
            snapshot("history", "b.txt", "file_edit");
        }
        let records = checkpoint::load_ckpts(&store);
        let ids: std::collections::HashSet<_> = records.iter().map(|r| &r.id).collect();
        assert_eq!(ids.len(), checkpoint::CKPT_CAP);
        let mut first = delegate::Delegated::new("t1", vec![], vec![]);
        let mut second = delegate::Delegated::new("t2", vec![], vec![]);
        first.ckpt_ids.push(snapshot("run-a", "a.txt", "file_edit"));
        std::fs::write(&a, "v1").unwrap();
        second.ckpt_ids.push(snapshot("run-b", "b.txt", "file_edit"));
        std::fs::write(&b, "b1").unwrap();
        first.ckpt_ids.push(snapshot("run-a", "a.txt", "file_edit"));
        std::fs::write(&a, "v2").unwrap();
        first.ckpt_ids.push(snapshot("run-a", "c.txt", "file_write"));
        std::fs::write(&c, "created").unwrap();
        first.ckpt_ids.push(snapshot("run-a", "c.txt", "file_edit"));
        std::fs::write(&c, "edited").unwrap();
        let opts = RunOptions::default();
        opts.delegated.lock().extend([first, second]);
        let fail = |id: &str| {
            task_verify(&json!({"id":id,"result":"fail"}), &store, &opts, &opts.emit)
        };
        assert!(fail("t1").contains("ย้อนกลับแล้ว"));
        assert_eq!(std::fs::read_to_string(&a).unwrap(), "v0");
        assert!(!c.exists());
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "b1");
        assert!(fail("t2").contains("ย้อนกลับแล้ว"));
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "b0");
    }

    #[test]
    fn rollback_survives_other_chats_filling_history_before_verify() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join("state"));
        let file = dir.path().join("a.txt");
        std::fs::write(&file, "v0").unwrap();
        let pin = checkpoint::RunPin::new(&store, "pinned");
        let record = checkpoint::checkpoint_before(
            &store, "file_edit", &json!({"path":"a.txt"}), dir.path(), "pinned",
        ).unwrap();
        std::fs::write(&file, "v1").unwrap();
        for _ in 0..checkpoint::CKPT_CAP {
            checkpoint::checkpoint_before(
                &store, "file_write", &json!({"path":"b.txt"}), dir.path(), "other",
            ).unwrap();
        }
        checkpoint::restore_many(&store, &[record.id]).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "v0");
        drop(pin);
        assert_eq!(checkpoint::load_ckpts(&store).len(), checkpoint::CKPT_CAP);
    }

    #[tokio::test]
    async fn child_tokens_are_scoped_to_parent_and_counted_once() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join("state"));
        let cfg = Config { data_dir: store.dir.clone(), ..Default::default() };
        let agent = Agent::new(Arc::new(RwLock::new(cfg.clone())), store);
        let parent = RunOptions::default();
        let other = RunOptions::default();
        for (count, child) in [(42, true), (7, true), (12, false)] {
            let ticket = parent.budget.reserve(count, child, &parent.signal).await.unwrap();
            ticket.settle(&LlmMessage::default());
        }
        finalize(&agent, &parent, "job", "run", &cfg, 1, &HashMap::new(), &[], "ok", &parent.emit).await;
        let events = agent.store.load_events();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].tok, 61);
        assert_eq!(events[0].own_tok, 12);
        assert_eq!(events[0].child_tok, 49);
        assert!(events[0].estimated);
        assert_eq!(other.budget.used().total(), 0);
    }

    #[test]
    fn incomplete_rollback_escalates_without_retry() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join("state"));
        let file = dir.path().join("a.txt");
        std::fs::write(&file, "v0").unwrap();
        let rec = checkpoint::checkpoint_before(
            &store, "file_edit", &json!({"path":"a.txt"}), dir.path(), "run-a",
        ).unwrap();
        std::fs::write(&file, "v1").unwrap();
        let mut task = delegate::Delegated::new("t1", vec![], vec![]);
        task.ckpt_ids = vec![rec.id, "missing".into()];
        let opts = RunOptions::default();
        opts.delegated.lock().push(task);
        let result = task_verify(
            &json!({"id":"t1","result":"fail"}), &store, &opts, &opts.emit,
        );
        assert!(result.contains("escalate"), "{result}");
        assert!(!result.contains("สั่งใหม่ได้อีก"));
        assert_eq!(opts.delegated.lock()[0].status, delegate::VerifyStatus::Escalated);
    }

    #[tokio::test]
    async fn rollback_never_overwrites_later_edits_or_owns_rejected_writes() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join("state"));
        let cfg = Config { data_dir: store.dir.clone(), ..Default::default() };
        let agent = Agent::new(Arc::new(RwLock::new(cfg.clone())), store);
        let sub = RunOptions {
            depth: 1,
            root: Some(dir.path().to_owned()),
            scope: Some(vec!["a.txt".into()]),
            ..Default::default()
        };
        let call = |id: &str, name: &str, args: Value| llm::ToolCall {
            id: id.into(),
            kind: "function".into(),
            function: llm::ToolCallFn { name: name.into(), arguments: args.to_string() },
        };
        let calls = [
            call("1", "file_write", json!({"path":"a.txt","content":"v1"})),
            call("2", "file_edit", json!({"path":"a.txt","oldString":"v1","newString":"v2"})),
            call("3", "file_write", json!({"path":"other.txt","content":"outside"})),
            call("4", "file_edit", json!({"path":"a.txt","oldString":"absent","newString":"v3"})),
        ];
        let results = run_tool_calls(
            &agent, &cfg, &sub, &calls, &mut HashMap::new(), &mut HashMap::new(),
            &mut Vec::new(), &mut HashMap::new(), &Default::default(), &sub.emit, "sub",
        ).await;
        let file = dir.path().join("a.txt");
        assert!(results[2].result.contains("scope violation"));
        let readonly = RunOptions {
            depth: 1, worker_system: true, scope: Some(vec![]), root: sub.root.clone(),
            ..Default::default()
        };
        let (prompt, _) = build_system(&agent, "task", &readonly, dir.path(), None, None, None, None);
        assert!(prompt.ends_with("\nWRITE_SCOPE: []"));
        let denied = run_tool_calls(
            &agent, &cfg, &readonly, &[
                call("5", "file_edit", json!({"path":"a.txt","oldString":"v2","newString":"denied"})),
                call("6", "run_command", json!({})),
            ], &mut HashMap::new(), &mut HashMap::new(), &mut Vec::new(),
            &mut HashMap::new(), &Default::default(), &readonly.emit, "read",
        ).await;
        assert!(denied[0].result.contains("scope violation"));
        assert!(denied[1].result.contains("not available to sub-agents"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "v2");
        assert!(!dir.path().join("other.txt").exists());
        let mut task = delegate::Delegated::new("t1", vec![], vec![]);
        task.ckpt_ids = sub.checkpoints.lock().clone();
        task.written = sub.written.lock().clone();
        assert_eq!(task.ckpt_ids.len(), 2);
        task.written.verify(2).unwrap();
        let parent = RunOptions { delegate: true, ..Default::default() };
        parent.delegated.lock().push(task);
        std::fs::write(&file, "user edit").unwrap();
        let result = task_verify(
            &json!({"id":"t1","result":"fail"}), &agent.store, &parent, &parent.emit,
        );
        assert!(result.contains("escalate"), "{result}");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "user edit");
        let retry = delegate_tasks(
            &agent, &json!({"id":"t1","brief":"retry"}), &parent, &parent.emit, "run",
        ).await;
        assert!(retry.unwrap_err().to_string().contains("ห้าม retry"));
    }
}
