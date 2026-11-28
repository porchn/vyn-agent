//! Workspace (พื้นที่ทำงาน) + git worktree — port จาก server.js
//!
//! - สมาชิกใช้ได้เฉพาะ workspace ของตัวเอง (หรือใต้โฟลเดอร์ส่วนตัว)
//! - admin เห็น/จัดการทั้งหมด
//! - สร้าง worktree แล้วลงทะเบียนเป็น workspace ให้อัตโนมัติ

use crate::error::{AppError, Result};
use crate::state::{Store, User, Workspace, WS_DEFAULT_ID, WS_ROOT_ID};
use md5::{Digest, Md5};
use std::path::{Path, PathBuf};

/// id ของ workspace จาก path — ต้องตรงกับ JS (md5 ของ path ที่ resolve แล้ว, 8 ตัวแรก)
pub fn ws_id_of(dir: &Path) -> String {
    let resolved = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let mut hasher = Md5::new();
    hasher.update(resolved.to_string_lossy().as_bytes());
    let digest = hasher.finalize();
    let hex = hex::encode(digest);
    format!("ws-{}", &hex[..8])
}

/// โฟลเดอร์รากของ workspace สมาชิก (URL-encoded ชื่อสมาชิก)
pub fn member_ws_root(base: &Path, user_name: &str) -> PathBuf {
    let encoded: String = user_name
        .chars()
        .map(|c| match c {
            'a'..='z' | 'A'..='Z' | '0'..='9' | '-' | '_' | '.' => c.to_string(),
            _ => format!("%{:02X}", c as u32),
        })
        .collect();
    base.join(encoded)
}

/// หา workspace จาก id (ไม่รู้จัก → คืนหลัก)
pub fn find_ws<'a>(list: &'a [Workspace], id: &str) -> Option<&'a Workspace> {
    list.iter()
        .find(|w| w.id == id)
        .or_else(|| list.iter().find(|w| w.id == WS_ROOT_ID))
        .or_else(|| list.first())
}

pub fn workspace_by_id<'a>(list: &'a [Workspace], id: &str) -> Option<&'a Workspace> {
    list.iter().find(|w| w.id == id)
}

/// เข้าถึงได้ไหม (สมาชิกเห็นเฉพาะของตัวเอง, admin เห็นทั้งหมด)
pub fn can_access(ws: Option<&Workspace>, user: Option<&User>, auth_off: bool) -> bool {
    let Some(ws) = ws else { return false };
    if auth_off {
        return true;
    }
    let Some(user) = user else { return false };
    user.role == "admin"
        || ws.id == WS_ROOT_ID
        || ws.owner.is_none()
        || ws.owner.as_deref() == Some(user.name.as_str())
}

/// จัดการได้ไหม (เพิ่ม/ลบ workspace)
pub fn can_manage(ws: Option<&Workspace>, user: Option<&User>, auth_off: bool) -> bool {
    let Some(ws) = ws else { return false };
    if auth_off {
        return true;
    }
    let Some(user) = user else { return false };
    user.role == "admin" || ws.owner.as_deref() == Some(user.name.as_str())
}

/// ตรวจชื่อโฟลเดอร์ที่จะสร้าง — ชั้นเดียว ไม่มีพาท ไม่ใช่ . / ..
pub fn validate_new_dir_name(name: &str) -> Result<()> {
    let n = name.trim();
    if n.is_empty() {
        return Err(AppError::msg("กรอกชื่อโฟลเดอร์"));
    }
    if n.contains('/') || n.contains('\\') || n == "." || n == ".." {
        return Err(AppError::msg("ชื่อโฟลเดอร์ไม่ถูกต้อง (ใช้ชื่อชั้นเดียวเท่านั้น)"));
    }
    Ok(())
}

/// ตรวจพาธสัมพัทธ์ที่ใช้สร้าง/ย้าย — อนุญาตซ้อนกันได้ (a/b/c) แต่ห้ามหลุดราก
///
/// ต่างจาก `validate_new_dir_name` (ชื่อชั้นเดียว) — ตัวนี้ใช้กับ path ที่มีโฟลเดอร์ข้างใน
pub fn validate_rel_path(path: &str) -> Result<()> {
    let p = path.trim();
    if p.is_empty() {
        return Err(AppError::msg("กรอกชื่อโฟลเดอร์"));
    }
    if p.starts_with('/') || p.starts_with('\\') || p.contains(':') {
        return Err(AppError::msg(
            "พาธไม่ถูกต้อง (ใช้พาธสัมพัทธ์ในโปรเจกต์ เช่น src/components)",
        ));
    }
    for seg in p.split(['/', '\\']) {
        if seg.is_empty() {
            return Err(AppError::msg("พาธไม่ถูกต้อง (มีช่วงว่างเกินไป)"));
        }
        if seg == "." || seg == ".." {
            return Err(AppError::msg("พาธไม่ถูกต้อง (ห้ามใช้ . หรือ ..)"));
        }
        if seg.ends_with(' ') || seg.ends_with('.') {
            return Err(AppError::msg("ชื่อไม่ถูกต้อง (ห้ามลงท้ายด้วยจุดหรือช่องว่าง)"));
        }
        if seg.chars().any(|c| "<>:\"|?*".contains(c)) {
            return Err(AppError::msg("ชื่อไม่ถูกต้อง (มีอักขระที่ Windows ไม่อนุญาต)"));
        }
    }
    Ok(())
}

/// โฟลเดอร์เริ่มต้น — ที่อยู่ของแชทที่ไม่ผูกกับโปรเจกต์ (แชททั่วไป)
/// อยู่ใต้ `<data_dir>/general` และถูกสร้างให้อัตโนมัติเมื่อใช้ครั้งแรก
pub fn default_dir(store: &Store) -> PathBuf {
    store.dir.join("general")
}

/// ข้อมูลโปรเจกต์เริ่มต้น (ไม่ถูกลงทะเบียนในไฟล์ — สร้างสดทุกครั้ง)
pub fn default_workspace(store: &Store) -> Workspace {
    let dir = default_dir(store);
    let _ = std::fs::create_dir_all(&dir);
    Workspace {
        id: WS_DEFAULT_ID.to_string(),
        name: "ทั่วไป".to_string(),
        dir: dir.to_string_lossy().to_string(),
        owner: None,
    }
}

/// รายการโปรเจกต์ทั้งหมดที่ฝั่ง UI เห็น = [โฟลเดอร์เริ่มต้น] + registry
pub fn all_workspaces(store: &Store) -> Vec<Workspace> {
    let mut list = vec![default_workspace(store)];
    list.extend(load_workspaces(store));
    list
}

/// โฟลเดอร์เริ่มต้นของ store (ไม่ต้องผ่าน registry)
pub fn ensure_default_dir(store: &Store) -> PathBuf {
    let dir = default_dir(store);
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// โหลด registry (seed ครั้งแรก = โฟลเดอร์ตัวแอป)
pub fn load_workspaces(store: &Store) -> Vec<Workspace> {
    store.load_workspaces()
}

pub fn save_workspaces(store: &Store, list: &[Workspace]) -> Result<()> {
    store.save_workspaces(list)
}

/// เพิ่ม workspace (สูงสุด 20)
pub fn add_workspace(store: &Store, dir: &str, owner: Option<String>) -> Result<Workspace> {
    let path = PathBuf::from(dir);
    if !path.is_dir() {
        return Err(AppError::msg(format!("โฟลเดอร์ไม่มีอยู่: {dir}")));
    }
    let mut list = load_workspaces(store);
    if list.len() >= 20 {
        return Err(AppError::msg("ถึงลิมิต 20 workspace แล้ว"));
    }
    let id = ws_id_of(&path);
    if list.iter().any(|w| w.id == id) {
        return Err(AppError::msg("workspace นี้มีอยู่แล้ว"));
    }
    let ws = Workspace {
        id,
        name: path
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| dir.to_string()),
        dir: path.to_string_lossy().to_string(),
        owner,
    };
    list.push(ws.clone());
    save_workspaces(store, &list)?;
    Ok(ws)
}

pub fn remove_workspace(store: &Store, id: &str) -> Result<()> {
    let mut list = load_workspaces(store);
    if id == WS_ROOT_ID {
        return Err(AppError::msg("ลบ workspace หลักไม่ได้"));
    }
    let before = list.len();
    list.retain(|w| w.id != id);
    if list.len() == before {
        return Err(AppError::msg("ไม่พบ workspace"));
    }
    save_workspaces(store, &list)
}

// ---------------------------------------------------------------------
// git worktree
// ---------------------------------------------------------------------
#[derive(Debug, Clone, serde::Serialize)]
pub struct WorktreeInfo {
    pub path: String,
    pub head: String,
    pub branch: String,
    pub detached: bool,
}

fn find_git() -> Option<String> {
    for g in ["git", r"C:\Program Files\Git\cmd\git.exe"] {
        if which(g) {
            return Some(g.to_string());
        }
    }
    None
}

fn which(name: &str) -> bool {
    if let Ok(path) = std::env::var("PATH") {
        for dir in path.split(';') {
            let cand = Path::new(dir).join(name);
            if cand.is_file() {
                return true;
            }
        }
    }
    false
}

fn run_git(args: &[&str], cwd: &Path) -> Result<(i32, String, String)> {
    let git = find_git().ok_or_else(|| AppError::msg("git is not available on this machine"))?;
    let out = std::process::Command::new(git)
        .args(args)
        .current_dir(cwd)
        .output()
        .map_err(|e| AppError::msg(e.to_string()))?;
    Ok((
        out.status.code().unwrap_or(1),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    ))
}

/// รายการ worktree ของ repo — เทียบ listWorktrees ใน JS
pub fn list_worktrees(dir: &Path) -> Result<Vec<WorktreeInfo>> {
    let (code, out, err) = run_git(&["worktree", "list", "--porcelain"], dir)?;
    if code != 0 {
        if err.to_lowercase().contains("not a git repository") {
            return Err(AppError::msg(
                "โฟลเดอร์นี้ไม่ใช่ git repository — worktree ใช้ได้เฉพาะโปรเจกต์ที่เป็น git",
            ));
        }
        return Err(AppError::msg(
            err.trim().chars().take(300).collect::<String>(),
        ));
    }

    let mut list: Vec<WorktreeInfo> = Vec::new();
    let mut cur: Option<WorktreeInfo> = None;
    for line in out.lines() {
        if let Some(p) = line.strip_prefix("worktree ") {
            if let Some(c) = cur.take() {
                list.push(c);
            }
            cur = Some(WorktreeInfo {
                path: p.to_string(),
                head: String::new(),
                branch: String::new(),
                detached: false,
            });
        } else if let Some(c) = cur.as_mut() {
            if let Some(h) = line.strip_prefix("HEAD ") {
                c.head = h.to_string();
            } else if let Some(b) = line.strip_prefix("branch ") {
                c.branch = b.replace("refs/heads/", "");
            } else if line == "detached" {
                c.detached = true;
            }
        }
    }
    if let Some(c) = cur {
        list.push(c);
    }
    Ok(list)
}

/// สร้าง worktree ใหม่ในโฟลเดอร์ข้างโปรเจกต์
pub fn create_worktree(dir: &Path, target: &Path, branch: &str) -> Result<()> {
    let target_s = target.to_string_lossy().to_string();
    let (code, _out, err) = run_git(&["worktree", "add", "-b", branch, &target_s], dir)?;
    if code != 0 {
        return Err(AppError::msg(
            err.trim().chars().take(300).collect::<String>(),
        ));
    }
    Ok(())
}

/// ลบ worktree
pub fn remove_worktree(dir: &Path, target: &Path) -> Result<()> {
    let target_s = target.to_string_lossy().to_string();
    let (code, _out, err) = run_git(&["worktree", "remove", "--force", &target_s], dir)?;
    if code != 0 {
        return Err(AppError::msg(
            err.trim().chars().take(300).collect::<String>(),
        ));
    }
    Ok(())
}

// ---------------------------------------------------------------------
// ตัวสำรวจไฟล์ (tree / preview)
// ---------------------------------------------------------------------
const TREE_SKIP: &[&str] = &[
    "node_modules",
    ".git",
    "agent_checkpoints",
    ".agent_memory",
    "agent_users",
    "agent_workspaces",
];

/// รายการโฟลเดอร์ยอดชั้นเดียว (lazy-load)
/// — ข้ามไฟล์/โฟลเดอร์ที่ซ่อน (ขึ้นต้นด้วยจุด) + โฟลเดอร์ใน TREE_SKIP (ตรงกับเว็บ)
pub fn list_dir(dir: &Path) -> Result<Vec<(String, bool, u64)>> {
    let mut out: Vec<(String, bool, u64)> = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        if TREE_SKIP.contains(&name.as_str()) {
            continue;
        }
        let md = entry.metadata().ok();
        let is_dir = md.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let size = md.as_ref().map(|m| m.len()).unwrap_or(0);
        out.push((name, is_dir, size));
    }
    out.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::make_user;

    #[test]
    fn ws_id_is_stable_and_prefixed() {
        let id = ws_id_of(Path::new("."));
        assert!(id.starts_with("ws-"));
        assert_eq!(id.len(), 11);
        assert_eq!(id, ws_id_of(Path::new(".")));
    }

    #[test]
    fn member_root_is_encoded() {
        let p = member_ws_root(Path::new("/base"), "a b");
        assert!(p.to_string_lossy().contains("a%20b"));
    }

    #[test]
    fn access_rules_follow_roles() {
        let ws = Workspace {
            id: "ws-x".into(),
            name: "x".into(),
            dir: "/x".into(),
            owner: Some("alice".into()),
        };
        let admin = make_user("admin", "p", "admin", "").unwrap();
        let alice = make_user("alice", "p", "member", "").unwrap();
        let bob = make_user("bob", "p", "member", "").unwrap();
        assert!(can_access(Some(&ws), Some(&admin), false));
        assert!(can_access(Some(&ws), Some(&alice), false));
        assert!(!can_access(Some(&ws), Some(&bob), false));
        assert!(can_access(Some(&ws), None, true));
    }

    #[test]
    fn default_workspace_is_first_and_lives_in_general_dir() {
        let base = std::env::temp_dir().join(format!("ta-ws-default-{}", std::process::id()));
        let store = Store::new(base.clone());
        let list = all_workspaces(&store);
        assert_eq!(list[0].id, WS_DEFAULT_ID);
        assert!(list[0].dir.ends_with("general"));
        // โฟลเดอร์เริ่มต้นถูกสร้างให้อัตโนมัติ
        assert!(default_dir(&store).is_dir());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn new_dir_name_must_be_single_level() {
        assert!(validate_new_dir_name("my-folder").is_ok());
        assert!(validate_new_dir_name("").is_err());
        assert!(validate_new_dir_name("  ").is_err());
        assert!(validate_new_dir_name("a/b").is_err());
        assert!(validate_new_dir_name("a\\b").is_err());
        assert!(validate_new_dir_name("..").is_err());
        assert!(validate_new_dir_name(".").is_err());
    }

    #[test]
    fn rel_path_allows_nesting_but_blocks_escape() {
        // ซ้อนกันได้
        assert!(validate_rel_path("src").is_ok());
        assert!(validate_rel_path("src/components").is_ok());
        assert!(validate_rel_path("a/b/c/d").is_ok());
        assert!(validate_rel_path("src\\components").is_ok());
        // ห้ามหลุดราก / พาธแบบ absolute / ชื่อผิด
        assert!(validate_rel_path("").is_err());
        assert!(validate_rel_path("   ").is_err());
        assert!(validate_rel_path("../evil").is_err());
        assert!(validate_rel_path("a/../../evil").is_err());
        assert!(validate_rel_path("a/../b").is_err());
        assert!(validate_rel_path("/etc").is_err());
        assert!(validate_rel_path("C:\\Windows").is_err());
        assert!(validate_rel_path("a//b").is_err());
        assert!(validate_rel_path("a/./b").is_err());
        assert!(validate_rel_path("name.").is_err());
        assert!(validate_rel_path("na*me").is_err());
    }
}
