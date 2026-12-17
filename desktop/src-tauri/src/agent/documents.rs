use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

pub(super) fn format(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    matches!(ext.as_str(), "docx" | "xlsx" | "pdf").then_some(ext)
}
async fn run(mut cmd: Command, input: Vec<u8>) -> Result<Vec<u8>> {
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let mut child = cmd
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut pipe = child.stdin.take().unwrap();
    let work = async move {
        pipe.write_all(&input).await?;
        drop(pipe);
        child.wait_with_output().await
    };
    let out = tokio::time::timeout(std::time::Duration::from_secs(30), work)
        .await
        .map_err(|_| AppError::msg("Document conversion timed out"))??;
    if !out.status.success() {
        return Err(AppError::msg(
            "Document conversion failed. Check the file format and installed tools.",
        ));
    }
    Ok(out.stdout)
}

async fn office(ext: &str, data: &str, read: bool) -> Result<Vec<u8>> {
    let script = include_str!("office.ps1")
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect::<Vec<_>>();
    let mut cmd = Command::new(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        &STANDARD.encode(script),
    ]);
    // Use ASCII on the stdin pipe even with legacy Windows code pages.
    let request = json!({"format":ext,"read":read,"data":data}).to_string();
    let mut ascii = String::new();
    for c in request.encode_utf16() {
        if c < 128 {
            ascii.push(c as u8 as char)
        } else {
            ascii.push_str(&format!("\\u{c:04x}"))
        }
    }
    run(cmd, ascii.into_bytes()).await
}

async fn windows_pdf(content: &str) -> Result<Vec<u8>> {
    let dir = tempfile::tempdir()?;
    let target = dir.path().join("report.pdf");
    let script = include_str!("print-pdf.ps1")
        .trim_start_matches('\u{feff}')
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect::<Vec<_>>();
    let mut cmd = Command::new(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe");
    cmd.env("VYN_PDF_OUT", &target).args([
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        &STANDARD.encode(script),
    ]);
    run(cmd, STANDARD.encode(content).into_bytes()).await?;
    let bytes = std::fs::read(target)?;
    if !bytes.starts_with(b"%PDF-") {
        return Err(AppError::msg("Invalid PDF output"));
    }
    Ok(bytes)
}

#[cfg(all(test, windows))]
#[tokio::test]
#[ignore = "requires Microsoft Print to PDF and Poppler"]
async fn pdf_roundtrip() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("sample.pdf");
    let bytes = windows_pdf(&"Vyn 123\n".repeat(90)).await.unwrap();
    std::fs::write(&file, bytes).unwrap();
    assert_eq!(read(&file, "pdf").await.unwrap().matches("Vyn").count(), 90);
}

async fn pdf(content: &str) -> Result<Vec<u8>> {
    let dir = tempfile::tempdir()?;
    let page = dir.path().join("report.html");
    let target = dir.path().join("report.pdf");
    let escaped = content
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    std::fs::write(
        &page,
        format!(
            r#"<!doctype html><meta charset="utf-8"><style>@page{{size:A4;margin:20mm}}body{{white-space:pre-wrap;overflow-wrap:anywhere;font:12pt/1.6 Tahoma,sans-serif}}</style><body>{escaped}"#
        ),
    )?;
    let mut cmd = Command::new(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe");
    cmd.args([
        "--headless",
        "--disable-background-networking",
        "--no-first-run",
        "--no-pdf-header-footer",
    ])
    .arg(format!(
        "--user-data-dir={}",
        dir.path().join("profile").display()
    ))
    .arg(format!("--print-to-pdf={}", target.display()))
    .arg(&page);
    run(cmd, vec![]).await?;
    let bytes = std::fs::read(target)?;
    if !bytes.starts_with(b"%PDF-") {
        return Err(AppError::msg("Invalid PDF output"));
    }
    Ok(bytes)
}

pub(super) async fn read(path: &Path, ext: &str) -> Result<String> {
    let meta = std::fs::metadata(path)?;
    if !meta.is_file() || meta.len() > 8_388_608 {
        return Err(AppError::msg("Expected regular document up to 8 MiB"));
    }
    let data = std::fs::read(path)?;
    let bytes = if ext == "pdf" {
        let program = [
            r"C:\Program Files\poppler\Library\bin\pdftotext.exe",
            r"C:\Program Files\Git\ucrt64\bin\pdftotext.exe",
        ]
        .into_iter()
        .find(|p| Path::new(p).is_file())
        .ok_or_else(|| AppError::msg("Install Poppler pdftotext to read PDF text"))?;
        let mut cmd = Command::new(program);
        // Xpdf on Windows requires a named input. Use a private snapshot of the checked bytes.
        let temp = tempfile::tempdir()?;
        let input = temp.path().join("input.pdf");
        std::fs::write(&input, data)?;
        cmd.args(["-enc", "UTF-8", "-l", "100"]).arg(input).arg("-");
        run(cmd, Vec::new()).await?
    } else {
        office(ext, &STANDARD.encode(data), true).await?
    };
    String::from_utf8(bytes).map_err(|_| AppError::msg("Invalid UTF-8 output"))
}

pub(super) async fn write(path: &Path, ext: &str, content: &str) -> Result<usize> {
    if content.len() > 262144 || content.is_empty() {
        return Err(AppError::msg("Expected document content up to 256 KiB"));
    }
    if path.exists() {
        return Err(AppError::msg("Choose a new document name"));
    }
    let bytes = if ext == "pdf" {
        match pdf(content).await {
            Ok(bytes) => bytes,
            Err(_) => windows_pdf(content).await?,
        }
    } else {
        office(ext, content, false).await?
    };
    if ext != "pdf" && !bytes.starts_with(b"PK") {
        return Err(AppError::msg("Invalid Office package"));
    }
    let parent = path.parent().ok_or_else(|| AppError::msg("Invalid path"))?;
    std::fs::create_dir_all(parent)?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)?;
    std::io::Write::write_all(&mut temp, &bytes)?;
    temp.persist_noclobber(path).map_err(|e| e.error)?;
    Ok(bytes.len())
}

#[cfg(all(test, windows))]
#[tokio::test]
async fn office_roundtrip() {
    let dir = tempfile::tempdir().unwrap();
    for ext in ["docx", "xlsx"] {
        let path = dir.path().join(format!("sample.{ext}"));
        let input = "\u{e44}\u{e17}\u{e22} <test> & =1+2\nrow";
        write(&path, ext, input).await.unwrap();
        assert!(write(&path, ext, "overwrite").await.is_err());
        assert_eq!(
            read(&path, ext)
                .await
                .unwrap()
                .replace("\r\n", "\n")
                .trim_end(),
            input
        );
    }
}
