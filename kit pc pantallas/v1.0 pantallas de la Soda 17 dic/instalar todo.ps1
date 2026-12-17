# INSTALAR TODO (kit de pantallas p1.0, 17 dic 2026): deja la mini PC de los 4 televisores lista. Derivado del instalador del kit de caja 4.3.
# Se puede correr ENCIMA de cualquier version anterior (v1 14 nov, v2 propuesta 15 nov, Kit v2 15 nov, v2 identidad y latido 16 nov) y las veces que haga falta:
# detecta lo que hay, lo corrige y deja la PC en el estado final. Al terminar muestra que corrigio y que falta.
# La identidad (Soda o Pollos) se verifica SIEMPRE aqui mismo, sin depender de otro archivo.
param([switch]$Silencioso, [string]$Estacion = "", [string]$Codigo = "")
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
. "$PSScriptRoot\funciones v3.ps1"
. "$PSScriptRoot\funciones ordenes.ps1"
. "$PSScriptRoot\funciones pantallas.ps1"
Pedir-Admin $MyInvocation.MyCommand.Path

# 0) El paquete debe estar completo (si solo se copiaron algunos archivos, no se instala a medias)
$faltan = @(Verificar-Paquete)
if ($faltan.Count -gt 0) {
  Write-Host "FALTAN ARCHIVOS DEL KIT en esta carpeta, no se instala nada:" -ForegroundColor Red
  $faltan | ForEach-Object { Write-Host ("  - " + $_) }
  Write-Host "Extraiga TODO el contenido del zip (Kit v3 PC de caja) en una carpeta y vuelva a abrir INSTALAR TODO.bat desde ella."
  [void](Dialogo "Faltan archivos del kit" ("No se instalo nada porque faltan archivos en esta carpeta:`r`n`r`n" + ($faltan -join "`r`n") + "`r`n`r`nExtraiga todo el contenido del zip en una carpeta y abra de nuevo INSTALAR TODO.bat.") @("Aceptar") -tam 11)
  Pausa
  exit 1
}

# ===== Registro a prueba de fallos y permisos de la carpeta de datos (v3.1) =====
$script:RegistroTemp = Join-Path $env:TEMP "kit-v3-registro.txt"
function Anotar-Registro($texto) {
  # Nunca falla: si no se puede escribir en la carpeta de datos, deja el texto en %TEMP%\kit-v3-registro.txt.
  $t = [string]$texto
  try { Add-Content -LiteralPath $registro -Value $t -Encoding UTF8 -ErrorAction Stop }
  catch { try { Add-Content -LiteralPath $script:RegistroTemp -Value $t -Encoding UTF8 -ErrorAction Stop } catch { $null = 1 } }
}
function Escribir-Archivo($ruta, $lineas) {
  # Escribe un archivo de texto; si la carpeta de datos no deja, lo deja en %TEMP% con el mismo nombre. Devuelve $true si quedo en su lugar.
  try { Set-Content -LiteralPath $ruta -Value $lineas -Encoding UTF8 -ErrorAction Stop; return $true }
  catch {
    try { Set-Content -LiteralPath (Join-Path $env:TEMP ("kit-v3 " + (Split-Path $ruta -Leaf))) -Value $lineas -Encoding UTF8 -ErrorAction Stop } catch { $null = 1 }
    return $false
  }
}
function Preparar-Datos {
  # Como administrador: restablece los permisos de C:\PantallaCliente\datos (una instalacion vieja pudo dejarlos cerrados) para poder escribir el registro.
  # Administradores y SYSTEM: control total; Usuarios (la cuenta de la caja): modificar. Solo toca la carpeta de datos (y la raiz sin recursion).
  try { New-Item -ItemType Directory -Force -Path $Carpeta -ErrorAction Stop | Out-Null; New-Item -ItemType Directory -Force -Path $Datos -ErrorAction Stop | Out-Null } catch { $null = 1 }
  if (-not (Es-Admin)) { return }
  try {
    & takeown.exe /F $Datos /R 2>&1 | Out-Null
    & icacls.exe $Datos /reset /T /C 2>&1 | Out-Null
    & icacls.exe $Datos /remove:d "*S-1-5-32-544" "*S-1-5-32-545" "*S-1-1-0" /T /C 2>&1 | Out-Null
    & icacls.exe $Datos /grant "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-32-545:(OI)(CI)M" /T /C 2>&1 | Out-Null
    & icacls.exe $Carpeta /grant "*S-1-5-18:F" "*S-1-5-32-544:F" "*S-1-5-32-545:RX" /C 2>&1 | Out-Null
  } catch { $null = 1 }
  $prueba = Join-Path $Datos "prueba escritura.tmp"
  try { Set-Content -LiteralPath $prueba -Value "ok" -ErrorAction Stop; Remove-Item -LiteralPath $prueba -Force -ErrorAction SilentlyContinue; return $true } catch { return $false }
}

function Cola-Arranque {
  # v3.2c: ultimas lineas del registro de arranque de los programas (dicen si el candado, los privilegios o un error los detuvo).
  $x = Join-Path $Datos "arranque.txt"
  if (-not (Test-Path -LiteralPath $x)) { $x = Join-Path $env:TEMP "arranque.txt" }
  if (-not (Test-Path -LiteralPath $x)) { return "sin arranque.txt (los programas no llegaron a ejecutar su primera linea)" }
  return ((@(Get-Content -LiteralPath $x -Tail 4 -ErrorAction SilentlyContinue) -join " | ") -replace "\s+", " ")
}
function Capturar-Fallo($archivo, $segundos) {
  # v3.2b: lanza el programa y devuelve lo que dijo (errores incluidos) para mostrarlo en el resumen en vez de adivinar.
  $o = Join-Path $env:TEMP "kit-v3-salida.txt"; $e = Join-Path $env:TEMP "kit-v3-error.txt"
  Remove-Item $o, $e -Force -ErrorAction SilentlyContinue
  $vivo = $false; $cod = ""
  try {
    $p = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$Carpeta\$archivo`"" -RedirectStandardOutput $o -RedirectStandardError $e -WindowStyle Hidden -PassThru
    [void]$p.WaitForExit($segundos * 1000)
    $vivo = -not $p.HasExited
    if (-not $vivo) { $cod = [string]$p.ExitCode }
  } catch { return ("no se pudo lanzar: " + $_.Exception.Message) }
  $t = ""
  foreach ($x in @($e, $o)) { if (Test-Path -LiteralPath $x) { $t += ([string](Get-Content -LiteralPath $x -Raw -ErrorAction SilentlyContinue) + " ") } }
  $t = ($t -replace "\s+", " ").Trim(); if ($t.Length -gt 400) { $t = $t.Substring(0, 400) }
  if ($vivo) { if (-not $t) { $t = "sigue corriendo sin errores tras " + $segundos + " s" } } else { $t = "termino con codigo " + $cod + ": " + $t }
  # v3.2c: el programa de prueba corre con privilegios de administrador; se cierra para no dejar un candado ni un perfil en manos de una copia elevada.
  if ($vivo) { try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2 } catch { $null = 1 } }
  # tambien el navegador que esa copia haya abierto con el perfil del kit (si quedara con privilegios de administrador retendria el perfil)
  try { foreach ($q in @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" -ErrorAction SilentlyContinue)) { if ([string]$q.CommandLine -like "*PantallaCliente*datos*perfil*") { Stop-Process -Id $q.ProcessId -Force -ErrorAction SilentlyContinue } } } catch { $null = 1 }
  return ($t + " || arranque: " + (Cola-Arranque))
}

$ErrorActionPreference = "Continue"
$datosListo = Preparar-Datos
$registro = "$Datos\instalacion.txt"
function Paso($nombre, [scriptblock]$bloque) {
  # Todo lo que diga el paso (incluidos errores) va al registro, no a la pantalla en rojo.
  try { $salida = (& $bloque 2>&1 | Out-String); if ($salida.Trim()) { Anotar-Registro $salida.TrimEnd() }; Hecho $nombre }
  catch { Falta ("FALLO: " + $nombre + " (" + $_.Exception.Message + ")"); Anotar-Registro ("FALLO " + $nombre + ": " + $_.Exception.Message) }
}
Anotar-Registro ("==== {0:yyyy-MM-dd HH:mm:ss} instalacion v3.7 (OTA) en {1} ====" -f (Get-Date), $env:COMPUTERNAME)
if (-not $datosListo) { Falta ("No se pudo escribir en " + $Datos + " (permisos). El registro de esta instalacion queda en " + $script:RegistroTemp) }

# 1) Detectar lo que hay
Write-Host "Revisando lo que ya hay en esta computadora..."
$det = Detectar-Instalacion
foreach ($l in $det.Lineas) { Write-Host ("  " + $l); Anotar-Registro $l }
if ($det.Existe) { Hecho ("Instalacion previa detectada: " + $det.Version + ". Se actualiza encima") } else { Hecho "Instalacion nueva (no habia kit anterior)" }

# 2) Detener lo que corre con codigo viejo y limpiar tareas, arranques y accesos de versiones anteriores
$paradas = Detener-Kit
if ($paradas -gt 0) { Hecho ("Se detuvieron " + $paradas + " proceso(s) del kit viejo que seguian corriendo") }
Paso "Quitar tareas programadas y entradas de inicio viejas del kit" { Limpiar-Tareas; Limpiar-Run }

# 3) VLC: es el reproductor de los videos. Si no esta, se instala con winget (viene con Windows 11).
$vlc = Pan-Buscar-Vlc
if (-not $vlc) {
  Paso "Instalar VLC (winget)" { & winget.exe install -e --id VideoLAN.VLC --silent --scope machine --accept-package-agreements --accept-source-agreements }
  $vlc = Pan-Buscar-Vlc
}
if ($vlc) { Bien ("VLC listo: " + $vlc) } else { Falta "VLC no esta instalado y no se pudo instalar: sin el no hay reproduccion de videos" }

# 4) Copiar el kit, migrar datos viejos, permisos y accesos
Paso "1 Copiar el kit, migrar datos y crear accesos" { & "$PSScriptRoot\1 crear accesos y arranque automatico.ps1" -Silencioso }
[void](Preparar-Datos)
$vigentes = @(Get-ChildItem -LiteralPath $PSScriptRoot -File | Where-Object { $_.Extension -in ".ps1", ".bat" } | ForEach-Object { $_.Name })
Paso "Apartar archivos de versiones anteriores (no se borran)" { Apartar-Archivos-Viejos $vigentes }

# 5) Carpeta de los videos: C:\Pantallas\videos con una subcarpeta por televisor. Cualquier usuario puede copiar videos ahi.
Paso "Carpeta de videos (C:\Pantallas\videos con tv1 a tv4)" {
  New-Item -ItemType Directory -Force -Path $CarpetaVideos | Out-Null
  foreach ($n in 1..4) { New-Item -ItemType Directory -Force -Path (Join-Path $CarpetaVideos ("tv" + $n)) | Out-Null }
  & icacls.exe (Split-Path -Parent $CarpetaVideos) /grant "*S-1-5-32-545:(OI)(CI)M" /C 2>&1 | Out-Null
  Write-Output ("Carpeta lista: " + $CarpetaVideos)
}

# 6) IDENTIDAD: estacion "pantallas-soda". El codigo de enlace (un solo uso) llega con -Codigo; si no, se pide en pantalla.
Write-Host ""
Write-Host "Verificando la identidad de la computadora (pantallas de la Soda)..."
$script:CodigoEnlace = $Codigo
$idr = Asegurar-Identidad "instalar" "pantallas-soda"

# 7) Resto de la configuracion de Windows (idempotente)
Paso "2 Energia y adornos de Windows (sin suspension, pantalla siempre encendida)" { & "$PSScriptRoot\2 energia y pantalla.ps1" -Silencioso }
Paso "4 Actualizaciones de Windows (horas activas)" { & "$PSScriptRoot\4 actualizaciones de Windows.ps1" -Silencioso }
Paso "29 WiFi estable (sin apagado por ahorro de energia del adaptador ni de los USB)" { & "$PSScriptRoot\29 wifi usb.ps1" -Silencioso }

# 8) Actualizaciones en el aire (OTA)
Paso "20 Actualizaciones en el aire (tareas programadas y carpeta segura)" {
  Remove-Item "$Carpeta\ota\.acl-v1" -Force -ErrorAction SilentlyContinue
  Write-Output (Registrar-Tareas-OTA)
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Carpeta\20 actualizador.ps1" -SoloComprobar -Ahora 2>&1 | Out-Null
  if (-not (Test-Path "$Carpeta\ota\.acl-v1")) { throw "No se pudo preparar la carpeta segura ota" }
  if (Test-Path "$Carpeta\ota\actualizador.log") { Write-Output ("Ultimas lineas del actualizador: " + ((@(Get-Content "$Carpeta\ota\actualizador.log" -Tail 3)) -join " | ")) }
}

# 9) Receptor de ordenes firmadas (control remoto desde el panel)
Paso "15 Receptor de ordenes firmadas (tareas programadas)" {
  $as = Ord-Asegurar $Carpeta
  foreach ($c in @($as.cambios)) { Write-Output ("  " + $c) }
  if (@($as.problemas).Count -gt 0) { throw ("No se pudo dejar listo el receptor de ordenes: " + (@($as.problemas) -join "; ")) }
  Start-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue
  $t = 0; while (-not (Test-Path "$Carpeta\ordenes\ordenes.log") -and $t -lt 30) { Start-Sleep -Seconds 1; $t++ }
  if (-not (Test-Path "$Carpeta\ordenes\ordenes.log")) { throw "El receptor de ordenes no arranco (no escribio su bitacora). Ver el Programador de tareas: La Bomba Kit - Ordenes" }
  Write-Output ("Bitacora del receptor: " + ((@(Get-Content "$Carpeta\ordenes\ordenes.log" -Tail 2)) -join " | "))
}

# 10) Vigilante de red (SYSTEM, desde que enciende la PC, sin parar)
Paso "31 Vigilante de red (tarea programada como SYSTEM)" {
  Write-Output (Registrar-Tarea-Red)
  Write-Output (Pan-Reiniciar-Red-Tarea)
  $t = 0; while (-not (Test-Path "$Datos\red.json") -and $t -lt 40) { Start-Sleep -Seconds 1; $t++ }
  if (-not (Test-Path "$Datos\red.json")) { throw "El vigilante de red no escribio su estado (datos\red.json) en 40 s" }
  Write-Output ("Estado de la red: " + (Get-Content "$Datos\red.json" -Raw -Encoding UTF8))
}

# 11) Accesos: solo Reparar y Actualizar kit en el Escritorio; en el inicio solo Latido y Reproductor
Paso "Dejar solo los iconos permitidos y quitar repetidos" { [void](Crear-Acceso-Actualizar); Limpiar-Accesos; Write-Output (Pan-Iconos $Carpeta); Limpiar-Inicio }

# 12) Latido: se arranca con el codigo nuevo y se comprueba que de verdad arranco
Paso "11 Iniciar el latido hacia el panel" {
  if (-not (Test-Path "$Carpeta\11 latido.ps1")) { throw "No se copio 11 latido.ps1 a $Carpeta" }
  Remove-Item "$Datos\latido.txt" -Force -ErrorAction SilentlyContinue
  $lnk = Join-Path ([Environment]::GetFolderPath("CommonStartup")) "Latido.lnk"
  if (Test-Path $lnk) { Start-Process -FilePath "$env:SystemRoot\explorer.exe" -ArgumentList "`"$lnk`"" }
  else { Lanzar-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Carpeta\11 latido.ps1`"") }
  $t = 0; while (-not (Test-Path "$Datos\latido.txt") -and $t -lt 20) { Start-Sleep -Seconds 1; $t++ }
  if (-not (Test-Path "$Datos\latido.txt")) {
    Lanzar-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Carpeta\11 latido.ps1`"")
    $t = 0; while (-not (Test-Path "$Datos\latido.txt") -and $t -lt 30) { Start-Sleep -Seconds 1; $t++ }
  }
  if (-not (Test-Path "$Datos\latido.txt")) { throw ("El latido no arranco. Salida: " + (Capturar-Fallo "11 latido.ps1" 25)) }
}

# 13) Reproductor: se abre y se comprueba que escribio su estado
Paso "0 Abrir el reproductor de videos" {
  $lnk = Join-Path ([Environment]::GetFolderPath("CommonStartup")) "Reproductor.lnk"
  if (-not (Test-Path $lnk)) { throw "No esta el acceso Reproductor" }
  Remove-Item "$Datos\pantallas.json" -Force -ErrorAction SilentlyContinue
  Start-Process -FilePath "$env:SystemRoot\explorer.exe" -ArgumentList "`"$lnk`""
  $t = 0; while (-not (Test-Path "$Datos\pantallas.json") -and $t -lt 40) { Start-Sleep -Seconds 1; $t++ }
  if (-not (Test-Path "$Datos\pantallas.json")) { throw ("El reproductor no escribio su estado en 40 s. Salida: " + (Capturar-Fallo "0 abrir caja y pantalla.ps1" 25)) }
  Write-Output ("Estado del reproductor: " + (Get-Content "$Datos\pantallas.json" -Raw -Encoding UTF8))
}
$pantallasN = [System.Windows.Forms.Screen]::AllScreens.Count
Bien ("Pantallas conectadas: " + $pantallasN + " (el reproductor usa una por televisor, hasta " + $MaxPantallas + ")")
$lis = Pan-Listas $CarpetaVideos
$nv = @($lis.Comunes).Count; foreach ($k in $lis.Propias.Keys) { $nv += @($lis.Propias[$k]).Count }
if ($nv -eq 0) { Falta ("Todavia no hay videos en " + $CarpetaVideos + ": copiar los videos a las carpetas tv1 a tv4 (o sueltos en esa carpeta para todos); el reproductor los toma solo en 10 segundos") } else { Bien ($nv + " video(s) encontrados en " + $CarpetaVideos) }
if ($idr.Resultado -ne "ok") { Falta "SIN IDENTIDAD VALIDA: correr ENLAZAR EQUIPO.bat (o Reparar) con un codigo de enlace nuevo" }

# 14) Resumen
[void](Escribir-Archivo "$Datos\version kit.txt" @($VersionKit, ("Instalada: " + (Get-Date).ToString("s")), ("Equipo: " + $env:COMPUTERNAME)))
$completo = Texto-Resumen 0
[void](Escribir-Archivo "$Datos\resumen instalacion.txt" $completo)
Anotar-Registro $completo
Write-Host ""
Write-Host "================ RESUMEN DE LA INSTALACION (kit $VersionKit) ================"
Write-Host $completo
Write-Host "Resumen guardado en $Datos\resumen instalacion.txt   Registro completo: $registro (si no se pudo escribir ahi: $script:RegistroTemp)"
if (-not $Silencioso) { $corto = Texto-Resumen 8; if ($corto.Length -gt 1500) { $corto = $corto.Substring(0, 1500) + "..." }; [void](Dialogo ("Resumen de la instalacion (kit " + $VersionKit + ")") ($corto.Replace("`r`n", "`n").Replace("`n", "`r`n")) @("Aceptar") -tam 11) }
Pausa
