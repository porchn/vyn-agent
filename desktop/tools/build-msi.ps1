# Build a per-user x64 MSI offline with the Windows Installer automation API.
param([string]$Exe = "$PSScriptRoot\..\src-tauri\target\release\vyn-agent.exe",
      [string]$OutDir = "$PSScriptRoot\..\src-tauri\target\release\bundle\msi")
$ErrorActionPreference = "Stop"
$program = Get-Item -LiteralPath $Exe
if ($program.VersionInfo.ProductName -ne "Vyn Agent") { throw "Expected a Vyn Agent release" }
# MSI identity is stable for this release so the same package can repair it.
# For a later release, bump the installer version and assign a new ProductCode.
$version = "1.0.0"
if ($program.VersionInfo.FileVersion -ne $version) { throw "Build the matching application before packaging" }
$code = "{07877E32-A1A0-4B3D-9259-77138474EE07}"
$out = (New-Item -ItemType Directory -Force $OutDir).FullName
$dest = Join-Path $out "Vyn-Agent-$version-Setup-x64.msi"
if (Test-Path -LiteralPath $dest) {
  throw "Already published. Reuse the original MSI for repair or bump ProductVersion and ProductCode."
}
$work = (New-Item -ItemType Directory -Path (Join-Path $out ("vyn-msi-" + [guid]::NewGuid()))).FullName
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
    "ProductLanguage|1033","UpgradeCode|$upgrade","ARPPRODUCTICON|Vyn.ico","ARPNOMODIFY|1","SecureCustomProperties|PREVIOUSVYN;NEWERVYN;VYNPROFILE","VYNPROFILE|new","DefaultUIFont|Normal","DoneTitle|Vyn Agent is ready","DoneText|Open Vyn Agent now or find it in the Start menu whenever you are ready.")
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
    "$upgrade||$version||0||PREVIOUSVYN",
    "$upgrade|$version|||2||NEWERVYN")
  Add-MsiTable LaunchCondition "Condition|Description" "s255|l255" Condition @(
    "Installed OR NOT NEWERVYN|A newer version of Vyn Agent is installed. Use the newer setup to repair it.",
    "Installed OR VersionNT64|Vyn Agent requires 64-bit Windows.")
  # Opening this MSI again repairs the installed version. Explicit uninstall stays separate.
  Add-MsiTable CustomAction "Action|Type|Source|Target" "s72|i2|S72|L255" Action @(
    "RemovalTitle|51|DoneTitle|Vyn Agent was removed","RemovalText|51|DoneText|Your project files and local data remain on this computer.",
    "OpenApp|210|VynLauncher|","InitializeLocalDB|1042|VynExe|--init-local-db","RepairMode|51|REINSTALLMODE|amus","RepairFeatures|51|REINSTALL|ALL")
  $repair = "Installed AND NOT REMOVE AND NOT ADDLOCAL AND NOT REINSTALL AND NOT UPGRADINGPRODUCTCODE"
  $cost = @("FindRelatedProducts||25","AppSearch||50","LaunchConditions||60","RepairMode|$repair|90","RepairFeatures|$repair|91",
    "CostInitialize||800","FileCost||900","CostFinalize||1000")
  # Native full UI only. Silent installs never prompt or launch the app.
  Add-MsiTable Binary "Name|Data" "s72|v0" Name @()
  # Package only the original 48px frame, without resampling or falling back to 16px.
  $ico = [IO.File]::ReadAllBytes($icon)
  $frame = 0
  for ($i=0; $i -lt [BitConverter]::ToUInt16($ico,4); $i++) {
    $offset = 6 + 16*$i
    if ($ico[$offset] -eq 48 -and $ico[$offset+1] -eq 48) { $frame=$offset; break }
  }
  if (!$frame) { throw "Installer needs the native 48px Vyn icon" }
  $length = [BitConverter]::ToInt32($ico,$frame+8)
  $start = [BitConverter]::ToInt32($ico,$frame+12)
  $mark = [byte[]]::new(22+$length)
  $mark[2]=1; $mark[4]=1; $mark[18]=22
  [Array]::Copy($ico,$frame,$mark,6,12)
  [Array]::Copy($ico,$start,$mark,22,$length)
  [IO.File]::WriteAllBytes("$work\VynMark.ico",$mark)
  Add-MsiStream Binary VynMark "$work\VynMark.ico"
  # Visible + FixedSize + IconSize48. Center the image even at high display scaling.
  $logoStyle = 1 -bor 0x100000 -bor 0x600000
  Add-MsiTable TextStyle "TextStyle|FaceName|Size|Color|StyleBits" "s72|s32|i2|I4|I2" TextStyle @(
    "Normal|Segoe UI|9|3153936|0","Heading|Segoe UI|15|3153936|1","Quiet|Segoe UI|9|6905940|0")
  $pages = @(
    @{ Id="Welcome"; Condition="NOT Installed AND NOT PREVIOUSVYN AND NOT REMOVE"; Seq=1100; Heading="Install Vyn Agent"; Body="Set up Vyn Agent for this Windows account. Setup adds a Start menu shortcut and prepares your local database."; Button="Install" }
    @{ Id="UpdateApp"; Condition="PREVIOUSVYN AND NOT Installed AND NOT REMOVE"; Seq=1110; Heading="Update Vyn Agent"; Body="Close Vyn Agent before updating. Setup replaces the app files and keeps your local chats, projects and settings."; Button="Update" }
    @{ Id="RepairApp"; Condition="Installed AND NOT REMOVE"; Seq=1120; Heading="Repair Vyn Agent"; Body="Close Vyn Agent before repairing. Setup restores the app files and Start menu shortcut and keeps your local data."; Button="Repair" }
    @{ Id="RemoveApp"; Condition="REMOVE"; Seq=1130; Heading="Uninstall Vyn Agent"; Body="Remove the app and its Start menu shortcut. Your project files and local data stay on this computer. Reinstalling starts a new profile."; Button="Uninstall" }
    @{ Id="SetupProgress"; Seq=1200; Heading="Setup in progress"; Body="Preparing Vyn Agent..." }
    @{ Id="SetupComplete"; Seq=-1; Heading="[DoneTitle]"; Body="[DoneText]" }
    @{ Id="SetupCancelled"; Seq=-2; Heading="Setup cancelled"; Body="Setup did not finish. You can run this installer again when you are ready." }
    @{ Id="SetupFailed"; Seq=-3; Heading="Setup could not finish"; Body="Close Vyn Agent, check available disk space and try again. If setup still fails, note the Windows Installer error for support." }
  )
  $dialogs = @("ConfirmStop|50|50|285|94|3|Vyn Agent Setup|Resume|Resume|Resume")
  $controls = @(
    "ConfirmStop|Question|Text|16|14|255|34|3||Cancel setup? Windows Installer will undo changes made during this installation.||",
    "ConfirmStop|Resume|PushButton|82|60|90|20|3||Continue setup|Stop|",
    "ConfirmStop|Stop|PushButton|179|60|90|20|3||Cancel setup|Resume|")
  $events = @("ConfirmStop|Resume|EndDialog|Return|1|1","ConfirmStop|Stop|EndDialog|Exit|1|1")
  $sequence = @("RemovalTitle|REMOVE|1080","RemovalText|REMOVE|1081")
  foreach ($p in $pages) {
    $id = $p.Id
    $sequence += "$id|$($p.Condition)|$($p.Seq)"
    $attributes = 3
    $first = "Finish"; $cancel = "Finish"
    if ($p.Button) { $first="Proceed"; $cancel="Cancel" }
    elseif ($id -eq "SetupProgress") { $attributes=1; $first="Cancel"; $cancel="Cancel" }

    $dialogs += "$id|50|50|370|216|$attributes|Vyn Agent Setup|$first|$first|$cancel"
    $controls += @(
      "$id|Logo|Icon|12|10|44|44|$logoStyle||VynMark||",
      "$id|Title|Text|60|14|294|26|3||{&Heading}$($p.Heading)||",
      "$id|Build|Text|61|40|290|15|3||{&Quiet}Version [ProductVersion]    /    Windows x64||",
      "$id|Rule|Line|0|64|370|1|1||||",
      "$id|Message|Text|20|80|330|44|3||$($p.Body)||",
      "$id|Bottom|Line|0|171|370|1|1||||")
    if ($p.Button) {
      $controls += @(
        "$id|Location|Text|20|126|330|38|3||{&Quiet}[INSTALLDIR]||",
        "$id|Proceed|PushButton|186|183|80|21|3||$($p.Button)|Cancel|",
        "$id|Cancel|PushButton|273|183|78|21|3||Cancel|Proceed|")
      $events += @("$id|Proceed|EndDialog|Return|1|1","$id|Cancel|EndDialog|Exit|1|1")
    } elseif ($id -eq "SetupProgress") {
      $controls += @(
        "$id|Bar|ProgressBar|20|116|330|12|65537||||",
        "$id|Hint|Text|20|138|330|20|3||{&Quiet}Keep this window open until setup finishes.||",
        "$id|Cancel|PushButton|273|183|78|21|3||Cancel|Cancel|")
      $events += "$id|Cancel|SpawnDialog|ConfirmStop|1|1"
    } else {
      if ($id -eq "SetupComplete") {
        $controls += "$id|Launch|PushButton|162|183|104|21|3||Open Vyn Agent|Finish|"
        $events += @("$id|Launch|EndDialog|Return|1|1","$id|Launch|DoAction|OpenApp|NOT REMOVE|2")
      }
      $next = if ($id -eq "SetupComplete") { "Launch" } else { $first }
      $controls += "$id|Finish|PushButton|273|183|78|21|3||Close|$next|"
      $events += "$id|Finish|EndDialog|Return|1|1"
    }
  }
  Add-MsiTable Dialog "Dialog|HCentering|VCentering|Width|Height|Attributes|Title|Control_First|Control_Default|Control_Cancel" "s72|i2|i2|i2|i2|I4|L128|s50|S50|S50" Dialog $dialogs
  Add-MsiTable Control "Dialog_|Control|Type|X|Y|Width|Height|Attributes|Property|Text|Control_Next|Help" "s72|s50|s20|i2|i2|i2|i2|I4|S50|L0|S50|L50" "Dialog_|Control" $controls
  Add-MsiTable ControlEvent "Dialog_|Control_|Event|Argument|Condition|Ordering" "s72|s50|s50|l255|S255|i2" "Dialog_|Control_|Event|Argument|Condition" $events
  Add-MsiTable ControlCondition "Dialog_|Control_|Action|Condition" "s72|s50|s50|s255" "Dialog_|Control_|Action|Condition" @("SetupComplete|Launch|Hide|REMOVE")
  Add-MsiTable EventMapping "Dialog_|Control_|Event|Attribute" "s72|s50|s50|s50" "Dialog_|Control_|Event" @(
    "SetupProgress|Bar|SetProgress|Progress","SetupProgress|Message|ActionText|Text")
  Add-MsiTable ActionText "Action|Description|Template" "s72|L0|L0" Action @(
    "InstallValidate|Checking disk space and app files...|","InstallInitialize|Preparing setup...|",
    "RemoveExistingProducts|Updating the previous installation...|","RemoveFiles|Removing application files...|",
    "RemoveShortcuts|Removing the Start menu shortcut...|","InstallFiles|Installing Vyn Agent...|",
    "CreateShortcuts|Creating the Start menu shortcut...|","WriteRegistryValues|Saving setup information...|",
    "InitializeLocalDB|Preparing your local database...|","RegisterProduct|Registering Vyn Agent with Windows...|",
    "InstallFinalize|Finishing setup...|")
  Add-MsiTable InstallUISequence "Action|Condition|Sequence" "s72|S255|I2" Action (
    $cost + $sequence + @("ExecuteAction||1300"))
  Add-MsiTable InstallExecuteSequence "Action|Condition|Sequence" "s72|S255|I2" Action ($cost + @(
    "InstallValidate||1400","InstallInitialize||1500","RemoveExistingProducts|PREVIOUSVYN|1510",
    "ProcessComponents||1600","UnpublishFeatures||1800","RemoveRegistryValues||2600","RemoveShortcuts||3200",
    "RemoveFiles||3500","InstallFiles||4000","CreateShortcuts||4500","WriteRegistryValues||5000","InitializeLocalDB|NOT REMOVE|5100",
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
  Get-FileHash -LiteralPath $dest -Algorithm SHA256
} finally {
  Pop-Location
  foreach ($object in @($sum,$db,$wi)) { if ($object) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($object) } }
  if ((Split-Path $work -Leaf) -match '^vyn-msi-[a-f0-9-]{36}$' -and (Split-Path $work -Parent) -eq [IO.Path]::GetFullPath($out).TrimEnd('\')) {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
}
