$ErrorActionPreference = 'Stop'
$root = "D:\Github\thai-agentic"
$out = Join-Path $root "desktop-rust-port.zip"
if (Test-Path $out) { Remove-Item $out -Force }

# รวมเฉพาะโค้ด + config (ไม่รวม node_modules / target / dist / ไอคอนที่ generate)
$include = @(
  "desktop\package.json",
  "desktop\tsconfig.json",
  "desktop\tsconfig.node.json",
  "desktop\vite.config.ts",
  "desktop\index.html",
  "desktop\public",
  "desktop\src",
  "desktop\src-tauri\Cargo.toml",
  "desktop\src-tauri\build.rs",
  "desktop\src-tauri\tauri.conf.json",
  "desktop\src-tauri\capabilities",
  "desktop\src-tauri\src",
  "desktop\src-tauri\tests",
  "desktop\src-tauri\js-eval-runner.js",
  "desktop\src-tauri\icons",
  "desktop\tools",
  "docs\rust-port-plan.md",
  "docs\agent-workflow.html",
  # เอกสารส่งมอบ (อัปเดตรอบ 10) — ให้แพ็คจากตัวเองได้ครบ
  "README.md",
  "AGENT-ROADMAP.md",
  # engine ฝั่ง JS ที่แก้ในรอบ 9 (เพิ่ม compressTask ให้ parity กับ Rust) + เทสต์ใหม่
  "research-agent.js",
  "task-manager.js",
  "token-budget.js",
  "test-token-budget.js",
  "security-guards.js",
  "workspace-files.js",
  "js-eval-runner.js",
  "tests",
  "test-run-reliability.js",
  "test-task-manager.js",
  "server.js",
  "test-compress.js",
  # รอบ 10 — โมดูล AFFECT (อารมณ์ + บริบทจริง) + progressive disclosure + spec mode + streaming tool-output
  "affect.js",
  "test-affect.js",
  "test-skills.js",
  "ui.html",
  # รอบ 11 — AFFECT ชั้น LLM (โมเดลตัดสินใจอารมณ์/คำขอ) + เอกสารสเปก
  "affect-llm.js",
  "test-affect-llm.js",
  "docs\superpowers\specs\2026-11-25-affect-llm-design.md",
  # round 12 - agent context awareness (goal/pending + project block + file_read paging + loop guard)
  "test-tools.js",
  "docs\superpowers\specs\2026-11-28-agent-context-awareness-design.md",
  "docs\superpowers\plans\2026-11-28-agent-context-awareness.md",
  # round 13 - per-project isolation (scope) + token diet
  "test-playbook.js",
  "test-evals.js",
  "test-tier1.js",
  "test-codemode.js",
  "docs\superpowers\specs\2026-11-29-project-isolation-and-token-diet.md",
  "docs\superpowers\plans\2026-11-29-project-isolation-and-token-diet.md",
  # round 14 - single model (AFFECT uses the main model)
  "test-affect.js",
  "docs\superpowers\specs\2026-12-06-single-model-affect-design.md",
  "docs\superpowers\plans\2026-12-06-single-model-affect.md",
  # round 15 - main/sub delegation (decompose -> delegate -> verify -> merge)
  "docs\superpowers\specs\2026-12-08-main-sub-delegation-design.md",
  "docs\superpowers\plans\2026-12-08-main-sub-delegation.md"
)

$stage = Join-Path $env:TEMP "ta-zip-stage"
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Path $stage | Out-Null

$copied = 0
foreach ($rel in $include) {
  $src = Join-Path $root $rel
  if (-not (Test-Path $src)) { Write-Output "skip (missing): $rel"; continue }
  $dst = Join-Path $stage $rel
  $parent = Split-Path $dst -Parent
  if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
  if ((Get-Item $src).PSIsContainer) {
    Copy-Item -Recurse -Path $src -Destination $parent -Force
    $copied += (Get-ChildItem -Recurse -File $src).Count
  } else {
    Copy-Item -Path $src -Destination $dst -Force
    $copied++
  }
}

# ไม่เอาภาพ screenshot (ไฟล์ชั่วคราว) และ build output
Get-ChildItem -Recurse -File $stage -Include *.png, *.zip, *.log -ErrorAction SilentlyContinue |
  Where-Object { $_.FullName -notmatch "icons" } |
  ForEach-Object { Remove-Item $_.FullName -Force }

# ไม่เอาไฟล์ state ของเครื่อง (id ของแชท/workspace ทดสอบ)
Get-ChildItem -Recurse -File $stage -Filter "probe-ids.json" -ErrorAction SilentlyContinue |
  ForEach-Object { Remove-Item $_.FullName -Force }

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $out, [System.IO.Compression.CompressionLevel]::Optimal, $false)
Remove-Item -Recurse -Force $stage

$zi = Get-Item $out
Write-Output ("zip: {0}  {1:N2} MB  files={2}" -f $zi.FullName, ($zi.Length / 1MB), $copied)
