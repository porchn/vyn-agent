# Dump every button (name + screen rect) of the running desktop app via UI Automation.
# Names are written to a UTF-8 file so Thai labels survive PowerShell 5.1 ANSI console output.
# NOTE: keep this file ASCII-only - PowerShell 5.1 reads .ps1 as ANSI without BOM.
param(
  [string]$Exe = "D:\Github\thai-agentic\desktop\src-tauri\target\release\thai-agentic.exe",
  [int]$Wait = 9
)

$ErrorActionPreference = "Continue"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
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
[void][Win]::SetForegroundWindow($hwnd)
Start-Sleep -Seconds 2

$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
$cond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::Button
)
$buttons = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)

$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("button count = " + $buttons.Count)
$i = 0
foreach ($b in $buttons) {
  $r = $b.Current.BoundingRectangle
  $lines.Add("[" + $i + "] name=" + $b.Current.Name + " | x=" + [int]$r.X + " y=" + [int]$r.Y + " w=" + [int]$r.Width + " h=" + [int]$r.Height)
  $i++
}
$out = Join-Path $PSScriptRoot "uia-buttons.txt"
[System.IO.File]::WriteAllLines($out, $lines, (New-Object System.Text.UTF8Encoding($false)))
Write-Output ("wrote " + $out)

Stop-Process -Id $proc.Id -Force
Write-Output "done"
