# 25 Ajustes de version (v3.9, 4 dic 2026).
# Lo corre el ACTUALIZADOR EN EL AIRE (como SYSTEM) despues de instalar una version nueva, y tambien INSTALAR TODO y a mano un administrador.
# Por que existe: la actualizacion en el aire solo copia archivos de texto del kit. Lo que cambia Windows (impresora, avisos de permisos, iconos, tareas programadas)
# o necesita archivos binarios (controlador de la impresora, iconos) lo aplica este paso, una vez por version del kit, sin que nadie toque la PC.
# Hace, en este orden (todo idempotente: se puede repetir sin dano):
#   0) (v4.3) 29 wifi usb: sin apagado por ahorro de energia del adaptador WiFi y de los USB
#   1) reconstruye el controlador AON PR-255 y los iconos desde las cargas de texto (comprobando su huella SHA-256)
#   2) limpiar accesos sobrantes (v4.1)   3) 22 impresora y caja de dinero   4) 23 avisos de administrador   5) 24 iconos del negocio
#   5) crea la tarea "Actualizador al encender" (si la apagan de noche, la ventana de las 03:00 nunca corre)
#   6) anota el resultado en datos\ajustes-version.json (el actualizador lo mira para no repetirlo) y en el registro del kit con la etiqueta [ajustes].
# Parametros solo para pruebas automaticas: -Prueba no toca Windows (solo reconstruye cargas y anota); -Raiz cambia la carpeta del kit instalado.
param([switch]$Silencioso, [switch]$Prueba, [string]$Raiz = "", [switch]$Forzar)
$ErrorActionPreference = "Continue"
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
. "$PSScriptRoot\funciones v3.ps1"
if ($Raiz) { $Carpeta = $Raiz; $Datos = Join-Path $Raiz "datos" }
# "kit sin cuadros" (18 dic 2026, cambio 2): este paso corre por OTA como SYSTEM (ya es administrador) o por "INSTALAR TODO.bat" (que ya pidio UAC antes).
# Nunca debe volver a pedir UAC aqui: si llegara sin privilegios de administrador (no deberia pasar), se anota y se sigue sin tocar Windows en vez de abrir un cuadro.
if (-not $Prueba -and -not (Es-Admin)) { Write-Host "AVISO: este paso necesita administrador y no lo tiene; no se piden permisos aqui (ver 'kit sin cuadros')." }
New-Item -ItemType Directory -Force -Path $Datos | Out-Null

function Anotar($t) { Write-Host $t; try { Add-Content -LiteralPath (Join-Path $Datos "registro.txt") -Value ("{0:yyyy-MM-dd HH:mm:ss}  [ajustes] {1}" -f (Get-Date), $t) -ErrorAction Stop } catch { $null = 1 } }
$marca = Join-Path $Datos "ajustes-version.json"
$previo = $null; try { if (Test-Path -LiteralPath $marca) { $previo = (Get-Content -LiteralPath $marca -Raw -Encoding UTF8 | ConvertFrom-Json) } } catch { $previo = $null }
$intentos = 0; if ($previo -and ($previo.version -eq $VersionKit)) { $intentos = [int]$previo.intentos; if ($previo.completo -and -not $Forzar) { Anotar ("Los ajustes de la version " + $VersionKit + " ya estaban hechos."); exit 0 } }
$intentos++
Anotar ("Ajustes de la version " + $VersionKit + " (intento " + $intentos + ")" + $(if ($Prueba) { " [modo de prueba: no se toca Windows]" } else { "" }))

$res = [ordered]@{}
$todoBien = $true

# 1) Archivos binarios desde las cargas de texto
try {
  $n = Materializar-Cargas $Carpeta $Carpeta
  $res["cargas"] = "ok ($n archivo(s) escritos)"; Anotar ("Cargas: " + $n + " archivo(s) reconstruidos.")
  foreach ($rel in @("controlador AON PR-255\amd64\aonposdrv6.dll", "controlador AON PR-255\amd64\aonposdrv6ui.dll", "controlador AON PR-255\dat\aonposdrv6.dat", "iconos\facturador-soda.ico", "iconos\facturador-pollos.ico", "iconos\reparar.ico", "iconos\control-remoto.ico", "iconos\actualizar-kit.ico")) {
    if (-not (Test-Path -LiteralPath (Join-Path $Carpeta $rel))) { $todoBien = $false; $res["cargas"] = "falta " + $rel; Anotar ("FALTA " + $rel) }
  }
} catch { $todoBien = $false; $res["cargas"] = "fallo: " + $_.Exception.Message; Anotar ("Cargas fallo: " + $_.Exception.Message) }

# 2 a 4) Cambios de Windows (no en modo de prueba)
if (-not $Prueba) {
  # v4.1: deja en el Escritorio solo Facturador, Reparar y Control remoto (quita repetidos del kit y la aplicacion Escritorio remoto de Chrome)
  # v4.3: el icono Actualizar kit se crea antes de limpiar (Limpiar-Accesos solo quita lo que no esta en la lista permitida)
  try { $res["acceso_actualizar"] = (Crear-Acceso-Actualizar); Anotar "Accesos: icono Actualizar kit listo." } catch { $res["acceso_actualizar"] = "fallo: " + $_.Exception.Message; Anotar ("Icono Actualizar kit fallo: " + $_.Exception.Message) }
  try { [void](Limpiar-Accesos); $res["limpiar_accesos"] = "ok"; Anotar "Accesos: limpieza hecha." } catch { $res["limpiar_accesos"] = "fallo: " + $_.Exception.Message; Anotar ("Accesos fallo: " + $_.Exception.Message) }
  foreach ($paso in @("22 impresora y caja de dinero.ps1", "23 avisos de administrador.ps1", "24 iconos del negocio.ps1", "29 wifi usb.ps1")) {
    try {
      $s = Join-Path $PSScriptRoot $paso
      if (-not (Test-Path -LiteralPath $s)) { throw "no existe" }
      & $s -Silencioso 2>&1 | Out-Null
      $res[$paso] = "ok"; Anotar ($paso + ": ok")
    } catch { $todoBien = $false; $res[$paso] = "fallo: " + $_.Exception.Message; Anotar ($paso + " FALLO: " + $_.Exception.Message) }
  }
  # 5) La tarea del actualizador debe tener el arranque de la PC
  try {
    $t = Get-ScheduledTask -TaskName "La Bomba Kit - Actualizador al encender" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue
    if (-not $t) { Anotar ("Tareas: " + (Registrar-Tareas-OTA)); $res["tarea_arranque"] = "agregada" } else { $res["tarea_arranque"] = "ya estaba" }
  } catch { $res["tarea_arranque"] = "fallo: " + $_.Exception.Message; Anotar ("Tarea del actualizador: " + $_.Exception.Message) }
}

$salida = [ordered]@{ version = $VersionKit; hecho_en = (Get-Date).ToString("s"); intentos = $intentos; completo = $todoBien; resultado = $res }
try { ($salida | ConvertTo-Json -Depth 4) | Set-Content -LiteralPath $marca -Encoding UTF8 } catch { Anotar ("No se pudo escribir " + $marca + ": " + $_.Exception.Message) }
Anotar ("Listo: " + $(if ($todoBien) { "todo en orden" } else { "con pendientes (se reintenta en la proxima corrida, hasta 3 veces)" }))
exit 0
