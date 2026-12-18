# 25 Ajustes de version (kit de pantallas p1.0, 17 dic 2026).
# Lo corre el ACTUALIZADOR EN EL AIRE (como SYSTEM) despues de instalar una version nueva, y tambien INSTALAR TODO y a mano un administrador.
# La actualizacion en el aire solo copia archivos de texto del kit. Lo que cambia Windows (tareas programadas, ahorro de energia del WiFi) o necesita reiniciar un proceso que corre como SYSTEM
# lo aplica este paso, una vez por version del kit, sin que nadie toque la PC. Todo es idempotente (se puede repetir sin dano):
#   1) 29 wifi usb: el adaptador WiFi y los USB no se apagan para ahorrar energia
#   2) tareas de las actualizaciones en el aire (incluida la que corre al encender la PC)
#   3) tarea del vigilante de red (La Bomba Kit - Red): se crea si falta y se REINICIA para que corra con el codigo nuevo
#   4) icono Actualizar kit y limpieza de iconos sobrantes del Escritorio
#   5) anota el resultado en datos\ajustes-version.json (el actualizador lo mira para no repetirlo) y en el registro del kit con la etiqueta [ajustes]
# Parametros solo para pruebas automaticas: -Prueba no toca Windows (solo anota); -Raiz cambia la carpeta del kit instalado.
param([switch]$Silencioso, [switch]$Prueba, [string]$Raiz = "", [switch]$Forzar)
$ErrorActionPreference = "Continue"
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
. "$PSScriptRoot\funciones v3.ps1"
. "$PSScriptRoot\funciones pantallas.ps1"
if ($Raiz) { $Carpeta = $Raiz; $Datos = Join-Path $Raiz "datos" }
# "kit sin cuadros" (18 dic 2026, cambio 2): este paso corre por OTA como SYSTEM (ya es administrador) o por "INSTALAR TODO.bat" (que ya pidio UAC antes).
# Nunca debe volver a pedir UAC aqui: si llegara sin privilegios de administrador (no deberia pasar), se anota y se sigue sin tocar Windows en vez de abrir un cuadro.
if (-not $Prueba -and -not (Es-Admin)) { Write-Host "AVISO: este paso necesita administrador y no lo tiene; no se piden permisos aqui (ver 'kit sin cuadros')." }
New-Item -ItemType Directory -Force -Path $Datos | Out-Null
function Anotar($t) { Write-Host $t; try { Add-Content -LiteralPath (Join-Path $Datos "registro.txt") -Value ("{0:yyyy-MM-dd HH:mm:ss}  [ajustes] {1}" -f (Get-Date), $t) -ErrorAction Stop } catch { $null = 1 } }
$marca = Join-Path $Datos "ajustes-version.json"
$previo = $null; try { if (Test-Path -LiteralPath $marca) { $previo = (Get-Content -LiteralPath $marca -Raw -Encoding UTF8 | ConvertFrom-Json) } } catch { $previo = $null }
$intentos = 0
if ($previo -and ($previo.version -eq $VersionKit)) { $intentos = [int]$previo.intentos; if ($previo.completo -and -not $Forzar) { Anotar ("Los ajustes de la version " + $VersionKit + " ya estaban hechos."); exit 0 }; if ($intentos -ge 3 -and -not $Forzar) { Anotar ("Los ajustes de la version " + $VersionKit + " ya se intentaron 3 veces: se dejan."); exit 0 } }
$intentos++
Anotar ("Ajustes de la version " + $VersionKit + " (intento " + $intentos + ")" + $(if ($Prueba) { " [modo de prueba: no se toca Windows]" } else { "" }))
$res = [ordered]@{}
$todoBien = $true
if (-not $Prueba) {
  try { & (Join-Path $PSScriptRoot "29 wifi usb.ps1") -Silencioso 2>&1 | Out-Null; $res["29 wifi usb"] = "ok"; Anotar "29 wifi usb: ok" } catch { $todoBien = $false; $res["29 wifi usb"] = "fallo: " + $_.Exception.Message; Anotar ("29 wifi usb FALLO: " + $_.Exception.Message) }
  try {
    $t = Get-ScheduledTask -TaskName "La Bomba Kit - Actualizador al encender" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue
    if (-not $t) { Anotar ("Tareas: " + (Registrar-Tareas-OTA)); $res["tarea_arranque"] = "agregada" } else { $res["tarea_arranque"] = "ya estaba" }
  } catch { $todoBien = $false; $res["tarea_arranque"] = "fallo: " + $_.Exception.Message; Anotar ("Tarea del actualizador: " + $_.Exception.Message) }
  try {
    $r = Get-ScheduledTask -TaskName "La Bomba Kit - Red" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue
    if (-not $r) { Anotar (Registrar-Tarea-Red); $res["tarea_red"] = "creada" } else { $res["tarea_red"] = "ya estaba" }
    $res["red_reinicio"] = (Pan-Reiniciar-Red-Tarea); Anotar ("Vigilante de red: " + $res["red_reinicio"]); if ([string]$res["red_reinicio"] -like "no se pudo*") { $todoBien = $false }
  } catch { $todoBien = $false; $res["tarea_red"] = "fallo: " + $_.Exception.Message; Anotar ("Tarea de red FALLO: " + $_.Exception.Message) }
  try { $res["acceso_actualizar"] = (Crear-Acceso-Actualizar); $res["iconos"] = (Pan-Iconos $Carpeta); $res["videos"] = (Pan-Carpeta-Videos); Anotar ("Videos: " + $res["videos"]); Anotar ("Iconos: " + $res["iconos"]); [void](Limpiar-Accesos); Anotar "Accesos: icono Actualizar kit listo y limpieza hecha." } catch { $res["accesos"] = "fallo: " + $_.Exception.Message; Anotar ("Accesos fallo: " + $_.Exception.Message) }
}
$salida = [ordered]@{ version = $VersionKit; hecho_en = (Get-Date).ToString("s"); intentos = $intentos; completo = $todoBien; resultado = $res }
try { ($salida | ConvertTo-Json -Depth 4) | Set-Content -LiteralPath $marca -Encoding UTF8 } catch { Anotar ("No se pudo escribir " + $marca + ": " + $_.Exception.Message) }
Anotar ("Listo: " + $(if ($todoBien) { "todo en orden" } else { "con pendientes (se reintenta en la proxima corrida, hasta 3 veces)" }))
exit 0
