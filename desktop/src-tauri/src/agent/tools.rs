//! เครื่องมือ (tools) — เป็นสเปก OpenAI function calling
//!
//! ⚠️ description คือสิ่งที่ทำให้โมเดล "เลือกถูก" — ต้องตรงกับ JS เดิมทุกตัวอักษร

use crate::state::SkillEntry;
use serde_json::{json, Value};

/// สร้าง tool spec รูปแบบ OpenAI
fn spec(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    let mut params = json!({ "type": "object", "properties": properties });
    if !required.is_empty() {
        params
            .as_object_mut()
            .unwrap()
            .insert("required".to_string(), json!(required));
    }
    json!({
        "type": "function",
        "function": { "name": name, "description": description, "parameters": params }
    })
}

/// tool ของโหมด research (ใช้ได้ทุกโหมด)
pub fn base_specs() -> Vec<Value> {
    vec![
        spec(
            "web_search",
            "Search the web. Use this FIRST before fetching. Returns titles, URLs and short summaries of top results. For finding sources on a topic.",
            json!({ "query": { "type": "string", "description": "Search query, English works best" } }),
            &["query"],
        ),
        spec(
            "web_fetch",
            "Fetch a webpage by URL and return its text content (truncated). Use after web_search to read a promising source in detail. Only http/https URLs.",
            json!({ "url": { "type": "string", "description": "Full URL starting with http:// or https://" } }),
            &["url"],
        ),
        spec(
            "get_datetime",
            "Get the current date/time and timezone. Cheap and instant — use it to judge how recent a source is before trusting it.",
            json!({}),
            &[],
        ),
        spec(
            "calculator",
            "Evaluate ONE math expression exactly (floating point). Supports + - * / % and ** (power), parentheses. ALWAYS use this for any arithmetic; never compute in your head.",
            json!({ "expression": { "type": "string", "description": "e.g. \"(1200 * 1.07) / 3\"" } }),
            &["expression"],
        ),
        spec(
            "js_eval",
            "Run short JavaScript offline in a hardened sandbox (hard limit 5s) and receive its console output. The sandbox has NO filesystem, NO network, NO require/process — only plain JS builtins (Math, JSON, Date, Array, Object, Map, Set, ...). Use for text processing, date math, unit conversion, JSON manipulation, quick simulations — anything beyond one-line arithmetic. Your code MUST console.log() the results.",
            json!({ "code": { "type": "string", "description": "JavaScript source. Only plain JS builtins — require/process/fs/network are NOT available. End with console.log(...)" } }),
            &["code"],
        ),
        spec(
            "file_write",
            "Save a text file (markdown/txt/json/csv) into the \"reports/\" folder of the project. Paths outside reports/ are rejected. Use it when the user asks to keep the full report or the note is too long for chat.",
            json!({
                "path": { "type": "string", "description": "relative path inside reports/, e.g. \"webgpu-2026.md\"" },
                "content": { "type": "string", "description": "Full file content" }
            }),
            &["path", "content"],
        ),
        spec(
            "file_read",
            "Read a text file from the project directory. Large files come back page by page: pass \"offset\" (a character position) to continue where the previous read stopped, and use the \"next offset\" hint at the end of the result. Use file_grep to find a line number, then file_read with offset to reach that part of a big file.",
            json!({
                "path": { "type": "string", "description": "Relative path, e.g. reports/webgpu-2026.md" },
                "offset": { "type": "integer", "description": "Character offset to start from (default 0). Use the 'next offset' hint from a previous read." },
                "limit": { "type": "integer", "description": "How many characters to read (default 20000, max 40000)" }
            }),
            &["path"],
        ),
        spec(
            "memory_save",
            "Persist ONE important fact to long-term memory (survives across sessions). key = short unique label (e.g. 'user-birthday'), note = the fact itself. Replaces a note with the same key. Use sparingly — only genuinely useful facts the user gives you, never trivia.",
            json!({
                "key": { "type": "string", "description": "short unique label, e.g. 'user-name'" },
                "note": { "type": "string", "description": "the fact to remember" }
            }),
            &["key", "note"],
        ),
        spec(
            "memory_recall",
            "Search long-term memory by keywords (matches keys and contents). Check 'Known memory keys' in your instructions first — only call this when a key looks relevant to the current task.",
            json!({ "query": { "type": "string", "description": "keywords, e.g. 'user name'" } }),
            &["query"],
        ),
        spec(
            "research_subagent",
            "Delegate ONE focused research sub-topic to a fresh sub-agent that has its own clean context. Use SPARINGLY — only when the task clearly needs it: the question splits into 2+ truly independent subtopics (e.g. compare different platforms), or a source needs deep investigation that would flood the main context. For simple, focused questions, do NOT call this — research directly with web_search/web_fetch yourself. Returns only a short report; the sub-agent's step-by-step work is hidden.",
            json!({ "brief": { "type": "string", "description": "Self-contained research brief: sub-topic, what to find out, and any context the sub-agent needs (it cannot see the main conversation)" } }),
            &["brief"],
        ),
    ]
}

/// PROJECT READ TOOLS — ใช้อ่านและสำรวจ workspace ที่เลือกได้ทุกโหมด
pub fn project_read_specs() -> Vec<Value> {
    vec![
        spec(
            "file_list",
            "List files and folders in the currently selected project directory. Use this first to understand the project structure and discover exact relative paths before file_read. Hidden/system folders, dependencies, build output, and secrets are omitted. Read-only; never accesses outside the selected project.",
            json!({
                "path": { "type": "string", "description": "Optional relative folder to inspect; omit or use . for the project root" },
                "maxDepth": { "type": "integer", "description": "Optional depth from 1 to 4; defaults to 2" }
            }),
            &[],
        ),
        spec(
            "file_grep",
            "Search text files in the currently selected project directory (regex, case-insensitive by default) for a pattern. Use to find relevant code or configuration; results are relative path:line matches. Secret files, hidden/system folders, dependencies, and build output are skipped. Read-only; never accesses outside the selected project.",
            json!({
                "pattern": { "type": "string", "description": "Regular expression to search for" },
                "include": { "type": "string", "description": "Optional filename glob filter, e.g. *.js" }
            }),
            &["pattern"],
        ),
    ]
}

/// tool ของโหมด code (เพิ่มตอน mode == "code")
pub fn code_specs() -> Vec<Value> {
    vec![
        spec(
            "run_command",
            "Run a compile, test, or development command inside a disposable Docker sandbox for the currently selected project. Only the selected project is mounted; the container has no network by default, a read-only system filesystem, reduced capabilities, and resource/time limits. Available to admins only. Use only when the user asks to run or verify code. Do not use Docker commands or request privileged mode.",
            json!({
                "command": { "type": "string", "description": "Shell command to run, e.g. `node test-mock.js`" },
                "timeoutMs": { "type": "number", "description": "Optional timeout in ms, default 120000, max 600000" }
            }),
            &["command"],
        ),
        spec(
            "file_edit",
            "Edit a text file in the project by exact string replacement. oldString must match the file EXACTLY (including indentation) and be unique; if it matches multiple places provide more surrounding context or set replace_all:true. Prefer several small edits over rewriting whole files.",
            json!({
                "path": { "type": "string", "description": "File path relative to the project directory" },
                "oldString": { "type": "string", "description": "Exact text to find (must be unique in the file unless replace_all)" },
                "newString": { "type": "string", "description": "Replacement text (must differ from oldString)" },
                "replace_all": { "type": "boolean", "description": "Replace every occurrence of oldString" }
            }),
            &["path", "oldString", "newString"],
        ),
    ]
}

/// tool สร้าง tool ใหม่เอง (circuit 2) — admin only
pub fn tool_create_spec() -> Value {
    spec(
        "tool_create",
        "Create a NEW persistent custom tool from JS code you write, e.g. a specific API caller or data transform that none of your existing tools cover. The tool must read its arguments as JSON from process.argv[2] and print exactly ONE JSON object to stdout. It is test-run once with test_args before registration — broken tools are rejected and nothing is registered. Registered tools persist across runs and appear as extra functions ('[custom tool] ...'). Check your tools list first; do not rebuild what already exists.",
        json!({
            "name": { "type": "string", "description": "snake_case tool name, e.g. thai_lottery_check (must NOT collide with built-ins)" },
            "description": { "type": "string", "description": "What it does + when to use it (< 200 chars)" },
            "code": { "type": "string", "description": "Full JS source (Node), max 10000 chars" },
            "test_args": { "type": "object", "description": "Example args used for the mandatory test run" },
            "params": { "type": "object", "description": "Optional JSON-schema of its arguments (object type)" }
        }),
        &["name", "description", "code"],
    )
}

/// spec ของ tool ฝั่งแผน (save_plan / plan_done)
pub fn plan_specs() -> Vec<Value> {
    vec![
        spec(
            "save_plan",
            "PLAN / SPEC MODE: save the plan (or the spec) so the user can approve it. Call exactly once with title + steps (3-8), then end with a short 'ready for approval' message. Writing the plan only in your reply does NOT create the approval card — it MUST go through this tool. Do NOT execute anything.",
            json!({
                "title": { "type": "string", "description": "Short plan title" },
                "steps": { "type": "array", "items": { "type": "string" }, "description": "Ordered steps (3-8), each concrete and checkable" }
            }),
            &["title", "steps"],
        ),
        spec(
            "plan_done",
            "Mark one step of the APPROVED plan as complete. Call right after finishing that step so the user sees live progress.",
            json!({ "step": { "type": "integer", "description": "Step number, 1-based" } }),
            &["step"],
        ),
    ]
}

/// spec ของ tool skill_load (progressive disclosure — โหลด skill เต็มตอนถูกเรียก)
pub fn skill_load_spec() -> Value {
    spec(
        "skill_load",
        "Load the full usage of a skill listed in the SKILL CATALOG. Returns its arguments schema and makes it callable as a tool in this same run. Call this BEFORE using a skill you only know by name.",
        json!({ "name": { "type": "string", "description": "Skill name exactly as listed in the catalog" } }),
        &["name"],
    )
}

/// ตัวเลือกของ get_tools
#[derive(Debug, Clone, Default)]
pub struct ToolOptions {
    /// โหมดแผน: เปิด tool save_plan
    pub save: bool,
    /// รันตามแผนที่อนุมัติแล้ว: เปิด tool plan_done
    pub done: bool,
    /// trusted = admin (หรือ AGENT_NO_AUTH=1) → เข้าถึง run_command / tool_create / custom tool
    pub trusted: bool,
    /// sub-agent ใช้ tool ชุดย่อ (อ่านอย่างเดียว)
    pub subagent: bool,
    /// มี skill ที่ยังไม่ได้โหลดเต็ม (progressive disclosure) → เปิด tool skill_load
    pub has_hidden_skills: bool,
}

/// tool ที่ sub-agent ใช้ไม่ได้ (เหมือน SUBAGENT_EXCLUDE ใน JS)
const SUBAGENT_EXCLUDE: &[&str] = &[
    "research_subagent",
    "memory_save",
    "memory_recall",
    "file_write",
    "js_eval",
];

/// tool ที่ "ห้ามใช้" ในรอบวางแผน/สเปก (ยังไม่ได้อนุมัติ) — รอบนี้อ่านอย่างเดียว
/// (เหมือน PLAN_EXCLUDE ใน JS)
const PLAN_EXCLUDE: &[&str] = &["file_write", "file_edit", "run_command", "tool_create"];

/// รวม tool ทั้งหมดตามโหมด — เทียบ getTools ใน JS
///
/// progressive disclosure: `skills` ที่ส่งเข้ามาคือ "ชุดที่โหลดเต็มแล้ว" (ตรงกับงาน)
/// — skill ที่เหลืออยู่ในแคตตาล็อก (system prompt) และโหลดเต็มตอนเรียก skill_load
pub fn get_tools(mode: &str, opts: &ToolOptions, skills: &[SkillEntry]) -> Vec<Value> {
    // JS: mode === "code" ? [...TOOL_SPECS, ...PROJECT_READ_TOOLS, ...CODE_TOOLS]
    //           : [...TOOL_SPECS, ...PROJECT_READ_TOOLS]
    let mut out: Vec<Value> = base_specs();
    out.extend(project_read_specs());
    if mode == "code" {
        out.extend(code_specs());
    }

    if opts.subagent {
        out.retain(|t| {
            let n = t
                .pointer("/function/name")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            !SUBAGENT_EXCLUDE.contains(&n)
        });
    }

    // run_command / tool_create / custom tool = admin only
    if !opts.trusted {
        out.retain(|t| {
            t.pointer("/function/name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                != "run_command"
        });
        return out;
    }

    // โหมดวางแผน / โหมดสเปก (ยังไม่ได้อนุมัติ) = รอบอ่านอย่างเดียว
    // → ตัด tool ที่ "ลงมือแก้" ออก ไม่ใช่แค่บอกใน prompt (เช่นเคย agent ลงมือแก้ไฟล์ทันที)
    let planning = opts.save && !opts.done;
    if planning {
        out.retain(|t| {
            let n = t
                .pointer("/function/name")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            !PLAN_EXCLUDE.contains(&n)
        });
    }

    if !planning {
        out.push(tool_create_spec());
    }
    if opts.save {
        out.push(plan_specs()[0].clone());
    }
    if opts.done {
        out.push(plan_specs()[1].clone());
    }
    // progressive disclosure: มี skill ที่ยังไม่โหลด → เปิด skill_load ให้โมเดลเรียก
    if opts.has_hidden_skills {
        out.push(skill_load_spec());
    }
    for s in skills {
        out.push(crate::agent::skills::skill_spec(s));
    }
    out
}

/// ชื่อ tool ที่ built-in ทั้งหมด — ใช้กันชนกับ custom tool
pub fn built_in_names() -> Vec<String> {
    let mut names: Vec<String> = base_specs()
        .iter()
        .chain(project_read_specs().iter())
        .chain(code_specs().iter())
        .filter_map(|t| t.pointer("/function/name").and_then(|v| v.as_str()))
        .map(|s| s.to_string())
        .collect();
    names.push("tool_create".to_string());
    names.push("save_plan".to_string());
    names.push("plan_done".to_string());
    names
}

/// regex ชื่อ tool ที่อนุญาต (เหมือน TOOL_NAME_RE ใน JS)
pub fn valid_tool_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    if bytes.len() < 3 || bytes.len() > 30 {
        return false;
    }
    if !bytes[0].is_ascii_lowercase() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tool_names_are_valid() {
        for t in base_specs().into_iter().chain(code_specs()) {
            let n = t.pointer("/function/name").unwrap().as_str().unwrap();
            assert!(valid_tool_name(n), "{n} invalid");
        }
    }

    #[test]
    fn untrusted_hides_run_command() {
        let opts = ToolOptions {
            trusted: false,
            ..Default::default()
        };
        let tools = get_tools("code", &opts, &[]);
        assert!(!tools
            .iter()
            .any(|t| t.pointer("/function/name").and_then(|v| v.as_str()) == Some("run_command")));
        assert!(!tools
            .iter()
            .any(|t| t.pointer("/function/name").and_then(|v| v.as_str()) == Some("tool_create")));
    }

    #[test]
    fn trusted_gets_tool_create_and_plan_tools() {
        let opts = ToolOptions {
            trusted: true,
            save: true,
            done: true,
            ..Default::default()
        };
        let tools = get_tools("code", &opts, &[]);
        let names: Vec<&str> = tools
            .iter()
            .filter_map(|t| t.pointer("/function/name").and_then(|v| v.as_str()))
            .collect();
        assert!(names.contains(&"tool_create"));
        assert!(names.contains(&"save_plan"));
        assert!(names.contains(&"plan_done"));
        assert!(names.contains(&"run_command"));
    }

    #[test]
    fn planning_round_is_read_only() {
        // โหมดแผน/สเปก (ยังไม่อนุมัติ) = รอบอ่านอย่างเดียว — ห้ามแก้ไฟล์/รันคำสั่ง
        let opts = ToolOptions {
            trusted: true,
            save: true,
            done: false,
            ..Default::default()
        };
        let tools = get_tools("code", &opts, &[]);
        let names: Vec<&str> = tools
            .iter()
            .filter_map(|t| t.pointer("/function/name").and_then(|v| v.as_str()))
            .collect();
        assert!(!names.contains(&"file_write"), "ห้ามเขียนไฟล์ตอนวางแผน");
        assert!(!names.contains(&"file_edit"), "ห้ามแก้ไฟล์ตอนวางแผน");
        assert!(!names.contains(&"run_command"), "ห้ามรันคำสั่งตอนวางแผน");
        assert!(!names.contains(&"tool_create"), "ห้ามสร้าง tool ตอนวางแผน");
        assert!(names.contains(&"save_plan"), "ต้องมี save_plan เพื่อเสนอแผน");
        assert!(names.contains(&"file_read"), "ต้องอ่านไฟล์ได้");
    }

    #[test]
    fn approved_plan_restores_write_tools() {
        // แผนผ่านการอนุมัติแล้ว → รอบนี้ลงมือได้จริง
        let opts = ToolOptions {
            trusted: true,
            save: false,
            done: true,
            ..Default::default()
        };
        let tools = get_tools("code", &opts, &[]);
        let names: Vec<&str> = tools
            .iter()
            .filter_map(|t| t.pointer("/function/name").and_then(|v| v.as_str()))
            .collect();
        assert!(names.contains(&"file_write"));
        assert!(names.contains(&"file_edit"));
        assert!(names.contains(&"run_command"));
        assert!(names.contains(&"plan_done"));
    }

    #[test]
    fn subagent_loses_write_tools() {
        let opts = ToolOptions {
            trusted: true,
            subagent: true,
            ..Default::default()
        };
        let tools = get_tools("research", &opts, &[]);
        let names: Vec<&str> = tools
            .iter()
            .filter_map(|t| t.pointer("/function/name").and_then(|v| v.as_str()))
            .collect();
        assert!(!names.contains(&"file_write"));
        assert!(!names.contains(&"memory_save"));
        assert!(names.contains(&"web_search"));
    }

    #[test]
    fn tool_name_regex_behaves_like_js() {
        assert!(valid_tool_name("thai_lottery_check"));
        assert!(!valid_tool_name("ab")); // สั้นเกิน
        assert!(!valid_tool_name("Thai_tool")); // ขึ้นต้นด้วยตัวใหญ่
        assert!(!valid_tool_name("tool-with-dash"));
        assert!(!valid_tool_name("1tool"));
    }

    #[test]
    fn project_read_tools_are_always_available() {
        for mode in ["research", "code"] {
            let opts = ToolOptions {
                trusted: true,
                ..Default::default()
            };
            let tools = get_tools(mode, &opts, &[]);
            let names: Vec<&str> = tools
                .iter()
                .filter_map(|t| t.pointer("/function/name").and_then(|v| v.as_str()))
                .collect();
            assert!(names.contains(&"file_list"), "{mode} missing file_list");
            assert!(names.contains(&"file_grep"), "{mode} missing file_grep");
        }
    }

    #[test]
    fn subagent_keeps_file_read_but_loses_write_tools() {
        let opts = ToolOptions {
            trusted: true,
            subagent: true,
            ..Default::default()
        };
        let tools = get_tools("research", &opts, &[]);
        let names: Vec<&str> = tools
            .iter()
            .filter_map(|t| t.pointer("/function/name").and_then(|v| v.as_str()))
            .collect();
        assert!(!names.contains(&"file_write"));
        assert!(!names.contains(&"memory_save"));
        assert!(!names.contains(&"js_eval"));
        // JS รุ่นล่าสุด: file_read ยังใช้ได้ (ไม่อยู่ใน SUBAGENT_EXCLUDE)
        assert!(names.contains(&"file_read"));
        assert!(names.contains(&"file_list"));
    }

    #[test]
    fn file_list_and_file_grep_are_builtin_names() {
        let names = built_in_names();
        assert!(names.iter().any(|n| n == "file_list"));
        assert!(names.iter().any(|n| n == "file_grep"));
    }
}
