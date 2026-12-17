$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$element=[System.Windows.Automation.AutomationElement]
$scope=[System.Windows.Automation.TreeScope]
$type=[System.Windows.Automation.ControlType]
$condition=[System.Windows.Automation.PropertyCondition]::new($element::NameProperty,$env:VYN_WINDOW)
$windows=$element::RootElement.FindAll($scope::Children,$condition)
if($windows.Count -ne 1){throw "Expected one exact window title"}
$window=$windows[0]
if($window.Current.ProcessId -eq [int]$env:VYN_OWNER){throw "Cannot control Vyn"}
if ($env:VYN_ACTION -eq 'window_vision') {
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class VynCapture { [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags); }'
    $size=$window.Current.BoundingRectangle
    if ($window.Current.IsOffscreen -or $size.Width -lt 1 -or $size.Height -lt 1 -or $size.Width*$size.Height -gt 16000000) { throw "Window unavailable" }
    $bitmap=[Drawing.Bitmap]::new([int]$size.Width,[int]$size.Height)
    $graphics=[Drawing.Graphics]::FromImage($bitmap)
    $dc=$graphics.GetHdc()
    try {
        if ($window.Current.Name -cne $env:VYN_WINDOW -or ![VynCapture]::PrintWindow([IntPtr]$window.Current.NativeWindowHandle,$dc,2)) { throw "Capture failed" }
    } finally { $graphics.ReleaseHdc($dc); $graphics.Dispose() }
    $form=[Windows.Forms.Form]::new()
    $form.Text='Review before sharing this window with the selected AI provider'
    $form.Width=900
    $form.Height=680
    $form.StartPosition='CenterScreen'
    $preview=[Windows.Forms.PictureBox]::new()
    $preview.Dock='Fill'
    $preview.SizeMode='Zoom'
    $preview.Image=$bitmap
    $send=[Windows.Forms.Button]::new()
    $send.Text='Send this image to AI'
    $send.Dock='Bottom'
    $send.Height=44
    $send.DialogResult='OK'
    $form.Controls.Add($preview)
    $form.Controls.Add($send)
    if ($form.ShowDialog() -ne 'OK') { throw "Cancelled" }
    $stream=[IO.MemoryStream]::new()
    $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
    [Console]::Write([Convert]::ToBase64String($stream.ToArray()))
    $stream.Dispose()
    $bitmap.Dispose()
    $form.Dispose()
    exit 0
}
$buttons=[System.Windows.Automation.PropertyCondition]::new($element::ControlTypeProperty,$type::Button)
$links=[System.Windows.Automation.PropertyCondition]::new($element::ControlTypeProperty,$type::Hyperlink)
$edits=[System.Windows.Automation.PropertyCondition]::new($element::ControlTypeProperty,$type::Edit)
$clickable=[System.Windows.Automation.OrCondition]::new($buttons,$links)
$items=$window.FindAll($scope::Descendants,[System.Windows.Automation.OrCondition]::new($clickable,$edits))
$visible=@($items | Where-Object { !$_.Current.IsPassword -and !$_.Current.IsOffscreen -and $_.Current.IsEnabled -and $_.Current.Name })
if($env:VYN_CONTROL){
    $target=@($visible | Where-Object { $_.Current.Name -ceq $env:VYN_CONTROL })
    if($target.Count -ne 1 -or $window.Current.Name -cne $env:VYN_WINDOW){throw "Missing or ambiguous control"}
    if ($env:VYN_ACTION -eq 'control_fill') {
        if ($target[0].Current.IsPassword -or $target[0].Current.ControlType -ne $type::Edit) { throw "Expected non-password text field" }
        $pattern=$target[0].GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        if($pattern.Current.IsReadOnly){throw "Read only"}
        $pattern.SetValue($env:VYN_INPUT)
        if($pattern.Current.Value -cne $env:VYN_INPUT){throw "Value not confirmed"}
        Write-Output "Field updated. Form not submitted."
        exit 0
    }
    if ($target[0].Current.ControlType -eq $type::Edit){throw "Not clickable"}
    $target[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Write-Output "Invoke requested. Verify the result."
} else {
    $visible | Select-Object -First 60 | ForEach-Object {
        $name=$_.Current.Name
        if($name.Length -le 128){ [pscustomobject]@{name=$name;kind=$_.Current.ControlType.ProgrammaticName} | ConvertTo-Json -Compress }
    }
}
