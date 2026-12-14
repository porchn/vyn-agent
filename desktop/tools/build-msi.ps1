# Build a per-user x64 MSI offline with the Windows Installer automation API.
param([string]$Exe = "$PSScriptRoot\..\src-tauri\target\release\vyn-agent.exe",
      [string]$OutDir = "$PSScriptRoot\..\src-tauri\target\release\bundle\msi")
$ErrorActionPreference = "Stop"
$program = Get-Item -LiteralPath $Exe
if ($program.VersionInfo.ProductName -ne "Vyn Agent") { throw "Expected a Vyn Agent release" }
$version = (Get-Content "$PSScriptRoot\..\src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json).version
$out = (New-Item -ItemType Directory -Force $OutDir).FullName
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
  & "$env:SystemRoot\System32\makecab.exe" /D CompressionType=MSZIP VynExe payload.cab | Out-Null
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
  $code = [guid]::NewGuid().ToString("B").ToUpperInvariant()
  Add-MsiTable Property "Property|Value" "s72|l0" Property @(
    "ProductCode|$code","ProductName|Vyn Agent","Manufacturer|Vyn Agent","ProductVersion|$version",
    "ProductLanguage|1033","UpgradeCode|$upgrade","ARPPRODUCTICON|Vyn.ico","ARPNOMODIFY|1","SecureCustomProperties|PREVIOUSVYN")
  Add-MsiTable Directory "Directory|Directory_Parent|DefaultDir" "s72|S72|l255" Directory @(
    "TARGETDIR||SourceDir","LocalAppDataFolder|TARGETDIR|.","INSTALLDIR|LocalAppDataFolder|VYNAGENT~Vyn Agent:.",
    "ProgramMenuFolder|TARGETDIR|.")
  Add-MsiTable Component "Component|ComponentId|Directory_|Attributes|Condition|KeyPath" "s72|S38|s72|i2|S255|S72" Component @(
    "Main|{4A02B7C5-4B62-4660-B762-19C3CB0B35E4}|INSTALLDIR|260||UserInstall")
  Add-MsiTable Registry "Registry|Root|Key|Name|Value|Component_" "s72|i2|l255|L255|L0|s72" Registry @(
    "UserInstall|1|Software\Vyn Agent|Location|[INSTALLDIR]|Main")
  Add-MsiTable Feature "Feature|Feature_Parent|Title|Description|Display|Level|Directory_|Attributes" "s38|S38|L64|L255|I2|i2|S72|i2" Feature @(
    "Application||Vyn Agent||1|1|INSTALLDIR|0")
  Add-MsiTable FeatureComponents "Feature_|Component_" "s38|s72" "Feature_|Component_" @("Application|Main")
  Add-MsiTable File "File|Component_|FileName|FileSize|Version|Language|Attributes|Sequence" "s72|s72|l255|i4|S72|S20|I2|i2" File @(
    "VynExe|Main|VYNAGENT.EXE~vyn-agent.exe|$($program.Length)|$version.0||512|1")
  Add-MsiTable Media "DiskId|LastSequence|DiskPrompt|Cabinet|VolumeLabel|Source" "i2|i2|L64|S255|S32|S72" DiskId @("1|1||#payload.cab||")
  Add-MsiTable Icon "Name|Data" "s72|v0" Name @()
  Add-MsiStream Icon Vyn.ico (Resolve-Path "$PSScriptRoot\..\src-tauri\icons\icon.ico").Path
  Add-MsiStream _Streams payload.cab "$work\payload.cab"
  Add-MsiTable Shortcut "Shortcut|Directory_|Name|Component_|Target|Arguments|Description|Hotkey|Icon_|IconIndex|ShowCmd|WkDir" "s72|s72|l128|s72|s72|S255|L255|I2|S72|I2|I2|S72" Shortcut @(
    "StartVyn|ProgramMenuFolder|VYNAGENT~Vyn Agent|Main|[#VynExe]||Vyn Agent||Vyn.ico|0|1|INSTALLDIR")
  Add-MsiTable Upgrade "UpgradeCode|VersionMin|VersionMax|Language|Attributes|Remove|ActionProperty" "s38|S20|S20|S255|i4|S255|s72" "UpgradeCode|VersionMin|VersionMax|Language|Attributes" @(
    "$upgrade||$version||512||PREVIOUSVYN")
  $cost = @("FindRelatedProducts||25","CostInitialize||800","FileCost||900","CostFinalize||1000")
  Add-MsiTable InstallUISequence "Action|Condition|Sequence" "s72|S255|I2" Action ($cost + @("ExecuteAction||1300"))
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
  $dest = Join-Path $out "Vyn-Agent-$version-x64.msi"
  Copy-Item -LiteralPath $package -Destination $dest -Force
  Get-Item -LiteralPath $dest
} finally {
  Pop-Location
  foreach ($object in @($sum,$db,$wi)) { if ($object) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($object) } }
  if ((Split-Path $work -Leaf) -match '^vyn-msi-[a-f0-9-]{36}$' -and (Split-Path $work -Parent) -eq [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\')) {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
}
