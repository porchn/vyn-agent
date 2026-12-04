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
/// ⚠️ รอบ #13: description ย่อสั้นลง (schema ถูกส่งทุก step → ลดที่นี่ได้เลย)
///    · ตัด get_datetime ออก (มีวันที่ใน system prompt แล้ว)
///    · parameter ที่ชื่อบอกชัดแล้ว ไม่ต้องมี description (เช่น path/content/query)
///    ต้องตรงกับ TOOL_SPECS ใน research-agent.js ทุกตัวอักษร
pub fn base_specs() -> Vec<Value> {
    vec![
        spec(
            "web_search",
            "Search the web. Use first, then web_fetch the best results.",
            json!({ "query": { "type": "string" } }),
            &["query"],
        ),
        spec(
            "web_fetch",
            "Fetch a URL and return its text (truncated). http/https only.",
            json!({ "url": { "type": "string" } }),
            &["url"],
        ),
        spec(
            "calculator",
            "Evaluate ONE arithmetic expression exactly. Always use this for math.",
            json!({ "expression": { "type": "string" } }),
            &["expression"],
        ),
        spec(
            "js_eval",
            "Run short JS offline (5s limit, no fs/network). End with console.log().",
            json!({ "code": { "type": "string", "description": "end with console.log()" } }),
            &["code"],
        ),
        spec(
            "file_write",
            "Write a text file into the project's reports/ folder.",
            json!({
                "path": { "type": "string", "description": "path inside reports/" },
                "content": { "type": "string" }
            }),
            &["path", "content"],
        ),
        spec(
            "file_read",
            "Read a project file. Large files come back paged: pass offset to continue.",
            json!({
                "path": { "type": "string" },
                "offset": { "type": "integer" },
                "limit": { "type": "integer", "description": "default 8000, max 16000" }
            }),
            &["path"],
        ),
        spec(
            "memory_save",
            "Save one important fact to long-term memory (survives sessions).",
            json!({
                "key": { "type": "string" },
                "note": { "type": "string" }
            }),
            &["key", "note"],
        ),
        spec(
            "memory_recall",
            "Search long-term memory by keywords.",
            json!({ "query": { "type": "string" } }),
            &["query"],
        ),
        spec(
            "research_subagent",
            "Delegate one focused research sub-topic to a clean sub-agent. Use rarely.",
            json!({ "brief": { "type": "string", "description": "self-contained brief" } }),
            &["brief"],
        ),
    ]
}

/// PROJECT READ TOOLS — ใช้อ่านและสำรวจ workspace ที่เลือกได้ทุกโหมด
pub fn project_read_specs() -> Vec<Value> {
    vec![
        spec(
            "file_list",
            "List files/folders in the project. Start here to learn the structure.",
            json!({
                "path": { "type": "string" },
                "maxDepth": { "type": "integer", "description": "1-4, default 2" }
            }),
            &[],
        ),
        spec(
            "file_grep",
            "Regex search in project text files. Returns path:line matches.",
            json!({
                "pattern": { "type": "string" },
                "include": { "type": "string", "description": "filename glob, e.g. *.js" }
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
            "Run a compile/test command in a disposable Docker sandbox (admin only).",
            json!({
                "command": { "type": "string" },
                "timeoutMs": { "type": "number", "description": "default 120000, max 600000" }
            }),
            &["command"],
        ),
        spec(
            "file_edit",
            "Replace an exact string in a project file (oldString -> newString).",
            json!({
                "path": { "type": "string" },
                "oldString": { "type": "string", "description": "exact text, must be unique" },
                "newString": { "type": "string" },
                "replace_all": { "type": "boolean" }
            }),
            &["path", "oldString", "newString"],
        ),
    ]
}

/// tool สร้าง tool ใหม่เอง (circuit 2) — admin only
pub fn tool_create_spec() -> Value {
    spec(
        "tool_create",
        "Create a persistent custom tool from JS: args from process.argv[2], print one JSON object. Test-run before registering.",
        json!({
            "name": { "type": "string" },
            "description": { "type": "string" },
            "code": { "type": "string", "description": "JS source, max 10000 chars" },
            "test_args": { "type": "object", "description": "example args" },
            "params": { "type": "object" }
        }),
        &["name", "description", "code"],
    )
}

/// spec ของ tool ฝั่งแผน (save_plan / plan_done)
pub fn plan_specs() -> Vec<Value> {
    vec![
        spec(
            "save_plan",
            "PLAN / SPEC MODE: save the plan so the user can approve it. Call once with title + steps (3-8), then end with a 'ready for approval' message.",
            json!({
                "title": { "type": "string" },
                "steps": { "type": "array", "items": { "type": "string" } }
            }),
            &["title", "steps"],
        ),
        spec(
            "plan_done",
            "Mark one step of the APPROVED plan as complete.",
            json!({ "step": { "type": "integer" } }),
            &["step"],
        ),
    ]
}

/// spec ของ tool skill_load (progressive disclosure — โหลด skill เต็มตอนถูกเรียก)
pub fn skill_load_spec() -> Value {
    spec(
        "skill_load",
        "Load the full usage of a skill from the SKILL CATALOG, making it callable in this run.",
        json!({ "name": { "type": "string" } }),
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

    /// รอบ #13: ตัด get_datetime ออก → code 14 tools / research 12 (ตรงกับ test-codemode.js)
    #[test]
    fn tool_counts_match_js_after_token_diet() {
        let opts = ToolOptions {
            trusted: true,
            ..Default::default()
        };
        let code = get_tools("code", &opts, &[]);
        let research = get_tools("research", &opts, &[]);
        assert_eq!(code.len(), 14, "code mode");
        assert_eq!(research.len(), 12, "research mode");
        assert!(!code
            .iter()
            .any(|t| t.pointer("/function/name").and_then(|v| v.as_str()) == Some("get_datetime")));
        assert!(!research
            .iter()
            .any(|t| t.pointer("/function/name").and_then(|v| v.as_str()) == Some("get_datetime")));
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
