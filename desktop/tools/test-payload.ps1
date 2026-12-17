param([Parameter(Mandatory)][string]$Msi,[Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference="Stop"
if (-not ("VynCabinet" -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
public static class VynCabinet {
 [DllImport("msi.dll",CharSet=CharSet.Unicode)] static extern uint MsiOpenDatabaseW(string path, IntPtr mode, out uint db);
 [DllImport("msi.dll",CharSet=CharSet.Unicode)] static extern uint MsiDatabaseOpenViewW(uint db,string sql,out uint view);
 [DllImport("msi.dll")] static extern uint MsiViewExecute(uint view,uint rec);
 [DllImport("msi.dll")] static extern uint MsiViewFetch(uint view,out uint rec);
 [DllImport("msi.dll")] static extern uint MsiRecordReadStream(uint rec,uint field,[Out] byte[] data,ref uint size);
 [DllImport("msi.dll")] static extern uint MsiCloseHandle(uint handle);
 static void Check(uint code) {if(code!=0) throw new IOException("MSI API error "+code);}
 public static void Extract(string path,string destination) {
   uint db=0,view=0,record=0;
   try {
     Check(MsiOpenDatabaseW(path,IntPtr.Zero,out db));
     Check(MsiDatabaseOpenViewW(db,"SELECT `Data` FROM `_Streams` WHERE `Name`='payload.cab'",out view));
     Check(MsiViewExecute(view,0));
     Check(MsiViewFetch(view,out record));
     using(var file=new FileStream(destination,FileMode.CreateNew)) {
       byte[] bytes=new byte[65536];
       while(true){
         uint length=(uint)bytes.Length;
         Check(MsiRecordReadStream(record,1,bytes,ref length));
         if(length==0) break;
         file.Write(bytes,0,(int)length);
       }
     }
   } finally {if(record!=0) MsiCloseHandle(record); if(view!=0) MsiCloseHandle(view); if(db!=0) MsiCloseHandle(db);}
 }
}
'@
}
$folder=New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("vyn-verify-"+[guid]::NewGuid()))
$cab=Join-Path $folder.FullName 'payload.cab'
$binary=Join-Path $folder.FullName 'VynExe'
try {
  [VynCabinet]::Extract((Resolve-Path -LiteralPath $Msi).Path,$cab)
  & "$env:SystemRoot\System32\expand.exe" $cab "-F:VynExe" $folder.FullName | Out-Null
  if ($LASTEXITCODE -ne 0) {throw "Cannot extract VynExe"}
  if ((Get-FileHash -LiteralPath $binary).Hash -ne (Get-FileHash -LiteralPath $Exe).Hash) {throw "Installer contains a different executable"}
  Write-Output 'PASS embedded application matches release SHA-256'
} finally {
  foreach ($file in $binary,$cab) {
    if(Test-Path -LiteralPath $file){Remove-Item -LiteralPath $file -Force}
  }
  $folder.Delete()
}
