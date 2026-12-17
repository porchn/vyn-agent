# Verify the release without changing the installed profile or installing the package.
param([string]$ReleaseDir = "$PSScriptRoot\..\src-tauri\target\release")
$ErrorActionPreference = "Stop"
$exe = Get-Item -LiteralPath (Join-Path $ReleaseDir "vyn-agent.exe")
$version = (Get-Content -Raw "$PSScriptRoot\..\src-tauri\tauri.conf.json" | ConvertFrom-Json).version
if ($exe.VersionInfo.FileVersion -ne $version) { throw "Wrong executable version" }
$bytes = [IO.File]::ReadAllBytes($exe.FullName)
$raw = [Text.Encoding]::ASCII.GetString($bytes)
if (!$raw.Contains("--self-check")) { throw "Missing startup check" }
if (!$raw.Contains("Microsoft.Windows.Common-Controls")) { throw "Missing common controls manifest" }
$process = Start-Process -FilePath $exe.FullName -ArgumentList "--self-check" -WindowStyle Hidden -PassThru
if (!$process.WaitForExit(30000)) { throw "Startup check timed out" }
if ($process.ExitCode -ne 0) { throw "Startup check failed: $($process.ExitCode)" }
Write-Output "PASS $version Windows loader and isolated database initialization"
$msi = Get-Item -LiteralPath (Join-Path $ReleaseDir "bundle\msi\Vyn-Agent-$version-Setup-x64.msi")
if ($msi.LastWriteTimeUtc -lt $exe.LastWriteTimeUtc) { throw "Outdated installer" }
& "$PSScriptRoot\test-msi-ui.ps1" -Msi $msi.FullName
Get-FileHash -LiteralPath $msi.FullName -Algorithm SHA256 | Format-List
& "$PSScriptRoot\test-payload.ps1" -Msi $msi.FullName -Exe $exe.FullName
