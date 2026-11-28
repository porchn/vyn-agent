# Crop and upscale a region of a PNG so small UI details can be read.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\crop.ps1 -Src a.png -X 0 -Y 0 -W 400 -H 120 -Zoom 3 -Out out.png
# NOTE: keep this file ASCII-only - PowerShell 5.1 reads .ps1 as ANSI without BOM.
param(
  [Parameter(Mandatory=$true)][string]$Src,
  [Parameter(Mandatory=$true)][int]$X,
  [Parameter(Mandatory=$true)][int]$Y,
  [Parameter(Mandatory=$true)][int]$Wd,
  [Parameter(Mandatory=$true)][int]$Ht,
  [int]$Zoom = 3,
  [Parameter(Mandatory=$true)][string]$OutPath
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$srcBmp = [System.Drawing.Bitmap]::new($Src)
$cx = $X; $cy = $Y; $cw = $Wd; $ch = $Ht
if ($cx -lt 0) { $cx = 0 }
if ($cy -lt 0) { $cy = 0 }
if ($cx + $cw -gt $srcBmp.Width) { $cw = $srcBmp.Width - $cx }
if ($cy + $ch -gt $srcBmp.Height) { $ch = $srcBmp.Height - $cy }
if ($cw -lt 1) { $cw = 1 }
if ($ch -lt 1) { $ch = 1 }
Write-Output ("crop rect: {0},{1} {2}x{3}  (source {4}x{5})" -f $cx, $cy, $cw, $ch, $srcBmp.Width, $srcBmp.Height)

$ow = $cw * $Zoom
$oh = $ch * $Zoom
$dstBmp = [System.Drawing.Bitmap]::new($ow, $oh)
$gr = [System.Drawing.Graphics]::FromImage($dstBmp)
$gr.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$gr.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
$dstRect = [System.Drawing.Rectangle]::new(0, 0, $ow, $oh)
$srcRect = [System.Drawing.Rectangle]::new($cx, $cy, $cw, $ch)
$gr.DrawImage($srcBmp, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
$gr.Dispose()
$dstBmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
$dstBmp.Dispose()
$srcBmp.Dispose()
Write-Output "cropped -> $OutPath ($ow x $oh)"
