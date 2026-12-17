//! มอบงานย่อย (delegation) — main agent แตกงาน → sub-agent ทำ → main ตรวจ → รวม
//!
//! รอบ #15 เฟส 1 — หลักการ:
//! - งานย่อยต้อง **สั้น** (จบใน context เดียว) · **ตรวจได้** (มี accept) · **ไม่ต้องใช้บริบทแชท**
//! - หลักฐานมาจาก diff จริง (checkpoint) ไม่ใช่คำบอกเล่าของโมเดล
//! - ชั้นเครื่องตรวจก่อน → ผ่านแล้วปิดงานอัตโนมัติ (main ไม่เสียโทเคน)
//!
//! ⚠️ parity: คู่กับ helper 4 ตัวใน research-agent.js (parseAccept / checkScope / runMachineCheck / buildReport)

use serde_json::{json, Value};
use std::path::Path;

/// จำนวนงานย่อยสูงสุดต่อครั้งที่ main สั่ง (กันแตกงานเยอะเกิน)
pub const MAX_TASKS_PER_ROUND: usize = 4;
/// จำนวนไฟล์ที่ scope อนุญาตได้ต่องานย่อย
pub const MAX_SCOPE_FILES: usize = 5;
/// จำนวนเกณฑ์ผ่านสูงสุดต่องานย่อย
pub const MAX_ACCEPT: usize = 4;
/// จำนวนครั้งที่สั่งงานย่อยซ้ำได้ (เฟส 1 = 1)
pub const MAX_RETRIES: u8 = 1;

// ---------------------------------------------------------------------
// เกณฑ์ผ่านที่ตรวจได้ด้วยเครื่อง (ชั้นที่ 1 — ไม่กินโทเคนของ main)
// ---------------------------------------------------------------------

/// เกณฑ์ผ่านที่ runtime ตรวจได้เอง — ถ้า parse ไม่ได้ = ให้ main ตัดสินเอง (ชั้นที่ 2)
#[derive(Debug, Clone, PartialEq)]
pub enum AcceptCheck {
    FileExists { path: String },
    FileContains { path: String, text: String },
    FileNotContains { path: String, text: String },
}

/// แปลงข้อความเกณฑ์ผ่าน → เช็คที่ตรวจได้ด้วยเครื่อง
///
/// รูปแบบที่รองรับ:
/// - `file:<path> exists`
/// - `file:<path> contains:<text>`
/// - `file:<path> not-contains:<text>`
///
/// อย่างอื่น → `None` (ให้ main อ่าน diff แล้วตัดสินเอง)
pub fn parse_accept(spec: &str) -> Option<AcceptCheck> {
    let s = spec.trim();
    let rest = s.strip_prefix("file:")?;
    if let Some(p) = rest.strip_suffix(" exists") {
        let p = p.trim();
        if p.is_empty() {
            return None;
        }
        return Some(AcceptCheck::FileExists {
            path: p.to_string(),
        });
    }
    // " not-contains:" ต้องเช็คก่อน " contains:" (แต่ข้อความหลังไม่มี space นำหน้า จึงไม่ชนกัน)
    if let Some(idx) = rest.find(" not-contains:") {
        let path = rest[..idx].trim();
        let text = rest[idx + " not-contains:".len()..].trim();
        if path.is_empty() || text.is_empty() {
            return None;
        }
        return Some(AcceptCheck::FileNotContains {
            path: path.to_string(),
            text: text.to_string(),
        });
    }
    if let Some(idx) = rest.find(" contains:") {
        let path = rest[..idx].trim();
        let text = rest[idx + " contains:".len()..].trim();
        if path.is_empty() || text.is_empty() {
            return None;
        }
        return Some(AcceptCheck::FileContains {
            path: path.to_string(),
            text: text.to_string(),
        });
    }
    None
}

/// ปรับเส้นทางให้เทียบกันได้เดียวกัน (\\ → / · ตัด ./ นำหน้า)
pub fn normalize_rel(p: &str) -> String {
    let s = p.replace('\\', "/");
    let s = s.trim();
    let s = s.strip_prefix("./").unwrap_or(s);
    s.to_string()
}

/// ไฟล์ที่ path นี้อยู่ใน scope ไหม — ใช้กัน sub-agent แตะไฟล์นอกขอบเขต
pub fn check_scope(rel_path: &str, scope: &[String]) -> bool {
    use super::task_manager::{key, relative};
    let Ok(rel) = relative(rel_path) else {
        return false;
    };
    let p = key(Path::new(&rel));
    scope.iter().any(|s| {
        relative(s).is_ok_and(|s| p.starts_with(key(Path::new(&s))))
    })
}

/// ตรวจเกณฑ์ทั้งชุด → (ผ่าน, ไม่ผ่าน) เป็นข้อความเกณฑ์เดิม
pub fn run_machine_check(root: &Path, checks: &[AcceptCheck]) -> (Vec<String>, Vec<String>) {
    let mut passed = Vec::new();
    let mut failed = Vec::new();
    for c in checks {
        let (label, ok) = match c {
            AcceptCheck::FileExists { path } => {
                let ok = super::exec::safe_project_path(path, root).is_ok_and(|p| p.is_file());
                (format!("file:{path} exists"), ok)
            }
            AcceptCheck::FileContains { path, text } => {
                let ok = checked_text(root, path)
                    .map(|s| s.contains(text.as_str()))
                    .unwrap_or(false);
                (format!("file:{path} contains:{text}"), ok)
            }
            AcceptCheck::FileNotContains { path, text } => {
                let ok = checked_text(root, path)
                    .map(|s| !s.contains(text.as_str()))
                    .unwrap_or(false);
                (format!("file:{path} not-contains:{text}"), ok)
            }
        };
        if ok {
            passed.push(label);
        } else {
            failed.push(label);
        }
    }
    (passed, failed)
}

fn checked_text(root: &Path, path: &str) -> Option<String> {
    use std::io::Read;
    let file = std::fs::File::open(super::exec::safe_project_path(path, root).ok()?).ok()?;
    if !file.metadata().ok()?.is_file() { return None; }
    let mut text = String::new();
    file.take(4_194_305).read_to_string(&mut text).ok()?;
    (text.len() <= 4_194_304).then_some(text)
}

#[test]
fn acceptance_cannot_read_parent_files() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let checks = [AcceptCheck::FileExists { path: "../Cargo.toml".into() },
        AcceptCheck::FileNotContains { path: "../Cargo.toml".into(), text: "unlikely-marker".into() }];
    assert_eq!(run_machine_check(&root, &checks).1.len(), 2);
}

// ---------------------------------------------------------------------
// งานย่อย (ชิ้นที่ main สั่ง) + สถานะ
// ---------------------------------------------------------------------

/// งานย่อยที่ main agent สั่งให้ sub-agent ทำ
#[derive(Debug, Clone, Default)]
pub struct SubTask {
    pub id: String,
    pub goal: String,
    pub brief: String,
    pub scope: Vec<String>,
    pub accept: Vec<String>,
}

impl SubTask {
    /// แปลง argument ของ tool `research_subagent` → งานย่อย (ตัดความยาวตาม cap)
    pub fn from_args(args: &Value, fallback_id: &str) -> SubTask {
        let s = |k: &str| {
            args.get(k)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };
        let list = |k: &str, cap: usize| -> Vec<String> {
            args.get(k)
                .and_then(|v| v.as_array())
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str())
                        .map(|x| x.trim().to_string())
                        .filter(|x| !x.is_empty())
                        .take(cap)
                        .collect()
                })
                .unwrap_or_default()
        };
        let id = s("id");
        SubTask {
            id: if id.is_empty() {
                fallback_id.to_string()
            } else {
                id
            },
            goal: s("goal"),
            brief: s("brief"),
            scope: list("scope", MAX_SCOPE_FILES),
            accept: list("accept", MAX_ACCEPT),
        }
    }

    /// เกณฑ์ที่ตรวจได้ด้วยเครื่อง (ส่วนที่ parse ได้)
    pub fn machine_checks(&self) -> Vec<AcceptCheck> {
        self.accept.iter().filter_map(|a| parse_accept(a)).collect()
    }

    /// เกณฑ์ที่ต้องให้ main ตัดสินเอง (ชั้น LLM)
    pub fn semantic_checks(&self) -> Vec<String> {
        self.accept
            .iter()
            .filter(|a| parse_accept(a).is_none())
            .cloned()
            .collect()
    }
}

/// สถานะของงานย่อยหนึ่งชิ้น
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VerifyStatus {
    Pending,
    Running,
    Verifying,
    Passed,
    Reverting,
    Reverted,
    Escalated,
}

impl VerifyStatus {
    pub fn label(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Running => "running",
            Self::Verifying => "verifying",
            Self::Passed => "passed",
            Self::Reverting => "reverting",
            Self::Reverted => "reverted",
            Self::Escalated => "escalated",
        }
    }
}

/// งานย่อยที่มอบหมดใน run นี้ (เก็บใน RunOptions → ใช้ทำ gate)
#[derive(Debug)]
pub struct Delegated {
    pub id: String,
    pub title: String,
    pub goal: String,
    pub brief: String,
    pub accept: Vec<String>,
    pub scope: Vec<String>,
    pub status: VerifyStatus,
    pub retries: u8,
    pub checkpoint: Option<String>,
    /// รอบ #17: checkpoint **ทุกอัน** ของงานนี้ (ใช้ย้อนกลับตอน verify ไม่ผ่าน)
    pub ckpt_ids: Vec<String>,
    pub written: super::checkpoint::WrittenFiles,
    pub rollback_blocked: bool,
    pub(super) lease: Option<super::task_manager::Lease>,
    pub summary: String,
}

impl Delegated {
    pub fn new(id: &str, accept: Vec<String>, scope: Vec<String>) -> Delegated {
        Delegated {
            id: id.to_string(),
            title: String::new(),
            goal: String::new(),
            brief: String::new(),
            accept,
            scope,
            status: VerifyStatus::Verifying,
            retries: 0,
            checkpoint: None,
            ckpt_ids: Vec::new(),
            written: Default::default(),
            rollback_blocked: false,
            lease: None,
            summary: String::new(),
        }
    }

    /// งานที่ยังไม่ถูกปิด → run จะจบไม่ได้จนกว่าจะปิดครบ
    pub fn is_open(&self) -> bool {
        !matches!(self.status, VerifyStatus::Passed | VerifyStatus::Escalated)
    }
}

/// รายงานของงานย่อย (ส่งกลับให้ main) — JSON
pub fn build_report(
    id: &str,
    summary: &str,
    changes: &[String],
    passed: &[String],
    failed: &[String],
    notes: &str,
) -> String {
    json!({
        "id": id,
        "status": if failed.is_empty() { "ok" } else { "failed" },
        "summary": summary,
        "changes": changes,
        "verify": { "passed": passed, "failed": failed },
        "notes": notes,
    })
    .to_string()
}

/// ข้อความ log ตอน main สั่งงานย่อย
pub fn log_delegated(id: &str, scope: &[String], accept: &[String]) -> String {
    format!(
        "🧩 delegated {} · scope=[{}] · accept=[{}]",
        id,
        scope.join(", "),
        accept.join(", ")
    )
}

/// ข้อความ log ตอนชั้นเครื่องตรวจผ่าน (main ไม่ต้องตรวจซ้ำ)
pub fn log_machine_pass(id: &str, passed: &[String]) -> String {
    format!("✅ verify {} ผ่าน (เครื่องตรวจ): {}", id, passed.join(" · "))
}

/// ข้อความ log ตอนชั้นเครื่องตรวจไม่ผ่าน → ต้องให้ main ตัดสิน
pub fn log_machine_fail(id: &str, failed: &[String]) -> String {
    format!(
        "⚠️ verify {} ไม่ผ่าน (เครื่องตรวจ): {} → main ต้องตรวจเอง",
        id,
        failed.join(" · ")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn parses_accept_forms() {
        assert!(matches!(
            parse_accept("file:src/a.rs exists"),
            Some(AcceptCheck::FileExists { .. })
        ));
        assert!(matches!(
            parse_accept("file:src/a.rs contains:fn parse"),
            Some(AcceptCheck::FileContains { .. })
        ));
        assert!(matches!(
            parse_accept("file:src/a.rs not-contains:XXX"),
            Some(AcceptCheck::FileNotContains { .. })
        ));
        // ข้อความธรรมดา → ให้ main ตัดสินเอง
        assert!(parse_accept("งานนี้ดีแล้ว").is_none());
        assert!(parse_accept("file:src/a.rs looks correct").is_none());
        assert!(parse_accept("file: exists").is_none());
    }

    #[test]
    fn parses_accept_values() {
        match parse_accept("file:src/a.rs contains:fn parse").unwrap() {
            AcceptCheck::FileContains { path, text } => {
                assert_eq!(path, "src/a.rs");
                assert_eq!(text, "fn parse");
            }
            _ => panic!("expected FileContains"),
        }
        match parse_accept("file:src/a.rs not-contains:XXX").unwrap() {
            AcceptCheck::FileNotContains { path, text } => {
                assert_eq!(path, "src/a.rs");
                assert_eq!(text, "XXX");
            }
            _ => panic!("expected FileNotContains"),
        }
    }

    #[test]
    fn scope_blocks_other_files() {
        let scope = vec!["src/a.rs".to_string()];
        assert!(check_scope("src/a.rs", &scope));
        assert!(!check_scope("src/b.rs", &scope));
        assert!(!check_scope("../outside.rs", &scope));
        assert!(!check_scope("src/../secret.rs", &scope));
        // โฟลเดอร์ = ใช้เป็น prefix ได้
        let scope2 = vec!["src".to_string()];
        assert!(check_scope("src/deep/a.rs", &scope2));
        // แปลง path ให้เทียบกันได้
        assert!(check_scope(".\\src\\a.rs", &scope));
    }

    #[test]
    fn machine_check_reports_pass_and_fail() {
        let dir = std::env::temp_dir().join("thai-agentic-delegate-test");
        let _ = fs::create_dir_all(&dir);
        fs::write(dir.join("a.rs"), "fn parse() {}\n").unwrap();
        fs::write(dir.join("b.rs"), "no marker here\n").unwrap();

        let checks = vec![
            parse_accept("file:a.rs exists").unwrap(),
            parse_accept("file:a.rs contains:fn parse").unwrap(),
            parse_accept("file:b.rs contains:zzz").unwrap(),
            parse_accept("file:missing.rs exists").unwrap(),
        ];
        let (passed, failed) = run_machine_check(&dir, &checks);
        assert_eq!(passed.len(), 2, "passed={:?}", passed);
        assert_eq!(failed.len(), 2, "failed={:?}", failed);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn subtask_parses_and_caps() {
        let args = json!({
            "id": "t1",
            "goal": "แก้ parser",
            "brief": "ทำ X",
            "scope": ["a.rs", "b.rs", "c.rs", "d.rs", "e.rs", "f.rs"],
            "accept": ["1", "2", "3", "4", "5"]
        });
        let t = SubTask::from_args(&args, "fallback");
        assert_eq!(t.id, "t1");
        assert_eq!(t.goal, "แก้ parser");
        assert_eq!(t.scope.len(), MAX_SCOPE_FILES);
        assert_eq!(t.accept.len(), MAX_ACCEPT);
        // ไม่มี id → ใช้ fallback
        let t2 = SubTask::from_args(&json!({ "brief": "x" }), "d1");
        assert_eq!(t2.id, "d1");
    }

    #[test]
    fn subtask_splits_machine_and_semantic_checks() {
        let t = SubTask {
            id: "t1".into(),
            goal: String::new(),
            brief: String::new(),
            scope: vec![],
            accept: vec![
                "file:a.rs exists".into(),
                "โค้ดอ่านง่าย".into(),
            ],
        };
        assert_eq!(t.machine_checks().len(), 1);
        assert_eq!(t.semantic_checks().len(), 1);
    }

    #[test]
    fn delegated_lifecycle() {
        let mut d = Delegated::new("t1", vec![], vec![]);
        assert_eq!(d.status, VerifyStatus::Verifying);
        assert!(d.is_open());
        d.status = VerifyStatus::Passed;
        assert!(!d.is_open());
        d.status = VerifyStatus::Escalated;
        assert!(!d.is_open());
    }

    #[test]
    fn report_is_json() {
        let r = build_report(
            "t1",
            "แก้แล้ว",
            &["src/a.rs:1-3".to_string()],
            &["file:a.rs exists".to_string()],
            &[],
            "",
        );
        let v: Value = serde_json::from_str(&r).unwrap();
        assert_eq!(v["id"], "t1");
        assert_eq!(v["status"], "ok");
        assert_eq!(v["changes"][0], "src/a.rs:1-3");
    }
}
