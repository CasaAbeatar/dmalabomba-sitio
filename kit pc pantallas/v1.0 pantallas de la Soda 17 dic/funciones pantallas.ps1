# Funciones del kit de pantallas (v1.0, 17 dic 2026). No se ejecuta solo. Solo ASCII en el codigo.
# Las usan "0 abrir caja y pantalla.ps1" (en este kit es el REPRODUCTOR; se conserva el nombre porque el latido, las ordenes y el actualizador lo buscan asi),
# "31 red.ps1" (vigilante de red), "6 reparar.ps1", "10 diagnostico.ps1" y la instalacion.
$script:ExtVideo = @(".mp4", ".mkv", ".avi", ".mov", ".wmv", ".webm", ".m4v", ".mpg", ".mpeg", ".ts")

function Pan-Buscar-Vlc {
  foreach ($c in @((Join-Path $env:ProgramFiles "VideoLAN\VLC\vlc.exe"), (Join-Path ${env:ProgramFiles(x86)} "VideoLAN\VLC\vlc.exe"))) {
    if ($c -and (Test-Path -LiteralPath $c)) { return $c }
  }
  return $null
}

function Pan-Extender {
  # Pone los monitores en modo Extender (SDC_TOPOLOGY_EXTEND + SDC_APPLY). No toca resoluciones.
  try { [void][W32]::SetDisplayConfig(0, [IntPtr]::Zero, 0, [IntPtr]::Zero, 0x84) } catch { return $false }
  return $true
}

function Pan-Archivos-Video($carpeta) {
  # Se ignoran los archivos modificados hace menos de $PantallasEdadMinimaSeg segundos (todavia se estan copiando).
  $edad = 20; if ($null -ne $script:PanEdadMin) { $edad = [int]$script:PanEdadMin }
  $limite = [DateTime]::UtcNow.AddSeconds(-$edad)
  return @(Get-ChildItem -LiteralPath $carpeta -File -ErrorAction SilentlyContinue | Where-Object { ($script:ExtVideo -contains $_.Extension.ToLower()) -and ($_.LastWriteTimeUtc -le $limite) } | Sort-Object Name | ForEach-Object { $_.FullName })
}

function Pan-Listas($raiz) {
  # Devuelve @{ Propias = hashtable tv -> archivos; Comunes = archivos sueltos en la raiz }.
  # Subcarpetas "tv1".."tv9" o "pantalla 1".."pantalla 9": videos propios de ese televisor. Videos sueltos en la raiz: se usan en los televisores que no tengan carpeta propia.
  $propias = @{}
  $comunes = @()
  if (Test-Path -LiteralPath $raiz) {
    $comunes = Pan-Archivos-Video $raiz
    foreach ($d in @(Get-ChildItem -LiteralPath $raiz -Directory -ErrorAction SilentlyContinue)) {
      $m = [regex]::Match($d.Name, '(?i)^(tv|pantalla)\s*([1-9])$')
      if (-not $m.Success) { continue }
      $fs = Pan-Archivos-Video $d.FullName
      if ($fs.Count -gt 0) { $propias[[int]$m.Groups[2].Value] = $fs }
    }
  }
  return @{ Propias = $propias; Comunes = $comunes }
}

function Pan-Firma($archivos) {
  # Huella de la lista (nombres, tamanos y fechas): si cambia, el reproductor de ese televisor se reinicia con la lista nueva.
  $partes = @()
  foreach ($f in @($archivos)) {
    try { $i = Get-Item -LiteralPath $f -ErrorAction Stop; $partes += ("{0}|{1}|{2}" -f $i.FullName, $i.Length, $i.LastWriteTimeUtc.Ticks) } catch { $partes += ($f + "|falta") }
  }
  $sha = [Security.Cryptography.SHA1]::Create()
  try { return ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($partes -join ";")))) -replace "-", "") } finally { $sha.Dispose() }
}

function Pan-Escribir-Lista($ruta, $archivos) {
  $l = New-Object System.Collections.Generic.List[string]
  $l.Add("#EXTM3U")
  foreach ($f in @($archivos)) { $l.Add([string]$f) }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $ruta) | Out-Null
  [IO.File]::WriteAllLines($ruta, $l.ToArray(), (New-Object Text.UTF8Encoding($false)))
}

function Pan-Argumentos-Vlc($lista, $indicePantalla, $sinAudio) {
  # Una copia de VLC por televisor: pantalla completa en su monitor, en bucle, sin menus, sin rotulos, sin cursor.
  $a = @("--no-one-instance", "--no-playlist-enqueue", "--loop", "--no-video-title-show", "--no-osd", "--fullscreen",
    ("--qt-fullscreen-screennumber=" + $indicePantalla), "--no-qt-fs-controller", "--no-qt-error-dialogs", "--no-qt-privacy-ask",
    "--no-qt-system-tray", "--no-snapshot-preview", "--mouse-hide-timeout=500", "--no-stats", "--no-metadata-network-access",
    "--no-qt-updates-notif")   # "kit sin cuadros" (18 dic 2026, cambio 7): sin el aviso de "hay una version nueva de VLC"
  if ($sinAudio) { $a += "--no-audio" }
  $a += ('"' + $lista + '"')
  return $a
}
function Pan-Escribir-Vlcrc {
  # "kit sin cuadros" (cambio 7): preferencias de VLC para la cuenta que lo lanza (sesion actual), ademas de las banderas de linea de comandos.
  # Evita que el primer arranque pregunte por privacidad/red y que VLC busque actualizaciones de si mismo. Idempotente: se puede reescribir sin dano.
  # Devuelve $true si quedo escrito, $false si no se pudo (nunca lanza: una preferencia de VLC no debe tumbar la instalacion).
  try {
    $carpeta = Join-Path $env:APPDATA "vlc"
    New-Item -ItemType Directory -Force -Path $carpeta | Out-Null
    $ruta = Join-Path $carpeta "vlcrc"
    $claves = [ordered]@{
      "qt-updates-notif" = "0"
      "qt-privacy-ask" = "0"
      "metadata-network-access" = "0"
      "qt-system-tray" = "0"
      "qt-error-dialogs" = "0"
    }
    $lineas = New-Object System.Collections.Generic.List[string]
    $vistas = @{}
    if (Test-Path -LiteralPath $ruta) {
      foreach ($l in @(Get-Content -LiteralPath $ruta -Encoding UTF8 -ErrorAction SilentlyContinue)) {
        $t = [string]$l
        $m = [regex]::Match($t, '^([A-Za-z0-9_-]+)=')
        if ($m.Success -and $claves.Contains($m.Groups[1].Value)) { continue }   # se reemplaza mas abajo con el valor correcto
        $lineas.Add($t)
      }
    } else {
      $lineas.Add("[core]")
    }
    foreach ($k in $claves.Keys) { $lineas.Add($k + "=" + $claves[$k]) }
    [IO.File]::WriteAllLines($ruta, $lineas.ToArray(), (New-Object Text.UTF8Encoding($false)))
    return $true
  } catch { Write-Verbose ("Pan-Escribir-Vlcrc: " + $_.Exception.Message); return $false }
}

function Pan-Detener-Vlc($soloNuestros = $true) {
  # Cierra las copias de VLC que lanzo este kit (se reconocen por la carpeta de listas en su linea de comandos).
  $n = 0
  foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='vlc.exe'" -ErrorAction SilentlyContinue)) {
    $c = [string]$p.CommandLine
    if ((-not $soloNuestros) -or ($c -like "*listas*tv*.m3u8*")) { try { & taskkill.exe /PID $p.ProcessId /T /F 2>&1 | Out-Null; $n++ } catch { $null = 1 } }
  }
  return $n
}

function Registrar-Tarea-Red {
  # Tarea "La Bomba Kit - Red": corre como SYSTEM desde que enciende la PC (sin esperar a que nadie inicie sesion), sin limite de tiempo, y se reinicia sola si cae.
  if (-not (Get-Command Register-ScheduledTask -ErrorAction SilentlyContinue)) { throw "Windows no ofrece tareas programadas en esta PC" }
  $ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  $acc = New-ScheduledTaskAction -Execute $ps -Argument ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"" + $Carpeta + "\31 red.ps1`"")
  $trig = New-ScheduledTaskTrigger -AtStartup
  $pri = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
  $conf = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
  Register-ScheduledTask -TaskName "La Bomba Kit - Red" -TaskPath "\La Bomba\" -Action $acc -Trigger $trig -Principal $pri -Settings $conf -Description "Vigilante de red: busca siempre una salida a internet (cable, WiFi guardado, DNS publico) y avisa al panel" -Force | Out-Null
  $t = Get-ScheduledTask -TaskName "La Bomba Kit - Red" -TaskPath "\La Bomba\" -ErrorAction Stop
  return ("Tarea creada: " + $t.TaskName + " (" + $t.Principal.UserId + ", al encender, sin limite de tiempo)")
}

function Pan-Reiniciar-Red-Tarea {
  # Despues de una actualizacion el vigilante debe correr con el codigo nuevo.
  try {
    Stop-ScheduledTask -TaskName "La Bomba Kit - Red" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue
    foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*31 red.ps1*" -and $_.ProcessId -ne $PID })) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 2
    Start-ScheduledTask -TaskName "La Bomba Kit - Red" -TaskPath "\La Bomba\" -ErrorAction Stop
    return "vigilante de red reiniciado"
  } catch { return ("no se pudo reiniciar el vigilante de red: " + $_.Exception.Message) }
}

function Pan-Anotar($t) {
  # Registro simple del kit de pantallas (nunca falla).
  try { New-Item -ItemType Directory -Force -Path $Datos | Out-Null; Add-Content -LiteralPath (Join-Path $Datos "registro.txt") -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), [string]$t) -ErrorAction Stop } catch { $null = 1 }
}

function Enlazar-Pantallas($motivo) {
  # Enlace de la mini PC con el panel: la estacion es siempre "pantallas-soda". El codigo de 8 letras y numeros (un solo uso, vence en 12 horas) llega por el parametro -Codigo
  # de la instalacion ($script:CodigoEnlace) o, si no, se pide en pantalla. Devuelve "enlazada" o "despues".
  $est = "pantallas-soda"
  while ($true) {
    $codigo = ([string]$script:CodigoEnlace -replace '[^A-Za-z0-9]', '').ToUpper()
    if ($codigo.Length -ne 8) {
      if ($Silencioso) { Pan-Anotar "Enlace: falta el codigo de enlace (instalacion silenciosa)."; return "despues" }
      $texto = [string]$motivo + "`r`n`r`nEscriba el codigo de enlace de 8 letras y numeros para " + (Nombre-Estacion $est) + ".`r`n`r`nSirve una sola vez y vence en 12 horas."
      $k = Dialogo "Codigo de enlace" $texto @("Enlazar", "Enlazar despues") -Campo
      if ((-not $k) -or (-not $k.Boton) -or ($k.Boton -eq "Enlazar despues")) { return "despues" }
      $codigo = (([string]$k.Texto) -replace '[^A-Za-z0-9]', '').ToUpper()
      if ($codigo.Length -ne 8) { [void](Dialogo "Codigo incompleto" "El codigo debe tener 8 letras y numeros. Revise y escribalo de nuevo." @("Aceptar")); continue }
    }
    $script:CodigoEnlace = ""   # un codigo es de un solo uso: no se reintenta con el mismo
    try { $rr = Llamar-Rpc "equipo_enrolar" ([ordered]@{ p_codigo = $codigo; p_estacion = $est; p_pc = $env:COMPUTERNAME }) 20 }
    catch {
      Pan-Anotar ("Enlace: sin conexion con el panel: " + $_.Exception.Message)
      if ($Silencioso) { return "despues" }
      [void](Dialogo "Sin conexion" ("No se pudo hablar con el panel. Revise el internet y vuelva a intentar.`r`n`r`n" + $_.Exception.Message) @("Aceptar")); continue
    }
    if (-not $rr.ok) {
      Pan-Anotar ("Enlace: el panel no acepto el codigo: " + $rr.motivo)
      if ($Silencioso) { return "despues" }
      [void](Dialogo "No se enlazo" ("El panel no acepto el codigo: " + $rr.motivo + "`r`n`r`nPida un codigo nuevo.") @("Aceptar")); continue
    }
    Guardar-Identidad $rr.estacion $rr.token
    return "enlazada"
  }
}

# ---- Iconos del kit (originales, rojo y ambar de La Bomba). Viajan como texto base64 dentro de este archivo, asi el OTA los lleva sin archivos binarios.
$script:IcoActualizar = (
  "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" +
  "pwAAAABJRU5ErkJggg=="
)
$script:IcoReparar = (
  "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"
)
function Pan-Iconos($carpeta) {
  # Escribe iconos\actualizar-kit.ico y iconos\reparar.ico en la carpeta del kit instalado y se los pone a los accesos del Escritorio. Devuelve un texto.
  try {
    $dir = Join-Path $carpeta "iconos"
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    [IO.File]::WriteAllBytes((Join-Path $dir "actualizar-kit.ico"), [Convert]::FromBase64String($script:IcoActualizar))
    [IO.File]::WriteAllBytes((Join-Path $dir "reparar.ico"), [Convert]::FromBase64String($script:IcoReparar))
    $escr = [Environment]::GetFolderPath("CommonDesktopDirectory")
    $ws = New-Object -ComObject WScript.Shell
    foreach ($par in @(@("Actualizar kit.lnk", "actualizar-kit.ico"), @("Reparar.lnk", "reparar.ico"))) {
      $lnk = Join-Path $escr $par[0]
      if (Test-Path -LiteralPath $lnk) { $a = $ws.CreateShortcut($lnk); $a.IconLocation = ((Join-Path $dir $par[1]) + ",0"); $a.Save() }
    }
    return "iconos listos"
  } catch { return ("iconos: " + $_.Exception.Message) }
}

function Pan-Carpeta-Videos {
  # La carpeta de videos esta en el Escritorio ("Videos TV"): se copian ahi los videos. Crea tv1..tv4, da permiso a los usuarios y mueve lo que hubiera en la carpeta antigua C:\Pantallas\videos.
  try {
    New-Item -ItemType Directory -Force -Path $CarpetaVideos | Out-Null
    foreach ($n in 1..4) { New-Item -ItemType Directory -Force -Path (Join-Path $CarpetaVideos ("tv" + $n)) | Out-Null }
    & icacls.exe $CarpetaVideos /grant "*S-1-5-32-545:(OI)(CI)M" /C 2>&1 | Out-Null
    $viejo = "C:\Pantallas\videos"; $movidos = 0
    if ((Test-Path -LiteralPath $viejo) -and ($viejo -ne $CarpetaVideos)) {
      foreach ($f in @(Get-ChildItem -LiteralPath $viejo -File -Recurse -ErrorAction SilentlyContinue)) {
        $rel = $f.FullName.Substring($viejo.Length).TrimStart("\")
        $dest = Join-Path $CarpetaVideos $rel
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
        if (-not (Test-Path -LiteralPath $dest)) { Move-Item -LiteralPath $f.FullName -Destination $dest -Force; $movidos++ }
      }
    }
    return ("carpeta de videos lista en el Escritorio: " + $CarpetaVideos + " (movidos de la carpeta antigua: " + $movidos + ")")
  } catch { return ("carpeta de videos: " + $_.Exception.Message) }
}
