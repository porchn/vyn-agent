//! ไฟล์ state ทั้งหมด — อ่าน/เขียน JSON แบบเดียวกับเวอร์ชัน Node.js
//!
//! ⚠️ สำคัญ: format ของไฟล์เหล่านี้ "แชร์กันได้" ระหว่างเวอร์ชัน JS กับ Rust
//!    (สลับกลับไปใช้ตัวเดิมได้โดยไม่เสีย state) — เลยห้ามเปลี่ยนชื่อ field
//!
//!    agent_users.json      [{id,name,email,role,salt,hash,orKey,created}]
//!    agent_sessions.json   {sid: {user:{name,email,role}, exp}}
//!    agent_workspaces.json [{id,name,dir,owner?}]
//!    agent_playbook.json   {rules:[{id,tag,rule,usageCount,lastSeen,created}], _cap}
//!    agent_evals.json      [{id,keywords[],check[],usageCount,lastSeen}]
//!    skills/index.json     [{name,description,params,createdAt,lastUsed,calls}]
//!    agent_plan.json       {id,ts,title,steps:[{text,done}]}
//!    .agent_memory.json    [{key,note}]
//!    agent-events.jsonl    append-only, 1 event ต่อบรรทัด

use crate::error::{AppError, Result};
use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

// ---------------------------------------------------------------------
// ผู้ใช้ + session
// ---------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub email: String,
    pub role: String,
    pub salt: String,
    pub hash: String,
    #[serde(default, rename = "orKey")]
    pub or_key: String,
    pub created: u64,
}

impl User {
    pub fn is_admin(&self) -> bool {
        self.role == "admin"
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionUser {
    pub name: String,
    #[serde(default)]
    pub email: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub user: SessionUser,
    pub exp: u64,
}

// ---------------------------------------------------------------------
// workspace
// ---------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub dir: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
}

pub const WS_ROOT_ID: &str = "ws-root";

/// id ของ "โฟลเดอร์เริ่มต้น" — ที่อยู่ของแชทที่ไม่ผูกกับโปรเจกต์ (แชททั่วไป)
/// เป็นโฟลเดอร์จริงใน `<data_dir>/general` ไม่ต้องลงทะเบียนใน agent_workspaces.json
pub const WS_DEFAULT_ID: &str = "ws-default";

// ---------------------------------------------------------------------
// circuit 1 — playbook
// ---------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Rule {
    pub id: String,
    #[serde(default)]
    pub tag: String,
    pub rule: String,
    #[serde(default = "one")]
    pub usage_count: u32,
    pub last_seen: u64,
    #[serde(default)]
    pub created: u64,
}

fn one() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybookFile {
    #[serde(default)]
    pub rules: Vec<Rule>,
    #[serde(default, rename = "_cap")]
    pub cap: Option<usize>,
}

// ---------------------------------------------------------------------
// circuit 3 — evals
// ---------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvalEntry {
    pub id: String,
    pub keywords: Vec<String>,
    pub check: Vec<String>,
    #[serde(default = "one")]
    pub usage_count: u32,
    #[serde(default)]
    pub last_seen: u64,
}

// ---------------------------------------------------------------------
// circuit 2 — skill library
// ---------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillEntry {
    pub name: String,
    pub description: String,
    #[serde(default)]
    pub params: serde_json::Value,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub last_used: u64,
    #[serde(default)]
    pub calls: u32,
}

// ---------------------------------------------------------------------
// plan mode
// ---------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlanStep {
    pub text: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlanFile {
    pub id: String,
    pub ts: u64,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub steps: Vec<PlanStep>,
}

// ---------------------------------------------------------------------
// memory
// ---------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryEntry {
    pub key: String,
    pub note: String,
}

// ---------------------------------------------------------------------
// PROJECT SCOPE (รอบ #13) — state ของแต่ละโปรเจคแยกกัน
// ---------------------------------------------------------------------

/// scope key ของโปรเจคจาก root dir — ต้องตรงกับ scopeKey ใน JS (parity)
/// = ชื่อโฟลเดอร์ (sanitize) + "-" + md5(root)[0..8]
///
/// ⚠️ ใช้ path ดิบ (ไม่ canonicalize) เพื่อให้ Rust/JS ได้ค่าเดียวกัน
pub fn scope_key(root: &Path) -> String {
    let norm = root.to_string_lossy().replace('\\', "/");
    let norm = norm.trim_end_matches('/').to_string();
    let raw = norm.rsplit('/').next().unwrap_or("project").to_lowercase();
    let base: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let base = base.trim_matches('-').to_string();
    let base = if base.is_empty() {
        "project".to_string()
    } else {
        base
    };
    let mut hasher = Md5::new();
    hasher.update(norm.as_bytes());
    let digest = hex::encode(hasher.finalize());
    format!("{base}-{}", &digest[..8])
}

// ---------------------------------------------------------------------
// event log (jsonl)
// ---------------------------------------------------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunEvent {
    #[serde(alias = "runId")]
    pub run_id: String,
    pub ts: u64,
    pub task: String,
    pub steps: u32,
    pub tools: serde_json::Value,
    pub outcome: String,
    #[serde(default)]
    pub errors: Vec<String>,
    #[serde(default)]
    pub tok: u64,
    #[serde(default, rename = "ownTok")]
    pub own_tok: u64,
    #[serde(default, rename = "childTok")]
    pub child_tok: u64,
    #[serde(default, rename = "inputTok")]
    pub input_tok: u64,
    #[serde(default, rename = "outputTok")]
    pub output_tok: u64,
    #[serde(default, rename = "tokenBudget")]
    pub token_budget: u64,
    #[serde(default)]
    pub estimated: bool,
    pub model: String,
}

// ---------------------------------------------------------------------
// ตัวจัดการไฟล์ state — ทุก path ผูกกับ data dir เดียว
// ---------------------------------------------------------------------
#[derive(Debug, Clone)]
pub struct Store {
    local: bool,
    pub dir: PathBuf,
}

// An uninstall removes the MSI-owned pointer, never the user files.
static PROFILE: std::sync::OnceLock<String> = std::sync::OnceLock::new();

pub fn profile() -> &'static str {
    PROFILE.get().map(String::as_str).unwrap_or("portable")
}

#[cfg(windows)]
pub fn init_profile() -> std::io::Result<()> {
    use winreg::{enums::*, RegKey};
    let key = match RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(
        r"Software\Vyn Agent",
        KEY_READ | KEY_WRITE | KEY_WOW64_64KEY,
    ) {
        Ok(k) => k,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    let location: String = key.get_value("Location")?;
    if std::env::current_exe()?.parent() != Some(std::path::Path::new(&location)) {
        return Ok(());
    }
    let mut id: String = key.get_value("Profile")?;
    if id == "new" {
        id = format!("{:032x}", rand::random::<u128>());
        key.set_value("Profile", &id)?;
    }
    if id.len() != 32 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Invalid Vyn profile",
        ));
    }
    let _ = PROFILE.set(id);
    Ok(())
}

impl Store {
    pub fn new(dir: PathBuf) -> Self {
        Store { dir, local: false }
    }
    pub fn local(mut self) -> Self {
        self.local = true;
        self
    }
    pub fn db(&self) -> Result<Option<crate::local::Db>> {
        if self.local {
            Ok(Some(crate::local::Db::connect(&crate::local::path()?)?))
        } else {
            Ok(None)
        }
    }

    fn path(&self, name: &str) -> PathBuf {
        if name == "agent_workspaces.json" {
            return self.dir.join("profiles").join(profile()).join(name);
        }
        self.dir.join(name)
    }

    fn read_json<T: for<'de> Deserialize<'de>>(&self, name: &str) -> Option<T> {
        let raw = std::fs::read_to_string(self.path(name)).ok()?;
        serde_json::from_str(&raw).ok()
    }

    fn write_json<T: Serialize>(&self, name: &str, value: &T) -> Result<()> {
        if let Some(parent) = self.path(name).parent() {
            std::fs::create_dir_all(parent).ok();
        }
        let body = serde_json::to_string_pretty(value)?;
        std::fs::write(self.path(name), body)?;
        Ok(())
    }

    // ---- users ----
    pub fn load_users(&self) -> Vec<User> {
        self.read_json::<Vec<User>>("agent_users.json")
            .unwrap_or_default()
    }

    pub fn save_users(&self, users: &[User]) -> Result<()> {
        self.write_json("agent_users.json", &users)
    }

    // ---- sessions ----
    pub fn load_sessions(&self) -> HashMap<String, Session> {
        self.read_json::<HashMap<String, Session>>("agent_sessions.json")
            .unwrap_or_default()
    }

    pub fn save_sessions(&self, sessions: &HashMap<String, Session>) -> Result<()> {
        self.write_json("agent_sessions.json", sessions)
    }

    // ---- workspaces ----
    pub fn load_workspaces(&self) -> Vec<Workspace> {
        self.try_workspaces().unwrap_or_else(|e| {
            tracing::error!(%e);
            vec![]
        })
    }
    pub fn try_workspaces(&self) -> Result<Vec<Workspace>> {
        let list = if let Some(db) = self.db()? {
            db.projects()?
        } else {
            self.read_json::<Vec<Workspace>>("agent_workspaces.json")
                .unwrap_or_default()
        };
        Ok(list
            .into_iter()
            .filter(|w| w.id != WS_ROOT_ID && w.id != WS_DEFAULT_ID)
            .collect())
    }

    pub fn save_workspaces(&self, list: &[Workspace]) -> Result<()> {
        if let Some(db) = self.db()? {
            return db.save_projects(list);
        }
        self.write_json("agent_workspaces.json", &list)
    }

    // ---- playbook ----
    pub fn load_playbook(&self) -> PlaybookFile {
        self.read_json::<PlaybookFile>("agent_playbook.json")
            .unwrap_or(PlaybookFile {
                rules: Vec::new(),
                cap: Some(50),
            })
    }

    pub fn save_playbook(&self, file: &PlaybookFile) -> Result<()> {
        self.write_json("agent_playbook.json", file)
    }

    // ---- evals ----
    pub fn load_evals(&self) -> Vec<EvalEntry> {
        self.read_json::<Vec<EvalEntry>>("agent_evals.json")
            .unwrap_or_default()
    }

    pub fn save_evals(&self, list: &[EvalEntry]) -> Result<()> {
        self.write_json("agent_evals.json", &list)
    }

    // ---- skills ----
    pub fn load_skills(&self) -> Vec<SkillEntry> {
        self.read_json::<Vec<SkillEntry>>("skills/index.json")
            .unwrap_or_default()
    }

    pub fn save_skills(&self, list: &[SkillEntry]) -> Result<()> {
        self.write_json("skills/index.json", &list)
    }

    // ---- plan ----
    pub fn load_plan(&self) -> Option<PlanFile> {
        self.read_json::<PlanFile>("agent_plan.json")
    }

    pub fn save_plan(&self, plan: &PlanFile) -> Result<()> {
        self.write_json("agent_plan.json", plan)
    }

    // ---- memory ----
    pub fn load_memory(&self) -> Vec<MemoryEntry> {
        self.read_json::<Vec<MemoryEntry>>(".agent_memory.json")
            .unwrap_or_default()
    }

    pub fn save_memory(&self, list: &[MemoryEntry]) -> Result<()> {
        self.write_json(".agent_memory.json", &list)
    }

    // ---- PROJECT SCOPE (รอบ #13) ----
    // memory / playbook / evals / AGENTS.md ของแต่ละโปรเจคแยกกัน
    // → agent ที่อยู่โปรเจค A ไม่เห็น (และไม่เรียนรู้จาก) โปรเจค B

    /// โฟลเดอร์เก็บ state ของโปรเจค (projects/<scope_key>/)
    pub fn scope_dir(&self, root: &Path) -> PathBuf {
        self.dir.join("projects").join(scope_key(root))
    }

    fn scope_path(&self, root: &Path, name: &str) -> PathBuf {
        self.scope_dir(root).join(name)
    }

    fn read_scope_json<T: for<'de> Deserialize<'de>>(&self, root: &Path, name: &str) -> Option<T> {
        let raw = std::fs::read_to_string(self.scope_path(root, name)).ok()?;
        serde_json::from_str(&raw).ok()
    }

    fn write_scope_json<T: Serialize>(&self, root: &Path, name: &str, value: &T) -> Result<()> {
        let p = self.scope_path(root, name);
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent).ok();
        }
        let body = serde_json::to_string_pretty(value)?;
        std::fs::write(p, body)?;
        Ok(())
    }

    /// memory ของโปรเจคนี้ (ไม่มี = ว่าง)
    pub fn load_memory_for(&self, root: &Path) -> Vec<MemoryEntry> {
        self.read_scope_json::<Vec<MemoryEntry>>(root, ".agent_memory.json")
            .unwrap_or_default()
    }

    pub fn save_memory_for(&self, root: &Path, list: &[MemoryEntry]) -> Result<()> {
        self.write_scope_json(root, ".agent_memory.json", &list)
    }

    /// evals ของโปรเจคนี้
    pub fn load_evals_for(&self, root: &Path) -> Vec<EvalEntry> {
        self.read_scope_json::<Vec<EvalEntry>>(root, "agent_evals.json")
            .unwrap_or_default()
    }

    pub fn save_evals_for(&self, root: &Path, list: &[EvalEntry]) -> Result<()> {
        self.write_scope_json(root, "agent_evals.json", &list)
    }

    /// playbook ของโปรเจคนี้ = seed rule (global · provider/web ทั่วไป) + กฎที่เรียนรู้ในโปรเจคนี้
    pub fn load_playbook_for(&self, root: &Path) -> PlaybookFile {
        let seeds: Vec<Rule> = self
            .load_playbook()
            .rules
            .into_iter()
            .filter(|r| r.id.starts_with("seed-"))
            .collect();
        let own = self
            .read_scope_json::<PlaybookFile>(root, "agent_playbook.json")
            .unwrap_or(PlaybookFile {
                rules: Vec::new(),
                cap: Some(50),
            });
        let mut rules = seeds;
        rules.extend(own.rules);
        PlaybookFile {
            rules,
            cap: Some(50),
        }
    }

    /// บันทึกกฎที่เรียนรู้ → ของโปรเจคนี้เท่านั้น (seed rule อยู่ไฟล์ global)
    pub fn save_playbook_rules_for(&self, root: &Path, file: &PlaybookFile) -> Result<()> {
        let own: Vec<Rule> = file
            .rules
            .iter()
            .filter(|r| !r.id.starts_with("seed-"))
            .cloned()
            .collect();
        self.write_scope_json(
            root,
            "agent_playbook.json",
            &PlaybookFile {
                rules: own,
                cap: Some(50),
            },
        )
    }

    /// กฎที่แอปเขียนไว้ของโปรเจคนี้ (ไฟล์ใน scope) — ของแก้ได้ใน UI
    pub fn read_scope_agents_rules(&self, root: &Path) -> Option<String> {
        let raw = std::fs::read_to_string(self.scope_path(root, "AGENTS.md")).ok()?;
        let t: String = raw.trim().chars().take(30_000).collect();
        if t.is_empty() {
            None
        } else {
            Some(t)
        }
    }

    /// กฎของโปรเจคจริง (`<root>/AGENTS.md` — มาตรฐาน Claude Code/Cursor) — อ่านอย่างเดียว
    pub fn read_project_agents_rules(&self, root: &Path) -> Option<String> {
        let raw = std::fs::read_to_string(root.join("AGENTS.md")).ok()?;
        let t: String = raw.trim().chars().take(30_000).collect();
        if t.is_empty() {
            None
        } else {
            Some(t)
        }
    }

    /// กฎของโปรเจค = `<root>/AGENTS.md` (กฎของโปรเจคจริง) + ไฟล์ที่แอปเขียนไว้ใน scope
    pub fn read_agents_rules_for(&self, root: &Path) -> Option<String> {
        let mut parts: Vec<String> = Vec::new();
        for (label, raw) in [
            ("project", self.read_project_agents_rules(root)),
            ("app", self.read_scope_agents_rules(root)),
        ] {
            let Some(t) = raw else { continue };
            parts.push(format!("# {label} rules\n{t}"));
        }
        if parts.is_empty() {
            return None;
        }
        Some(parts.join("\n\n"))
    }

    /// เขียนกฎที่บันทึกในแอป → ของโปรเจคนี้ (ไม่แตะ repo ของผู้ใช้)
    pub fn write_agents_rules_for(&self, root: &Path, content: &str) -> Result<()> {
        let trimmed: String = content.chars().take(30_000).collect();
        let p = self.scope_path(root, "AGENTS.md");
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent).ok();
        }
        std::fs::write(p, trimmed)?;
        Ok(())
    }

    /// ย้าย state แบบ global (เดิม) เข้า scope ของโปรเจค — **ครั้งเดียวทั้งระบบ**
    /// (AGENTS.md เดิม + กฎที่เรียนรู้ไว้ใน playbook เดิม → scope ที่ย้ายครั้งแรก)
    /// จากนั้นไม่มี scope ไหนอ่านไฟล์ global อีก → กฎของโปรเจคเดียวไม่รั่วไปทุกโปรเจค
    /// (ไฟล์เดิมไม่ถูกลบ — ยังกู้คืนได้)
    pub fn migrate_legacy_scope_state(&self, root: &Path) -> bool {
        let projects = self.dir.join("projects");
        let marker = projects.join("_legacy_migrated");
        if marker.exists() {
            return false;
        }
        let mut moved = false;

        // 1) AGENTS.md เดิม (กฎที่ผู้ใช้เขียนไว้ทั้งแอป)
        if let Ok(raw) = std::fs::read_to_string(self.dir.join("AGENTS.md")) {
            if !raw.trim().is_empty() {
                let target = self.scope_path(root, "AGENTS.md");
                if !target.exists() {
                    if let Some(parent) = target.parent() {
                        std::fs::create_dir_all(parent).ok();
                    }
                    if std::fs::write(&target, raw).is_ok() {
                        moved = true;
                    }
                }
            }
        }

        // 2) กฎที่เรียนรู้ไว้ใน playbook เดิม (ไม่ใช่ seed) → scope นี้
        let learned: Vec<Rule> = self
            .load_playbook()
            .rules
            .into_iter()
            .filter(|r| !r.id.starts_with("seed-"))
            .collect();
        if !learned.is_empty() {
            let mut own = self
                .read_scope_json::<PlaybookFile>(root, "agent_playbook.json")
                .unwrap_or(PlaybookFile {
                    rules: Vec::new(),
                    cap: Some(50),
                });
            for r in learned {
                if !own.rules.iter().any(|x| x.id == r.id) {
                    own.rules.push(r);
                }
            }
            if let Some(parent) = self.scope_dir(root).parent() {
                std::fs::create_dir_all(parent).ok();
            }
            if self
                .write_scope_json(root, "agent_playbook.json", &own)
                .is_ok()
            {
                moved = true;
            }
        }

        // 3) memory แบบ global (เดิม) → scope นี้
        let legacy_mem = self.load_memory();
        if !legacy_mem.is_empty() {
            let mut own = self.load_memory_for(root);
            for m in legacy_mem {
                if !own.iter().any(|x| x.key == m.key) {
                    own.push(m);
                }
            }
            if self.save_memory_for(root, &own).is_ok() {
                moved = true;
            }
        }

        // ทำเครื่องหมายว่า migrate แล้ว (ครั้งเดียวทั้งระบบ) → scope อื่นไม่รับ state global อีก
        let _ = std::fs::create_dir_all(&projects);
        let _ = std::fs::write(&marker, scope_key(root));
        moved
    }

    // ---- event log (append-only) ----
    pub fn append_event(&self, ev: &RunEvent) -> Result<()> {
        let line = serde_json::to_string(ev)?;
        use std::io::Write;
        std::fs::create_dir_all(&self.dir)?;
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.path("agent-events.jsonl"))?;
        writeln!(f, "{line}")?;
        Ok(())
    }

    /// อ่าน event log ทั้งหมด (ใช้ทำ summary) — ไม่โหลดเข้า LLM context
    pub fn load_events(&self) -> Vec<RunEvent> {
        let raw = match std::fs::read_to_string(self.path("agent-events.jsonl")) {
            Ok(r) => r,
            Err(_) => return Vec::new(),
        };
        raw.lines()
            .filter(|l| !l.trim().is_empty())
            .filter_map(|l| serde_json::from_str::<RunEvent>(l).ok())
            .collect()
    }

    /// ตัด event log ที่เกิน cap (keep ล่าสุด) — เหมือน JS
    pub fn trim_events(&self, cap: usize) {
        let events = self.load_events();
        if events.len() <= cap {
            return;
        }
        let keep = &events[events.len() - cap..];
        let body: String = keep
            .iter()
            .filter_map(|e| serde_json::to_string(e).ok())
            .map(|l| format!("{l}\n"))
            .collect();
        let _ = std::fs::write(self.path("agent-events.jsonl"), body);
    }

    /// path ของไฟล์ custom tool
    pub fn tools_dir(&self) -> PathBuf {
        self.dir.join("tools")
    }

    /// path ของโฟลเดอร์ reports (file_write เขียนได้ที่นี่เท่านั้น)
    pub fn reports_dir(&self) -> PathBuf {
        self.dir.join("reports")
    }

    /// โฟลเดอร์เก็บไฟล์สำรองของ checkpoint
    pub fn ckpt_dir(&self) -> PathBuf {
        self.dir.join("agent_checkpoints")
    }

    /// โหลดรายการ checkpoint (อาเรย์ — format เดียวกับ JS)
    pub fn load_ckpts(&self) -> Vec<crate::agent::checkpoint::CkptRecord> {
        self.read_json::<Vec<crate::agent::checkpoint::CkptRecord>>("agent_checkpoints.json")
            .unwrap_or_default()
    }

    pub fn save_ckpts(&self, list: &[crate::agent::checkpoint::CkptRecord]) -> Result<()> {
        self.write_json("agent_checkpoints.json", &list)
    }

    /// ไฟล์ AGENTS.md (กฎของผู้ใช้)
    pub fn agents_file(&self) -> PathBuf {
        self.dir.join("AGENTS.md")
    }

    pub fn read_agents_rules(&self) -> Option<String> {
        let raw = std::fs::read_to_string(self.agents_file()).ok()?;
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.chars().take(30_000).collect())
        }
    }

    pub fn write_agents_rules(&self, content: &str) -> Result<()> {
        let trimmed: String = content.chars().take(30_000).collect();
        std::fs::write(self.agents_file(), trimmed)?;
        Ok(())
    }
}

/// หาโฟลเดอร์เก็บ state
/// - `AGENT_DATA_DIR` → ใช้ตามนี้ (เช่นชี้ไปที่โฟลเดอร์โปรเจกต์เพื่อแชร์ state กับเวอร์ชัน JS)
/// - ถ้า cwd มีไฟล์ state รุ่นเก่าอยู่ → ใช้ cwd (แชร์ state ได้ทันที)
/// - มิฉะนั้น → `%APPDATA%/thai-agentic` (พฤติกรรม desktop app ทั่วไป)
pub fn resolve_data_dir() -> PathBuf {
    if let Ok(d) = std::env::var("AGENT_DATA_DIR") {
        if !d.trim().is_empty() {
            return PathBuf::from(d);
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        let legacy = cwd.join("agent_users.json");
        let playbook = cwd.join("agent_playbook.json");
        if legacy.exists() || playbook.exists() {
            return cwd;
        }
    }
    dirs::data_dir()
        .map(|d| d.join("thai-agentic"))
        .unwrap_or_else(|| PathBuf::from("."))
}

/// helper สำหรับคำสั่งที่คืนค่า error เป็น string ให้ฝั่ง UI
pub fn to_ui_error(e: AppError) -> String {
    e.to_string()
}

/// อ่านไฟล์แบบย่อย (สำหรับ preview ใน UI) — จำกัดขนาด
pub fn read_preview(path: &Path, max_bytes: usize) -> Result<String> {
    let meta = std::fs::metadata(path)?;
    if meta.len() > max_bytes as u64 {
        return Err(AppError::msg(format!("ไฟล์ใหญ่เกิน {} KB", max_bytes / 1024)));
    }
    Ok(std::fs::read_to_string(path)?)
}

#[cfg(test)]
mod tests {
    #[test]
    fn new_install_ignores_legacy_project_list_without_erasing_it() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = dir.path().join("agent_workspaces.json");
        let contents = r#"[{"id":"old","name":"prior","dir":"prior","owner":null}]"#;
        std::fs::write(&legacy, contents).unwrap();
        let store = super::Store::new(dir.path().to_owned());
        assert!(store.load_workspaces().is_empty());
        let project =
            crate::workspace::add_workspace(&store, dir.path().to_str().unwrap(), None).unwrap();
        assert_eq!(store.load_workspaces()[0].id, project.id);
        assert_eq!(std::fs::read_to_string(legacy).unwrap(), contents);
    }
    use super::*;

    fn tmp_store(tag: &str) -> (Store, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "ta-scope-{tag}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        (Store::new(dir.clone()), dir)
    }

    #[test]
    fn scope_key_is_stable_and_differs_per_project() {
        let a = scope_key(Path::new("D:/Github/Game-Core-Engine"));
        let b = scope_key(Path::new("D:/Github/Game-Core-Engine"));
        let c = scope_key(Path::new("D:/Github/m-agent"));
        assert_eq!(a, b, "ต้องนิ่ง");
        assert_ne!(a, c, "คนละโปรเจคต้องได้คนละ scope");
        assert!(a.starts_with("game-core-engine-"), "{a}");
        assert_eq!(a.len(), "game-core-engine-".len() + 8, "{a}");
    }

    #[test]
    fn scope_key_normalizes_separators_and_case() {
        let a = scope_key(Path::new("D:/Github/Game-Core-Engine"));
        let b = scope_key(Path::new("D:\\Github\\Game-Core-Engine"));
        assert_eq!(a, b, "เส้นทางคนละแบบต้องได้ scope เดียวกัน: {a} vs {b}");
    }

    #[test]
    fn memory_is_isolated_per_project() {
        let (store, dir) = tmp_store("mem");
        let p1 = dir.join("p1");
        let p2 = dir.join("p2");
        std::fs::create_dir_all(&p1).unwrap();
        std::fs::create_dir_all(&p2).unwrap();

        store
            .save_memory_for(
                &p1,
                &[MemoryEntry {
                    key: "a".into(),
                    note: "ของโปรเจค 1".into(),
                }],
            )
            .unwrap();
        assert_eq!(store.load_memory_for(&p1).len(), 1);
        assert!(
            store.load_memory_for(&p2).is_empty(),
            "โปรเจค 2 ต้องไม่เห็น memory ของโปรเจค 1"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn playbook_keeps_seed_rules_global_and_learned_rules_per_project() {
        let (store, dir) = tmp_store("pb");
        let p1 = dir.join("p1");
        let p2 = dir.join("p2");
        std::fs::create_dir_all(&p1).unwrap();
        std::fs::create_dir_all(&p2).unwrap();
        store
            .save_playbook(&PlaybookFile {
                rules: vec![Rule {
                    id: "seed-402".into(),
                    tag: "web".into(),
                    rule: "seed rule".into(),
                    usage_count: 1,
                    last_seen: 0,
                    created: 0,
                }],
                cap: Some(50),
            })
            .unwrap();

        let learned = PlaybookFile {
            rules: vec![Rule {
                id: "r-learned1".into(),
                tag: "tools".into(),
                rule: "กฎที่เรียนรู้ในโปรเจค 1".into(),
                usage_count: 1,
                last_seen: 0,
                created: 0,
            }],
            cap: Some(50),
        };
        store.save_playbook_rules_for(&p1, &learned).unwrap();

        let v1 = store.load_playbook_for(&p1);
        assert!(
            v1.rules.iter().any(|r| r.id == "seed-402"),
            "seed ต้องอยู่ทุก scope"
        );
        assert!(
            v1.rules.iter().any(|r| r.id == "r-learned1"),
            "{:?}",
            v1.rules
        );

        let v2 = store.load_playbook_for(&p2);
        assert!(
            v2.rules.iter().any(|r| r.id == "seed-402"),
            "seed ต้องอยู่ทุก scope"
        );
        assert!(
            !v2.rules.iter().any(|r| r.id == "r-learned1"),
            "กฎที่เรียนรู้ต้องไม่ข้ามโปรเจค: {:?}",
            v2.rules
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn legacy_memory_moves_to_first_scope_only() {
        let (store, dir) = tmp_store("migmem");
        let p1 = dir.join("p1");
        let p2 = dir.join("p2");
        std::fs::create_dir_all(&p1).unwrap();
        std::fs::create_dir_all(&p2).unwrap();
        store
            .save_memory(&[MemoryEntry {
                key: "old".into(),
                note: "memory เดิม".into(),
            }])
            .unwrap();

        assert!(store.migrate_legacy_scope_state(&p1));
        assert!(!store.migrate_legacy_scope_state(&p2));

        let m1 = store.load_memory_for(&p1);
        assert!(m1.iter().any(|m| m.key == "old"), "{:?}", m1);
        let m2 = store.load_memory_for(&p2);
        assert!(
            !m2.iter().any(|m| m.key == "old"),
            "memory เดิมต้องไม่รั่วไป scope อื่น: {:?}",
            m2
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn agents_rules_are_per_project_and_migrate_once() {
        let (store, dir) = tmp_store("ag");
        let p1 = dir.join("p1");
        let p2 = dir.join("p2");
        std::fs::create_dir_all(&p1).unwrap();
        std::fs::create_dir_all(&p2).unwrap();
        std::fs::write(p1.join("AGENTS.md"), "กฎของโปรเจค 1").unwrap();

        // legacy global AGENTS.md
        std::fs::write(store.dir.join("AGENTS.md"), "กฎแบบ global เดิม").unwrap();

        // migration: ครั้งแรกของระบบได้กฎเดิมมา (แต่ไม่รั่วไป scope อื่น)
        assert!(store.migrate_legacy_scope_state(&p1));
        assert!(!store.migrate_legacy_scope_state(&p2), "ย้ายได้ครั้งเดียวทั้งระบบ");

        let r1 = store.read_agents_rules_for(&p1).expect("rules");
        assert!(r1.contains("กฎของโปรเจค 1"), "{r1}");
        assert!(r1.contains("กฎแบบ global เดิม"), "{r1}");

        let r2 = store.read_agents_rules_for(&p2).unwrap_or_default();
        assert!(
            !r2.contains("กฎแบบ global เดิม"),
            "กฎ global ต้องไม่รั่วไปโปรเจคอื่น: {r2}"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn legacy_learned_rules_move_to_first_scope_only() {
        let (store, dir) = tmp_store("mig");
        let p1 = dir.join("p1");
        let p2 = dir.join("p2");
        std::fs::create_dir_all(&p1).unwrap();
        std::fs::create_dir_all(&p2).unwrap();
        store
            .save_playbook(&PlaybookFile {
                rules: vec![
                    Rule {
                        id: "seed-1".into(),
                        tag: "web".into(),
                        rule: "seed".into(),
                        usage_count: 1,
                        last_seen: 0,
                        created: 0,
                    },
                    Rule {
                        id: "r-old".into(),
                        tag: "tools".into(),
                        rule: "กฎที่เรียนรู้ไว้เดิม".into(),
                        usage_count: 1,
                        last_seen: 0,
                        created: 0,
                    },
                ],
                cap: Some(50),
            })
            .unwrap();

        assert!(store.migrate_legacy_scope_state(&p1));
        assert!(!store.migrate_legacy_scope_state(&p2));

        let v1 = store.load_playbook_for(&p1);
        assert!(v1.rules.iter().any(|r| r.id == "r-old"), "{:?}", v1.rules);
        let v2 = store.load_playbook_for(&p2);
        assert!(
            !v2.rules.iter().any(|r| r.id == "r-old"),
            "กฎที่เรียนรู้เดิมต้องไม่รั่วไป scope อื่น: {:?}",
            v2.rules
        );
        assert!(
            v2.rules.iter().any(|r| r.id == "seed-1"),
            "seed ต้องอยู่ทุก scope"
        );
        std::fs::remove_dir_all(&dir).ok();
    }
}
