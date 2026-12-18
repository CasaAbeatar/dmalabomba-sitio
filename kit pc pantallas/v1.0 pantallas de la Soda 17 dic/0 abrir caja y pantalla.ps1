# REPRODUCTOR DE VIDEOS (kit de pantallas p1.0, 17 dic 2026). En el kit de caja este archivo abre el facturador; aqui conserva el nombre porque el latido, las ordenes y el actualizador
# lo buscan asi. Lo abre el acceso "Reproductor" del inicio de Windows (cuenta de la PC, sin privilegios) y se queda corriendo.
# Hace: una copia de VLC por televisor (pantalla completa en su monitor, en bucle, sin menus), con los videos de C:\Pantallas\videos:
#   tv1..tv4 = videos propios de cada televisor; videos sueltos en la raiz = los usan los televisores sin carpeta propia. Los videos estan en el disco: no dependen de internet.
# Vigila cada $SegundosVigilarReproductor s: si una copia se cierra o se cuelga la vuelve a abrir; si cambian los videos de un televisor reinicia solo ese; si cambia el numero de pantallas
# reacomoda todo; mantiene la pantalla encendida. Escribe datos\pantallas.json (lo lee el latido) y datos\reproductor.txt. Orden "reiniciar_caja" = reiniciar el reproductor (marca datos\reiniciar reproductor.flag).
# Parametros SOLO para pruebas automaticas: -Una (una sola vuelta), -Prueba (sin candado), -Raiz (carpeta de pruebas con videos y datos), -Reproductor (programa de prueba en lugar de VLC), -Segundos (segundos entre vueltas).
param([switch]$Una, [switch]$Prueba, [string]$Raiz = "", [string]$Reproductor = "", [int]$Segundos = 0)
$ErrorActionPreference = "Continue"
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
. "$PSScriptRoot\funciones pantallas.ps1"
if ($Raiz) { $CarpetaVideos = Join-Path $Raiz "videos"; $Datos = Join-Path $Raiz "datos" }
if ($Segundos -gt 0) { $SegundosVigilarReproductor = $Segundos }
New-Item -ItemType Directory -Force -Path $Datos | Out-Null
try { [void](Pan-Escribir-Vlcrc) } catch { Write-Verbose "Pan-Escribir-Vlcrc" }   # "kit sin cuadros": aqui SI es la cuenta real que lanza VLC (no SYSTEM ni la del instalador)
$script:ArchivoEventos = Join-Path $Datos "eventos pendientes.jsonl"
$log = Join-Path $Datos "reproductor.txt"
function Anotar($t) {
  try {
    if ((Test-Path -LiteralPath $log) -and ((Get-Item -LiteralPath $log).Length -gt 300KB)) { Move-Item -LiteralPath $log -Destination "$log.old" -Force }
    Add-Content -LiteralPath $log -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $t)
  } catch { Write-Verbose "no se pudo escribir el registro" }
}
Add-Type -AssemblyName System.Windows.Forms
if (-not $Prueba) {
  $c = Crear-Mutex "Local\ReproductorLB"
  if (-not $c.Tengo) { exit }
  $script:Candado = $c.Mutex
}
try { (Get-Process -Id $PID).PriorityClass = "BelowNormal" } catch { Write-Verbose "sin prioridad baja" }
if (-not ([System.Management.Automation.PSTypeName]'LBPantalla').Type) {
  Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class LBPantalla { [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f); }'
}
function Epoch { return [int64][Math]::Floor(([DateTime]::UtcNow - (New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc))).TotalSeconds) }
Anotar ("Reproductor iniciado. Kit {0}. Videos en {1}" -f $VersionKit, $CarpetaVideos)
New-Item -ItemType Directory -Force -Path $CarpetaVideos | Out-Null
if (-not $Prueba) { [void](Pan-Detener-Vlc) }   # copias que hubieran quedado de una corrida anterior
$carpetaListas = Join-Path $Datos "listas"
if ($Prueba) { $script:PanEdadMin = 0 }
$ultExtender = [DateTime]::MinValue
$tvs = @{}                 # n -> @{ Proc; Firma; Desde; Reinicios; Recientes (lista de epochs); FallosResp; Archivos; Estado }
$ultPantallas = -1
$atendido = 0
$sinVlcAvisado = $false
$inicio = Get-Date

function Detener-Tv($n) {
  $t = $tvs[$n]
  if ($t -and $t.Proc) { try { if (-not $t.Proc.HasExited) { & taskkill.exe /PID $t.Proc.Id /T /F 2>&1 | Out-Null } } catch { $null = 1 } }
}
function Iniciar-Tv($n, $archivos, $firma, $vlc, $nPant) {
  $t = $tvs[$n]
  if (-not $t) { $t = @{ Proc = $null; Firma = ""; Desde = $null; Reinicios = 0; Recientes = @(); FallosResp = 0; Archivos = 0; Estado = "" }; $tvs[$n] = $t }
  Detener-Tv $n
  $t.UltimoIntento = Get-Date
  $lista = Join-Path $carpetaListas ("tv" + $n + ".m3u8")
  Pan-Escribir-Lista $lista $archivos
  $idx = [Math]::Min($n - 1, $nPant - 1)
  $args2 = Pan-Argumentos-Vlc $lista $idx $PantallasSinAudio
  try {
    $t.Proc = Start-Process -FilePath $vlc -ArgumentList $args2 -PassThru
    $null = $t.Proc.Handle
    try { $t.Proc.PriorityClass = "Normal" } catch { $null = 1 }
    $t.Firma = $firma; $t.Desde = Get-Date; $t.Archivos = @($archivos).Count; $t.FallosResp = 0; $t.Estado = "reproduciendo"
    Anotar ("TV{0}: reproduciendo {1} video(s) en la pantalla {2} (pid {3})" -f $n, $t.Archivos, ($idx + 1), $t.Proc.Id)
    return $true
  } catch {
    $t.Proc = $null; $t.Estado = "no arranco"
    Anotar ("TV{0}: no se pudo abrir el reproductor: {1}" -f $n, $_.Exception.Message)
    return $false
  }
}

while ($true) {
  try {
    [void][LBPantalla]::SetThreadExecutionState([uint32]2147483651)   # pantalla y PC siempre encendidas mientras corre el reproductor
    $vlc = $Reproductor; if (-not $vlc) { $vlc = Pan-Buscar-Vlc }
    $nPant = [Math]::Max(1, [System.Windows.Forms.Screen]::AllScreens.Count)
    if ((-not $Prueba) -and $nPant -lt $MaxPantallas -and ((Get-Date) - $ultExtender).TotalMinutes -ge 3) {
      $ultExtender = Get-Date
      if (Pan-Extender) { Start-Sleep -Seconds 3; $nPant = [Math]::Max(1, [System.Windows.Forms.Screen]::AllScreens.Count); Anotar ("Se pidio modo Extender a Windows; pantallas ahora: {0}" -f $nPant) }
    }
    $nUsar = [Math]::Min($nPant, $MaxPantallas)
    if ($ultPantallas -ne $nPant) {
      if ($ultPantallas -ge 0) {
        Anotar ("Cambio el numero de pantallas: antes {0}, ahora {1}. Se reacomodan los reproductores." -f $ultPantallas, $nPant)
        Registrar-Evento "pantallas_cambio" ("Pantallas detectadas: antes {0}, ahora {1}" -f $ultPantallas, $nPant)
        foreach ($k in @($tvs.Keys)) { Detener-Tv $k; $tvs[$k].Firma = ""; $tvs[$k].Desde = $null }
      } else { Anotar ("Pantallas detectadas al arrancar: {0}" -f $nPant) }
      $ultPantallas = $nPant
    }
    # Pedido de reinicio (orden reiniciar_caja): se cierran todas las copias y se abren de nuevo en esta misma vuelta.
    $flag = Join-Path $Datos "reiniciar reproductor.flag"
    if (Test-Path -LiteralPath $flag) {
      $pedido = 0; try { $pedido = [int64](([IO.File]::ReadAllText($flag)).Trim()) } catch { $pedido = Epoch }
      Remove-Item -LiteralPath $flag -Force -ErrorAction SilentlyContinue
      Anotar "Reinicio del reproductor pedido por una orden."
      foreach ($k in @($tvs.Keys)) { Detener-Tv $k; $tvs[$k].Firma = ""; $tvs[$k].Desde = $null; $tvs[$k].UltimoIntento = $null }
      if (-not $Prueba) { [void](Pan-Detener-Vlc) }
      $atendido = $pedido
    }
    $listas = Pan-Listas $CarpetaVideos
    $sinVideos = $true
    if (-not $vlc) {
      if (-not $sinVlcAvisado) { Anotar "No esta instalado VLC: no hay con que reproducir."; Registrar-Evento "reproductor_sin_vlc" "No se encontro VLC en la PC de las pantallas"; $sinVlcAvisado = $true }
    } else {
      $sinVlcAvisado = $false
      for ($n = 1; $n -le $MaxPantallas; $n++) {
        $lista = @(); if ($listas.Propias.ContainsKey($n)) { $lista = @($listas.Propias[$n]) } elseif (@($listas.Comunes).Count -gt 0) { $lista = @($listas.Comunes) }
        $t = $tvs[$n]
        if ($n -gt $nUsar -or $lista.Count -eq 0) {
          if ($t -and $t.Proc) { Detener-Tv $n; $t.Proc = $null; $t.Firma = ""; $t.Estado = $(if ($n -gt $nUsar) { "sin pantalla" } else { "sin videos" }) }
          elseif (-not $t) { $tvs[$n] = @{ Proc = $null; Firma = ""; Desde = $null; Reinicios = 0; Recientes = @(); FallosResp = 0; Archivos = 0; Estado = $(if ($n -gt $nUsar) { "sin pantalla" } else { "sin videos" }) } }
          continue
        }
        $sinVideos = $false
        $firma = Pan-Firma $lista
        $vivo = ($t -and $t.Proc -and -not $t.Proc.HasExited)
        if ($vivo) {
          $t.Proc.Refresh()
          if (-not $t.Proc.Responding) { $t.FallosResp++ } else { $t.FallosResp = 0 }
          if ($t.FallosResp -ge 3) { Anotar ("TV{0}: el reproductor no responde hace {1} revisiones; se reinicia." -f $n, $t.FallosResp); $vivo = $false; Detener-Tv $n }
        }
        if ($vivo -and $t.Firma -eq $firma) { continue }
        $motivo = "primer arranque"
        if ($t -and $t.Firma -and $t.Firma -ne $firma -and $vivo) { $motivo = "cambiaron los videos" }
        elseif ($t -and $t.Desde -and -not $vivo) { $motivo = "el reproductor se habia cerrado" }
        if ($t -and $t.UltimoIntento) {   # no martillar: 10 s normal, 60 s si ya se reinicio 3 veces en 10 min
          $espera = 10; if (@($t.Recientes).Count -ge 3) { $espera = 60 }
          if (((Get-Date) - $t.UltimoIntento).TotalSeconds -lt $espera -and -not $vivo) { continue }
        }
        $ok = Iniciar-Tv $n $lista $firma $vlc $nPant
        $t = $tvs[$n]
        if ($t.Desde -and $motivo -ne "primer arranque" -and $motivo -ne "cambiaron los videos") {
          $t.Reinicios++
          $ahora = Epoch
          $t.Recientes = @(@($t.Recientes) | Where-Object { ($ahora - $_) -lt 600 }) + @($ahora)
          Anotar ("TV{0}: reiniciado ({1})" -f $n, $motivo)
          if (@($t.Recientes).Count -eq 3) { Registrar-Evento "reproductor_inestable" ("TV{0} se reinicio 3 veces en 10 minutos ({1})" -f $n, $motivo) }
        } elseif ($motivo -eq "cambiaron los videos") { Anotar ("TV{0}: lista nueva de videos" -f $n) }
      }
      if ($sinVideos -and ((Get-Date) - $inicio).TotalMinutes -ge 2 -and -not (Test-Path -LiteralPath (Join-Path $Datos "sin videos avisado.txt"))) {
        Anotar ("No hay videos en {0}" -f $CarpetaVideos)
        Registrar-Evento "reproductor_sin_videos" ("No hay videos en " + $CarpetaVideos)
        Set-Content -LiteralPath (Join-Path $Datos "sin videos avisado.txt") -Value (Get-Date).ToString("s")
      }
      if (-not $sinVideos) { Remove-Item -LiteralPath (Join-Path $Datos "sin videos avisado.txt") -Force -ErrorAction SilentlyContinue }
    }
    # Estado para el latido y el diagnostico
    $lista2 = @()
    foreach ($k in (@($tvs.Keys) | Sort-Object)) {
      $t = $tvs[$k]
      $corre = [bool]($t.Proc -and -not $t.Proc.HasExited)
      $lista2 += [ordered]@{ tv = [int]$k; corre = $corre; pid = $(if ($corre) { $t.Proc.Id } else { 0 }); videos = [int]$t.Archivos; reinicios = [int]$t.Reinicios; estado = [string]$t.Estado; desde = $(if ($t.Desde) { $t.Desde.ToString("s") } else { "" }) }
    }
    $estado = [ordered]@{ ts = (Get-Date).ToString("s"); epoch = (Epoch); pantallas = $nPant; vlc = [string]$vlc; sin_audio = [bool]$PantallasSinAudio; atendido = $atendido; carpeta = $CarpetaVideos; tvs = $lista2 }
    $tmp = Join-Path $Datos "pantallas.json.tmp"
    [IO.File]::WriteAllText($tmp, (ConvertTo-Json -InputObject $estado -Depth 5 -Compress), (New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $tmp -Destination (Join-Path $Datos "pantallas.json") -Force
  } catch { Anotar ("Error: " + $_.Exception.Message) }
  if ($Una) { break }
  Start-Sleep -Seconds $SegundosVigilarReproductor
}
