# Click an element in the Tauri app by name (via UI Automation) and capture a PNG
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\click-app.ps1 -Button "X" -Out shot.png
# NOTE: keep this file ASCII-only - PowerShell 5.1 reads .ps1 as ANSI without BOM.
param(
  [string]$Exe = "D:\Github\thai-agentic\desktop\src-tauri\target\release\thai-agentic.exe",
  [string]$Button = "",
  [string]$ButtonHex = "",
  [string]$Out = "D:\Github\thai-agentic\desktop\tools\shot-app.png",
  [int]$Wait = 8,
  [int]$AfterClick = 3,
  [switch]$Keep
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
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

if ($ButtonHex -ne "") {
  $bytes = New-Object byte[] ($ButtonHex.Length / 2)
  for ($i = 0; $i -lt $bytes.Length; $i++) {
    $bytes[$i] = [Convert]::ToByte($ButtonHex.Substring($i * 2, 2), 16)
  }
  $Button = [System.Text.Encoding]::UTF8.GetString($bytes)
  Write-Output "decoded target: $Button"
}

if ($Button -ne "") {
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $all = $root.FindAll(
    [System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.Condition]::TrueCondition
  )

  $target = $null
  $fallback = $null
  foreach ($b in $all) {
    $raw = $b.Current.Name
    if ([string]::IsNullOrEmpty($raw)) { continue }
    $name = $raw.Trim()
    if ($name -eq $Button) { $target = $b; break }
    if ($null -eq $fallback -and $name -like "*$Button*") { $fallback = $b }
  }
  if ($null -eq $target) { $target = $fallback }

  if ($null -eq $target) {
    Write-Output "not found: $Button"
    if (-not $Keep) { Stop-Process -Id $proc.Id -Force }
    exit 3
  }

  Write-Output "found: $($target.Current.Name)"
  $r = $target.Current.BoundingRectangle
  Write-Output "rect: $($r.X),$($r.Y) $($r.Width)x$($r.Height)"

  $pattern = $null
  if ($target.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
    $pattern.Invoke()
    Write-Output "invoked"
  } else {
    $cx = [int]($r.X + $r.Width / 2)
    $cy = [int]($r.Y + $r.Height / 2)
    Write-Output "fallback click $cx,$cy"
    [Win]::Click($cx, $cy)
  }

  Start-Sleep -Seconds $AfterClick
}

$rect = New-Object Win+RECT
[void][Win]::GetWindowRect($hwnd, [ref]$rect)
$w = $rect.R - $rect.L
$h = $rect.B - $rect.T

$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $g.GetHdc()
[void][Win]::PrintWindow($hwnd, $hdc, 2)
$g.ReleaseHdc($hdc)
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "saved: ${Out} ($((Get-Item $Out).Length) bytes)"

if (-not $Keep) { Stop-Process -Id $proc.Id -Force }
