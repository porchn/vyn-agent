//! thai-agentic — Rust desktop app (port ของ Node.js engine เดิม)
//!
//! โครงสร้าง:
//! - `agent/`    = LLM loop + tools + playbook/evals/skills (หัวใจ)
//! - `commands/` = Tauri commands = แทน server.js (HTTP+SSE → IPC + event)
//! - `guards.rs` = SSRF + path guard (ชั้นความปลอดภัย — ห้ามตก)
//! - `state.rs`  = ไฟล์ JSON state (แชร์ format กับเวอร์ชัน JS ได้)

pub mod agent;
pub mod auth;
pub mod commands;
pub mod config;
pub mod error;
pub mod guards;
mod local;
mod memory;
mod data;
mod observe;
pub mod state;
pub mod workspace;

use agent::Agent;
use config::Config;
use parking_lot::{Mutex, RwLock};
use state::Store;
use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

/// งานที่รอคิว (ลึก 1 ชิ้นต่อแชท เหมือน JS — คิวเต็ม = error)
#[derive(Clone)]
pub struct QueuedRun {
    /// id ของแชทเจ้าของงาน (คิว/สัญญาณแยกตามแชท — แชทคนละแชทรันพร้อมกันได้)
    pub chat: String,
    /// id ของ run (ผูก event กลับแชทเจ้าของ — ไม่เดา)
    pub run_id: String,
    pub task: String,
    pub model: Option<String>,
    pub temp: Option<f64>,
    pub max_steps: Option<usize>,
    pub token_budget: Option<u64>,
    pub history: Vec<agent::ChatMsg>,
    pub mode: String,
    pub plan_mode: bool,
    /// spec mode (Kiro): requirements → design → tasks ก่อนลงมือ (งานใหญ่)
    pub spec_mode: bool,
    pub approved_plan: Option<agent::prompt::PlanInjection>,
    pub ws: Option<String>,
    /// ชื่อโปรเจกต์ (ไว้แสดงในบล็อก == PROJECT == ตอนรัน)
    pub ws_name: Option<String>,
    /// key ที่เลือกไว้สำหรับ run นี้ (key ของผู้ใช้ → key ของเครื่อง)
    pub api_key: Option<String>,
    /// ที่มาของ key (ไว้ log ให้ผู้ใช้รู้ว่าใช้ key ตัวไหน)
    pub key_source: String,
    /// เปิดโหมดมอบงานย่อย (รอบ #15) — main แตกงานแล้วให้ sub-agent ทำชิ้นเล็ก
    pub delegate: Option<bool>,
}

/// สถานะการรันของ "หนึ่งแชท" — แยกกันทุกแชท ไม่มี state ใดร่วมกัน
#[derive(Default)]
pub struct RunSlot {
    /// signal ของ run ที่กำลังทำงานในแชทนี้ (None = ว่าง)
    pub signal: Option<Arc<AtomicBool>>,
    /// คิวของแชทนี้ (ลึก 1 — คิวของแชทอื่นไม่มีผลกับแชทนี้)
    pub queue: Vec<QueuedRun>,
}

/// state กลางของแอป — เก็บใน Tauri (manage)
pub struct AppState {
    pub config: Arc<RwLock<Config>>,
    pub store: Store,
    pub agent: Agent,
    pub sessions: auth::Sessions,
    pub login_guard: auth::LoginGuard,
    /// สถานะการรัน **รายแชท** (chat id → run ที่กำลังทำ + คิวของแชทนั้น)
    /// — แยกกันทุกแชท แชทคนละแชทรันพร้อมกันได้โดยไม่ต้องรอกัน
    pub runs: Arc<Mutex<HashMap<String, RunSlot>>>,
}

impl AppState {
    pub fn new() -> Self {
        let cfg = Config::default();
        let store = Store::new(cfg.data_dir.clone()).local();
        let config = Arc::new(RwLock::new(cfg));
        let agent = Agent::new(config.clone(), store.clone());
        let sessions = auth::Sessions::load(&store);
        AppState {
            config,
            store,
            agent,
            sessions,
            login_guard: auth::LoginGuard::default(),
            runs: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// ผู้ใช้จาก session id (ไม่ตรวจ auth — โหมด local ใช้ AGENT_NO_AUTH=1)
    pub fn current_user(&self, sid: Option<&str>) -> Option<state::User> {
        let sid = sid?;
        let su = self.sessions.get(sid)?;
        let users = self.store.load_users();
        users.into_iter().find(|u| u.name == su.name)
    }

    pub fn is_admin(&self, sid: Option<&str>) -> bool {
        if config::auth_off() {
            return true;
        }
        self.current_user(sid)
            .map(|u| u.is_admin())
            .unwrap_or(false)
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

/// entry point ของแอป
fn open_main_window(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "windows")]
    use tauri::Manager;
    let config = app
        .config()
        .app
        .windows
        .first()
        .ok_or("Missing main window configuration")?;
    let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), config)?;

    #[cfg(target_os = "windows")]
    let builder = {
        let override_dir = std::env::var_os("VYN_WEBVIEW_DATA_DIR").filter(|path| !path.is_empty());
        let profile = if let Some(path) = override_dir {
            let path = std::path::PathBuf::from(path);
            if !path.is_absolute() {
                return Err("VYN_WEBVIEW_DATA_DIR must be an absolute path".into());
            }
            std::fs::create_dir_all(&path)?;
            path
        } else {
            let standard = app.path().app_local_data_dir()?;
            match std::fs::create_dir_all(&standard) {
                Ok(()) => standard,
                Err(error) => {
                    tracing::warn!(%error, "Default WebView2 profile is unavailable");
                    let fallback = app.path().app_data_dir()?.join("WebView2");
                    std::fs::create_dir_all(&fallback)?;
                    fallback
                }
            }
        };
        let profile = profile.join(crate::state::profile());
        std::fs::create_dir_all(&profile)?;
        builder.data_directory(profile)
    };

    builder.build()?;
    Ok(())
}

fn prepare_local() -> error::Result<()> {
    #[cfg(windows)]
    state::init_profile()?;
    let legacy = dirs::data_dir()
        .ok_or_else(|| error::AppError::msg("AppData unavailable"))?
        .join("thai-agentic")
        .join("profiles")
        .join(state::profile());
    local::Db::initialize(&local::path()?, &legacy)?;
    let db=local::Db::connect(&local::path()?)?;
    db.transaction(||data::prune(&db))
}
// Smoke-test the packaged executable without touching the installed profile.
fn check_startup() -> error::Result<()> {
    let dir = tempfile::tempdir()?;
    let file = dir.path().join("check.db");
    let legacy = dir.path().join("empty");
    local::Db::initialize(&file, &legacy)?;
    local::Db::initialize(&file, &legacy)?;
    let db = local::Db::connect(&file)?;
    db.transaction(|| data::prune(&db))
}

#[test]
fn isolated_startup() {
    check_startup().unwrap();
}

pub fn run() {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--self-check")) {
        std::process::exit(if check_startup().is_ok() { 0 } else { 1 });
    }
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--init-local-db")) {
        std::process::exit(
            if prepare_local().is_ok() && state::profile() != "portable" {
                0
            } else {
                1
            },
        );
    }
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .init();

    let profile_result = prepare_local();
    let state = AppState::new();
    tracing::info!(
        data_dir = ?state.config.read().data_dir,
        "Vyn Agent เริ่มทำงาน"
    );

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .setup(move |app| {
            let result = profile_result
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)
                .and_then(|_| open_main_window(app));

            if let Err(error) = result {
                use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
                tracing::error!(%error, "Vyn Agent could not open its window");
                let handle = app.handle().clone();
                app.dialog()
                    .message(format!("เปิด Vyn Agent ไม่สำเร็จ\n\n{error}"))
                    .title("Vyn Agent")
                    .kind(MessageDialogKind::Error)
                    .show(move |_| handle.exit(1));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            observe::run_history,
            observe::rate_run,
            memory::memories,
            data::manage_data,
            local::load_local_data,
            local::save_local_data,
            commands::ask,
            commands::stop_run,
            commands::get_models,
            commands::get_playbook,
            commands::get_skills,
            commands::get_evals,
            commands::get_agents_rules,
            commands::set_agents_rules,
            commands::get_plan,
            commands::approve_plan,
            commands::get_checkpoints,
            commands::diff_checkpoint,
            commands::restore_checkpoint,
            commands::get_workspaces,
            commands::add_workspace,
            commands::project_base,
            commands::set_project_base,
            commands::create_project,
            commands::remove_workspace,
            commands::list_tree,
            commands::create_dir,
            commands::rename_path,
            commands::delete_path,
            commands::move_path,
            commands::read_file,
            commands::write_file,
            commands::suggest_title,
            commands::translate_ui,
            commands::web_access,
            commands::sandbox_status,
            commands::list_worktrees,
            commands::create_worktree,
            commands::remove_worktree,
            commands::login,
            commands::register,
            commands::logout,
            commands::whoami,
            commands::update_profile,
            commands::change_password,
            commands::set_api_key,
            commands::get_api_key_info,
            commands::list_users,
            commands::add_user,
            commands::remove_user,
            commands::app_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
