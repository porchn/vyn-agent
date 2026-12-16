//! Portable, versioned logical snapshots. No SQLite ATTACH or SQL supplied by imported files.
use crate::{
    error::{AppError, Result},
    local::{path, Db},
};
use serde_json::{json, Value};
use std::{fs, io::Write, path::Path};
use tauri_plugin_dialog::DialogExt;

type Rows = Vec<Vec<Vec<String>>>;
const TABLES:[(&str,&str,&str,usize);9]=[
 ("SELECT hex(key)||':'||hex(value) FROM settings ORDER BY rowid","DELETE FROM settings","INSERT INTO settings VALUES(?,?)",2),
 ("SELECT hex(id)||':'||hex(data) FROM projects ORDER BY rowid","DELETE FROM projects","INSERT INTO projects VALUES(?,?)",2),
 ("SELECT hex(id)||':'||hex(data) FROM sessions ORDER BY rowid","DELETE FROM sessions","INSERT INTO sessions VALUES(?,?)",2),
 ("SELECT hex(session)||':'||hex(position)||':'||hex(data) FROM messages ORDER BY rowid","DELETE FROM messages","INSERT INTO messages VALUES(?,?,?)",3),
 ("SELECT hex(id)||':'||hex(chat)||':'||hex(workspace) FROM tasks ORDER BY rowid","DELETE FROM tasks","INSERT INTO tasks VALUES(?,?,?)",3),
 ("SELECT hex(id)||':'||hex(task)||':'||hex(started)||':'||hex(status)||':'||hex(duration) FROM runs ORDER BY rowid","DELETE FROM runs","INSERT INTO runs VALUES(?,?,?,?,NULLIF(?,''))",5),
 ("SELECT hex(run)||':'||hex(kind)||':'||hex(data) FROM run_events ORDER BY rowid","DELETE FROM run_events","INSERT INTO run_events VALUES(?,?,?)",3),
 ("SELECT hex(run)||':'||hex(rating)||':'||hex(updated) FROM feedback ORDER BY rowid","DELETE FROM feedback","INSERT INTO feedback VALUES(?,?,?)",3),
 ("SELECT hex(id)||':'||hex(scope)||':'||hex(data) FROM memories ORDER BY rowid","DELETE FROM memories","INSERT INTO memories VALUES(?,?,?)",3),
];
fn invalid() -> AppError {
    AppError::msg("Invalid, incomplete or incompatible Vyn file")
}
fn dump(db: &Db) -> Result<Rows> {
    let mut tables = vec![];
    for (sql, _, _, _) in TABLES {
        let mut table = vec![];
        for row in db.query(sql, &[])? {
            let mut cols = vec![];
            for field in row.split(':') {
                cols.push(
                    String::from_utf8(hex::decode(field).map_err(|_| invalid())?)
                        .map_err(|_| invalid())?,
                );
            }
            table.push(cols);
        }
        tables.push(table)
    }
    Ok(tables)
}
fn pack(rows: &Rows) -> Result<Vec<u8>> {
    let digest = crate::observe::token(&serde_json::to_string(rows)?);
    Ok(serde_json::to_vec(
        &json!({"format":"vyn-backup-3","sha256":digest,"tables":rows}),
    )?)
}
fn unpack(bytes: &[u8]) -> Result<Rows> {
    let mut data: Value = serde_json::from_slice(bytes)?;
    if data["format"] != "vyn-backup-3" {
        return Err(invalid());
    }
    let rows: Rows = serde_json::from_value(data["tables"].take())?;
    if rows.len() != TABLES.len()
        || data["sha256"] != crate::observe::token(&serde_json::to_string(&rows)?)
    {
        return Err(invalid());
    }
    for (i, table) in rows.iter().enumerate() {
        for row in table {
            if row.len() != TABLES[i].3 || row.iter().any(|s| s.contains('\0')) {
                return Err(invalid());
            }
            match i {
                0 => {
                    if !matches!(
                        row[0].as_str(),
                        "theme" | "revision" | "settings" | "base" | "retention"
                    ) && !row[0].starts_with("notes-imported-")
                    {
                        return Err(invalid());
                    }
                }
                1 => {
                    let w: crate::state::Workspace = serde_json::from_str(&row[1])?;
                    if w.id != row[0] || !Path::new(&w.dir).is_absolute() {
                        return Err(invalid());
                    }
                }
                2 => {
                    let v: Value = serde_json::from_str(&row[1])?;
                    if v["id"] != row[0] || !v["title"].is_string() {
                        return Err(invalid());
                    }
                }
                3 | 6 => {
                    let v: Value = serde_json::from_str(&row[2])?;
                    if !v["kind"].is_string() {
                        return Err(invalid());
                    }
                }
                8 => {
                    let _: crate::memory::Note = serde_json::from_str(&row[2])?;
                }
                _ => (),
            }
        }
    }
    Ok(rows)
}
fn restore(db: &Db, rows: &Rows) -> Result<()> {
    let rev = db.revision()?.checked_add(1).ok_or_else(invalid)?;
    for (_, delete, _, _) in TABLES.iter().rev() {
        db.query(delete, &[])?;
    }
    for (table, (_, _, insert, _)) in rows.iter().zip(TABLES) {
        for row in table {
            let args: Vec<_> = row.iter().map(String::as_str).collect();
            db.query(insert, &args)?;
        }
    }
    if !db.query("PRAGMA foreign_key_check", &[])?.is_empty()
        || db.query("PRAGMA quick_check", &[])? != ["ok"]
    {
        return Err(invalid());
    }
    let settings: Value = serde_json::from_str(&db.get("settings")?.ok_or_else(invalid)?)?;
    if !settings.is_object() || !matches!(db.get("theme")?.as_deref(), Some("light" | "dark")) {
        return Err(invalid());
    }
    db.put("revision", &rev.to_string())
}
fn export(db: &Db) -> Result<Vec<u8>> {
    let snapshot = db.load()?.ok_or_else(invalid)?;
    let mut chats = vec![];
    for s in snapshot["sessions"].as_array().ok_or_else(invalid)? {
        let entries: Vec<_> = s["entries"]
            .as_array()
            .ok_or_else(invalid)?
            .iter()
            .filter(|e| matches!(e["kind"].as_str(), Some("user" | "answer")))
            .map(|e| json!({"kind":e["kind"],"text":e["text"],"ts":e["ts"]}))
            .collect();
        if !entries.is_empty() {
            chats.push(json!({"title":s["title"],"entries":entries}));
        }
    }
    Ok(serde_json::to_vec_pretty(
        &json!({"format":"vyn-chats-1","chats":chats}),
    )?)
}
fn import(db: &Db, bytes: &[u8]) -> Result<usize> {
    let data: Value = serde_json::from_slice(bytes)?;
    if data["format"] != "vyn-chats-1" {
        return Err(invalid());
    }
    let chats = data["chats"].as_array().ok_or_else(invalid)?;
    if chats.is_empty() {
        return Err(invalid());
    }
    db.transaction(||{
 let rev=db.revision()?.checked_add(1).ok_or_else(invalid)?;
 for chat in chats{
 let id=format!("import-{:032x}",rand::random::<u128>());
 let entries=chat["entries"].as_array().ok_or_else(invalid)?;
 let title=chat["title"].as_str().ok_or_else(invalid)?;
 let ts=entries.last().and_then(|e|e["ts"].as_i64()).ok_or_else(invalid)?;
 db.query("INSERT INTO sessions VALUES(?,?)",&[&id,&json!({"id":id,"title":title,"ts":ts,"workspaceId":"ws-default"}).to_string()])?;
 for (i,e) in entries.iter().enumerate(){
 if !matches!(e["kind"].as_str(),Some("user"|"answer"))||!e["text"].is_string()||!e["ts"].is_i64(){return Err(invalid())}
 let msg=json!({"kind":e["kind"],"text":e["text"],"ts":e["ts"],"id":format!("{id}-{i}")});
 db.query("INSERT INTO messages VALUES(?,?,?)",&[&id,&i.to_string(),&msg.to_string()])?;
 }
 }
 db.put("revision",&rev.to_string())?;Ok(chats.len())
 })
}
fn days(db: &Db) -> Result<i64> {
    match db.get("retention")?.as_deref() {
        None | Some("0") => Ok(0),
        Some("30") => Ok(30),
        Some("90") => Ok(90),
        Some("365") => Ok(365),
        _ => Err(invalid()),
    }
}
pub fn prune(db: &Db) -> Result<()> {
    let d = days(db)?;
    if d > 0 {
        let cutoff = chrono::Utc::now().timestamp_millis() - d * 86400000;
        db.query(
            "DELETE FROM runs WHERE started<? AND status!='running'",
            &[&cutoff.to_string()],
        )?;
        db.query(
            "DELETE FROM tasks WHERE NOT EXISTS(SELECT 1 FROM runs WHERE task=tasks.id)",
            &[],
        )?;
    }
    Ok(())
}
fn write_new(file: &Path, bytes: &[u8]) -> Result<()> {
    let mut f = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(file)?;
    if let Err(e) = f.write_all(bytes).and_then(|_| f.sync_all()) {
        drop(f);
        let _ = fs::remove_file(file);
        return Err(e.into());
    }
    Ok(())
}
fn manage(app: &tauri::AppHandle, action: &str, retention: Option<i64>) -> Result<Value> {
    let dbfile = path()?;
    let db = Db::connect(&dbfile)?;
    let mut result = String::new();
    match action {
        "status" => (),
        "retention" => db.transaction(|| {
            let d = retention.ok_or_else(invalid)?;
            db.put("retention", &d.to_string())?;
            prune(&db)
        })?,
        "maintain" => {
            if db.query("PRAGMA quick_check", &[])? != ["ok"]
                || !db.query("PRAGMA foreign_key_check", &[])?.is_empty()
            {
                return Err(invalid());
            }
            db.query("VACUUM", &[])?;
            db.query("PRAGMA optimize", &[])?;
            result = "ok".into()
        }
        "backup" | "export" | "restore" | "import" => {
            let backup = matches!(action, "backup" | "restore");
            let ext = if backup { "vynbackup" } else { "json" };
            let picker = app.dialog().file().add_filter("Vyn Agent", &[ext]);
            let save = matches!(action, "backup" | "export");
            let choice = if save {
                picker
                    .set_file_name(format!(
                        "Vyn-{}-{}.{}",
                        action,
                        chrono::Local::now().format("%Y%m%d-%H%M%S"),
                        ext
                    ))
                    .blocking_save_file()
            } else {
                picker.blocking_pick_file()
            };
            let Some(chosen) = choice else {
                return Ok(json!({"cancelled":true}));
            };
            let file = chosen.into_path().map_err(|_| invalid())?;
            if file.extension().and_then(|v| v.to_str()) != Some(ext) {
                return Err(invalid());
            }
            if save {
                let bytes = if backup {
                    db.transaction(|| pack(&dump(&db)?))?
                } else {
                    export(&db)?
                };
                write_new(&file, &bytes)?;
                result = file.display().to_string();
            } else {
                let bytes = fs::read(&file)?;
                if backup {
                    let rows = unpack(&bytes)?;
                    let safety = dbfile.with_file_name(format!(
                        "before-restore-{}.vynbackup",
                        chrono::Utc::now().timestamp_millis()
                    ));
                    db.transaction(|| {
                        write_new(&safety, &pack(&dump(&db)?)?)?;
                        restore(&db, &rows)?;
                        days(&db)?;
                        Ok(())
                    })?;
                    result = safety.display().to_string();
                } else {
                    result = import(&db, &bytes)?.to_string();
                }
            }
        }
        _ => return Err(invalid()),
    }
    let size = fs::metadata(&dbfile)?.len();
    let count = |sql| -> Result<String> { db.query(sql, &[])?.pop().ok_or_else(invalid) };
    Ok(
        json!({"size":size,"days":days(&db)?,"result":result,"chats":count("SELECT COUNT(*) FROM sessions")?,"runs":count("SELECT COUNT(*) FROM runs")?,"notes":count("SELECT COUNT(*) FROM memories")?}),
    )
}
#[tauri::command]
pub async fn manage_data(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::AppState>,
    action: String,
    retention: Option<i64>,
) -> std::result::Result<Value, String> {
    if action != "status"
        && state
            .runs
            .lock()
            .values()
            .any(|r| r.signal.is_some() || !r.queue.is_empty())
    {
        return Err("Wait for the agent to finish".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        manage(&app, &action, retention).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    fn seed() -> (tempfile::TempDir, Db) {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("db");
        Db::initialize(&p, dir.path()).unwrap();
        let db = Db::connect(&p).unwrap();
        db.save(json!({"settings":{"model":"demo"},"theme":"light","sessions":[{"id":"s","title":"chat","workspaceId":"ws-a","entries":[{"id":"a","kind":"user","text":"hello ' 世界","ts":9},{"id":"b","kind":"answer","text":"done","runId":"r","ts":10}]}]}),0).unwrap();
        db.query("INSERT INTO tasks VALUES('t','s','ws-a')", &[])
            .unwrap();
        db.query("INSERT INTO runs VALUES('r','t',1,'completed',123)", &[])
            .unwrap();
        db.query("INSERT INTO feedback VALUES('r',1,2)", &[])
            .unwrap();
        db.query(
            "INSERT INTO run_events VALUES('r','tool',?)",
            &[r#"{"kind":"tool"}"#],
        )
        .unwrap();
        db.query(
            "INSERT INTO memories VALUES('m','',?)",
            &[r#"{"id":"m","scope":"","kind":"personal","key":"k","note":"n","updated":5}"#],
        )
        .unwrap();
        (dir, db)
    }
    #[test]
    fn roundtrip_and_rollback() {
        let (dir, db) = seed();
        let snapshot = db.load().unwrap().unwrap();
        let raw = pack(&dump(&db).unwrap()).unwrap();
        let file = dir.path().join("1.vynbackup");
        write_new(&file, &raw).unwrap();
        assert!(write_new(&file, b"").is_err());
        let mut rows = unpack(&fs::read(&file).unwrap()).unwrap();
        db.query("DELETE FROM tasks", &[]).unwrap();
        db.query("DELETE FROM sessions", &[]).unwrap();
        db.transaction(|| restore(&db, &rows)).unwrap();
        let after = db.load().unwrap().unwrap();
        assert_eq!(after["sessions"], snapshot["sessions"]);
        assert_eq!(after["revision"], 2);
        assert_eq!(db.query("SELECT rating FROM feedback", &[]).unwrap(), ["1"]);
        let before = dump(&db).unwrap();
        let duplicate = rows[2][0].clone();
        rows[2].push(duplicate);
        assert!(db.transaction(|| restore(&db, &rows)).is_err());
        assert_eq!(dump(&db).unwrap(), before);
        let mut bad: Value = serde_json::from_slice(&raw).unwrap();
        bad["sha256"] = json!("bad");
        assert!(unpack(&serde_json::to_vec(&bad).unwrap()).is_err());
    }
    #[test]
    fn import_general_and_expire_only_activity() {
        let (_dir, db) = seed();
        let bytes = export(&db).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("ws-a"));
        assert_eq!(import(&db, &bytes).unwrap(), 1);
        let s = db.load().unwrap().unwrap();
        assert_eq!(s["sessions"][1]["workspaceId"], "ws-default");
        assert_eq!(s["sessions"][0]["workspaceId"], "ws-a");
        assert!(import(&db, br#"{"format":"vyn-chats-1","chats":[{}]}"#).is_err());
        prune(&db).unwrap();
        assert_eq!(db.query("SELECT id FROM runs", &[]).unwrap(), ["r"]);
        db.put("retention", "30").unwrap();
        prune(&db).unwrap();
        for sql in [
            "SELECT id FROM runs",
            "SELECT id FROM tasks",
            "SELECT run FROM feedback",
            "SELECT run FROM run_events",
        ] {
            assert!(db.query(sql, &[]).unwrap().is_empty());
        }
        assert_eq!(
            db.query("SELECT COUNT(*) FROM sessions", &[]).unwrap(),
            ["2"]
        );
        assert_eq!(db.query("SELECT id FROM memories", &[]).unwrap(), ["m"]);
        db.query("VACUUM", &[]).unwrap();
        assert_eq!(db.query("PRAGMA quick_check", &[]).unwrap(), ["ok"]);
    }
}
