# ACTUALIZADOR EN EL AIRE (OTA) del kit de caja.
# Lo corre una tarea programada de Windows como SYSTEM, cada 30 minutos entre las 03:00 y las 05:00 (hora de Costa Rica). Fuera de esa ventana termina enseguida.
# v3.8 (27 nov 2026): busca el manifiesto y el paquete en una LISTA ORDENADA DE ORIGENES (www.dmalabomba.com y dma-sitio.pages.dev), con la misma verificacion en todos.
# Asi una caida del dominio dmalabomba.com (por ejemplo, de su DNS) no deja a la PC sin poder actualizarse.
# Que hace: baja un manifiesto FIRMADO, comprueba la firma (RSA 3072, SHA-256) con la llave publica que ya trae esta PC, baja el paquete, comprueba su huella,
# lo prepara en una carpeta que la cuenta de la caja NO puede tocar, lo cambia archivo por archivo con diario y respaldo, vuelve a abrir latido y facturador
# y comprueba que funcionan. Si algo falla (o si se corta la luz a la mitad) vuelve solo a la version anterior y avisa al panel.
# Es AUTOSUFICIENTE: no usa config.ps1 ni funciones.ps1 (si una version mala los daña, este sigue pudiendo revertir).
# Los parametros -Prueba/-Manifiesto/-LlavePublica/-Raiz son SOLO para las pruebas automaticas; la tarea programada no los pasa.
param(
  [switch]$Ahora,                 # ignora la ventana horaria (mantenimiento manual de un administrador o pruebas)
  [switch]$Arranque,              # lo pasa SOLO la tarea "Actualizador al encender": vale como ventana (la PC acaba de encender, nadie esta trabajando todavia)
  [switch]$SoloComprobar,         # baja y verifica, pero no instala
  [string]$Raiz = "C:\PantallaCliente",
  [switch]$Prueba,                # modo de pruebas automaticas
  [string]$Manifiesto = "",       # SOLO con -Prueba: ruta local del manifiesto (y de la firma: <ruta>.firma)
  [string]$LlavePublica = "",     # SOLO con -Prueba: llave publica de prueba (XML)
  [string]$Estacion = "",         # SOLO con -Prueba
  [int]$EsperaSaludSeg = 180,
  [string]$AhoraUtc = "",         # SOLO con -Prueba: fecha/hora simulada (ISO, UTC)
  [string[]]$OrigenesPrueba = @() # SOLO con -Prueba: origenes http://127.0.0.1:PUERTO de servidores locales de prueba (reemplazan a la lista oficial)
)
$ErrorActionPreference = "Stop"
$OrigenesPrueba = @($OrigenesPrueba | ForEach-Object { ([string]$_) -split "," } | Where-Object { $_.Trim() } | ForEach-Object { $_.Trim() })   # con -File, "a,b" llega como un solo texto

# ---------------- Ajustes (se cambian actualizando este mismo archivo) ----------------
$VersionActualizador = 3   # v3 (4 dic 2026): tarea al encender (-Arranque), paso 25 "ajustes de version" despues de instalar y (v4.0) paso "asegurar receptor de ordenes" (Asegurar-Ordenes) con su vuelta atras
# Lista ORDENADA de origenes: el manifiesto y los paquetes se buscan en cada uno, con la MISMA verificacion (firma RSA del manifiesto, vigencia, anillo por estacion,
# serie, tamano y SHA-256 del paquete). Un origen que no responde, que devuelve una pagina web (dominio estacionado) o que sirve algo manipulado se descarta y se
# sigue con el siguiente EN LA MISMA CORRIDA (no se pierde la ventana de 03:00 a 05:00). De los manifiestos validos se usa el de emision mas reciente.
$Origenes = @(
  "https://www.dmalabomba.com",     # 1) sitio oficial. Su DNS vive en Microsoft 365: si el dominio se cae, deja de resolver
  "https://dma-sitio.pages.dev"     # 2) el MISMO sitio en Cloudflare Pages: no depende del dominio dmalabomba.com ni de su DNS
  # 3) pendiente: espejo en GitLab Pages. Cuando exista y sirva /kit-caja/ota/ con los mismos archivos, se agrega aqui su origen en una version nueva del kit
)
$HostsPermitidos = @($Origenes | ForEach-Object { ([Uri]$_).Host })
$RutaPermitida   = "/kit-caja/ota/"
$VentanaDesde    = 3          # hora de Costa Rica (UTC-6, sin horario de verano)
$VentanaHasta    = 5
$MaxBytesPaquete = 25MB
$MaxIntentosPorSerie = 3
$HorasEntreIntentos  = @(1, 6, 24)
$TareaRelanzar   = "La Bomba Kit - Relanzar"
$TareaPath       = "\La Bomba\"

$Datos = Join-Path $Raiz "datos"
$Ota   = Join-Path $Raiz "ota"
$script:Fuera = $false
$script:UltimoRelanzar = ""

function Ahora-Utc {
  if ($Prueba -and $AhoraUtc) { return [DateTime]::Parse($AhoraUtc, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal -bor [Globalization.DateTimeStyles]::AssumeUniversal) }
  return [DateTime]::UtcNow
}
function Hora-CR { return (Ahora-Utc).AddHours(-6) }
function Iso($d) { return $d.ToString("yyyy-MM-ddTHH:mm:ssZ") }
function Leer-Texto($ruta) { return [IO.File]::ReadAllText($ruta, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF) }
function Escribir-Atomico($ruta, $texto) {
  $tmp = $ruta + ".tmp"
  [IO.File]::WriteAllText($tmp, $texto, (New-Object Text.UTF8Encoding($false)))
  if (Test-Path -LiteralPath $ruta) { Move-Item -LiteralPath $tmp -Destination $ruta -Force } else { Move-Item -LiteralPath $tmp -Destination $ruta }
}
function Log($t) {
  try {
    $f = Join-Path $Ota "actualizador.log"
    if ((Test-Path -LiteralPath $f) -and ((Get-Item -LiteralPath $f).Length -gt 200KB)) { Move-Item -LiteralPath $f -Destination "$f.old" -Force }
    Add-Content -LiteralPath $f -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $t) -Encoding UTF8
  } catch { $null = 1 }
  if ($Prueba) { Write-Host $t }
}
function Evento($tipo, $detalle) {
  # Cola de eventos del latido (el latido los manda al panel; los que no son "info" abren un aviso). No necesita red desde SYSTEM.
  try {
    $f = Join-Path $Datos "eventos pendientes.jsonl"
    if ((Test-Path -LiteralPath $f) -and ((Get-Item -LiteralPath $f).Length -gt 200KB)) { @(Get-Content -LiteralPath $f -Encoding UTF8 -Tail 100) | Set-Content -LiteralPath $f -Encoding UTF8 }
    $l = [ordered]@{ id = [guid]::NewGuid().ToString(); tipo = "$tipo"; detalle = "$detalle"; hora = (Get-Date).ToString("s") } | ConvertTo-Json -Compress
    Add-Content -LiteralPath $f -Value $l -Encoding UTF8
  } catch { Log ("no se pudo anotar el evento: " + $_.Exception.Message) }
}

# ---------------- Carpeta segura (solo SYSTEM y administradores) ----------------
function Preparar-Ota {
  if (-not (Test-Path -LiteralPath $Ota)) { New-Item -ItemType Directory -Force -Path $Ota | Out-Null }
  $marca = Join-Path $Ota ".acl-v1"
  if (-not (Test-Path -LiteralPath $marca)) {
    # Sin heredar: la cuenta de la caja (grupo Usuarios) no puede ni leer ni escribir aqui; asi nadie puede cambiar un paquete ya verificado.
    & icacls.exe $Ota /inheritance:r /grant "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" 2>&1 | Out-Null
    Set-Content -LiteralPath $marca -Value "acl aplicada" -Encoding ASCII
  }
}

# ---------------- Estado ----------------
function Leer-Estado {
  $f = Join-Path $Ota "estado.json"
  $e = [ordered]@{ ultimo_resultado = ""; ultimo_mensaje = ""; ultima_hora = ""; ultima_comprobacion = ""; disponible = ""; fallidas = @() }
  if (Test-Path -LiteralPath $f) {
    try {
      $o = (Leer-Texto $f) | ConvertFrom-Json
      foreach ($k in @("ultimo_resultado", "ultimo_mensaje", "ultima_hora", "ultima_comprobacion", "disponible")) { if ($null -ne $o.$k) { $e[$k] = [string]$o.$k } }
      if ($o.fallidas) { $e["fallidas"] = @($o.fallidas | ForEach-Object { [pscustomobject]@{ serie = [int]$_.serie; intentos = [int]$_.intentos; hasta = [string]$_.hasta; motivo = [string]$_.motivo } }) }
    } catch { Log ("estado.json ilegible, se parte de cero: " + $_.Exception.Message) }
  }
  return $e
}
function Guardar-Estado($e, $resultado, $mensaje) {
  if ($resultado) { $e["ultimo_resultado"] = $resultado; $e["ultimo_mensaje"] = $mensaje; $e["ultima_hora"] = Iso (Ahora-Utc) }
  $act = Version-Actual
  $e["version"] = $act.version; $e["serie"] = $act.serie; $e["actualizador"] = $VersionActualizador
  try { Escribir-Atomico (Join-Path $Ota "estado.json") (($e | ConvertTo-Json -Depth 5)) } catch { Log ("no se pudo guardar el estado: " + $_.Exception.Message) }
  # Copia corta para el latido (la cuenta de la caja la lee y la manda al panel)
  try {
    $m = $mensaje; if ($m -and $m.Length -gt 160) { $m = $m.Substring(0, 160) }
    $c = [ordered]@{ v = $act.version; s = $act.serie; r = $e["ultimo_resultado"]; h = $e["ultima_hora"]; m = $(if ($resultado) { $m } else { $e["ultimo_mensaje"] }); d = $e["disponible"] }
    Escribir-Atomico (Join-Path $Datos "ota estado.json") (($c | ConvertTo-Json -Compress))
  } catch { Log ("no se pudo copiar el estado para el latido: " + $_.Exception.Message) }
}

# ---------------- Version instalada ----------------
function Version-Actual {
  $v = "?"; $s = 0
  try { $m = [regex]::Match((Leer-Texto (Join-Path $Raiz "config.ps1")), '\$VersionKit\s*=\s*"([^"]+)"'); if ($m.Success) { $v = $m.Groups[1].Value } } catch { $null = 1 }
  try { $m = [regex]::Match((Leer-Texto (Join-Path $Raiz "ota serie.ps1")), '\$OtaSerie\s*=\s*(\d+)'); if ($m.Success) { $s = [int]$m.Groups[1].Value } } catch { $null = 1 }
  return [pscustomobject]@{ version = $v; serie = $s }
}
function Llave-Instalada {
  if ($Prueba -and $LlavePublica) { return (Leer-Texto $LlavePublica) }
  $t = Leer-Texto (Join-Path $Raiz "ota llave publica.ps1")
  $m = [regex]::Match($t, '<RSAKeyValue>.*?</RSAKeyValue>')
  if (-not $m.Success) { throw "La llave publica de esta PC no se pudo leer" }
  return $m.Value
}
function Estacion-Actual {
  if ($Prueba -and $Estacion) { return $Estacion }
  foreach ($f in @((Join-Path $Datos "equipo.json"), (Join-Path $Datos "equipo.json.bak"))) {
    if (-not (Test-Path -LiteralPath $f)) { continue }
    try { $o = (Leer-Texto $f) | ConvertFrom-Json; if ($o.estacion -and $o.token -and ($o.pc -eq $env:COMPUTERNAME)) { return [string]$o.estacion } } catch { $null = 1 }
  }
  return ""
}

# ---------------- Criptografia y descarga ----------------
function Huella([string]$ruta) {
  $h = [Security.Cryptography.SHA256]::Create()
  $fs = [IO.File]::OpenRead($ruta)
  try { return ([BitConverter]::ToString($h.ComputeHash($fs)) -replace "-", "").ToLower() } finally { $fs.Dispose(); $h.Dispose() }
}
function Firma-Valida([byte[]]$datos, [byte[]]$firma, [string]$xml) {
  $rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider
  try { $rsa.FromXmlString($xml); return [bool]$rsa.VerifyData($datos, "SHA256", $firma) } finally { $rsa.Dispose() }
}
function Url-Permitida([string]$url) {
  try { $u = New-Object Uri($url) } catch { return $false }
  if ($Prueba -and $OrigenesPrueba.Count -gt 0) { return (($u.Scheme -eq "http") -and ($u.Host -eq "127.0.0.1") -and $u.AbsolutePath.StartsWith($RutaPermitida) -and (-not $u.UserInfo)) }
  return (($u.Scheme -eq "https") -and ($HostsPermitidos -contains $u.Host) -and $u.AbsolutePath.StartsWith($RutaPermitida) -and ($u.Port -eq 443) -and (-not $u.UserInfo))
}
function Url-Firmada-Ok([string]$url) {
  # La direccion que trae el manifiesto FIRMADO debe ser de un host oficial (la lista de origenes); los archivos se buscan en cada origen con la misma ruta.
  try { $u = New-Object Uri($url) } catch { return $false }
  return (($u.Scheme -eq "https") -and ($HostsPermitidos -contains $u.Host) -and $u.AbsolutePath.StartsWith($RutaPermitida) -and ($u.Port -eq 443) -and (-not $u.UserInfo))
}
function Url-En([string]$origen, [string]$ruta) { return ($origen.TrimEnd("/") + $ruta) }
function Bajar([string]$url, [string]$destino, [long]$maxBytes, [string]$baseLocal, [int]$segundos = 120) {
  if (Test-Path -LiteralPath $destino) { Remove-Item -LiteralPath $destino -Force }
  if ($Prueba -and $Manifiesto) {
    # Modo de pruebas: el "servidor" es una carpeta local
    $orig = $url; if ($url -notmatch '^[A-Za-z]:\\|^/') { $orig = Join-Path $baseLocal $url }
    Copy-Item -LiteralPath $orig -Destination $destino -Force
  } else {
    if (-not (Url-Permitida $url)) { throw ("Direccion no permitida: " + $url) }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $q = $url; if ($q -match '\.json$|\.firma$') { $q = $url + "?t=" + [DateTime]::UtcNow.Ticks }
    Invoke-WebRequest -Uri $q -OutFile $destino -UseBasicParsing -TimeoutSec $segundos -MaximumRedirection 0 -Headers @{ "Cache-Control" = "no-cache" } | Out-Null
  }
  if ((Get-Item -LiteralPath $destino).Length -gt $maxBytes) { Remove-Item -LiteralPath $destino -Force; throw "El archivo bajado es mas grande de lo permitido" }
}

# ---------------- Procesos y sesion ----------------
function Detener-Kit {
  $n = 0
  foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'")) {
    if ($p.ProcessId -eq $PID) { continue }
    $c = [string]$p.CommandLine
    if ($c -match '20 actualizador') { continue }
    if ($c -match '0 abrir caja y pantalla|servidor publicidad|11 latido|15 aviso pendiente|18 enviar ficha|19 navegacion|21 relanzar') { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue; $n++ }
  }
  return $n
}
function Hay-Sesion { return (@(Get-Process -Name explorer -ErrorAction SilentlyContinue).Count -gt 0) }
function Relanzar {
  if ($Prueba) {
    $s = Join-Path $Raiz "21 relanzar.ps1"
    if (Test-Path -LiteralPath $s) { Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$s`"" -WindowStyle Hidden }
    return "directo (pruebas)"
  }
  if (-not (Hay-Sesion)) { return "sin sesion abierta: el kit arrancara al iniciar sesion" }
  try { Start-ScheduledTask -TaskName $TareaRelanzar -TaskPath $TareaPath -ErrorAction Stop; $script:UltimoRelanzar = "tarea de relanzar iniciada"; return $script:UltimoRelanzar }
  catch {
    $m1 = $_.Exception.Message
    try { $o = (& schtasks.exe /Run /TN ($TareaPath + $TareaRelanzar) 2>&1 | Out-String).Trim(); $script:UltimoRelanzar = "Start-ScheduledTask fallo (" + $m1 + "); schtasks dijo: " + $o } catch { $script:UltimoRelanzar = "no se pudo iniciar la tarea de relanzar: " + $m1 }
    return $script:UltimoRelanzar
  }
}
function Procesos-Vivos {
  $lat = $false; $sup = $false
  foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue)) {
    $c = [string]$p.CommandLine
    if ($c -match '11 latido') { $lat = $true }
    if ($c -match '0 abrir caja y pantalla') { $sup = $true }
  }
  return [pscustomobject]@{ latido = $lat; supervisor = $sup }
}
function Comprobar-Salud($version, [DateTime]$desde, [int]$esperaSeg) {
  # "ok" si el latido nuevo escribio su arranque con la version nueva y (en produccion) latido y supervisor estan vivos; "indeterminado" si no hay sesion; "mal" si no.
  $fin = (Get-Date).AddSeconds($esperaSeg)
  while ($true) {
    $lineaOk = $false
    $f = Join-Path $Datos "latido.txt"
    if (Test-Path -LiteralPath $f) {
      try { foreach ($l in @(Get-Content -LiteralPath $f -Tail 40 -ErrorAction Stop)) { if ($l -like ("*Latido iniciado. Kit " + $version + "*")) { $lineaOk = $true } } } catch { $null = 1 }
      if ($lineaOk -and ((Get-Item -LiteralPath $f).LastWriteTime -lt $desde)) { $lineaOk = $false }
    }
    $pv = Procesos-Vivos
    if ($lineaOk -and $pv.latido -and ($pv.supervisor -or $Prueba)) { return "ok" }
    if ((Get-Date) -ge $fin) { break }
    Start-Sleep -Seconds 5
  }
  if ((-not $Prueba) -and (-not (Hay-Sesion))) { return "indeterminado" }
  return "mal"
}

# ---------------- v4.0: asegurar el receptor de ordenes (tareas programadas y archivos) ----------------
# Lo que una actualizacion en el aire copia son solo archivos; las tareas programadas no. Este paso llama a "27 asegurar ordenes.ps1" (que usa las mismas funciones que "instalar todo.ps1")
# para que una PC que recibio el kit v4.0 por el aire quede con el receptor de ordenes sin instalacion manual. Es idempotente (si ya esta todo no cambia nada), no pide nada, no cierra
# ni mueve ninguna ventana de la caja, corre en un proceso aparte con tope de 120 s y NUNCA hace fallar ni revertir una actualizacion: si algo sale mal solo lo anota y se reintenta
# en la siguiente corrida. En kits anteriores a la v4.0 (sin "27 asegurar ordenes.ps1") no hace nada.
function Asegurar-Ordenes($motivo) {
  if ($SoloComprobar) { return }
  try {
    $s = Join-Path $Raiz "27 asegurar ordenes.ps1"
    if (-not (Test-Path -LiteralPath $s)) { return }
    $sal = Join-Path $Ota "asegurar ordenes.salida.txt"
    $ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
    $p = Start-Process -FilePath $ps -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $s + '" -Raiz "' + $Raiz + '"') -WindowStyle Hidden -PassThru -RedirectStandardOutput $sal -RedirectStandardError ($sal + ".err")
    $null = $p.Handle   # sin esto, en PowerShell 5.1 el codigo de salida puede quedar vacio
    if (-not $p.WaitForExit(120000)) { try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch { $null = 1 }; Log ("Ordenes (" + $motivo + "): el paso de asegurar tardo mas de 120 s y se detuvo; se reintenta en la proxima corrida"); return }
    $lineas = @(); if (Test-Path -LiteralPath $sal) { $lineas = @(Get-Content -LiteralPath $sal -Encoding UTF8 -ErrorAction SilentlyContinue | Where-Object { $_ -and $_.Trim() }) }
    $cambios = @($lineas | Where-Object { $_ -like "CAMBIO: *" } | ForEach-Object { $_.Substring(8) })
    $problemas = @($lineas | Where-Object { $_ -like "PROBLEMA: *" } | ForEach-Object { $_.Substring(10) })
    if ($lineas.Count -eq 0 -or -not ($lineas | Where-Object { $_ -like "ESTADO: *" })) {
      $err = ""; if (Test-Path -LiteralPath ($sal + ".err")) { try { $err = ((Get-Content -LiteralPath ($sal + ".err") -TotalCount 3 -ErrorAction SilentlyContinue) -join " | ") } catch { $null = 1 } }
      $problemas += ("el paso no termino bien (codigo " + $p.ExitCode + "): " + $err)
    }
    foreach ($c in $cambios) { Log ("Ordenes (" + $motivo + ") CAMBIO: " + $c) }
    foreach ($q in $problemas) { Log ("Ordenes (" + $motivo + ") PROBLEMA: " + $q) }
    if (($cambios.Count -eq 0) -and ($problemas.Count -eq 0)) { Log ("Ordenes (" + $motivo + "): receptor de ordenes en orden, sin cambios") }
    if ($cambios.Count -gt 0) { Evento "reparacion" ("OTA kit: receptor de ordenes asegurado (" + $motivo + "): " + ($cambios -join "; ")) }
    if ($problemas.Count -gt 0) {
      # el aviso al panel se repite solo si el problema cambia o pasan 24 h (la corrida es cada 30 min)
      $marca = Join-Path $Ota "asegurar ordenes.aviso.json"; $texto = ($problemas -join "; "); $avisar = $true
      if (Test-Path -LiteralPath $marca) { try { $o = (Leer-Texto $marca) | ConvertFrom-Json; if (([string]$o.texto -eq $texto) -and (((Ahora-Utc) - [DateTime]::Parse([string]$o.hora, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal -bor [Globalization.DateTimeStyles]::AssumeUniversal)).TotalHours -lt 24)) { $avisar = $false } } catch { $null = 1 } }
      if ($avisar) { Evento "otro" ("OTA kit: no se pudo dejar listo el receptor de ordenes (" + $motivo + "): " + $texto); Escribir-Atomico $marca ([ordered]@{ texto = $texto; hora = (Iso (Ahora-Utc)) } | ConvertTo-Json -Compress) }
    } else { Remove-Item -LiteralPath (Join-Path $Ota "asegurar ordenes.aviso.json") -Force -ErrorAction SilentlyContinue }
  } catch { try { Log ("Ordenes (" + $motivo + "): el paso de asegurar fallo y se ignora: " + $_.Exception.Message) } catch { $null = 1 } }
}
function Quitar-Ordenes-Si-Ya-No-Hay-Receptor {
  # Al volver a una version SIN receptor (por ejemplo la v3.9) se quitan sus dos tareas programadas: no deben apuntar a un archivo que ya no existe.
  try {
    if (Test-Path -LiteralPath (Join-Path $Raiz "15 ordenes.ps1")) { return }
    $q = 0
    foreach ($n in @("La Bomba Kit - Ordenes", "La Bomba Kit - Orden en sesion")) {
      if (Get-ScheduledTask -TaskName $n -TaskPath $TareaPath -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $n -TaskPath $TareaPath -Confirm:$false -ErrorAction Stop; $q++ }
    }
    foreach ($pr in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue)) { if ([string]$pr.CommandLine -match '15 ordenes|15b ordenes') { Stop-Process -Id $pr.ProcessId -Force -ErrorAction SilentlyContinue } }
    if ($q -gt 0) { Log ("Version anterior sin receptor de ordenes: se quitaron " + $q + " tareas programadas del receptor") }
  } catch { try { Log ("No se pudieron quitar las tareas del receptor de ordenes: " + $_.Exception.Message) } catch { $null = 1 } }
}

# ---------------- Aplicar y revertir ----------------
function Archivos-Del-Kit {
  return @(Get-ChildItem -LiteralPath $Raiz -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in ".ps1", ".bat", ".txt" -and $_.Name -notlike "*.ota-nuevo" } | Select-Object -ExpandProperty Name)
}
function Reparar-Permisos($ruta) { & icacls.exe $ruta /reset /C 2>&1 | Out-Null }
function Copiar-Con-Permisos-Heredados($origen, $destino) {
  # Se copia a un nombre temporal DENTRO de la carpeta del kit (hereda sus permisos: Usuarios solo leen) y luego se cambia el nombre. Mover desde la carpeta segura dejaria al archivo sin acceso para la cuenta de la caja.
  $tmp = $destino + ".ota-nuevo"
  Copy-Item -LiteralPath $origen -Destination $tmp -Force
  Move-Item -LiteralPath $tmp -Destination $destino -Force
  Reparar-Permisos $destino
}
function Escribir-Diario($d) { Escribir-Atomico (Join-Path $Ota "diario.json") (($d | ConvertTo-Json -Depth 5)) }
function Leer-Diario {
  $f = Join-Path $Ota "diario.json"
  if (-not (Test-Path -LiteralPath $f)) { return $null }
  try { return ((Leer-Texto $f) | ConvertFrom-Json) } catch { Log ("diario.json ilegible: " + $_.Exception.Message); return $null }
}
function Revertir($diario, $motivo) {
  Log ("REVIRTIENDO a " + $diario.de_version + ": " + $motivo)
  [void](Detener-Kit)
  $resp = [string]$diario.respaldo
  if (-not (Test-Path -LiteralPath $resp)) { throw ("No hay respaldo en " + $resp + ": no se puede revertir solo") }
  $antes = @(Get-ChildItem -LiteralPath $resp -File | Select-Object -ExpandProperty Name)
  foreach ($n in $antes) { Copiar-Con-Permisos-Heredados (Join-Path $resp $n) (Join-Path $Raiz $n) }
  foreach ($n in @($diario.nuevos)) { if (($antes -notcontains $n) -and (Test-Path -LiteralPath (Join-Path $Raiz $n))) { Remove-Item -LiteralPath (Join-Path $Raiz $n) -Force -ErrorAction SilentlyContinue } }
  foreach ($x in @(Get-ChildItem -LiteralPath $Raiz -File -Filter "*.ota-nuevo" -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath $x.FullName -Force -ErrorAction SilentlyContinue }
  $diario.estado = "revertida"; $diario | Add-Member -NotePropertyName motivo -NotePropertyValue $motivo -Force
  Escribir-Diario $diario
  Quitar-Ordenes-Si-Ya-No-Hay-Receptor
  $r = Relanzar
  Log ("Version anterior restaurada. Relanzar: " + $r)
}
function Registrar-Fallo($e, [int]$serie, $motivo) {
  $lista = @($e["fallidas"] | Where-Object { $_.serie -ne $serie })
  $previo = @($e["fallidas"] | Where-Object { $_.serie -eq $serie })
  $n = 1; if ($previo.Count -gt 0) { $n = $previo[0].intentos + 1 }
  $horas = $HorasEntreIntentos[[Math]::Min($n - 1, $HorasEntreIntentos.Count - 1)]
  $lista += [pscustomobject]@{ serie = $serie; intentos = $n; hasta = (Iso ((Ahora-Utc).AddHours($horas))); motivo = $motivo }
  $e["fallidas"] = @($lista)
  return $n
}
function Serie-Bloqueada($e, [int]$serie) {
  foreach ($f in @($e["fallidas"])) {
    if ($f.serie -ne $serie) { continue }
    if ($f.intentos -ge $MaxIntentosPorSerie) { return ("la serie " + $serie + " fallo " + $f.intentos + " veces; espera un lanzamiento nuevo") }
    if ([DateTime]::Parse($f.hasta, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal -bor [Globalization.DateTimeStyles]::AssumeUniversal) -gt (Ahora-Utc)) { return ("la serie " + $serie + " fallo hace poco; se reintenta despues de " + $f.hasta) }
  }
  return ""
}

# ---------------- Verificacion del paquete ----------------
$Requeridos = @("config.ps1", "funciones.ps1", "11 latido.ps1", "0 abrir caja y pantalla.ps1", "20 actualizador.ps1", "21 relanzar.ps1", "ota serie.ps1", "ota llave publica.ps1", "15 ordenes.ps1", "15b ordenes sesion.ps1", "funciones ordenes.ps1", "27 asegurar ordenes.ps1", "orden clave publica.txt", "funciones pantallas.ps1", "31 red.ps1")   # v4.0: un paquete de la serie 40 en adelante no puede quitar el receptor
function Preparar-Paquete($zip, $lanz, $llaveXml) {
  $dir = Join-Path $Ota "preparado"
  if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $za = [IO.Compression.ZipFile]::OpenRead($zip)
  try {
    if ($za.Entries.Count -gt 80) { throw "El paquete trae demasiados archivos" }
    $vistos = @{}; $total = 0L
    foreach ($en in $za.Entries) {
      $nom = $en.FullName
      if ($nom.EndsWith("/")) { throw ("El paquete trae una carpeta: " + $nom) }
      if (($nom -match '[\\/:*?"<>|]') -or ($nom -match '\.\.') -or ($nom.Length -gt 80) -or ($nom -ne $nom.Trim())) { throw ("Nombre de archivo no permitido en el paquete: " + $nom) }
      if ([IO.Path]::GetExtension($nom).ToLower() -notin @(".ps1", ".bat", ".txt")) { throw ("Tipo de archivo no permitido en el paquete: " + $nom) }
      if ($vistos.ContainsKey($nom.ToLower())) { throw ("Archivo repetido en el paquete: " + $nom) }
      $vistos[$nom.ToLower()] = $true
      if ($en.Length -gt 5MB) { throw ("Archivo demasiado grande: " + $nom) }
      $total += $en.Length; if ($total -gt 30MB) { throw "El paquete descomprimido pasa de 30 MB" }
      $dest = Join-Path $dir $nom
      $in = $en.Open(); $out = [IO.File]::Create($dest)
      try { $in.CopyTo($out) } finally { $out.Dispose(); $in.Dispose() }
    }
  } finally { $za.Dispose() }
  foreach ($r in $Requeridos) { if (-not (Test-Path -LiteralPath (Join-Path $dir $r))) { throw ("Al paquete le falta " + $r) } }
  # la version y la serie que declara el paquete deben ser las del manifiesto firmado
  $cfg = Leer-Texto (Join-Path $dir "config.ps1")
  $mv = [regex]::Match($cfg, '\$VersionKit\s*=\s*"([^"]+)"'); if ((-not $mv.Success) -or ($mv.Groups[1].Value -ne [string]$lanz.version)) { throw "La version del paquete no coincide con la del manifiesto firmado" }
  $ms = [regex]::Match((Leer-Texto (Join-Path $dir "ota serie.ps1")), '\$OtaSerie\s*=\s*(\d+)'); if ((-not $ms.Success) -or ([int]$ms.Groups[1].Value -ne [int]$lanz.serie)) { throw "La serie del paquete no coincide con la del manifiesto firmado" }
  # la llave no se puede cambiar por el aire
  if (-not ($Prueba -and $LlavePublica)) {
    $mk = [regex]::Match((Leer-Texto (Join-Path $dir "ota llave publica.ps1")), '<RSAKeyValue>.*?</RSAKeyValue>')
    if ((-not $mk.Success) -or ($mk.Value -ne $llaveXml)) { throw "El paquete trae otra llave publica: no se permite cambiarla por el aire" }
  }
  # ningun script con errores de sintaxis
  foreach ($f in @(Get-ChildItem -LiteralPath $dir -Filter "*.ps1")) {
    $err = $null; $tok = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$tok, [ref]$err)
    if ($err -and $err.Count -gt 0) { throw ("Error de sintaxis en " + $f.Name + ": " + $err[0].Message + " (linea " + $err[0].Extent.StartLineNumber + ")") }
  }
  return $dir
}

function Aplicar($dir, $act, $lanz, $e) {
  $stamp = (Get-Date).ToString("yyyyMMdd-HHmmss")
  $resp = Join-Path $Ota ("respaldo\" + $act.serie + "-" + $stamp)
  New-Item -ItemType Directory -Force -Path $resp | Out-Null
  $viejos = Archivos-Del-Kit
  foreach ($n in $viejos) { Copy-Item -LiteralPath (Join-Path $Raiz $n) -Destination (Join-Path $resp $n) -Force }
  $nuevos = @(Get-ChildItem -LiteralPath $dir -File | Select-Object -ExpandProperty Name)
  $diario = [pscustomobject]@{ estado = "aplicando"; de_version = $act.version; de_serie = $act.serie; a_version = [string]$lanz.version; a_serie = [int]$lanz.serie; respaldo = $resp; nuevos = $nuevos; inicio = (Iso (Ahora-Utc)); verificar_hasta = "" }
  Escribir-Diario $diario
  Log ("Aplicando " + $lanz.version + " (serie " + $lanz.serie + ") sobre " + $act.version + " (serie " + $act.serie + ")")
  [void](Detener-Kit)
  foreach ($n in $nuevos) { Copiar-Con-Permisos-Heredados (Join-Path $dir $n) (Join-Path $Raiz $n) }
  foreach ($n in $viejos) { if (($nuevos -notcontains $n) -and ($n -match '\.(ps1|bat)$')) { Remove-Item -LiteralPath (Join-Path $Raiz $n) -Force } }
  foreach ($n in $nuevos) {
    if ((Huella (Join-Path $dir $n)) -ne (Huella (Join-Path $Raiz $n))) { throw ("La copia de " + $n + " no coincide con el paquete verificado") }
  }
  $desde = Get-Date
  $diario.estado = "aplicada"; $diario.verificar_hasta = (Iso ((Ahora-Utc).AddHours(6)))
  Escribir-Diario $diario
  Asegurar-Ordenes ("al aplicar " + [string]$lanz.version)
  $r = Relanzar
  Log ("Archivos cambiados (" + $nuevos.Count + "). Relanzar: " + $r)
  $salud = Comprobar-Salud ([string]$lanz.version) $desde $EsperaSaludSeg
  Log ("Comprobacion de salud: " + $salud)
  return [pscustomobject]@{ diario = $diario; salud = $salud }
}


# ---------------- Ajustes de version (v3) ----------------
function Ajustes-De-Version {
  # Despues de instalar (o si la version instalada dejo ajustes pendientes) corre "25 ajustes de version.ps1" con permisos de sistema: reconstruye el controlador de la impresora y los iconos
  # desde las cargas de texto, y aplica lo que cambia Windows (impresora, avisos de permisos, iconos, tarea al encender). El propio paso lleva la cuenta de intentos (maximo 3 por version).
  $s = Join-Path $Raiz "25 ajustes de version.ps1"
  if (-not (Test-Path -LiteralPath $s)) { return }
  $act = Version-Actual
  $m = Join-Path $Datos "ajustes-version.json"
  if (Test-Path -LiteralPath $m) {
    try { $j = (Leer-Texto $m) | ConvertFrom-Json; if ($j.version -eq $act.version) { if ($j.completo) { return }; if ([int]$j.intentos -ge 3) { return } } } catch { $null = 1 }
  }
  try {
    Log ("Ajustes de la version " + $act.version + ": se corre el paso 25")
    $args2 = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ("`"" + $s + "`""), "-Silencioso")
    if ($Prueba) { $args2 += "-Prueba"; $args2 += "-Raiz"; $args2 += $Raiz }
    $p = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -ArgumentList $args2 -WindowStyle Hidden -PassThru
    if (-not $p.WaitForExit(600000)) { try { $p.Kill() } catch { $null = 1 }; Log "El paso 25 tardo mas de 10 minutos y se detuvo"; return }
    $r = "sin anotacion"; try { $j = (Leer-Texto $m) | ConvertFrom-Json; $r = $(if ($j.completo) { "completo" } else { "con pendientes (intento " + $j.intentos + ")" }) } catch { $null = 1 }
    Log ("Paso 25 terminado: " + $r)
    Evento "reparacion" ("OTA kit: ajustes de la version " + $act.version + ": " + $r)
  } catch { Log ("No se pudo correr el paso 25: " + $_.Exception.Message) }
}

# ---------------- Programa principal ----------------
try {
  Preparar-Ota
  $mutex = New-Object Threading.Mutex($false, "Global\LaBombaKitOTA")
  if (-not $mutex.WaitOne(0)) { Log "Otro actualizador esta corriendo; se sale"; exit 0 }
  $script:Fuera = $true
  $e = Leer-Estado

  # 1) Una actualizacion que quedo a medias (corte de luz, proceso detenido): se revierte antes de hacer nada mas
  $d = Leer-Diario
  if ($d -and $d.estado -eq "aplicando") {
    Revertir $d "la actualizacion se interrumpio a la mitad (corte de luz o proceso detenido)"
    $n = Registrar-Fallo $e ([int]$d.a_serie) "interrumpida"
    Guardar-Estado $e "revertida" ("Actualizacion interrumpida; se volvio a " + $d.de_version)
    Evento "otro" ("OTA kit: la actualizacion a " + $d.a_version + " se interrumpio; se volvio a la version " + $d.de_version)
    exit 0
  }
  # 2) Una actualizacion aplicada cuya salud no se pudo juzgar (no habia sesion abierta): se juzga ahora
  if ($d -and $d.estado -eq "aplicada") {
    $s = Comprobar-Salud ([string]$d.a_version) ([DateTime]::Parse($d.inicio, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal).ToLocalTime()) 20
    if ($s -eq "ok") {
      $d.estado = "confirmada"; Escribir-Diario $d
      Asegurar-Ordenes "confirmacion tardia"
      Guardar-Estado $e "ok" ("Actualizada a " + $d.a_version + " (confirmada despues)")
      Evento "reparacion" ("OTA kit: actualizado de " + $d.de_version + " a " + $d.a_version + " (serie " + $d.a_serie + ")")
    } elseif ($s -eq "mal") {
      Revertir $d "el kit nuevo no arranco bien (comprobacion tardia)"
      [void](Registrar-Fallo $e ([int]$d.a_serie) "salud")
      Guardar-Estado $e "revertida" ("El kit nuevo no arranco; se volvio a " + $d.de_version)
      Evento "otro" ("OTA kit: " + $d.a_version + " no arranco bien; se volvio a la version " + $d.de_version)
    }
    exit 0
  }

  # 2b) v4.0: el receptor de ordenes (tareas programadas y archivos) se asegura en CADA corrida, antes de mirar la ventana: no toca ninguna ventana de la caja ni el latido
  Asegurar-Ordenes "corrida"

  # 3) Ventana horaria y condiciones
  $h = (Hora-CR).Hour
  if ((-not $Ahora) -and (-not $Arranque) -and (($h -lt $VentanaDesde) -or ($h -ge $VentanaHasta))) { Log ("Fuera de la ventana (" + $VentanaDesde + ":00 a " + $VentanaHasta + ":00 CR, ahora " + $h + " h)"); exit 0 }
  $mt = Join-Path $Datos "mantenimiento.txt"; if ((Test-Path -LiteralPath $mt) -and (((Get-Date) - (Get-Item -LiteralPath $mt).LastWriteTime).TotalHours -lt 4)) { Log "El kit esta en mantenimiento (Salir): no se actualiza"; exit 0 }
  $act = Version-Actual
  $libre = 0; try { $libre = (New-Object IO.DriveInfo((Split-Path $Raiz -Qualifier))).AvailableFreeSpace } catch { $libre = [long]::MaxValue }
  if ($libre -lt 300MB) { Log "Poco espacio en disco: no se actualiza"; exit 0 }
  $est = Estacion-Actual
  if (-not $est) { Log "Esta PC no tiene identidad (Soda o Pollos): no se actualiza"; exit 0 }
  $llave = Llave-Instalada

  # 4) Manifiesto firmado: se busca en cada origen de la lista; se descartan los que no responden, devuelven una pagina web, tienen firma invalida o estan vencidos
  New-Item -ItemType Directory -Force -Path (Join-Path $Ota "descarga") | Out-Null
  $base = ""
  $ListaOrigenes = @($Origenes)
  if ($Prueba -and $OrigenesPrueba.Count -gt 0) { $ListaOrigenes = @($OrigenesPrueba) }
  if ($Prueba -and $Manifiesto) { $ListaOrigenes = @("local"); $base = Split-Path -Parent $Manifiesto }
  $tAhora = Ahora-Utc
  $validos = @(); $nSinRed = 0; $nPagina = 0; $nFirma = 0; $nVencido = 0; $resumen = @(); $firmaMalaEn = @()
  $nOrigen = 0
  foreach ($o in $ListaOrigenes) {
    $nOrigen++
    $nombreO = [string]$o; try { if ($nombreO -ne "local") { $nombreO = ([Uri]$nombreO).Authority } } catch { $null = 1 }
    $fm = Join-Path $Ota ("descarga\manifiesto-" + $nOrigen + ".json"); $ff = $fm + ".firma"
    try {
      if ($o -eq "local") { Bajar $Manifiesto $fm (1MB) $base; Bajar ($Manifiesto + ".firma") $ff (64KB) $base }
      else { Bajar (Url-En $o ($RutaPermitida + "manifiesto.json")) $fm (1MB) "" 25; Bajar (Url-En $o ($RutaPermitida + "manifiesto.json.firma")) $ff (64KB) "" 25 }
    } catch { $nSinRed++; $resumen += ($nombreO + ": sin respuesta"); Log ("Origen " + $nombreO + ": no se pudo bajar el manifiesto (" + $_.Exception.Message + ")"); continue }
    $bytesM = [IO.File]::ReadAllBytes($fm)
    if (($bytesM.Length -eq 0) -or ($bytesM[0] -eq 60)) { $nPagina++; $resumen += ($nombreO + ": pagina web en vez del manifiesto"); Log ("Origen " + $nombreO + ": devolvio una pagina web en vez del manifiesto (dominio caido o manifiesto sin publicar)"); continue }
    $firma = $null; try { $firma = [Convert]::FromBase64String(((Leer-Texto $ff).Trim())) } catch { $firma = $null }
    $valida = $false; if ($firma) { try { $valida = Firma-Valida $bytesM $firma $llave } catch { Log ("Error al verificar la firma: " + $_.Exception.Message) } }
    if (-not $valida) { $nFirma++; $firmaMalaEn += $nombreO; $resumen += ($nombreO + ": FIRMA INVALIDA"); Log ("Origen " + $nombreO + ": FIRMA DEL MANIFIESTO INVALIDA: se ignora todo lo que diga"); continue }
    try {
      $m = ([Text.Encoding]::UTF8.GetString($bytesM).TrimStart([char]0xFEFF)) | ConvertFrom-Json
      $emitido = [DateTime]::Parse([string]$m.emitido, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal -bor [Globalization.DateTimeStyles]::AssumeUniversal)
      $caduca = [DateTime]::Parse([string]$m.caduca, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal -bor [Globalization.DateTimeStyles]::AssumeUniversal)
      if (([int]$m.formato -ne 1) -or ($emitido -gt $tAhora.AddDays(1)) -or ($caduca -lt $tAhora)) { $nVencido++; $resumen += ($nombreO + ": manifiesto vencido"); Log ("Origen " + $nombreO + ": manifiesto vencido o de otro formato"); continue }
      $validos += [pscustomobject]@{ Origen = $o; Nombre = $nombreO; M = $m; Emitido = $emitido }
      $resumen += ($nombreO + ": ok")
    } catch { $nVencido++; $resumen += ($nombreO + ": manifiesto ilegible"); Log ("Origen " + $nombreO + ": manifiesto ilegible (" + $_.Exception.Message + ")"); continue }
  }
  if ($firmaMalaEn.Count -gt 0) { Evento "otro" ("OTA kit: el origen " + ($firmaMalaEn -join ", ") + " sirvio un manifiesto con firma invalida; se ignoro" + $(if ($validos.Count -gt 0) { " y se uso otro origen" } else { "" })) }
  if ($validos.Count -eq 0) {
    $e["ultima_comprobacion"] = Iso (Ahora-Utc)
    if ($nFirma -gt 0) {
      Log "FIRMA DEL MANIFIESTO INVALIDA en todos los origenes que respondieron: no se instala nada"
      Guardar-Estado $e "firma_invalida" "El manifiesto de actualizaciones no tiene una firma valida; se ignoro"
    } elseif ($nVencido -gt 0) {
      Log "Manifiesto vencido o de otro formato: no se instala nada"
      Guardar-Estado $e "manifiesto_vencido" "El manifiesto de actualizaciones esta vencido; hay que volver a firmarlo"
    } else {
      Log ("No se pudo obtener el manifiesto de ningun origen (sin internet, caida del dominio o sin publicar): " + ($resumen -join "; "))
      Guardar-Estado $e "" ""
    }
    exit 0
  }
  # el manifiesto valido de emision mas reciente (un origen atrasado no puede congelar las actualizaciones)
  $elegido = @($validos | Sort-Object { $_.Emitido } -Descending)[0]
  $m = $elegido.M; $origenOk = $elegido.Origen
  Log ("Manifiesto de " + $elegido.Nombre + " (emitido " + (Iso $elegido.Emitido) + "). Origenes: " + ($resumen -join "; "))

  # 5) Que lanzamiento le toca a esta PC (por estacion y fecha) y es nuevo de verdad
  $cands = @()
  foreach ($l in @($m.lanzamientos)) {
    $est2 = @($l.estaciones); if (($est2 -notcontains "*") -and ($est2 -notcontains $est)) { continue }
    if ($ModoPantallas -and ($est2 -notcontains $est)) { continue }
    $desdeL = [DateTime]::Parse([string]$l.desde, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal -bor [Globalization.DateTimeStyles]::AssumeUniversal)
    if ($desdeL -gt $tAhora) { continue }
    if ([int]$l.minimo_actualizador -gt $VersionActualizador) { continue }
    if ([int]$l.serie -le $act.serie) { continue }
    $cands += $l
  }
  $e["ultima_comprobacion"] = Iso $tAhora
  if ($cands.Count -eq 0) { $e["disponible"] = ""; Log ("Al dia: serie " + $act.serie + " (" + $act.version + ")"); Guardar-Estado $e "" ""; Ajustes-De-Version; exit 0 }
  $lanz = @($cands | Sort-Object { [int]$_.serie } -Descending)[0]
  $e["disponible"] = [string]$lanz.version
  $bloq = Serie-Bloqueada $e ([int]$lanz.serie)
  if ($bloq) { Log ("No se intenta: " + $bloq); Guardar-Estado $e "" ""; exit 0 }
  if ($SoloComprobar) { Log ("Hay actualizacion disponible: " + $lanz.version + " (serie " + $lanz.serie + ")"); Guardar-Estado $e "disponible" ("Disponible " + $lanz.version); exit 0 }

  # 6) Bajar, verificar y preparar: se prueba cada origen (primero el que dio el manifiesto); un origen que no responde o que sirve un paquete que no coincide con la huella firmada se descarta
  $zip = Join-Path $Ota "descarga\paquete.zip"
  $dir = $null; $nTrans = 0; $errVer = @(); $origenPaquete = ""
  try {
    if ([long]$lanz.bytes -le 0 -or [long]$lanz.bytes -gt $MaxBytesPaquete) { throw "Tamano del paquete fuera de lo permitido" }
    $urls = @()
    if ($Prueba -and $Manifiesto) { $urls = @([string]$lanz.url) }
    else {
      if (-not (Url-Firmada-Ok ([string]$lanz.url))) { throw ("Direccion no permitida: " + [string]$lanz.url) }
      $rutaP = ([Uri][string]$lanz.url).AbsolutePath
      $ords = @($origenOk) + @($ListaOrigenes | Where-Object { $_ -ne $origenOk })
      foreach ($o in $ords) { $urls += (Url-En $o $rutaP) }
    }
    foreach ($u in $urls) {
      $nombreU = $u; try { $nombreU = ([Uri]$u).Authority } catch { $null = 1 }
      try { Bajar $u $zip ([long]$lanz.bytes) $base 120 } catch { $nTrans++; Log ("Paquete: " + $nombreU + " no lo entrego (" + $_.Exception.Message + ")"); continue }
      if ((Get-Item -LiteralPath $zip).Length -ne [long]$lanz.bytes) { $errVer += "El tamano del paquete bajado no coincide con el manifiesto firmado"; Log ("Paquete de " + $nombreU + ": el tamano no coincide con el manifiesto firmado; se prueba otro origen"); Evento "otro" ("OTA kit: el origen " + $nombreU + " sirvio un paquete con tamano distinto al firmado"); continue }
      if ((Huella $zip) -ne ([string]$lanz.sha256).ToLower()) { $errVer += "La huella SHA-256 del paquete no coincide con el manifiesto firmado"; Log ("Paquete de " + $nombreU + ": la huella SHA-256 no coincide con el manifiesto firmado; se prueba otro origen"); Evento "otro" ("OTA kit: el origen " + $nombreU + " sirvio un paquete con huella distinta a la firmada"); continue }
      $origenPaquete = $nombreU
      $dir = Preparar-Paquete $zip $lanz $llave
      break
    }
    if (-not $dir) {
      if ($errVer.Count -gt 0) { throw ($errVer[$errVer.Count - 1]) }
      # ningun origen entrego el paquete (sin red): no es culpa del lanzamiento, no cuenta como fallo de la serie; se reintenta en la proxima corrida
      Log ("No se pudo bajar el paquete " + $lanz.version + " de ningun origen (" + $nTrans + " intentos); se reintenta en la proxima corrida")
      Guardar-Estado $e "" ""
      exit 0
    }
  } catch {
    $msg = $_.Exception.Message
    Log ("Paquete rechazado: " + $msg)
    [void](Registrar-Fallo $e ([int]$lanz.serie) "paquete")
    Guardar-Estado $e "rechazado" ("Paquete " + $lanz.version + " rechazado: " + $msg)
    Evento "otro" ("OTA kit: el paquete " + $lanz.version + " fue rechazado (" + $msg + "); no se instalo")
    exit 0
  }

  # 7) Aplicar con diario, respaldo y comprobacion de salud
  $d = $null
  try {
    $r = Aplicar $dir $act $lanz $e
    $d = $r.diario
    if ($r.salud -eq "mal") { throw "El kit nuevo no arranco bien (latido o vigilancia no iniciaron)" }
    if ($r.salud -eq "indeterminado") {
      Guardar-Estado $e "aplicada_sin_comprobar" ("Instalada " + $lanz.version + "; falta comprobar cuando haya sesion abierta")
      Evento "reparacion" ("OTA kit: instalado " + $lanz.version + " (serie " + $lanz.serie + ") sobre " + $act.version + "; pendiente de comprobar cuando abra la sesion")
      Ajustes-De-Version
      exit 0
    }
    $d.estado = "confirmada"; Escribir-Diario $d
    $e["fallidas"] = @($e["fallidas"] | Where-Object { $_.serie -ne [int]$lanz.serie })
    $e["disponible"] = ""
    $viaO = ""; if ($origenPaquete -and ($ListaOrigenes.Count -gt 1) -and ($origenPaquete -ne ([Uri][string]$ListaOrigenes[0]).Authority)) { $viaO = " (por el origen alterno " + $origenPaquete + ")" }
    Guardar-Estado $e "ok" ("Actualizado de " + $act.version + " a " + $lanz.version + $viaO)
    Evento "reparacion" ("OTA kit: actualizado de " + $act.version + " a " + $lanz.version + " (serie " + $act.serie + " a " + $lanz.serie + ")" + $viaO)
    Ajustes-De-Version
    # se guardan solo los 2 respaldos mas recientes
    foreach ($old in @(Get-ChildItem -LiteralPath (Join-Path $Ota "respaldo") -Directory | Sort-Object LastWriteTime -Descending | Select-Object -Skip 2)) { Remove-Item -LiteralPath $old.FullName -Recurse -Force -ErrorAction SilentlyContinue }
  } catch {
    $msg = $_.Exception.Message
    Log ("FALLO al actualizar: " + $msg)
    $dj = Leer-Diario
    $revertido = $false
    if ($dj -and ($dj.estado -in @("aplicando", "aplicada"))) {
      try { Revertir $dj $msg; $revertido = $true } catch { Log ("NO SE PUDO REVERTIR: " + $_.Exception.Message) }
    }
    [void](Registrar-Fallo $e ([int]$lanz.serie) $msg)
    if ($revertido) {
      Guardar-Estado $e "revertida" ("Fallo " + $lanz.version + " (" + $msg + "); se volvio a " + $act.version)
      Evento "otro" ("OTA kit: fallo la actualizacion a " + $lanz.version + " (" + $msg + "); se volvio a la version " + $act.version + ". Relanzar: " + $script:UltimoRelanzar)
    } else {
      Guardar-Estado $e "fallo_sin_revertir" ("Fallo " + $lanz.version + " y no se pudo revertir solo: " + $msg)
      Evento "otro" ("OTA kit: fallo la actualizacion a " + $lanz.version + " y NO se pudo volver atras solo (" + $msg + "); hay que reinstalar el kit")
    }
  }
}
catch {
  Log ("ERROR inesperado del actualizador: " + $_.Exception.Message + " (linea " + $_.InvocationInfo.ScriptLineNumber + ")")
  try { Evento "otro" ("OTA kit: error inesperado del actualizador: " + $_.Exception.Message) } catch { $null = 1 }
  exit 1
}
finally {
  if ($script:Fuera -and $mutex) { try { $mutex.ReleaseMutex() } catch { $null = 1 } }
}
