//! จองทุก path ของงานพร้อมกันทั้งชุด แชทที่แก้คนละไฟล์ไม่ต้องรอกัน
//! ล็อกมีผลเฉพาะใน process นี้ และคืนอัตโนมัติเมื่อ future ถูกยกเลิก

use super::delegate::{
    Delegated, SubTask, VerifyStatus, MAX_RETRIES, MAX_SCOPE_FILES, MAX_TASKS_PER_ROUND,
};
use super::{exec, AgentEvent, EventSink, RunOptions};
use crate::error::{AppError, Result};
use parking_lot::Mutex;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
use tokio::time::{sleep, Instant};

const WAIT_LIMIT: Duration = Duration::from_secs(30);
static NEXT_TICKET: AtomicU64 = AtomicU64::new(1);
static QUEUE: Mutex<Vec<Entry>> = parking_lot::const_mutex(Vec::new());

/// คืน path สัมพัทธ์แบบเดียวกันสำหรับ scope และคำสั่งเขียน รวม path ที่ยังไม่มีไฟล์
pub(super) fn relative(raw: &str) -> Result<String> {
    let path = raw.replace('\\', "/");
    let invalid = || AppError::msg(format!("invalid scope path: {raw:?}"));
    if path.starts_with('/') || path.trim() != path {
        return Err(invalid());
    }
    let mut parts = Vec::new();
    for part in path.split('/') {
        if part == "." || part.is_empty() {
            continue;
        }
        if part == ".."
            || part.ends_with([' ', '.'])
            || part
                .chars()
                .any(|c| c.is_control() || ":*?\"<>|".contains(c))
        {
            return Err(invalid());
        }
        parts.push(part);
    }
    if parts.is_empty() {
        return Err(invalid());
    }
    Ok(parts.join("/"))
}

pub(super) fn key(path: &Path) -> PathBuf {
    if cfg!(windows) {
        PathBuf::from(path.to_string_lossy().to_lowercase())
    } else {
        path.to_owned()
    }
}

struct Entry {
    ticket: u64,
    owner: String,
    task: String,
    paths: Vec<PathBuf>,
    verifying: bool,
}

/// คิวเรียงตามเวลาจอง เฉพาะงานที่มีไฟล์หรือโฟลเดอร์ทับกันต้องรอกัน
#[derive(Debug)]
pub(super) struct Lease(u64);

impl Lease {
    fn enqueue(root: &Path, owner: &str, task: &str, scope: &[String]) -> Result<Self> {
        let mut paths = Vec::new();
        if !scope.is_empty() {
            let canonical = std::fs::canonicalize(root)?;
            for rel in scope {
                let rel = relative(rel)?;
                exec::safe_project_path(&rel, root)?;
                paths.push(key(&canonical.join(rel)));
            }
        }
        let ticket = NEXT_TICKET.fetch_add(1, Ordering::Relaxed);
        QUEUE.lock().push(Entry {
            ticket,
            paths,
            owner: owner.into(),
            task: task.into(),
            verifying: false,
        });
        Ok(Self(ticket))
    }

    fn available(&self) -> Result<bool> {
        let queue = QUEUE.lock();
        let index = queue
            .iter()
            .position(|entry| entry.ticket == self.0)
            .expect("active ticket");
        let current = &queue[index];
        let mut available = true;
        for earlier in &queue[..index] {
            if !current.paths.iter().any(|a| {
                earlier
                    .paths
                    .iter()
                    .any(|b| a.starts_with(b) || b.starts_with(a))
            }) {
                continue;
            }
            // join_all รอผลทุก tool ใน batch จึงห้ามรอ main ของ batch เดียวกันมา verify
            if earlier.verifying && earlier.owner == current.owner {
                return Err(AppError::msg(format!(
                    "scope busy: ตรวจงาน {} ด้วย task_verify ก่อน แล้วลองอีกครั้ง",
                    earlier.task
                )));
            }
            available = false;
        }
        Ok(available)
    }

    async fn wait(self, signal: &AtomicBool, timeout: Duration) -> Result<Self> {
        let deadline = Instant::now() + timeout;
        loop {
            if signal.load(Ordering::Relaxed) {
                return Err(AppError::msg("scope wait cancelled"));
            }
            if self.available()? {
                return Ok(self);
            }
            let now = Instant::now();
            if now >= deadline {
                return Err(AppError::msg("scope busy: timeout รอไฟล์ ลองใหม่อีกครั้ง"));
            }
            sleep((deadline - now).min(Duration::from_millis(40))).await;
        }
    }

    pub(super) fn main_write(root: &Path, owner: &str, path: &str) -> Result<Self> {
        let lock = Self::enqueue(root, owner, "main", &[path.to_owned()])?;
        if !lock.available()? {
            return Err(AppError::msg("scope busy: ไฟล์มีงานอื่นกำลังแก้ไข"));
        }
        Ok(lock)
    }

    fn verifying(&self) {
        if let Some(entry) = QUEUE.lock().iter_mut().find(|entry| entry.ticket == self.0) {
            entry.verifying = true;
        }
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        QUEUE.lock().retain(|entry| entry.ticket != self.0);
    }
}

pub(super) fn log(emit: &EventSink, id: &str, status: VerifyStatus) {
    emit(AgentEvent::Log(format!(
        "🧩 task {id} · {}",
        status.label()
    )));
}

/// ปล่อยงานที่รอ verify แม้จบรอบเพราะ abort, maxSteps หรือ error
pub(super) struct RunCleanup<'a>(pub &'a RunOptions);

impl Drop for RunCleanup<'_> {
    fn drop(&mut self) {
        for d in self.0.delegated.lock().iter_mut() {
            if d.lease.take().is_some() {
                d.status = VerifyStatus::Escalated;
                log(&self.0.emit, &d.id, d.status);
            }
        }
    }
}

/// จอง ID และนับโควตาก่อนปล่อยให้ future อื่นใน batch เริ่มงาน
pub(super) struct Job<'a> {
    pub task: SubTask,
    opts: &'a RunOptions,
    retry: bool,
    finished: bool,
}

impl<'a> Job<'a> {
    pub fn reserve(opts: &'a RunOptions, args: &Value) -> Result<Self> {
        let mut list = opts.delegated.lock();
        let fallback = (1..)
            .map(|i| format!("d{i}"))
            .find(|id| list.iter().all(|d| &d.id != id))
            .unwrap();
        let mut task = SubTask::from_args(args, &fallback);
        if task.brief.is_empty() {
            return Err(AppError::msg("Missing required argument: brief"));
        }
        if let Some(raw) = args.get("scope") {
            let entries = raw
                .as_array()
                .ok_or_else(|| AppError::msg("invalid scope"))?;
            if entries.len() > MAX_SCOPE_FILES {
                return Err(AppError::msg(format!("scope จำกัด {MAX_SCOPE_FILES} ไฟล์")));
            }
            task.scope = entries
                .iter()
                .map(|v| relative(v.as_str().unwrap_or("")))
                .collect::<Result<_>>()?;
        }
        // Reject invalid input rather than silently truncating the acceptance contract.
        if let Some(raw) = args.get("accept") {
            if raw.as_array().map(Vec::len) != Some(task.accept.len()) {
                return Err(AppError::msg(format!(
                    "accept requires at most {} nonempty strings", super::delegate::MAX_ACCEPT
                )));
            }
        }
        let retry = if let Some(d) = list.iter_mut().find(|d| d.id == task.id) {
            if d.rollback_blocked {
                return Err(AppError::msg(format!(
                    "task {} ย้อนกลับไม่ครบ ห้าม retry",
                    task.id
                )));
            }
            if d.status != VerifyStatus::Reverted || d.retries >= MAX_RETRIES {
                return Err(AppError::msg(format!(
                    "task {} ซ้ำหรือปิดแล้ว ({}): retry ได้เฉพาะหลังย้อนกลับสำเร็จ",
                    d.id,
                    d.status.label()
                )));
            }
            // An omitted retry scope inherits the original grant. Explicit [] stays read-only.
            if args.get("scope").is_none() {
                task.scope.clone_from(&d.scope);
            } else if task.scope.iter().any(|p| !d.scope.contains(p)) {
                return Err(AppError::msg("retry cannot expand its original file scope"));
            }
            for criterion in &d.accept {
                if !task.accept.contains(criterion) {
                    task.accept.push(criterion.clone());
                }
            }
            if task.accept.len() > super::delegate::MAX_ACCEPT {
                return Err(AppError::msg("retry must retain original acceptance criteria within limit"));
            }
            if task.goal.is_empty() {
                task.goal.clone_from(&d.goal);
            }
            d.status = VerifyStatus::Pending;
            true
        } else {
            if list.len() >= MAX_TASKS_PER_ROUND {
                return Err(AppError::msg(format!(
                    "มอบงานย่อยได้ไม่เกิน {MAX_TASKS_PER_ROUND} ชิ้นต่อรอบ"
                )));
            }
            if !task.goal.is_empty() && list.iter().any(|d| d.is_open() && d.goal==task.goal &&
                d.brief==task.brief && d.scope==task.scope && d.accept==task.accept) {
                return Err(AppError::msg("Identical task already active; reuse its result"));
            }
            let mut d = Delegated::new(&task.id, task.accept.clone(), task.scope.clone());
            d.status = VerifyStatus::Pending;
            d.goal.clone_from(&task.goal);
            d.brief.clone_from(&task.brief);
            list.push(d);
            false
        };
        Ok(Self {
            task,
            opts,
            retry,
            finished: false,
        })
    }

    pub async fn start(&self, root: &Path, owner: &str, emit: &EventSink) -> Result<Lease> {
        log(emit, &self.task.id, VerifyStatus::Pending);
        let lease = Lease::enqueue(root, owner, &self.task.id, &self.task.scope)?
            .wait(&self.opts.signal, WAIT_LIMIT)
            .await?;
        if !self.opts.budget.can_delegate() {
            return Err(AppError::msg("ใช้โทเคนถึง 80% แล้ว งดมอบงานใหม่"));
        }
        self.update(|d| d.status = VerifyStatus::Running);
        log(emit, &self.task.id, VerifyStatus::Running);
        Ok(lease)
    }

    fn update(&self, f: impl FnOnce(&mut Delegated)) {
        let mut list = self.opts.delegated.lock();
        let d = list
            .iter_mut()
            .find(|d| d.id == self.task.id)
            .expect("reserved task");
        f(d);
    }

    pub fn finish(
        &mut self,
        lock: Lease,
        status: VerifyStatus,
        report: &str,
        ckpts: Vec<String>,
        written: super::checkpoint::WrittenFiles,
    ) {
        self.update(|d| {
            d.goal = self.task.goal.clone();
            d.brief = self.task.brief.clone();
            d.scope = self.task.scope.clone();
            d.accept = self.task.accept.clone();
            d.summary = exec::truncate(report, 1200);
            d.checkpoint = ckpts.first().cloned();
            d.ckpt_ids = ckpts;
            d.written = written;
            d.status = status;
            d.retries += u8::from(self.retry);
            if status == VerifyStatus::Verifying {
                lock.verifying();
                d.lease = Some(lock);
            }
        });
        self.finished = true;
    }
}

impl Drop for Job<'_> {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        let mut list = self.opts.delegated.lock();
        let Some(index) = list.iter().position(|d| d.id == self.task.id) else {
            return;
        };
        if list[index].status == VerifyStatus::Running {
            // Worker อาจแก้ไฟล์ไปแล้วก่อนเกิด error จึงไม่อนุญาตให้ retry อัตโนมัติ
            list[index].status = VerifyStatus::Escalated;
            drop(list);
            log(&self.opts.emit, &self.task.id, VerifyStatus::Escalated);
        } else if self.retry {
            list[index].status = VerifyStatus::Reverted;
        } else {
            list.remove(index);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::{delegate::check_scope, task_verify};
    use crate::state::Store;
    use serde_json::json;

    fn job(id: &str, scope: &[&str]) -> Value {
        json!({"id":id,"brief":"test","scope":scope})
    }

    #[test]
    fn retry_preserves_contract_and_cannot_expand_access() {
        let opts = RunOptions::default();
        let mut task = Delegated::new("t", vec!["file:a exists".into()], vec!["a".into()]);
        task.status = VerifyStatus::Reverted;
        opts.delegated.lock().push(task);
        assert!(Job::reserve(&opts, &job("t", &["b"])).is_err());
        assert!(Job::reserve(&opts, &json!({"brief":"b","accept":["a","b","c","d","e"]})).is_err());
        let retry = Job::reserve(&opts, &json!({"id":"t","brief":"fix","accept":["review"]})).unwrap();
        assert_eq!(retry.task.scope, vec!["a"]);
        assert_eq!(retry.task.accept, vec!["review", "file:a exists"]);
        drop(retry);
        assert!(Job::reserve(&opts, &job("t", &[])).unwrap().task.scope.is_empty());
    }

    #[test]
    fn rejects_duplicate_active_goal() {
        let opts = RunOptions::default();
        let _first=Job::reserve(&opts,&json!({"id":"first","goal":"inspect A","brief":"inspect"})).unwrap();
        assert!(Job::reserve(&opts,&json!({"id":"other","goal":"inspect A","brief":"inspect"})).is_err());
        assert!(Job::reserve(&opts,&json!({"id":"third","goal":"inspect B","brief":"inspect"})).is_ok());
    }

    #[test]
    fn validates_scope_and_reserves_id_before_spawn() {
        let opts = RunOptions::default();
        for invalid in [
            "",
            ".",
            "/a",
            r"C:\a",
            "../x",
            r"src\..\file",
            "a:b",
            "a*",
            "dir/x.",
        ] {
            assert!(
                Job::reserve(&opts, &job("a", &[invalid])).is_err(),
                "{invalid:?}"
            );
        }
        assert!(Job::reserve(&opts, &json!({"brief":"x","scope":[null]})).is_err());
        let a = Job::reserve(&opts, &job("a", &[])).unwrap();
        assert!(!check_scope("reports/forbidden.txt", &a.task.scope));
        assert!(Job::reserve(&opts, &job("a", &[])).is_err());
        let jobs: Vec<_> = (0..3)
            .map(|_| Job::reserve(&opts, &job("", &[])).unwrap())
            .collect();
        assert!(Job::reserve(&opts, &job("extra", &[])).is_err());
        drop((jobs, a));
        assert!(opts.delegated.lock().is_empty());
    }

    #[test]
    fn project_and_path_keys_match_both_directions() {
        let dir = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir(root.join("src")).unwrap();
        let guard = Lease::main_write(root, "a", r".\src\deep\new.txt").unwrap();
        assert!(Lease::main_write(root, "b", "src").is_err());
        assert!(Lease::main_write(&root.join("src"), "b", "deep/new.txt").is_err());
        assert!(Lease::main_write(root, "b", "src2").is_ok());
        assert!(Lease::main_write(other.path(), "b", "src").is_ok());
        if cfg!(windows) {
            assert!(Lease::main_write(root, "b", "SRC/DEEP/NEW.TXT").is_err());
        }
        drop(guard);
        let _parent = Lease::main_write(root, "b", "src").unwrap();
        assert!(Lease::main_write(root, "a", "src/deep/new.txt").is_err());
    }

    #[tokio::test]
    async fn queue_waits_for_shared_scope_and_allows_independent_work() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let opts = RunOptions::default();
        let mut a = Job::reserve(&opts, &job("a", &["one", "two"])).unwrap();
        let b = Job::reserve(&opts, &job("b", &["two/file", "three"])).unwrap();
        let lease = a.start(root, "owner", &opts.emit).await.unwrap();
        let release = async {
            sleep(Duration::from_millis(5)).await;
            assert!(Lease::main_write(root, "other", "three").is_err());
            assert!(Lease::main_write(root, "other", "four").is_ok());
            a.finish(lease, VerifyStatus::Passed, "", vec![], Default::default());
        };
        let (next, ()) = tokio::join!(b.start(root, "owner", &opts.emit), release);
        let next = next.unwrap();
        assert!(Lease::main_write(root, "other", "one").is_ok());
        assert!(Lease::main_write(root, "other", "three").is_err());
        drop(next);
        assert!(Lease::main_write(root, "other", "three").is_ok());
    }

    #[tokio::test]
    async fn cancellation_timeout_and_drop_release_waiters() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let blocker = Lease::main_write(root, "other", "src").unwrap();
        let enqueue = || Lease::enqueue(root, "owner", "waiting", &["src/a".into()]).unwrap();
        let signal = AtomicBool::new(false);
        assert!(enqueue()
            .wait(&signal, Duration::ZERO)
            .await
            .unwrap_err()
            .to_string()
            .contains("timeout"));
        let (cancelled, ()) = tokio::join!(enqueue().wait(&signal, WAIT_LIMIT), async {
            signal.store(true, Ordering::Relaxed);
        });
        assert!(cancelled.unwrap_err().to_string().contains("cancelled"));
        signal.store(false, Ordering::Relaxed);
        assert!(tokio::time::timeout(
            Duration::from_millis(3),
            enqueue().wait(&signal, WAIT_LIMIT)
        )
        .await
        .is_err());
        drop(blocker);
        assert!(Lease::main_write(root, "other", "src").is_ok());
    }

    #[tokio::test]
    async fn manual_verify_unblocks_queue_and_rejects_stale_actions() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().join("state"));
        let root = dir.path();
        for result in ["pass", "fail", "escalate"] {
            let opts = RunOptions::default();
            let args = job("a", &["src"]);
            let mut a = Job::reserve(&opts, &args).unwrap();
            let lease = a.start(root, "owner", &opts.emit).await.unwrap();
            let verify =
                |r: &str| task_verify(&json!({"id":"a","result":r,"evidence":["reviewed source"]}), &store, &opts, &opts.emit);
            assert!(verify("pass").starts_with("Error:"));
            a.finish(
                lease,
                VerifyStatus::Verifying,
                "",
                vec![],
                Default::default(),
            );
            assert!(Job::reserve(&opts, &args).is_err());
            let b = Job::reserve(&opts, &job("b", &["src/new.txt"])).unwrap();
            let err = b
                .start(root, "owner", &opts.emit)
                .await
                .unwrap_err()
                .to_string();
            assert!(err.contains("scope busy") && err.contains("task_verify"));
            assert!(Lease::main_write(root, "other", "src").is_err());
            assert!(!verify(result).starts_with("Error:"));
            assert!(Lease::main_write(root, "other", "src").is_ok());
            assert!(verify("pass").starts_with("Error:"));
            assert!(verify("fail").starts_with("Error:"));
            if result == "fail" {
                assert!(Job::reserve(&opts, &args).is_ok());
                assert!(!verify("escalate").starts_with("Error:"));
            }
            assert!(Job::reserve(&opts, &args).is_err());
        }
    }

    #[tokio::test]
    async fn worker_error_and_run_exit_free_leases_without_retry() {
        let dir = tempfile::tempdir().unwrap();
        let opts = RunOptions::default();
        let root = dir.path();
        let args = job("failed", &["src"]);
        {
            let a = Job::reserve(&opts, &args).unwrap();
            let _lease = a.start(root, "owner", &opts.emit).await.unwrap();
            // worker error before finish
        }
        assert_eq!(opts.delegated.lock()[0].status, VerifyStatus::Escalated);
        assert!(Job::reserve(&opts, &args).is_err());
        {
            let _cleanup = RunCleanup(&opts);
            let mut b = Job::reserve(&opts, &job("b", &["src"])).unwrap();
            let lease = b.start(root, "owner", &opts.emit).await.unwrap();
            b.finish(
                lease,
                VerifyStatus::Verifying,
                "",
                vec![],
                Default::default(),
            );
            assert!(Lease::main_write(root, "other", "src").is_err());
        }
        assert!(Lease::main_write(root, "other", "src").is_ok());
    }
}
