# Prueba del CAMINO REAL DE ACTUALIZACION EN EL AIRE (OTA) del kit v4.0 en Windows PowerShell 5.1 real (ejecutor de GitHub, administrador).
# Regla de Emil: todo se instala y se actualiza en el aire; la instalacion manual solo es para una PC sin kit.
# Aqui una PC con el kit v3.9 (o v3.8) YA INSTALADO con su instalador real (tareas programadas reales del actualizador) recibe el paquete v4.0 por el actualizador OTA
# (como SYSTEM, con manifiesto y llave OTA de PRUEBA) y se comprueba, sin ningun paso manual:
#   - que el actualizador viejo solo copia archivos (limite conocido) y que la SIGUIENTE corrida de la tarea REAL del actualizador (sin parametros, ya con el codigo nuevo) deja
#     registradas las tareas de ordenes, la carpeta ordenes con sus permisos y la llave publica entregada por el aire, y arranca el receptor;
#   - que el receptor responde a una orden firmada de prueba usando ESA llave y rechaza una de firma invalida;
#   - que es idempotente, que se autorrepara, que el paso corre tambien dentro de Aplicar (antes de relanzar), que un fallo del paso no rompe la actualizacion,
#     que un paquete sin receptor se rechaza y que si algo falla la PC vuelve a como estaba.
# No toca la base real (el archivo hosts apunta la base y los origenes OTA a 127.0.0.1 durante la prueba), ni ninguna PC de caja.
param([string]$Base = "3.9")
$ErrorActionPreference = "Continue"
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = (Resolve-Path (Join-Path $aqui "..")).Path
$kits = Join-Path $repo "kit pc caja"
$kit40 = (Get-ChildItem -LiteralPath $kits -Directory | Where-Object { $_.Name -like "v4.0*" } | Select-Object -First 1).FullName
$kitBase = (Get-ChildItem -LiteralPath $kits -Directory | Where-Object { $_.Name -like ("v" + $Base + "*") } | Select-Object -First 1).FullName
$llavePriv = Join-Path $repo "ota-kit\pruebas\llave-prueba-NO-USAR-EN-PRODUCCION.txt"
$llavePub = Join-Path $repo "ota-kit\pruebas\llave-prueba.xml"
$empaquetar = Join-Path $repo "ota-kit\empaquetar_v40.py"
$crear = Join-Path $repo "ota-kit\crear_lanzamiento.py"
$res = Join-Path $aqui "resultados"; New-Item -ItemType Directory -Force $res | Out-Null
$sal = Join-Path $res ("prueba ota v4.0 desde v" + $Base + ".txt")
$env:PATH = $env:PATH + ";C:\Program Files\Git\usr\bin"
$script:Fallos = 0; $script:Pasos = 0
function Dice($t) { $l = "{0:HH:mm:ss}  {1}" -f (Get-Date), $t; Write-Host $l; Add-Content -LiteralPath $sal -Value $l }
function Ok($cond, $texto) { $script:Pasos++; if ($cond) { Dice ("  OK    " + $texto) } else { $script:Fallos++; Dice ("  FALLO " + $texto) } }
function Info($texto) { Dice ("  info  " + $texto) }
Dice ("Windows PowerShell " + $PSVersionTable.PSVersion + " en " + [Environment]::OSVersion.VersionString)
Dice ("Base instalada: " + $kitBase + "; paquete OTA: " + $kit40)
Dice ("python: " + ((& python --version 2>&1) -join " ") + "; node: " + ((& node --version 2>&1) -join " ") + "; openssl: " + ((& openssl version 2>&1) -join " "))
if ((-not $kitBase) -or (-not $kit40)) { Dice "FALTA una carpeta de kit"; exit 1 }

$C = "C:\PantallaCliente"; $ordDir = "$C\ordenes"; $datDir = "$C\datos"; $W = "C:\ordenes-prueba"
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$TN = "La Bomba Kit - Ordenes"; $TS = "La Bomba Kit - Orden en sesion"; $TA = "La Bomba Kit - Actualizador"; $TR = "La Bomba Kit - Relanzar"; $TP = "\La Bomba\"
if (Test-Path $W) { Remove-Item $W -Recurse -Force -ErrorAction SilentlyContinue }
New-Item -ItemType Directory -Force $W | Out-Null

# ---------- utilidades ----------
function Tarea($n) { return (Get-ScheduledTask -TaskName $n -TaskPath $TP -ErrorAction SilentlyContinue) }
function Receptores { return @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { ([string]$_.CommandLine -like "*15 ordenes.ps1*") -and ([string]$_.CommandLine -notlike "*-Prueba*") }) }
function Matar-Kit {
  foreach ($p in @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)) {
    if ($p.ProcessId -eq $PID) { continue }
    if (($p.Name -in @("powershell.exe", "conhost.exe")) -and ([string]$p.CommandLine -like "*PantallaCliente*")) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  }
}
function Esperar-Tarea($nombre, $ruta, $segundos) {
  Start-Sleep -Seconds 3
  $t = 3
  while ($t -lt $segundos) { $st = (Get-ScheduledTask -TaskName $nombre -TaskPath $ruta -ErrorAction SilentlyContinue).State; if ($st -ne "Running") { break }; Start-Sleep -Seconds 2; $t += 2 }
  return $t
}
function Como-Sistema($nombre, $linea, $segundos = 420) {
  # Corre una linea de comandos como SYSTEM con una tarea programada de un solo uso; devuelve el codigo de salida y vuelca la salida a la bitacora.
  $o = "$W\salida-$nombre.txt"; Remove-Item $o -Force -ErrorAction SilentlyContinue
  $acc = New-ScheduledTaskAction -Execute "cmd.exe" -Argument ('/c "' + $linea + ' > "' + $o + '" 2>&1"')
  $pri = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $nombre -Action $acc -Principal $pri -Force | Out-Null
  Start-ScheduledTask -TaskName $nombre
  $t = Esperar-Tarea $nombre "\" $segundos
  $cod = (Get-ScheduledTaskInfo -TaskName $nombre).LastTaskResult
  Unregister-ScheduledTask -TaskName $nombre -Confirm:$false -ErrorAction SilentlyContinue
  if (Test-Path $o) { foreach ($x in @(Get-Content $o -Encoding UTF8 -ErrorAction SilentlyContinue)) { if ($x.Trim()) { Dice ("      | " + $x.Trim()) } } }
  Dice ("      (termino tras ~" + $t + " s, codigo " + $cod + ")")
  return $cod
}
function Actualizar($nombre, $manifiesto, $espera = 40, $extra = "") {
  # El actualizador que HAYA en la PC (el viejo o el nuevo), como SYSTEM, en modo de pruebas (manifiesto y llave OTA de prueba)
  $l = '"' + $ps + '" -NoProfile -ExecutionPolicy Bypass -File "' + $C + '\20 actualizador.ps1" -Raiz "' + $C + '" -Prueba -Manifiesto "' + $manifiesto + '" -LlavePublica "' + $llavePub + '" -Estacion caja-soda -EsperaSaludSeg ' + $espera + ' -Ahora' + $extra
  return (Como-Sistema $nombre $l)
}
function Tarea-Real-Actualizador {
  # LA tarea programada de verdad ("La Bomba Kit - Actualizador"), sin parametros: asi corre cada noche en las PC (los origenes OTA reales apuntan a 127.0.0.1 por el archivo hosts)
  Start-ScheduledTask -TaskName $TA -TaskPath $TP
  $t = Esperar-Tarea $TA $TP 300
  $cod = (Get-ScheduledTaskInfo -TaskName $TA -TaskPath $TP).LastTaskResult
  Dice ("      (la tarea real del actualizador termino tras ~" + $t + " s, codigo " + $cod + ")")
  return $cod
}
function Version-De { try { return ([regex]::Match([IO.File]::ReadAllText("$C\config.ps1"), '\$VersionKit\s*=\s*"([^"]+)"').Groups[1].Value) } catch { return "?" } }
function Log-Act { if (Test-Path "$C\ota\actualizador.log") { return [IO.File]::ReadAllText("$C\ota\actualizador.log", [Text.Encoding]::UTF8) } else { return "" } }
function Cola-Eventos {
  $f = "$datDir\eventos pendientes.jsonl"
  for ($i = 0; $i -lt 5; $i++) { try { if (Test-Path $f) { return ((Get-Content $f -Encoding UTF8 -ErrorAction Stop) -join "`n") } else { return "" } } catch { Start-Sleep -Milliseconds 500 } }
  return ""
}
function Estado-Ota { try { return (Get-Content "$C\ota\estado.json" -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null } }
function Diario-Ota { try { return (Get-Content "$C\ota\diario.json" -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null } }
function Instantanea {
  $h = @{}
  foreach ($f in @(Get-ChildItem -LiteralPath $C -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in ".ps1", ".bat", ".txt" -and $_.Name -notlike "*.ota-nuevo" })) { $h[$f.Name] = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash }
  return $h
}
function Igual-Instantanea($a, $b) {
  if ($a.Count -ne $b.Count) { return $false }
  foreach ($k in $a.Keys) { if ((-not $b.ContainsKey($k)) -or ($a[$k] -ne $b[$k])) { return $false } }
  return $true
}
function Xml-Tarea($n) { try { return ((Export-ScheduledTask -TaskName $n -TaskPath $TP) -replace '<Date>[^<]*</Date>', '' -replace '<StartBoundary>[^<]*</StartBoundary>', '') } catch { return "" } }
function Parse-Ok($carpeta) {
  $malos = 0
  foreach ($f in Get-ChildItem -LiteralPath $carpeta -Filter *.ps1) { $e = $null; $tk = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$tk, [ref]$e); if ($e.Count) { $malos++; Dice ("SINTAXIS " + $f.Name + ": " + $e[0].Message + " (linea " + $e[0].Extent.StartLineNumber + ")") } }
  return $malos
}
function Variante($nombre, $version, $serie, $modo = "normal") {
  # Copia del kit v4.0 con otra version y serie (un "v4.1" de mentira) y, si se pide, con un defecto: latido-roto, asegurar-roto
  $d = "$W\kit-$nombre"; if (Test-Path $d) { Remove-Item $d -Recurse -Force }
  New-Item -ItemType Directory -Force $d | Out-Null
  foreach ($f in @(Get-ChildItem -LiteralPath $kit40 -File | Where-Object { $_.Extension -in ".ps1", ".bat", ".txt" })) { Copy-Item -LiteralPath $f.FullName -Destination $d }
  $u8 = New-Object Text.UTF8Encoding($true)
  $cfg = [IO.File]::ReadAllText("$d\config.ps1", [Text.Encoding]::UTF8)
  [IO.File]::WriteAllText("$d\config.ps1", ([regex]::Replace($cfg, '(\$VersionKit\s*=\s*")[^"]+(")', ('${1}' + $version + '${2}'))), $u8)
  $os = [IO.File]::ReadAllText("$d\ota serie.ps1", [Text.Encoding]::UTF8)
  [IO.File]::WriteAllText("$d\ota serie.ps1", ([regex]::Replace($os, '(\$OtaSerie\s*=\s*)\d+', ('${1}' + $serie))), $u8)
  if ($modo -eq "latido-roto") { [IO.File]::WriteAllText("$d\11 latido.ps1", "Start-Sleep 300`r`n", $u8) }
  if ($modo -eq "asegurar-marca") {
    # el 23 de esta version es DISTINTO del instalado: si su marca aparece en la bitacora, corrio el codigo recien copiado
    $a23 = [IO.File]::ReadAllText("$d\27 asegurar ordenes.ps1", [Text.Encoding]::UTF8)
    $a23 = $a23.Replace('if ($hayProblemas) {', 'Write-Output "CAMBIO: marca del 23 nuevo (codigo recien copiado)"' + "`r`n" + 'if ($hayProblemas) {')
    [IO.File]::WriteAllText("$d\27 asegurar ordenes.ps1", $a23, $u8)
  }
  if ($modo -eq "asegurar-roto") { [IO.File]::WriteAllText("$d\27 asegurar ordenes.ps1", "Write-Output 'PROBLEMA: falla simulada de la prueba'`r`nthrow 'falla simulada de la prueba'`r`n", $u8) }
  return $d
}
function Paquete($carpetaKit, $nombre, $estaciones = "caja-soda") {
  # Empaqueta con el script REAL de empaquetado (llave publica de ordenes de PRUEBA dentro; manifiesto firmado con la llave OTA de PRUEBA)
  $srv = "$W\srv-$nombre"; if (Test-Path $srv) { Remove-Item $srv -Recurse -Force }
  $o = & python $empaquetar --kit $carpetaKit --linea-clave-archivo "$gen\clave.txt" --prueba --llave $llavePriv --salida $srv --estaciones $estaciones --relativa 2>&1
  Dice ("   empaquetar: " + (($o | ForEach-Object { [string]$_ }) -join " | "))
  return $srv
}
function Tiene-Escritura-Usuarios($ruta) {
  $mascara = 0x2 -bor 0x4 -bor 0x40 -bor 0x10000 -bor 0x40000 -bor 0x80000
  foreach ($r in (Get-Acl -LiteralPath $ruta).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
    if ($r.AccessControlType -ne "Allow") { continue }
    if ($r.IdentityReference.Value -notin @("S-1-5-32-545", "S-1-1-0", "S-1-5-11")) { continue }
    if (([int]$r.FileSystemRights -band $mascara) -ne 0) { return $true }
  }
  return $false
}

# ---------- cuenta normal (la cajera) para comprobar permisos ----------
$clave = "Kp-2026-xZ9!q"
$r = net user cajaprueba $clave /add 2>&1; Dice ("cuenta normal de prueba: " + ($r -join " "))
function Como-Normal($nombre, $comando, $segundos) {
  $o = "C:\Windows\Temp\salida-$nombre.txt"; Remove-Item $o -Force -ErrorAction SilentlyContinue
  $bat = "C:\Windows\Temp\corre-$nombre.cmd"
  Set-Content -LiteralPath $bat -Value ('@echo off' + "`r`n(" + $comando + ') > "' + $o + '" 2>&1')
  icacls.exe $bat /grant "cajaprueba:(RX)" 2>&1 | Out-Null
  icacls.exe C:\Windows\Temp /grant "cajaprueba:(OI)(CI)M" 2>&1 | Out-Null
  Set-Service seclogon -StartupType Manual -ErrorAction SilentlyContinue; Start-Service seclogon -ErrorAction SilentlyContinue
  $cred = New-Object System.Management.Automation.PSCredential(($env:COMPUTERNAME + "\cajaprueba"), (ConvertTo-SecureString $clave -AsPlainText -Force))
  try { $pr = Start-Process -FilePath "cmd.exe" -ArgumentList ('/c "' + $bat + '"') -Credential $cred -WorkingDirectory "C:\Windows\Temp" -LoadUserProfile -WindowStyle Hidden -PassThru -ErrorAction Stop }
  catch { Dice ("   NO SE PUDO LANZAR COMO CUENTA NORMAL: " + $_.Exception.Message); return "" }
  if (-not $pr.WaitForExit($segundos * 1000)) { Dice "   (la cuenta normal sigue corriendo; se cierra)"; Stop-Process -Id $pr.Id -Force -ErrorAction SilentlyContinue }
  if (Test-Path $o) { return ((Get-Content $o -ErrorAction SilentlyContinue) -join " ") } else { return "" }
}

# ---------- red de seguridad: la base real y los origenes OTA reales apuntan a esta misma PC (nada escucha), asi que NADA de esta prueba sale a internet ----------
$hostsRuta = "$env:SystemRoot\System32\drivers\etc\hosts"; $hostsOrig = [IO.File]::ReadAllBytes($hostsRuta)
Add-Content -LiteralPath $hostsRuta -Value "`r`n127.0.0.1 dwlbcbtwdungyrykgahm.supabase.co`r`n127.0.0.1 www.dmalabomba.com`r`n127.0.0.1 dma-sitio.pages.dev`r`n127.0.0.1 facturacion.dmalabomba.com`r`n127.0.0.1 pagos.dmalabomba.com" -Encoding ASCII
Dice "hosts: la base real y los origenes OTA reales quedan apuntando a 127.0.0.1 durante la prueba"
$py = $null
try {

# ---------- 0) el paquete v4.0 ----------
Dice "0) El paquete v4.0"
Ok ((Parse-Ok $kit40) -eq 0) "0) Ningun script del kit v4.0 tiene errores de sintaxis en 5.1"
$act40 = [IO.File]::ReadAllText("$kit40\20 actualizador.ps1", [Text.Encoding]::UTF8)
Ok (($act40 -match 'Asegurar-Ordenes') -and ($act40 -match '\$VersionActualizador\s*=\s*3')) "0) el actualizador v4.0 trae el paso de asegurar el receptor (VersionActualizador 3)"
Ok (Test-Path "$kit40\27 asegurar ordenes.ps1") "0) existe 27 asegurar ordenes.ps1"
$gen = "$W\gen"
$env:CLAVES_JWK = "$W\claves-jwk.json"; $env:VIGENCIA_S = "800"
Push-Location (Join-Path $aqui "ordenes"); & node "firmar-casos.mjs" $gen "caja-soda" 2>&1 | ForEach-Object { Dice ("   node: " + $_) }; Pop-Location
Ok (Test-Path "$gen\clave.txt") "0) Node genero la llave de PRUEBA de ordenes (su linea kid:blob viajara DENTRO del paquete OTA)"
$lineaClave = (@(Get-Content "$gen\clave.txt" -Encoding UTF8 | Where-Object { $_.Trim() -and -not $_.StartsWith("#") }))[0].Trim()

# ---------- 1) la PC con la version anterior, instalada con su instalador real ----------
Dice ("1) PC con el kit v" + $Base + " instalada (instalador real y tareas programadas reales del actualizador)")
Matar-Kit
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $kitBase "1 crear accesos y arranque automatico.ps1") -Silencioso 2>&1 | ForEach-Object { Dice ("   paso1: " + $_) }
# lo mismo que hace el paso 20 de "instalar todo.ps1" de la base: registrar las tareas OTA con la funcion de la base
Set-Content -LiteralPath "$W\registrar-ota.ps1" -Value ('. "' + $C + '\config.ps1"' + "`r`n" + '. "' + $C + '\funciones.ps1"' + "`r`n" + '. "' + $C + '\funciones v3.ps1"' + "`r`n" + 'Write-Output (Registrar-Tareas-OTA)') -Encoding ASCII
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$W\registrar-ota.ps1" 2>&1 | ForEach-Object { Dice ("   tareas OTA: " + $_) }
[IO.File]::WriteAllText("$datDir\equipo.json", (ConvertTo-Json -InputObject ([ordered]@{ estacion = "caja-soda"; token = "tok-prueba"; pc = $env:COMPUTERNAME })), (New-Object Text.UTF8Encoding($false)))
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$C\20 actualizador.ps1" -SoloComprobar -Ahora 2>&1 | Out-Null
$verBase = Version-De
Ok ($verBase -like ($Base + "*")) ("1) la PC quedo con la version " + $verBase)
Ok ((Tarea $TA) -and (Tarea $TR)) "1) estan las tareas reales del actualizador y del relanzador"
Ok ((-not (Tarea $TN)) -and (-not (Tarea $TS)) -and (-not (Test-Path "$C\15 ordenes.ps1")) -and (-not (Test-Path $ordDir)) -and (-not (Test-Path "$C\orden clave publica.txt"))) "1) la PC no tiene nada del receptor de ordenes (como las PC de hoy)"
$snapBase = Instantanea
$xmlAct0 = Xml-Tarea $TA; $xmlRel0 = Xml-Tarea $TR
$hashEquipo = (Get-FileHash "$datDir\equipo.json").Hash
Ok ($xmlAct0.Length -gt 200) "1) se guardo la definicion de la tarea del actualizador para compararla al final"

# ---------- 2) paquete que no arranca: la PC vuelve a como estaba (vuelta atras desde la version vieja) ----------
Dice "2) Paquete v4.0 con el latido roto: el actualizador viejo debe volver a la version anterior sin dejar nada del receptor"
$kRoto = Variante "roto" "4.0 prueba latido roto" 40 "latido-roto"
$srvRoto = Paquete $kRoto "roto"
Ok (Test-Path "$srvRoto\manifiesto.json") "2) se armo el paquete con el script de empaquetado"
$cod = Actualizar "PruebaOtaRoto" "$srvRoto\manifiesto.json" 20
Ok ((Version-De) -eq $verBase) ("2) la PC volvio a la version " + $verBase + " (es: " + (Version-De) + ")")
Ok (Igual-Instantanea $snapBase (Instantanea)) "2) los archivos del kit quedaron IGUALES a los de antes (huella por huella)"
Ok ((-not (Tarea $TN)) -and (-not (Tarea $TS)) -and (-not (Test-Path "$C\15 ordenes.ps1"))) "2) sin tareas ni archivos del receptor"
$st = Estado-Ota
Ok ($st -and $st.ultimo_resultado -eq "revertida") ("2) el estado dice revertida (es: " + $st.ultimo_resultado + ")")
Ok ((Cola-Eventos) -match "otro.*OTA kit: fallo la actualizacion a 4\.0 prueba latido roto") "2) quedo el aviso para el panel"
Ok ((Xml-Tarea $TA) -eq $xmlAct0) "2) la tarea del actualizador no cambio"
Matar-Kit
Remove-Item "$datDir\eventos pendientes.jsonl" -Force -ErrorAction SilentlyContinue
$estRoto = Estado-Ota
# la serie 40 quedo anotada como fallida: se limpia para poder probar el camino feliz sin esperar 1 hora
$fe = "$C\ota\estado.json"
if (Test-Path $fe) { $o = Get-Content $fe -Raw -Encoding UTF8 | ConvertFrom-Json; $o.fallidas = @(); [IO.File]::WriteAllText($fe, ($o | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding($false))) }

# ---------- 3) el paquete v4.0 bueno: lo aplica el actualizador viejo ----------
Dice ("3) Paquete v4.0 bueno: lo aplica el actualizador de la v" + $Base + " (SYSTEM)")
$srv40 = Paquete $kit40 "v40"
Ok (Test-Path "$srv40\paquetes\kit-40.zip") "3) paquete armado con el script de empaquetado (zip + manifiesto firmado)"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$za = [IO.Compression.ZipFile]::OpenRead("$srv40\paquetes\kit-40.zip"); $enZip = @($za.Entries | ForEach-Object { $_.FullName }); $za.Dispose()
Ok (($enZip -contains "orden clave publica.txt") -and ($enZip -contains "27 asegurar ordenes.ps1") -and ($enZip -contains "15 ordenes.ps1")) ("3) el zip trae el receptor, el paso de asegurar y la llave publica de ordenes (" + $enZip.Count + " archivos)")
$cod = Actualizar "PruebaOtaV40" "$srv40\manifiesto.json" 60
Ok ($cod -eq 0) ("3) el actualizador termino sin error (codigo " + $cod + ")")
Ok ((Version-De) -like "4.0 receptor*") ("3) la PC quedo en la version 4.0 (es: " + (Version-De) + ")")
foreach ($n in @("15 ordenes.ps1", "15b ordenes sesion.ps1", "funciones ordenes.ps1", "27 asegurar ordenes.ps1", "orden clave publica.txt")) { Ok (Test-Path -LiteralPath (Join-Path $C $n)) ("3) el aire entrego " + $n) }
$claveEnPc = (@(Get-Content "$C\orden clave publica.txt" -Encoding UTF8 | Where-Object { $_.Trim() -and -not $_.StartsWith("#") })) -join "|"
Ok ($claveEnPc -ceq $lineaClave) "3) la llave publica de ordenes que llego por el aire es la del paquete (una sola linea kid:blob)"
$dj = Diario-Ota; $st = Estado-Ota
Ok (($dj.estado -eq "confirmada") -and ($st.ultimo_resultado -eq "ok")) ("3) el diario quedo confirmado y el estado ok (" + $dj.estado + " / " + $st.ultimo_resultado + ")")
Ok ((Get-Content "$datDir\latido.txt" -Tail 40 -ErrorAction SilentlyContinue | Out-String) -match "Latido iniciado\. Kit 4\.0 receptor") "3) el latido REAL de la v4.0 arranco tras la actualizacion"
Ok ((-not (Tarea $TN)) -and (-not (Tarea $TS))) "3) LIMITE CONOCIDO: el actualizador viejo solo copia archivos; todavia no hay tareas de ordenes (las registra la siguiente corrida, ya con el codigo nuevo)"
Ok ((Xml-Tarea $TA) -eq $xmlAct0) "3) la tarea del actualizador no cambio"
Ok ((Get-FileHash "$datDir\equipo.json").Hash -eq $hashEquipo) "3) la identidad de la PC (datos\equipo.json) se conservo byte por byte"
Ok (@(Receptores).Count -eq 0) "3) todavia no hay receptor corriendo"
Ok ((Get-Content "$C\20 actualizador.ps1" -Raw) -match 'VersionActualizador\s*=\s*3') "3) el actualizador que quedo en la PC es el nuevo (version 3)"
Matar-Kit   # (solo para que el latido de prueba no se lleve la cola de eventos mientras se comprueba)

# ---------- 4) siguiente corrida de la tarea REAL: asegura el receptor ----------
Dice "4) Siguiente corrida de la tarea REAL del actualizador (sin parametros, ya con el codigo nuevo)"
Remove-Item "$datDir\eventos pendientes.jsonl" -Force -ErrorAction SilentlyContinue
$cod = Tarea-Real-Actualizador
foreach ($x in @((Log-Act) -split "`r?`n" | Where-Object { $_ -match "Ordenes" } | Select-Object -Last 4)) { Dice ("      log: " + $x) }
Ok ($cod -eq 0) ("4) la tarea real termino bien (codigo " + $cod + ")")
$objO = Tarea $TN; $objS = Tarea $TS
Ok (($null -ne $objO) -and ($objO.Principal.UserId -match "SYSTEM") -and ($objO.Principal.RunLevel -eq "Highest")) "4) quedo registrada la tarea 'Ordenes' como SYSTEM con privilegios maximos"
Ok (($null -ne $objO) -and (@($objO.Triggers | Where-Object { $_ }).Count -eq 2) -and ($objO.Settings.MultipleInstances -eq "IgnoreNew")) "4) arranca con Windows, se repite cada 5 min y nunca corre dos copias"
Ok (($null -ne $objS) -and ([string]$objS.Principal.GroupId -match "Users|S-1-5-32-545") -and ($objS.Principal.RunLevel -eq "Limited") -and (@($objS.Triggers | Where-Object { $_ }).Count -eq 0)) "4) quedo registrada la tarea 'Orden en sesion' (grupo Usuarios, sin privilegios, sin horario)"
Ok (Test-Path $ordDir) "4) existe la carpeta ordenes"
Ok (-not (Tiene-Escritura-Usuarios $ordDir)) "4) la carpeta ordenes no es escribible por el grupo Usuarios"
$t = 0; while (-not (Test-Path "$ordDir\ordenes.log") -and $t -lt 60) { Start-Sleep -Seconds 2; $t += 2 }
Start-Sleep -Seconds 4
Ok (@(Receptores).Count -eq 1) ("4) hay UN receptor corriendo (" + @(Receptores).Count + ")")
$lg = ""; if (Test-Path "$ordDir\ordenes.log") { $lg = [IO.File]::ReadAllText("$ordDir\ordenes.log", [Text.Encoding]::UTF8) }
Ok (($lg -match "Receptor iniciado") -and ($lg -match "privilegios de administrador: True")) "4) el receptor arranco como SYSTEM y dejo su bitacora"
$la = Log-Act
Ok ($la -match "Ordenes \(corrida\) CAMBIO: tareas programadas registradas") "4) la bitacora del actualizador deja constancia de lo que hizo"
Ok ((Cola-Eventos) -match "reparacion.*receptor de ordenes asegurado") "4) quedo el evento para el panel"
Ok ((Xml-Tarea $TA) -eq $xmlAct0) "4) la tarea del actualizador sigue igual (el paso no toca lo existente)"
Ok ((Xml-Tarea $TR) -eq $xmlRel0) "4) la tarea del relanzador sigue igual"
$permiso = Como-Normal "perm" ('(echo x > "' + $ordDir + '\estado.json") && echo ESCRIBE-ESTADO-SI || echo ESCRIBE-ESTADO-NO & (echo x > "' + $ordDir + '\desactivadas") && echo CREA-DESACTIVADAS-SI || echo CREA-DESACTIVADAS-NO & (echo x >> "' + $C + '\orden clave publica.txt") && echo ESCRIBE-LLAVE-SI || echo ESCRIBE-LLAVE-NO & (echo x > "' + $datDir + '\prueba-normal.txt") && echo ESCRIBE-DATOS-SI || echo ESCRIBE-DATOS-NO') 60
Ok (($permiso -match "ESCRIBE-ESTADO-NO") -and ($permiso -match "CREA-DESACTIVADAS-NO") -and ($permiso -match "ESCRIBE-LLAVE-NO") -and ($permiso -match "ESCRIBE-DATOS-SI")) ("4) la cuenta de la caja NO puede tocar ordenes ni la llave y SI escribe en datos (" + $permiso + ")")
Remove-Item "$datDir\prueba-normal.txt" -Force -ErrorAction SilentlyContinue

# ---------- 5) segunda corrida: idempotente ----------
Dice "5) Otra corrida de la tarea real: todo en orden, no cambia nada"
$xO = Xml-Tarea $TN; $xS = Xml-Tarea $TS; $pidRec = (Receptores | Select-Object -First 1).ProcessId
Remove-Item "$datDir\eventos pendientes.jsonl" -Force -ErrorAction SilentlyContinue
$cod = Tarea-Real-Actualizador
$ultimas = ((Log-Act) -split "`r?`n" | Where-Object { $_ -match "Ordenes \(corrida\)" } | Select-Object -Last 1)
Ok ($ultimas -match "receptor de ordenes en orden, sin cambios") ("5) la bitacora dice 'sin cambios' (" + $ultimas + ")")
Ok (((Xml-Tarea $TN) -eq $xO) -and ((Xml-Tarea $TS) -eq $xS)) "5) las tareas quedaron identicas"
Ok ((@(Receptores).Count -eq 1) -and ((Receptores | Select-Object -First 1).ProcessId -eq $pidRec)) "5) sigue el mismo receptor, sin una segunda copia"
Ok ((Cola-Eventos) -notmatch "receptor de ordenes") "5) no se avisa al panel de nada (no hubo cambios)"

# ---------- 6) el receptor responde a una orden firmada, con la llave que llego por el aire ----------
Dice "6) El receptor responde a ordenes firmadas con la llave entregada por el OTA"
Disable-ScheduledTask -TaskName $TN -TaskPath $TP | Out-Null
Stop-ScheduledTask -TaskName $TN -TaskPath $TP -ErrorAction SilentlyContinue
foreach ($p in @(Receptores)) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
$gen2 = "$W\gen2"; $env:VIGENCIA_S = "800"
Push-Location (Join-Path $aqui "ordenes"); & node "firmar-casos.mjs" $gen2 "caja-soda" 2>&1 | ForEach-Object { Dice ("   node: " + $_) }; Pop-Location
Ok ((@(Get-Content "$gen2\clave.txt" -Encoding UTF8 | Where-Object { $_.Trim() -and -not $_.StartsWith("#") }))[0].Trim() -ceq $lineaClave) "6) las ordenes nuevas estan firmadas por la MISMA llave cuya parte publica viajo en el paquete"
$srvSim = "$W\srvsim"; New-Item -ItemType Directory -Force $srvSim | Out-Null
$ident = "$W\equipo prueba.json"
[IO.File]::WriteAllText($ident, (ConvertTo-Json -InputObject ([ordered]@{ estacion = "caja-soda"; token = "tok-prueba"; pc = $env:COMPUTERNAME })), (New-Object Text.UTF8Encoding($false)))
$c1 = [IO.File]::ReadAllText("$gen2\caso-01-cola.json", [Text.Encoding]::UTF8) | ConvertFrom-Json
$c4 = [IO.File]::ReadAllText("$gen2\caso-04-cola.json", [Text.Encoding]::UTF8) | ConvertFrom-Json
$s1 = [IO.File]::ReadAllText("$gen2\caso-01-scripts.json", [Text.Encoding]::UTF8)
[IO.File]::WriteAllText("$srvSim\cola.json", (ConvertTo-Json -InputObject @($c1[0], $c4[0]) -Depth 8), (New-Object Text.UTF8Encoding($false)))
[IO.File]::WriteAllText("$srvSim\scripts.json", $s1, (New-Object Text.UTF8Encoding($false)))
$id1 = $c1[0].id; $id4 = $c4[0].id
icacls.exe $W /grant "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" 2>&1 | Out-Null
$py = Start-Process -FilePath "python" -ArgumentList @(('"' + (Join-Path $aqui "ordenes\servidor-simulado.py") + '"'), "--dir", $srvSim, "--puerto", "8779", "--identidad", ('"' + $ident + '"')) -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 3
Remove-Item "$ordDir\ordenes.log", "$ordDir\estado.json", "$ordDir\estado.json.bak" -Force -ErrorAction SilentlyContinue
$l6 = '"' + $ps + '" -NoProfile -ExecutionPolicy Bypass -File "' + $C + '\15 ordenes.ps1" -Prueba -UnaVez -UrlBase http://127.0.0.1:8779 -CarpetaOrdenes "' + $ordDir + '" -CarpetaDatos "' + $datDir + '" -ArchivoClave "' + $C + '\orden clave publica.txt" -IdentidadPrueba "' + $ident + '"'
$cod = Como-Sistema "PruebaOtaReceptor" $l6 240
$rr = @(); if (Test-Path "$srvSim\resultados.jsonl") { $rr = @(Get-Content "$srvSim\resultados.jsonl" -Encoding UTF8 | Where-Object { $_.Trim() } | ForEach-Object { $_ | ConvertFrom-Json }) }
$r1 = @($rr | Where-Object { $_.orden -eq $id1 }); $r4 = @($rr | Where-Object { $_.orden -eq $id4 })
Ok (($r1.Count -eq 1) -and ($r1[0].estado -eq "ejecutada")) ("6) la orden firmada 'ejecutar' se ejecuto con la llave que llego por el aire: " + $(if ($r1.Count) { $r1[0].estado + " / " + $r1[0].resultado } else { "sin resultado" }))
Ok (($r1.Count -eq 1) -and ([string]$r1[0].salida -match "hola")) "6) y devolvio la salida del script"
Ok (($r4.Count -eq 1) -and ($r4[0].estado -eq "rechazada") -and (([string]$r4[0].resultado + " " + [string]$r4[0].salida) -match "firma invalida")) ("6) la orden de firma INVALIDA se rechazo: " + $(if ($r4.Count) { $r4[0].estado + " / " + $r4[0].resultado } else { "sin resultado" }))
try { Stop-Process -Id $py.Id -Force -ErrorAction SilentlyContinue } catch { $null = 1 }; $py = $null
Remove-Item "$ordDir\estado.json", "$ordDir\estado.json.bak", "$ordDir\desactivadas" -Force -ErrorAction SilentlyContinue
Enable-ScheduledTask -TaskName $TN -TaskPath $TP | Out-Null

# ---------- 7) autorreparacion ----------
Dice "7) Autorreparacion: alguien borro una tarea y la llave y abrio los permisos de ordenes"
Unregister-ScheduledTask -TaskName $TS -TaskPath $TP -Confirm:$false
Remove-Item "$C\orden clave publica.txt" -Force
icacls.exe $ordDir /grant "*S-1-5-32-545:(OI)(CI)M" 2>&1 | Out-Null
Ok (Tiene-Escritura-Usuarios $ordDir) "7) (preparacion) la carpeta ordenes quedo escribible por Usuarios"
Stop-ScheduledTask -TaskName $TN -TaskPath $TP -ErrorAction SilentlyContinue
foreach ($p in @(Receptores)) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
Remove-Item "$datDir\eventos pendientes.jsonl" -Force -ErrorAction SilentlyContinue
$cod = Tarea-Real-Actualizador
$lineasOrd = ((Log-Act) -split "`r?`n" | Where-Object { $_ -match "Ordenes \(corrida\)" } | Select-Object -Last 6)
foreach ($x in $lineasOrd) { Dice ("      log: " + $x) }
Ok ($null -ne (Tarea $TS)) "7) la tarea 'Orden en sesion' se volvio a crear"
Ok (-not (Tiene-Escritura-Usuarios $ordDir)) "7) los permisos de la carpeta ordenes se corrigieron"
$claveOtra = ""; if (Test-Path "$C\orden clave publica.txt") { $claveOtra = ((@(Get-Content "$C\orden clave publica.txt" -Encoding UTF8 | Where-Object { $_.Trim() -and -not $_.StartsWith("#") })) -join "|") }
Ok ($claveOtra -ceq $lineaClave) "7) la llave publica volvio (recuperada del ultimo paquete del OTA)"
$t = 0; while ((@(Receptores).Count -eq 0) -and $t -lt 40) { Start-Sleep -Seconds 2; $t += 2 }
Ok (@(Receptores).Count -eq 1) "7) el receptor volvio a arrancar"
Ok ((Cola-Eventos) -match "reparacion.*receptor de ordenes asegurado") "7) se aviso al panel de lo que se reparo"

# ---------- 8) el paso tambien corre dentro de Aplicar, antes de relanzar ----------
Dice "8) Actualizacion v4.0 a v4.1 con el receptor desordenado: el paso corre dentro de Aplicar, antes de relanzar"
Unregister-ScheduledTask -TaskName $TS -TaskPath $TP -Confirm:$false
Unregister-ScheduledTask -TaskName $TN -TaskPath $TP -Confirm:$false
foreach ($p in @(Receptores)) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
$k41 = Variante "v41" "4.1 prueba" 41 "asegurar-marca"
$srv41 = Paquete $k41 "v41"
Remove-Item "$datDir\eventos pendientes.jsonl" -Force -ErrorAction SilentlyContinue
$cod = Actualizar "PruebaOtaV41" "$srv41\manifiesto.json" 60
Ok ((Version-De) -eq "4.1 prueba") ("8) la PC quedo en 4.1 (es: " + (Version-De) + ")")
$la = Log-Act
$iA = $la.LastIndexOf("Ordenes (al aplicar 4.1 prueba) CAMBIO: marca del 23 nuevo"); $iR = $la.LastIndexOf("Archivos cambiados"); $i0 = $la.LastIndexOf("Aplicando 4.1 prueba")
Ok (($i0 -ge 0) -and ($iA -gt $i0) -and ($iR -gt $iA)) ("8) dentro de Aplicar, el paso corre con el codigo RECIEN COPIADO (marca del 23 nuevo) despues de copiar y ANTES de 'Archivos cambiados ... Relanzar' (posiciones " + $i0 + " < " + $iA + " < " + $iR + ")")
$iC = $la.LastIndexOf("Ordenes (corrida) CAMBIO: tareas programadas registradas"); $iP = $la.LastIndexOf("permisos de la carpeta ordenes corregidos")
Ok (($iC -gt $iP) -and ($iC -lt $i0)) "8) y en esa misma corrida, ANTES de aplicar y de mirar la ventana, ya habia registrado las tareas que faltaban (paso de cada corrida)"
Ok (((Tarea $TN) -ne $null) -and ((Tarea $TS) -ne $null)) "8) las dos tareas de ordenes estan registradas"
$t = 0; while ((@(Receptores).Count -eq 0) -and $t -lt 40) { Start-Sleep -Seconds 2; $t += 2 }
Ok (@(Receptores).Count -eq 1) "8) el receptor esta corriendo"
$dj = Diario-Ota; $st = Estado-Ota
Ok (($dj.estado -eq "confirmada") -and ($st.ultimo_resultado -eq "ok")) "8) la actualizacion quedo confirmada"
Matar-Kit

# ---------- 9) un fallo del paso no rompe la actualizacion ----------
Dice "9) v4.2 con el paso de asegurar ROTO: la actualizacion se completa igual y la caja queda arriba"
$k42 = Variante "v42" "4.2 prueba paso roto" 42 "asegurar-roto"
$srv42 = Paquete $k42 "v42"
Remove-Item "$datDir\eventos pendientes.jsonl" -Force -ErrorAction SilentlyContinue
$cod = Actualizar "PruebaOtaV42" "$srv42\manifiesto.json" 60
Ok ((Version-De) -eq "4.2 prueba paso roto") ("9) la PC quedo en 4.2 aunque el paso fallo (es: " + (Version-De) + ")")
$dj = Diario-Ota; $st = Estado-Ota
Ok (($dj.estado -eq "confirmada") -and ($st.ultimo_resultado -eq "ok")) "9) la actualizacion quedo confirmada, no se revirtio"
Ok ((Log-Act) -match "Ordenes \(al aplicar 4\.2 prueba paso roto\) PROBLEMA") "9) la bitacora anota el problema del paso"
Ok ((Cola-Eventos) -match "otro.*no se pudo dejar listo el receptor de ordenes") "9) se aviso al panel"
Ok ((Get-Content "$datDir\latido.txt" -Tail 40 -ErrorAction SilentlyContinue | Out-String) -match "Latido iniciado\. Kit 4\.2 prueba paso roto") "9) el latido arranco: la caja no quedo caida"
Matar-Kit

# ---------- 10) vuelta atras desde una version con receptor: las tareas se quedan ----------
Dice "10) v4.3 con el latido roto: vuelve a 4.2 y el receptor sigue en pie"
$k43 = Variante "v43" "4.3 prueba latido roto" 43 "latido-roto"
$srv43 = Paquete $k43 "v43"
$cod = Actualizar "PruebaOtaV43" "$srv43\manifiesto.json" 20
Ok ((Version-De) -eq "4.2 prueba paso roto") ("10) volvio a 4.2 (es: " + (Version-De) + ")")
Ok ((Estado-Ota).ultimo_resultado -eq "revertida") "10) estado revertida"
Ok (((Tarea $TN) -ne $null) -and ((Tarea $TS) -ne $null)) "10) las tareas de ordenes se conservan (la version a la que se volvio tiene receptor)"
Matar-Kit

# ---------- 11) un paquete sin receptor se rechaza ----------
Dice "11) Un paquete sin los archivos del receptor se rechaza (no se puede quitar el receptor por el aire por descuido)"
$k44 = Variante "v44" "4.4 prueba sin receptor" 44
foreach ($n in @("15 ordenes.ps1", "15b ordenes sesion.ps1", "funciones ordenes.ps1", "27 asegurar ordenes.ps1")) { Remove-Item "$k44\$n" -Force }
$srv44 = "$W\srv-v44"; if (Test-Path $srv44) { Remove-Item $srv44 -Recurse -Force }
$o = & python $crear $k44 --llave $llavePriv --salida $srv44 --estaciones caja-soda --relativa 2>&1; Dice ("   crear_lanzamiento: " + ($o -join " "))
$cod = Actualizar "PruebaOtaV44" "$srv44\manifiesto.json" 20
Ok ((Version-De) -eq "4.2 prueba paso roto") "11) la version no cambio"
Ok ((Estado-Ota).ultimo_resultado -eq "rechazado") ("11) estado rechazado (" + (Estado-Ota).ultimo_mensaje + ")")
Matar-Kit

# ---------- 12) corte de luz a la mitad de una actualizacion desde la version vieja: se vuelve y se quitan las tareas ----------
Dice ("12) Corte de luz a la mitad de una actualizacion desde la v" + $Base + " (diario 'aplicando'): al volver se revierte y se quitan las tareas del receptor")
$resp = "$C\ota\respaldo\" + "39-prueba-corte"; New-Item -ItemType Directory -Force $resp | Out-Null
foreach ($f in @(Get-ChildItem -LiteralPath $kitBase -File | Where-Object { $_.Extension -in ".ps1", ".bat" })) { Copy-Item -LiteralPath $f.FullName -Destination $resp -Force }
$nuevosCorte = @(Get-ChildItem -LiteralPath $C -File | Where-Object { $_.Extension -in ".ps1", ".bat", ".txt" } | Select-Object -ExpandProperty Name | Where-Object { -not (Test-Path -LiteralPath (Join-Path $resp $_)) })
$diario = [ordered]@{ estado = "aplicando"; de_version = $verBase; de_serie = 39; a_version = "4.2 prueba paso roto"; a_serie = 42; respaldo = $resp; nuevos = $nuevosCorte; inicio = "2026-11-28T09:00:00Z"; verificar_hasta = "" }
[IO.File]::WriteAllText("$C\ota\diario.json", ($diario | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
$cod = Actualizar "PruebaOtaCorte" "$srv44\manifiesto.json" 20
Ok ((Version-De) -like ($Base + "*")) ("12) la PC volvio a la version " + $Base + " (es: " + (Version-De) + ")")
Ok ((-not (Tarea $TN)) -and (-not (Tarea $TS))) "12) las tareas del receptor se quitaron (ya no hay receptor al que apuntar)"
Ok (-not (Test-Path "$C\15 ordenes.ps1")) "12) el archivo del receptor ya no esta"
Ok (@(Receptores).Count -eq 0) "12) ningun receptor sigue corriendo"
Ok ((Log-Act) -match "se quitaron 2 tareas programadas del receptor") "12) la bitacora lo explica"
Ok ((Tarea $TA) -and (Tarea $TR) -and ((Xml-Tarea $TA) -eq $xmlAct0)) "12) la tarea del actualizador sigue intacta"

} finally {
  if ($py) { try { Stop-Process -Id $py.Id -Force -ErrorAction SilentlyContinue } catch { $null = 1 } }
  Matar-Kit
  try { [IO.File]::WriteAllBytes($hostsRuta, $hostsOrig) } catch { $null = 1 }
  foreach ($n in @($TN, $TS, $TA, $TR)) { Unregister-ScheduledTask -TaskName $n -TaskPath $TP -Confirm:$false -ErrorAction SilentlyContinue }
  foreach ($n in Get-ChildItem "$C\ota\actualizador.log" -ErrorAction SilentlyContinue) { Copy-Item $n.FullName (Join-Path $res ("actualizador v" + $Base + ".log")) -Force -ErrorAction SilentlyContinue }
  if (Test-Path "$ordDir\ordenes.log") { Copy-Item "$ordDir\ordenes.log" (Join-Path $res ("ordenes bitacora ota v" + $Base + ".log")) -Force -ErrorAction SilentlyContinue }
}
Dice ("RESULTADO: " + ($script:Pasos - $script:Fallos) + " de " + $script:Pasos + " comprobaciones correctas; fallos: " + $script:Fallos)
if ($script:Fallos -gt 0) { exit 1 }
