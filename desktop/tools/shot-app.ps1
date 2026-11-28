# จับภาพหน้าต่างแอป Tauri เป็น PNG (สำหรับตรวจงานด้วยตา)
# ใช้: powershell -NoProfile -ExecutionPolicy Bypass -File tools\shot-app.ps1 [-Exe <path>] [-Out <png>] [-Wait 8] [-Click "x,y;x,y"]
param(
  [string]$Exe = "D:\Github\thai-agentic\desktop\src-tauri\target\release\thai-agentic.exe",
  [string]$Out = "D:\Github\thai-agentic\desktop\tools\shot-app.png",
  [int]$Wait = 8,
  [string]$Click = "",
  [int]$AfterClick = 3,
  [switch]$Keep
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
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
for ($i = 0; $i -lt 30; $i++) {
  if ($hwnd -ne [IntPtr]::Zero) { break }
  $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) { $hwnd = $p.MainWindowHandle }
  else { Start-Sleep -Milliseconds 400 }
}

if ($hwnd -eq [IntPtr]::Zero) {
  Write-Output "no main window found"
  if (-not $Keep) { Stop-Process -Id $proc.Id -Force }
  exit 2
}

[void][Win]::ShowWindow($hwnd, 3)
[void][Win]::SetForegroundWindow($hwnd)
Start-Sleep -Seconds 2

if ($Click -ne "") {
  foreach ($pair in $Click.Split(";")) {
    if ($pair.Trim() -eq "") { continue }
    $xy = $pair.Split(",")
    $x = [int]$xy[0]
    $y = [int]$xy[1]
    Write-Output "click $x,$y"
    [Win]::Click($x, $y)
    Start-Sleep -Milliseconds 700
  }
  Start-Sleep -Seconds $AfterClick
}

$rect = New-Object Win+RECT
[void][Win]::GetWindowRect($hwnd, [ref]$rect)
$w = $rect.R - $rect.L
$h = $rect.B - $rect.T
Write-Output "window rect: $($rect.L),$($rect.T) ${w}x${h}"

$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $g.GetHdc()
[void][Win]::PrintWindow($hwnd, $hdc, 2)
$g.ReleaseHdc($hdc)
$g.Dispose()

$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "saved: $Out ($((Get-Item $Out).Length) bytes)"

if (-not $Keep) { Stop-Process -Id $proc.Id -Force }
