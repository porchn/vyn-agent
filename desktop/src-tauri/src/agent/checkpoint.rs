//! CHECKPOINTS — snapshot ก่อนแตะไฟล์ → ดู diff / ย้อนกลับได้
//! (เหมือน /rewind ของ Claude Code — port จาก research-agent.js)
//!
//! ไฟล์: `agent_checkpoints.json` = อาเรย์ของ record (format เดียวกับ JS)
//! ไฟล์สำรอง: `agent_checkpoints/<ckId>/f<N>.bak`

use crate::error::{AppError, Result};
use crate::state::Store;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const CKPT_CAP: usize = 30;
pub const MAX_FILE_BYTES: u64 = 300_000;
pub const MAX_PROJECT_FILES: usize = 120;
pub const DIFF_MAX_LINES: usize = 600;

/// SHA-256 ของข้อมูลที่ sub เขียนสำเร็จครั้งล่าสุดต่อไฟล์ เก็บเฉพาะในหน่วยความจำ
#[derive(Debug, Clone, Default)]
pub struct WrittenFiles(HashMap<PathBuf, [u8; 32]>);

impl WrittenFiles {
    pub fn record(&mut self, path: &Path, bytes: &[u8]) {
        self.0.insert(path.to_owned(), Sha256::digest(bytes).into());
    }

    /// ตรวจทุกไฟล์ก่อนเริ่มคืนค่า เพื่อไม่เขียนทับการแก้ไขที่เกิดหลังงานนี้
    pub fn verify(&self, checkpoint_count: usize) -> Result<()> {
        if self.0.len() > checkpoint_count {
            return Err(AppError::msg("ไม่มี checkpoint ครบทุกไฟล์"));
        }
        for (path, expected) in &self.0 {
            let bytes = std::fs::read(path)
                .map_err(|_| AppError::msg(format!("อ่าน {} ไม่ได้", path.display())))?;
            if <[u8; 32]>::from(Sha256::digest(&bytes)) != *expected {
                return Err(AppError::msg(format!("{} ถูกแก้ไขหลังงานย่อย", path.display())));
            }
        }
        Ok(())
    }
}

/// โฟลเดอร์/ไฟล์ที่ข้าม (เหมือน CKPT_SKIP ใน JS)
const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    "agent_checkpoints",
    "tools",
    "skills",
    "reports",
];
const SKIP_FILES: &[&str] = &[".agent_memory.json", ".openrouter_key", "agent-app.vbs"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CkptFile {
    pub rel: String,
    pub backup: String,
    /// รอบ #16: ไฟล์ยังไม่มีอยู่ตอนถ่าย snapshot (ถูกสร้างใหม่) → diff = บรรทัดที่เพิ่มทั้งหมด · revert = ลบไฟล์
    #[serde(default)]
    pub created: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CkptRecord {
    pub id: String,
    pub ts: u64,
    #[serde(rename = "runId")]
    pub run_id: String,
    pub kind: String,
    pub files: Vec<CkptFile>,
    pub root: String,
}

/// บรรทัด diff (t = same | add | del | mod)
#[derive(Debug, Clone, Serialize)]
pub struct DiffLine {
    pub t: String,
    pub text: String,
}

// ---------------------------------------------------------------------
// ตัวช่วย path
// ---------------------------------------------------------------------
fn is_skipped(rel: &str) -> bool {
    let norm = rel.replace('\\', "/");
    let parts: Vec<&str> = norm.split('/').filter(|s| !s.is_empty()).collect();
    for p in &parts {
        if SKIP_DIRS.contains(p) {
            return true;
        }
        if SKIP_FILES.contains(p) {
            return true;
        }
        // agent_*.json / agent_*.jsonl ที่ระดับ root
        if parts.len() == 1 && p.starts_with("agent_") {
            if let Some(ext) = p.rsplit_once('.') {
                if ext.1 == "json" || ext.1 == "jsonl" {
                    return true;
                }
            }
        }
    }
    false
}

/// ไฟล์ข้อความที่จะสำรอง — ใช้ TEXT_EXT ชุดเดียวกับ JS
fn is_text_file(path: &Path) -> bool {
    crate::agent::exec::is_text_ext(path)
}

// ---------------------------------------------------------------------
// บันทึก / โหลด record
// ---------------------------------------------------------------------
// ใช้ lock เดียวกันสำหรับอ่าน-แก้-เขียน index ของแชทที่รันพร้อมกันในแอป
static ACTIVE_RUNS: parking_lot::Mutex<Vec<String>> = parking_lot::const_mutex(Vec::new());

/// Main ถือ guard จนจบรอบ เพื่อไม่ให้ประวัติเต็มแล้วลบ snapshot ที่ยังต้อง verify
pub struct RunPin {
    store: Store,
    id: String,
}

impl RunPin {
    pub fn new(store: &Store, run_id: &str) -> Self {
        ACTIVE_RUNS.lock().push(run_id.to_owned());
        Self { store: store.clone(), id: run_id.to_owned() }
    }
}

impl Drop for RunPin {
    fn drop(&mut self) {
        let mut active = ACTIVE_RUNS.lock();
        active.retain(|id| id != &self.id);
        let list = self.store.load_ckpts();
        if list.len() > CKPT_CAP {
            let _ = save_history(&self.store, list, &active);
        }
    }
}

pub fn load_ckpts(store: &Store) -> Vec<CkptRecord> {
    let _guard = ACTIVE_RUNS.lock();
    store.load_ckpts()
}

/// เรียกขณะถือ ACTIVE_RUNS เท่านั้น เก็บ 30 รายการล่าสุด + งานที่ยังรอย้อนกลับ
fn save_history(store: &Store, mut list: Vec<CkptRecord>, active: &[String]) -> Result<()> {
    let mut dropped = Vec::new();
    if list.len() > CKPT_CAP {
        for record in list.split_off(CKPT_CAP) {
            if active.contains(&record.run_id) {
                list.push(record);
            } else {
                dropped.push(record.id);
            }
        }
    }
    store.save_ckpts(&list)?;
    for id in dropped {
        let _ = std::fs::remove_dir_all(store.ckpt_dir().join(id));
    }
    Ok(())
}

fn new_id() -> String {
    format!("ck-{:x}-{:016x}", crate::agent::playbook::now_ms(), rand::random::<u64>())
}

/// เก็บสำเนาไฟล์ 1 ไฟล์ — ต้องไม่ทำให้ run พัง
/// `created_ok` = true (รอบ #16) → ถ้าไฟล์ยังไม่มีอยู่ ให้บันทึกว่า "ถูกสร้างใหม่" แทนการข้าม
fn add_backup(store: &Store, abs: &Path, rec: &mut CkptRecord, created_ok: bool) {
    let rel = abs
        .strip_prefix(&rec.root)
        .unwrap_or(abs)
        .to_string_lossy()
        .replace('\\', "/");
    if !abs.exists() {
        if created_ok {
            rec.files.push(CkptFile {
                rel,
                backup: String::new(),
                created: true,
            });
        }
        return;
    }
    let Ok(buf) = std::fs::read(abs) else { return };
    if buf.len() as u64 > MAX_FILE_BYTES {
        return;
    }
    let dir = store.ckpt_dir().join(&rec.id);
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let bk = dir.join(format!("f{}.bak", rec.files.len()));
    if std::fs::write(&bk, &buf).is_err() {
        return;
    }
    rec.files.push(CkptFile {
        rel,
        backup: bk.to_string_lossy().to_string(),
        created: false,
    });
}

// ---------------------------------------------------------------------
// snapshot
// ---------------------------------------------------------------------
/// snapshot ไฟล์เดียว (ก่อน file_edit / file_write)
/// `created_ok` = true → ถ้าไฟล์ยังไม่มีอยู่ ให้บันทึกเป็น "ถูกสร้างใหม่" (รอบ #16)
pub fn snapshot_one(
    store: &Store,
    abs: &Path,
    kind: &str,
    run_id: &str,
    root: &Path,
    created_ok: bool,
) -> Option<CkptRecord> {
    let mut rec = CkptRecord {
        id: new_id(),
        ts: crate::agent::playbook::now_ms(),
        run_id: run_id.to_string(),
        kind: kind.to_string(),
        files: Vec::new(),
        root: root.to_string_lossy().to_string(),
    };
    add_backup(store, abs, &mut rec, created_ok);
    if rec.files.is_empty() {
        None
    } else {
        Some(rec)
    }
}

/// snapshot ทั้งโปรเจกต์ (ก่อน run_command — ไม่รู้ล่วงหน้าคำสั่งจะแก้อะไร)
pub fn snapshot_project(store: &Store, run_id: &str, root: &Path) -> Option<CkptRecord> {
    let mut rec = CkptRecord {
        id: new_id(),
        ts: crate::agent::playbook::now_ms(),
        run_id: run_id.to_string(),
        kind: "run".to_string(),
        files: Vec::new(),
        root: root.to_string_lossy().to_string(),
    };

    for entry in walkdir::WalkDir::new(root)
        .follow_links(false)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            !(e.file_type().is_dir() && SKIP_DIRS.contains(&name.as_str()))
        })
    {
        if rec.files.len() >= MAX_PROJECT_FILES {
            break;
        }
        let Ok(entry) = entry else { continue };
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(root)
            .unwrap_or(entry.path())
            .to_string_lossy()
            .replace('\\', "/");
        if is_skipped(&rel) {
            continue;
        }
        let Ok(md) = entry.metadata() else { continue };
        if md.len() > MAX_FILE_BYTES {
            continue;
        }
        if !is_text_file(entry.path()) {
            continue;
        }
        add_backup(store, entry.path(), &mut rec, false);
    }

    if rec.files.is_empty() {
        None
    } else {
        Some(rec)
    }
}

/// hook ก่อนรัน tool ที่แก้ไฟล์ — error ต้องไม่ทำให้ run พัง
pub fn checkpoint_before(
    store: &Store,
    name: &str,
    args: &serde_json::Value,
    root: &Path,
    run_id: &str,
) -> Option<CkptRecord> {
    if crate::config::checkpoints_off() {
        return None;
    }
    let rec = if (name == "file_edit" || name == "file_write") && args.get("path").is_some() {
        let rel = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let abs = crate::agent::exec::safe_project_path(rel, root).ok()?;
        // รอบ #16: file_write ที่ไฟล์ยังไม่มี = ไฟล์ที่จะถูกสร้างใหม่ → เก็บหลักฐานไว้ด้วย
        snapshot_one(store, &abs, "file", run_id, root, name == "file_write")
    } else if name == "run_command" {
        snapshot_project(store, run_id, root)
    } else {
        None
    }?;

    let active = ACTIVE_RUNS.lock();
    let mut list = store.load_ckpts();
    list.insert(0, rec.clone());
    save_history(store, list, &active).ok()?;
    Some(rec)
}

// ---------------------------------------------------------------------
// diff
// ---------------------------------------------------------------------
/// diff แบบ LCS + ยุบบล็อก "same" ที่ยาวเกิน 6 บรรทัด
pub fn diff_text(a_text: &str, b_text: &str) -> Vec<DiffLine> {
    let a: Vec<&str> = a_text.split('\n').collect();
    let b: Vec<&str> = b_text.split('\n').collect();

    // ไฟล์ใหญ่เกิน → สรุปแบบ coarse (เหมือน JS)
    if a.len() > DIFF_MAX_LINES || b.len() > DIFF_MAX_LINES {
        let mut p = 0usize;
        while p < a.len() && p < b.len() && a[p] == b[p] {
            p += 1;
        }
        let mut s = 0usize;
        while s < a.len().min(b.len()) - p && a[a.len() - 1 - s] == b[b.len() - 1 - s] {
            s += 1;
        }
        return vec![
            DiffLine {
                t: "same".into(),
                text: format!("≈{p} บรรทัดต้นเหมือนกัน"),
            },
            DiffLine {
                t: "mod".into(),
                text: format!(
                    "เปลี่ยน ~{} → {} บรรทัด (ไฟล์ใหญ่เกิน diff แบบละเอียด)",
                    a.len() - p - s,
                    b.len() - p - s
                ),
            },
        ];
    }

    let m = a.len();
    let n = b.len();
    let mut dp = vec![vec![0u16; n + 1]; m + 1];
    for i in (0..m).rev() {
        for j in (0..n).rev() {
            dp[i][j] = if a[i] == b[j] {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }

    let mut out: Vec<DiffLine> = Vec::new();
    let (mut i, mut j) = (0usize, 0usize);
    while i < m && j < n {
        if a[i] == b[j] {
            out.push(DiffLine {
                t: "same".into(),
                text: a[i].to_string(),
            });
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            out.push(DiffLine {
                t: "del".into(),
                text: a[i].to_string(),
            });
            i += 1;
        } else {
            out.push(DiffLine {
                t: "add".into(),
                text: b[j].to_string(),
            });
            j += 1;
        }
    }
    while i < m {
        out.push(DiffLine {
            t: "del".into(),
            text: a[i].to_string(),
        });
        i += 1;
    }
    while j < n {
        out.push(DiffLine {
            t: "add".into(),
            text: b[j].to_string(),
        });
        j += 1;
    }

    // ยุบบล็อก same ที่ยาวเกิน 6 บรรทัด
    let mut c: Vec<DiffLine> = Vec::new();
    let mut k = 0usize;
    while k < out.len() {
        if out[k].t != "same" {
            c.push(out[k].clone());
            k += 1;
            continue;
        }
        let mut e = k;
        while e + 1 < out.len() && out[e + 1].t == "same" {
            e += 1;
        }
        if e - k + 1 > 6 {
            c.push(out[k].clone());
            c.push(out[k + 1].clone());
            c.push(DiffLine {
                t: "same".into(),
                text: format!("… (อีก {} บรรทัดเหมือนเดิม) …", e - k - 3),
            });
            c.push(out[e - 1].clone());
            c.push(out[e].clone());
        } else {
            for x in k..=e {
                c.push(out[x].clone());
            }
        }
        k = e + 1;
    }
    c.truncate(500);
    c
}

/// diff ของ checkpoint หนึ่งรายการ → รายไฟล์
pub fn diff_checkpoint(store: &Store, id: &str) -> Result<Vec<(String, Vec<DiffLine>)>> {
    let rec = load_ckpts(store)
        .into_iter()
        .find(|r| r.id == id)
        .ok_or_else(|| AppError::msg(format!("checkpoint not found: {id}")))?;
    let root = PathBuf::from(&rec.root);

    let mut out = Vec::new();
    for f in &rec.files {
        let before = std::fs::read_to_string(&f.backup).unwrap_or_default();
        let abs = root.join(&f.rel);
        let after = std::fs::read_to_string(&abs).unwrap_or_default();
        out.push((f.rel.clone(), diff_text(&before, &after)));
    }
    Ok(out)
}

/// ย้อนกลับไฟล์ทั้งหมดของ checkpoint
pub fn restore_checkpoint(store: &Store, id: &str) -> Result<Vec<String>> {
    let _guard = ACTIVE_RUNS.lock();
    let rec = store.load_ckpts()
        .into_iter()
        .find(|r| r.id == id)
        .ok_or_else(|| AppError::msg(format!("checkpoint not found: {id}")))?;
    let root = PathBuf::from(&rec.root);

    let mut restored = Vec::new();
    for f in &rec.files {
        let abs = crate::agent::exec::safe_project_path(&f.rel, &root)?;
        // รอบ #16: ไฟล์ที่ถูกสร้างใหม่ (ไม่มีไฟล์สำรอง) → ย้อนกลับ = ลบไฟล์ทิ้ง
        if f.created {
            match std::fs::remove_file(&abs) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
        } else {
            if let Some(parent) = abs.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::copy(&f.backup, &abs)?;
        }
        restored.push(f.rel.clone());
    }
    Ok(restored)
}

/// รอบ #17: ย้อนกลับหลาย checkpoint ของงานย่อยชิ้นเดียว
/// — คืนค่าจากใหม่สุดก่อน และแจ้งข้อผิดพลาดหากคืนค่าไม่ครบ
/// — คืนรายการไฟล์ที่ถูกคืนค่า (ไฟล์ที่ถูกสร้างใหม่จะถูกลบทิ้ง)
pub fn restore_many(store: &Store, ids: &[String]) -> Result<Vec<String>> {
    let mut restored = Vec::new();
    let mut failed = Vec::new();
    for id in ids.iter().rev() {
        match restore_checkpoint(store, id) {
            Ok(files) => {
                for f in files {
                    if !restored.contains(&f) {
                        restored.push(f);
                    }
                }
            }
            Err(e) => failed.push(format!("{id}: {e}")),
        }
    }
    if !failed.is_empty() {
        return Err(AppError::msg(failed.join(", ")));
    }
    Ok(restored)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diff_marks_added_and_removed() {
        let d = diff_text("a\nb\nc", "a\nX\nc");
        assert!(d.iter().any(|l| l.t == "del" && l.text == "b"));
        assert!(d.iter().any(|l| l.t == "add" && l.text == "X"));
        assert!(d.iter().any(|l| l.t == "same" && l.text == "a"));
    }

    #[test]
    fn diff_identical_is_all_same() {
        let d = diff_text("x\ny", "x\ny");
        assert!(d.iter().all(|l| l.t == "same"));
    }

    /// รอบ #16: ไฟล์ที่ถูกสร้างใหม่ → checkpoint ต้องบันทึกว่า created (diff = บรรทัดที่เพิ่ม · revert = ลบไฟล์)
    #[test]
    fn created_file_is_recorded_as_created() {
        let dir = std::env::temp_dir().join(format!("ta-r16-ckpt-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let store = crate::state::Store::new(dir.join("state"));
        let root = dir.join("proj");
        std::fs::create_dir_all(&root).unwrap();

        // ไฟล์ยังไม่มี → ถูกสร้างใหม่ (created = true · ไม่มีไฟล์สำรอง)
        let abs = root.join("src").join("new.js");
        let rec = snapshot_one(&store, &abs, "file", "run-1", &root, true).expect("record");
        assert_eq!(rec.files.len(), 1);
        assert!(rec.files[0].created);
        assert_eq!(rec.files[0].rel, "src/new.js");
        assert!(rec.files[0].backup.is_empty());

        // ไฟล์มีอยู่แล้ว → created = false + มีไฟล์สำรอง
        std::fs::create_dir_all(abs.parent().unwrap()).unwrap();
        std::fs::write(&abs, "x").unwrap();
        let rec2 = snapshot_one(&store, &abs, "file", "run-1", &root, true).expect("record");
        assert!(!rec2.files[0].created);
        assert!(!rec2.files[0].backup.is_empty());

        // ไฟล์ไม่มี และไม่อนุญาตให้สร้าง → ไม่บันทึก
        let gone = root.join("gone.js");
        assert!(snapshot_one(&store, &gone, "file", "run-1", &root, false).is_none());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn skip_rules_match_js() {
        assert!(is_skipped("node_modules/x.js"));
        assert!(is_skipped("agent_users.json"));
        assert!(is_skipped(".openrouter_key"));
        assert!(is_skipped("reports/out.md"));
        assert!(!is_skipped("src/main.rs"));
    }
}
