# Funciones del receptor de ordenes FIRMADAS (kit v4.0, 28 nov 2026). No se ejecuta solo: lo cargan "15 ordenes.ps1" (cuenta SYSTEM), "15b ordenes sesion.ps1" y las pruebas.
# Es autosuficiente: no usa funciones.ps1 (que carga ventanas y pantallas) para que corra igual en la sesion 0 de SYSTEM.
# Formato que fija la funcion de borde equipos-orden (Supabase):
#   cadena firmada = LB1|estacion|id|contador|accion|creada|vence|nonce|kid|k=v&k=v   (claves de parametros en orden ordinal; creada y vence en segundos Unix)
#   firma = ECDSA P-256 / SHA-256, formato P1363 (r||s, 64 bytes), en base64 (88 caracteres, 86 + "==")
#   llave publica = blob BCRYPT "ECS1" de 72 bytes en base64 (96 caracteres), una por linea "kid:base64" en "orden clave publica.txt"

$script:OrdAcciones = @("reparar", "reiniciar_caja", "diagnostico", "actualizar_kit", "revocar_equipo", "reiniciar_windows", "ejecutar", "latido_ya", "captura")

function Ord-Epoch {
  return [int64][Math]::Floor(([DateTime]::UtcNow - (New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc))).TotalSeconds)
}
function Ord-Limpio($t, $max = 200) {
  $s = ([string]$t) -replace '[^\x20-\x7E]', ' '
  if ($s.Length -gt $max) { $s = $s.Substring(0, $max) }
  return $s.Trim()
}
function Ord-Texto-Archivo($ruta) {
  return [IO.File]::ReadAllText($ruta, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)
}
function Ord-Escribir-Atomico($ruta, $texto) {
  $tmp = $ruta + ".tmp"
  [IO.File]::WriteAllText($tmp, $texto, (New-Object Text.UTF8Encoding($false)))
  if (Test-Path -LiteralPath $ruta) { Move-Item -LiteralPath $tmp -Destination $ruta -Force } else { Move-Item -LiteralPath $tmp -Destination $ruta }
}
function Ord-Sha256-Texto($texto) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try { return (($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes([string]$texto)) | ForEach-Object { $_.ToString("x2") }) -join "") } finally { $sha.Dispose() }
}

# ---------------- firma ----------------
function Ord-Cadena($o) {
  # Debe ser IDENTICA a la que arma la funcion equipos-orden (cadena()). Si se cambia alla, se cambia aqui.
  $claves = @()
  if ($o.parametros) { foreach ($p in $o.parametros.PSObject.Properties) { $claves += [string]$p.Name } }
  if ($claves.Count -gt 1) { [Array]::Sort($claves, [StringComparer]::Ordinal) }
  $pares = @()
  foreach ($k in $claves) { $pares += ("{0}={1}" -f $k, [string]$o.parametros.$k) }
  return ("LB1|{0}|{1}|{2}|{3}|{4}|{5}|{6}|{7}|{8}" -f [string]$o.estacion, [string]$o.id, [string]$o.contador, [string]$o.accion, [string]$o.creada, [string]$o.vence, [string]$o.nonce, [string]$o.kid, ($pares -join "&"))
}
function Ord-Claves-Conocidas($archivo) {
  # Devuelve la lista de kid que trae el archivo (con blob valido). Varias lineas = rotacion de la llave.
  $kids = @()
  if (-not $archivo -or -not (Test-Path -LiteralPath $archivo)) { return $kids }
  foreach ($l in @(Get-Content -LiteralPath $archivo -Encoding UTF8)) {
    $t = ([string]$l).Trim().TrimStart([char]0xFEFF)
    if ($t.StartsWith("#") -or $t.Length -eq 0) { continue }
    $p = $t.Split(":")
    if ($p.Count -ne 2 -or $p[0] -cnotmatch '^[a-z0-9]{4,16}$') { continue }
    try { $b = [Convert]::FromBase64String($p[1]); if ($b.Length -eq 72 -and $b[0] -eq 0x45 -and $b[1] -eq 0x43 -and $b[2] -eq 0x53 -and $b[3] -eq 0x31) { $kids += $p[0] } } catch { Write-Verbose "linea de clave mal formada" }
  }
  return $kids
}
function Ord-Clave-Blob($kid, $archivo) {
  if (-not $archivo -or -not (Test-Path -LiteralPath $archivo)) { return $null }
  foreach ($l in @(Get-Content -LiteralPath $archivo -Encoding UTF8)) {
    $t = ([string]$l).Trim().TrimStart([char]0xFEFF)
    if ($t.StartsWith("#") -or $t.Length -eq 0) { continue }
    $p = $t.Split(":")
    if ($p.Count -ne 2 -or $p[0] -cne $kid) { continue }
    try {
      $b = [Convert]::FromBase64String($p[1])
      if ($b.Length -eq 72 -and $b[0] -eq 0x45 -and $b[1] -eq 0x43 -and $b[2] -eq 0x53 -and $b[3] -eq 0x31) { return ,$b }
    } catch { Write-Verbose "clave mal formada" }
  }
  return $null
}
function Ord-Firma-Valida($o, $archivo) {
  $ec = $null; $key = $null
  try {
    $blob = Ord-Clave-Blob ([string]$o.kid) $archivo
    if (-not $blob) { return $false }
    $firma = [Convert]::FromBase64String([string]$o.firma)
    if ($firma.Length -ne 64) { return $false }
    $key = [System.Security.Cryptography.CngKey]::Import($blob, [System.Security.Cryptography.CngKeyBlobFormat]::EccPublicBlob)
    $ec = New-Object System.Security.Cryptography.ECDsaCng($key)
    $ec.HashAlgorithm = [System.Security.Cryptography.CngAlgorithm]::Sha256
    return [bool]$ec.VerifyData([Text.Encoding]::UTF8.GetBytes((Ord-Cadena $o)), $firma)
  } catch { return $false }
  finally { if ($ec) { try { $ec.Dispose() } catch { Write-Verbose "cierre" } }; if ($key) { try { $key.Dispose() } catch { Write-Verbose "cierre" } } }
}
function Ord-Forma-Valida($o) {
  # Devuelve $null si la forma es correcta, o el motivo.
  if ($null -eq $o) { return "orden vacia" }
  if ($o.id -isnot [string] -or $o.id -cnotmatch '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') { return "id no valido" }
  if ([string]$o.estacion -cnotmatch '^[a-z0-9-]{3,40}$') { return "estacion no valida" }
  if ([string]$o.kid -cnotmatch '^[a-z0-9]{4,16}$') { return "kid no valido" }
  if ([string]$o.nonce -cnotmatch '^[0-9a-f]{24}$') { return "nonce no valido" }
  if ([string]$o.firma -cnotmatch '^[A-Za-z0-9+/]{86}==$') { return "firma con forma no valida" }
  foreach ($n in @("contador", "creada", "vence")) { if ([string]$o.$n -cnotmatch '^[0-9]{1,15}$') { return "$n no valido" } }
  if ([string]$o.accion -cnotmatch '^[a-z_]{1,30}$') { return "accion no valida" }
  if ($o.parametros) { foreach ($p in $o.parametros.PSObject.Properties) { if ([string]$p.Name -cnotmatch '^[a-z0-9_]{1,20}$' -or $p.Value -isnot [string] -or [string]$p.Value -cnotmatch '^[A-Za-z0-9._-]{1,64}$') { return "parametros no validos" } } }
  return $null
}
function Ord-Parametros-Validos($o) {
  # Reglas de parametros por accion (las mismas de equipo_orden_reservar en la base). Devuelve $null si estan bien, o el motivo.
  $props = @(); if ($o.parametros) { $props = @($o.parametros.PSObject.Properties) }
  $acc = [string]$o.accion
  if ($acc -ceq "actualizar_kit") {
    if ($props.Count -ne 2 -or $null -eq $o.parametros.version -or [string]$o.parametros.version -cnotmatch '^[A-Za-z0-9._-]{1,20}$' -or [string]$o.parametros.sha256 -cnotmatch '^[0-9a-f]{64}$') { return "parametros de actualizar_kit no validos" }
  } elseif ($acc -ceq "ejecutar") {
    if ($null -eq $o.parametros -or [string]$o.parametros.sha256 -cnotmatch '^[0-9a-f]{64}$') { return "ejecutar exige sha256 en minusculas" }
    if ($props.Count -gt 2 -or ($props.Count -eq 2 -and $null -eq $o.parametros.tmax)) { return "ejecutar solo admite sha256 y tmax" }
    if ($null -ne $o.parametros.tmax) { if ([string]$o.parametros.tmax -cnotmatch '^[1-9][0-9]{0,2}$' -or [int]$o.parametros.tmax -lt 5 -or [int]$o.parametros.tmax -gt 900) { return "tmax fuera de 5 a 900 s" } }
  } elseif ($props.Count -gt 0) { return "la accion no admite parametros" }
  return $null
}

# ---------------- estado local anti-repeticion (carpeta ordenes: solo SYSTEM y administradores la escriben) ----------------
function Ord-Estado-Nuevo {
  return [ordered]@{ ultimo = [int64]0; vistos = @(); nonces = @(); procesadas = @(); reinicios = @(); bloqueo_hasta = [int64]0; aviso_malformada = [int64]0 }
}
function Ord-Estado-Leer($carpeta, $log) {
  # Si el archivo existe pero ni el ni su copia se pueden leer, NO se parte de cero a ciegas: se rechazan todas las ordenes durante 15 minutos
  # (lo que dura como maximo una orden), para que no se pueda repetir una orden vieja aun vigente.
  $e = Ord-Estado-Nuevo
  $f = Join-Path $carpeta "estado.json"
  $hubo = $false; $leido = $false
  foreach ($c in @($f, "$f.bak")) {
    if (-not (Test-Path -LiteralPath $c)) { continue }
    $hubo = $true
    try {
      $o = (Ord-Texto-Archivo $c) | ConvertFrom-Json
      if ($null -ne $o.ultimo) { $e.ultimo = [int64]$o.ultimo }
      if ($o.vistos) { $e.vistos = @($o.vistos | ForEach-Object { [string]$_ }) }
      if ($o.nonces) { $e.nonces = @($o.nonces | ForEach-Object { [string]$_ }) }
      if ($o.procesadas) { $e.procesadas = @($o.procesadas | ForEach-Object { [int64]$_ }) }
      if ($o.reinicios) { $e.reinicios = @($o.reinicios | ForEach-Object { [string]$_ }) }
      if ($null -ne $o.bloqueo_hasta) { $e.bloqueo_hasta = [int64]$o.bloqueo_hasta }
      if ($null -ne $o.aviso_malformada) { $e.aviso_malformada = [int64]$o.aviso_malformada }
      $leido = $true; break
    } catch { if ($log) { & $log "estado ilegible ($c)" } }
  }
  if ($hubo -and -not $leido) { $e.bloqueo_hasta = (Ord-Epoch) + 900; if ($log) { & $log "ESTADO LOCAL ILEGIBLE: se rechazan las ordenes durante 15 minutos" } }
  return $e
}
function Ord-Estado-Guardar($e, $carpeta, $log) {
  $f = Join-Path $carpeta "estado.json"
  try {
    if ($e.vistos.Count -gt 200) { $e.vistos = @($e.vistos | Select-Object -Last 200) }
    if ($e.nonces.Count -gt 200) { $e.nonces = @($e.nonces | Select-Object -Last 200) }
    if ($e.reinicios.Count -gt 30) { $e.reinicios = @($e.reinicios | Select-Object -Last 30) }
    $corte = (Ord-Epoch) - 3600
    $e.procesadas = @($e.procesadas | Where-Object { $_ -ge $corte })
    $txt = (ConvertTo-Json -InputObject $e -Depth 4)
    if (Test-Path -LiteralPath $f) { Copy-Item -LiteralPath $f -Destination "$f.bak" -Force -ErrorAction SilentlyContinue }
    Ord-Escribir-Atomico $f $txt
    return $true
  } catch { if ($log) { & $log ("no se pudo guardar el estado: " + $_.Exception.Message) }; return $false }
}

# ---------------- decision (funcion pura: la prueban los casos de rechazo) ----------------
# $ctx = @{ Estacion; Ahora (segundos Unix, hora del servidor o de la PC); ArchivoClave; TopeHora }
# Devuelve $null si la orden se acepta, o el motivo del rechazo. NO cambia el estado.
function Ord-Evaluar($o, $ctx, $est) {
  $m = Ord-Forma-Valida $o
  if ($m) { return ("orden mal formada: " + $m) }
  if ([string]$o.estacion -cne [string]$ctx.Estacion) { return "la orden es para otra estacion" }
  if (@(Ord-Claves-Conocidas $ctx.ArchivoClave) -cnotcontains [string]$o.kid) { return "kid desconocido o sin llave publica en esta PC" }
  if (-not (Ord-Firma-Valida $o $ctx.ArchivoClave)) { return "firma invalida" }
  if ($est.bloqueo_hasta -gt $ctx.Ahora) { return "estado local reiniciado: se rechazan las ordenes hasta que venzan las anteriores" }
  $creada = [int64]$o.creada; $vence = [int64]$o.vence
  if ($ctx.Ahora -gt $vence) { return "orden vencida" }
  if ($ctx.Ahora -lt ($creada - 120)) { return "orden con fecha futura (reloj desfasado)" }
  if (($vence - $creada) -gt 900 -or $vence -le $creada) { return "vigencia fuera de rango" }
  if ($est.vistos -contains [string]$o.id) { return "orden ya vista (id repetido)" }
  if ($est.nonces -contains [string]$o.nonce) { return "nonce repetido" }
  if ([int64]$o.contador -le [int64]$est.ultimo) { return ("contador {0} no es mayor que el ultimo aceptado {1}" -f $o.contador, $est.ultimo) }
  if ($script:OrdAcciones -cnotcontains [string]$o.accion) { return "accion fuera de la lista" }
  $p = Ord-Parametros-Validos $o
  if ($p) { return $p }
  if (@($est.procesadas | Where-Object { $_ -ge ($ctx.Ahora - 3600) }).Count -ge [int]$ctx.TopeHora) { return "tope de ordenes por hora alcanzado" }
  return $null
}

# ---------------- salida ----------------
function Ord-Recortar($texto, $max = 16000) {
  $t = [string]$texto
  if ($t.Length -le $max) { return $t }
  $cab = [int]($max * 0.35); $cola = $max - $cab - 60
  return ($t.Substring(0, $cab) + "`r`n[... recortadas " + ($t.Length - $cab - $cola) + " letras ...]`r`n" + $t.Substring($t.Length - $cola))
}
