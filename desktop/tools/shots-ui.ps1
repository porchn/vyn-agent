# Capture screenshots of every main view in the desktop app (for design review).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\shots-ui.ps1
# NOTE: keep this file ASCII-only - PowerShell 5.1 reads .ps1 as ANSI without BOM.
param(
  # NOTE: Windows Smart App Control blocks the freshly built exe in target\release
  # (no reputation yet) — run the installed copy instead.
  [string]$Exe = "$env:LOCALAPPDATA\Thai Agentic\thai-agentic.exe",
  [string]$OutDir = "D:\Github\thai-agentic\desktop\tools",
  [int]$Wait = 9,
  [int]$AnswerWait = 110
)

$ErrorActionPreference = "Continue"
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Path (Join-Path $PSScriptRoot "win-cap.cs")

$proc = Start-Process -FilePath $Exe -PassThru
Write-Output "launched pid=$($proc.Id)"
Start-Sleep -Seconds $Wait

$proc.Refresh()
if ($proc.HasExited) { Write-Output "app exited early"; exit 1 }

$hwnd = [IntPtr]::Zero
for ($i = 0; $i - 30; $i++) {
  if ($hwnd -ne [IntPtr]::Zero) { break }
  $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) { $hwnd = $p.MainWindowHandle }
  else { Start-Sleep -Milliseconds 400 }
}
if ($hwnd -eq [IntPtr]::Zero) { Write-Output "no window"; Stop-Process -Id $proc.Id -Force; exit 2 }

[void][Win]::ShowWindow($hwnd, 3)
[void][Win]::ForceForeground($hwnd)
Start-Sleep -Seconds 2

$rect = New-Object Win+RECT
[void][Win]::GetWindowRect($hwnd, [ref]$rect)
$ox = $rect.L
$oy = $rect.T
Write-Output "window origin $ox,$oy"

function Save-Shot([string]$name) {
  # The window can get restored/un-maximised by stray input, so force it back
  # to full size before every capture and report the rect we ended up with.
  [void][Win]::ShowWindow($hwnd, 3)
  [void][Win]::ForceForeground($hwnd)
  Start-Sleep -Milliseconds 700

  $r = New-Object Win+RECT
  [void][Win]::GetWindowRect($hwnd, [ref]$r)
  $w = $r.R - $r.L
  $h = $r.B - $r.T
  Write-Output "  capture $name rect=$($r.L),$($r.T) ${w}x${h}"
  for ($pass = 1; $pass -le 2; $pass++) {
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $hdc = $g.GetHdc()
    [void][Win]::PrintWindow($hwnd, $hdc, 2)
    $g.ReleaseHdc($hdc)
    $g.Dispose()
    if ($pass -eq 2) {
      $path = Join-Path $OutDir $name
      $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    }
    $bmp.Dispose()
    if ($pass -eq 1) { Start-Sleep -Milliseconds 700 }
  }
  Write-Output "saved: $name"
}

function Click-At([int]$x, [int]$y, [int]$settle = 1500) {
  [void][Win]::ShowWindow($hwnd, 3)
  [void][Win]::ForceForeground($hwnd)
  Start-Sleep -Milliseconds 300
  [Win]::ClickHover($x, $y)
  Start-Sleep -Milliseconds $settle
  [Win]::MoveTo($ox + 700, $oy + 500)
  Start-Sleep -Milliseconds 400
}

# Read the theme straight off the screen (not via PrintWindow, which can disturb
# the very window we are about to click).
function Get-Theme {
  [void][Win]::ShowWindow($hwnd, 3)
  [void][Win]::ForceForeground($hwnd)
  Start-Sleep -Milliseconds 400
  $bmp = New-Object System.Drawing.Bitmap(1, 1)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen(1500, 608, 0, 0, (New-Object System.Drawing.Size(1, 1)))
  $g.Dispose()
  $c = $bmp.GetPixel(0, 0)
  $bmp.Dispose()
  if (($c.R + $c.G + $c.B) -gt 400) { return "light" }
  return "dark"
}

# --- พิกัดปุ่มในแถบบน (bitmap -> screen = origin + bitmap) ---
#   ปุ่มเปิดโปรเจกต์ (📂) : ปุ่มแรกใน top bar (topbar เริ่มที่ sidebar 268px)
#   สลับธีม (☀️/🌙)       : bitmap x ~2510
#   บัญชี (👤)            : bitmap x ~2540
$PROJ_BTN   = $ox + 306;  $PROJ_BTN_Y  = $oy + 57
$THEME_BTN  = $ox + 2510; $THEME_BTN_Y = $oy + 57
$ACCOUNT    = $ox + 2540; $ACCOUNT_Y   = $oy + 57
$COMPOSER   = $ox + 1150; $COMPOSER_Y  = $oy + 1324
$NEW_CHAT   = $ox + 248;  $NEW_CHAT_Y  = $oy + 57
$SIDEBAR_W  = 268
$MAIN_LEFT  = $ox + $SIDEBAR_W + 8

# keep the hover step-away inside the window (never on the taskbar)
[Win]::StepMinX = $ox + 12
[Win]::StepMaxY = $oy + 1392

function Ensure-Theme([string]$want) {
  for ($i = 0; $i -lt 4; $i++) {
    $t = Get-Theme
    Write-Host "  theme now = $t (want $want)"
    if ($t -eq $want) { return $true }
    Click-At $THEME_BTN $THEME_BTN_Y 1500
  }
  $t = Get-Theme
  Write-Host "  theme now = $t (want $want) -- gave up"
  return ($t -eq $want)
}

# 0) normalise to the dark theme (the default) before capturing
Ensure-Theme "dark" | Out-Null

# 0.5) แชทใหม่ (ผ่านปุ่ม + ใน sidebar -> เลือกโปรเจกต์) เพื่อให้ภาพสะอาด
Click-At $NEW_CHAT $NEW_CHAT_Y 1800
Save-Shot "ui-0-picker.png"
[void][Win]::ForceForeground($hwnd)
Start-Sleep -Milliseconds 400
[System.Windows.Forms.SendKeys]::SendWait("{TAB}")
Start-Sleep -Milliseconds 500
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Start-Sleep -Seconds 2

# 1) chat only (dark)
Save-Shot "ui-1-chat.png"

# 2) light theme
Ensure-Theme "light" | Out-Null
Save-Shot "ui-5-light.png"
Ensure-Theme "dark" | Out-Null

# 3) project panel open next to the chat, then drag the divider
Click-At $PROJ_BTN $PROJ_BTN_Y 2200
Save-Shot "ui-2-split.png"
$benchW = 2560 - $SIDEBAR_W
$splitX = $MAIN_LEFT + [int]($benchW * 0.5)
Write-Output "dragging splitter from $splitX to $($splitX - 420)"
[void][Win]::ForceForeground($hwnd)
Start-Sleep -Milliseconds 300
[Win]::Drag($splitX, $oy + 700, $splitX - 420, $oy + 700)
Start-Sleep -Seconds 1
Save-Shot "ui-3-split-resized.png"

# 4) close project + account dialog
Click-At $PROJ_BTN $PROJ_BTN_Y 1600
Click-At $ACCOUNT $ACCOUNT_Y 1600
Save-Shot "ui-4-account.png"
[System.Windows.Forms.SendKeys]::SendWait("{ESC}")
Start-Sleep -Seconds 1

# 5) chat with a real answer (status line + action buttons under the answer)
Click-At $COMPOSER $COMPOSER_Y 1200
$t = Get-Theme
Write-Host "  theme after composer click = $t"
if ($t -ne "dark") { Write-Host "  !! composer click missed, restoring dark"; Ensure-Theme "dark" | Out-Null; Click-At $COMPOSER $COMPOSER_Y 1200 }
[void][Win]::ForceForeground($hwnd)
Start-Sleep -Milliseconds 400
[System.Windows.Forms.SendKeys]::SendWait("say hi")
Start-Sleep -Milliseconds 600
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Write-Output "sent question, waiting $AnswerWait s"
Start-Sleep -Seconds $AnswerWait
Save-Shot "ui-6-answer.png"

Stop-Process -Id $proc.Id -Force
Write-Output "done"
