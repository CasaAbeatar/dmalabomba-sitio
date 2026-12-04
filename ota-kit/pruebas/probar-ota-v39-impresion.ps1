# Pruebas del actualizador OTA con el kit v3.9 de impresion directa (cargas de texto, paso 25, tarea al encender) en Windows PowerShell 5.1 real (ejecutor de GitHub, administrador).
# No toca ninguna PC de caja: todo ocurre en carpetas de prueba y con una llave de prueba.
$ErrorActionPreference = "Continue"
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = (Resolve-Path (Join-Path $aqui "..\..")).Path
$kitReal = (Get-ChildItem -LiteralPath (Join-Path $repo "kit pc caja") -Directory | Where-Object { $_.Name -like "v3.9 impresion*" } | Select-Object -First 1).FullName
$kit38 = (Get-ChildItem -LiteralPath (Join-Path $repo "kit pc caja") -Directory | Where-Object { $_.Name -like "v3.8*" } | Select-Object -First 1).FullName
$kit37 = (Get-ChildItem -LiteralPath (Join-Path $repo "kit pc caja") -Directory | Where-Object { $_.Name -like "v3.7*" } | Select-Object -First 1).FullName
$llavePriv = Join-Path $aqui "llave-prueba-NO-USAR-EN-PRODUCCION.txt"
$llavePub = Join-Path $aqui "llave-prueba.xml"
$crear = Join-Path $repo "ota-kit\crear_lanzamiento.py"
$res = Join-Path $aqui "resultados"; New-Item -ItemType Directory -Force $res | Out-Null
$sal = Join-Path $res "prueba ota.txt"
$base = "C:\ota-prueba"; if (Test-Path $base) { Remove-Item $base -Recurse -Force }; New-Item -ItemType Directory -Force $base | Out-Null
$env:PATH = $env:PATH + ";C:\Program Files\Git\usr\bin"
$script:Fallos = 0; $script:Pasos = 0
function Dice($t) { $l = "{0:HH:mm:ss}  {1}" -f (Get-Date), $t; Write-Host $l; Add-Content -LiteralPath $sal -Value $l }
function Ok($cond, $texto) { $script:Pasos++; if ($cond) { Dice ("  OK    " + $texto) } else { $script:Fallos++; Dice ("  FALLO " + $texto) } }
Dice ("Windows PowerShell " + $PSVersionTable.PSVersion + " en " + [Environment]::OSVersion.VersionString + "; kit real: " + $kitReal)
Dice ("python: " + ((& python --version 2>&1) -join " ") + "; openssl: " + ((& openssl version 2>&1) -join " "))

# ---------- utilidades ----------
function Detener-Pruebas($raiz) {
  foreach ($p in @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)) {
    if ($p.ProcessId -eq $PID) { continue }
    if (([string]$p.CommandLine -like ("*" + $raiz + "*")) -and ($p.Name -in @("powershell.exe", "conhost.exe"))) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  }
}
function Nuevo-Kit($dir, $version, $serie, $modo = "normal") {
  if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
  New-Item -ItemType Directory -Force $dir | Out-Null
  Set-Content -LiteralPath "$dir\config.ps1" -Value ('$VersionKit = "' + $version + '"') -Encoding UTF8
  Set-Content -LiteralPath "$dir\funciones.ps1" -Value '# stub' -Encoding UTF8
  Set-Content -LiteralPath "$dir\ota serie.ps1" -Value ('$OtaSerie = ' + $serie) -Encoding UTF8
  foreach ($n in @("20 actualizador.ps1", "21 relanzar.ps1", "ota llave publica.ps1")) { Copy-Item -LiteralPath (Join-Path $kitReal $n) -Destination $dir }
  $latido = '. "$PSScriptRoot\config.ps1"' + "`r`n" + '$d = Join-Path $PSScriptRoot "datos"; New-Item -Force -ItemType Directory $d | Out-Null' + "`r`n" + 'Add-Content -LiteralPath "$d\latido.txt" -Value ("{0:yyyy-MM-dd HH:mm:ss}  Latido iniciado. Kit {1}" -f (Get-Date), $VersionKit)' + "`r`n" + 'Start-Sleep 300'
  if ($modo -eq "latido-roto") { $latido = 'Start-Sleep 300' }
  Set-Content -LiteralPath "$dir\11 latido.ps1" -Value $latido -Encoding UTF8
  Set-Content -LiteralPath "$dir\0 abrir caja y pantalla.ps1" -Value 'Start-Sleep 300' -Encoding UTF8
  if ($modo -eq "sintaxis") { Set-Content -LiteralPath "$dir\99 roto.ps1" -Value 'function {{{ esto no es powershell ((' -Encoding UTF8 }
  if ($modo -eq "con-nuevo") { Set-Content -LiteralPath "$dir\22 archivo nuevo.ps1" -Value '# nuevo' -Encoding UTF8 }
}
function Instalar-Raiz($raiz, $version, $serie) {
  Detener-Pruebas $raiz
  Nuevo-Kit $raiz $version $serie
  Set-Content -LiteralPath "$raiz\viejo-que-ya-no-va.ps1" -Value '# se debe quitar' -Encoding UTF8
  New-Item -ItemType Directory -Force "$raiz\datos" | Out-Null
  Set-Content -LiteralPath "$raiz\datos\equipo.json" -Value '{"estacion":"caja-pollos","token":"x","pc":"' -Encoding UTF8
  Set-Content -LiteralPath "$raiz\datos\dato-del-negocio.txt" -Value "no tocar" -Encoding UTF8
  # mismo trato de permisos que el instalador: la raiz hereda, Usuarios solo leen
  & icacls.exe $raiz /inheritance:r /grant "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-32-545:(OI)(CI)RX" 2>&1 | Out-Null
  & icacls.exe "$raiz\datos" /grant "*S-1-5-32-545:(OI)(CI)M" 2>&1 | Out-Null
}
function Servidor($carpeta, $kitDir, $estaciones = "caja-pollos", $extra = @()) {
  $args2 = @($crear, $kitDir, "--llave", $llavePriv, "--salida", $carpeta, "--estaciones", $estaciones, "--relativa") + $extra
  $o = & python @args2 2>&1
  Dice ("   servidor de prueba: " + ($o -join " "))
}
function Correr($raiz, $manifiesto, $extra = @(), $est = "caja-pollos", $espera = "40") {
  $a = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "$raiz\20 actualizador.ps1", "-Raiz", $raiz, "-Prueba", "-Manifiesto", $manifiesto, "-LlavePublica", $llavePub, "-Estacion", $est, "-EsperaSaludSeg", $espera) + $extra
  $o = & powershell.exe @a 2>&1 | Out-String
  foreach ($l in ($o -split "`r?`n")) { if ($l.Trim()) { Dice ("      | " + $l.Trim()) } }
  return $LASTEXITCODE
}
function Version-De($raiz) { $m = [regex]::Match((Get-Content -LiteralPath "$raiz\config.ps1" -Raw), '"([^"]+)"'); return $m.Groups[1].Value }
function Estado-De($raiz) { try { return (Get-Content -LiteralPath "$raiz\ota\estado.json" -Raw | ConvertFrom-Json) } catch { return $null } }
function Eventos-De($raiz) { $f = "$raiz\datos\eventos pendientes.jsonl"; if (Test-Path $f) { return @(Get-Content $f) } else { return @() } }
function Tiene-Usuarios($ruta) { foreach ($r in (Get-Acl -LiteralPath $ruta).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) { if ($r.IdentityReference.Value -eq "S-1-5-32-545") { return $true } }; return $false }
function Ps-Codificado([string]$cmd) { return [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($cmd)) }
function Cfg-De($raiz) {
  $o = & powershell.exe -NoProfile -EncodedCommand (Ps-Codificado ('. "' + $raiz + '\config.ps1"; "{0}|{1}|{2}|{3}" -f $UrlCaja, $UrlCliente, ($Sitios -join ","), $VersionKit')) 2>&1 | Select-Object -Last 1
  $p = ([string]$o).Split("|"); return [pscustomobject]@{ caja = $p[0]; cliente = $p[1]; sitios = $p[2]; version = $p[3] }
}
$real = "C:\PantallaCliente"
$FueraDeVentana = "2026-12-05T15:00:00Z"   # 09:00 en Costa Rica: fuera de la ventana de las 03:00 a las 05:00

# ---------- 0) sintaxis y tamanos del paquete ----------
$malos = 0; foreach ($f in Get-ChildItem -LiteralPath $kitReal -Filter *.ps1) { $e = $null; $t = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$t, [ref]$e); if ($e -and $e.Count) { $malos++; Dice ("   SINTAXIS " + $f.Name + ": " + $e[0].Message) } }
Ok ($malos -eq 0) "0) Ningun script del kit v3.9 de impresion tiene errores de sintaxis en 5.1"
$srvA = Join-Path $base "srvA"; Servidor $srvA $kitReal "caja-pollos"
$zipA = Join-Path $srvA "paquetes\kit-39.zip"
Ok ((Test-Path $zipA) -and ((Get-Item $zipA).Length -lt 25MB)) ("0b) el paquete firmado existe y pesa " + [math]::Round((Get-Item $zipA).Length / 1MB, 2) + " MB (tope del actualizador: 25 MB)")
Add-Type -AssemblyName System.IO.Compression.FileSystem
$za = [IO.Compression.ZipFile]::OpenRead($zipA); $nombresZip = @($za.Entries | ForEach-Object { $_.FullName }); $mayor = ($za.Entries | Sort-Object Length -Descending | Select-Object -First 1).Length; $za.Dispose()
Ok ($nombresZip.Count -le 80) ("0c) el paquete trae " + $nombresZip.Count + " archivos (tope 80)")
Ok ($mayor -le 5MB) ("0d) el archivo mas grande pesa " + [math]::Round($mayor / 1MB, 2) + " MB (tope 5 MB)")
Ok (($nombresZip -contains "cargas indice.txt") -and (@($nombresZip | Where-Object { $_ -like "carga 0*.txt" }).Count -eq 6) -and ($nombresZip -contains "25 ajustes de version.ps1")) "0e) trae las 6 cargas de texto, su indice y el paso 25"
Ok (@($nombresZip | Where-Object { $_ -notmatch '\.(ps1|bat|txt)$' }).Count -eq 0) "0f) solo trae .ps1, .bat y .txt (lo unico que admite el actualizador)"

# ---------- 1) Desde la v3.8 REAL instalada (actualizador v2, produccion hoy) a la v3.9 de impresion por el AIRE ----------
Dice "1) Desde la v3.8 real instalada a la v3.9 de impresion, por el aire, fuera de la ventana"
try {
  Detener-Pruebas $real
  foreach ($t in @("La Bomba Kit - Actualizador", "La Bomba Kit - Actualizador al encender", "La Bomba Kit - Relanzar")) { Unregister-ScheduledTask -TaskName $t -TaskPath "\La Bomba\" -Confirm:$false -ErrorAction SilentlyContinue }
  if (Test-Path $real) { & takeown.exe /F $real /R /D Y 2>&1 | Out-Null; & icacls.exe $real /reset /T /C 2>&1 | Out-Null; Remove-Item $real -Recurse -Force -ErrorAction SilentlyContinue }
  $d38 = $kit38
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $d38 "1 crear accesos y arranque automatico.ps1") -Silencioso 2>&1 | Out-Null
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $d38 "5 pantallas y permiso de ventanas.ps1") -Silencioso 2>&1 | Out-Null
  New-Item -ItemType Directory -Force "$real\datos" | Out-Null
  Set-Content -LiteralPath "$real\datos\equipo.json" -Value ('{"estacion":"caja-pollos","token":"x","pc":"' + $env:COMPUTERNAME + '"}') -Encoding UTF8
  Set-Content -LiteralPath "$real\datos\dato-del-negocio.txt" -Value "no tocar" -Encoding UTF8
  $hEq = (Get-FileHash "$real\datos\equipo.json").Hash
  $c0 = Cfg-De $real
  Ok ($c0.version -eq "3.8 dominios 27nov") ("1a) punto de partida: v3.8 real instalada (es: " + $c0.version + ")")
  Ok (-not (Test-Path "$real\carga 01 aonposdrv6.dll.txt")) "1b) la v3.8 no tiene cargas ni paso 25"
  # fuera de ventana, sin -Arranque ni -Ahora: no instala
  $cod = Correr $real (Join-Path $srvA "manifiesto.json") @("-AhoraUtc", $FueraDeVentana) "caja-pollos" "120"
  $c1 = Cfg-De $real
  Ok ($c1.version -eq "3.8 dominios 27nov") ("1c) a las 09:00 CR sin -Arranque NO instala (version " + $c1.version + ")")
  # la v3.8 instalada (actualizador v2) no conoce -Arranque: esta primera vez entra con -Ahora (en la PC real la dispara la ventana de la madrugada o Emil)
  $cod = Correr $real (Join-Path $srvA "manifiesto.json") @("-Ahora", "-AhoraUtc", $FueraDeVentana) "caja-pollos" "120"
  $c2 = Cfg-De $real
  Ok ($c2.version -eq "3.9 impresion directa 4dic") ("1d) con -Ahora instala la v3.9 por el aire (la primera vez, con el actualizador v2) (version " + $c2.version + ")")
  Ok ((Estado-De $real).ultimo_resultado -eq "ok") ("1e) la comprobacion de salud con el kit real dio ok (" + (Estado-De $real).ultimo_resultado + " / " + (Estado-De $real).ultimo_mensaje + ")")
  Ok ((Test-Path "$real\25 ajustes de version.ps1") -and (Test-Path "$real\cargas indice.txt") -and (@(Get-ChildItem $real -Filter "carga 0*.txt").Count -eq 6)) "1f) llegaron el paso 25, el indice y las 6 cargas de texto"
  Ok ((Tiene-Usuarios "$real\25 ajustes de version.ps1") -and (Tiene-Usuarios "$real\carga 01 aonposdrv6.dll.txt")) "1g) son legibles para la cuenta de la caja (permisos heredados)"
  Ok ((Get-FileHash "$real\datos\equipo.json").Hash -eq $hEq) "1h) se conserva la identidad de la PC"
  Ok ((Get-Content "$real\datos\dato-del-negocio.txt" -Raw).Trim() -eq "no tocar") "1i) se conserva la carpeta datos"
  $difs = @(); foreach ($f in @(Get-ChildItem $kitReal -File | Where-Object { $_.Extension -in ".ps1", ".bat", ".txt" })) { if ((Get-FileHash $f.FullName).Hash -ne (Get-FileHash (Join-Path $real $f.Name)).Hash) { $difs += $f.Name } }
  Ok ($difs.Count -eq 0) ("1j) cada archivo instalado es identico al del paquete " + ($difs -join ", "))
  Ok (-not (Test-Path "$real\iconos\reparar.ico")) "1k) el actualizador v2 (el viejo) no corre el paso 25: los ajustes quedan para la proxima corrida del v3"
  Detener-Pruebas $real
  # segunda corrida con el actualizador NUEVO (v3): al dia + ajustes de la version
  $cod = Correr $real (Join-Path $srvA "manifiesto.json") @("-Arranque", "-AhoraUtc", $FueraDeVentana) "caja-pollos" "120"
  $aj = $null; try { $aj = Get-Content "$real\datos\ajustes-version.json" -Raw | ConvertFrom-Json } catch { $null = 1 }
  Ok ($aj -and $aj.completo -and ($aj.version -eq "3.9 impresion directa 4dic")) "1l) el actualizador v3 corrio el paso 25 y dejo ajustes-version.json completo"
  Ok ((Test-Path "$real\iconos\reparar.ico") -and (Test-Path "$real\controlador AON PR-255\amd64\aonposdrv6.dll")) "1m) reconstruyo el controlador y los iconos desde las cargas de texto"
  Ok ((Get-Content "$real\ota\actualizador.log" -Raw) -match "Al dia: serie 39") "1n) el registro dice que la serie 39 esta al dia"
  $ev = @(Get-Content "$real\datos\eventos pendientes.jsonl" -ErrorAction SilentlyContinue) -join " "
  Ok ($ev -match "ajustes de la version") "1o) quedo un evento para el panel con el resultado de los ajustes"
  $cod = Correr $real (Join-Path $srvA "manifiesto.json") @("-Arranque", "-AhoraUtc", $FueraDeVentana) "caja-pollos" "120"
  $n25 = @((Get-Content "$real\ota\actualizador.log") | Where-Object { $_ -match "se corre el paso 25" }).Count
  Ok ($n25 -eq 1) ("1p) los ajustes no se repiten en la tercera corrida (veces que corrio el paso 25: " + $n25 + ")")
  Detener-Pruebas $real

  # ---------- 1q) Con el actualizador v3: de dia solo instala con -Arranque (tarea al encender) ----------
  Dice "1q) Actualizador v3: una serie 41 de dia, con y sin -Arranque"
  $k41 = Join-Path $base "kit-41"; if (Test-Path $k41) { Remove-Item $k41 -Recurse -Force }; Copy-Item $kitReal $k41 -Recurse
  [IO.File]::WriteAllText("$k41\ota serie.ps1", ([IO.File]::ReadAllText("$k41\ota serie.ps1") -replace '\$OtaSerie = 39', '$OtaSerie = 41'), (New-Object Text.UTF8Encoding($true)))
  [IO.File]::WriteAllText("$k41\config.ps1", ([IO.File]::ReadAllText("$k41\config.ps1") -replace '3\.9 impresion directa 4dic', '3.9 prueba 41'), (New-Object Text.UTF8Encoding($true)))
  $srvC = Join-Path $base "srvC"; Servidor $srvC $k41 "caja-pollos"
  $cod = Correr $real (Join-Path $srvC "manifiesto.json") @("-AhoraUtc", $FueraDeVentana) "caja-pollos" "120"
  Ok ((Cfg-De $real).version -eq "3.9 impresion directa 4dic") "1q-a) a las 09:00 CR sin -Arranque no instala la serie 41"
  $cod = Correr $real (Join-Path $srvC "manifiesto.json") @("-Arranque", "-AhoraUtc", $FueraDeVentana) "caja-pollos" "120"
  Ok ((Cfg-De $real).version -eq "3.9 prueba 41") "1q-b) con -Arranque (PC recien encendida) SI la instala"
  Detener-Pruebas $real

  # ---------- 2) Vuelta atras por el aire: la v3.8 reemitida como serie 42 ----------
  Dice "2) Vuelta atras: la v3.8 reemitida con serie 42"
  $k38r = Join-Path $base "kit-38-reemitido"; if (Test-Path $k38r) { Remove-Item $k38r -Recurse -Force }; Copy-Item $kit38 $k38r -Recurse
  [IO.File]::WriteAllText("$k38r\ota serie.ps1", ([IO.File]::ReadAllText("$k38r\ota serie.ps1") -replace '\$OtaSerie = 38', '$OtaSerie = 42'), (New-Object Text.UTF8Encoding($true)))
  $srvB = Join-Path $base "srvB"; Servidor $srvB $k38r "caja-pollos"
  $cod = Correr $real (Join-Path $srvB "manifiesto.json") @("-Arranque", "-AhoraUtc", $FueraDeVentana) "caja-pollos" "120"
  $c3 = Cfg-De $real
  Ok ($c3.version -eq "3.8 dominios 27nov") ("2a) la caja vuelve a la v3.8 (es: " + $c3.version + ")")
  Ok ((Estado-De $real).ultimo_resultado -eq "ok") ("2b) la salud dio ok tras la vuelta atras (" + (Estado-De $real).ultimo_resultado + ")")
  Ok ((Get-FileHash "$real\datos\equipo.json").Hash -eq $hEq) "2c) la identidad de la PC se conserva"
  Detener-Pruebas $real
} catch { Ok $false ("1) de la v3.8 real a la v3.9 de impresion: " + $_.Exception.Message + " (linea " + $_.InvocationInfo.ScriptLineNumber + ")") }
finally { Detener-Pruebas $real }

# ---------- 3) Un paquete con una carga de mas de 5 MB, o un tipo no permitido, es rechazado ----------
Dice "3) Paquetes peligrosos con el formato nuevo"
try {
  Instalar-Raiz "C:\ota-prueba\raiz3" "3.8 prueba" 38
  $kk = Join-Path $base "kit-malo"; if (Test-Path $kk) { Remove-Item $kk -Recurse -Force }; Copy-Item $kitReal $kk -Recurse
  [IO.File]::WriteAllText("$kk\carga 99 grande.txt", ("A" * (6MB)))
  $srvM = Join-Path $base "srvM"
  $o = & python $crear $kk "--llave" $llavePriv "--salida" $srvM "--estaciones" "caja-pollos" "--relativa" 2>&1
  $cod = Correr "C:\ota-prueba\raiz3" (Join-Path $srvM "manifiesto.json") @("-Ahora") "caja-pollos" "60"
  Ok ((Version-De "C:\ota-prueba\raiz3") -eq "3.8 prueba") "3a) una carga de 6 MB hace rechazar el paquete (no se instala nada)"
} catch { Ok $false ("3) paquetes peligrosos: " + $_.Exception.Message) }
finally { Detener-Pruebas "C:\ota-prueba\raiz3" }

Dice ("RESULTADO: " + ($script:Pasos - $script:Fallos) + " de " + $script:Pasos + " comprobaciones bien; fallos: " + $script:Fallos)
if ($script:Fallos -gt 0) { exit 1 }
