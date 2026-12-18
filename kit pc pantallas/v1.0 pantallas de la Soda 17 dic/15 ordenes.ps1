# RECEPTOR DE ORDENES FIRMADAS (kit v4.0, 28 nov 2026). Corre como SYSTEM (tarea programada "La Bomba Kit - Ordenes", al encender Windows) y sondea cada ~10 s.
# La PC pregunta (no abre ningun puerto). Solo ejecuta una orden si TODO esto se cumple:
#   1) la firma ECDSA P-256 / SHA-256 es valida con una llave publica de "orden clave publica.txt" (carpeta del kit: la cuenta de la caja no la puede escribir);
#   2) la orden es para ESTA estacion; 3) no esta vencida; 4) su contador es MAYOR que el ultimo aceptado, y su id y su nonce no se han visto;
#   5) la accion esta en la lista cerrada y sus parametros cumplen la forma exacta; 6) no se pasa del tope de ordenes por hora.
# 'ejecutar' corre un script PowerShell que NO viaja en la orden: la orden firmada lleva solo su sha256; la PC baja el texto por su canal autenticado y lo ejecuta SOLO si su SHA-256 coincide.
# El estado anti-repeticion y la bitacora viven en C:\PantallaCliente\ordenes (solo SYSTEM y administradores escriben; la cuenta de la caja solo lee).
# Apagado local: un administrador crea el archivo "C:\PantallaCliente\ordenes\desactivadas" y la PC ignora todas las ordenes (el sondeo sigue, sin ejecutar).
# Los parametros -Prueba/-UnaVez/-UrlBase/-CarpetaOrdenes/-CarpetaDatos/-ArchivoClave/-IdentidadPrueba son SOLO para las pruebas automaticas; la tarea programada no los pasa.
param(
  [switch]$UnaVez,
  [switch]$Prueba,
  [string]$UrlBase = "",
  [string]$CarpetaOrdenes = "",
  [string]$CarpetaDatos = "",
  [string]$ArchivoClave = "",
  [string]$IdentidadPrueba = ""
)
$ErrorActionPreference = "Continue"
$Kit = $PSScriptRoot
$Ord = Join-Path $Kit "ordenes"
# ---------------- bitacora local (cada decision, con el motivo) ----------------
function Ord-Log($t) {
  try {
    if (-not (Test-Path -LiteralPath $Ord)) { New-Item -ItemType Directory -Force -Path $Ord | Out-Null }
    $f = Join-Path $Ord "ordenes.log"
    if ((Test-Path -LiteralPath $f) -and ((Get-Item -LiteralPath $f).Length -gt 300KB)) { Move-Item -LiteralPath $f -Destination "$f.old" -Force }
    Add-Content -LiteralPath $f -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $t) -Encoding UTF8
  } catch { $null = 1 }
  if ($Prueba) { Write-Host ("[ordenes] " + $t) }
}
trap { Ord-Log ("ERROR " + $_.Exception.GetType().Name + ": " + $_.Exception.Message + " (linea " + $_.InvocationInfo.ScriptLineNumber + ")"); continue }

. "$Kit\config.ps1"
. "$Kit\funciones ordenes.ps1"
$Ord = Join-Path $Kit "ordenes"; $Dat = $Datos; $Url = $SupabaseUrl; $Clave = Join-Path $Kit "orden clave publica.txt"; $ArchIdent = $ArchivoIdentidad
$script:OrdRaizProgramas = $Kit   # "kit sin cuadros": programas permitidos.json viaja junto al resto del kit (mismo paquete OTA firmado)
if ($Prueba) {
  if ($CarpetaOrdenes) { $Ord = $CarpetaOrdenes }
  if ($CarpetaDatos) { $Dat = $CarpetaDatos }
  if ($UrlBase) { $Url = $UrlBase }
  if ($ArchivoClave) { $Clave = $ArchivoClave }
  if ($IdentidadPrueba) { $ArchIdent = $IdentidadPrueba }
}
foreach ($d in @($Ord, $Dat, (Join-Path $Ord "trabajo"))) { try { New-Item -ItemType Directory -Force -Path $d | Out-Null } catch { $null = 1 } }
if (-not (Get-Variable -Name TopeOrdenesHora -ErrorAction SilentlyContinue)) { $TopeOrdenesHora = 60 }
if (-not (Get-Variable -Name SegundosSondeoOrdenes -ErrorAction SilentlyContinue)) { $SegundosSondeoOrdenes = 10 }

$c = Crear-Mutex $(if ($Prueba) { "Local\LBOrdenesPrueba" } else { "Global\LBOrdenes" }); $mutex = $c.Mutex; $tengo = $c.Tengo
if (-not $tengo) { Ord-Log ("otra copia del receptor ya corre: " + $c.Motivo); exit }
$esAdmin = $false; try { $esAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) } catch { $null = 1 }
Ord-Log ("Receptor iniciado. Kit {0}, usuario {1}, privilegios de administrador: {2}, llaves conocidas: {3}" -f $VersionKit, $env:USERNAME, $esAdmin, (@(Ord-Claves-Conocidas $Clave) -join ","))
try { (Get-Process -Id $PID).PriorityClass = "BelowNormal" } catch { $null = 1 }

# ---------------- identidad y base ----------------
function Ord-Identidad {
  foreach ($f in @($ArchIdent, "$ArchIdent.bak")) {
    if (-not (Test-Path -LiteralPath $f)) { continue }
    try {
      $o = (Ord-Texto-Archivo $f) | ConvertFrom-Json
      if (($o.estacion -in @("caja-soda", "caja-pollos", "pantallas-soda")) -and $o.token -and ($o.pc -eq $env:COMPUTERNAME)) { return $o }
    } catch { Write-Verbose "equipo.json ilegible" }
  }
  return $null
}
function Ord-Rpc($nombre, $cuerpo, $segundos = 15) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $cab = @{ apikey = $SupabaseClave; Authorization = "Bearer $SupabaseClave" }
  $json = ConvertTo-Json -InputObject $cuerpo -Depth 8 -Compress
  return Invoke-RestMethod -Method Post -Uri "$Url/rest/v1/rpc/$nombre" -Headers $cab -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec $segundos
}

# ---------------- resultados: se mandan por RPC; si no hay red quedan en cola y se reintentan ----------------
$script:ArchResultados = Join-Path $Ord "resultados pendientes.jsonl"
function Ord-Reportar($id, $oid, $estado, $msg, $salida = $null, $captura = $null) {
  $cuerpo = [ordered]@{ p_estacion = $id.estacion; p_token = $id.token; p_orden = $oid; p_estado = $estado; p_resultado = (Ord-Limpio $msg 280); p_salida = $null; p_captura = $null }
  if ($salida) { $cuerpo.p_salida = (Ord-Recortar ([string]$salida) 16000) }
  if ($captura) { $cuerpo.p_captura = [string]$captura }
  try {
    $r = Ord-Rpc "equipo_orden_resultado" $cuerpo 40
    if ($r.ok) { Ord-Log ("resultado enviado: {0} {1}: {2}" -f $oid, $estado, (Ord-Limpio $msg 120)); return $true }
    Ord-Log ("la base no acepto el resultado de {0}: {1}" -f $oid, [string]$r.motivo)
  } catch { Ord-Log ("no se pudo enviar el resultado de {0}: {1}" -f $oid, $_.Exception.Message) }
  try {
    $q = [ordered]@{ oid = $oid; estado = $estado; msg = (Ord-Limpio $msg 280); salida = $cuerpo.p_salida; hora = (Ord-Epoch) }
    if ((Test-Path -LiteralPath $script:ArchResultados) -and ((Get-Item -LiteralPath $script:ArchResultados).Length -gt 400KB)) { Remove-Item -LiteralPath $script:ArchResultados -Force }
    Add-Content -LiteralPath $script:ArchResultados -Value (ConvertTo-Json -InputObject $q -Compress) -Encoding UTF8
  } catch { $null = 1 }
  return $false
}
function Ord-Reintentar-Pendientes($id) {
  if (-not (Test-Path -LiteralPath $script:ArchResultados)) { return }
  $quedan = @()
  foreach ($l in @(Get-Content -LiteralPath $script:ArchResultados -Encoding UTF8)) {
    if (-not $l.Trim()) { continue }
    try {
      $q = ([string]$l).TrimStart([char]0xFEFF) | ConvertFrom-Json
      if (((Ord-Epoch) - [int64]$q.hora) -gt 86400) { continue }
      $cuerpo = [ordered]@{ p_estacion = $id.estacion; p_token = $id.token; p_orden = [string]$q.oid; p_estado = [string]$q.estado; p_resultado = [string]$q.msg; p_salida = $(if ($q.salida) { [string]$q.salida } else { $null }); p_captura = $null }
      $r = Ord-Rpc "equipo_orden_resultado" $cuerpo 40
      if (-not $r.ok) { $quedan += $l }
    } catch { $quedan += $l }
  }
  if ($quedan.Count -eq 0) { Remove-Item -LiteralPath $script:ArchResultados -Force -ErrorAction SilentlyContinue } else { Set-Content -LiteralPath $script:ArchResultados -Value $quedan -Encoding UTF8 }
}

# ---------------- ayudantes de las acciones ----------------
function Ord-Hora-CR { try { return [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTime]::UtcNow, "Central America Standard Time") } catch { return (Get-Date) } }
function Ord-Tarea-Existe($nombre) { try { return [bool](Get-ScheduledTask -TaskName $nombre -TaskPath "\La Bomba\" -ErrorAction Stop) } catch { return $false } }
function Ord-Latido-Corre { return [bool](Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*11 latido.ps1*" } | Select-Object -First 1) }
function Ord-En-Sesion($oid, $accion, $espera, $programa = "") {
  # Pide a la sesion del usuario (tarea "La Bomba Kit - Orden en sesion", sin privilegios) que haga algo que necesita pantalla o ventanas. Devuelve el resultado o $null si no hay sesion que responda.
  $pedido = Join-Path $Ord "sesion pedido.json"; $res = Join-Path $Dat "orden sesion resultado.json"
  try {
    Remove-Item -LiteralPath $res -Force -ErrorAction SilentlyContinue
    Ord-Escribir-Atomico $pedido (ConvertTo-Json -InputObject ([ordered]@{ id = $oid; accion = $accion; programa = [string]$programa; creado = (Ord-Epoch) }) -Compress)
    if ($Prueba) {
      $ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
      [void](Start-Process -FilePath $ps -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", ('"' + (Join-Path $Kit "15b ordenes sesion.ps1") + '"'), "-Prueba", "-CarpetaOrdenes", ('"' + $Ord + '"'), "-CarpetaDatos", ('"' + $Dat + '"')) -WindowStyle Hidden -PassThru)
    } else {
      if (-not (Ord-Tarea-Existe "La Bomba Kit - Orden en sesion")) { Ord-Log "falta la tarea 'La Bomba Kit - Orden en sesion' (correr INSTALAR TODO.bat)"; return $null }
      Start-ScheduledTask -TaskName "La Bomba Kit - Orden en sesion" -TaskPath "\La Bomba\" -ErrorAction Stop
    }
    $fin = (Get-Date).AddSeconds($espera)
    while ((Get-Date) -lt $fin) {
      Start-Sleep -Milliseconds 700
      if (Test-Path -LiteralPath $res) {
        try { $r = (Ord-Texto-Archivo $res) | ConvertFrom-Json; if ([string]$r.id -ceq $oid) { return $r } } catch { $null = 1 }
      }
    }
  } catch { Ord-Log ("no se pudo pedir la accion a la sesion: " + $_.Exception.Message) }
  finally { Remove-Item -LiteralPath $pedido -Force -ErrorAction SilentlyContinue }
  return $null
}
function Ord-Sigue-Vigente($id, $oid, $vence) {
  # Mientras corre un script largo se vuelve a preguntar a la base: si la orden desaparece ANTES de vencer, el administrador la cancelo.
  try {
    $r = Ord-Rpc "equipo_ordenes_sondeo" ([ordered]@{ p_estacion = $id.estacion; p_token = $id.token }) 15
    if (-not $r.ok -or $r.espera) { return $true }
    if ((Ord-Epoch) -ge $vence) { return $true }
    foreach ($x in @($r.ordenes)) { if ([string]$x.id -ceq $oid) { return $true } }
    return $false
  } catch { return $true }
}

# ---------------- acciones (lista cerrada). Cada una devuelve @{ ok; msg; salida; captura; fallo } ----------------
function Accion-Diagnostico($o, $id) {
  $l = New-Object System.Collections.Generic.List[string]
  $os = $null; try { $os = Get-CimInstance Win32_OperatingSystem } catch { $null = 1 }
  $l.Add("=== DIAGNOSTICO del receptor de ordenes (SYSTEM) " + (Get-Date).ToString("yyyy-MM-dd HH:mm:ss") + " (hora de la PC) ===")
  $l.Add("Equipo: $env:COMPUTERNAME  Estacion: $($id.estacion)  Kit: $VersionKit  Hora CR: $((Ord-Hora-CR).ToString('yyyy-MM-dd HH:mm'))")
  if ($os) { $l.Add(("Windows: {0} {1}  Encendida hace {2} min  RAM libre: {3} MB" -f $os.Caption, $os.Version, [int]((Get-Date) - $os.LastBootUpTime).TotalMinutes, [int]($os.FreePhysicalMemory / 1024))) }
  try { $dr = New-Object IO.DriveInfo("C"); $l.Add(("Disco C: libre {0} GB de {1} GB" -f [Math]::Round($dr.AvailableFreeSpace / 1GB, 1), [Math]::Round($dr.TotalSize / 1GB, 1))) } catch { $null = 1 }
  try { $l.Add("Serie del kit (ota serie.ps1): " + ([regex]::Match((Ord-Texto-Archivo (Join-Path $Kit "ota serie.ps1")), '\$OtaSerie\s*=\s*(\d+)').Groups[1].Value)) } catch { $null = 1 }
  $l.Add("--- Tareas programadas del kit ---")
  try { foreach ($t in @(Get-ScheduledTask -TaskPath "\La Bomba\" -ErrorAction Stop)) { $i = Get-ScheduledTaskInfo -TaskName $t.TaskName -TaskPath $t.TaskPath -ErrorAction SilentlyContinue; $l.Add(("{0}: {1}; ultima corrida {2}; resultado {3}" -f $t.TaskName, $t.State, $(if ($i) { $i.LastRunTime } else { "?" }), $(if ($i) { $i.LastTaskResult } else { "?" }))) } } catch { $l.Add("(no se pudieron leer las tareas: " + $_.Exception.Message + ")") }
  $l.Add("--- Procesos del kit ---")
  foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match '0 abrir caja|servidor publicidad|11 latido|15 ordenes|20 actualizador' })) { $l.Add(("pid {0}: {1}" -f $p.ProcessId, (Ord-Limpio ($p.CommandLine -replace '^.*-File\s+', '') 120))) }
  $l.Add("--- Llaves publicas de esta PC: " + (@(Ord-Claves-Conocidas $Clave) -join ", ") + "   contador aceptado: " + (Ord-Estado-Leer $Ord $null).ultimo)
  foreach ($a in @(@("latido.txt", $Dat), @("ordenes.log", $Ord))) { $f = Join-Path $a[1] $a[0]; if (Test-Path -LiteralPath $f) { $l.Add("--- " + $a[0] + " (ultimas 6 lineas) ---"); foreach ($x in @(Get-Content -LiteralPath $f -Tail 6 -Encoding UTF8)) { $l.Add($x) } } }
  $ses = Ord-En-Sesion ([string]$o.id) "diagnostico" 100
  $sesTxt = "sin sesion de usuario que respondiera: pantallas y ventanas no disponibles"
  if ($ses -and $ses.ok) { $l.Add("=== DIAGNOSTICO desde la sesion del usuario (10 diagnostico.ps1) ==="); $l.Add([string]$ses.salida); $sesTxt = "sesion: " + (Ord-Limpio $ses.msg 100) }
  elseif ($ses) { $l.Add("=== la sesion respondio con error: " + (Ord-Limpio $ses.msg 200) + " ==="); $sesTxt = "sesion con error" }
  else { $l.Add("=== " + $sesTxt + " ===") }
  return @{ ok = $true; msg = ("diagnostico: kit {0}; latido {1}; {2}" -f $VersionKit, $(if (Ord-Latido-Corre) { "corre" } else { "NO corre" }), $sesTxt); salida = ($l -join "`r`n") }
}
function Accion-En-Sesion($o, $accion, $espera, $textoOk) {
  $r = Ord-En-Sesion ([string]$o.id) $accion $espera
  if (-not $r) { return @{ ok = $false; msg = "no respondio la sesion del usuario (tarea Orden en sesion; puede no haber nadie con la sesion abierta)"; fallo = $true } }
  if ($r.ok) { return @{ ok = $true; msg = $(if ($r.msg) { [string]$r.msg } else { $textoOk }); salida = [string]$r.salida; captura = $r.captura } }
  return @{ ok = $false; msg = ("la sesion informo: " + [string]$r.msg); salida = [string]$r.salida; fallo = $true }
}
function Accion-Programa($o, $modo) {
  # "kit sin cuadros": abrir_programa / cerrar_programa / reiniciar_programa, por nombre de una lista cerrada (programas permitidos.json). Sin ruta ni argumentos en la orden.
  $nombre = [string]$o.parametros.programa
  $entrada = Ord-Entrada-Programa $nombre $script:OrdRaizProgramas
  if (-not $entrada) { return @{ ok = $false; msg = "programa no reconocido en el catalogo de esta PC"; fallo = $true } }
  if ([bool]$entrada.sesion) {
    $r = Ord-En-Sesion ([string]$o.id) ($modo + "_programa") 120 $nombre
    if (-not $r) { return @{ ok = $false; msg = "no respondio la sesion del usuario (puede no haber nadie con la sesion abierta)"; fallo = $true } }
    if ($r.ok) { return @{ ok = $true; msg = [string]$r.msg; salida = [string]$r.salida } }
    return @{ ok = $false; msg = ("la sesion informo: " + [string]$r.msg); fallo = $true }
  }
  # Sin sesion: programa de fondo que corre como SYSTEM (latido, vigilante de red). Nunca abre ventana ni pide nada.
  $antes = New-Object System.Collections.Generic.List[string]
  try {
    if ($modo -cin @("cerrar", "reiniciar") -and $entrada.proceso_match) {
      $n = 0
      foreach ($pr in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { [string]$_.CommandLine -like ("*" + [string]$entrada.proceso_match + "*") })) {
        try { & taskkill.exe /PID $pr.ProcessId /T /F 2>&1 | Out-Null; $n++ } catch { $null = 1 }
      }
      $antes.Add($n.ToString() + " proceso(s) detenido(s)")
    }
    if ($modo -cin @("abrir", "reiniciar") -and $entrada.tarea) {
      Start-ScheduledTask -TaskName ([string]$entrada.tarea) -TaskPath "\La Bomba\" -ErrorAction Stop
      $antes.Add("tarea '" + [string]$entrada.tarea + "' iniciada")
    }
    if ($antes.Count -eq 0) { return @{ ok = $false; msg = "el catalogo no define como " + $modo + " este programa de fondo"; fallo = $true } }
    return @{ ok = $true; msg = ($nombre + ": " + ($antes -join "; ")) }
  } catch { return @{ ok = $false; msg = ("error con " + $nombre + ": " + $_.Exception.Message); fallo = $true } }
}
function Accion-Leer-Registro($o) {
  $archivo = [string]$o.parametros.archivo
  $lineas = 60; if ($o.parametros.lineas) { $lineas = [int]$o.parametros.lineas }
  $carpeta = $Dat
  if ($archivo -ceq "ordenes.log") { $carpeta = $Ord }
  elseif ($archivo -ceq "actualizador.log") { $carpeta = (Join-Path $Kit "ota") }
  $f = Join-Path $carpeta $archivo
  if (-not (Test-Path -LiteralPath $f)) { return @{ ok = $false; msg = ("no existe " + $archivo + " en esta PC todavia") } }
  try {
    $txt = (Get-Content -LiteralPath $f -Tail $lineas -Encoding UTF8) -join "`r`n"
    return @{ ok = $true; msg = ($archivo + ": ultimas " + $lineas + " lineas"); salida = (Ord-Recortar $txt 16000) }
  } catch { return @{ ok = $false; msg = ("no se pudo leer " + $archivo + ": " + $_.Exception.Message); fallo = $true } }
}
function Accion-Captura($o) {
  $r = Accion-En-Sesion $o "captura" 90 "captura tomada"
  if ($r.ok -and $r.captura) { $r.captura = [string]$r.captura }
  return $r
}
function Accion-Latido-Ya($o) {
  # La senal va en la carpeta ordenes (solo la escribe SYSTEM; la cuenta de la caja la lee): "latido ya.txt" lleva un numero que sube. El latido (sesion de usuario) la ve en 2 s,
  # manda un latido de inmediato y responde con el mismo numero en datos\latido ya ack.txt.
  if (-not $Prueba -and -not (Ord-Latido-Corre)) {
    if (Ord-Tarea-Existe "La Bomba Kit - Relanzar") { try { Start-ScheduledTask -TaskName "La Bomba Kit - Relanzar" -TaskPath "\La Bomba\" -ErrorAction Stop } catch { $null = 1 }; Start-Sleep -Seconds 15 }
    if (-not (Ord-Latido-Corre)) { return @{ ok = $false; msg = "el latido no corre y no se pudo arrancar (sin sesion de usuario?)"; fallo = $true } }
  }
  $num = [string]((Ord-Epoch) * 1000 + (Get-Random -Minimum 0 -Maximum 999))
  Ord-Escribir-Atomico (Join-Path $Ord "latido ya.txt") $num
  $ack = Join-Path $Dat "latido ya ack.txt"
  $fin = (Get-Date).AddSeconds(25)
  while ((Get-Date) -lt $fin) {
    Start-Sleep -Milliseconds 800
    try { if ((Test-Path -LiteralPath $ack) -and ((Ord-Texto-Archivo $ack).Trim() -ceq $num)) { return @{ ok = $true; msg = "el latido atendio la senal y envio un latido de inmediato" } } } catch { $null = 1 }
  }
  return @{ ok = $false; msg = "el latido no atendio la senal en 25 s"; fallo = $true }
}
function Ord-Ofrece-Manifiesto($version, $sha) {
  # Comprueba, con la llave RSA del actualizador, que un manifiesto FIRMADO ofrece esa version con ese sha256.
  $llave = ([regex]::Match((Ord-Texto-Archivo (Join-Path $Kit "ota llave publica.ps1")), '<RSAKeyValue>.*?</RSAKeyValue>')).Value
  if (-not $llave) { return $false }
  foreach ($f in @(Get-ChildItem -LiteralPath (Join-Path $Kit "ota\descarga") -Filter "manifiesto-*.json" -File -ErrorAction SilentlyContinue)) {
    try {
      $bytes = [IO.File]::ReadAllBytes($f.FullName); $firma = [Convert]::FromBase64String(((Ord-Texto-Archivo ($f.FullName + ".firma")).Trim()))
      $rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider
      try { $rsa.FromXmlString($llave); if (-not $rsa.VerifyData($bytes, "SHA256", $firma)) { continue } } finally { $rsa.Dispose() }
      $m = ([Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xFEFF)) | ConvertFrom-Json
      foreach ($l in @($m.lanzamientos)) { if ([string]$l.version -ceq $version -and ([string]$l.sha256).ToLower() -ceq $sha) { return $true } }
    } catch { $null = 1 }
  }
  return $false
}
function Accion-Actualizar-Kit($o) {
  $ver = [string]$o.parametros.version; $sha = [string]$o.parametros.sha256
  $h = (Ord-Hora-CR).Hour
  if ($h -ge $HorarioDesde -and $h -lt $HorarioHasta -and -not $Prueba) { return @{ ok = $false; msg = ("dentro del horario de atencion ({0} a {1} h): actualizar reinicia la caja; use 'ejecutar' si de verdad hace falta ahora" -f $HorarioDesde, $HorarioHasta) } }
  $act = Join-Path $Kit "20 actualizador.ps1"
  if (-not (Test-Path -LiteralPath $act)) { return @{ ok = $false; msg = "falta 20 actualizador.ps1"; fallo = $true } }
  $ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  Remove-Item -Path (Join-Path $Kit "ota\descarga\manifiesto-*") -Force -ErrorAction SilentlyContinue
  $p1 = Start-Process -FilePath $ps -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", ('"' + $act + '"'), "-Ahora", "-SoloComprobar") -WindowStyle Hidden -PassThru
  $null = $p1.Handle
  if (-not $p1.WaitForExit(300000)) { try { & taskkill.exe /PID $p1.Id /T /F | Out-Null } catch { $null = 1 }; return @{ ok = $false; msg = "la comprobacion del actualizador paso de 5 minutos"; fallo = $true } }
  if (-not (Ord-Ofrece-Manifiesto $ver $sha)) { return @{ ok = $false; msg = ("el manifiesto firmado no ofrece la version {0} con ese sha256" -f $ver) } }
  $p2 = Start-Process -FilePath $ps -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", ('"' + $act + '"'), "-Ahora") -WindowStyle Hidden -PassThru
  $null = $p2.Handle
  if (-not $p2.WaitForExit(1500000)) { try { & taskkill.exe /PID $p2.Id /T /F | Out-Null } catch { $null = 1 }; return @{ ok = $false; msg = "el actualizador paso de 25 minutos y se detuvo"; fallo = $true } }
  $estado = ""; try { $e = (Ord-Texto-Archivo (Join-Path $Kit "ota\estado.json")) | ConvertFrom-Json; $estado = ([string]$e.ultimo_resultado + ": " + [string]$e.ultimo_mensaje) } catch { $null = 1 }
  $inst = ""; try { $inst = [regex]::Match((Ord-Texto-Archivo (Join-Path $Kit "config.ps1")), '\$VersionKit\s*=\s*"([^"]+)"').Groups[1].Value } catch { $null = 1 }
  if ($inst -ceq $ver -or $inst.StartsWith($ver)) { return @{ ok = $true; msg = ("kit actualizado a " + $inst + " (" + (Ord-Limpio $estado 100) + ")") } }
  return @{ ok = $false; msg = ("tras el actualizador la version instalada es '{0}', no '{1}': {2}" -f $inst, $ver, (Ord-Limpio $estado 120)); fallo = $true }
}
function Accion-Revocar-Equipo($o, $id) {
  # Kill switch. Primero se avisa YA con la clave actual (la base borra la credencial al recibir el resultado); despues se borra la identidad local.
  $avisado = $false
  for ($i = 0; $i -lt 3 -and -not $avisado; $i++) { $avisado = Ord-Reportar $id ([string]$o.id) "ejecutada" "equipo revocado: clave local borrada y ordenes bloqueadas"; if (-not $avisado) { Start-Sleep -Seconds 5 } }
  foreach ($f in @($ArchIdent, "$ArchIdent.bak", "$ArchIdent.tmp")) { try { if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force } } catch { Write-Verbose "no se pudo borrar $f" } }
  try { Set-Content -LiteralPath (Join-Path $Dat "revocado.txt") -Value ("Equipo revocado el {0} por la orden {1}. Para volver a usarlo: ENLAZAR EQUIPO.bat con un codigo nuevo." -f (Get-Date).ToString("s"), $o.id) -Encoding UTF8 } catch { Write-Verbose "sin marca" }
  return @{ ok = $true; msg = "equipo revocado, clave local borrada"; yaReportado = $avisado }
}
function Accion-Reiniciar-Windows($o) {
  $cr = Ord-Hora-CR; $h = $cr.Hour
  if ($h -ge $HorarioDesde -and $h -lt $HorarioHasta) { return @{ ok = $false; msg = ("dentro del horario de atencion ({0} a {1} h)" -f $HorarioDesde, $HorarioHasta) } }
  if (-not ($h -ge $VentanaReinicioDesde -and $h -lt $VentanaReinicioHasta)) { return @{ ok = $false; msg = ("fuera de la ventana permitida ({0} a {1} h, hora de Costa Rica)" -f $VentanaReinicioDesde, $VentanaReinicioHasta) } }
  $noche = $cr.AddHours(-12).ToString("yyyy-MM-dd")
  $est = Ord-Estado-Leer $Ord ${function:Ord-Log}
  if ($est.reinicios -contains $noche) { return @{ ok = $false; msg = "ya hubo un reinicio ordenado esta noche (tope 1 por noche)" } }
  $flag = Join-Path $Dat "venta abierta.flag"
  if ((Test-Path -LiteralPath $flag) -and (((Get-Date) - (Get-Item -LiteralPath $flag).LastWriteTime).TotalMinutes -lt 15)) { return @{ ok = $false; msg = "el facturador marca una venta abierta" } }
  $ses = Ord-En-Sesion ([string]$o.id) "actividad" 40
  if ($ses -and $ses.ok) { $min = [int]$ses.minutos; if ($min -lt $MinutosSinActividadReinicio) { return @{ ok = $false; msg = ("hay actividad reciente en la caja (hace {0} min); posible venta abierta" -f $min) } } }
  $est.reinicios = @($est.reinicios) + $noche
  [void](Ord-Estado-Guardar $est $Ord ${function:Ord-Log})
  if (-not $Prueba) { & "$env:SystemRoot\System32\shutdown.exe" /r /t 60 /c "Reinicio programado desde el panel de La Bomba" | Out-Null }
  return @{ ok = $true; msg = $(if ($ses -and $ses.ok) { "reinicio programado en 60 s (sin actividad hace " + $ses.minutos + " min)" } else { "reinicio programado en 60 s (sin sesion de usuario)" }) }
}
function Accion-Ejecutar($o, $id) {
  $sha = [string]$o.parametros.sha256; $oid = [string]$o.id
  $tmax = 120; if ($o.parametros.tmax) { $tmax = [int]$o.parametros.tmax }
  $r = $null
  try { $r = Ord-Rpc "equipo_script_obtener" ([ordered]@{ p_estacion = $id.estacion; p_token = $id.token; p_orden = $oid; p_sha256 = $sha }) 30 } catch { return @{ ok = $false; msg = ("no se pudo bajar el script: " + $_.Exception.Message); fallo = $true } }
  if (-not $r.ok) { return @{ ok = $false; msg = ("la base no entrego el script: " + [string]$r.motivo) } }
  $texto = [string]$r.texto
  $hash = Ord-Sha256-Texto $texto
  if ($hash -cne $sha) { Ord-Log ("SCRIPT RECHAZADO {0}: el sha256 del texto bajado ({1}) no coincide con el firmado ({2})" -f $oid, $hash, $sha); return @{ ok = $false; msg = "el script bajado NO coincide con el sha256 firmado; no se ejecuto" } }
  $trab = Join-Path $Ord "trabajo"; New-Item -ItemType Directory -Force -Path $trab | Out-Null
  $ruta = Join-Path $trab ($oid + ".ps1"); $so = Join-Path $trab ($oid + ".out.txt"); $se = Join-Path $trab ($oid + ".err.txt")
  [IO.File]::WriteAllText($ruta, ("[Console]::OutputEncoding = [Text.Encoding]::UTF8; `$ProgressPreference = 'SilentlyContinue'`r`n" + $texto), (New-Object Text.UTF8Encoding($true)))
  Ord-Log ("ejecutando script {0} (sha256 {1}, {2} letras, tiempo maximo {3} s)" -f $oid, $sha, $texto.Length, $tmax)
  $ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  $t0 = Get-Date; $agotado = $false; $cancelado = $false
  $p = Start-Process -FilePath $ps -ArgumentList @("-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", ('"' + $ruta + '"')) -RedirectStandardOutput $so -RedirectStandardError $se -WindowStyle Hidden -PassThru -WorkingDirectory $trab
  $null = $p.Handle
  $ultSondeo = Get-Date
  while (-not $p.WaitForExit(500)) {
    if (((Get-Date) - $t0).TotalSeconds -ge $tmax) { $agotado = $true; break }
    if (((Get-Date) - $ultSondeo).TotalSeconds -ge 10) { $ultSondeo = Get-Date; if (-not (Ord-Sigue-Vigente $id $oid ([int64]$o.vence))) { $cancelado = $true; break } }
  }
  if ($agotado -or $cancelado) { try { & taskkill.exe /PID $p.Id /T /F 2>&1 | Out-Null } catch { $null = 1 }; Start-Sleep -Milliseconds 800 }
  $seg = [Math]::Round(((Get-Date) - $t0).TotalSeconds, 1)
  $codigo = $null; if ($p.HasExited) { try { $codigo = $p.ExitCode } catch { $codigo = $null } }
  $leer = { param($f) try { $fs = New-Object IO.FileStream($f, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite); try { $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8); return $sr.ReadToEnd() } finally { $fs.Dispose() } } catch { return "" } }
  $out = & $leer $so; $err = & $leer $se
  $salida = $out; if ($err.Trim()) { $salida += ("`r`n--- errores (stderr) ---`r`n" + $err) }
  foreach ($f in @($ruta, $so, $se)) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
  $resumen = ("{0} s, {1} letras de salida, sha256 {2}" -f $seg, $salida.Length, $sha.Substring(0, 12))
  Ord-Log ("script {0} terminado: codigo {1}, {2}{3}{4}" -f $oid, $codigo, $resumen, $(if ($agotado) { ", TIEMPO AGOTADO" } else { "" }), $(if ($cancelado) { ", CANCELADO" } else { "" }))
  if ($agotado) { return @{ ok = $false; msg = ("tiempo agotado ({0} s): proceso terminado. {1}" -f $tmax, $resumen); salida = $salida; fallo = $true } }
  if ($cancelado) { return @{ ok = $false; msg = ("orden cancelada por el administrador mientras corria: proceso terminado. " + $resumen); salida = $salida; fallo = $true } }
  if ($codigo -eq 0) { return @{ ok = $true; msg = ("codigo 0. " + $resumen); salida = $salida } }
  return @{ ok = $false; msg = ("codigo de salida {0}. {1}" -f $codigo, $resumen); salida = $salida; fallo = $true }
}

# ---------------- proceso de las ordenes ----------------
function Procesar-Ordenes($lista, $id, $ahora) {
  $ords = @($lista | Sort-Object { [int64]$_.contador })
  if ($ords.Count -eq 0) { return }
  $ctx = @{ Estacion = [string]$id.estacion; Ahora = [int64]$ahora; ArchivoClave = $Clave; TopeHora = $TopeOrdenesHora }
  $est = Ord-Estado-Leer $Ord ${function:Ord-Log}
  $n = 0
  foreach ($o in $ords) {
    $n++; if ($n -gt 3) { break }
    $forma = Ord-Forma-Valida $o
    if (-not $forma -and ($est.vistos -contains [string]$o.id)) { continue }   # ya procesada: la base la sigue entregando hasta que llega el resultado o vence
    if ($forma) {
      $aa = Ord-Epoch
      if (($aa - $est.aviso_malformada) -ge 1800) { $est.aviso_malformada = $aa; Ord-Log ("ORDEN MAL FORMADA ignorada: " + (Ord-Limpio $forma 120)); [void](Ord-Estado-Guardar $est $Ord ${function:Ord-Log}) }
      continue
    }
    $oid = [string]$o.id
    if (Test-Path -LiteralPath (Join-Path $Ord "desactivadas")) { Ord-Log ("orden {0} ({1}) ignorada: este equipo tiene las ordenes apagadas (archivo desactivadas)" -f $oid, $o.accion); continue }
    $rechazo = Ord-Evaluar $o $ctx $est
    $est.vistos = @($est.vistos) + $oid
    if ($rechazo) {
      [void](Ord-Estado-Guardar $est $Ord ${function:Ord-Log})
      Ord-Log ("RECHAZADA {0} accion={1} contador={2}: {3}" -f $oid, $o.accion, $o.contador, $rechazo)
      [void](Ord-Reportar $id $oid "rechazada" $rechazo)
      continue
    }
    # Aceptada: contador, id y nonce se anotan ANTES de ejecutar (si la PC se reinicia a mitad, la orden no se repite).
    $est.ultimo = [int64]$o.contador
    $est.nonces = @($est.nonces) + [string]$o.nonce
    $est.procesadas = @($est.procesadas) + (Ord-Epoch)
    [void](Ord-Estado-Guardar $est $Ord ${function:Ord-Log})
    Ord-Log ("ACEPTADA {0} accion={1} contador={2} kid={3}" -f $oid, $o.accion, $o.contador, $o.kid)
    $res = $null
    try {
      switch ([string]$o.accion) {
        "reparar"           { $res = Accion-En-Sesion $o "reparar" 150 "reparar ejecutado" }
        "reiniciar_caja"    { $res = Accion-En-Sesion $o "reiniciar_caja" 150 "caja reiniciada" }
        "diagnostico"       { $res = Accion-Diagnostico $o $id }
        "actualizar_kit"    { $res = Accion-Actualizar-Kit $o }
        "revocar_equipo"    { $res = Accion-Revocar-Equipo $o $id }
        "reiniciar_windows" { $res = Accion-Reiniciar-Windows $o }
        "ejecutar"          { $res = Accion-Ejecutar $o $id }
        "latido_ya"         { $res = Accion-Latido-Ya $o }
        "captura"           { $res = Accion-Captura $o }
        "abrir_programa"    { $res = Accion-Programa $o "abrir" }
        "cerrar_programa"   { $res = Accion-Programa $o "cerrar" }
        "reiniciar_programa" { $res = Accion-Programa $o "reiniciar" }
        "leer_registro"     { $res = Accion-Leer-Registro $o }
      }
    } catch { $res = @{ ok = $false; msg = ("error: " + $_.Exception.Message); fallo = $true } }
    if (-not $res) { $res = @{ ok = $false; msg = "sin resultado"; fallo = $true } }
    if ($res.yaReportado) { continue }
    $estadoRes = "rechazada"; if ($res.ok) { $estadoRes = "ejecutada" } elseif ($res.fallo) { $estadoRes = "fallida" }
    [void](Ord-Reportar $id $oid $estadoRes $res.msg $res.salida $res.captura)
    if ([string]$o.accion -ceq "revocar_equipo") { break }
  }
}

# ---------------- estado visible para el latido (la cuenta de la caja lo lee y lo manda al panel) ----------------
function Ord-Publicar($id, $sondeosMal) {
  try {
    $est = Ord-Estado-Leer $Ord $null
    $o = [ordered]@{ ts = (Get-Date).ToString("s"); epoch = (Ord-Epoch); estacion = [string]$id.estacion; ultimo = [int64]$est.ultimo; llaves = @(Ord-Claves-Conocidas $Clave).Count; mal = [int]$sondeosMal; pid = $PID; kit = $VersionKit; apagado = [bool](Test-Path -LiteralPath (Join-Path $Ord "desactivadas")) }
    Ord-Escribir-Atomico (Join-Path $Ord "estado publico.json") (ConvertTo-Json -InputObject $o -Compress)
  } catch { $null = 1 }
}

# ---------------- bucle principal ----------------
$firmas = @{}
foreach ($n in @("15 ordenes.ps1", "funciones ordenes.ps1", "config.ps1")) { try { $firmas[$n] = (Get-Item -LiteralPath (Join-Path $Kit $n)).LastWriteTimeUtc.Ticks } catch { $firmas[$n] = 0 } }
$malSeguidos = 0; $ultPublicado = [DateTime]::MinValue; $ultPendientes = [DateTime]::MinValue; $ultSinIdent = [DateTime]::MinValue
do {
  try {
    if (-not $Prueba) {
      # si una actualizacion en el aire cambio este codigo, se relanza con el codigo nuevo
      $cambio = $false
      foreach ($n in @($firmas.Keys)) { try { if ((Get-Item -LiteralPath (Join-Path $Kit $n)).LastWriteTimeUtc.Ticks -ne $firmas[$n]) { $cambio = $true } } catch { $null = 1 } }
      if ($cambio) {
        Ord-Log "el codigo del receptor cambio (actualizacion): se relanza con el codigo nuevo"
        try { $mutex.ReleaseMutex() } catch { $null = 1 }
        try { Start-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -ErrorAction Stop } catch { Ord-Log ("no se pudo relanzar la tarea (la repeticion de cada 5 min lo hara): " + $_.Exception.Message) }
        exit 0
      }
    }
    $id = Ord-Identidad
    if (-not $id) {
      if (((Get-Date) - $ultSinIdent).TotalMinutes -ge 30) { Ord-Log "esta PC no esta enlazada (sin identidad valida): no se sondea"; $ultSinIdent = Get-Date }
      if ($UnaVez) { break }
      Start-Sleep -Seconds 30; continue
    }
    if (((Get-Date) - $ultPendientes).TotalSeconds -ge 60) { $ultPendientes = Get-Date; Ord-Reintentar-Pendientes $id }
    $r = $null
    try { $r = Ord-Rpc "equipo_ordenes_sondeo" ([ordered]@{ p_estacion = $id.estacion; p_token = $id.token }) 20; $malSeguidos = 0 }
    catch { $malSeguidos++; if ($malSeguidos -in @(1, 6, 60)) { Ord-Log ("sondeo sin respuesta ({0} seguidos): {1}" -f $malSeguidos, $_.Exception.Message) } }
    if ($r) {
      if (-not $r.ok) { $malSeguidos++; if ($malSeguidos -in @(1, 6, 60)) { Ord-Log "la base no reconoce esta PC (clave o estacion); hay que enlazarla de nuevo" } }
      else {
        $ahora = Ord-Epoch; if ($r.hora) { $ahora = [int64]$r.hora }
        $desfase = (Ord-Epoch) - $ahora
        if ([Math]::Abs($desfase) -gt 300 -and (((Get-Date) - $ultPublicado).TotalMinutes -ge 30)) { Ord-Log ("el reloj de la PC difiere {0} s del de la base; se usa el de la base para vencimientos" -f $desfase) }
        if (@($r.ordenes).Count -gt 0) { Procesar-Ordenes $r.ordenes $id $ahora }
      }
    }
    if (((Get-Date) - $ultPublicado).TotalSeconds -ge 120) { $ultPublicado = Get-Date; Ord-Publicar $id $malSeguidos }
  } catch { Ord-Log ("error en el ciclo: " + $_.Exception.Message) }
  if ($UnaVez) { break }
  $esp = $SegundosSondeoOrdenes + (Get-Random -Minimum 0 -Maximum 3)
  if ($malSeguidos -gt 3) { $esp = [Math]::Min(60, $SegundosSondeoOrdenes * [Math]::Min($malSeguidos, 6)) }
  Start-Sleep -Seconds $esp
} while ($true)
try { $mutex.ReleaseMutex() } catch { $null = 1 }
