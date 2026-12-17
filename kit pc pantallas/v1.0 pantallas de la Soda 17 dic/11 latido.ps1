# Avisa al panel cada minuto que esta computadora esta viva y como esta (pantallas, ventanas, internet, tiempo de respuesta).
# Corre aparte de la vigilancia de la caja: sigue avisando aunque la caja este cerrada. Si no hay internet, guarda los eventos y los manda al volver.
function Arranque($t) { foreach ($d in @("C:\PantallaCliente\datos", $env:TEMP)) { try { Add-Content -LiteralPath "$d\arranque.txt" -Value ("{0:yyyy-MM-dd HH:mm:ss}  [latido pid {1}] {2}" -f (Get-Date), $PID, $t) -ErrorAction Stop; return } catch { $null = 1 } } }
trap { Arranque ("ERROR " + $_.Exception.GetType().Name + ": " + $_.Exception.Message + " (linea " + $_.InvocationInfo.ScriptLineNumber + ")"); break }
$esAdminArr = $false; try { $esAdminArr = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) } catch { $null = 1 }
Arranque ("inicio. usuario " + $env:USERNAME + ", con privilegios de administrador: " + $esAdminArr)
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
if (Test-Path -LiteralPath "$PSScriptRoot\17 ficha del equipo.ps1") { . "$PSScriptRoot\17 ficha del equipo.ps1" }
$c = Crear-Mutex "Local\LatidoLB"; $m = $c.Mutex; $tengo = $c.Tengo
Arranque ("candado LatidoLB: " + $(if ($tengo) { "obtenido" } else { "NO obtenido" }) + ". " + $c.Motivo)
if (-not $tengo) { exit }
try { (Get-Process -Id $PID).PriorityClass = "BelowNormal" } catch { Write-Verbose "sin prioridad baja" }
New-Item -ItemType Directory -Force -Path $Datos | Out-Null
$log = "$Datos\latido.txt"
function Anotar($t) {
  try {
    if ((Test-Path $log) -and ((Get-Item $log).Length -gt 300KB)) { Move-Item $log "$log.old" -Force }
    Add-Content -Path $log -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $t)
  } catch { Write-Verbose "no se pudo escribir el registro" }
}
Anotar ("Latido iniciado. Kit {0}" -f $VersionKit)

$ultPantallas = -1
$script:UltimoYa = ""; $primerYa = $false
$huboCaja = $false
$cajaCerradaDesde = $null
$cajaCerradaAvisada = $false
$nuncaAbrioAvisado = $false
$sinConexionDesde = $null
$huboEnvioOk = $false
$erroresHttp = 0
$avisoIdentidad = $null
$script:UltimaLatencia = $null
$pantallasBajas = 0
$telemetria = $null; $telemetriaHora = [DateTime]::MinValue
$fichaHora = [DateTime]::MinValue; $inicioLatido = Get-Date; $navegacionHora = [DateTime]::MinValue   # v3.3: ficha completa al arrancar (a los 2 minutos, sin frenar el encendido) y cada 6 horas
while ($true) {
  try {
    $id = Leer-Identidad
    if (-not $id) {
      if (-not $avisoIdentidad -or ((Get-Date) - $avisoIdentidad).TotalMinutes -ge 30) { Anotar "Esta computadora todavia no esta enlazada (falta ENLAZAR EQUIPO.bat o el icono Reparar). No se envia latido."; $avisoIdentidad = Get-Date }
      Start-Sleep -Seconds 60; continue
    }
    # --- Estado de la PC ---
    $pantallas = [System.Windows.Forms.Screen]::AllScreens.Count
    $procs = @(); if (-not $ModoPantallas) { $procs = @(Procesos-Navegador $Perfil) }
    $ventanas = 0; $hayCaja = $false; $ventanasCliente = 0
    $hs = @(); if (-not $ModoPantallas) { $hs = @(Ventanas-Nuestras $Perfil $procs) }
    foreach ($h in $hs) {
      $t = [W32]::Titulo($h)
      if ([string]::IsNullOrWhiteSpace($t)) { continue }
      $ventanas++
      if (Es-Titulo-Cliente $t) { $ventanasCliente++ } else { $hayCaja = $true }
    }
    $kitCorre = [bool](Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like "*0 abrir caja y pantalla.ps1*" } | Select-Object -First 1)
    $arranque = [int]((Get-Date) - (Get-CimInstance Win32_OperatingSystem).LastBootUpTime).TotalMinutes
    # Hora de Costa Rica (no la del reloj de la PC, por si la zona horaria quedo mal)
    try { $hora = ([TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTime]::UtcNow, "Central America Standard Time")).Hour } catch { $hora = (Get-Date).Hour }
    $dentro = ($hora -ge $CajaCerradaAvisaDesde -and $hora -lt $CajaCerradaAvisaHasta)
    # --- Eventos por cambio de estado ---
    # Pantalla perdida: debe verse baja en 2 revisiones seguidas (evita falsos avisos por un parpadeo de Windows).
    if ((-not $ModoPantallas) -and $ultPantallas -ge 2 -and $pantallas -lt 2) { $pantallasBajas++ } else { $pantallasBajas = 0 }
    if ($pantallasBajas -eq 2) { Registrar-Evento "pantalla_perdida" ("Se detectan {0} pantalla(s); antes {1}. Si se desconecto la tactil a proposito, es el plan B (una sola pantalla)" -f $pantallas, $ultPantallas) }
    if ($pantallasBajas -eq 0 -or $pantallasBajas -ge 2) { if ($pantallasBajas -eq 0) { $ultPantallas = $pantallas } }
    # Mantenimiento: si Salir.bat dejo su marca hace menos de 4 horas, el cierre de la caja es intencional y no se avisa.
    $enMantenimiento = $false
    try { $mt = "$Datos\mantenimiento.txt"; if ((Test-Path $mt) -and (((Get-Date) - (Get-Item $mt).LastWriteTime).TotalHours -lt 4)) { $enMantenimiento = $true } } catch { Write-Verbose "sin marca" }
    if (-not $dentro -or $enMantenimiento) { $huboCaja = $false; $cajaCerradaDesde = $null; $cajaCerradaAvisada = $false; $nuncaAbrioAvisado = $false }   # fuera del horario no se avisa de nada
    elseif ($hayCaja) { $huboCaja = $true; $cajaCerradaDesde = $null; $cajaCerradaAvisada = $false; $nuncaAbrioAvisado = $true }
    elseif ($huboCaja) {
      if (-not $cajaCerradaDesde) { $cajaCerradaDesde = Get-Date }
      if (-not $cajaCerradaAvisada -and ((Get-Date) - $cajaCerradaDesde).TotalMinutes -ge $CajaCerradaMinutos) {
        Registrar-Evento "caja_cerrada" ("La ventana de la caja lleva {0} minutos cerrada" -f [int]((Get-Date) - $cajaCerradaDesde).TotalMinutes)
        $cajaCerradaAvisada = $true
      }
    }
    elseif (-not $nuncaAbrioAvisado -and $arranque -ge 10) {
      Registrar-Evento "caja_cerrada" ("La caja no se ha abierto desde que se encendio la PC (hace {0} minutos)" -f $arranque)
      $nuncaAbrioAvisado = $true
    }
    # --- Envio ---
    $cola = Leer-Eventos 5
    $eventos = @($cola.Eventos)
    if (((Get-Date) - $telemetriaHora).TotalMinutes -ge 30) { try { $telemetria = Telemetria-Lenta } catch { $telemetria = $null }; $telemetriaHora = Get-Date }
    $detalle = [ordered]@{ pc = $env:COMPUTERNAME; caja_abierta = $hayCaja; ventanas_cliente = $ventanasCliente; modo_pantallas = $(if ($ModoPantallas) { "pantallas: " + $pantallas } elseif ($pantallas -ge 2) { "dos" } else { "una (plan B)" }); vigilancia_kit_corre = $kitCorre; arranque_hace_min = $arranque }
    if ($telemetria) { foreach ($k in $telemetria.Keys) { $detalle[$k] = $telemetria[$k] } }
    # v3.4: metricas de este momento (CPU, memoria, disco, navegador, temperatura, consolas a la vista) y estado de la vigilancia
    if (Get-Command Metricas-Rapidas -ErrorAction SilentlyContinue) {
      try { $detalle["m"] = Metricas-Rapidas } catch { Write-Verbose "sin metricas" }
      try { $sup = Get-Content -LiteralPath "$Datos\estado.json" -Raw -ErrorAction Stop | ConvertFrom-Json; $detalle["sup"] = [ordered]@{ cliente_a_mano = [bool]$sup.cliente_cerrado_a_mano; caja_cerrada_a_mano = [bool]$sup.cierre_deliberado; hace_s = [int]((Get-Date) - [datetime]$sup.ts).TotalSeconds } } catch { Write-Verbose "sin estado del supervisor" }
    }
    # v3.6: estado de las actualizaciones en el aire (lo escribe el actualizador; aqui solo se lee y se manda)
    try { $o = ([IO.File]::ReadAllText("$Datos\ota estado.json", [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json; $detalle["ota"] = [ordered]@{ s = [int]$o.s; r = [string]$o.r; h = [string]$o.h; d = [string]$o.d } } catch { Write-Verbose "sin estado ota" }
    # v3.9: el facturador visto desde esta caja (lo escribe la vigilancia en datos\facturador.json): modo/ruta, motivo, si falla el DNS de la red pero el publico resuelve (dns_local_falla) y si la direccion alterna responde (alterna_ok)
    try {
      $fj = ([IO.File]::ReadAllText("$Datos\facturador.json", [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json
      $edadF = [int]((Get-Date) - [DateTime]::Parse([string]$fj.ts)).TotalSeconds
      if ($edadF -lt 86400) {
        $fac = [ordered]@{ ok = [bool]$fj.ok; modo = [string]$fj.modo; motivo = [string]$fj.motivo; edad_s = $edadF }
        if ($null -ne $fj.dns_local_falla) { $fac["dns_local_falla"] = [bool]$fj.dns_local_falla }
        if ($null -ne $fj.doh_ok) { $fac["doh_ok"] = [bool]$fj.doh_ok }
        if ($null -ne $fj.alterna_ok) { $fac["alterna_ok"] = [bool]$fj.alterna_ok }
        if ($fj.soa) { $fac["soa"] = [string]$fj.soa }
        if ($fj.rcode) { $fac["rcode"] = [string]$fj.rcode }
        if ($fj.ip) { $fac["ip"] = [string]$fj.ip }
        $detalle["fac"] = $fac
      }
    } catch { Write-Verbose "sin estado del facturador" }
    # v4.0: estado del receptor de ordenes (lo escribe "15 ordenes.ps1" cada 2 minutos en ordenes\estado publico.json): vivo, contador aceptado, llaves cargadas, sondeos fallidos seguidos, apagado local
    try {
      $oj = ([IO.File]::ReadAllText("$PSScriptRoot\ordenes\estado publico.json", [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json
      $hace = [int](([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) - [int64]$oj.epoch)
      $detalle["ord"] = [ordered]@{ vivo = ($hace -lt 600); hace_s = $hace; ult = [int64]$oj.ultimo; llaves = [int]$oj.llaves; mal = [int]$oj.mal; apagado = [bool]$oj.apagado }
    } catch { Write-Verbose "sin estado del receptor de ordenes" }
    # p1.0: estado de los reproductores de video (datos\pantallas.json, lo escribe "0 abrir caja y pantalla.ps1") y de la red (datos\red.json, lo escribe "31 red.ps1")
    try {
      $pj = ([IO.File]::ReadAllText("$Datos\pantallas.json", [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json
      $tvl = @($pj.tvs)
      $detalle["pan"] = [ordered]@{ n = [int]$pj.pantallas; act = @($tvl | Where-Object { $_.estado -ne "sin pantalla" -and $_.estado -ne "sin videos" }).Count; ok = @($tvl | Where-Object { $_.corre }).Count; v = [int](($tvl | Measure-Object -Property videos -Sum).Sum); r = [int](($tvl | Measure-Object -Property reinicios -Sum).Sum); hace_s = [int]((Get-Date) - [DateTime]::Parse([string]$pj.ts)).TotalSeconds }
    } catch { Write-Verbose "sin estado de pantallas" }
    try {
      $rj = ([IO.File]::ReadAllText("$Datos\red.json", [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json
      $detalle["red"] = [ordered]@{ ok = [bool]$rj.ok; via = [string]$rj.via; ssid = [string]$rj.ssid; fallos = [int]$rj.fallos; wifi = [int]$rj.wifi_guardados; hace_s = [int]((Get-Date) - [DateTime]::Parse([string]$rj.ts)).TotalSeconds }
    } catch { Write-Verbose "sin estado de red" }
    # la base descarta el detalle si pasa de 3000 bytes: si crece, se quitan primero los datos lentos
    try { if ([Text.Encoding]::UTF8.GetByteCount(($detalle | ConvertTo-Json -Depth 5 -Compress)) -gt 2900) { foreach ($k in @("reinicios_inesperados_24h", "navegador_version", "windows_build", "espera_reinicio", "perfil_temporal", "usuario")) { $detalle.Remove($k) } } } catch { Write-Verbose "sin tamano" }
    $verFact = $null; try { if ((-not $ModoPantallas) -and (Get-Command Version-Facturador -ErrorAction SilentlyContinue)) { $verFact = Version-Facturador } } catch { Write-Verbose "sin version del facturador" }
    $paquete = [ordered]@{
      version_kit = $VersionKit; pantallas = $pantallas; ventanas = $ventanas; internet_ok = (Probar-Internet)
      version_facturador = $verFact
      detalle = $detalle
      eventos = $eventos
    }
    if ($null -ne $script:UltimaLatencia) { $paquete["latencia_ms"] = $script:UltimaLatencia }
    $reloj = [Diagnostics.Stopwatch]::StartNew()
    try {
      $r = Llamar-Rpc "equipo_latido" ([ordered]@{ p_estacion = $id.estacion; p_token = $id.token; p_datos = $paquete }) 20
      $reloj.Stop()
      $erroresHttp = 0
      if ($r.ok) {
        $huboEnvioOk = $true
        if (-not $r.omitido) { Quitar-Eventos $cola.Lineas }
        if ($sinConexionDesde) {
          $min = [int]((Get-Date) - $sinConexionDesde).TotalMinutes
          Anotar ("Conexion recuperada tras {0} min (desde {1:HH:mm})." -f $min, $sinConexionDesde)
          if ($min -ge 2) { Registrar-Evento "caida_internet" ("Sin conexion con la base durante unos {0} minutos, desde las {1:HH:mm}" -f $min, $sinConexionDesde) }
          $sinConexionDesde = $null
        }
      } elseif ("$($r.motivo)" -match "grande") { Quitar-Eventos 1; Anotar "El paquete era demasiado grande para la base: se descarto un evento." }
      else { Anotar "La base no reconoce esta computadora (clave o estacion). Hay que enlazarla de nuevo con ENLAZAR EQUIPO.bat o el icono Reparar." }
      Anotar ("Latido {0}: pantallas={1} ventanas={2} kit={3} {4} ms{5}" -f $id.estacion, $pantallas, $ventanas, $kitCorre, $reloj.ElapsedMilliseconds, $(if ($r.omitido) { " (omitido)" } else { "" }))
      $script:UltimaLatencia = [int]$reloj.ElapsedMilliseconds
    } catch {
      $ex = $_.Exception
      $sinRed = ($ex -is [Net.WebException]) -and ($ex.Status -ne [Net.WebExceptionStatus]::ProtocolError)
      if ($sinRed) {
        if ($huboEnvioOk -and -not $sinConexionDesde) { $sinConexionDesde = Get-Date }   # una caida solo cuenta si antes hubo conexion (no al encender la PC)
      } else {
        # La base respondio con un error HTTP: no es falta de internet. Si es 400 (dato mal formado) varias veces, se descarta el primer evento para que la cola no se trabe.
        $codigo = 0; try { $codigo = [int]$ex.Response.StatusCode } catch { Write-Verbose "sin codigo" }
        if ($codigo -eq 400) { $erroresHttp++ } else { $erroresHttp = 0 }
        if ($erroresHttp -ge 3 -and $eventos.Count -gt 0) {
          # Se prueba UNA vez sin eventos: si asi pasa, el culpable era un evento y se descarta; si no, se conserva la cola.
          try {
            $datos2 = [ordered]@{ version_kit = $VersionKit; pantallas = $pantallas; ventanas = $ventanas; internet_ok = $true; eventos = @() }
            $r2 = Llamar-Rpc "equipo_latido" ([ordered]@{ p_estacion = $id.estacion; p_token = $id.token; p_datos = $datos2 }) 20
            if ($r2.ok) { Quitar-Eventos 1; $erroresHttp = 0; Anotar "Se descarto un evento que la base rechazaba." }
          } catch { Write-Verbose "tampoco sin eventos" }
        }
      }
      Anotar ("No se pudo enviar{0}: {1}" -f $(if ($sinRed) { " (sin red)" } else { " (error de la base)" }), $ex.Message)
    }
    # --- Sitios visitados (v3.4): solo dominios, cada 30 minutos, en un proceso aparte ---
    if ((Test-Path -LiteralPath "$PSScriptRoot\19 navegacion.ps1") -and (((Get-Date) - $inicioLatido).TotalMinutes -ge 3) -and (((Get-Date) - $navegacionHora).TotalMinutes -ge 30)) {
      $navegacionHora = Get-Date
      try { Lanzar-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSScriptRoot\19 navegacion.ps1`"") } catch { Anotar ("No se pudo lanzar la navegacion: {0}" -f $_.Exception.Message) }
    }
    # --- Ficha completa del equipo (v3.4): en un proceso aparte, al arrancar (a los 2 minutos) y cada 6 horas ---
    if ((Test-Path -LiteralPath "$PSScriptRoot\18 enviar ficha.ps1") -and (((Get-Date) - $inicioLatido).TotalMinutes -ge 2) -and (((Get-Date) - $fichaHora).TotalHours -ge 6)) {
      $fichaHora = Get-Date
      try { Lanzar-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSScriptRoot\18 enviar ficha.ps1`""); Anotar "Se lanzo la ficha del equipo (proceso aparte)." } catch { Anotar ("No se pudo lanzar la ficha: {0}" -f $_.Exception.Message) }
    }
  } catch { Anotar "Error: $($_.Exception.Message)" }
  # v4.0: se espera hasta el proximo latido, pero si el receptor de ordenes (SYSTEM) sube el numero de ordenes\latido ya.txt (orden latido_ya) se envia de inmediato y se responde con el mismo numero en datos\latido ya ack.txt
  $esperaFin = (Get-Date).AddSeconds($SegundosLatido)
  while ((Get-Date) -lt $esperaFin) {
    Start-Sleep -Seconds 2
    try {
      $fy = "$PSScriptRoot\ordenes\latido ya.txt"
      if (Test-Path -LiteralPath $fy) {
        $numYa = ([IO.File]::ReadAllText($fy, [Text.Encoding]::UTF8)).Trim()
        if ($numYa -match '^[0-9]{6,20}$' -and $numYa -ne $script:UltimoYa) {
          $script:UltimoYa = $numYa
          if (-not $primerYa) {
            $primerYa = $true
            if ((((Get-Date) - (Get-Item -LiteralPath $fy).LastWriteTime).TotalSeconds) -gt 120) { continue }   # senal vieja de antes de arrancar este latido: no se atiende
          }
          try { Set-Content -LiteralPath "$Datos\latido ya ack.txt" -Value $numYa -Encoding ASCII } catch { $null = 1 }
          Anotar "Latido inmediato pedido por una orden (latido_ya)."
          break
        }
      }
    } catch { Write-Verbose "sin senal latido ya" }
  }
}
