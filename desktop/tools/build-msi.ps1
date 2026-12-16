# Build a per-user x64 MSI offline with the Windows Installer automation API.
param([string]$Exe = "$PSScriptRoot\..\src-tauri\target\release\vyn-agent.exe",
      [string]$OutDir = "$PSScriptRoot\..\src-tauri\target\release\bundle\msi")
$ErrorActionPreference = "Stop"
$program = Get-Item -LiteralPath $Exe
if ($program.VersionInfo.ProductName -ne "Vyn Agent") { throw "Expected a Vyn Agent release" }
# MSI identity is stable for this release so the same package can repair it.
# For a later release, bump the installer version and assign a new ProductCode.
$version = "0.1.7"
if ($program.VersionInfo.FileVersion -ne $version) { throw "Build the matching application before packaging" }
$code = "{E065992F-287F-4CAF-B337-9AF7F5DBEAF6}"
$out = (New-Item -ItemType Directory -Force $OutDir).FullName
$dest = Join-Path $out "Vyn-Agent-$version-x64.msi"
if (Test-Path -LiteralPath $dest) {
  throw "Already published. Reuse the original MSI for repair or bump ProductVersion and ProductCode."
}
$work = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("vyn-msi-" + [guid]::NewGuid()))).FullName
$package = "$work\Vyn-Agent.msi"
function Invoke-MsiMethod($obj,$name,[object[]]$values) {
  $obj.GetType().InvokeMember($name,"InvokeMethod",$null,$obj,([object[]]@($values | ForEach-Object {if ($null -ne $_) { $_.PSObject.BaseObject }})))
}
function Add-MsiTable($name,$columns,$types,$keys,[string[]]$rows) {
  $file = "$name.idt"
  $lines = @($columns,$types,"$name|$keys") + $rows
  [IO.File]::WriteAllLines((Join-Path $work $file),[string[]]($lines | ForEach-Object { $_.Replace('|',"`t").Replace("~","|") }),[Text.Encoding]::ASCII)
  Invoke-MsiMethod $db Import @($work,$file)
}
function Add-MsiStream($table,$name,$path) {
  $view = Invoke-MsiMethod $db OpenView @("INSERT INTO ``$table`` (``Name``, ``Data``) VALUES (?, ?)")
  $record = Invoke-MsiMethod $wi CreateRecord @(2)
  $record.GetType().InvokeMember("StringData","SetProperty",$null,$record,@(1,$name))
  Invoke-MsiMethod $record SetStream @(2,$path)
  Invoke-MsiMethod $view Execute @($record)
  Invoke-MsiMethod $view Close
}
Push-Location -LiteralPath $work
try {
  Copy-Item -LiteralPath $program.FullName -Destination .\VynExe
  $compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  $icon = (Resolve-Path "$PSScriptRoot\..\src-tauri\icons\icon.ico").Path
  & $compiler /nologo /target:winexe /optimize+ /r:System.Windows.Forms.dll "/win32icon:$icon" "/out:$work\VynLauncher" "$PSScriptRoot\VynLauncher.cs"
  if ($LASTEXITCODE -ne 0) { throw "Launcher compilation failed" }
  # Cabinet names must match the File table keys.
  @(
    '.Set CabinetNameTemplate=payload.cab'
    '.Set MaxDiskSize=0'
    '.Set MaxCabinetSize=0'
    '.Set DiskDirectoryTemplate=.'
    '.Set CompressionType=MSZIP'
    '.Set Compress=ON'
    'VynExe'
    'VynLauncher'
  ) | Set-Content -LiteralPath payload.ddf -Encoding ascii
  & "$env:SystemRoot\System32\makecab.exe" /F payload.ddf | Out-Null
  if ($LASTEXITCODE -ne 0) {throw "makecab failed"}
  $wi = New-Object -ComObject WindowsInstaller.Installer
  $db = Invoke-MsiMethod $wi OpenDatabase @($package,3)
  $sum = $db.GetType().InvokeMember("SummaryInformation","GetProperty",$null,$db,@(16))
  $info = @{2="Installation Database";3="Vyn Agent";4="Vyn Agent";7="x64;1033";9=([guid]::NewGuid().ToString("B").ToUpperInvariant());14=500;15=10;18="Vyn Agent"}
  foreach ($id in $info.Keys) {
    $sum.GetType().InvokeMember("Property","SetProperty",$null,$sum,@($id,$info[$id]))
  }
  Invoke-MsiMethod $sum Persist
  $upgrade = "{452959B7-0845-4458-824F-E16D44497B5C}"
  Add-MsiTable Property "Property|Value" "s72|l0" Property @(
    "ProductCode|$code","ProductName|Vyn Agent","Manufacturer|Vyn Agent","ProductVersion|$version",
    "ProductLanguage|1033","UpgradeCode|$upgrade","ARPPRODUCTICON|Vyn.ico","ARPNOMODIFY|1","SecureCustomProperties|PREVIOUSVYN;VYNPROFILE","VYNPROFILE|new")
  Add-MsiTable Directory "Directory|Directory_Parent|DefaultDir" "s72|S72|l255" Directory @(
    "TARGETDIR||SourceDir","LocalAppDataFolder|TARGETDIR|.","INSTALLDIR|LocalAppDataFolder|VYNAGENT~Vyn Agent:.",
    "ProgramMenuFolder|TARGETDIR|.")
  Add-MsiTable Component "Component|ComponentId|Directory_|Attributes|Condition|KeyPath" "s72|S38|s72|i2|S255|S72" Component @(
    "Main|{4A02B7C5-4B62-4660-B762-19C3CB0B35E4}|INSTALLDIR|260||UserInstall",
    "Launcher|{D52FDB8F-F7D2-42F3-9AEC-18D42C5169BB}|INSTALLDIR|256||VynLauncher")
  # Read the previous installation identity before RemoveExistingProducts.
  # AppSearch queries Signature even for a raw registry value. Keep it empty:
  # a matching file signature would make this a file search instead.
  Add-MsiTable Signature "Signature|FileName|MinVersion|MaxVersion|MinSize|MaxSize|MinDate|MaxDate|Languages" "s72|s255|S20|S20|I4|I4|I4|I4|S255" Signature @()
  Add-MsiTable RegLocator "Signature_|Root|Key|Name|Type" "s72|i2|s255|S255|I2" Signature_ @(
    "ProfileLookup|1|Software\Vyn Agent|Profile|18")
  Add-MsiTable AppSearch "Property|Signature_" "s72|s72" "Property|Signature_" @("VYNPROFILE|ProfileLookup")
  Add-MsiTable Registry "Registry|Root|Key|Name|Value|Component_" "s72|i2|l255|L255|L0|s72" Registry @(
    "UserInstall|1|Software\Vyn Agent|Location|[INSTALLDIR]|Main",
    "InstallProfile|1|Software\Vyn Agent|Profile|[VYNPROFILE]|Main")
  Add-MsiTable Feature "Feature|Feature_Parent|Title|Description|Display|Level|Directory_|Attributes" "s38|S38|L64|L255|I2|i2|S72|i2" Feature @(
    "Application||Vyn Agent||1|1|INSTALLDIR|0")
  Add-MsiTable FeatureComponents "Feature_|Component_" "s38|s72" "Feature_|Component_" @("Application|Main","Application|Launcher")
  Add-MsiTable File "File|Component_|FileName|FileSize|Version|Language|Attributes|Sequence" "s72|s72|l255|i4|S72|S20|I2|i2" File @(
    "VynExe|Main|VYNAGENT.EXE~vyn-agent.exe|$($program.Length)|$version.0||512|1",
    "VynLauncher|Launcher|VYNLAUNC.EXE~Vyn Agent.exe|$((Get-Item -LiteralPath VynLauncher).Length)|||512|2")
  Add-MsiTable Media "DiskId|LastSequence|DiskPrompt|Cabinet|VolumeLabel|Source" "i2|i2|L64|S255|S32|S72" DiskId @("1|2||#payload.cab||")
  Add-MsiTable Icon "Name|Data" "s72|v0" Name @()
  Add-MsiStream Icon Vyn.ico (Resolve-Path "$PSScriptRoot\..\src-tauri\icons\icon.ico").Path
  Add-MsiStream _Streams payload.cab "$work\payload.cab"
  Add-MsiTable Shortcut "Shortcut|Directory_|Name|Component_|Target|Arguments|Description|Hotkey|Icon_|IconIndex|ShowCmd|WkDir" "s72|s72|l128|s72|s72|S255|L255|I2|S72|I2|I2|S72" Shortcut @(
    "StartVyn|ProgramMenuFolder|VYNAGENT~Vyn Agent|Launcher|[#VynLauncher]||Vyn Agent||Vyn.ico|0|1|INSTALLDIR")
  Add-MsiTable Upgrade "UpgradeCode|VersionMin|VersionMax|Language|Attributes|Remove|ActionProperty" "s38|S20|S20|S255|i4|S255|s72" "UpgradeCode|VersionMin|VersionMax|Language|Attributes" @(
    "$upgrade||$version||512||PREVIOUSVYN")
  # Opening this MSI again repairs the installed version. Explicit uninstall stays separate.
  Add-MsiTable CustomAction "Action|Type|Source|Target" "s72|i2|S72|L255" Action @(
    "RepairMode|51|REINSTALLMODE|amus","RepairFeatures|51|REINSTALL|ALL")
  $repair = "Installed AND NOT REMOVE AND NOT ADDLOCAL AND NOT REINSTALL AND NOT UPGRADINGPRODUCTCODE"
  $cost = @("FindRelatedProducts||25","AppSearch||50","RepairMode|$repair|90","RepairFeatures|$repair|91",
    "CostInitialize||800","FileCost||900","CostFinalize||1000")
  $dialogs = @(
    @{ Id = "SetupComplete"; Sequence = -1; Message = "Installation completed successfully. Open Vyn Agent from the Start menu." }
    @{ Id = "SetupCancelled"; Sequence = -2; Message = "Installation was cancelled." }
    @{ Id = "SetupFailed"; Sequence = -3; Message = "Installation did not complete. Check the Windows Installer error and try again." }
  )
  Add-MsiTable Dialog "Dialog|HCentering|VCentering|Width|Height|Attributes|Title|Control_First|Control_Default|Control_Cancel" "s72|i2|i2|i2|i2|I4|L128|s50|S50|S50" Dialog @(
    $dialogs | ForEach-Object { "$($_.Id)|50|50|320|120|3|Vyn Agent Setup|Finish|Finish|Finish" })
  Add-MsiTable Control "Dialog_|Control|Type|X|Y|Width|Height|Attributes|Property|Text|Control_Next|Help" "s72|s50|s20|i2|i2|i2|i2|I4|S50|L0|S50|L50" "Dialog_|Control" @(
    $dialogs | ForEach-Object {
      "$($_.Id)|Message|Text|16|18|288|59|3||$($_.Message)||"
      "$($_.Id)|Finish|PushButton|242|91|62|17|3||Close|Finish|"
    })
  Add-MsiTable ControlEvent "Dialog_|Control_|Event|Argument|Condition|Ordering" "s72|s50|s50|l255|S255|i2" "Dialog_|Control_|Event|Argument|Condition" @(
    $dialogs | ForEach-Object { "$($_.Id)|Finish|EndDialog|Return|1|1" })

  $outcomeRows = @($dialogs | ForEach-Object { "$($_.Id)||$($_.Sequence)" })
  Add-MsiTable InstallUISequence "Action|Condition|Sequence" "s72|S255|I2" Action (
    $cost + @("ExecuteAction||1300") + $outcomeRows)
  Add-MsiTable InstallExecuteSequence "Action|Condition|Sequence" "s72|S255|I2" Action ($cost + @(
    "InstallValidate||1400","InstallInitialize||1500","RemoveExistingProducts|PREVIOUSVYN|1510",
    "ProcessComponents||1600","UnpublishFeatures||1800","RemoveRegistryValues||2600","RemoveShortcuts||3200",
    "RemoveFiles||3500","InstallFiles||4000","CreateShortcuts||4500","WriteRegistryValues||5000",
    "RegisterUser||6000","RegisterProduct||6100","PublishFeatures||6300","PublishProduct||6400","InstallFinalize||6600"))
  Add-MsiTable AdminUISequence "Action|Condition|Sequence" "s72|S255|I2" Action @(
    "CostInitialize||800","FileCost||900","CostFinalize||1000","ExecuteAction||1300")
  Add-MsiTable AdminExecuteSequence "Action|Condition|Sequence" "s72|S255|I2" Action @(
    "CostInitialize||800","FileCost||900","CostFinalize||1000","InstallValidate||1400","InstallInitialize||1500",
    "InstallAdminPackage||3900","InstallFiles||4000","InstallFinalize||6600")
  Invoke-MsiMethod $db Commit
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($sum)
  $sum = $null
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($db)
  $db = $null
  # Exercise the real read-only installer actions before publishing the MSI.
  $wi.GetType().InvokeMember("UILevel","SetProperty",$null,$wi,@(2))
  $probe = Join-Path $work 'check.msi'
  Copy-Item -LiteralPath $package -Destination $probe
  $session = $wi.GetType().InvokeMember("OpenPackage","InvokeMethod",$null,$wi,@([string]$probe,1))
  try {
    foreach ($action in 'FindRelatedProducts','AppSearch','CostInitialize','FileCost','CostFinalize') {
      $result = Invoke-MsiMethod $session DoAction @($action)
      if ($result -ne 1) { throw "Windows Installer $action failed ($result)" }
    }
  } finally {
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($session)
  }
  [IO.File]::Copy($package, $dest, $false)
  Get-Item -LiteralPath $dest
} finally {
  Pop-Location
  foreach ($object in @($sum,$db,$wi)) { if ($object) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($object) } }
  if ((Split-Path $work -Leaf) -match '^vyn-msi-[a-f0-9-]{36}$' -and (Split-Path $work -Parent) -eq [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\')) {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
}
