# 22 Impresora de tiquetes y caja de dinero (v3.9, 4 dic 2026).
# Deja la computadora de caja con la impresora termica AON como UNICA impresora y como predeterminada, sin que Windows la cambie solo,
# con Chrome sin encabezado ni pie al imprimir. Se puede correr las veces que haga falta: siempre deja el mismo resultado.
# Lo que hace este paso es lo mismo que se hizo a mano en la PC de caja de Pollos el 4 dic 2026; queda aqui para que la Soda,
# una PC nueva o una PC formateada queden iguales con solo instalar el kit.
param([switch]$Silencioso)
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
Pedir-Admin $MyInvocation.MyCommand.Path

function Decir($t) { Write-Host $t; try { Add-Content -LiteralPath "$Datos\registro.txt" -Value ("{0:yyyy-MM-dd HH:mm:ss}  [impresora] {1}" -f (Get-Date), $t) -ErrorAction Stop } catch { $null = 1 } }
New-Item -ItemType Directory -Force -Path $Datos | Out-Null

# 0) Controlador del modelo AON PR-255 (80 mm). El instalador de AON deja registrado solo "AON PR-100" (58 mm, 48 mm utiles), que reduce el tiquete al 60 %.
#    Se registra el modelo PR-255 con AddPrinterDriverEx y las DLL originales de AON (lo mismo que hace el instalador de AON). Probado en la PC de Pollos el 4 dic 2026.
#    El INF de AON no sirve para esto: trae un error de fabrica y Windows lo rechaza; por eso no se usa. El agente ESC/POS no depende de este controlador; es para imprimir desde Chrome.
$carpetaCtl = Join-Path $PSScriptRoot "controlador AON PR-255"
if (-not (Test-Path -LiteralPath (Join-Path $carpetaCtl "amd64\aonposdrv6.dll"))) { try { [void](Materializar-Cargas $PSScriptRoot $PSScriptRoot) } catch { Decir ("No se pudo reconstruir el controlador: " + $_.Exception.Message) } }
if ((Test-Path -LiteralPath (Join-Path $carpetaCtl "amd64\aonposdrv6.dll")) -and -not (Get-PrinterDriver -Name "AON PR-255" -ErrorAction SilentlyContinue)) {
  try {
    if (-not ("SpoolAon" -as [type])) {
      Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class SpoolAon {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct DRIVER_INFO_3 { public uint cVersion; public string pName; public string pEnvironment; public string pDriverPath; public string pDataFile; public string pConfigFile; public string pHelpFile; public string pDependentFiles; public string pMonitorName; public string pDefaultDataType; }
  [DllImport("winspool.drv", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool AddPrinterDriverEx(string pName, uint Level, ref DRIVER_INFO_3 pDriverInfo, uint dwFileCopyFlags);
}
"@ -ErrorAction Stop
    }
    $d = New-Object SpoolAon+DRIVER_INFO_3
    $d.cVersion = 3; $d.pName = "AON PR-255"; $d.pEnvironment = "Windows x64"
    $d.pDriverPath = Join-Path $carpetaCtl "amd64\aonposdrv6.dll"
    $d.pConfigFile = Join-Path $carpetaCtl "amd64\aonposdrv6ui.dll"
    $d.pDataFile = Join-Path $carpetaCtl "dat\aonposdrv6.dat"
    $d.pDefaultDataType = "RAW"
    $ok = [SpoolAon]::AddPrinterDriverEx($null, 3, [ref]$d, (0x4 -bor 0x8000))
    if (-not $ok) { Decir "AddPrinterDriverEx fallo, codigo $([Runtime.InteropServices.Marshal]::GetLastWin32Error())." }
  } catch { Decir "No se pudo registrar el controlador AON PR-255: $($_.Exception.Message)" }
}
if (Get-PrinterDriver -Name "AON PR-255" -ErrorAction SilentlyContinue) { Decir "Controlador AON PR-255 registrado." } else { Decir "No quedo registrado el controlador AON PR-255; se sigue con el que haya." }

# 1) Encontrar la impresora termica: cola de Windows en un puerto USB cuyo nombre o controlador diga AON, POS o PR-.
$termica = $null
try {
  $termica = @(Get-Printer -ErrorAction Stop | Where-Object { $_.PortName -like "USB*" -and (($_.Name + " " + $_.DriverName) -match "AON|POS|PR-") }) | Select-Object -First 1
} catch { Decir "No se pudo leer la lista de impresoras: $($_.Exception.Message)" }

# 2) Si Windows no la tiene instalada pero el dispositivo USB esta conectado, se crea la cola con el controlador generico de texto.
if (-not $termica) {
  $usb = $null
  try { $usb = @(Get-PnpDevice -PresentOnly -ErrorAction Stop | Where-Object { $_.FriendlyName -match "POS-80|AON|PR-255|PR-100" }) | Select-Object -First 1 } catch { $null = 1 }
  $puerto = $null
  try { $puerto = @(Get-PrinterPort -ErrorAction Stop | Where-Object { $_.Name -like "USB*" }) | Select-Object -First 1 } catch { $null = 1 }
  if ($usb -and $puerto) {
    try {
      # En una PC nueva (Soda, o una formateada) la cola no existe: se crea con el controlador AON PR-255 y, si por algo no quedo registrado, con el generico de texto.
      $drv = "Generic / Text Only"; $nom = "Impresora de tiquetes"
      if (Get-PrinterDriver -Name "AON PR-255" -ErrorAction SilentlyContinue) { $drv = "AON PR-255"; $nom = "AON PR-255" }
      Add-Printer -Name $nom -DriverName $drv -PortName $puerto.Name -ErrorAction Stop
      $termica = Get-Printer -Name $nom -ErrorAction Stop
      Decir "Se creo la cola $nom en el puerto $($puerto.Name) con el controlador $drv."
    } catch { Decir "No se pudo crear la cola de la impresora: $($_.Exception.Message)" }
  } else {
    Decir "No se encontro la impresora termica conectada por USB. Conectela y vuelva a correr este paso."
  }
}

# 2b) Si el controlador PR-255 esta registrado y la cola usa otro, se cambia la cola al PR-255 (el papel pasa de 58 mm a 80 mm).
if ($termica -and $termica.DriverName -ne "AON PR-255" -and (Get-PrinterDriver -Name "AON PR-255" -ErrorAction SilentlyContinue)) {
  try { Set-Printer -Name $termica.Name -DriverName "AON PR-255" -ErrorAction Stop; $termica = Get-Printer -Name $termica.Name -ErrorAction Stop; Decir "La cola $($termica.Name) usa ahora el controlador AON PR-255." } catch { Decir "No se pudo pasar la cola a AON PR-255: $($_.Exception.Message)" }
}

# 2c) El nombre de la cola debe decir el modelo real (antes decia AON PR-100 por el controlador viejo).
if ($termica -and $termica.DriverName -eq "AON PR-255" -and $termica.Name -ne "AON PR-255" -and -not (Get-Printer -Name "AON PR-255" -ErrorAction SilentlyContinue)) {
  try { Rename-Printer -Name $termica.Name -NewName "AON PR-255" -ErrorAction Stop; $termica = Get-Printer -Name "AON PR-255" -ErrorAction Stop; Decir "La cola se llama ahora AON PR-255." } catch { Decir "No se pudo renombrar la cola: $($_.Exception.Message)" }
}

# 3) Predeterminada, y Windows deja de administrar la predeterminada (LegacyDefaultPrinterMode = 1), para todos los usuarios cargados.
if ($termica) {
  try { (New-Object -ComObject WScript.Network).SetDefaultPrinter($termica.Name); Decir "Impresora predeterminada: $($termica.Name)." } catch { Decir "No se pudo fijar la predeterminada: $($_.Exception.Message)" }
}
$claves = New-Object System.Collections.Generic.List[string]
$claves.Add("HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Windows")
try {
  Get-ChildItem Registry::HKEY_USERS -ErrorAction Stop | Where-Object { $_.PSChildName -match "^S-1-5-21-[0-9-]+$" } | ForEach-Object { $claves.Add("Registry::HKEY_USERS\$($_.PSChildName)\Software\Microsoft\Windows NT\CurrentVersion\Windows") }
} catch { $null = 1 }
foreach ($c in $claves) {
  try { if (-not (Test-Path $c)) { New-Item -Path $c -Force | Out-Null }; Set-ItemProperty -Path $c -Name LegacyDefaultPrinterMode -Value 1 -Type DWord -ErrorAction Stop } catch { Decir "No se pudo fijar LegacyDefaultPrinterMode en $c : $($_.Exception.Message)" }
}
Decir "Windows ya no cambia solo la impresora predeterminada."

# 4) Quitar las demas impresoras (PDF, XPS, fax), de modo que la termica sea la unica.
if ($termica) {
  foreach ($n in @("Microsoft Print to PDF", "Microsoft XPS Document Writer", "Fax")) {
    try { if (Get-Printer -Name $n -ErrorAction SilentlyContinue) { Remove-Printer -Name $n -ErrorAction Stop; Decir "Se quito la impresora $n." } } catch { Decir "No se pudo quitar ${n}: $($_.Exception.Message)" }
  }
}

# 5) Chrome: sin encabezado ni pie al imprimir (fecha, titulo y direccion web). Directiva del equipo, vale para todos los usuarios.
try {
  $k = "HKLM:\SOFTWARE\Policies\Google\Chrome"
  if (-not (Test-Path $k)) { New-Item -Path $k -Force | Out-Null }
  Set-ItemProperty -Path $k -Name PrintHeaderFooter -Value 0 -Type DWord -ErrorAction Stop
  Decir "Chrome imprime sin encabezado ni pie."
} catch { Decir "No se pudo fijar la directiva de Chrome: $($_.Exception.Message)" }

# 6) Dejar anotado lo que quedo, para el agente de impresion y para la ficha del equipo.
try {
  $estado = [ordered]@{
    hecho_en = (Get-Date).ToString("s")
    impresora = $(if ($termica) { $termica.Name } else { $null })
    controlador = $(if ($termica) { $termica.DriverName } else { $null })
    puerto = $(if ($termica) { $termica.PortName } else { $null })
    caja_de_dinero = "CDK-58BR por el puerto de la impresora (cable RJ12 fijo a la caja); la abre el agente de impresion con un pulso ESC/POS"
  }
  ($estado | ConvertTo-Json) | Set-Content -LiteralPath "$Datos\impresora.json" -Encoding UTF8
} catch { Decir "No se pudo escribir impresora.json: $($_.Exception.Message)" }
Pausa
