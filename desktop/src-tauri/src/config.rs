//! ค่าตั้งทั้งหมด — แก้ผ่าน env ได้เหมือนเวอร์ชัน JS

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    pub base_url: String,
    pub model: String,
    /// โมเดลที่ใช้ "อ่านอารมณ์" แยกจากโมเดลหลัก (รอบ #11)
    /// — None/ว่าง = ใช้ `model` หลัก (ช้ากว่า แต่ไม่ต้องตั้งค่าเพิ่ม)
    #[serde(default)]
    pub affect_model: Option<String>,
    #[serde(default)]
    pub api_key: Option<String>,
    pub max_steps: usize,
    pub fetch_timeout_ms: u64,
    pub fetch_max_chars: usize,
    pub search_max_chars: usize,
    pub subagent_fetch_chars: usize,
    pub max_history_msgs: usize,
    pub max_history_chars: usize,
    /// งบตัวอักษรรวมของประวัติแชท (เหมือน CONFIG.maxHistoryTotalChars = 8000 ใน JS)
    pub max_history_total_chars: usize,
    pub keep_tool_results: usize,
    pub trim_old_tool_chars: usize,
    pub data_dir: PathBuf,
}

pub const DEFAULT_MODEL: &str = "nvidia/nemotron-3.5-super-vl:free";

impl Default for Config {
    fn default() -> Self {
        Config {
            base_url: env_str("OPENROUTER_BASE_URL")
                .unwrap_or_else(|| "https://openrouter.ai/api/v1".to_string()),
            model: env_str("OPENROUTER_MODEL").unwrap_or_else(|| DEFAULT_MODEL.to_string()),
            affect_model: env_str("OPENROUTER_AFFECT_MODEL"),
            api_key: None,
            max_steps: 12,
            fetch_timeout_ms: 20_000,
            fetch_max_chars: 4_000,
            search_max_chars: 3_000,
            subagent_fetch_chars: 2_600,
            max_history_msgs: 8,
            max_history_chars: 1_200,
            max_history_total_chars: 8_000,
            keep_tool_results: 2,
            trim_old_tool_chars: 300,
            data_dir: crate::state::resolve_data_dir(),
        }
    }
}

fn env_str(key: &str) -> Option<String> {
    std::env::var(key).ok().filter(|s| !s.trim().is_empty())
}

/// สวิตช์จาก env — อ่านสดทุกครั้ง (ให้ toggle ตอนรันได้ เหมือน JS)
pub fn auth_off() -> bool {
    std::env::var("AGENT_NO_AUTH").as_deref() == Ok("1")
}
pub fn checkpoints_off() -> bool {
    std::env::var("AGENT_NO_CHECKPOINTS").as_deref() == Ok("1")
}
pub fn evals_off() -> bool {
    std::env::var("AGENT_NO_EVALS").as_deref() == Ok("1")
}

// =====================================================================
// API KEY — หา key ให้เจอ (เหมือน research-agent.js getApiKey)
// =====================================================================

/// ชื่อไฟล์ key — เหมือนเวอร์ชัน Node.js (research-agent.js ใช้ `__dirname/.openrouter_key`)
pub const KEY_FILE: &str = ".openrouter_key";

/// ผลการหา key + ที่มาของมัน (ช่วย debug ได้ว่าตอนนี้ใช้ key ตัวไหนอยู่)
#[derive(Debug, Clone, Default)]
pub struct KeyInfo {
    pub key: Option<String>,
    /// เช่น "env:OPENROUTER_API_KEY" · "file:D:\...\.openrouter_key" · "settings"
    pub source: Option<String>,
}

/// ไฟล์ key ของเครื่อง (ที่แอปเขียนได้) — ใช้ตอนผู้ใช้กรอก key ในหน้าต่างบัญชี
pub fn machine_key_path() -> PathBuf {
    crate::state::resolve_data_dir().join(KEY_FILE)
}

fn push_unique(v: &mut Vec<PathBuf>, p: PathBuf) {
    if !p.as_os_str().is_empty() && !v.contains(&p) {
        v.push(p);
    }
}

/// โฟลเดอร์ที่อาจมีไฟล์ `.openrouter_key` — เรียงตามลำดับความสำคัญ
/// 1. data dir (`%APPDATA%/thai-agentic`) — ที่แอปเขียนได้
/// 2. cwd — โฟลเดอร์ที่เปิดแอป (ตรงกับ `__dirname` ของเวอร์ชัน JS)
/// 3. โฟลเดอร์ของ exe + พ่อ 4 ชั้น
///    (แบบ dev: `target/release/thai-agentic.exe` → เจอไฟล์ที่รากโปรเจกต์)
/// 4. โฟลเดอร์เพิ่มเติม (เช่น workspace ที่ผู้ใช้เลือก)
pub fn key_dirs(extra: &[PathBuf]) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    push_unique(&mut out, crate::state::resolve_data_dir());
    if let Ok(cwd) = std::env::current_dir() {
        push_unique(&mut out, cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent().map(|p| p.to_path_buf());
        let mut hops = 0;
        while let Some(d) = cur {
            push_unique(&mut out, d.clone());
            hops += 1;
            if hops >= 5 {
                break;
            }
            cur = d.parent().map(|p| p.to_path_buf());
        }
    }
    for e in extra {
        push_unique(&mut out, e.clone());
    }
    out
}

fn read_key_file(path: &std::path::Path) -> Option<String> {
    let raw = std::fs::read_to_string(path).ok()?;
    let t = raw.trim();
    if t.is_empty() {
        None
    } else {
        Some(t.to_string())
    }
}

/// หาไฟล์ `.openrouter_key` ในโฟลเดอร์ที่กำหนด (เรียงตามลำดับ) → (key, ที่มา)
pub fn find_key_in_dirs(dirs: &[PathBuf]) -> Option<(String, PathBuf)> {
    for dir in dirs {
        let path = dir.join(KEY_FILE);
        if let Some(k) = read_key_file(&path) {
            return Some((k, path));
        }
    }
    None
}

/// หา API key + บอกที่มา
///
/// ลำดับการค้นหา (ตรงกับเวอร์ชัน JS แต่กว้างกว่าเพราะ desktop ไม่มี `__dirname` ตายตัว):
///   1. env `OPENROUTER_API_KEY`
///   2. env `AGENT_API_KEY_FILE` (ชี้ไฟล์ key เอง)
///   3. ไฟล์ `.openrouter_key` ในโฟลเดอร์ตาม `key_dirs()`
///   4. key ที่ตั้งไว้ใน settings
pub fn resolve_key(configured: Option<&str>, extra_dirs: &[PathBuf]) -> KeyInfo {
    if let Ok(k) = std::env::var("OPENROUTER_API_KEY") {
        let k = k.trim();
        if !k.is_empty() {
            return KeyInfo {
                key: Some(k.to_string()),
                source: Some("env:OPENROUTER_API_KEY".to_string()),
            };
        }
    }

    if let Ok(p) = std::env::var("AGENT_API_KEY_FILE") {
        let p = p.trim();
        if !p.is_empty() {
            let path = PathBuf::from(p);
            if let Some(k) = read_key_file(&path) {
                return KeyInfo {
                    key: Some(k),
                    source: Some(format!("file:{}", path.display())),
                };
            }
        }
    }

    if let Some((k, path)) = find_key_in_dirs(&key_dirs(extra_dirs)) {
        return KeyInfo {
            key: Some(k),
            source: Some(format!("file:{}", path.display())),
        };
    }

    let cfg = configured
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    KeyInfo {
        source: cfg.as_ref().map(|_| "settings".to_string()),
        key: cfg,
    }
}
/// โหลด API key (ทางลัด — ไม่มีโฟลเดอร์เพิ่มเติม)
pub fn load_api_key(configured: Option<&str>) -> Option<String> {
    resolve_key(configured, &[]).key
}

/// โหลด API key โดยมีโฟลเดอร์เพิ่มเติม (เช่น workspace ที่เลือก)
pub fn load_api_key_in(configured: Option<&str>, extra_dirs: &[PathBuf]) -> Option<String> {
    resolve_key(configured, extra_dirs).key
}

/// ข้อความแนะนำเมื่อไม่พบ key (คู่แบบ FatalError ของ JS — บอกวิธีแก้เป็นข้อ ๆ)
pub fn missing_key_hint(data_dir: &std::path::Path) -> String {
    format!(
        "API key not found! แก้ได้ด้วยวิธีใดวิธีหนึ่ง:\n  \
         1) ใส่ key ในหน้าต่าง \"บัญชี\" (⚙ มุมขวาบน) — จะบันทึกไว้ที่ {}\\{}\n  \
         2) ตั้งค่า env: setx OPENROUTER_API_KEY \"sk-or-v1-...\" (แล้วเปิดแอปใหม่)\n  \
         3) วางไฟล์ .openrouter_key ไว้ในโฟลเดอร์โปรเจกต์ (เหมือนเวอร์ชัน Node.js)",
        data_dir.display(),
        KEY_FILE
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_key(dir: &std::path::Path, value: &str) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(KEY_FILE), value).unwrap();
    }

    #[test]
    fn finds_key_file_in_given_dir() {
        let tmp = tempfile::tempdir().unwrap();
        write_key(tmp.path(), "sk-or-v1-test123\n");
        let (key, path) = find_key_in_dirs(&[tmp.path().to_path_buf()]).expect("ควรเจอไฟล์ key");
        assert_eq!(key, "sk-or-v1-test123"); // trim แล้ว
        assert_eq!(path, tmp.path().join(KEY_FILE));
    }

    #[test]
    fn earlier_dir_wins() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        write_key(a.path(), "sk-or-v1-AAAA");
        write_key(b.path(), "sk-or-v1-BBBB");
        let dirs = vec![a.path().to_path_buf(), b.path().to_path_buf()];
        let (key, _) = find_key_in_dirs(&dirs).unwrap();
        assert_eq!(key, "sk-or-v1-AAAA");
    }

    #[test]
    fn empty_file_is_skipped() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        write_key(a.path(), "   \n");
        write_key(b.path(), "sk-or-v1-BBBB");
        let dirs = vec![a.path().to_path_buf(), b.path().to_path_buf()];
        let (key, _) = find_key_in_dirs(&dirs).unwrap();
        assert_eq!(key, "sk-or-v1-BBBB");
    }

    #[test]
    fn no_key_returns_none() {
        let a = tempfile::tempdir().unwrap();
        assert!(find_key_in_dirs(&[a.path().to_path_buf()]).is_none());
    }

    #[test]
    fn hint_lists_all_three_fixes() {
        let msg = missing_key_hint(std::path::Path::new("/tmp/data"));
        assert!(msg.contains("1)"));
        assert!(msg.contains("2)"));
        assert!(msg.contains("3)"));
        assert!(msg.contains(".openrouter_key"));
    }
}
