//! SANDBOX — รันคำสั่งใน Docker container แบบ disposable (port จาก research-agent.js)
//!
//! หลักการความปลอดภัย:
//! - mount เฉพาะโปรเจกต์ที่เลือก (ไม่ใช่ทั้งเครื่อง)
//! - `--read-only` + `--cap-drop=ALL` + `no-new-privileges` + pids/mem/cpu limit
//! - network: none (ค่าเริ่มต้น) หรือ bridge
//! - ไฟล์ลับ (.env, .ssh, *.pem, .openrouter_key …) ถูก "บัง" ด้วย empty file/dir
//! - ถ้า Docker ใช้ไม่ได้ → error ชัดเจน **ไม่** fallback ไปรันบน host

use crate::agent::playbook::scrub_secrets;
use crate::error::{AppError, Result};
use once_cell::sync::Lazy;
use regex::Regex;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// รูปแบบชื่อ image ที่ยอมรับได้ (ตรงกับ JS)
static IMAGE_NAME_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,254}$").expect("image name regex"));

/// แผนที่คำสั่ง → image (ตรงกับ SANDBOX_IMAGE_BY_COMMAND ใน JS)
static COMMAND_IMAGE_RULES: Lazy<Vec<(Regex, &'static str)>> = Lazy::new(|| {
    vec![
        (
            Regex::new(r"(?i)\b(?:python3?|pytest|pip3?|uv|poetry)\b").unwrap(),
            "python:3.13-slim",
        ),
        (
            Regex::new(r"(?i)\b(?:cargo|rustc)\b").unwrap(),
            "rust:1-slim",
        ),
        (
            Regex::new(r"(?i)\b(?:go\s+(?:test|build|run)|go\s+version)\b").unwrap(),
            "golang:1.25-bookworm",
        ),
        (
            Regex::new(r"(?i)\b(?:dotnet)\b").unwrap(),
            "mcr.microsoft.com/dotnet/sdk:10.0",
        ),
        (
            Regex::new(r"(?i)\b(?:mvn|maven|gradle|java|javac)\b").unwrap(),
            "maven:3-eclipse-temurin-21",
        ),
        (
            Regex::new(r"(?i)\b(?:npm|npx|pnpm|yarn|node|bun)\b").unwrap(),
            "node:24-bookworm-slim",
        ),
        (
            Regex::new(r"(?i)\b(?:gcc|g\+\+|clang|cmake|make)\b").unwrap(),
            "gcc:14",
        ),
    ]
});

const SKIP_DIRS: &[&str] = &[
    "node_modules",
    ".venv",
    "venv",
    "vendor",
    "target",
    "dist",
    "build",
    ".next",
    ".cache",
];

const SECRET_DIRS: &[&str] = &[".git", ".aws", ".ssh", ".azure", ".kube", ".gnupg"];

/// ไฟล์ที่ถือว่าเป็นข้อมูลลับ (ต้องบังไว้) — ตรงกับ SANDBOX_SECRET_FILES ใน JS
static SECRET_FILE_PATTERNS: Lazy<Vec<Regex>> = Lazy::new(|| {
    [
        r"(?i)^\.env(?:\..*)?$",
        r"(?i)^\.openrouter_key$",
        r"(?i)^openrouter_key(?:\..*)?$",
        r"(?i)^(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)(?:\.pub)?$",
        r"(?i)\.(?:pem|p12|pfx|key)$",
    ]
    .iter()
    .map(|p| Regex::new(p).expect("secret pattern"))
    .collect()
});

/// เลือก image ตามคำสั่ง แล้ว fallback ตามไฟล์ marker ของโปรเจกต์
pub fn sandbox_image_for(root: &Path, command: &str) -> Result<String> {
    choose_image(root, command, std::env::var("AGENT_SANDBOX_IMAGE").ok().as_deref())
}

fn choose_image(root:&Path,command:&str,configured:Option<&str>) -> Result<String> {
    if let Some(configured) = configured {
        let c = configured.trim().to_string();
        if !c.is_empty() {
            if !IMAGE_NAME_RE.is_match(&c) {
                return Err(AppError::msg(
                    "AGENT_SANDBOX_IMAGE has an invalid image name",
                ));
            }
            return Ok(c);
        }
    }

    for (re, image) in COMMAND_IMAGE_RULES.iter() {
        if re.is_match(command) {
            return Ok((*image).to_string());
        }
    }

    let has = |name: &str| root.join(name).exists();
    if has("pyproject.toml") || has("requirements.txt") || has("setup.py") {
        return Ok("python:3.13-slim".into());
    }
    if has("Cargo.toml") {
        return Ok("rust:1-slim".into());
    }
    if has("go.mod") {
        return Ok("golang:1.25-bookworm".into());
    }
    if has("pom.xml") || has("build.gradle") || has("build.gradle.kts") {
        return Ok("maven:3-eclipse-temurin-21".into());
    }
    if has("package.json") {
        return Ok("node:24-bookworm-slim".into());
    }
    if has("CMakeLists.txt") || has("Makefile") {
        return Ok("gcc:14".into());
    }
    Err(AppError::msg(
        "ไม่พบ runtime สำหรับ sandbox ในโปรเจกต์นี้ ตั้งค่า AGENT_SANDBOX_IMAGE เป็น image ที่เชื่อถือได้ก่อนรันคำสั่ง",
    ))
}

#[derive(Debug, Clone)]
pub struct SecretEntry {
    pub path: PathBuf,
    pub directory: bool,
}

/// สแกนโปรเจกต์หาไฟล์ลับที่ต้องบังใน sandbox
pub fn collect_sandbox_secrets(root: &Path) -> Result<Vec<SecretEntry>> {
    let mut secrets: Vec<SecretEntry> = Vec::new();
    let mut scanned = 0usize;
    const MAX_SECRETS: usize = 128;
    const MAX_SCANNED: usize = 50_000;

    fn walk(dir: &Path, secrets: &mut Vec<SecretEntry>, scanned: &mut usize) -> Result<()> {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return Ok(());
        };
        for entry in entries.flatten() {
            *scanned += 1;
            if *scanned > MAX_SCANNED {
                return Err(AppError::msg(
                    "โปรเจกต์มีรายการไฟล์มากเกินไปสำหรับการตรวจข้อมูลลับก่อนเปิด sandbox",
                ));
            }
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_lowercase();
            let Ok(md) = entry.metadata() else { continue };
            let is_symlink = entry.file_type().map(|t| t.is_symlink()).unwrap_or(false);
            if is_symlink {
                continue;
            }
            if md.is_dir() {
                if SECRET_DIRS.contains(&name.as_str()) {
                    secrets.push(SecretEntry {
                        path,
                        directory: true,
                    });
                } else if !SKIP_DIRS.contains(&name.as_str()) {
                    walk(&path, secrets, scanned)?;
                }
            } else if SECRET_FILE_PATTERNS.iter().any(|p| p.is_match(&name)) {
                secrets.push(SecretEntry {
                    path,
                    directory: false,
                });
            }
            if secrets.len() > MAX_SECRETS {
                return Err(AppError::msg(
                    "พบไฟล์/โฟลเดอร์ข้อมูลลับในโปรเจกต์มากเกินกว่าจะซ่อนไว้ใน sandbox อย่างปลอดภัย",
                ));
            }
        }
        Ok(())
    }

    walk(root, &mut secrets, &mut scanned)?;
    Ok(secrets)
}

/// ผลลัพธ์ของการรันใน sandbox
#[derive(Debug, Clone)]
pub struct SandboxOutcome {
    /// exit code ของคำสั่ง (ไม่รวมกรณี timeout/cancel)
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
    pub ms: u64,
    pub image: String,
    pub network: String,
    /// ถูกยกเลิกก่อนจบ (ผู้ใช้กด stop)
    pub cancelled: bool,
    /// หมดเวลา
    pub timed_out: bool,
}

/// รันคำสั่งใน Docker sandbox
pub async fn run_in_sandbox(
    root: &Path,
    cmd: &str,
    scratch: bool,
    timeout: Duration,
    signal: &Arc<AtomicBool>,
) -> Result<SandboxOutcome> {
    let real_root = std::fs::canonicalize(root)
        .map_err(|_| AppError::msg("selected project directory is unavailable"))?;
    if !real_root.is_dir() {
        return Err(AppError::msg("selected project directory is unavailable"));
    }
    let root_str = real_root.to_string_lossy().to_string();
    if root_str.contains(',') || root_str.contains('\n') {
        return Err(AppError::msg("พาธโปรเจกต์มีอักขระที่ Docker mount ยังไม่รองรับ"));
    }

    let image = sandbox_image_for(&real_root, cmd)?;
    let network = if scratch { "none".to_string() } else { std::env::var("AGENT_SANDBOX_NETWORK")
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "none".into()) };
    if network != "none" && network != "bridge" {
        return Err(AppError::msg(
            "AGENT_SANDBOX_NETWORK รองรับเฉพาะ none หรือ bridge",
        ));
    }

    let secrets = if scratch { Vec::new() } else { collect_sandbox_secrets(&real_root)? };
    if secrets.iter().any(|s| {
        let p = s.path.to_string_lossy();
        p.contains(',') || p.contains('\n')
    }) {
        return Err(AppError::msg("ชื่อไฟล์ข้อมูลลับมีอักขระที่ Docker mount ยังไม่รองรับ"));
    }

    // โฟลเดอร์ปลอมเพื่อ "บัง" ไฟล์ลับ
    let mask_root = if secrets.is_empty() {
        None
    } else {
        let dir = tempdir("agent-sandbox-mask-")?;
        std::fs::write(dir.join("empty-file"), "")?;
        std::fs::create_dir_all(dir.join("empty-dir"))?;
        Some(dir)
    };

    let name = format!(
        "agent-sandbox-{}",
        rand::random::<[u8; 10]>()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    );

    let mut args: Vec<String> = vec![
        "run".into(),
        if scratch { "--pull=never" } else { "--pull=missing" }.into(),
        "--rm".into(),
        "--name".into(),
        name.clone(),
        "--network".into(),
        network.clone(),
        "--read-only".into(),
        "--cap-drop=ALL".into(),
        "--security-opt=no-new-privileges".into(),
        "--pids-limit=256".into(),
        "--memory=3g".into(),
        "--cpus=2".into(),
        "--tmpfs".into(),
        "/tmp:rw,nosuid,nodev,size=1g".into(),

        "--env".into(),
        "HOME=/tmp".into(),
        "--env".into(),
        "TMPDIR=/tmp".into(),
        "--env".into(),
        "CARGO_HOME=/tmp/cargo".into(),
        "--env".into(),
        "CARGO_TARGET_DIR=/tmp/cargo-target".into(),
        "--env".into(),
        "GOPATH=/tmp/go".into(),
        "--env".into(),
        "GOCACHE=/tmp/go-cache".into(),
        "--env".into(),
        "npm_config_cache=/tmp/npm-cache".into(),
        "--env".into(),
        "PIP_CACHE_DIR=/tmp/pip-cache".into(),
        "--env".into(),
        "MAVEN_CONFIG=/tmp/maven".into(),
        "--workdir".into(),
        if scratch { "/tmp" } else { "/workspace" }.into(),
        "--user".into(),
        "1000:1000".into(),
    ];

    if !scratch {
        args.push("--mount".into());
        args.push(format!("type=bind,source={root_str},target=/workspace"));
    }
    if let Some(mask) = &mask_root {
        let empty_file = mask.join("empty-file");
        let empty_dir = mask.join("empty-dir");
        for secret in &secrets {
            let relative = secret
                .path
                .strip_prefix(&real_root)
                .unwrap_or(&secret.path)
                .to_string_lossy()
                .replace('\\', "/");
            let source = if secret.directory {
                empty_dir.to_string_lossy().to_string()
            } else {
                empty_file.to_string_lossy().to_string()
            };
            args.push("--mount".into());
            args.push(format!(
                "type=bind,source={source},target=/workspace/{relative},readonly"
            ));
        }
    }

    args.push("--entrypoint".into());
    args.push("/bin/sh".into());
    args.push(image.clone());
    args.push("-lc".into());
    args.push(cmd.to_string());

    let t0 = Instant::now();
    let result = run_docker(&args, &name, timeout, signal).await;

    if let Some(mask) = &mask_root {
        let _ = std::fs::remove_dir_all(mask);
    }

    let run = result?;
    let stdout = scrub_secrets(&run.stdout.chars().take(6000).collect::<String>());
    let stderr = scrub_secrets(&run.stderr.chars().take(2000).collect::<String>());
    Ok(SandboxOutcome {
        code: run.code,
        stdout,
        stderr,
        ms: t0.elapsed().as_millis() as u64,
        image,
        network,
        cancelled: run.cancelled,
        timed_out: run.timed_out,
    })
}

/// ผลลัพธ์ดิบของการรัน `docker`
struct DockerRun {
    code: i32,
    stdout: String,
    stderr: String,
    cancelled: bool,
    timed_out: bool,
}

/// รัน `docker` — รองรับ timeout และการยกเลิก (ปุ่ม stop)
async fn run_docker(
    args: &[String],
    name: &str,
    timeout: Duration,
    signal: &Arc<AtomicBool>,
) -> Result<DockerRun> {
    let mut command = tokio::process::Command::new("docker");
    command
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let child = command
        .spawn()
        .map_err(|e| AppError::msg(format!("docker ไม่สามารถรันได้: {e}")))?;

    let wait = child.wait_with_output();
    tokio::pin!(wait);

    let deadline = Instant::now() + timeout;
    loop {
        tokio::select! {
            res = &mut wait => {
                let out = res.map_err(|e| AppError::msg(format!("docker ไม่สามารถรันได้: {e}")))?;
                return Ok(DockerRun {
                    code: out.status.code().unwrap_or(1),
                    stdout: String::from_utf8_lossy(&out.stdout).to_string(),
                    stderr: String::from_utf8_lossy(&out.stderr).to_string(),
                    cancelled: false,
                    timed_out: false,
                });
            }
            _ = tokio::time::sleep(Duration::from_millis(150)) => {
                if signal.load(Ordering::Relaxed) {
                    let _ = stop_container(name).await;
                    return Ok(DockerRun {
                        code: 1,
                        stdout: String::new(),
                        stderr: String::new(),
                        cancelled: true,
                        timed_out: false,
                    });
                }
                if Instant::now() >= deadline {
                    let _ = stop_container(name).await;
                    return Ok(DockerRun {
                        code: 1,
                        stdout: String::new(),
                        stderr: String::new(),
                        cancelled: false,
                        timed_out: true,
                    });
                }
            }
        }
    }
}

/// พยายามหยุด/ลบ container ที่ค้าง (docker stop + rm)
async fn stop_container(name: &str) -> Result<()> {
    let _ = tokio::process::Command::new("docker")
        .args(["stop", "--time", "2", name])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .await;
    let _ = tokio::process::Command::new("docker")
        .args(["rm", "--force", name])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .await;
    Ok(())
}

/// โฟลเดอร์ชั่วคราว
fn tempdir(prefix: &str) -> Result<PathBuf> {
    let stamp = format!(
        "{prefix}{}-{}",
        std::process::id(),
        crate::agent::playbook::now_ms()
    );
    let dir = std::env::temp_dir().join(stamp);
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// ตรวจว่าข้อความ error เกี่ยวกับ Docker daemon หรือไม่
pub fn is_docker_unavailable(stderr: &str) -> bool {
    let s = stderr.to_lowercase();
    s.contains("permission denied")
        || s.contains("cannot connect")
        || s.contains("is the docker daemon running")
        || s.contains("error during connect")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_image_from_command() {
        let root = std::env::temp_dir();
        assert_eq!(
            choose_image(&root, "npm test", None).unwrap(),
            "node:24-bookworm-slim"
        );
        assert_eq!(
            choose_image(&root, "cargo test", None).unwrap(),
            "rust:1-slim"
        );
        assert_eq!(
            choose_image(&root, "python3 -m pytest", None).unwrap(),
            "python:3.13-slim"
        );
        assert_eq!(
            choose_image(&root, "go test ./...", None).unwrap(),
            "golang:1.25-bookworm"
        );
        assert_eq!(
            choose_image(&root, "mvn -q package", None).unwrap(),
            "maven:3-eclipse-temurin-21"
        );
    }

    #[test]
    fn rejects_invalid_configured_image() {
        let root = std::env::temp_dir();
        assert!(choose_image(&root, "npm test", Some("bad image!")).is_err());
    }

    #[test]
    fn detects_docker_daemon_errors() {
        assert!(is_docker_unavailable(
            "Cannot connect to the Docker daemon at unix:///var/run/docker.sock"
        ));
        assert!(!is_docker_unavailable("compilation error"));
    }
}
