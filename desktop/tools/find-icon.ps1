# Find the bounding box of a coloured icon inside a PNG region by scanning pixels.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\find-icon.ps1 -Src a.png -X 2400 -Y 20 -W 176 -H 70 -R 120 -G 60 -B 170 -Tol 60
# NOTE: keep this file ASCII-only - PowerShell 5.1 reads .ps1 as ANSI without BOM.
# NOTE: PowerShell variable names are case-insensitive, so the scan cursor must
# not share a name with the region parameters (X/x, Y/y would self-corrupt).
param(
  [Parameter(Mandatory=$true)][string]$Src,
  [int]$X = 0, [int]$Y = 0, [int]$W = 0, [int]$H = 0,
  [int]$R = 255, [int]$G = 0, [int]$B = 0,
  [int]$Tol = 70,
  [int]$MinPixels = 3
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$img = [System.Drawing.Bitmap]::new($Src)
$rx = $X; $ry = $Y; $rw = $W; $rh = $H
if ($rw -le 0) { $rw = $img.Width - $rx }
if ($rh -le 0) { $rh = $img.Height - $ry }
if ($rx + $rw -gt $img.Width) { $rw = $img.Width - $rx }
if ($ry + $rh -gt $img.Height) { $rh = $img.Height - $ry }

$minX = 999999; $minY = 999999; $maxX = -1; $maxY = -1; $count = 0
for ($py = $ry; $py -lt ($ry + $rh); $py++) {
  for ($px = $rx; $px -lt ($rx + $rw); $px++) {
    $c = $img.GetPixel($px, $py)
    $dr = [Math]::Abs($c.R - $R); $dg = [Math]::Abs($c.G - $G); $db = [Math]::Abs($c.B - $B)
    if ($dr -le $Tol -and $dg -le $Tol -and $db -le $Tol) {
      $count++
      if ($px -lt $minX) { $minX = $px }
      if ($px -gt $maxX) { $maxX = $px }
      if ($py -lt $minY) { $minY = $py }
      if ($py -gt $maxY) { $maxY = $py }
    }
  }
}
$img.Dispose()

if ($count -lt $MinPixels) {
  Write-Output "NOT FOUND: no pixel close to rgb($R,$G,$B) in region $rx,$ry ${rw}x${rh}"
} else {
  $ccx = [int](($minX + $maxX) / 2)
  $ccy = [int](($minY + $maxY) / 2)
  Write-Output ("FOUND rgb({0},{1},{2}) pixels={3} bbox=({4},{5})-({6},{7}) size={8}x{9} center=({10},{11})" -f `
    $R, $G, $B, $count, $minX, $minY, $maxX, $maxY, ($maxX - $minX + 1), ($maxY - $minY + 1), $ccx, $ccy)
}
