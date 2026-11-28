# Probe: click candidate screen coordinates and report how much the window
# actually changed, so we can find the real hit target of a control.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\probe-click.ps1 -Targets "acct:2532,46;acct:2530,50"
# NOTE: keep this file ASCII-only - PowerShell 5.1 reads .ps1 as ANSI without BOM.
param(
  [Parameter(Mandatory=$true)][string]$Targets,
  [string]$Exe = "$env:LOCALAPPDATA\Thai Agentic\thai-agentic.exe",
  [string]$OutDir = "D:\Github\thai-agentic\desktop\tools",
  [int]$Wait = 9,
  [int]$Settle = 1200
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
Write-Output "window origin $($rect.L),$($rect.T)"

function Grab([string]$path) {
  [void][Win]::ShowWindow($hwnd, 3)
  [void][Win]::ForceForeground($hwnd)
  Start-Sleep -Milliseconds 700
  $r = New-Object Win+RECT
  [void][Win]::GetWindowRect($hwnd, [ref]$r)
  $bw = $r.R - $r.L; $bh = $r.B - $r.T
  $bmp = $null
  for ($pass = 1; $pass -le 2; $pass++) {
    $b = New-Object System.Drawing.Bitmap($bw, $bh)
    $g = [System.Drawing.Graphics]::FromImage($b)
    $hdc = $g.GetHdc()
    [void][Win]::PrintWindow($hwnd, $hdc, 2)
    $g.ReleaseHdc($hdc)
    $g.Dispose()
    if ($pass -eq 2) { $bmp = $b } else { $b.Dispose() }
    if ($pass -eq 1) { Start-Sleep -Milliseconds 700 }
  }
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function Diff-Pct([string]$a, [string]$b) {
  $ba = [System.Drawing.Bitmap]::new($a)
  $bb = [System.Drawing.Bitmap]::new($b)
  $step = 4
  $diff = 0; $total = 0
  for ($y = 0; $y -lt $ba.Height; $y += $step) {
    for ($x = 0; $x -lt $ba.Width; $x += $step) {
      $ca = $ba.GetPixel($x, $y); $cb = $bb.GetPixel($x, $y)
      $total++
      if ([Math]::Abs($ca.R - $cb.R) + [Math]::Abs($ca.G - $cb.G) + [Math]::Abs($ca.B - $cb.B) -gt 24) { $diff++ }
    }
  }
  $ba.Dispose(); $bb.Dispose()
  if ($total -eq 0) { return 0 }
  return [int](100 * $diff / $total)
}

$base = Join-Path $OutDir "probe-base.png"
Grab $base

$prev = $base
foreach ($t in $Targets.Split(';')) {
  if (-not $t.Trim()) { continue }
  $parts = $t.Split(':')
  $label = $parts[0]
  $xy = $parts[1].Split(',')
  $cx = [int]$xy[0]; $cy = [int]$xy[1]
  [void][Win]::ShowWindow($hwnd, 3)
  [void][Win]::ForceForeground($hwnd)
  Start-Sleep -Milliseconds 300
  [Win]::ClickHover($cx, $cy)
  Start-Sleep -Milliseconds $Settle
  [Win]::MoveTo($cx - 600, $cy + 200)
  Start-Sleep -Milliseconds 300
  $shot = Join-Path $OutDir ("probe-{0}.png" -f $label)
  Grab $shot
  $pct = Diff-Pct $prev $shot
  Write-Output ("{0} @ ({1},{2}) -> changed {3}%" -f $label, $cx, $cy, $pct)
  $prev = $shot
  # dismiss whatever opened, so the next probe starts from a clean screen
  [void][Win]::ForceForeground($hwnd)
  Start-Sleep -Milliseconds 200
  [System.Windows.Forms.SendKeys]::SendWait("{ESC}")
  Start-Sleep -Milliseconds 800
}

Stop-Process -Id $proc.Id -Force
Write-Output "done"
