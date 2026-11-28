# Retry cargo build until Smart App Control grants the unsigned proc-macro DLLs
# enough reputation to load (CI blocks the load, then MS cloud reputation flips it).
$ErrorActionPreference = 'Continue'
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
$env:CARGO_NET_RETRY = "20"
$env:CARGO_HTTP_TIMEOUT = "120"
$src = "D:\Github\thai-agentic\desktop\src-tauri"
$log = "D:\Github\thai-agentic\desktop\cargo-retry.log"
"=== cargo retry run started $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" | Out-File -FilePath $log -Encoding utf8

for ($i = 1; $i -le 40; $i++) {
  "--- attempt $i @ $(Get-Date -Format 'HH:mm:ss') ---" | Out-File -FilePath $log -Append -Encoding utf8
  Push-Location $src
  $out = & cargo build --release 2>&1
  $code = $LASTEXITCODE
  Pop-Location
  $out | Out-File -FilePath $log -Append -Encoding utf8
  "--- attempt $i exit=$code ---" | Out-File -FilePath $log -Append -Encoding utf8
  if ($code -eq 0) {
    "=== BUILD OK on attempt $i ===" | Out-File -FilePath $log -Append -Encoding utf8
    exit 0
  }
  # nudge the reputation services, then wait for the cloud verdict to land
  try { Start-Service Sense -ErrorAction SilentlyContinue } catch {}
  try {
    $mp = "$env:ProgramFiles\Windows Defender\MpCmdRun.exe"
    if (Test-Path $mp) { & $mp -Scan -ScanType 3 -File "D:\Github\thai-agentic\desktop\src-tauri\target\release\deps" -DisableRemediation *> $null }
  } catch {}
  Start-Sleep -Seconds 45
}
"=== BUILD FAILED after 40 attempts ===" | Out-File -FilePath $log -Append -Encoding utf8
exit 1
