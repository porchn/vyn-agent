$ErrorActionPreference = 'Continue'
$root = "D:\Github\thai-agentic"
$wt = Join-Path $env:TEMP "ta-bisect"

function Cleanup-Wt {
  git -C $root worktree remove $wt --force 2>&1 | Out-Null
  if (Test-Path $wt) { Remove-Item -Recurse -Force $wt }
}

$commits = @("5c7fd92", "c5b404d", "6d49b78", "257696d")
foreach ($c in $commits) {
  Cleanup-Wt
  git -C $root worktree add $wt $c 2>&1 | Out-Null
  if (-not (Test-Path (Join-Path $wt "research-agent.js"))) { Write-Output "$c : worktree missing"; continue }

  Push-Location $wt
  $cmOut = (node test-codemode.js 2>&1) | Out-String
  $cmExit = $LASTEXITCODE
  $wsOut = (node test-workspace.js 2>&1) | Out-String
  $wsExit = $LASTEXITCODE
  Pop-Location

  $clean = { param($s) ($s -replace "$([char]27)\[[0-9;]*m", "") }
  $cmTail = (($cmOut -split "`n") | Where-Object { $_ -match "ผลรวม" } | Select-Object -Last 1)
  $wsTail = (($wsOut -split "`n") | Where-Object { $_ -match "^ผ่าน" } | Select-Object -Last 1)
  $cmFail = (($cmOut -split "`n") | Where-Object { $_ -match "^\s*FAIL:" } | Select-Object -Last 3) -join " / "
  $wsFail = (($wsOut -split "`n") | Where-Object { $_ -match "^\s*FAIL:" } | Select-Object -Last 3) -join " / "

  Write-Output "--- $c ---"
  Write-Output ("  codemode exit=$cmExit  " + (& $clean $cmTail))
  if ($cmFail) { Write-Output ("    " + (& $clean $cmFail)) }
  Write-Output ("  workspace exit=$wsExit  " + (& $clean $wsTail))
  if ($wsFail) { Write-Output ("    " + (& $clean $wsFail)) }
}

Cleanup-Wt
Write-Output "done"
