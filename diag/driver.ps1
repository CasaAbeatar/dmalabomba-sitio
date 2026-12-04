$ErrorActionPreference="Continue"
$kit=(Get-ChildItem "$PSScriptRoot\..\kit pc caja" -Directory | ? Name -like "v3.9 impresion*").FullName
$k="C:\kit-d"; Copy-Item $kit $k -Recurse
. "$k\config.ps1"; . "$k\funciones.ps1"
Write-Host ("cargas: " + (Materializar-Cargas $k $k))
$ctl="$k\controlador AON PR-255"
Get-ChildItem $ctl -Recurse -File | % { Write-Host ($_.FullName + " " + $_.Length) }
$dump = Get-ChildItem "C:\Program Files\Microsoft Visual Studio" -Recurse -Filter dumpbin.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if ($dump) { foreach ($d in "aonposdrv6.dll","aonposdrv6ui.dll") { Write-Host "== $d"; & $dump.FullName /dependents "$ctl\amd64\$d" 2>&1 | Select-String "\.dll|\.DLL" | % { $n=$_.ToString().Trim(); $ok = (Test-Path "$env:SystemRoot\System32\$n"); Write-Host ("  $n presente_en_system32=$ok") } } } else { Write-Host "sin dumpbin" }
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class SpoolAon2 {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct DRIVER_INFO_3 { public uint cVersion; public string pName; public string pEnvironment; public string pDriverPath; public string pDataFile; public string pConfigFile; public string pHelpFile; public string pDependentFiles; public string pMonitorName; public string pDefaultDataType; }
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool AddPrinterDriverEx(string pName, uint Level, ref DRIVER_INFO_3 pDriverInfo, uint dwFileCopyFlags);
}
"@
function Probar($nombre,$flags,$env,$dep,$dir){
  $d = New-Object SpoolAon2+DRIVER_INFO_3
  $d.cVersion=3; $d.pName=$nombre; $d.pEnvironment=$env
  $d.pDriverPath="$ctl\amd64\aonposdrv6.dll"; $d.pConfigFile="$ctl\amd64\aonposdrv6ui.dll"; $d.pDataFile="$ctl\dat\aonposdrv6.dat"
  if($dep){ $d.pDependentFiles = "$ctl\amd64\aonposdrv6ui.dll`0" }
  $d.pDefaultDataType="RAW"
  $ok=[SpoolAon2]::AddPrinterDriverEx($null,3,[ref]$d,$flags)
  Write-Host ("{0} flags=0x{1:X} env={2} -> ok={3} err={4} presente={5}" -f $nombre,$flags,$env,$ok,[Runtime.InteropServices.Marshal]::GetLastWin32Error(),[bool](Get-PrinterDriver -Name $nombre -ErrorAction SilentlyContinue))
}
Write-Host "Spooler: $((Get-Service Spooler).Status)"
& wevtutil.exe sl "Microsoft-Windows-PrintService/Operational" /e:true
& wevtutil.exe sl "Microsoft-Windows-PrintService/Admin" /e:true
$t0=Get-Date
Probar "T1" (0x4 -bor 0x8000) "Windows x64" $false
Probar "T2" (0x8 -bor 0x8000) "Windows x64" $false
Probar "T3" 0x4 "Windows x64" $false
Probar "T4" (0x4 -bor 0x8000) $null $false
Probar "T5" (0x10 -bor 0x8000) "Windows x64" $false

$sd = "$env:SystemRoot\System32\spool\drivers\x64\3"
Copy-Item "$ctl\amd64\aonposdrv6.dll" $sd -Force; Copy-Item "$ctl\amd64\aonposdrv6ui.dll" $sd -Force; Copy-Item "$ctl\dat\aonposdrv6.dat" $sd -Force
Get-ChildItem $sd | ? Name -like "aon*" | % { Write-Host ("spool: " + $_.Name) }
function Probar2($nombre,$flags,$usarNombres,$subdir){
  $d = New-Object SpoolAon2+DRIVER_INFO_3
  $d.cVersion=3; $d.pName=$nombre; $d.pEnvironment="Windows x64"
  if ($usarNombres) { $d.pDriverPath="aonposdrv6.dll"; $d.pConfigFile="aonposdrv6ui.dll"; $d.pDataFile="aonposdrv6.dat" } else { $d.pDriverPath="$sd\aonposdrv6.dll"; $d.pConfigFile="$sd\aonposdrv6ui.dll"; $d.pDataFile="$sd\aonposdrv6.dat" }
  $d.pDefaultDataType="RAW"
  $ok=[SpoolAon2]::AddPrinterDriverEx($null,3,[ref]$d,$flags)
  Write-Host ("{0} flags=0x{1:X} nombres={2} -> ok={3} err={4} presente={5}" -f $nombre,$flags,$usarNombres,$ok,[Runtime.InteropServices.Marshal]::GetLastWin32Error(),[bool](Get-PrinterDriver -Name $nombre -ErrorAction SilentlyContinue))
}
Probar2 "U1" 0x8000 $true
Probar2 "U2" 0x8000 $false
Probar2 "U3" (0x4 -bor 0x8000) $false
Probar2 "U4" (0x8 -bor 0x8000) $true
Probar2 "U5" (0x4 -bor 0x8000) $true

Probar2 "AON PR-100" (0x4 -bor 0x8000) $false
foreach ($lg in "Microsoft-Windows-PrintService/Operational","Microsoft-Windows-PrintService/Admin") {
  Write-Host "== log $lg"
  Get-WinEvent -LogName $lg -ErrorAction SilentlyContinue | ? TimeCreated -gt $t0 | Select-Object -First 25 | % { Write-Host ("EV " + $_.Id + " " + ($_.Message -replace "\r?\n"," ")) }
}
Write-Host ("OS: " + (Get-CimInstance Win32_OperatingSystem).Caption)
