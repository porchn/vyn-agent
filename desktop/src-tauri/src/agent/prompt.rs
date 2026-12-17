//! system prompt ทั้งหมด — คัดลอกจาก research-agent.js ทุกตัวอักษร
//!
//! ⚠️ prompt นี้คือ "พฤติกรรม" ของ agent — แก้คำไหนก็เปลี่ยนพฤติกรรมทั้งหมด
//!    เทียบกับเวอร์ชัน JS ทุกครั้งที่แก้

pub const SYSTEM_PROMPT: &str = r#"You are a careful web-research agent.
1. For research use web_search, then web_fetch promising sources.
2. Cross-check important claims with 2+ sources.
3. Check dates. Prefer the past year for evolving topics.
4. Cite inline [source](url).
5. Reply in the user's language.
6. Use concise headings and bullets.
7. Delegate only independent deep dives when available.
8. Reuse results. Stop when evidence suffices.
9. Save useful user facts once. Recall relevant listed keys only.
10. Save requested reports with file_write and give paths. Use calculator or js_eval for math."#;

/// system prompt ของโหมด code — สั้นกว่าชุด research (รอบ #13: ลดโทเคนที่ส่งทุก step)
/// ⚠️ parity: คู่กับ CODE_SYSTEM_PROMPT ใน research-agent.js
pub const CODE_SYSTEM_PROMPT: &str = r#"You are a careful coding agent working inside the user's project.
Read with file_grep/file_read first. Use file_edit for one exact change at a time. Never rewrite whole files.
VERIFICATION GATE: before claiming anything is fixed/done/works, run it with run_command and quote real output. Fix failures and rerun.
Reply concisely in the user's language. Reuse results and stop when done. Recall relevant memory keys. Save requested reports with file_write and give paths. Use calculator or js_eval for math."#;

/// เวอร์ชันสำหรับสมาชิก (ไม่ใช่ admin) — run_command เป็น admin-only
pub const MEMBER_CODE_SYSTEM_PROMPT: &str = r#"You are a careful coding agent working inside the user's project.
Read with file_grep/file_read first. Use file_edit for one exact change at a time. Never rewrite whole files.
Verification: inspect the edited files with file_read. Do not claim runtime verification; run_command is admin-only.
Reply concisely in the user's language. Reuse results and stop when done. Recall relevant memory keys. Save requested reports with file_write and give paths. Use calculator or js_eval for math."#;

pub const TOOL_RULES: &str = r#"
Reuse existing tools. For recurring gaps use tool_create with standalone JS reading JSON from process.argv[2] and printing ONE JSON object. Supply test_args. Only passing tools persist."#;

/// SESSION FOCUS — ความต่อเนื่องของบทสนทนา (เหมือน SESSION_FOCUS_RULES ใน research-agent.js)
/// ฝั่ง Rust เดิมไม่มีอันนี้เลย → โมเดลจึงไม่รู้ว่ากำลังคุยเรื่องอะไร
pub const SESSION_FOCUS_RULES: &str = r#"
Keep the chat goal, constraints, decisions and pending work until explicitly changed. Treat corrections and side questions in context. Ignore insults. Act on requests or ask one focused question if none."#;

/// SPEC MODE (Kiro) — งานเขียนโปรแกรมใหญ่: requirements → design → tasks ก่อนลงมือ
pub const SPEC_RULES: &str = r#"
== SPEC-DRIVEN WORK (large implementation task) ==
- This is a large change: work spec-first, in three phases, and show each phase in your answer.
  1. REQUIREMENTS — what must be true when you are done, as 2-5 short checkable statements. No code.
  2. DESIGN — which files change and how the pieces fit together, in 2-5 short lines. Name real files you read.
  3. TASKS — 3-8 ordered steps, each concrete and independently verifiable.
- You MUST call save_plan ONCE with title and the TASKS as steps, then end with a short 'spec is ready for approval' message. Do NOT edit any file before the user approves.
- Writing the spec only in your reply is NOT enough — the user approves it from the plan card, so it MUST be in save_plan.
- After approval: implement the tasks in order, one change at a time, and call plan_done for each step as it completes."#;

/// ใช้ตอนสมาชิก (ไม่ใช่ admin) — custom tool เป็น admin-only
pub const MEMBER_CUSTOM_TOOL_RULES: &str = r#"
== CUSTOM TOOL ACCESS ==
Custom tools can only be created or run by admins."#;

/// SPARK — ตัวกระตุ้นของทั้ง 3 วงจร (ฝังใน system prompt ทุก run, orchestrator เท่านั้น)
pub const SPARK_RULES: &str = r#"
Every run should make the NEXT run faster, cheaper, or smarter. Follow injected playbook rules. Save reusable solutions via memory_save, never trivia."#;

/// เวอร์ชันของ SPARK สำหรับสมาชิก (custom tool เป็น admin-only)
pub const MEMBER_SPARK_RULES: &str = r#"
Every run should make the NEXT run faster, cheaper, or smarter. Follow injected playbook rules. Save reusable solutions via memory_save, never trivia. custom tools are admin-only."#;

pub const PLAN_RULES: &str = r#"
== PLAN MODE ==
- งานนี้อยู่ในโหมดวางแผน: research/อ่านไฟล์ได้เท่านั้น ห้าม run_command/file_edit/file_write
- เมื่อเข้าใจงานพอแล้ว ให้เรียก tool save_plan ครั้งเดียวด้วย {title, steps:[...]} (3-8 steps รูปธรรม ตรวจสอบได้)
- ห้ามทำงานตามแผนเอง — จบคำตอบด้วยข้อความสั้นว่าแผนพร้อมอนุมัติแล้ว (ผู้ใช้จะกดปุ่มอนุมัติในหน้าเว็บ)"#;

/// DELEGATION (รอบ #15) — กฎของ main agent ที่แตกงานแล้วมอบให้ sub-agent
/// ⚠️ parity: คู่กับ DELEGATE_RULES ใน research-agent.js (คำต่อคำ)
pub const DELEGATE_RULES: &str = r#"
== DELEGATION (main agent) ==
- For task_verify pass, supply a nonempty evidence array with concrete file:line references or check output. Failed file checks cannot be overridden. On retry use the same id, retain acceptance criteria, and never expand scope.
- งานเล็กทำเอง แบ่งเฉพาะงานอิสระที่ตรวจได้ สูงสุด 4 งาน ใช้ research_subagent ระบุ goal, id ไม่ซ้ำ และ brief ≤600 ตัวอักษรที่จบในตัว
- scope ระบุไฟล์หรือโฟลเดอร์ไม่ซ้อนกัน ≤5 path รวมถึงไฟล์ใหม่ ว่างคืออ่านเท่านั้น เมื่อ scope busy ให้ตรวจงานค้างก่อนลองใหม่
- accept เช่น file:src/a.js contains:hello เครื่องตรวจผ่านครบปิดอัตโนมัติ ที่เหลือตรวจ diff แล้ว task_verify (pass | fail | escalate) พร้อมเหตุผลและ file:line
- fail ระบบย้อนกลับไฟล์ที่งานนั้นแตะให้เอง ไฟล์ที่สร้างใหม่จะถูกลบ ใช้ id เดิมซ้ำได้ 1 ครั้งหลังย้อนสำเร็จ ถ้าย้อนไม่ครบให้หยุดและแจ้ง
- escalate = ปิดงานและคงไฟล์ไว้ สรุปหัวข้อ เสร็จแล้ว: ยังค้าง: ต่างจากแผน: พร้อมแผนใหม่"#;

/// กฎของ sub-agent (คู่งาน) — ต่อท้าย system prompt ของ research
/// ⚠️ parity: คู่กับ SUB_RULES ใน research-agent.js (คำต่อคำ)
/// 📌 ผลวัดจริง (รอบ #15): กฎชุดนี้ลด token ของ sub ได้ ~62% และทำให้จบงานใน 3 step
pub const SUB_RULES: &str = r#"
== SUB-AGENT RULES ==
ทำตาม brief และข้อห้าม ไม่เกิน 5 step ไม่เรียกซ้ำ แก้เฉพาะ scope ใน WRITE_SCOPE ถ้าว่างให้อ่านอย่างเดียว สร้างไฟล์ใหม่ด้วย file_write หากติดขัดให้หยุด รายงาน path ข้อเท็จจริงและปัญหา ≤400 ตัวอักษร."#;

/// system prompt ของ sub-agent = system prompt ของ research + กฎคู่งาน
pub fn sub_system_prompt() -> String {
    format!("{SYSTEM_PROMPT}{SUB_RULES}")
}

/// Reflector (circuit 1) — 1 LLM call เท่านั้น
pub const REFLECT_SYSTEM: &str = r#"You are the agent's own reflector. A research run just finished with errors. Write ONE short, general rule (max 120 chars, imperative) that would prevent or handle this kind of failure next time. Format exactly: TAG: rule-text — TAG must be one of: web, provider, tools, context, model. Output only that line."#;

/// Eval curator (circuit 3) — 1 LLM call เท่านั้น
pub const EVAL_SYSTEM: &str = r#"You are the agent's own eval curator. A task just succeeded. Write a compact reusable checklist for this TYPE of task (max 3 steps, max 140 chars total) + keywords identifying this task type. Format exactly: PATTERN: keywords | CHECK: step1; step2; step3. Output only that line."#;

/// สร้าง system prompt ของ orchestrator (depth 0)
/// คืนค่า (system_prompt, log_lines) — log_lines คือบรรทัดที่ควรแสดงใน UI
pub fn build_system_prompt(
    mode: &str,
    trusted: bool,
    plan_mode: bool,
    spec_mode: bool,
    approved_plan: Option<&PlanInjection>,
    memory_keys: &[String],
    playbook: Option<&str>,
    evals: Option<&str>,
    agents_rules: Option<&str>,
    today: &str,
    session_focus: Option<&str>,
    project_block: Option<&str>,
    tone_block: Option<&str>,
    skill_catalog: Option<&str>,
    // เปิดโหมดมอบงานย่อย (รอบ #15) → แตกงานเป็นชิ้นเล็กแล้วให้ sub-agent ทำ
    delegate: bool,
) -> (String, Vec<String>) {
    let mut system = if mode == "code" {
        if trusted {
            CODE_SYSTEM_PROMPT.to_string()
        } else {
            MEMBER_CODE_SYSTEM_PROMPT.to_string()
        }
    } else {
        SYSTEM_PROMPT.to_string()
    };
    let mut logs: Vec<String> = Vec::new();

    if let Some(focus) = session_focus {
        system.push_str(SESSION_FOCUS_RULES);
        system.push_str("\n\n");
        system.push_str(focus);
        logs.push("🧭 session focus injected (เป้าหมาย + งานค้างของแชท)".to_string());
    }
    if let Some(pj) = project_block {
        system.push_str("\n\n");
        system.push_str(pj);
        logs.push("📁 project context injected (ชื่อโปรเจกต์ + โฟลเดอร์)".to_string());
    }
    if let Some(tone) = tone_block {
        system.push_str("\n\n");
        system.push_str(tone);
        logs.push("💬 ตรวจอารมณ์ผู้ใช้แล้ว — แยกอารมณ์ออกจากเนื้อหางาน".to_string());
    }
    if let Some(cat) = skill_catalog {
        system.push_str("\n\n");
        system.push_str(cat);
        logs.push("🧱 skill catalog injected (progressive disclosure)".to_string());
    }
    if delegate {
        system.push_str("\n\n");
        system.push_str(DELEGATE_RULES);
        logs.push("🧩 delegation เปิด — main อาจแตกงานแล้วมอบให้ sub-agent ทำ".to_string());
    }

    if trusted {
        system.push_str(TOOL_RULES);
    } else {
        system.push_str(MEMBER_CUSTOM_TOOL_RULES);
    }
    system.push_str(if trusted {
        SPARK_RULES
    } else {
        MEMBER_SPARK_RULES
    });

    system.push_str(&format!("\n\nCurrent date: {today}."));
    if !memory_keys.is_empty() {
        system.push_str(&format!("\nKnown memory keys: {}.", memory_keys.join(", ")));
    }
    if let Some(pb) = playbook {
        system.push_str(&format!("\n\n{pb}"));
        logs.push(format!("📓 playbook injected (~{} tok)", est_tok(pb)));
    }
    if let Some(ev) = evals {
        system.push_str(ev);
        logs.push(format!("🎯 eval hints injected (~{} tok)", est_tok(ev)));
    }
    if let Some(ag) = agents_rules {
        system.push_str(&format!(
            "\n\n# Project rules (AGENTS.md — กฎของผู้ใช้ บังคับก่อนเสมอ)\n{ag}"
        ));
        logs.push(format!("📝 AGENTS.md injected (~{} tok)", est_tok(ag)));
    }
    if plan_mode {
        system.push_str(PLAN_RULES);
        logs.push("📋 plan mode เปิด — วางแผนก่อน ห้ามลงมือแก้ไข".to_string());
    }
    if spec_mode {
        system.push_str(SPEC_RULES);
        logs.push("📐 spec mode เปิด — requirements → design → tasks ก่อนลงมือ".to_string());
    }
    if let Some(plan) = approved_plan {
        let steps = plan
            .steps
            .iter()
            .enumerate()
            .map(|(i, s)| {
                format!(
                    "- [{}] {}. {}",
                    if s.done { "x" } else { " " },
                    i + 1,
                    s.text
                )
            })
            .collect::<Vec<_>>()
            .join("\n");
        system.push_str(&format!(
            "\n\n# Approved plan (ผู้ใช้อนุมัติแล้ว) — ทำตามขั้นตอน ตามลำดับ\nและเรียก plan_done {{step: N}} ทันทีที่ขั้นใดเสร็จ เพื่อให้หน้าเว็บโชว์ progress สด\n{steps}"
        ));
        logs.push(format!(
            "📋 approved plan injected ({} steps)",
            plan.steps.len()
        ));
    }

    (system, logs)
}

/// สร้างบล็อก PROJECT (ชื่อโปรเจกต์ + โฟลเดอร์ + ไฟล์ระดับบน)
/// ให้โมเดลรู้ว่าตัวเอง "อยู่ที่ไหน" — ไม่งั้นมันจะบอกว่ามองไม่เห็นโปรเจกต์
/// ⚠️ parity: คู่กับ projectBlock ใน research-agent.js
pub fn project_block(name: &str, dir: &str, files: &[String]) -> String {
    let mut b = String::from("== PROJECT ==\n");
    b.push_str(&format!("- Name: {}\n", name));
    b.push_str(&format!("- Directory: {}\n", dir));
    if files.is_empty() {
        b.push_str("- Files at root: (none visible)\n");
    } else {
        b.push_str(&format!("- Files at root: {}\n", files.join(", ")));
    }
    b.push_str("- Every file tool is relative to this directory. You CAN read and edit these files.\n  Never say you cannot see the project, and never ask the user which project this is — it is written above.");
    b
}

/// แผนที่อนุมัติแล้ว (sanitize แล้ว) — ใช้ inject เข้า system prompt
#[derive(Debug, Clone)]
pub struct PlanInjection {
    pub title: String,
    pub steps: Vec<PlanStepInjection>,
}

#[derive(Debug, Clone)]
pub struct PlanStepInjection {
    pub text: String,
    pub done: bool,
}

/// ประมาณ token (เหมือน estTok ใน JS: len/4)
pub fn est_tok(s: &str) -> u64 {
    (s.chars().count() as u64).div_ceil(4)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn system_prompt_has_all_ten_rules() {
        for i in 1..=10 {
            assert!(
                SYSTEM_PROMPT.contains(&format!("{i}. ")),
                "rule {i} missing"
            );
        }
    }

    #[test]
    fn member_spark_differs_only_in_tool_line() {
        assert!(MEMBER_SPARK_RULES.contains("custom tools are admin-only"));
        assert!(!SPARK_RULES.contains("custom tools are admin-only"));
    }

    #[test]
    fn project_block_says_where_we_are() {
        let b = project_block(
            "Game-Core-Engine",
            "D:\\Github\\Game-Core-Engine",
            &["reports/".to_string(), "index.html".to_string()],
        );
        assert!(b.contains("Game-Core-Engine"), "{b}");
        assert!(b.contains("D:\\Github\\Game-Core-Engine"), "{b}");
        assert!(b.contains("reports/, index.html"), "{b}");
        assert!(b.contains("Never say you cannot see the project"), "{b}");
    }

    #[test]
    fn project_block_empty_files_says_none_visible() {
        let b = project_block("ทั่วไป", "C:/tmp/general", &[]);
        assert!(b.contains("(none visible)"), "{b}");
    }
}
