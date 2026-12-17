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
    "--no-qt-system-tray", "--no-snapshot-preview", "--mouse-hide-timeout=500", "--no-stats", "--no-metadata-network-access")
  if ($sinAudio) { $a += "--no-audio" }
  $a += ('"' + $lista + '"')
  return $a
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
