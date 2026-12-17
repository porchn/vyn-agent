//! One private SQLite file per Windows installation profile. No server or network transport.
use crate::{
    error::{AppError, Result},
    state::Workspace,
};
use serde_json::{json, Value};
use std::{
    ffi::{c_char, c_void, CStr, CString},
    path::{Path, PathBuf},
    ptr::null_mut,
};

type Handle = *mut c_void;
#[cfg_attr(windows, link(name = "winsqlite3", kind = "raw-dylib"))]
#[cfg_attr(not(windows), link(name = "sqlite3"))]
extern "C" {
    fn sqlite3_open_v2(path: *const c_char, db: *mut Handle, flags: i32, vfs: *const c_char)
        -> i32;
    fn sqlite3_close(db: Handle) -> i32;
    fn sqlite3_errmsg(db: Handle) -> *const c_char;
    fn sqlite3_busy_timeout(db: Handle, ms: i32) -> i32;
    fn sqlite3_prepare_v2(
        db: Handle,
        sql: *const c_char,
        len: i32,
        out: *mut Handle,
        tail: *mut *const c_char,
    ) -> i32;
    fn sqlite3_bind_text(
        stmt: Handle,
        index: i32,
        text: *const c_char,
        len: i32,
        release: Option<unsafe extern "C" fn(Handle)>,
    ) -> i32;
    fn sqlite3_step(stmt: Handle) -> i32;
    fn sqlite3_finalize(stmt: Handle) -> i32;
    fn sqlite3_column_text(stmt: Handle, index: i32) -> *const c_char;
}
pub struct Db(Handle);
struct Statement(Handle);
impl Drop for Statement {
    fn drop(&mut self) {
        unsafe {
            sqlite3_finalize(self.0);
        }
    }
}
impl Drop for Db {
    fn drop(&mut self) {
        unsafe {
            sqlite3_close(self.0);
        }
    }
}

pub fn path() -> Result<PathBuf> {
    let root = dirs::data_local_dir().ok_or_else(|| AppError::msg("LocalAppData unavailable"))?;
    let file = root
        .join("Vyn Agent")
        .join("data")
        .join(crate::state::profile())
        .join("vyn.db");
    #[cfg(windows)]
    if !matches!(file.components().next(),Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)))
    {
        return Err(AppError::msg("Local drive required"));
    }
    Ok(file)
}
impl Db {
    fn error(&self) -> AppError {
        unsafe {
            AppError::msg(
                CStr::from_ptr(sqlite3_errmsg(self.0))
                    .to_string_lossy()
                    .into_owned(),
            )
        }
    }
    // Only static SQL. Bound strings live until the statement is finalized, including on error.
    pub(crate) fn query(&self, sql: &'static str, args: &[&str]) -> Result<Vec<String>> {
        let sql = CString::new(sql).unwrap();
        let mut stmt = null_mut();
        let mut rows = vec![];
        unsafe {
            if sqlite3_prepare_v2(self.0, sql.as_ptr(), -1, &mut stmt, null_mut()) != 0 {
                return Err(self.error());
            }
            let stmt = Statement(stmt);
            for (i, arg) in args.iter().enumerate() {
                let len =
                    i32::try_from(arg.len()).map_err(|_| AppError::msg("Record too large"))?;
                if sqlite3_bind_text(stmt.0, i as i32 + 1, arg.as_ptr().cast(), len, None) != 0 {
                    return Err(self.error());
                }
            }
            loop {
                match sqlite3_step(stmt.0) {
                    100 => {
                        let p = sqlite3_column_text(stmt.0, 0);
                        if p.is_null() {
                            return Err(self.error());
                        }
                        rows.push(
                            CStr::from_ptr(p)
                                .to_str()
                                .map_err(|_| AppError::msg("Invalid database text"))?
                                .to_owned(),
                        );
                    }
                    101 => return Ok(rows),
                    _ => return Err(self.error()),
                }
            }
        }
    }
    fn open(path: &Path, create: bool) -> Result<Self> {
        let name = CString::new(path.to_str().ok_or_else(|| AppError::msg("Invalid path"))?)
            .map_err(|_| AppError::msg("Invalid path"))?;
        let mut handle = null_mut();
        unsafe {
            let rc = sqlite3_open_v2(
                name.as_ptr(),
                &mut handle,
                if create { 6 } else { 2 },
                null_mut(),
            );
            if handle.is_null() {
                return Err(AppError::msg("SQLite unavailable"));
            }
            let db = Self(handle);
            if rc != 0 || sqlite3_busy_timeout(handle, 5000) != 0 {
                return Err(db.error());
            }
            db.query("PRAGMA foreign_keys=ON", &[])?;
            db.query("PRAGMA synchronous=FULL", &[])?;
            if !create && db.query("PRAGMA user_version", &[])? != ["3"] {
                return Err(AppError::msg("Unsupported Vyn database version"));
            }
            Ok(db)
        }
    }
    pub fn connect(file: &Path) -> Result<Self> {
        Self::open(file, false)
    }
    pub(crate) fn transaction<T>(&self, f: impl FnOnce() -> Result<T>) -> Result<T> {
        self.query("BEGIN IMMEDIATE", &[])?;
        let result = f().and_then(|v| {
            self.query("COMMIT", &[])?;
            Ok(v)
        });
        if result.is_err() {
            let _ = self.query("ROLLBACK", &[]);
        }
        result
    }
    pub fn initialize(file: &Path, legacy: &Path) -> Result<()> {
        std::fs::create_dir_all(file.parent().unwrap())?;
        let db = Self::open(file, true)?;
        db.transaction(||{
 if db.query("PRAGMA quick_check",&[])?!=["ok"]{return Err(AppError::msg("Vyn database integrity check failed"))}
 match db.query("PRAGMA user_version",&[])?.first().map(String::as_str){
 Some("3")=>return Ok(()),Some("2")=>return crate::memory::migrate(&db),Some("1")=>{crate::observe::migrate(&db)?;return crate::memory::migrate(&db)},Some("0")=>(),_=>return Err(AppError::msg("Unsupported Vyn database version"))
 }
 for sql in [
 "CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
 "CREATE TABLE projects(id TEXT PRIMARY KEY,data TEXT NOT NULL)",
 "CREATE TABLE sessions(id TEXT PRIMARY KEY,data TEXT NOT NULL)",
 "CREATE TABLE messages(session TEXT REFERENCES sessions(id) ON DELETE CASCADE,position INTEGER,data TEXT NOT NULL,PRIMARY KEY(session,position))"
 ]{db.query(sql,&[])?;}
 let projects=legacy.join("agent_workspaces.json");
 if projects.try_exists()?{db.insert_projects(&serde_json::from_slice::<Vec<Workspace>>(&std::fs::read(projects)?)?)?;}
 let base=legacy.join("app-dir.json");
 if base.try_exists()?{db.put("base",&serde_json::from_slice::<String>(&std::fs::read(base)?)?)?;}
 crate::observe::migrate(&db)?;crate::memory::migrate(&db)
 })
    }
    pub fn get(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .query("SELECT value FROM settings WHERE key=?", &[key])?
            .pop())
    }
    pub fn put(&self, key: &str, value: &str) -> Result<()> {
        self.query("INSERT OR REPLACE INTO settings VALUES(?,?)", &[key, value])?;
        Ok(())
    }
    pub fn projects(&self) -> Result<Vec<Workspace>> {
        self.query("SELECT data FROM projects ORDER BY rowid", &[])?
            .iter()
            .map(|v| Ok(serde_json::from_str(v)?))
            .collect()
    }
    fn insert_projects(&self, list: &[Workspace]) -> Result<()> {
        for w in list {
            self.query(
                "INSERT INTO projects VALUES(?,?)",
                &[&w.id, &serde_json::to_string(w)?],
            )?;
        }
        Ok(())
    }
    pub fn save_projects(&self, list: &[Workspace]) -> Result<()> {
        self.transaction(|| {
            self.query("DELETE FROM projects", &[])?;
            self.insert_projects(list)
        })
    }
    pub(crate) fn revision(&self) -> Result<u64> {
        self.get("revision")?
            .unwrap_or_else(|| "0".into())
            .parse()
            .map_err(|_| AppError::msg("Invalid revision"))
    }
    pub(crate) fn save(&self, mut snapshot: Value, revision: u64) -> Result<u64> {
        self.transaction(|| {
            if revision != self.revision()? {
                return Err(AppError::msg(
                    "Vyn data changed in another window. Reopen the app.",
                ));
            }
            let invalid = || AppError::msg("Invalid chat data");
            let settings = snapshot["settings"].as_object_mut().ok_or_else(invalid)?;
            settings.retain(|k, _| {
                matches!(
                    k.as_str(),
                    "motion"
                        | "temp"
                        | "mode"
                        | "model"
                        | "routes"
                        | "workspaceId"
                        | "planMode"
                        | "specMode"
                        | "delegate"
                )
            });
            self.put("settings", &serde_json::to_string(settings)?)?;
            self.put("theme", snapshot["theme"].as_str().ok_or_else(invalid)?)?;
            let mut removed: std::collections::HashSet<_> = self
                .query("SELECT id FROM sessions", &[])?
                .into_iter()
                .collect();
            let mut seen = std::collections::HashSet::new();
            for session in snapshot["sessions"].as_array_mut().ok_or_else(invalid)? {
                let entries = session
                    .as_object_mut()
                    .ok_or_else(invalid)?
                    .remove("entries")
                    .ok_or_else(invalid)?;
                let id = session["id"].as_str().ok_or_else(invalid)?;
                if !seen.insert(id.to_owned()) {
                    return Err(invalid());
                }
                let meta = session.to_string();
                let old = if removed.remove(id) {
                    self.query(
                        "UPDATE sessions SET data=? WHERE id=? AND data<>?",
                        &[&meta, id, &meta],
                    )?;
                    self.query(
                        "SELECT data FROM messages WHERE session=? ORDER BY position",
                        &[id],
                    )?
                } else {
                    self.query("INSERT INTO sessions VALUES(?,?)", &[id, &meta])?;
                    Vec::new()
                };
                let messages = entries.as_array().ok_or_else(invalid)?;
                if messages.len() < old.len() {
                    self.query(
                        "DELETE FROM messages WHERE session=? AND position>=?",
                        &[id, &messages.len().to_string()],
                    )?;
                }
                for (i, msg) in messages.iter().enumerate() {
                    let text = msg.to_string();
                    if old.get(i) != Some(&text) {
                        self.query(
                            "INSERT OR REPLACE INTO messages VALUES(?,?,?)",
                            &[id, &i.to_string(), &text],
                        )?;
                    }
                }
            }
            for id in removed {
                self.query("DELETE FROM tasks WHERE chat=?", &[&id])?;
                self.query("DELETE FROM sessions WHERE id=?", &[&id])?;
            }
            self.put("revision", &(revision + 1).to_string())?;
            Ok(revision + 1)
        })
    }
    pub(crate) fn load(&self) -> Result<Option<Value>> {
        self.transaction(||{
 let revision=self.revision()?;
 if revision==0{return Ok(None)}
 let mut sessions=vec![];
 for data in self.query("SELECT data FROM sessions ORDER BY rowid",&[])?{
 let mut session:Value=serde_json::from_str(&data)?;
 let id=session["id"].as_str().ok_or_else(||AppError::msg("Invalid session"))?;
 let messages=self.query("SELECT data FROM messages WHERE session=? ORDER BY position",&[id])?.iter().map(|s|serde_json::from_str(s)).collect::<serde_json::Result<Vec<Value>>>()?;
 session["entries"]=Value::Array(messages);sessions.push(session);
 }
 let settings:Value=serde_json::from_str(&self.get("settings")?.unwrap_or_default())?;
 Ok(Some(json!({"revision":revision,"sessions":sessions,"settings":settings,"theme":self.get("theme")?})))
 })
    }
}
#[tauri::command]
pub async fn load_local_data() -> std::result::Result<Option<Value>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        path()
            .and_then(|p| Db::connect(&p)?.load())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn save_local_data(snapshot: Value, revision: u64) -> std::result::Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        path()
            .and_then(|p| Db::connect(&p)?.save(snapshot, revision))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upgrade_reopen_rollback_and_isolation() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let file = root.join("one/vyn.db");
        let legacy = root.join("agent_workspaces.json");
        let original = r#"[{"id":"ws","name":"demo","dir":"demo"}]"#;
        std::fs::write(&legacy, original).unwrap();
        std::fs::write(root.join("app-dir.json"), r#""C:\\Demo""#).unwrap();
        Db::initialize(&file, root).unwrap();
        let db = Db::connect(&file).unwrap();
        assert_eq!(db.projects().unwrap().len(), 1);
        assert_eq!(db.get("base").unwrap().unwrap(), "C:\\Demo");
        assert!(db.load().unwrap().is_none());
        let mut data = json!({"theme":"dark","settings":{"motion":"off","apiKey":"private"},"sessions":[{"id":"q'","entries":[{"text":"hello ' ;"},{"text":"two"}]}]});
        assert_eq!(db.save(data.clone(), 0).unwrap(), 1);
        assert!(db.save(data.clone(), 0).is_err());
        let saved = db.load().unwrap().unwrap();
        assert_eq!(saved["sessions"], data["sessions"]);
        assert_eq!(saved["settings"], json!({"motion":"off"}));
        let duplicate = data["sessions"][0].clone();
        data["sessions"].as_array_mut().unwrap().push(duplicate);
        data["theme"] = json!("light");
        assert!(db.save(data, 1).is_err());
        assert_eq!(db.load().unwrap().unwrap(), saved);
        db.save_projects(&[]).unwrap();
        drop(db);
        Db::initialize(&file, root).unwrap();
        let db = Db::connect(&file).unwrap();
        assert!(db.projects().unwrap().is_empty());
        assert_eq!(db.load().unwrap().unwrap(), saved);
        assert_eq!(std::fs::read_to_string(legacy).unwrap(), original);
        let other = root.join("two/vyn.db");
        Db::initialize(&other, &root.join("empty")).unwrap();
        let fresh = Db::connect(&other).unwrap();
        assert!(fresh.projects().unwrap().is_empty());
        assert!(fresh.load().unwrap().is_none());
    }
    #[test]
    fn failed_import_retries_and_newer_schema_is_protected() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let file = root.join("vyn.db");
        let legacy = root.join("agent_workspaces.json");
        std::fs::write(&legacy, "[").unwrap();
        assert!(Db::initialize(&file, root).is_err());
        std::fs::write(&legacy, "[]").unwrap();
        Db::initialize(&file, root).unwrap();
        Db::connect(&file)
            .unwrap()
            .query("PRAGMA user_version=4", &[])
            .unwrap();
        assert!(Db::initialize(&file, root).is_err());
        assert!(Db::connect(&file).is_err());
    }
}
