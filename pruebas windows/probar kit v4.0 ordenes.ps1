# Prueba del RECEPTOR DE ORDENES FIRMADAS del kit v4.0 en Windows PowerShell 5.1 real (ejecutor de GitHub, administrador).
# Una llave de PRUEBA se genera aqui mismo (Node/WebCrypto, igual que la funcion de borde equipos-orden); la base se sustituye por un servidor simulado local (nada toca la base real ni ninguna PC de caja).
# Cada caso: se escribe la cola de ordenes, se corre "15 ordenes.ps1 -Prueba -UnaVez" (un sondeo), y se comprueba lo que la PC reporta y lo que quedo en su bitacora y en el disco.
$ErrorActionPreference = "Continue"
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$kit = (Get-ChildItem (Join-Path $aqui "..\kit pc caja") -Directory | Where-Object { $_.Name -like "v4.0*" } | Select-Object -First 1).FullName
$res = Join-Path $aqui "resultados"; New-Item -ItemType Directory -Force $res | Out-Null
$sal = Join-Path $res "prueba receptor de ordenes v4.0.txt"
$script:Fallos = 0; $script:Pasos = 0
function Dice($t) { $l = "{0:HH:mm:ss}  {1}" -f (Get-Date), $t; Write-Host $l; Add-Content -LiteralPath $sal -Value $l }
function Ok($cond, $texto) { $script:Pasos++; if ($cond) { Dice ("  OK    " + $texto) } else { $script:Fallos++; Dice ("  FALLO " + $texto) } }
function Info($texto) { Dice ("  info  " + $texto) }
Dice ("Windows PowerShell " + $PSVersionTable.PSVersion + " en " + [Environment]::OSVersion.VersionString + "; kit: " + $kit)
Dice ("Usuario: " + $env:USERNAME + "; administrador: " + ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))

# 0) el paquete: sintaxis en 5.1, solo ASCII, BOM y CRLF en los archivos nuevos, lista de archivos del instalador
$malos = 0
foreach ($f in Get-ChildItem $kit -Filter *.ps1) { $e = $null; $t = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$t, [ref]$e); if ($e.Count) { $malos++; Dice ("SINTAXIS " + $f.Name + ": " + $e[0].Message + " L" + $e[0].Extent.StartLineNumber) } }
Ok ($malos -eq 0) "0) Ningun script del kit v4.0 tiene errores de sintaxis en 5.1"
$lm = [IO.File]::ReadAllText((Join-Path $kit "LEEME v4.txt"), [Text.Encoding]::UTF8)
Ok (($lm -match "KIT v4\.0") -and ($lm -match "INSTALACION") -and ($lm -match "REVERSA") -and ($lm -match "LIMITES Y RIESGOS") -and ($lm -match "desactivadas")) "0) LEEME v4.txt explica cambios, instalacion, prueba, reversa y riesgos"
foreach ($n in @("funciones ordenes.ps1", "15 ordenes.ps1", "15b ordenes sesion.ps1", "orden clave publica.txt")) {
  $b = [IO.File]::ReadAllBytes((Join-Path $kit $n))
  $asc = (@($b | Where-Object { $_ -gt 127 }).Count -le 3)   # solo el BOM
  Ok ($asc -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF) ("0) " + $n + ": BOM y solo ASCII")
}
$v3 = [IO.File]::ReadAllText((Join-Path $kit "funciones v3.ps1"))
$lista = [regex]::Match($v3, '(?s)\$script:ArchivosKit = @\((.*?)\)\r?\nfunction Verificar-Paquete').Groups[1].Value
$nombres = [regex]::Matches($lista, '"([^"]+)"') | ForEach-Object { $_.Groups[1].Value }
$faltan = @($nombres | Where-Object { -not (Test-Path -LiteralPath (Join-Path $kit $_)) })
Ok (($faltan.Count -eq 0) -and ($nombres -contains "15 ordenes.ps1") -and ($nombres -contains "funciones ordenes.ps1") -and ($nombres -contains "15b ordenes sesion.ps1") -and ($nombres -contains "orden clave publica.txt")) ("0) la lista ArchivosKit del instalador trae el receptor y todos sus archivos existen (faltan: " + ($faltan -join ", ") + ")")

# 1) preparar: carpetas, identidad de prueba, llave de prueba y casos firmados por Node (igual que la funcion de borde)
$base = "C:\ordenes-prueba"; $ordDir = "$base\ordenes"; $srv = "$base\srv"; $datDir = "C:\PantallaCliente\datos"
foreach ($d in @($base, $ordDir, $srv, $datDir, "$base\gen")) { New-Item -ItemType Directory -Force $d | Out-Null }
$ident = "$base\equipo prueba.json"
function Poner-Identidad { [IO.File]::WriteAllText($ident, (ConvertTo-Json -InputObject ([ordered]@{ estacion = "caja-soda"; token = "tok-prueba"; pc = $env:COMPUTERNAME; enlazada = (Get-Date).ToString("s") })), (New-Object Text.UTF8Encoding($false))) }
Poner-Identidad
Push-Location (Join-Path $aqui "ordenes")
& node "firmar-casos.mjs" "$base\gen" "caja-soda" 2>&1 | ForEach-Object { Dice ("   node: " + $_) }
Pop-Location
Ok (Test-Path "$base\gen\casos.json") "1) Node genero las ordenes firmadas con la llave de prueba"
$manifiesto = [IO.File]::ReadAllText("$base\gen\casos.json", [Text.Encoding]::UTF8) | ConvertFrom-Json
$claveTxt = "$base\gen\clave.txt"
$recep = Join-Path $kit "15 ordenes.ps1"
$py = Start-Process -FilePath "python" -ArgumentList @(('"' + (Join-Path $aqui "ordenes\servidor-simulado.py") + '"'), "--dir", $srv, "--puerto", "8777", "--identidad", ('"' + $ident + '"')) -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 3
try { $r = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8777/rest/v1/rpc/equipo_ordenes_sondeo" -Headers @{ apikey = "x" } -ContentType "application/json" -Body '{"p_estacion":"caja-soda","p_token":"tok-prueba"}'; Ok ($r.ok -eq $true) "1) el servidor simulado responde" } catch { Ok $false ("1) el servidor simulado responde: " + $_.Exception.Message) }

# latido SIMULADO: responde a la senal "latido ya.txt" igual que el latido real (el latido real se prueba en la regresion del kit completo)
$simulado = "$base\latido simulado.ps1"
$linea1 = ('$f = "' + $ordDir + '\latido ya.txt"; $ack = "' + $datDir + '\latido ya ack.txt"; $ult = ""')
$linea2 = 'while ($true) { Start-Sleep -Milliseconds 400; try { $n = ([IO.File]::ReadAllText($f)).Trim(); if ($n -and $n -ne $ult) { $ult = $n; Set-Content -LiteralPath $ack -Value $n -Encoding ASCII } } catch { $null = 1 } }'
Set-Content -LiteralPath $simulado -Encoding ASCII -Value @($linea1, $linea2)
$lat = Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ('"' + $simulado + '"')) -PassThru -WindowStyle Hidden

function Correr-Receptor([string]$clave, [string]$carpetaOrdenes, [int]$seg = 150) {
  $o = "$base\receptor-salida.txt"; $e = "$base\receptor-error.txt"
  Remove-Item $o, $e -Force -ErrorAction SilentlyContinue
  $a = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ('"' + $recep + '"'), "-Prueba", "-UnaVez", "-UrlBase", "http://127.0.0.1:8777", "-CarpetaOrdenes", ('"' + $carpetaOrdenes + '"'), "-CarpetaDatos", ('"' + $datDir + '"'), "-ArchivoClave", ('"' + $clave + '"'), "-IdentidadPrueba", ('"' + $ident + '"'))
  $p = Start-Process -FilePath "powershell.exe" -ArgumentList $a -PassThru -WindowStyle Hidden -RedirectStandardOutput $o -RedirectStandardError $e
  $null = $p.Handle
  if (-not $p.WaitForExit($seg * 1000)) { try { & taskkill.exe /PID $p.Id /T /F | Out-Null } catch { $null = 1 }; Dice "   (el receptor paso del tiempo y se detuvo)" }
  foreach ($l in @(Get-Content $o -ErrorAction SilentlyContinue)) { Dice ("   | " + $l) }
  foreach ($l in @(Get-Content $e -ErrorAction SilentlyContinue)) { Dice ("   ! " + $l) }
}
function Resultados-De($id) {
  $f = "$srv\resultados.jsonl"; if (-not (Test-Path $f)) { return @() }
  return @(Get-Content $f -Encoding UTF8 | Where-Object { $_.Trim() } | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.orden -eq $id })
}
function Poner-Cola($num) { Copy-Item "$base\gen\caso-$num-cola.json" "$srv\cola.json" -Force; Copy-Item "$base\gen\caso-$num-scripts.json" "$srv\scripts.json" -Force }
function Estado-Archivo { return ([IO.File]::ReadAllText("$ordDir\estado.json", [Text.Encoding]::UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json) }

# 2) la PC con la llave PLACEHOLDER del kit (sin llave real): todo se rechaza (inerte)
Dice "2) Sin llave real en el kit la PC es inerte"
$inerte = "$base\ordenes-inerte"; New-Item -ItemType Directory -Force $inerte | Out-Null
Poner-Cola "01"
$idInerte = (ConvertFrom-Json ([IO.File]::ReadAllText("$srv\cola.json"))).id
Correr-Receptor (Join-Path $kit "orden clave publica.txt") $inerte 90
$ri = @(Resultados-De $idInerte)
Ok (($ri.Count -eq 1) -and ($ri[0].estado -eq "rechazada") -and ($ri[0].resultado -match "kid desconocido")) ("2) con la llave placeholder del kit una orden bien firmada se rechaza: " + $(if ($ri.Count) { $ri[0].estado + " / " + $ri[0].resultado } else { "sin resultado" }))
Ok (-not (Test-Path "C:\ordenes-prueba\marca1.txt")) "2) y no se ejecuto nada"
Remove-Item "$srv\resultados.jsonl" -Force -ErrorAction SilentlyContinue

# 3) los casos
$ordenInfo = @{}
foreach ($c in $manifiesto.casos) {
  Dice ("--- Caso " + $c.num + ": " + $c.nombre)
  Poner-Cola $c.num
  Remove-Item "$srv\hora_mas.txt" -Force -ErrorAction SilentlyContinue
  if ($c.hora_base_mas) { Set-Content "$srv\hora_mas.txt" -Value ([string]$c.hora_base_mas) -Encoding ASCII }
  if ($c.estado_con_tope) {
    $e = Estado-Archivo; $ahoraE = [int64][Math]::Floor(([DateTime]::UtcNow - (New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc))).TotalSeconds)
    $e.procesadas = @(1..60 | ForEach-Object { $ahoraE - 30 }); [IO.File]::WriteAllText("$ordDir\estado.json", (ConvertTo-Json -InputObject $e -Depth 4), (New-Object Text.UTF8Encoding($false)))
  }
  if ($c.revoca) { Poner-Identidad }
  if ($c.apagado_local) { Poner-Identidad; Set-Content "$ordDir\desactivadas" -Value "prueba" -Encoding ASCII }
  if ($c.estado_ilegible) { Set-Content "$ordDir\estado.json" -Value "{{{ basura" -Encoding ASCII; Set-Content "$ordDir\estado.json.bak" -Value "tampoco" -Encoding ASCII }
  if ($c.quitar_bloqueo) { $e = Estado-Archivo; $e.bloqueo_hasta = 0; [IO.File]::WriteAllText("$ordDir\estado.json", (ConvertTo-Json -InputObject $e -Depth 4), (New-Object Text.UTF8Encoding($false))) }
  if ($c.sin_red_resultado) { Set-Content "$srv\fallar_resultados.flag" -Value "x" -Encoding ASCII }
  $t0 = Get-Date
  Correr-Receptor $claveTxt $ordDir 150
  $seg = ((Get-Date) - $t0).TotalSeconds
  if ($c.estado_con_tope) { $e = Estado-Archivo; $e.procesadas = @(); [IO.File]::WriteAllText("$ordDir\estado.json", (ConvertTo-Json -InputObject $e -Depth 4), (New-Object Text.UTF8Encoding($false))) }
  $rs = @(Resultados-De $c.id)
  $registro = [IO.File]::ReadAllText("$ordDir\ordenes.log", [Text.Encoding]::UTF8)
  $texto = ""; if ($rs.Count) { $texto = [string]$rs[-1].resultado + " " + [string]$rs[-1].salida }
  if ($c.esperado -eq "ninguno" -and -not $c.apagado_local) {
    Ok ($rs.Count -eq $(if ($c.num -eq "10") { 1 } else { 0 })) ("caso " + $c.num + ": sin resultado nuevo (resultados para esta orden: " + $rs.Count + ")")
  } elseif ($c.esperado -eq "cualquiera") {
    Info ("caso " + $c.num + ": " + $(if ($rs.Count) { $rs[-1].estado + " / " + $rs[-1].resultado + " (captura letras: " + $rs[-1].captura_letras + ")" } else { "sin resultado" }))
    Ok ($rs.Count -eq 1) ("caso " + $c.num + ": la PC reporto UN resultado (cualquiera que sea)")
  } elseif ($c.apagado_local) {
    Ok ($rs.Count -eq 0 -and $registro -match "tiene las ordenes apagadas") "caso 24a: con el archivo desactivadas la orden valida no se ejecuta y queda anotado"
    Remove-Item "$ordDir\desactivadas" -Force
    Correr-Receptor $claveTxt $ordDir 150
    $rs = @(Resultados-De $c.id)
    Ok (($rs.Count -eq 1) -and ($rs[0].estado -eq "ejecutada")) ("caso 24b: al quitar el archivo la misma orden se ejecuta: " + $(if ($rs.Count) { $rs[-1].estado + " / " + $rs[-1].resultado } else { "sin resultado" }))
  } elseif ($c.sin_red_resultado) {
    $cola = "$ordDir\resultados pendientes.jsonl"
    Ok (($rs.Count -eq 0) -and (Test-Path $cola)) "caso 27a: sin red el resultado NO llego a la base y quedo en cola en disco"
    Remove-Item "$srv\fallar_resultados.flag" -Force
    Set-Content "$srv\cola.json" -Value "[]" -Encoding ASCII
    Correr-Receptor $claveTxt $ordDir 90
    $rs = @(Resultados-De $c.id)
    Ok (($rs.Count -eq 1) -and ($rs[0].estado -eq "ejecutada") -and -not (Test-Path $cola)) "caso 27b: al volver la red el resultado se reenvio y la cola quedo vacia"
  } else {
    $okEstado = ($rs.Count -ge 1) -and ($rs[-1].estado -eq $c.esperado)
    Ok $okEstado ("caso " + $c.num + ": estado " + $c.esperado + " (fue: " + $(if ($rs.Count) { $rs[-1].estado + " / " + $rs[-1].resultado } else { "sin resultado" }) + ")")
    if ($c.contiene) {
      $busca = $c.contiene
      Ok ($texto.Contains($busca)) ("caso " + $c.num + ": el resultado o la salida contienen '" + $c.contiene + "'")
    }
    if ($c.salida_contiene) { Ok (($rs.Count -ge 1) -and ([string]$rs[-1].salida).Contains($c.salida_contiene)) ("caso " + $c.num + ": la salida contiene '" + $c.salida_contiene + "'") }
    if ($c.max_seg) { Ok ($seg -lt $c.max_seg) ("caso " + $c.num + ": termino en " + [int]$seg + " s (menos de " + $c.max_seg + ")") }
  }
  if ($c.log_contiene) { Ok ($registro -match [regex]::Escape($c.log_contiene)) ("caso " + $c.num + ": la bitacora dice '" + $c.log_contiene + "'") }
  if ($c.marca1_lineas) { $m1 = @(Get-Content "C:\ordenes-prueba\marca1.txt" -ErrorAction SilentlyContinue).Count; Ok ($m1 -eq $c.marca1_lineas) ("caso " + $c.num + ": el script de la orden 1 corrio " + $m1 + " vez (no se repitio)") }
  if ($c.sin_marca2) { Ok (-not (Test-Path "C:\ordenes-prueba\marca2.txt")) "caso 11: el script distinto al firmado NO se ejecuto" }
  if ($c.num -eq "03") {
    $quedan = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like ("*" + $c.id + "*") })
    Ok ($quedan.Count -eq 0) "caso 03: no quedo el proceso del script lento"
    Ok (-not (Test-Path "C:\ordenes-prueba\marca3.txt")) "caso 03: el script lento no llego a su final"
    Ok (-not (Test-Path "$ordDir\trabajo\$($c.id).ps1")) "caso 03: el archivo temporal del script se borro"
  }
  if ($c.num -eq "01") {
    Ok (-not (Test-Path "$ordDir\trabajo\$($c.id).ps1")) "caso 01: el archivo temporal del script se borro al terminar"
    $e = Estado-Archivo; Ok ($e.ultimo -eq 1) ("caso 01: el contador aceptado quedo guardado en disco (ultimo=" + $e.ultimo + ")")
  }
  if ($c.revoca) {
    Ok (-not (Test-Path $ident) -and (Test-Path "$datDir\revocado.txt")) "caso 23: la identidad local se borro y quedo revocado.txt"
    Ok (($rs.Count -eq 1) -and ($rs[0].existe_identidad -eq $true)) "caso 23: el resultado llego a la base ANTES de borrar la clave local (la base borra la credencial al recibirlo)"
    $n1 = @(Get-Content "$srv\peticiones.log" -ErrorAction SilentlyContinue).Count
    Correr-Receptor $claveTxt $ordDir 60
    $n2 = @(Get-Content "$srv\peticiones.log" -ErrorAction SilentlyContinue).Count
    Ok ($n1 -eq $n2) "caso 23b: sin identidad el receptor ya no sondea (peticiones antes y despues: $n1 / $n2)"
    Remove-Item "$datDir\revocado.txt" -Force -ErrorAction SilentlyContinue
  }
}
Remove-Item "$srv\hora_mas.txt" -Force -ErrorAction SilentlyContinue

# 4) la bitacora local registra cada decision
$registro = [IO.File]::ReadAllText("$ordDir\ordenes.log", [Text.Encoding]::UTF8)
Ok ($registro -match "ACEPTADA" -and $registro -match "RECHAZADA" -and $registro -match "firma invalida" -and $registro -match "vencida" -and $registro -match "otra estacion" -and $registro -match "contador" -and $registro -match "nonce repetido" -and $registro -match "sha256" -and $registro -match "accion fuera de la lista") "4) la bitacora local tiene aceptadas y rechazadas con su motivo (firma, vencida, estacion, contador, nonce, sha256, accion)"
Ok ($registro -notmatch "tok-prueba") "4) la bitacora no guarda la clave de la estacion"
Dice "--- bitacora local (ordenes.log) ---"; foreach ($l in @(Get-Content "$ordDir\ordenes.log" -Tail 80 -Encoding UTF8)) { Dice ("    " + $l) }
Copy-Item "$ordDir\ordenes.log" (Join-Path $res "ordenes bitacora.log") -Force -ErrorAction SilentlyContinue
Copy-Item "$srv\peticiones.log" (Join-Path $res "peticiones simuladas.log") -Force -ErrorAction SilentlyContinue
Copy-Item "$srv\resultados.jsonl" (Join-Path $res "resultados simulados.jsonl") -Force -ErrorAction SilentlyContinue
Copy-Item "$base\gen\casos.json" (Join-Path $res "casos firmados.json") -Force -ErrorAction SilentlyContinue

# 5) el sondeo: una consulta por vuelta, sin escribir nada si no hay ordenes
$peticiones = @(Get-Content "$srv\peticiones.log" | Where-Object { $_ -match "equipo_ordenes_sondeo" }).Count
Ok ($peticiones -gt 20) ("5) el receptor sondea con equipo_ordenes_sondeo (" + $peticiones + " consultas en la prueba)")

try { Stop-Process -Id $py.Id -Force -ErrorAction SilentlyContinue; Stop-Process -Id $lat.Id -Force -ErrorAction SilentlyContinue } catch { $null = 1 }
Dice ("RESULTADO: " + ($script:Pasos - $script:Fallos) + " de " + $script:Pasos + " comprobaciones correctas; fallos: " + $script:Fallos)
if ($script:Fallos -gt 0) { exit 1 }
