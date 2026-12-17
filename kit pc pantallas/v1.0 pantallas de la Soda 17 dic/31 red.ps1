# VIGILANTE DE RED (kit de pantallas p1.0, 17 dic 2026). Pedido de Emil el 17 dic: la mini PC debe buscar SIEMPRE una forma de conectarse; si se queda sin internet, busca el WiFi sin parar.
# Corre como SYSTEM desde que la PC enciende (tarea "La Bomba Kit - Red"), antes de que nadie inicie sesion, y no termina nunca.
# Cada $SegundosRed s (cada $SegundosRedCaida s si no hay internet) comprueba que haya salida real (no solo cable conectado). Si no la hay, sube por esta escalera, sin repetir lo mismo antes de tiempo:
#   1) activa los adaptadores fisicos que estuvieran desactivados   2) prueba cada red WiFi guardada en la PC, una por una (la ultima buena primero), y se queda con la que da internet
#   3) reinicia el adaptador que esta conectado pero sin salida   4) renueva la direccion (DHCP) y limpia el DNS   5) si hay salida por IP pero no resuelve nombres, pone DNS publicos (26 dns publico.ps1)
# Prefiere el cable: no cambia nada mientras haya internet. Registra todo en datos\red.txt y deja datos\red.json (lo lee el latido). Los eventos (caida larga, recuperada y como) se guardan en la
# cola del panel y se mandan en cuanto vuelve la red. NO guarda claves de WiFi: solo usa las redes que Windows ya tiene guardadas (para todos los usuarios, para conectar antes de iniciar sesion).
# Parametros SOLO para pruebas: -Una (una vuelta), -Vueltas N, -Segundos S (espera entre vueltas), -Prueba (no cambia adaptadores ni redes, solo anota lo que haria), -CarpetaDatos, -Simular caida|caida-luego-ok.
param([switch]$Una, [switch]$Prueba, [string]$CarpetaDatos = "", [int]$Vueltas = 0, [int]$Segundos = 0, [string]$Simular = "")
$ErrorActionPreference = "Continue"
. "$PSScriptRoot\config.ps1"
if ($CarpetaDatos) { $Datos = $CarpetaDatos }
New-Item -ItemType Directory -Force -Path $Datos | Out-Null
$log = Join-Path $Datos "red.txt"
$arcEstado = Join-Path $Datos "red.json"
$arcEventos = Join-Path $Datos "eventos pendientes.jsonl"
$arcUltimoWifi = Join-Path $Datos "red ultimo wifi.txt"
function Anotar($t) {
  try {
    if ((Test-Path -LiteralPath $log) -and ((Get-Item -LiteralPath $log).Length -gt 300KB)) { Move-Item -LiteralPath $log -Destination "$log.old" -Force }
    Add-Content -LiteralPath $log -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $t)
  } catch { Write-Verbose "no se pudo escribir el registro" }
}
function Evento($tipo, $detalle) {
  # Mismo formato que Registrar-Evento del kit (el latido lo envia).
  try {
    if ((Test-Path -LiteralPath $arcEventos) -and ((Get-Item -LiteralPath $arcEventos).Length -gt 200KB)) { $ult = @(Get-Content -LiteralPath $arcEventos -Encoding UTF8 -Tail 100); $ult | Set-Content -LiteralPath $arcEventos -Encoding UTF8 }
    $l = [ordered]@{ id = [guid]::NewGuid().ToString(); tipo = "$tipo"; detalle = "$detalle"; hora = (Get-Date).ToString("s") } | ConvertTo-Json -Compress
    Add-Content -LiteralPath $arcEventos -Value $l -Encoding UTF8
  } catch { Write-Verbose "no se pudo anotar el evento" }
}
function Hay-Salida-Ip {
  # Salida por IP al puerto 443 de dos destinos publicos (no necesita DNS).
  foreach ($h in @("1.1.1.1", "8.8.8.8")) {
    $c = $null
    try { $c = New-Object Net.Sockets.TcpClient; $a = $c.BeginConnect($h, 443, $null, $null); if ($a.AsyncWaitHandle.WaitOne(3000) -and $c.Connected) { return $true } } catch { Write-Verbose "sin salida a $h" }
    finally { if ($c) { try { $c.Close() } catch { Write-Verbose "cierre" } } }
  }
  return $false
}
function Resuelve-Panel {
  # La base del panel responde (cualquier respuesta HTTP sirve, incluso un 401): hay nombres y hay camino completo.
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  try { $r = Invoke-WebRequest -UseBasicParsing -Uri ($SupabaseUrl + "/rest/v1/") -TimeoutSec 8 -ErrorAction Stop; return $true }
  catch { try { if ($_.Exception.Response) { return $true } } catch { $null = 1 }; return $false }
}
$script:Evaluaciones = 0
function Estado-Red {
  $script:Evaluaciones++
  if ($Simular -eq "caida") { return [pscustomobject]@{ Ip = $false; Panel = $false; Ok = $false } }
  if ($Simular -eq "caida-luego-ok") { $ok = ($script:Evaluaciones -gt 4); return [pscustomobject]@{ Ip = $ok; Panel = $ok; Ok = $ok } }
  $ip = Hay-Salida-Ip
  $nom = Resuelve-Panel
  return [pscustomobject]@{ Ip = $ip; Panel = $nom; Ok = $nom }
}
function Adaptadores-Fisicos { try { return @(Get-NetAdapter -Physical -ErrorAction Stop) } catch { return @() } }
function Es-Wifi($a) { return (([string]$a.PhysicalMediaType -match "802\.11") -or ([string]$a.InterfaceDescription -match "Wi-?Fi|Wireless|WLAN|802\.11")) }
function Via-Actual {
  # Por donde sale hoy a internet: "cable", "wifi" o "ninguna".
  try {
    $rt = Get-NetRoute -DestinationPrefix "0.0.0.0/0" -ErrorAction Stop | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
    if ($rt) { $a = Get-NetAdapter -InterfaceIndex $rt.InterfaceIndex -ErrorAction SilentlyContinue; if ($a) { if (Es-Wifi $a) { return "wifi" } else { return "cable" } } }
  } catch { Write-Verbose "sin ruta" }
  return "ninguna"
}
function Ssid-Actual {
  try {
    $t = (& netsh.exe wlan show interfaces 2>&1 | Out-String)
    $m = [regex]::Match($t, '(?im)^\s*SSID\s*:\s*(.+?)\s*$')
    if ($m.Success) { return $m.Groups[1].Value }
  } catch { Write-Verbose "sin wifi" }
  return ""
}
function Perfiles-Wifi {
  # Redes WiFi guardadas en Windows (de todos los usuarios y de usuario), la ultima buena primero.
  $nombres = New-Object System.Collections.Generic.List[string]
  try {
    $t = (& netsh.exe wlan show profiles 2>&1 | Out-String)
    foreach ($m in [regex]::Matches($t, '(?im)^\s*(All User Profile|Perfil de todos los usuarios|User Profile|Perfil de usuario)\s*:\s*(.+?)\s*$')) { $n = $m.Groups[2].Value; if ($n -and -not $nombres.Contains($n)) { $nombres.Add($n) } }
  } catch { Write-Verbose "sin perfiles" }
  $ult = ""; try { if (Test-Path -LiteralPath $arcUltimoWifi) { $ult = ([IO.File]::ReadAllText($arcUltimoWifi)).Trim() } } catch { $null = 1 }
  if ($ult -and $nombres.Contains($ult)) { $nombres.Remove($ult) | Out-Null; $nombres.Insert(0, $ult) }
  return @($nombres)
}
function Probar-Wifis($motivo) {
  # Recorre cada red guardada: conecta, espera y mide. Se queda con la primera que da internet. Devuelve el nombre o "".
  $wifi = @(Adaptadores-Fisicos | Where-Object { (Es-Wifi $_) -and ([string]$_.Status -ne "Disabled") -and ([string]$_.Status -ne "Not Present") })
  if ($wifi.Count -eq 0) { Anotar "WiFi: no hay adaptador WiFi disponible."; return "" }
  $perfiles = Perfiles-Wifi
  if ($perfiles.Count -eq 0) { Anotar "WiFi: no hay ninguna red guardada en esta PC (hay que guardar al menos una)."; return "" }
  foreach ($p in $perfiles) {
    if ($Prueba) { Anotar ("[prueba] intentaria conectar a la red guardada '" + $p + "'"); continue }
    Anotar ("WiFi: conectando a la red guardada '" + $p + "' (" + $motivo + ")")
    try { & netsh.exe wlan connect name="$p" 2>&1 | Out-Null } catch { Anotar ("WiFi: no se pudo ordenar la conexion: " + $_.Exception.Message); continue }
    $fin = (Get-Date).AddSeconds(18)
    while ((Get-Date) -lt $fin) {
      Start-Sleep -Seconds 3
      if ((Ssid-Actual) -and (Hay-Salida-Ip)) { break }
    }
    if ((Ssid-Actual) -and (Hay-Salida-Ip) -and (Resuelve-Panel)) {
      Anotar ("WiFi: '" + $p + "' da internet. Se queda con esa red.")
      try { Set-Content -LiteralPath $arcUltimoWifi -Value $p -Encoding ASCII } catch { $null = 1 }
      return $p
    }
    Anotar ("WiFi: '" + $p + "' no dio internet.")
  }
  return ""
}
function Paso-Escalera($nivel, $acciones) {
  # Devuelve $true si despues del paso ya hay internet.
  switch ($nivel) {
    1 {
      $dis = @(Adaptadores-Fisicos | Where-Object { [string]$_.Status -eq "Disabled" })
      foreach ($a in $dis) {
        if ($Prueba) { Anotar ("[prueba] activaria el adaptador desactivado " + $a.Name); continue }
        try { Enable-NetAdapter -Name $a.Name -Confirm:$false -ErrorAction Stop; Anotar ("Adaptador activado: " + $a.Name); [void]$acciones.Add("activar adaptador " + $a.Name) } catch { Anotar ("No se pudo activar " + $a.Name + ": " + $_.Exception.Message) }
      }
      if ($dis.Count -gt 0 -and -not $Prueba) { Start-Sleep -Seconds 8 }
    }
    2 {
      $w = Probar-Wifis "sin internet"
      if ($w) { [void]$acciones.Add("WiFi " + $w) }
    }
    3 {
      foreach ($a in @(Adaptadores-Fisicos | Where-Object { [string]$_.Status -eq "Up" })) {
        if ($Prueba) { Anotar ("[prueba] reiniciaria el adaptador " + $a.Name); continue }
        try { Restart-NetAdapter -Name $a.Name -Confirm:$false -ErrorAction Stop; Anotar ("Adaptador reiniciado: " + $a.Name); [void]$acciones.Add("reiniciar adaptador " + $a.Name) } catch { Anotar ("No se pudo reiniciar " + $a.Name + ": " + $_.Exception.Message) }
      }
      if (-not $Prueba) { Start-Sleep -Seconds 12 }
    }
    4 {
      if ($Prueba) { Anotar "[prueba] renovaria la direccion y limpiaria el DNS"; return $false }
      try { & ipconfig.exe /flushdns 2>&1 | Out-Null; & ipconfig.exe /renew 2>&1 | Out-Null; Anotar "Direccion renovada y DNS limpio."; [void]$acciones.Add("renovar direccion") } catch { Anotar ("No se pudo renovar: " + $_.Exception.Message) }
      Start-Sleep -Seconds 8
    }
    5 {
      if ((Hay-Salida-Ip) -and ($DnsPublicoRespaldo -eq $true)) {
        $s = Join-Path $PSScriptRoot "26 dns publico.ps1"
        if ($Prueba) { Anotar "[prueba] pondria DNS publicos"; return $false }
        if (Test-Path -LiteralPath $s) {
          try { $o = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $s -Aplicar -Silencioso 2>&1 | Out-String).Trim(); Anotar ("DNS publicos: " + $(if ($o.Length -gt 200) { $o.Substring(0, 200) } else { $o })); [void]$acciones.Add("DNS publicos") } catch { Anotar ("DNS publicos fallo: " + $_.Exception.Message) }
          Start-Sleep -Seconds 5
        }
      }
    }
  }
  $e = Estado-Red
  return [bool]$e.Panel
}

Anotar ("Vigilante de red iniciado. Kit {0}{1}" -f $VersionKit, $(if ($Prueba) { " [modo de prueba]" } else { "" }))
$caidaDesde = $null; $fallos = 0; $acciones = New-Object System.Collections.ArrayList
$caidaLargaAvisada = $false; $ultimoNivelHecho = 0; $ultimaEscalera = [DateTime]::MinValue
$ultimaRenovacion = [DateTime]::MinValue; $ultimoReinicioAdaptador = [DateTime]::MinValue; $vuelta = 0
while ($true) {
  try {
    $e = Estado-Red
    if ($e.Panel) {
      if ($caidaDesde) {
        $min = [Math]::Round(((Get-Date) - $caidaDesde).TotalMinutes, 1)
        $como = $(if ($acciones.Count -gt 0) { ($acciones -join ", ") } else { "sola (la red volvio sin que el kit tuviera que hacer nada)" })
        Anotar ("Internet recuperado tras {0} min. Como: {1}" -f $min, $como)
        if ($min -ge 1) { Evento "red_recuperada" ("Sin internet {0} min desde las {1:HH:mm}. Volvio por: {2}. Via: {3}{4}" -f $min, $caidaDesde, $como, (Via-Actual), $(if ((Via-Actual) -eq "wifi") { " (" + (Ssid-Actual) + ")" } else { "" })) }
        $caidaDesde = $null; $fallos = 0; $acciones.Clear(); $caidaLargaAvisada = $false; $ultimoNivelHecho = 0
      }
    } else {
      $fallos++
      if (-not $caidaDesde) { $caidaDesde = Get-Date; Anotar ("Sin internet (salida por IP: {0}; el panel responde: {1}). Empieza la busqueda." -f $e.Ip, $e.Panel) }
      # escalera: cada nivel una sola vez por caida, y la busqueda de WiFi se repite sin parar cada 2 minutos
      $nivel = 0
      if ($fallos -ge 2) { $nivel = 1 }
      if ($fallos -ge 3) { $nivel = 2 }
      if ($fallos -ge 6) { $nivel = 3 }
      if ($fallos -ge 10) { $nivel = 4 }
      if ($fallos -ge 12) { $nivel = 5 }
      for ($n = 1; $n -le $nivel; $n++) {
        $repetir = $false
        if ($n -eq 2 -and (((Get-Date) - $ultimaEscalera).TotalSeconds -ge 120)) { $repetir = $true }
        if ($n -eq 3 -and (((Get-Date) - $ultimoReinicioAdaptador).TotalMinutes -ge 5)) { $repetir = $true }
        if ($n -eq 4 -and (((Get-Date) - $ultimaRenovacion).TotalMinutes -ge 10)) { $repetir = $true }
        $nuevo = ($n -gt $ultimoNivelHecho)
        if (-not ($nuevo -or $repetir)) { continue }
        if ($n -eq 2) { $ultimaEscalera = Get-Date }
        if ($n -eq 3) { $ultimoReinicioAdaptador = Get-Date }
        if ($n -eq 4) { $ultimaRenovacion = Get-Date }
        $ya = Paso-Escalera $n $acciones
        if ($nuevo) { $ultimoNivelHecho = $n }
        if ($ya) { break }
      }
      if (-not $caidaLargaAvisada -and ((Get-Date) - $caidaDesde).TotalMinutes -ge 10) {
        Evento "red_caida_larga" ("Lleva mas de 10 minutos sin internet desde las {0:HH:mm}. Ya se probo: {1}" -f $caidaDesde, $(if ($acciones.Count -gt 0) { ($acciones -join ", ") } else { "nada que cambiara el resultado" }))
        $caidaLargaAvisada = $true
      }
    }
    $via = Via-Actual
    $est = [ordered]@{ ts = (Get-Date).ToString("s"); ok = [bool]$e.Panel; via = $via; ssid = $(if ($via -eq "wifi") { Ssid-Actual } else { "" }); salida_ip = [bool]$e.Ip; fallos = $fallos; caida_desde = $(if ($caidaDesde) { $caidaDesde.ToString("s") } else { "" }); wifi_guardados = @(Perfiles-Wifi).Count }
    $tmp = $arcEstado + ".tmp"
    [IO.File]::WriteAllText($tmp, (ConvertTo-Json -InputObject $est -Compress), (New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $tmp -Destination $arcEstado -Force
  } catch { Anotar ("Error: " + $_.Exception.Message) }
  $vuelta++
  if ($Una -or ($Vueltas -gt 0 -and $vuelta -ge $Vueltas)) { break }
  $esp = $SegundosRed; if ($caidaDesde) { $esp = $SegundosRedCaida }
  if ($Segundos -gt 0) { $esp = $Segundos }
  Start-Sleep -Seconds $esp
}
