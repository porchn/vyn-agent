param([Parameter(Mandatory)][string]$Msi)
$ErrorActionPreference="Stop"
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class VynPreview {
 [DllImport("msi.dll",CharSet=CharSet.Unicode)] public static extern uint MsiOpenDatabaseW(string path, IntPtr mode, out uint db);
 [DllImport("msi.dll")] public static extern uint MsiEnableUIPreview(uint db,out uint preview);
 [DllImport("msi.dll",CharSet=CharSet.Unicode)] public static extern uint MsiPreviewDialogW(uint preview,string dialog);
 [DllImport("msi.dll")] public static extern uint MsiCloseHandle(uint handle);
}
'@
[uint32]$db=0
[uint32]$preview=0
try {
 $rc=[VynPreview]::MsiOpenDatabaseW((Resolve-Path $Msi).Path,[IntPtr]::Zero,[ref]$db)
 if($rc){throw "Open database $rc"}
 $rc=[VynPreview]::MsiEnableUIPreview($db,[ref]$preview)
 if($rc){throw "Preview mode $rc"}
 foreach($name in "Welcome","UpdateApp","RepairApp","RemoveApp","SetupProgress","ConfirmStop","SetupComplete","SetupCancelled","SetupFailed"){
   $rc=[VynPreview]::MsiPreviewDialogW($preview,$name)
   if($rc){throw "Preview $name returned $rc"}
   Write-Output "PASS $name"
 }
} finally {
 if($preview){[void][VynPreview]::MsiCloseHandle($preview)}
 if($db){[void][VynPreview]::MsiCloseHandle($db)}
}
$wi=New-Object -ComObject WindowsInstaller.Installer
$database=$wi.OpenDatabase((Resolve-Path $Msi).Path,0)
function Assert-InstallerRow([string]$sql) {
  $view=$database.OpenView($sql)
  $view.Execute()
  if(!$view.Fetch() -or $view.Fetch()){throw "Expected exactly one record for $sql"}
  $view.Close()
}
foreach($flag in -1,-2,-3){
  Assert-InstallerRow "SELECT * FROM InstallUISequence WHERE Sequence=$flag"
}
Assert-InstallerRow "SELECT * FROM EventMapping WHERE Event='SetProgress' AND Attribute='Progress'"
Assert-InstallerRow "SELECT * FROM EventMapping WHERE Event='ActionText' AND Attribute='Text'"
Assert-InstallerRow "SELECT * FROM ControlCondition WHERE Control_='Launch' AND Action='Hide' AND Condition='REMOVE'"
Assert-InstallerRow "SELECT * FROM ControlEvent WHERE Control_='Launch' AND Argument='OpenApp' AND Condition='NOT REMOVE'"
Assert-InstallerRow "SELECT * FROM InstallUISequence WHERE Action='SetupProgress' AND Sequence=1200"
Write-Output "PASS status codes, progress events and launch conditions"

foreach($page in "Welcome","UpdateApp","RepairApp","RemoveApp","SetupProgress","SetupComplete","SetupCancelled","SetupFailed"){
 Assert-InstallerRow "SELECT * FROM Control WHERE Dialog_='$page' AND Control='Logo' AND Attributes=7340033 AND Text='VynMark'"
}
Write-Output "PASS native 48px icon on all eight setup pages"
Assert-InstallerRow "SELECT * FROM Upgrade WHERE ActionProperty='PREVIOUSVYN' AND Attributes=0"
Assert-InstallerRow "SELECT * FROM Upgrade WHERE ActionProperty='NEWERVYN' AND Attributes=2"
Assert-InstallerRow "SELECT * FROM CustomAction WHERE Action='RepairMode' AND Target='amus'"
Assert-InstallerRow "SELECT * FROM CustomAction WHERE Action='RepairFeatures' AND Target='ALL'"
foreach($table in "InstallUISequence","InstallExecuteSequence"){
 Assert-InstallerRow "SELECT * FROM $table WHERE Action='LaunchConditions' AND Sequence=60"
 Assert-InstallerRow "SELECT * FROM $table WHERE Action='RepairFeatures' AND Sequence=91"
}
Write-Output "PASS upgrade detection, downgrade guard, repair and silent sequence"
