# Windows UI Automation smoke test against a short-lived, uniquely named fixture only.
$ErrorActionPreference='Stop'
$env:VYN_WINDOW='VynFixture-'+[guid]::NewGuid()
$env:VYN_OWNER=[string]$PID
$env:VYN_CONTROL=''
$env:VYN_ACTION='controls'
$fixture=@'
Add-Type -AssemblyName PresentationFramework
$form=[Windows.Window]::new()
$form.Title=$env:VYN_WINDOW
$form.ShowInTaskbar=$false
$form.Width=280
$form.Height=170
$panel=[Windows.Controls.StackPanel]::new()
$text=[Windows.Controls.TextBox]::new()
[Windows.Automation.AutomationProperties]::SetName($text,'Sample')
$password=[Windows.Controls.PasswordBox]::new()
[Windows.Automation.AutomationProperties]::SetName($password,'SecretTest')
$button=[Windows.Controls.Button]::new()
$button.Content='Verify'
$button.add_Click({if ($text.Text -eq 'VynTest'){$button.Content='Passed'}})
[void]$panel.Children.Add($text)
[void]$panel.Children.Add($password)
[void]$panel.Children.Add($button)
$form.Content=$panel
$timer=[Windows.Threading.DispatcherTimer]::new()
$timer.Interval=[TimeSpan]::FromSeconds(90)
$timer.add_Tick({$form.Close()})
$timer.Start()
[void]$form.ShowDialog()
'@
$proc=Start-Process powershell.exe -WindowStyle Hidden -PassThru -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand',[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($fixture)))
try {
  Start-Sleep -Seconds 6
  if($env:VYN_FIXTURE_TRACE){
    Add-Type -AssemblyName UIAutomationTypes
    Add-Type -AssemblyName UIAutomationClient
    $auto=[System.Windows.Automation.AutomationElement]
    $scope=[System.Windows.Automation.TreeScope]
    $w=$auto::RootElement.FindFirst($scope::Children,[System.Windows.Automation.PropertyCondition]::new($auto::NameProperty,$env:VYN_WINDOW))
    if($w){$w.FindAll($scope::Descendants,[System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current | Select-Object Name,IsOffscreen,IsPassword,IsEnabled,@{N='Type';E={$_.ControlType.ProgrammaticName}} } | Format-Table}
  }
  $script=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes((Get-Content "$PSScriptRoot/../src-tauri/src/controls.ps1" -Raw)))
  function Read-Fixture { $result=powershell.exe -NoProfile -NonInteractive -EncodedCommand $script; if ($LASTEXITCODE){throw "Control operation failed"}; return ($result -join ' ') }
  $list=Read-Fixture
  if ($list -notmatch 'Sample' -or $list -notmatch 'Verify' -or $list -match 'SecretTest'){throw "Unexpected control enumeration: $list"}
  $env:VYN_ACTION='control_fill'
  $env:VYN_CONTROL='Sample'
  $env:VYN_INPUT='VynTest'
  Read-Fixture
  $env:VYN_ACTION='controls'
  $env:VYN_CONTROL='Verify'
  Read-Fixture
  $env:VYN_CONTROL=''
  if ((Read-Fixture) -notmatch 'Passed'){throw 'Click did not verify input'}
  'PASS list, protected fields, input and click'
  # Only exercise local preview with the synthetic window. Cancel before encoding or sending.
  $env:VYN_ACTION='window_vision'
  $source=Get-Content "$PSScriptRoot/../src-tauri/src/controls.ps1" -Raw
  $marker='if ($form.ShowDialog()'
  if(!$source.Contains($marker)){throw "Preview handler changed"}
  $hook=@'
$form.add_Shown({
    if ($preview.Image.Width -lt 100 -or $preview.Image.Height -lt 50) {throw "Invalid preview size"}
    $colors=[Collections.Generic.HashSet[int]]::new()
    for($y=0;$y -lt $bitmap.Height;$y+=4){
        for($x=0;$x -lt $bitmap.Width;$x+=4){[void]$colors.Add($bitmap.GetPixel($x,$y).ToArgb())}
    }
    if ($colors.Count -lt 2){throw "Blank fixture image"}
    [Console]::WriteLine("PREVIEW_OK")
    $form.DialogResult=[Windows.Forms.DialogResult]::Cancel
    $form.Close()
})
'@
  $source=$source.Replace($marker,($hook+[Environment]::NewLine+$marker))
  $script=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($source))
  $result=powershell.exe -NoProfile -NonInteractive -EncodedCommand $script 2>&1
  $code=$LASTEXITCODE
  $combined=$result | Out-String
  if ($code -eq 0 -or $combined -notmatch 'PREVIEW_OK' -or $combined -notmatch 'Cancelled' -or $combined -match '/9j/') {throw "Preview cancellation failed: $($combined.Substring(0,[Math]::Min(700,$combined.Length)))"}
  'PASS nonblank local vision preview and cancellation without image output'
} finally {
  if (!$proc.HasExited){[void]$proc.CloseMainWindow()}
}
