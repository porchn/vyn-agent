//! TOOL EXECUTION — รัน tool จริง (เทียบ runTool ใน research-agent.js)
//!
//! ทุก tool ที่แตะไฟล์/รันคำสั่ง ต้องผ่าน safe_project_path ก่อนเสมอ

use crate::agent::calc;
use crate::agent::playbook::scrub_secrets;
use crate::agent::skills;
use crate::agent::tools::built_in_names;
use crate::config::Config;
use crate::error::{AppError, Result};
use crate::guards::{fetch_with_public_redirects, safe_path_in_root};
use crate::state::{MemoryEntry, PlanFile, PlanStep, SkillEntry, Store};
use once_cell::sync::Lazy;
use parking_lot::RwLock;
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

// ---------------------------------------------------------------------
// ค่าคงที่ (เทียบ JS)
// ---------------------------------------------------------------------
/// นามสกุลไฟล์ที่ถือว่าเป็นข้อความ (ตรงกับ TEXT_EXT ใน JS)
const TEXT_EXT_RE: &str = r"(?i)\.(md|mdx|txt|json|jsonc|csv|tsv|js|mjs|cjs|ts|tsx|jsx|py|sh|bash|bat|ps1|yml|yaml|toml|ini|cfg|properties|html?|css|scss|sass|less|vue|svelte|astro|rs|go|java|kt|swift|c|cc|cpp|h|hpp|cs|sql|xml|proto)$";

/// ไฟล์ที่ไม่มีนามสกุลแต่เป็นข้อความ (ตรงกับ TEXT_BASENAMES ใน JS)
const TEXT_BASENAMES: &[&str] = &[
    "dockerfile",
    "makefile",
    "procfile",
    "justfile",
    "gemfile",
    "rakefile",
];

/// โฟลเดอร์ที่ข้ามเวลาสำรวจโปรเจกต์ (ตรงกับ PROJECT_SKIP_DIRS ใน JS)
const PROJECT_SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    ".agent_memory",
    "agent_checkpoints",
    "agent_workspaces",
    ".next",
    ".cache",
    "coverage",
    "dist",
    "build",
    "target",
    ".venv",
];

/// คำเตือนเมื่อโมเดลเรียก tool เดิมกับ path เดิมซ้ำเกิน 3 ครั้งในรอบเดียว
/// (กันวนจนกิน token — รอบ #12: เคยยิง file_read เดิม 20+ ครั้งจนครบ max steps)
/// ⚠️ parity: คู่กับ repeatWarning ใน research-agent.js (ข้อความตรงกันทุกตัวอักษร)
pub fn repeat_warning(tool: &str, path: &str, count: u32) -> String {
    if count < 3 || path.is_empty() {
        return String::new();
    }
    format!(
        "\n[LOOP GUARD] You called {tool} on \"{path}\" {count} times in this run and the result did not change.\n-> Change your approach: use file_grep to find a line number, then file_read with offset, or edit the file directly."
    )
}

/// รายการไฟล์/โฟลเดอร์ระดับบนของโปรเจกต์ (สูงสุด 20 รายการ) — ใช้ทำบล็อก == PROJECT ==
/// ⚠️ parity: คู่กับ listRootEntries ใน research-agent.js (ตัวกรองเหมือนกันทุกข้อ)
pub fn list_root_entries(root: &Path) -> Vec<String> {
    const MAX: usize = 20;
    let Ok(read) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut out: Vec<String> = Vec::new();
    for entry in read.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let is_dir = ft.is_dir();
        if is_dir && PROJECT_SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        // โฟลเดอร์ที่ซ่อน (ขึ้นต้นด้วยจุด) + ไฟล์ .env ถูกข้าม (เทียบ JS)
        if name.starts_with('.') && (is_dir || name.eq_ignore_ascii_case(".env")) {
            continue;
        }
        out.push(name);
        if out.len() >= MAX {
            break;
        }
    }
    out.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    out
}

const PROTECTED_RE: &str = r"(?i)(?:^|[\\/])(?:\.?openrouter_key|node_modules|\.git|\.agent_memory|agent_playbook\.json|agent-events\.jsonl|\.env(?:\.[^\\/]*)?)(?:[\\/]|$)";

static TEXT_EXT: Lazy<Regex> = Lazy::new(|| Regex::new(TEXT_EXT_RE).expect("ext regex"));
static PROTECTED: Lazy<Regex> = Lazy::new(|| Regex::new(PROTECTED_RE).expect("protected regex"));
static DANGER_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)|\bdel\s+/[sqf]\s|\brmdir\s+/s|\bformat\s+\w:|\bshutdown\b|:\|\s*mkfs\w*\b|\bdd\s+if=|\btaskkill\s+/f\b|\bdiskpart\b|\b Remove-Item .*-Recurse\b)")
        .expect("danger regex")
});
static SCRIPT_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?is)<script[\s\S]*?</script>|<style[\s\S]*?</style>|<!--[\s\S]*?-->").unwrap()
});
static BR_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?i)<br\s*/?>|</(p|div|h[1-6]|li|tr)>").unwrap());
static TAG_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)<[^>]+>").unwrap());
static WS_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"[ \t]+").unwrap());
static NL_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\n\s*\n\s*\n+").unwrap());

/// sandbox runner สำหรับ js_eval (คัดลอกจาก js-eval-runner.js ที่รากโปรเจกต์)
const JS_EVAL_RUNNER: &str = include_str!("../../js-eval-runner.js");

// ---------------------------------------------------------------------
// ผลลัพธ์ของ run_command (ส่งไปแสดงในแผง run ของ UI)
// ---------------------------------------------------------------------
#[derive(Debug, Clone, Serialize)]
pub struct RunResult {
    pub cmd: String,
    pub code: i32,
    pub ms: u64,
    pub text: String,
}

// ---------------------------------------------------------------------
// context ของ tool
// ---------------------------------------------------------------------
pub type RunSink = Arc<dyn Fn(RunResult) + Send + Sync>;
pub type PlanSink = Arc<dyn Fn(PlanFile) + Send + Sync>;

pub struct ToolCtx {
    pub root: PathBuf,
    pub trusted: bool,
    pub depth: u32,
    pub fetch_chars: usize,
    pub signal: Arc<AtomicBool>,
    pub store: Store,
    pub config: Arc<RwLock<Config>>,
    pub llm: Arc<crate::agent::llm::LlmClient>,
    pub on_run: Option<RunSink>,
    pub on_plan: Option<PlanSink>,
    /// spec ของ tool ที่เพิ่งสร้างสำเร็จใน run นี้ (live-spec injection)
    pub live_specs: Arc<parking_lot::Mutex<Vec<Value>>>,
    /// รอบ #15: ไฟล์ที่ sub-agent ปัจจุบันแก้ได้ (None = ไม่จำกัด)
    pub scope: Option<Vec<String>>,
    pub written: Arc<parking_lot::Mutex<super::checkpoint::WrittenFiles>>,
}

impl ToolCtx {
    fn cfg(&self) -> Config {
        self.config.read().clone()
    }
}

// ---------------------------------------------------------------------
// helper
// ---------------------------------------------------------------------
pub fn truncate(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        s.to_string()
    } else {
        format!(
            "{}\n... [truncated, {} chars total]",
            s.chars().take(n).collect::<String>(),
            s.chars().count()
        )
    }
}

/// แปลง HTML เป็นข้อความล้วน — เทียบ stripHtml ใน JS
pub fn strip_html(html: &str) -> String {
    let s = SCRIPT_RE.replace_all(html, " ");
    let s = BR_RE.replace_all(&s, "\n");
    let s = TAG_RE.replace_all(&s, " ");
    let s = s
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">");
    let s = s
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&quot;", "\"");
    let s = WS_RE.replace_all(&s, " ");
    let s = NL_RE.replace_all(&s, "\n\n");
    s.trim().to_string()
}

/// path ที่ปลอดภัย + ไม่ใช่ไฟล์ลับ/ไฟล์ระบบ
pub fn safe_project_path(rel: &str, root: &Path) -> Result<PathBuf> {
    let abs = safe_path_in_root(root, rel)?;
    let text = abs.to_string_lossy();
    if PROTECTED.is_match(&text) {
        return Err(AppError::msg("Access denied (protected file)"));
    }
    Ok(abs)
}

/// นามสกุลไฟล์ข้อความ (TEXT_EXT เดียวกับ JS) — ใช้ร่วมกับ checkpoint
pub fn is_text_ext(path: &Path) -> bool {
    TEXT_EXT.is_match(&path.to_string_lossy())
}

/// ไฟล์ข้อความที่อ่านได้ — รวมชื่อไฟล์พิเศษ (dockerfile, makefile …)
/// เทียบ isProjectTextFile ใน JS
fn is_project_text_file(path: &Path) -> bool {
    if is_text_ext(path) {
        return true;
    }
    let base = path
        .file_name()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    TEXT_BASENAMES.contains(&base.as_str())
}

fn arg_str(args: &Value, key: &str) -> String {
    args.get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

/// อ่านค่าตัวเลขจาก args — รับทั้ง JSON number และ string ที่เป็นตัวเลข
/// (โมเดลมักส่ง "offset":"20000" เป็น string)
fn arg_int(args: &Value, key: &str) -> Option<i64> {
    match args.get(key) {
        Some(Value::Number(n)) => n.as_i64(),
        Some(Value::String(s)) => s.trim().parse::<i64>().ok(),
        _ => None,
    }
}

// ---------------------------------------------------------------------
// จุดเข้าเดียวของทุก tool
// ---------------------------------------------------------------------
pub async fn run_tool(name: &str, args: &Value, ctx: &ToolCtx) -> Result<String> {
    // admin-only: run_command / tool_create / custom tool
    if !ctx.trusted
        && (name == "run_command" || name == "tool_create" || skills::has_skill(&ctx.store, name))
    {
        return Err(AppError::msg("This tool is available to admins only"));
    }

    if matches!(name, "web_fetch" | "web_search") && !crate::commands::web_enabled() {
        return Err(AppError::msg("Web tools disabled in Settings"));
    }
    match name {
        "web_fetch" => tool_web_fetch(args, ctx).await,
        "web_search" => tool_web_search(args, ctx).await,
        "calculator" => tool_calculator(args),
        "js_eval" => tool_js_eval(args, ctx).await,
        "desktop_action" => crate::commands::desktop_action::run(args, ctx).await,
        "file_list" => tool_file_list(args, ctx),
        "file_read" => tool_file_read(args, ctx).await,
        "file_write" => tool_file_write(args, ctx).await,
        "run_command" => tool_run_command(args, ctx).await,
        "file_edit" => tool_file_edit(args, ctx),
        "file_grep" => tool_file_grep(args, ctx),
        "memory_save" => tool_memory_save(args, ctx),
        "memory_recall" => tool_memory_recall(args, ctx),
        "save_plan" => tool_save_plan(args, ctx),
        "plan_done" => tool_plan_done(args, ctx),
        "skill_load" => tool_skill_load(args, ctx),
        "tool_create" => tool_tool_create(args, ctx).await,
        "research_subagent" => Err(AppError::msg(
            "sub-agent ต้องถูกเรียกจาก agent loop (ดู agent::run_subagent)",
        )),
        _ => {
            if skills::has_skill(&ctx.store, name) {
                return run_custom_tool(name, args, ctx).await;
            }
            Err(AppError::msg(format!("Unknown tool: {name}")))
        }
    }
}

// ---------------------------------------------------------------------
// TOOL: calculator
// ---------------------------------------------------------------------
fn tool_calculator(args: &Value) -> Result<String> {
    let expr = arg_str(args, "expression");
    match calc::eval(&expr) {
        Ok(v) => Ok(calc::format_number(v)),
        Err(e) => Err(AppError::msg(e)),
    }
}

// ---------------------------------------------------------------------
// TOOL: web_fetch — SSRF guard + strip HTML
// ---------------------------------------------------------------------
async fn tool_web_fetch(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let url = arg_str(args, "url");
    let cfg = ctx.cfg();
    let res = fetch_with_public_redirects(
        &url,
        5,
        Duration::from_millis(cfg.fetch_timeout_ms),
        "Mozilla/5.0 research-agent-tutorial",
        2 * 1024 * 1024,
    )
    .await
    .map_err(|e| AppError::msg(e.to_string()))?;

    if !(200..300).contains(&res.status) {
        return Err(AppError::msg(format!("HTTP {} for {url}", res.status)));
    }
    let ct = res.content_type.to_lowercase();
    if !ct.contains("html") && !ct.contains("text") {
        return Ok(format!(
            "[{ct} — binary/content type not supported, try another source]"
        ));
    }
    if args["links"].as_bool()==Some(true) {
        return Ok(json!({"untrusted_links": page_links(&res.final_url,&res.body)}).to_string());
    }
    let text = strip_html(&res.body);
    Ok(format!(
        "### CONTENT OF {url}\n{}",
        truncate(&text, ctx.fetch_chars)
    ))
}

// ---------------------------------------------------------------------
// TOOL: web_search — ใช้เคล็ดลับ OpenRouter :online
// ---------------------------------------------------------------------
async fn tool_web_search(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let query = arg_str(args, "query");
    let cfg = ctx.cfg();
    let mut model_cfg = cfg.clone();
    model_cfg.model = format!("{}:online", cfg.model);

    let body = json!({
        "model": model_cfg.model,
        "messages": [{
            "role": "user",
            "content": format!(
                "Search the web now for: \"{query}\". List the top 5 results. For each one give: title, URL, and a one-sentence summary. Output only the list."
            )
        }],
        "max_tokens": 800
    });

    let msg = ctx
        .llm
        .call(&model_cfg, &body, &ctx.signal, &mut |_| {})
        .await?;
    Ok(format!(
        "### SEARCH RESULTS for \"{query}\"\n{}",
        truncate(&msg.content, cfg.search_max_chars)
    ))
}

// ---------------------------------------------------------------------
// TOOL: js_eval — รัน JS ใน sandbox ผ่าน node (คัดลอกพฤติกรรม JS เดิม)
// ---------------------------------------------------------------------
async fn tool_js_eval(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let code = args
        .get("code")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if code.trim().is_empty() {
        return Err(AppError::msg("code is required"));
    }
    if code.chars().count() > 20_000 {
        return Err(AppError::msg("Code too long (max 20000 chars)"));
    }

    let tmp = tempdir()?;
    let code_file = tmp.join("code.js");
    let runner_file = tmp.join("runner.js");
    std::fs::write(&code_file, &code)?;
    std::fs::write(&runner_file, JS_EVAL_RUNNER)?;

    let output = tokio::process::Command::new("node")
        .arg(&runner_file)
        .arg(&code_file)
        .current_dir(&tmp)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .output();

    let out = match tokio::time::timeout(Duration::from_secs(5), output).await {
        Ok(Ok(o)) => o,
        Ok(Err(e)) => return Err(AppError::msg(format!("js_eval failed to start: {e}"))),
        Err(_) => return Ok("Error: js_eval timed out after 5s".to_string()),
    };

    if ctx.signal.load(Ordering::Relaxed) {
        let _ = std::fs::remove_dir_all(&tmp);
        return Ok("Error: js_eval cancelled".to_string());
    }

    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    let mut combined = stdout;
    if !stderr.trim().is_empty() {
        combined.push_str(&format!("\n[stderr] {}", stderr.trim()));
    }
    let text = combined.trim().to_string();
    let _ = std::fs::remove_dir_all(&tmp);
    Ok(if text.is_empty() {
        "(no output — did you forget console.log?)".to_string()
    } else {
        text
    })
}

/// จำนวนตัวอักษรที่ file_read อ่านได้ต่อครั้ง (default)
pub const FILE_READ_CHARS: usize = 8_000;
/// เพดานสูงสุดต่อครั้ง (ไม่เกินนี้ ไม่ว่าจะขอเท่าไร)
pub const FILE_READ_CHARS_MAX: usize = 16_000;

// ---------------------------------------------------------------------
// TOOL: file_list / file_read / file_write
// ---------------------------------------------------------------------

/// สร้างรายการไฟล์ในโปรเจกต์ (เทียบ toolFileList ใน JS)
fn tool_file_list(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let raw = arg_str(args, "path");
    let rel = if raw.trim().is_empty() {
        ".".to_string()
    } else {
        raw
    };
    let start = safe_project_path(&rel, &ctx.root)?;
    let md = std::fs::metadata(&start).map_err(|_| AppError::msg(format!("ไม่พบโฟลเดอร์: {rel}")))?;
    if !md.is_dir() {
        return Err(AppError::msg("เลือกได้เฉพาะโฟลเดอร์"));
    }

    // maxDepth: จำกัด 1..4 ค่าเริ่มต้น 2 (เหมือน JS)
    let depth_limit = match args.get("maxDepth").and_then(|v| v.as_i64()) {
        Some(d) => d.clamp(1, 4) as usize,
        None => 2,
    };
    const MAX_ENTRIES: usize = 240;

    let mut entries: Vec<String> = Vec::new();
    let mut truncated = false;

    fn walk(
        dir: &Path,
        root: &Path,
        depth: usize,
        depth_limit: usize,
        entries: &mut Vec<String>,
        truncated: &mut bool,
    ) {
        if *truncated {
            return;
        }
        let Ok(read) = std::fs::read_dir(dir) else {
            return;
        };
        let mut children: Vec<(String, bool, PathBuf)> = Vec::new();
        for entry in read.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let Ok(ft) = entry.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            let is_dir = ft.is_dir();
            if is_dir && PROJECT_SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            // โฟลเดอร์ที่ซ่อน (ขึ้นต้นด้วยจุด) ถูกข้าม — และไฟล์ .env ถูกข้ามด้วย
            // (เทียบ JS: !name.startsWith(".") || (isFile() && name !== ".env"))
            if name.starts_with('.') && (is_dir || name.eq_ignore_ascii_case(".env")) {
                continue;
            }
            children.push((name, is_dir, entry.path()));
        }
        // โฟลเดอร์มาก่อน แล้วชื่อเรียงลำดับ
        children.sort_by(|a, b| {
            b.1.cmp(&a.1).then_with(|| {
                a.0.to_lowercase()
                    .cmp(&b.0.to_lowercase())
                    .then_with(|| a.0.cmp(&b.0))
            })
        });

        for (_name, is_dir, full) in children {
            let Ok(rel_path) = full.strip_prefix(root) else {
                continue;
            };
            // ข้ามไฟล์ที่ถูกป้องกัน (ไฟล์ลับ/ไฟล์ระบบ)
            if safe_project_path(&rel_path.to_string_lossy(), root).is_err() {
                continue;
            }
            let relative = rel_path.to_string_lossy().replace('\\', "/");
            if is_dir {
                entries.push(format!("📁 {relative}/"));
            } else {
                entries.push(format!("📄 {relative}"));
            }
            if entries.len() >= MAX_ENTRIES {
                *truncated = true;
                return;
            }
            if is_dir && depth < depth_limit {
                walk(&full, root, depth + 1, depth_limit, entries, truncated);
                if *truncated {
                    return;
                }
            }
        }
    }

    walk(
        &start,
        &ctx.root,
        1,
        depth_limit,
        &mut entries,
        &mut truncated,
    );

    if entries.is_empty() {
        let shown = start
            .strip_prefix(&ctx.root)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_else(|_| ".".to_string());
        return Ok(format!(
            "No visible files or folders in {}.",
            if shown.is_empty() { "." } else { &shown }
        ));
    }

    let mut out = format!(
        "### PROJECT FILES (paths relative to selected project; depth {depth_limit})\n{}",
        entries.join("\n")
    );
    if truncated {
        out.push_str(
            "\n…[truncated at 240 entries; narrow path or increase maxDepth only if needed]",
        );
    }
    Ok(out)
}

/// ตัดหน้าไฟล์ — ฟังก์ชันบริสุทธิ์ (เทสต์ได้โดยไม่ต้องมี ToolCtx)
/// offset/limit นับเป็นตัวอักษร (UTF-8 safe)
pub fn read_slice(
    text: &str,
    rel: &str,
    offset: Option<i64>,
    limit: Option<i64>,
) -> Result<String> {
    let chars: Vec<char> = text.chars().collect();
    let total = chars.len();
    let off = offset.unwrap_or(0).max(0).min(i64::from(u32::MAX)) as usize;
    if off > total {
        return Err(AppError::msg(format!(
            "offset past end of file ({total} chars)"
        )));
    }
    let lim = limit
        .unwrap_or(FILE_READ_CHARS as i64)
        .clamp(1, FILE_READ_CHARS_MAX as i64) as usize;
    let end = off.saturating_add(lim).min(total);
    let body: String = chars[off..end].iter().collect();
    let mut out = format!("### FILE {rel} (chars {off}-{end} of {total})\n{body}");
    if end < total {
        out.push_str(&format!(
            "\n[next offset={end}; {} chars left]",
            total - end
        ));
    } else {
        out.push_str("\n[end of file]");
    }
    Ok(out)
}

fn wiki_links(text: &str) -> Vec<String> {
    let pattern = regex::Regex::new(r"\[\[([^\[\]\r\n|]{1,512})(?:\|[^\]\r\n]*)?\]\]").unwrap();
    let mut seen = std::collections::HashSet::new();
    pattern.captures_iter(text)
        .map(|c| c[1].trim().to_owned())
        .filter(|link| !link.is_empty() && seen.insert(link.clone()))
        .take(100).collect()
}

#[test]
fn note_links_preserve_sections_and_ignore_aliases() {
    assert_eq!(wiki_links("[[A|alias]] [[A]] ![[B#section]]"), vec!["A", "B#section"]);
}

#[path = "documents.rs"]
mod documents;

async fn tool_file_read(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let rel = arg_str(args, "path");
    let abs = safe_project_path(&rel, &ctx.root)?;
    if let Some(ext) = documents::format(&abs) {
        let text = documents::read(&abs, &ext).await?;
        return read_slice(&text, &rel, arg_int(args, "offset"), arg_int(args, "limit"));
    }
    if !is_project_text_file(&abs) {
        return Err(AppError::msg("ไฟล์ชนิดนี้ไม่รองรับการอ่านแบบข้อความ"));
    }
    if !abs.exists() {
        return Err(AppError::msg(format!("File not found: {rel}")));
    }
    let text = std::fs::read_to_string(&abs)?;
    if args.get("wiki_links").and_then(Value::as_bool) == Some(true) {
        if !rel.to_ascii_lowercase().ends_with(".md") {
            return Err(AppError::msg("wiki_links requires a Markdown note"));
        }
        return Ok(json!({"links":wiki_links(&text),"limit":100}).to_string());
    }
    read_slice(&text, &rel, arg_int(args, "offset"), arg_int(args, "limit"))
}

/// รอบ #16: กฎ "เขียนได้ที่ไหน"
/// - main agent (ไม่มี scope) → เขียนได้แค่ใน reports/
/// - sub-agent (มี scope) → เขียนได้เฉพาะใน scope ที่ main อนุญาต (รวมไฟล์ที่ยังไม่มี)
fn check_write_target(rel: &str, abs: &Path, root: &Path, scope: &Option<Vec<String>>) -> Result<()> {
    if let Some(scope) = scope {
        if !crate::agent::delegate::check_scope(rel, scope) {
            return Err(AppError::msg(format!(
                "scope violation: {rel} is outside the delegated scope ({})",
                scope.join(", ")
            )));
        }
        return Ok(());
    }
    let reports_dir = root.join("reports");
    let abs_norm = abs.to_string_lossy().replace('\\', "/");
    let reports_norm = reports_dir.to_string_lossy().replace('\\', "/");
    if !abs_norm.starts_with(&format!("{reports_norm}/")) {
        return Err(AppError::msg(
            "Writes are only allowed inside reports/ (e.g. reports/my-report.md)",
        ));
    }
    Ok(())
}

async fn tool_file_write(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let rel = arg_str(args, "path");
    let content = args
        .get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let abs = safe_project_path(&rel, &ctx.root)?;
    // รอบ #16: sub-agent เขียนได้เฉพาะใน scope ที่ main อนุญาต (รวมไฟล์ที่ยังไม่มี)
    // main agent (ไม่มี scope) เขียนได้แค่ใน reports/ เหมือนเดิม
    check_write_target(&rel, &abs, &ctx.root, &ctx.scope)?;
    if let Some(ext) = documents::format(&abs) {
        if ctx.depth > 0 || !ctx.trusted {
            return Err(AppError::msg("Only a trusted main agent can export documents"));
        }
        let size = documents::write(&abs, &ext, &content).await?;
        return Ok(format!("Saved {size} bytes to {rel}"));
    }
    if !is_text_ext(&abs) {
        return Err(AppError::msg(
            "Only text file extensions are allowed (md/txt/json/csv/js/ts/jsx/html/css/py/sh/bat/ps1/yml)",
        ));
    }
    if let Some(parent) = abs.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&abs, &content)?;
    if ctx.depth > 0 {
        ctx.written.lock().record(&abs, content.as_bytes());
    }
    let name = abs
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    Ok(format!(
        "Saved {} chars to {} ({})",
        content.chars().count(),
        rel,
        name
    ))
}

// ---------------------------------------------------------------------
// TOOL: file_edit — exact string replacement (ACI ของ SWE-agent)
// ---------------------------------------------------------------------
fn tool_file_edit(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let rel = arg_str(args, "path");
    // รอบ #15: sub-agent แก้ไฟล์ได้เฉพาะใน scope ที่ main อนุญาต
    if let Some(scope) = &ctx.scope {
        if !crate::agent::delegate::check_scope(&rel, scope) {
            return Err(AppError::msg(format!(
                "scope violation: {rel} is outside the delegated scope ({})",
                scope.join(", ")
            )));
        }
    }
    let abs = safe_project_path(&rel, &ctx.root)?;
    if !is_text_ext(&abs) {
        return Err(AppError::msg("Only text files can be edited"));
    }
    if !abs.exists() {
        return Err(AppError::msg(format!(
            "File not found: {rel} (read it first with file_read)"
        )));
    }
    let old_str = arg_str(args, "oldString");
    let new_str = arg_str(args, "newString");
    let replace_all = args
        .get("replace_all")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    if old_str.is_empty() {
        return Err(AppError::msg("oldString is required"));
    }
    if old_str == new_str {
        return Err(AppError::msg("oldString and newString must differ"));
    }

    let text = std::fs::read_to_string(&abs)?;
    let count = text.matches(&old_str).count();
    if count == 0 {
        return Err(AppError::msg(
            "oldString not found in file — file_read the file, then copy the exact text",
        ));
    }
    if count > 1 && !replace_all {
        return Err(AppError::msg(format!(
            "oldString matches {count} places — add surrounding context to make it unique, or set replace_all:true"
        )));
    }
    let updated = if replace_all {
        text.replace(&old_str, &new_str)
    } else {
        text.replacen(&old_str, &new_str, 1)
    };
    std::fs::write(&abs, &updated)?;
    if ctx.depth > 0 {
        ctx.written.lock().record(&abs, updated.as_bytes());
    }
    let replaced = if replace_all { count } else { 1 };
    Ok(format!(
        "Edited {}: replaced {} occurrence{} ({} → {} chars)",
        rel,
        replaced,
        if replaced > 1 { "s" } else { "" },
        text.chars().count(),
        updated.chars().count()
    ))
}

// ---------------------------------------------------------------------
// TOOL: file_grep
// ---------------------------------------------------------------------
fn tool_file_grep(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let pattern = arg_str(args, "pattern");
    let include = arg_str(args, "include");
    let re = Regex::new(&format!("(?i){pattern}")).map_err(|e| AppError::msg(e.to_string()))?;

    let mut hits: Vec<String> = Vec::new();
    let mut truncated = false;

    for entry in walkdir::WalkDir::new(&ctx.root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            // ข้ามโฟลเดอร์ระบบ/dependency/build output + โฟลเดอร์ที่ซ่อน
            !(e.file_type().is_dir()
                && (PROJECT_SKIP_DIRS.contains(&name.as_str()) || name.starts_with('.')))
        })
    {
        if hits.len() >= 60 {
            truncated = true;
            break;
        }
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !include.is_empty() && !glob_match(&include, &name) {
            continue;
        }
        if !is_project_text_file(Path::new(&name)) {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(&ctx.root)
            .unwrap_or(entry.path())
            .to_string_lossy()
            .replace('\\', "/");
        // ข้ามไฟล์ที่ถูกป้องกัน (ไฟล์ลับ/ไฟล์ระบบ) — เทียบ safeProjectPath ใน JS
        if safe_project_path(&rel, &ctx.root).is_err() {
            continue;
        }
        let content = match std::fs::read_to_string(entry.path()) {
            Ok(c) => c,
            Err(_) => continue,
        };
        for (i, line) in content.lines().enumerate() {
            if re.is_match(line) {
                hits.push(format!("{rel}:{}: {}", i + 1, truncate(line.trim(), 200)));
                if hits.len() >= 60 {
                    truncated = true;
                    break;
                }
            }
        }
    }

    if hits.is_empty() {
        return Ok(format!("No matches for /{pattern}/"));
    }
    Ok(format!(
        "### GREP /{pattern}/ ({} hits{})\n{}",
        hits.len(),
        if truncated { ", truncated" } else { "" },
        hits.join("\n")
    ))
}

/// glob แบบง่าย: * = ไม่ข้ามจุด, ** = ข้ามได้
/// เทียบ JS: escape [.+^${}()|[\]\\] แล้วแทน ** → ␀, * → [^.]*, ␀ → .+
fn glob_match(pattern: &str, name: &str) -> bool {
    let mut escaped = String::with_capacity(pattern.len() + 8);
    for ch in pattern.chars() {
        if matches!(
            ch,
            '.' | '+' | '^' | '$' | '{' | '}' | '(' | ')' | '|' | '[' | ']' | '\\'
        ) {
            escaped.push('\\');
        }
        escaped.push(ch);
    }
    let body = escaped
        .replace("**", "\u{2400}")
        .replace('*', "[^.]*")
        .replace('\u{2400}', ".+");
    Regex::new(&format!("(?i)^{body}$"))
        .map(|r| r.is_match(name))
        .unwrap_or(false)
}

// ---------------------------------------------------------------------
// TOOL: run_command (admin only) — รันใน Docker sandbox เสมอ
// ---------------------------------------------------------------------
async fn tool_run_command(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let cmd = arg_str(args, "command");
    if cmd.trim().is_empty() {
        return Err(AppError::msg("command required"));
    }
    if cmd.chars().count() > 12_000 {
        return Err(AppError::msg("command too long (max 12000 chars)"));
    }
    if DANGER_RE.is_match(&cmd) {
        return Err(AppError::msg("Blocked: potentially destructive command"));
    }

    // timeout: ค่าเริ่มต้น 120000ms · ต่ำสุด 2000 · สูงสุด 600000 (เทียบ JS)
    let timeout_ms = args
        .get("timeoutMs")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(120_000.0)
        .clamp(2_000.0, 600_000.0) as u64;

    let scratch = match args.get("scratch") {
        None => false,
        Some(value) => value.as_bool().ok_or_else(||AppError::msg("scratch must be boolean"))?,
    };
    let outcome = crate::agent::sandbox::run_in_sandbox(
        &ctx.root,
        &cmd,
        scratch,
        Duration::from_millis(timeout_ms),
        &ctx.signal,
    )
    .await?;

    // ยกเลิก / หมดเวลา → คืนข้อความเดียวกับ JS (ไม่ยิง onRun)
    if outcome.cancelled {
        return Ok("Error: sandbox command cancelled".to_string());
    }
    if outcome.timed_out {
        return Ok(format!(
            "Error: sandbox command timed out after {}s",
            timeout_ms / 1000
        ));
    }

    let safe_cmd = scrub_secrets(&cmd);
    let out = &outcome.stdout;
    let err = &outcome.stderr;
    let diagnostic = if crate::agent::sandbox::is_docker_unavailable(err) {
        "\nDocker Engine ใช้งานไม่ได้สำหรับ server นี้ — ไม่ได้สลับไปรันคำสั่งบน host"
    } else {
        ""
    };
    let mut result = format!(
        "### SANDBOX RUN ({}, network={}): {safe_cmd}\nexit {}\n",
        outcome.image, outcome.network, outcome.code
    );
    if !out.is_empty() {
        result.push_str(&format!("--- stdout ---\n{out}"));
    }
    if !err.is_empty() {
        result.push_str(&format!("--- stderr ---\n{err}"));
    }
    result.push_str(diagnostic);

    if outcome.code != 0 { crate::observe::error("command_exit"); }
    crate::observe::event("command", "exit", if outcome.code == 0 { "ok" } else { "failed" }, outcome.ms, serde_json::json!(outcome.code));
    // A disposable snippet cannot verify edits to files outside the container.
    if scratch {
        result.push_str("\nScratch only: project not mounted. No project verification.");
        return Ok(result.trim().to_string());
    }
    if let Some(sink) = &ctx.on_run {
        let mut text = out.clone();
        if !err.trim().is_empty() {
            text.push_str(&format!("\n[stderr] {}", err.trim()));
        }
        sink(RunResult {
            cmd: safe_cmd,
            code: outcome.code,
            ms: outcome.ms,
            text: truncate(&text, 2000),
        });
    }

    Ok(result.trim().to_string())
}

// ---------------------------------------------------------------------
// TOOL: memory_save / memory_recall
// ---------------------------------------------------------------------
fn tool_memory_save(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let key = arg_str(args, "key").trim().to_lowercase();
    let note = arg_str(args, "note").trim().to_string();
    if key.is_empty() || note.is_empty() {
        return Err(AppError::msg("Both key and note are required"));
    }
    let key: String = key.chars().take(60).collect();
    let note: String = note.chars().take(1000).collect();

    let kind=match arg_str(args,"kind").as_str(){"decision"=>"decision","lesson"=>"lesson",_=>"project"};
    if crate::memory::remember(&ctx.store,&ctx.root,kind,&key,&note)?{return Ok(format!("Saved {kind}: {key}"))}
    let mut list = ctx.store.load_memory_for(&ctx.root);
    list.retain(|m| m.key != key);
    list.push(MemoryEntry {
        key: key.clone(),
        note,
    });
    if list.len() > 50 {
        list.drain(0..list.len() - 50);
    }
    ctx.store.save_memory_for(&ctx.root, &list)?;
    Ok(format!(
        "Saved memory \"{key}\" ({} notes total)",
        list.len()
    ))
}

fn tool_memory_recall(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let q = arg_str(args, "query").trim().to_lowercase();
    if q.is_empty() {
        return Err(AppError::msg("query required"));
    }
    let words: Vec<&str> = q.split_whitespace().filter(|w| !w.is_empty()).collect();
    if let Some(text)=crate::memory::recall(&ctx.store,&ctx.root,&q)?{return Ok(text)}
    let all = ctx.store.load_memory_for(&ctx.root);
    let hits: Vec<&MemoryEntry> = all
        .iter()
        .filter(|m| {
            let key = m.key.to_lowercase();
            let note = m.note.to_lowercase();
            words.iter().any(|w| key.contains(w) || note.contains(w))
        })
        .collect();
    if hits.is_empty() {
        return Ok(format!("No memory matches \"{q}\"."));
    }
    Ok(format!(
        "### MEMORY MATCHES\n{}",
        hits.iter()
            .map(|m| format!("- [{}] {}", m.key, m.note))
            .collect::<Vec<_>>()
            .join("\n")
    ))
}

// ---------------------------------------------------------------------
// TOOL: save_plan / plan_done
// ---------------------------------------------------------------------
fn tool_save_plan(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let title = arg_str(args, "title");
    let steps_raw = args
        .get("steps")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let steps: Vec<PlanStep> = steps_raw
        .iter()
        .filter_map(|s| s.as_str())
        .map(|s| PlanStep {
            text: s.trim().to_string(),
            done: false,
        })
        .filter(|s| !s.text.is_empty())
        .take(10)
        .collect();

    if steps.is_empty() {
        return Err(AppError::msg("plan needs at least one step"));
    }

    let plan = PlanFile {
        id: format!("p-{:x}", crate::agent::playbook::now_ms()),
        ts: crate::agent::playbook::now_ms(),
        title: title.chars().take(120).collect(),
        steps,
    };
    ctx.store.save_plan(&plan)?;
    if let Some(sink) = &ctx.on_plan {
        sink(plan.clone());
    }
    Ok(format!(
        "Plan \"{}\" saved with {} steps. End now with ONE short message saying the plan is ready and waiting for the user to approve it in the web UI.",
        plan.title,
        plan.steps.len()
    ))
}

fn tool_plan_done(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let n = args.get("step").and_then(|v| v.as_u64()).unwrap_or(0);
    if n == 0 {
        return Err(AppError::msg("step must be 1-based"));
    }
    let mut plan = ctx
        .store
        .load_plan()
        .ok_or_else(|| AppError::msg("No plan found — save_plan first"))?;
    let idx = (n as usize).saturating_sub(1);
    if idx >= plan.steps.len() {
        return Err(AppError::msg(format!(
            "step {n} is out of range (plan has {} steps)",
            plan.steps.len()
        )));
    }
    plan.steps[idx].done = true;
    let text = plan.steps[idx].text.chars().take(80).collect::<String>();
    ctx.store.save_plan(&plan)?;
    if let Some(sink) = &ctx.on_plan {
        sink(plan.clone());
    }
    Ok(format!("✓ step {n} marked done: {text}"))
}

// ---------------------------------------------------------------------
// TOOL: skill_load (progressive disclosure — โหลด skill เต็มตอนถูกเรียก)
// ---------------------------------------------------------------------
fn tool_skill_load(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let name = arg_str(args, "name").trim().to_string();
    if name.is_empty() {
        return Err(AppError::msg("name required"));
    }
    let entry = skills::load_skills(&ctx.store)
        .into_iter()
        .find(|s| s.name == name)
        .ok_or_else(|| {
            let all: Vec<String> = skills::load_skills(&ctx.store)
                .iter()
                .map(|s| s.name.clone())
                .collect();
            AppError::msg(format!(
                "Unknown skill \"{name}\". Available: {}",
                if all.is_empty() {
                    "(none)".to_string()
                } else {
                    all.join(", ")
                }
            ))
        })?;

    // โหลด spec เต็มเข้า tool list ของ run นี้ → โมเดลเรียกใช้ได้ทันที (live-spec injection)
    let spec = skills::skill_spec(&entry);
    ctx.live_specs.lock().push(spec);

    Ok(format!(
        "{}\n\nLoaded — you can now call \"{}\" directly in this run.",
        skills::usage_text(&entry),
        entry.name
    ))
}

// ---------------------------------------------------------------------
// TOOL: tool_create (circuit 2) + custom tool runner
// ---------------------------------------------------------------------
async fn tool_tool_create(args: &Value, ctx: &ToolCtx) -> Result<String> {
    let name = arg_str(args, "name");
    if !crate::agent::tools::valid_tool_name(&name) {
        return Err(AppError::msg(
            "tool name must match /^[a-z][a-z0-9_]{2,29}$/",
        ));
    }
    if built_in_names().iter().any(|n| n == &name) {
        return Err(AppError::msg(format!(
            "\"{name}\" is a built-in tool name — choose another name"
        )));
    }
    let desc: String = WS_RE
        .replace_all(arg_str(args, "description").trim(), " ")
        .chars()
        .take(200)
        .collect();
    let src = args
        .get("code")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if src.trim().is_empty() {
        return Err(AppError::msg("code is required"));
    }
    if src.chars().count() > 10_000 {
        return Err(AppError::msg("code too long (max 10000 chars)"));
    }
    if src.contains(".openrouter_key")
        || src.contains("agent_playbook")
        || src.contains("agent-events")
    {
        return Err(AppError::msg("code must not touch protected files"));
    }
    let schema = match args.get("params") {
        Some(p) if p.get("type").and_then(|v| v.as_str()) == Some("object") => p.clone(),
        _ => json!({ "type": "object", "properties": {} }),
    };

    let tools_dir = ctx.store.tools_dir();
    std::fs::create_dir_all(&tools_dir)?;
    let file = tools_dir.join(format!("{name}.js"));
    std::fs::write(&file, &src)?;

    // ทดสอบจริง 1 ครั้ง: ผ่าน = exit 0 + stdout เป็น JSON ได้เท่านั้น
    let test_args = args.get("test_args").cloned().unwrap_or(json!({}));
    let test = run_tool_process(&file, &test_args, Duration::from_secs(10)).await;

    let reject = |msg: &str, stderr: &str| -> String {
        let _ = std::fs::remove_file(&file);
        format!("{msg}\n{}", truncate(stderr.trim(), 600))
    };

    if test.timed_out {
        return Ok(reject(
            &format!("Tool \"{name}\" FAILED test: timeout after 10s (infinite loop?) — nothing registered"),
            &test.stderr,
        ));
    }
    if test.code != 0 {
        return Ok(reject(
            &format!("Tool \"{name}\" FAILED test: exit code non-zero — nothing registered"),
            &test.stderr,
        ));
    }
    let parsed: Value = match serde_json::from_str(test.stdout.trim()) {
        Ok(v) => v,
        Err(_) => {
            return Ok(reject(
                &format!("Tool \"{name}\" FAILED test: stdout was not valid JSON. Remember the contract: read JSON args from process.argv[2], print ONE JSON object to stdout — nothing registered"),
                &test.stderr,
            ))
        }
    };

    skills::save_skill(
        &ctx.store,
        SkillEntry {
            name: name.clone(),
            description: desc.clone(),
            params: schema.clone(),
            created_at: crate::agent::playbook::now_ms(),
            last_used: crate::agent::playbook::now_ms(),
            calls: 0,
        },
    );

    let spec = json!({
        "type": "function",
        "function": {
            "name": name,
            "description": format!("[custom tool] {desc}"),
            "parameters": schema
        }
    });
    // live-spec injection → ใช้ได้ทันทีใน run เดียวกัน
    ctx.live_specs.lock().push(spec.clone());

    Ok(format!(
        "### REGISTERED TOOL {name}\nTest run output: {}\nIt is now available as an extra function call (persists across runs). Use it when relevant; rebuild it only if you need different behavior.",
        truncate(&parsed.to_string(), 400)
    ))
}

struct ProcOut {
    code: i32,
    stdout: String,
    stderr: String,
    timed_out: bool,
}

async fn run_tool_process(file: &Path, args: &Value, timeout: Duration) -> ProcOut {
    let payload = args.to_string();
    let mut command = tokio::process::Command::new("node");
    command
        .arg(file)
        .arg(&payload)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    match tokio::time::timeout(timeout, command.output()).await {
        Ok(Ok(out)) => ProcOut {
            code: out.status.code().unwrap_or(1),
            stdout: String::from_utf8_lossy(&out.stdout).to_string(),
            stderr: String::from_utf8_lossy(&out.stderr).to_string(),
            timed_out: false,
        },
        Ok(Err(e)) => ProcOut {
            code: 1,
            stdout: String::new(),
            stderr: e.to_string(),
            timed_out: false,
        },
        Err(_) => ProcOut {
            code: -1,
            stdout: String::new(),
            stderr: "timeout".to_string(),
            timed_out: true,
        },
    }
}

async fn run_custom_tool(name: &str, args: &Value, ctx: &ToolCtx) -> Result<String> {
    let file = ctx.store.tools_dir().join(format!("{name}.js"));
    if !file.exists() {
        return Err(AppError::msg(format!(
            "Custom tool \"{name}\" is registered but its file is missing under tools/ — recreate it with tool_create"
        )));
    }
    let out = run_tool_process(&file, args, Duration::from_secs(10)).await;
    skills::bump_usage(&ctx.store, name);
    let mut text = out.stdout;
    if !out.stderr.trim().is_empty() {
        text.push_str(&format!("\n[stderr] {}", out.stderr.trim()));
    }
    Ok(truncate(text.trim(), 8000))
}

// ---------------------------------------------------------------------
// โฟลเดอร์ชั่วคราว (ไม่พึ่ง crate เพิ่ม)
// ---------------------------------------------------------------------
fn tempdir() -> Result<PathBuf> {
    let base = std::env::temp_dir();
    let stamp = format!(
        "agent-eval-{}-{}",
        std::process::id(),
        crate::agent::playbook::now_ms()
    );
    let dir = base.join(stamp);
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeat_warning_appears_after_third_call() {
        let w = repeat_warning("file_read", "reports/index.html", 3);
        assert!(w.contains("file_read"), "{w}");
        assert!(w.contains("reports/index.html"), "{w}");
        assert!(w.contains("Change your approach"), "{w}");
        assert!(repeat_warning("file_read", "reports/index.html", 2).is_empty());
    }

    /// รอบ #13: งบโทเคนลดลง — file_read หน้าเล็กลง + รายการไฟล์ระดับบนเหลือ 20
    #[test]
    fn token_diet_limits_match_js() {
        assert_eq!(FILE_READ_CHARS, 8_000);
        assert_eq!(FILE_READ_CHARS_MAX, 16_000);
        let dir = std::env::temp_dir().join(format!("ta-lre20-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for i in 0..30 {
            std::fs::write(dir.join(format!("f{i:02}.txt")), "x").unwrap();
        }
        let names = list_root_entries(&dir);
        assert_eq!(names.len(), 20, "รายการระดับบนต้องไม่เกิน 20");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn list_root_entries_skips_hidden_and_system_dirs() {
        let dir = std::env::temp_dir().join(format!("ta-lre-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::write(dir.join("a.txt"), "x").unwrap();
        std::fs::write(dir.join(".env"), "SECRET=1").unwrap();
        let names = list_root_entries(&dir);
        assert!(names.contains(&"a.txt".to_string()), "{names:?}");
        assert!(names.contains(&"sub".to_string()), "{names:?}");
        assert!(!names.contains(&"node_modules".to_string()), "{names:?}");
        assert!(!names.contains(&".git".to_string()), "{names:?}");
        assert!(!names.contains(&".env".to_string()), "{names:?}");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// รอบ #16: file_write — main เขียนได้แค่ reports/ · sub เขียนได้เฉพาะใน scope (ไฟล์ใหม่ได้)
    #[test]
    fn write_target_rules_match_js() {
        let root = std::env::temp_dir().join(format!("ta-r16-write-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("reports")).unwrap();

        // main agent (ไม่มี scope) → นอก reports/ ไม่ได้
        let abs_src = root.join("src").join("a.js");
        let err = check_write_target("src/a.js", &abs_src, &root, &None).unwrap_err();
        assert!(
            err.to_string().contains("Writes are only allowed inside reports/"),
            "{err}"
        );
        // main agent → reports/ ได้
        assert!(check_write_target(
            "reports/r.md",
            &root.join("reports").join("r.md"),
            &root,
            &None
        )
        .is_ok());

        // sub-agent → ใน scope ได้ (ไฟล์ยังไม่มีก็เขียนได้)
        let scope = Some(vec!["src/a.js".to_string()]);
        assert!(check_write_target("src/a.js", &abs_src, &root, &scope).is_ok());
        // sub-agent → นอก scope ไม่ได้
        let err2 =
            check_write_target("src/b.js", &root.join("src").join("b.js"), &root, &scope)
                .unwrap_err();
        assert!(
            err2.to_string()
                .contains("scope violation: src/b.js is outside the delegated scope (src/a.js)"),
            "{err2}"
        );
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn strips_html() {
        let html = "<html><head><style>x{}</style></head><body><h1>Title</h1><p>Hello <b>world</b></p><script>bad()</script></body></html>";
        let out = strip_html(html);
        assert!(out.contains("Title"));
        assert!(out.contains("Hello"));
        assert!(!out.contains("bad()"));
        assert!(!out.contains("x{}"));
    }

    #[test]
    fn truncate_marks_cut() {
        let s = "a".repeat(100);
        let out = truncate(&s, 10);
        assert!(out.starts_with("aaaaaaaaaa"));
        assert!(out.contains("truncated"));
    }

    #[test]
    fn glob_matches_like_js() {
        assert!(glob_match("*.js", "server.js"));
        assert!(!glob_match("*.js", "server.ts"));
    }

    #[test]
    fn danger_regex_blocks_destructive() {
        assert!(DANGER_RE.is_match("rm -rf /"));
        assert!(DANGER_RE.is_match("format c:"));
        assert!(!DANGER_RE.is_match("node test.js"));
    }

    #[test]
    fn text_ext_matches_js_set() {
        for f in [
            "a.md", "a.mdx", "a.toml", "a.rs", "a.go", "a.sql", "a.proto", "a.scss", "a.vue",
        ] {
            assert!(is_text_ext(Path::new(f)), "{f} should be text");
        }
        for f in ["a.exe", "a.png", "a.zip", "a"] {
            assert!(!is_text_ext(Path::new(f)), "{f} should not be text");
        }
    }

    #[test]
    fn project_text_file_includes_basenames() {
        assert!(is_project_text_file(Path::new("Dockerfile")));
        assert!(is_project_text_file(Path::new("makefile")));
        assert!(is_project_text_file(Path::new("src/Makefile")));
        assert!(!is_project_text_file(Path::new("a.bin")));
    }

    #[test]
    fn protected_paths_are_blocked() {
        let root = std::env::temp_dir();
        assert!(safe_project_path(".env", &root).is_err());
        assert!(safe_project_path("sub/.env.local", &root).is_err());
        assert!(safe_project_path("node_modules/x.js", &root).is_err());
        assert!(safe_project_path("reports/ok.md", &root).is_ok());
        // ชื่อที่มี .env แต่ไม่ใช่ไฟล์ลับจริง → ผ่าน
        assert!(safe_project_path("environment.md", &root).is_ok());
    }

    #[test]
    fn glob_double_star_crosses_directories() {
        // เทียบ JS: "**/*.js" → ^.+/[^.]*\.js$ (ต้องมี "/" คั่น)
        assert!(glob_match("**/*.js", "src/a.js"));
        assert!(!glob_match("**/*.js", "a.js"));
        assert!(glob_match("*.js", "a.js"));
        assert!(!glob_match("*.js", "a.txt"));
    }

    // ---- file_read แบ่งหน้า (รอบ #12) ----

    #[test]
    fn arg_int_accepts_number_and_string() {
        // โมเดลมักส่ง offset เป็น string ("20000") — ต้องรับได้ทั้งสองแบบ
        let v = json!({ "a": 5, "b": "20000", "c": "x" });
        assert_eq!(arg_int(&v, "a"), Some(5));
        assert_eq!(arg_int(&v, "b"), Some(20000));
        assert_eq!(arg_int(&v, "c"), None);
        assert_eq!(arg_int(&v, "z"), None);
    }

    #[test]
    fn read_slice_pages_through_large_file() {
        let body: String = (0..1000).map(|i| format!("line{i}\n")).collect();
        let total = body.chars().count();
        let out = read_slice(&body, "big.txt", Some(0), Some(100)).expect("read");
        assert!(
            out.contains(&format!("of {total}")),
            "must report total length: {out}"
        );
        assert!(
            out.contains("next offset=100"),
            "must report next offset: {out}"
        );

        let out2 = read_slice(&body, "big.txt", Some(100), Some(100)).expect("read");
        assert!(
            out2.contains(&format!("(chars 100-200 of {total})")),
            "{out2}"
        );
        assert!(
            !out2.contains("line0\n"),
            "must not repeat the head: {out2}"
        );
    }

    #[test]
    fn read_slice_offset_accepts_string_number() {
        let out = read_slice("0123456789", "a.txt", Some(5), None).expect("read");
        assert!(out.contains("(chars 5-10 of 10)"), "{out}");
        assert!(out.contains("end of file"), "{out}");
    }

    #[test]
    fn read_slice_offset_past_end_is_error() {
        let e = read_slice("abc", "a.txt", Some(99), None).unwrap_err();
        assert!(e.to_string().contains("past end of file"), "{e}");
    }

    #[test]
    fn read_slice_limit_is_clamped() {
        let body = "x".repeat(6000);
        let out = read_slice(&body, "big.txt", Some(0), Some(100_000)).expect("read");
        assert!(out.contains("(chars 0-6000 of 6000)"), "{out}");
    }

    #[test]
    fn read_slice_is_utf8_safe() {
        // ตัดกลางตัวอักษรไทยไม่ได้
        let body = "ก".repeat(100);
        let out = read_slice(&body, "a.txt", Some(0), Some(10)).expect("read");
        assert!(out.contains(&"ก".repeat(10)), "{out}");
    }
}

fn page_links(base:&str,html:&str)->Vec<String>{
    let Ok(base)=url::Url::parse(base) else{return vec![]};
    let pattern=regex::Regex::new(r#"(?i)<a\s+[^>]*?\bhref\s*=\s*["']([^"']{1,1024})["']"#).unwrap();
    let mut seen=std::collections::HashSet::new();
    pattern.captures_iter(html).filter_map(|c|base.join(&c[1].replace("&amp;","&")).ok())
        .filter(|u|matches!(u.scheme(),"https"|"http")&&u.username().is_empty()&&u.password().is_none())
        .map(|mut u|{u.set_fragment(None);u.to_string()})
        .filter(|u|seen.insert(u.clone())).take(30).collect()
}

#[test]
fn web_links_resolve_and_deduplicate(){
    assert_eq!(page_links("https://example.org/home",r#"<a href="/docs">A</a><a href='/docs#x'>B</a><a href="javascript:void(0)">X</a>"#),vec!["https://example.org/docs"]);
}
