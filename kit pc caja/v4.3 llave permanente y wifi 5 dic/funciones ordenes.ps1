# Funciones del receptor de ordenes FIRMADAS (kit v4.0, 28 nov 2026). No se ejecuta solo: lo cargan "15 ordenes.ps1" (cuenta SYSTEM), "15b ordenes sesion.ps1" y las pruebas.
# Es autosuficiente: no usa funciones.ps1 (que carga ventanas y pantallas) para que corra igual en la sesion 0 de SYSTEM.
# Formato que fija la funcion de borde equipos-orden (Supabase):
#   cadena firmada = LB1|estacion|id|contador|accion|creada|vence|nonce|kid|k=v&k=v   (claves de parametros en orden ordinal; creada y vence en segundos Unix)
#   firma = ECDSA P-256 / SHA-256, formato P1363 (r||s, 64 bytes), en base64 (88 caracteres, 86 + "==")
#   llave publica = blob BCRYPT "ECS1" de 72 bytes en base64 (96 caracteres), una por linea "kid:base64" en "orden clave publica.txt"

$script:OrdAcciones = @("reparar", "reiniciar_caja", "diagnostico", "actualizar_kit", "revocar_equipo", "reiniciar_windows", "ejecutar", "latido_ya", "captura", "abrir_programa", "cerrar_programa", "reiniciar_programa", "leer_registro")

# ---------------- "kit sin cuadros" (18 dic 2026): programas y registros con lista cerrada, para no depender de "ejecutar" ni de abrir la PC a mano ----------------
# "programas permitidos.json" viaja DENTRO del paquete OTA (firmado por el manifiesto RSA, igual que el resto del kit); la cuenta de la caja no lo puede escribir.
# La orden solo trae el NOMBRE (clave del json). Nunca trae ruta ni argumentos: lo que no este en el archivo se rechaza aunque la firma de la orden sea buena.
function Ord-Programas-Permitidos($raiz) {
  $f = Join-Path $raiz "programas permitidos.json"
  if (-not (Test-Path -LiteralPath $f)) { return $null }
  try { return ((Ord-Texto-Archivo $f) | ConvertFrom-Json) } catch { return $null }
}
function Ord-Programa-Valido($nombre, $raiz) {
  # "_comentario" (y cualquier clave que empiece por "_") es documentacion del archivo, nunca un programa valido.
  if ([string]$nombre -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$') { return $false }
  $cat = Ord-Programas-Permitidos $raiz
  if (-not $cat) { return $false }
  return [bool]($cat.PSObject.Properties.Name -ccontains [string]$nombre)
}
function Ord-Entrada-Programa($nombre, $raiz) {
  # Devuelve la entrada del catalogo (o $null). Solo lo usan las acciones ya validadas por Ord-Programa-Valido.
  $cat = Ord-Programas-Permitidos $raiz
  if (-not $cat) { return $null }
  $p = @($cat.PSObject.Properties | Where-Object { $_.Name -ceq [string]$nombre })
  if ($p.Count -eq 0) { return $null }
  return $p[0].Value
}
# Lista cerrada de archivos que "leer_registro" puede mostrar. Nunca equipo.json ni nada con token o llave privada.
$script:OrdArchivosRegistro = @("ordenes.log", "registro.txt", "actualizador.log", "latido.txt", "arranque.txt", "red.json", "pantallas.json", "instalacion.txt")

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
  } elseif ($acc -cin @("abrir_programa", "cerrar_programa", "reiniciar_programa")) {
    if ($props.Count -ne 1 -or $null -eq $o.parametros.programa) { return $acc + " exige un solo parametro: programa" }
    if (-not (Ord-Programa-Valido ([string]$o.parametros.programa) $script:OrdRaizProgramas)) { return "programa fuera de la lista cerrada (programas permitidos.json)" }
  } elseif ($acc -ceq "leer_registro") {
    if ($props.Count -lt 1 -or $props.Count -gt 2 -or $null -eq $o.parametros.archivo) { return "leer_registro exige archivo y, opcional, lineas" }
    if ($script:OrdArchivosRegistro -cnotcontains [string]$o.parametros.archivo) { return "archivo fuera de la lista cerrada" }
    if ($null -ne $o.parametros.lineas) { if ([string]$o.parametros.lineas -cnotmatch '^[1-9][0-9]{0,2}$' -or [int]$o.parametros.lineas -gt 400) { return "lineas fuera de 1 a 400" } }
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

# ---------------- v4.0: tareas programadas y archivos del receptor (las usan instalar todo.ps1, 27 asegurar ordenes.ps1 y, por el, el actualizador OTA) ----------------
function Ord-Comando-Oculto($argsPs) {
  $ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  $ch = Join-Path $env:SystemRoot "System32\conhost.exe"
  if (Test-Path -LiteralPath $ch) { return [pscustomobject]@{ Exe = $ch; Args = ("--headless `"" + $ps + "`" " + $argsPs) } }
  return [pscustomobject]@{ Exe = $ps; Args = $argsPs }
}
function Registrar-Tareas-Ordenes($Raiz = "C:\PantallaCliente") {
  # Receptor de ordenes firmadas. Dos tareas programadas (idempotente: -Force las deja iguales aunque ya existan):
  #  - "Ordenes": corre como SYSTEM al encender Windows y se vuelve a intentar cada 5 min por si el bucle muriera (MultipleInstances IgnoreNew: nunca dos copias). Ejecuta "15 ordenes.ps1".
  #  - "Orden en sesion": sin horario; la inicia el receptor para lo que necesita pantalla (captura, diagnostico, reparar, reiniciar caja). Corre con la cuenta de la caja (grupo Usuarios, sin privilegios).
  # REVERSA: Unregister-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -Confirm:$false  (y lo mismo con "La Bomba Kit - Orden en sesion").
  if (-not (Get-Command Register-ScheduledTask -ErrorAction SilentlyContinue)) { throw "Windows no ofrece tareas programadas en esta PC" }
  $ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  $ruta = "\La Bomba\"
  $acc = New-ScheduledTaskAction -Execute $ps -Argument ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"" + $Raiz + "\15 ordenes.ps1`"")
  $t1 = New-ScheduledTaskTrigger -AtStartup
  $t2 = New-ScheduledTaskTrigger -Once -At "00:01" -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
  $pri = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
  $conf = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
  Register-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath $ruta -Action $acc -Trigger @($t1, $t2) -Principal $pri -Settings $conf -Description "Receptor de ordenes firmadas del panel (solo ejecuta ordenes con firma valida)" -Force | Out-Null
  $c2 = Ord-Comando-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"" + $Raiz + "\15b ordenes sesion.ps1`"")
  $acc2 = New-ScheduledTaskAction -Execute $c2.Exe -Argument $c2.Args
  $pri2 = New-ScheduledTaskPrincipal -GroupId "S-1-5-32-545" -RunLevel Limited
  $conf2 = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName "La Bomba Kit - Orden en sesion" -TaskPath $ruta -Action $acc2 -Principal $pri2 -Settings $conf2 -Description "Lo inicia el receptor de ordenes para acciones que necesitan la pantalla (captura, diagnostico, reparar)" -Force | Out-Null
  $a = Get-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath $ruta -ErrorAction Stop
  $b = Get-ScheduledTask -TaskName "La Bomba Kit - Orden en sesion" -TaskPath $ruta -ErrorAction Stop
  return ("Tareas creadas: " + $a.TaskName + " (" + $a.Principal.UserId + "), " + $b.TaskName + " (grupo " + $b.Principal.GroupId + ")")
}
function Ord-Usuarios-Escriben($ruta) {
  # $true si el grupo Usuarios (o Todos / Usuarios autenticados) puede escribir, borrar o cambiar permisos en esa ruta.
  $mascara = 0x2 -bor 0x4 -bor 0x40 -bor 0x10000 -bor 0x40000 -bor 0x80000
  foreach ($r in (Get-Acl -LiteralPath $ruta).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
    if ($r.AccessControlType -ne "Allow") { continue }
    if ($r.IdentityReference.Value -notin @("S-1-5-32-545", "S-1-1-0", "S-1-5-11")) { continue }
    if (([int]$r.FileSystemRights -band $mascara) -ne 0) { return $true }
  }
  return $false
}
function Ord-Asegurar($Raiz = "C:\PantallaCliente") {
  # Deja listo, SIN pedir nada, sin cerrar la caja y sin tocar el latido ni el facturador, todo lo que el receptor necesita (idempotente: si ya esta todo, no cambia nada):
  #   1) la carpeta "ordenes" con permisos de solo lectura para la cuenta de la caja; 2) "orden clave publica.txt" en la ruta de instalacion;
  #   3) las dos tareas programadas ("Ordenes" como SYSTEM y "Orden en sesion"); 4) el receptor corriendo.
  # Lo llama el actualizador OTA (como SYSTEM) para que una PC que recibio la v4.0 por el aire quede con el receptor sin instalacion manual. Devuelve cambios y problemas (texto).
  $cambios = New-Object System.Collections.Generic.List[string]
  $problemas = New-Object System.Collections.Generic.List[string]
  $ordDir = Join-Path $Raiz "ordenes"
  $recep = Join-Path $Raiz "15 ordenes.ps1"
  if (-not (Test-Path -LiteralPath $recep) -or -not (Test-Path -LiteralPath (Join-Path $Raiz "15b ordenes sesion.ps1"))) {
    $problemas.Add("faltan 15 ordenes.ps1 o 15b ordenes sesion.ps1 en " + $Raiz + ": no hay receptor que asegurar")
    return [pscustomobject]@{ cambios = @($cambios); problemas = @($problemas) }
  }
  # 1) carpeta ordenes y permisos
  try {
    if (-not (Test-Path -LiteralPath $ordDir)) { New-Item -ItemType Directory -Force -Path $ordDir | Out-Null; $cambios.Add("carpeta ordenes creada") }
    if (Ord-Usuarios-Escriben $ordDir) {
      & icacls.exe $ordDir /reset /T /C 2>&1 | Out-Null
      if (Ord-Usuarios-Escriben $ordDir) { & icacls.exe $ordDir /inheritance:r /grant "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-32-545:(OI)(CI)RX" /C 2>&1 | Out-Null }
      if (Ord-Usuarios-Escriben $ordDir) { $problemas.Add("la carpeta ordenes sigue siendo escribible por Usuarios") } else { $cambios.Add("permisos de la carpeta ordenes corregidos (Usuarios solo lee)") }
    }
  } catch { $problemas.Add("carpeta ordenes: " + $_.Exception.Message) }
  # 2) llave publica en la ruta de instalacion (el OTA ya la copia con el paquete; si faltara se recupera del ultimo paquete o de un respaldo; sin ninguna, se deja el archivo sin llave = receptor inerte)
  try {
    $k = Join-Path $Raiz "orden clave publica.txt"
    if (-not (Test-Path -LiteralPath $k)) {
      $fuente = ""
      $c1 = Join-Path $Raiz "ota\preparado\orden clave publica.txt"
      if (Test-Path -LiteralPath $c1) { $fuente = $c1 }
      else { $c2 = @(Get-ChildItem -LiteralPath (Join-Path $Raiz "ota\respaldo") -Directory -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | ForEach-Object { Join-Path $_.FullName "orden clave publica.txt" } | Where-Object { Test-Path -LiteralPath $_ }); if ($c2.Count) { $fuente = $c2[0] } }
      $tmp = $k + ".ota-nuevo"
      if ($fuente) { Copy-Item -LiteralPath $fuente -Destination $tmp -Force }
      else { [IO.File]::WriteAllText($tmp, "# Llaves PUBLICAS que verifican las ordenes firmadas del panel (kid:base64, una por linea). Sin ninguna linea valida esta PC rechaza TODAS las ordenes.`r`n", (New-Object Text.UTF8Encoding($true))) }
      Move-Item -LiteralPath $tmp -Destination $k -Force
      & icacls.exe $k /reset /C 2>&1 | Out-Null
      $cambios.Add($(if ($fuente) { "orden clave publica.txt recuperada del paquete anterior" } else { "orden clave publica.txt creada sin llave (receptor inerte hasta tener llave)" }))
    } elseif (Ord-Usuarios-Escriben $k) { & icacls.exe $k /reset /C 2>&1 | Out-Null; $cambios.Add("permisos de orden clave publica.txt corregidos") }
  } catch { $problemas.Add("llave publica: " + $_.Exception.Message) }
  # 2b) v4.3 RESPALDO PERMANENTE DE LA LLAVE. Un paquete sin llave (el 4.1, 4 dic 2026) reemplazo orden clave publica.txt y dejo el receptor rechazando todo. Ahora, si el archivo trae al menos una llave
  #     valida, se guarda una copia en ordenes\llaves respaldo.txt (carpeta que solo escriben SYSTEM y administradores); si el archivo se queda SIN llave valida y la copia la tiene, se restaura.
  #     Las llaves son PUBLICAS (no secretas). Una rotacion legitima (paquete con la llave nueva) actualiza la copia; solo se restaura cuando el archivo no trae ninguna llave valida.
  try {
    $k2 = Join-Path $Raiz "orden clave publica.txt"
    $resp = Join-Path $ordDir "llaves respaldo.txt"
    if (Test-Path -LiteralPath $ordDir) {
      $validasK = @(Ord-Claves-Conocidas $k2)
      $validasR = @(Ord-Claves-Conocidas $resp)
      if ($validasK.Count -gt 0) {
        $txtK = Ord-Texto-Archivo $k2
        $txtR = if (Test-Path -LiteralPath $resp) { Ord-Texto-Archivo $resp } else { "" }
        if ($txtK -ne $txtR) { Ord-Escribir-Atomico $resp $txtK; $cambios.Add("respaldo de la llave de ordenes guardado (" + ($validasK -join ",") + ")") }
      } elseif ($validasR.Count -gt 0) {
        $tmp2 = $k2 + ".ota-nuevo"
        Copy-Item -LiteralPath $resp -Destination $tmp2 -Force
        Move-Item -LiteralPath $tmp2 -Destination $k2 -Force
        & icacls.exe $k2 /reset /C 2>&1 | Out-Null
        $cambios.Add("llave de ordenes RESTAURADA desde el respaldo (el archivo no traia ninguna llave valida): " + ($validasR -join ","))
      }   # sin llave ni respaldo: el receptor queda inerte (esperado en una PC nueva sin llave; el empaquetador ya impide publicar un paquete sin llave)
    }
  } catch { $problemas.Add("respaldo de la llave: " + $_.Exception.Message) }
  # 3) tareas programadas
  try {
    $ruta = "\La Bomba\"
    $tO = Get-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath $ruta -ErrorAction SilentlyContinue
    $tS = Get-ScheduledTask -TaskName "La Bomba Kit - Orden en sesion" -TaskPath $ruta -ErrorAction SilentlyContinue
    $okO = $false
    if ($tO) { $okO = (([string]$tO.Principal.UserId -match "SYSTEM|S-1-5-18") -and ((@($tO.Actions | ForEach-Object { [string]$_.Arguments }) -join " ") -like ("*" + $recep + "*"))) }
    $okS = $false
    if ($tS) { $okS = (([string]$tS.Principal.GroupId -match "Users|S-1-5-32-545") -and ((@($tS.Actions | ForEach-Object { [string]$_.Arguments }) -join " ") -like ("*15b ordenes sesion.ps1*"))) }
    if (-not $okO -or -not $okS) {
      $falto = @(); if (-not $okO) { $falto += "Ordenes" }; if (-not $okS) { $falto += "Orden en sesion" }
      [void](Registrar-Tareas-Ordenes $Raiz)
      $cambios.Add("tareas programadas registradas (faltaban o estaban mal: " + ($falto -join ", ") + ")")
    }
  } catch { $problemas.Add("tareas programadas: " + $_.Exception.Message) }
  # 4) receptor corriendo (la tarea IgnoreNew nunca crea una segunda copia)
  try {
    $vivo = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { ([string]$_.CommandLine -like "*15 ordenes.ps1*") -and ([string]$_.CommandLine -notlike "*-Prueba*") })
    if ($vivo.Count -eq 0 -and (Get-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue)) {
      Start-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -ErrorAction Stop
      $cambios.Add("receptor iniciado")
    }
  } catch { $problemas.Add("iniciar el receptor: " + $_.Exception.Message) }
  return [pscustomobject]@{ cambios = @($cambios); problemas = @($problemas) }
}
