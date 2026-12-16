//! Local diagnostics. Never persist prompts, command lines, tool arguments or raw errors here.
use crate::{
    error::{AppError, Result},
    local::{path, Db},
};
use parking_lot::Mutex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    sync::Arc,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

pub fn migrate(db: &Db) -> Result<()> {
    for sql in [
 "CREATE TABLE tasks(id TEXT PRIMARY KEY,chat TEXT NOT NULL,workspace TEXT)",
 "CREATE TABLE runs(id TEXT PRIMARY KEY,task TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,started INTEGER NOT NULL,status TEXT NOT NULL,duration INTEGER)",
 "CREATE INDEX runs_task ON runs(task)",
 "CREATE TABLE run_events(run TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,kind TEXT NOT NULL,data TEXT NOT NULL)",
 "CREATE INDEX events_run ON run_events(run,kind)",
 "CREATE TABLE feedback(run TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,rating INTEGER NOT NULL CHECK(rating IN (-1,1)),updated INTEGER NOT NULL)",
 "PRAGMA user_version=2"
 ]{db.query(sql,&[])?;}
    Ok(())
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn token(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
#[derive(Clone, Default)]
pub struct Trace(Arc<Mutex<Vec<Value>>>);
tokio::task_local! {pub static TRACE:Trace;pub static CHILD:String;}
pub fn event(kind: &'static str, name: &str, status: &'static str, ms: u64, extra: Value) {
    let _=TRACE.try_with(|t|{
 let child=CHILD.try_with(Clone::clone).ok();
 t.0.lock().push(json!({"kind":kind,"name":name,"status":status,"ms":ms,"at":now(),"child":child,"extra":extra}));
 });
}
pub fn error(category: &'static str) {
    event("error", category, "failed", 0, Value::Null)
}
pub fn model(
    body: &Value,
    start: Instant,
    result: &Result<crate::agent::llm::LlmMessage>,
    stopped: bool,
) {
    let usage = result.as_ref().ok().and_then(|m| m.usage);
    let status = if result.is_ok() {
        "ok"
    } else if stopped {
        "stopped"
    } else {
        error("model");
        "failed"
    };
    event(
        "model",
        body["model"].as_str().unwrap_or("default"),
        status,
        start.elapsed().as_millis() as u64,
        json!(usage),
    );
}
fn start(db: &Db, id: &str, task: &str, chat: &str, ws: &str) -> Result<()> {
    db.transaction(|| {
        db.query(
            "INSERT OR IGNORE INTO tasks VALUES(?,?,?)",
            &[task, chat, ws],
        )?;
        db.query(
            "INSERT INTO runs VALUES(?,?,?,'running',NULL)",
            &[id, task, &now().to_string()],
        )?;
        Ok(())
    })
}
fn finish(db: &Db, id: &str, status: &str, ms: u64, trace: Trace) -> Result<()> {
    db.transaction(|| {
        for ev in trace.0.lock().iter() {
            db.query(
                "INSERT INTO run_events VALUES(?,?,?)",
                &[
                    id,
                    ev["kind"].as_str().unwrap_or("unknown"),
                    &ev.to_string(),
                ],
            )?;
        }
        db.query(
            "UPDATE runs SET status=?,duration=? WHERE id=?",
            &[status, &ms.to_string(), id],
        )?;
        Ok(())
    })
}
async fn disk<T: Send + 'static>(
    f: impl FnOnce(&Db) -> Result<T> + Send + 'static,
) -> std::result::Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        path()
            .and_then(|p| f(&Db::connect(&p)?))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
pub async fn observe<F: std::future::Future<Output = Result<String>>>(
    id: &str,
    chat: &str,
    ws: &str,
    task: String,
    signal: &std::sync::atomic::AtomicBool,
    f: F,
) -> Result<String> {
    let (rid, c, w) = (id.to_owned(), chat.to_owned(), ws.to_owned());
    let started = disk(move |db| start(db, &rid, &task, &c, &w)).await;
    let trace = Trace::default();
    let clock = Instant::now();
    let result = TRACE.scope(trace.clone(), f).await;
    let status = if signal.load(std::sync::atomic::Ordering::Relaxed) {
        "stopped"
    } else if result.is_err() {
        "failed"
    } else {
        "completed"
    };
    if status == "failed" {
        TRACE.sync_scope(trace.clone(), || error("run"));
    }
    let ms = clock.elapsed().as_millis() as u64;
    let rid = id.to_owned();
    let saved = match started {
        Ok(()) => disk(move |db| finish(db, &rid, status, ms, trace)).await,
        Err(e) => Err(e),
    };
    if let Err(e) = saved {
        tracing::warn!(%e,"Local run history unavailable");
    }
    result
}
fn rate(db: &Db, id: &str, rating: i32) -> Result<()> {
    match rating {
        0 => {
            db.query("DELETE FROM feedback WHERE run=?", &[id])?;
        }
        -1 | 1 => {
            db.query(
                "INSERT OR REPLACE INTO feedback VALUES(?,?,?)",
                &[id, &rating.to_string(), &now().to_string()],
            )?;
        }
        _ => return Err(AppError::msg("Invalid rating")),
    }
    Ok(())
}
fn read(db: &Db, id: Option<&str>) -> Result<Vec<Value>> {
    db.transaction(|| {
        let ids = match id {
            Some(key) => db.query("SELECT id FROM runs WHERE id=?", &[key])?,
            None => db.query("SELECT id FROM runs ORDER BY rowid DESC LIMIT 20", &[])?,
        };
        let mut out = Vec::new();
        for rid in ids {
            // Only fixed-format values (SHA-256, integer fields and internal status) are delimited.
            let summary = db.query(
                "SELECT task || '|' || started || '|' || status || '|' || COALESCE(duration,0) || '|' || COALESCE(rating,0)
                 FROM runs LEFT JOIN feedback ON feedback.run=runs.id WHERE runs.id=?", &[&rid]
            )?.pop().ok_or_else(|| AppError::msg("Missing run"))?;
            let fields: Vec<_> = summary.split('|').collect();
            if fields.len()!=5 {return Err(AppError::msg("Invalid run metadata"));}
            let events = db.query("SELECT data FROM run_events WHERE run=? ORDER BY rowid", &[&rid])?
                .iter().map(|v|serde_json::from_str(v)).collect::<serde_json::Result<Vec<Value>>>()?;
            out.push(json!({"id":rid,"task":fields[0],"started":fields[1],"status":fields[2],"duration":fields[3],"rating":fields[4],"events":events}));
        }
        Ok(out)
    })
}
#[tauri::command]
pub async fn run_history(id: Option<String>) -> std::result::Result<Vec<Value>, String> {
    disk(move |db| read(db, id.as_deref())).await
}
#[tauri::command]
pub async fn rate_run(id: String, rating: i32) -> std::result::Result<(), String> {
    disk(move |db| rate(db, &id, rating)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migrate_v1_feedback_history_and_delete() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("vyn.db");
        Db::initialize(&file, tmp.path()).unwrap();
        let db = Db::connect(&file).unwrap();
        let data = json!({"theme":"dark","settings":{},"sessions":[{"id":"chat","entries":[{"text":"private message"}]}]});
        db.save(data, 0).unwrap();
        for sql in [
            "DROP TABLE memories",
            "DROP TABLE feedback",
            "DROP TABLE run_events",
            "DROP TABLE runs",
            "DROP TABLE tasks",
            "PRAGMA user_version=1",
        ] {
            db.query(sql, &[]).unwrap();
        }
        drop(db);
        Db::initialize(&file, tmp.path()).unwrap();
        Db::initialize(&file, tmp.path()).unwrap();
        let db = Db::connect(&file).unwrap();
        assert_eq!(
            db.load().unwrap().unwrap()["sessions"][0]["entries"][0]["text"],
            "private message"
        );
        let key = token("private prompt");
        for i in 0..21 {
            let id = format!("r{i}");
            start(&db, &id, &key, "chat", "ws").unwrap();
            let trace = Trace::default();
            TRACE.sync_scope(trace.clone(), || {
                event("tool", "file_read", "ok", 12, Value::Null);
                CHILD.sync_scope("child".into(), || {
                    let reply = crate::agent::llm::LlmMessage {
                        content: "private response".into(),
                        usage: Some(crate::agent::llm::Usage {
                            prompt_tokens: Some(9),
                            completion_tokens: None,
                        }),
                        ..Default::default()
                    };
                    model(
                        &json!({"model":"demo","messages":["private prompt"]}),
                        Instant::now(),
                        &Ok(reply),
                        false,
                    );
                });
                event("subagent", "child", "completed", 10, Value::Null);
                event(
                    "verification",
                    "child",
                    "failed",
                    0,
                    json!({"source":"main"}),
                );
                error("tool");
            });
            finish(&db, &id, "completed", 50, trace).unwrap();
        }
        assert_eq!(db.query("SELECT COUNT(*) FROM tasks", &[]).unwrap(), ["1"]);
        assert!(rate(&db, "missing", 1).is_err());
        assert!(rate(&db, "r20", 7).is_err());
        rate(&db, "r20", 1).unwrap();
        rate(&db, "r20", -1).unwrap();
        let rows = read(&db, None).unwrap();
        assert_eq!(rows.len(), 20);
        assert_eq!(rows[0]["id"], "r20");
        assert_eq!(rows[0]["rating"], "-1");
        assert_eq!(rows[0]["events"][1]["child"], "child");
        assert_eq!(rows[0]["events"][1]["extra"]["prompt_tokens"], 9);
        assert!(rows[0]["events"][1]["extra"]["completion_tokens"].is_null());
        assert_eq!(rows[0]["events"].as_array().unwrap().len(), 5);
        assert!(!json!(rows).to_string().contains("private"));
        rate(&db, "r20", 0).unwrap();
        assert_eq!(read(&db, Some("r20")).unwrap()[0]["rating"], "0");
        rate(&db, "r20", 1).unwrap();
        db.save(json!({"theme":"dark","settings":{},"sessions":[]}), 1)
            .unwrap();
        assert!(read(&db, None).unwrap().is_empty());
        assert!(db
            .query("SELECT run FROM run_events", &[])
            .unwrap()
            .is_empty());
        assert!(db
            .query("SELECT run FROM feedback", &[])
            .unwrap()
            .is_empty());
    }
    #[tokio::test]
    async fn parallel_runs_do_not_mix() {
        let a = Trace::default();
        let b = Trace::default();
        tokio::join!(
            TRACE.scope(a.clone(), async {
                tokio::task::yield_now().await;
                error("a")
            }),
            TRACE.scope(b.clone(), async { error("b") })
        );
        assert_eq!(a.0.lock()[0]["name"], "a");
        assert_eq!(b.0.lock()[0]["name"], "b");
    }
}
