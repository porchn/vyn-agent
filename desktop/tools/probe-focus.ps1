# Probe: which window is foreground, and does the cursor actually move?
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\probe-focus.ps1
# NOTE: keep this file ASCII-only - PowerShell 5.1 reads .ps1 as ANSI without BOM.
param(
  [string]$Exe = "D:\Github\thai-agentic\desktop\src-tauri\target\release\thai-agentic.exe",
  [int]$Wait = 9
)

$ErrorActionPreference = "Continue"
Add-Type -Path (Join-Path $PSScriptRoot "win-cap.cs")

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win2 {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool c);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
}
"@

$proc = Start-Process -FilePath $Exe -PassThru
Write-Output "launched pid=$($proc.Id)"
Start-Sleep -Seconds $Wait

$hwnd = [IntPtr]::Zero
for ($i = 0; $i - 30; $i++) {
  if ($hwnd -ne [IntPtr]::Zero) { break }
  $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) { $hwnd = $p.MainWindowHandle }
  else { Start-Sleep -Milliseconds 400 }
}
Write-Output "app hwnd = $hwnd"

$fg = [Win2]::GetForegroundWindow()
Write-Output "foreground hwnd = $fg  (same as app: $($fg -eq $hwnd))"

$fgPid = 0
[void][Win2]::GetWindowThreadProcessId($fg, [ref]$fgPid)
Write-Output "foreground pid = $fgPid (app pid = $($proc.Id))"
try { Write-Output "foreground proc = $((Get-Process -Id $fgPid).ProcessName)" } catch { Write-Output "foreground proc = <unknown>" }

# try attaching input to the foreground thread so focus ops are allowed
$fgThread = [Win2]::GetWindowThreadProcessId($fg, [ref]$fgPid)
$curThread = [Win2]::GetCurrentThreadId()
[void][Win2]::AttachThreadInput($curThread, $fgThread, $true)
[void][Win2]::BringWindowToTop($hwnd)
[void][Win2]::ShowWindow($hwnd, 3)
$ok = [Win]::SetForegroundWindow($hwnd)
[void][Win2]::AttachThreadInput($curThread, $fgThread, $false)
Write-Output "SetForegroundWindow (after attach) -> $ok"

$fg2 = [Win2]::GetForegroundWindow()
Write-Output "foreground now = $fg2  (same as app: $($fg2 -eq $hwnd))"

# cursor move test
$pt = New-Object Win2+POINT
[void][Win2]::GetCursorPos([ref]$pt)
Write-Output "cursor before = $($pt.X),$($pt.Y)"
[void][Win2]::SetCursorPos(2502, 49)
Start-Sleep -Milliseconds 300
[void][Win2]::GetCursorPos([ref]$pt)
Write-Output "cursor after  = $($pt.X),$($pt.Y)"

Stop-Process -Id $proc.Id -Force
Write-Output "done"
