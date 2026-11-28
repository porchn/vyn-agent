# Verify the auth/API-key flow in the real app:
#   1) open the Account dialog -> must show where the key comes from
#   2) send a chat message -> must get an answer (NOT HTTP 401)
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\verify-auth.ps1
# NOTE: keep this file ASCII-only - PowerShell 5.1 reads .ps1 as ANSI without BOM.
param(
  [string]$Exe = "D:\Github\thai-agentic\desktop\src-tauri\target\release\thai-agentic.exe",
  [string]$OutDir = "D:\Github\thai-agentic\desktop\tools",
  [int]$Wait = 8,
  [int]$AnswerWait = 90,
  [string]$Question = "say hi"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Path (Join-Path $PSScriptRoot "win-cap.cs")

$proc = Start-Process -FilePath $Exe -PassThru
Write-Output "launched pid=$($proc.Id)"
Start-Sleep -Seconds $Wait

$proc.Refresh()
if ($proc.HasExited) {
  Write-Output "app exited early (code $($proc.ExitCode))"
  exit 1
}

$hwnd = [IntPtr]::Zero
for ($i = 0; $i - 30; $i++) {
  if ($hwnd -ne [IntPtr]::Zero) { break }
  $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) { $hwnd = $p.MainWindowHandle }
  else { Start-Sleep -Milliseconds 400 }
}
if ($hwnd -eq [IntPtr]::Zero) {
  Write-Output "no main window found"
  Stop-Process -Id $proc.Id -Force
  exit 2
}

[void][Win]::ShowWindow($hwnd, 3)
[void][Win]::SetForegroundWindow($hwnd)
Start-Sleep -Seconds 2

$rect = New-Object Win+RECT
[void][Win]::GetWindowRect($hwnd, [ref]$rect)
Write-Output "window rect: $($rect.L),$($rect.T)"

function Save-Shot([string]$path) {
  $r = New-Object Win+RECT
  [void][Win]::GetWindowRect($hwnd, [ref]$r)
  $w = $r.R - $r.L
  $h = $r.B - $r.T
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $hdc = $g.GetHdc()
  [void][Win]::PrintWindow($hwnd, $hdc, 2)
  $g.ReleaseHdc($hdc)
  $g.Dispose()
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output "saved: $path"
}

# window is maximized at -8,-8 -> image pixel (px,py) = screen (px-8, py-8)
$ox = $rect.L
$oy = $rect.T

# ---- 1) open the Account dialog (user badge, top-right) ----
$badgeX = $ox + 2486
$badgeY = $oy + 57
Write-Output "click user badge $badgeX,$badgeY"
[Win]::Click($badgeX, $badgeY)
Start-Sleep -Seconds 3
Save-Shot (Join-Path $OutDir "shot-account.png")

# ---- 2) close the dialog (click empty area on the left) ----
[Win]::Click($ox + 600, $oy + 700)
Start-Sleep -Seconds 1

# ---- 3) focus the chat input and send a question ----
$inputX = $ox + 1700
$inputY = $oy + 1327
Write-Output "click chat input $inputX,$inputY"
[Win]::Click($inputX, $inputY)
Start-Sleep -Milliseconds 800
[System.Windows.Forms.SendKeys]::SendWait($Question)
Start-Sleep -Milliseconds 500
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Write-Output "sent question #1"
Start-Sleep -Seconds 12

# ---- 4) send a SECOND question in the same session (proves running was reset) ----
[Win]::Click($inputX, $inputY)
Start-Sleep -Milliseconds 800
[System.Windows.Forms.SendKeys]::SendWait($Question)
Start-Sleep -Milliseconds 500
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Write-Output "sent question #2, waiting $AnswerWait s"
Start-Sleep -Seconds $AnswerWait
Save-Shot (Join-Path $OutDir "shot-answer.png")

Stop-Process -Id $proc.Id -Force
Write-Output "done"
