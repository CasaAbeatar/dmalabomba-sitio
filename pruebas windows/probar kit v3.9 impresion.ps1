# Prueba en Windows PowerShell 5.1 real (ejecutor de GitHub, administrador) del paquete de hardware del kit v3.9:
# cargas de texto (controlador AON PR-255 e iconos), pasos 22 a 25, escritura RAW en la cola de Windows y servidor local de impresion (/imprimir, /caja, /impresora).
# No hay impresora fisica: la cola de prueba usa un puerto de archivo y un puerto llamado USB001 para imitar la conexion USB.
$ErrorActionPreference = "Continue"
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = (Resolve-Path (Join-Path $aqui "..")).Path
$kitOrig = (Get-ChildItem -LiteralPath (Join-Path $repo "kit pc caja") -Directory | Where-Object { $_.Name -like "v3.9 impresion*" } | Select-Object -First 1).FullName
$res = Join-Path $aqui "resultados"; New-Item -ItemType Directory -Force $res | Out-Null
$sal = Join-Path $res "prueba impresion.txt"
$script:Fallos = 0; $script:Pasos = 0
function Dice($t) { $l = "{0:HH:mm:ss}  {1}" -f (Get-Date), $t; Write-Host $l; Add-Content -LiteralPath $sal -Value $l }
function Ok($cond, $texto) { $script:Pasos++; if ($cond) { Dice ("  OK    " + $texto) } else { $script:Fallos++; Dice ("  FALLO " + $texto) } }
Dice ("Windows PowerShell " + $PSVersionTable.PSVersion + " en " + [Environment]::OSVersion.VersionString + "; kit: " + $kitOrig)
Dice ("Administrador: " + ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"

# ---------- 1) sintaxis de todos los scripts con el analizador de 5.1 ----------
$malos = 0; $total = 0
foreach ($f in Get-ChildItem -LiteralPath $kitOrig -Filter *.ps1) {
  $total++; $e = $null; $t = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$t, [ref]$e)
  if ($e -and $e.Count) { $malos++; Dice ("   SINTAXIS " + $f.Name + ": " + $e[0].Message + " (linea " + $e[0].Extent.StartLineNumber + ")") }
}
Ok ($malos -eq 0) ("1) Sintaxis: " + $total + " scripts sin errores en 5.1")

# ---------- 2) cargas de texto ----------
$k = "C:\kit-i"; if (Test-Path $k) { Remove-Item $k -Recurse -Force }
Copy-Item -LiteralPath $kitOrig -Destination $k -Recurse
. "$k\config.ps1"
. "$k\funciones.ps1"
Ok ([bool](Get-Command Materializar-Cargas -ErrorAction SilentlyContinue)) "2) Materializar-Cargas existe en funciones.ps1"
$n = Materializar-Cargas $k $k
Ok ($n -eq 6) ("   se reconstruyeron 6 archivos (fueron " + $n + ")")
$esperado = @{ "controlador AON PR-255\amd64\aonposdrv6.dll" = 2743872; "controlador AON PR-255\amd64\aonposdrv6ui.dll" = 1491008; "controlador AON PR-255\dat\aonposdrv6.dat" = 1932; "iconos\facturador-soda.ico" = 23581; "iconos\facturador-pollos.ico" = 24966; "iconos\reparar.ico" = 43365 }
foreach ($r in $esperado.Keys) { $p = Join-Path $k $r; Ok ((Test-Path -LiteralPath $p) -and ((Get-Item -LiteralPath $p).Length -eq $esperado[$r])) ("   " + $r + " con el tamano exacto") }
$n2 = Materializar-Cargas $k $k
Ok ($n2 -eq 0) "   segunda corrida no reescribe nada (idempotente)"
# carga alterada: no se instala
$p4 = Join-Path $k "carga 04 facturador-soda.ico.txt"; $orig4 = [IO.File]::ReadAllText($p4)
$malo = $orig4.Substring(0, 40) + $(if ($orig4[40] -eq "A") { "B" } else { "A" }) + $orig4.Substring(41)
[IO.File]::WriteAllText($p4, $malo); Remove-Item (Join-Path $k "iconos\facturador-soda.ico") -Force
$n3 = Materializar-Cargas $k $k
Ok (($n3 -eq 0) -and -not (Test-Path (Join-Path $k "iconos\facturador-soda.ico"))) "   una carga alterada no se instala (la huella no coincide)"
[IO.File]::WriteAllText($p4, $orig4); [void](Materializar-Cargas $k $k)
Ok (Test-Path (Join-Path $k "iconos\facturador-soda.ico")) "   con la carga buena vuelve a instalarse"
# indice con rutas peligrosas
$t2 = "C:\kit-i-mal"; if (Test-Path $t2) { Remove-Item $t2 -Recurse -Force }; New-Item -ItemType Directory $t2 | Out-Null
Copy-Item "$k\carga 06 reparar.ico.txt" $t2
$h6 = (Get-FileHash (Join-Path $k "iconos\reparar.ico") -Algorithm SHA256).Hash.ToLower()
Set-Content -LiteralPath "$t2\cargas indice.txt" -Value @(("carga 06 reparar.ico.txt|iconos\..\..\fuera.ico|" + $h6), ("carga 06 reparar.ico.txt|C:\fuera2.ico|" + $h6), ("carga 06 reparar.ico.txt|controlador AON PR-255\amd64\malo.exe|" + $h6), ("carga 06 reparar.ico.txt|otra\x.ico|" + $h6)) -Encoding ASCII
$dst = "C:\kit-i-dst"; if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }; New-Item -ItemType Directory $dst | Out-Null
$n4 = Materializar-Cargas $t2 $dst
Ok (($n4 -eq 0) -and (@(Get-ChildItem $dst -Recurse -File).Count -eq 0) -and -not (Test-Path "C:\fuera.ico") -and -not (Test-Path "C:\fuera2.ico")) "   rutas con .., unidad, extension no permitida o carpeta ajena se rechazan"

# ---------- 3) paso 22 real: controlador por AddPrinterDriverEx, cola, nombre, predeterminada ----------
Dice "3) Paso 22 (impresora y caja de dinero)"
Dice ("   Servicio Spooler: " + (Get-Service Spooler).Status)
$colaPrep = $false
try {
  Add-PrinterPort -Name "USB001" -ErrorAction Stop
  if (-not (Get-PrinterDriver -Name "Generic / Text Only" -ErrorAction SilentlyContinue)) { Add-PrinterDriver -Name "Generic / Text Only" -ErrorAction SilentlyContinue }
  Add-Printer -Name "POS-80" -DriverName "Generic / Text Only" -PortName "USB001" -ErrorAction Stop
  $colaPrep = $true
} catch { Dice ("   No se pudo preparar la cola de prueba: " + $_.Exception.Message) }
Ok $colaPrep "   cola de prueba POS-80 creada en el puerto USB001 con el controlador generico (imita la instalacion de AON)"
$o22 = & $ps -NoProfile -ExecutionPolicy Bypass -File "$k\22 impresora y caja de dinero.ps1" -Silencioso 2>&1
foreach ($l in $o22) { Dice ("   paso22: " + $l) }
$drv = Get-PrinterDriver -Name "AON PR-255" -ErrorAction SilentlyContinue
$cn = "POS-80"
if ($drv) {
  Ok $true "   el controlador AON PR-255 quedo registrado (AddPrinterDriverEx con las DLL reconstruidas)"
  $q = Get-Printer -Name "AON PR-255" -ErrorAction SilentlyContinue
  Ok ($q -and ($q.DriverName -eq "AON PR-255") -and ($q.PortName -eq "USB001")) "   la cola paso a llamarse AON PR-255, con ese controlador y en el mismo puerto"
  Ok (-not (Get-Printer -Name "POS-80" -ErrorAction SilentlyContinue)) "   ya no existe la cola con el nombre viejo POS-80"
  $cn = "AON PR-255"
} else {
  # Windows Server 2025 del ejecutor rechaza el controlador sin firma (err 2); en la PC de Pollos (Windows de escritorio con el instalador de AON ya corrido) se registro el 4 dic 2026. No cuenta como fallo del kit.
  Dice "   INFO: el ejecutor (Windows Server 2025) no deja registrar el controlador sin firma; se comprueba en la PC real. Se sigue con la cola POS-80."
}
$pred = (Get-CimInstance Win32_Printer -Filter "Default=True" -ErrorAction SilentlyContinue).Name
Ok ($pred -eq $cn) ("   es la impresora predeterminada (" + $pred + ")")
$ph = (Get-ItemProperty "HKLM:\SOFTWARE\Policies\Google\Chrome" -ErrorAction SilentlyContinue).PrintHeaderFooter
Ok ($ph -eq 0) "   directiva de Chrome PrintHeaderFooter = 0"
Ok (-not (Get-Printer -Name "Microsoft Print to PDF" -ErrorAction SilentlyContinue)) "   se quito Microsoft Print to PDF"
$ij = Join-Path $Datos "impresora.json"
$js = $null; if (Test-Path $ij) { $js = Get-Content $ij -Raw | ConvertFrom-Json }
Ok ($js -and $js.impresora -eq $cn) ("   datos\impresora.json dice " + $cn)
$o22b = & $ps -NoProfile -ExecutionPolicy Bypass -File "$k\22 impresora y caja de dinero.ps1" -Silencioso 2>&1
Ok (@(Get-Printer | Where-Object { $_.Name -in @("POS-80", "AON PR-255") }).Count -eq 1) "   segunda corrida: sigue habiendo una sola cola"

# ---------- 4) escritura RAW en la cola (sin controlador grafico) ----------
Dice "4) Escritura RAW por la cola de Windows"
. "$k\funciones impresion.ps1"
$archivoCola = "C:\kit-i\salida-raw.prn"; Remove-Item $archivoCola -Force -ErrorAction SilentlyContinue
try { Add-PrinterPort -Name $archivoCola -ErrorAction Stop; Set-Printer -Name $cn -PortName $archivoCola -ErrorAction Stop } catch { Dice ("   puerto de archivo: " + $_.Exception.Message) }
$env:KIT_IMPRESORA_ARCHIVO = ""
Ok (Impresora-Lista) "   Impresora-Lista ve la cola"
Ok ((Cola-Termica) -eq $cn) ("   Cola-Termica = " + (Cola-Termica))
$bytes = [byte[]](0x1B, 0x40, 0x1B, 0x74, 0x13) + [Text.Encoding]::ASCII.GetBytes("PRUEBA RAW`n") + [byte[]](0x1D, 0x56, 0x42, 0x00)
$m = Enviar-Impresora $bytes "Prueba kit"
Ok (-not $m) ("   Enviar-Impresora devolvio vacio (" + $m + ")")
$fin = (Get-Date).AddSeconds(30); $recibido = $null
while ((Get-Date) -lt $fin) { if (Test-Path $archivoCola) { try { $recibido = [IO.File]::ReadAllBytes($archivoCola) } catch { $recibido = $null }; if ($recibido -and $recibido.Length -ge $bytes.Length) { break } }; Start-Sleep -Milliseconds 500 }
$igual = $recibido -and ($recibido.Length -eq $bytes.Length) -and (-not (Compare-Object $recibido $bytes -SyncWindow 0))
Ok $igual ("   el spooler dejo en el puerto los mismos bytes, sin tocarlos (" + $(if ($recibido) { $recibido.Length } else { 0 }) + " de " + $bytes.Length + ")")
Remove-Item $archivoCola -Force -ErrorAction SilentlyContinue
$m2 = Abrir-Caja-Dinero
Ok (-not $m2) ("   Abrir-Caja-Dinero manda el pulso (" + $m2 + ")")
Start-Sleep -Seconds 3
$rec2 = $null; try { $rec2 = [IO.File]::ReadAllBytes($archivoCola) } catch { $null = 1 }
Ok ($rec2 -and ([BitConverter]::ToString($rec2) -eq "1B-70-00-19-FA")) ("   el pulso son los 5 bytes ESC p 0 25 250 (" + $(if ($rec2) { [BitConverter]::ToString($rec2) } else { "nada" }) + ")")

# ---------- 5) servidor local de impresion ----------
Dice "5) Servidor local (servidor publicidad.ps1): /impresora, /imprimir, /caja"
$salidaAgente = "C:\kit-i\salida-agente.bin"; Remove-Item $salidaAgente -Force -ErrorAction SilentlyContinue
$env:KIT_IMPRESORA_ARCHIVO = $salidaAgente
$srv = Start-Process -FilePath $ps -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ('"' + $k + '\servidor publicidad.ps1"')) -WindowStyle Hidden -PassThru
$arriba = $false
for ($i = 0; $i -lt 30; $i++) { Start-Sleep -Seconds 1; try { $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$PuertoPublicidad/salud" -TimeoutSec 3; if ($r.Content -eq "ok") { $arriba = $true; break } } catch { $null = 1 } }
Ok $arriba "   el servidor arranca y contesta /salud"
if (-not $arriba) { foreach ($lg in @("C:\PantallaCliente\datos\arranque.txt", "$env:TEMP\arranque.txt")) { if (Test-Path $lg) { Dice ("   --- " + $lg); Get-Content $lg -Tail 15 | ForEach-Object { Dice ("   " + $_) } } } }
function Pedir($metodo, $ruta, $origen, $cuerpo) {
  $h = @{}; if ($origen) { $h["Origin"] = $origen }
  try {
    $p = @{ UseBasicParsing = $true; Uri = ("http://127.0.0.1:" + $PuertoPublicidad + $ruta); Method = $metodo; Headers = $h; TimeoutSec = 15 }
    if ($cuerpo -ne $null) { $p["Body"] = [Text.Encoding]::UTF8.GetBytes($cuerpo); $p["ContentType"] = "application/json" }
    $r = Invoke-WebRequest @p
    return [pscustomobject]@{ Codigo = [int]$r.StatusCode; Texto = [string]$r.Content; Cab = $r.Headers }
  } catch {
    $c = 0; $t = ""
    if ($_.Exception.Response) { $c = [int]$_.Exception.Response.StatusCode; try { $sr = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream()); $t = $sr.ReadToEnd() } catch { $null = 1 } }
    return [pscustomobject]@{ Codigo = $c; Texto = $t; Cab = $null }
  }
}
$of = "https://facturacion.dmalabomba.com"
$g = Pedir "GET" "/impresora" $of $null
Ok (($g.Codigo -eq 200) -and ($g.Texto -match '"lista":\s*true')) ("   GET /impresora dice que hay impresora (" + $g.Codigo + " " + $g.Texto + ")")
$op = Pedir "OPTIONS" "/imprimir" $of $null
Ok (($op.Codigo -eq 204) -and ([string]$op.Cab["Access-Control-Allow-Methods"] -match "POST") -and ([string]$op.Cab["Access-Control-Allow-Private-Network"] -eq "true")) "   OPTIONS (la consulta previa del navegador) permite POST y red privada"
$b64 = [Convert]::ToBase64String($bytes)
$cuerpo = '{"datos":"' + $b64 + '","caja":true,"titulo":"Prueba"}'
$p1 = Pedir "POST" "/imprimir" $of $cuerpo
Start-Sleep -Milliseconds 500
$rec = $null; try { $rec = [IO.File]::ReadAllBytes($salidaAgente) } catch { $null = 1 }
$esp = $bytes + [byte[]](0x1B, 0x70, 0x00, 0x19, 0xFA)
Ok (($p1.Codigo -eq 200) -and ($p1.Texto -match '"ok":\s*true')) ("   POST /imprimir con origen valido: 200 (" + $p1.Codigo + ")")
Ok ($rec -and ($rec.Length -eq $esp.Length) -and (-not (Compare-Object $rec $esp -SyncWindow 0))) "   llegaron los bytes del tiquete y, despues, el pulso de la caja"
$p2 = Pedir "POST" "/imprimir" $null $cuerpo
Ok ($p2.Codigo -eq 403) ("   sin Origin se rechaza (" + $p2.Codigo + ")")
$p3 = Pedir "POST" "/imprimir" "https://sitio-malo.example" $cuerpo
Ok ($p3.Codigo -eq 403) ("   con origen ajeno se rechaza (" + $p3.Codigo + ")")
$grande = '{"datos":"' + ("A" * 600000) + '"}'
$p4 = Pedir "POST" "/imprimir" $of $grande
Ok ($p4.Codigo -eq 413) ("   un cuerpo de mas de 512 KB se rechaza (" + $p4.Codigo + ")")
$p5 = Pedir "POST" "/imprimir" $of '{"datos":"esto no es base64!!"}'
Ok ($p5.Codigo -eq 502) ("   datos que no son base64 dan error claro, sin colgarse (" + $p5.Codigo + ")")
$antes = (Get-Item $salidaAgente).Length
$p6 = Pedir "POST" "/caja" $of '{}'
Start-Sleep -Milliseconds 400
Ok (($p6.Codigo -eq 200) -and ((Get-Item $salidaAgente).Length -eq ($antes + 5))) "   POST /caja manda solo el pulso (5 bytes)"
$p7 = Pedir "POST" "/otra-cosa" $of '{}'
Ok ($p7.Codigo -eq 404) ("   otra ruta POST da 404 (" + $p7.Codigo + ")")
$l = Pedir "GET" "/lista?e=pollos" $of $null
Ok ($l.Codigo -eq 200) "   la publicidad de la pantalla del cliente sigue funcionando (/lista)"
try { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue } catch { $null = 1 }
$env:KIT_IMPRESORA_ARCHIVO = ""

# ---------- 6) paso 23: avisos de administrador ----------
Dice "6) Paso 23 (avisos de administrador)"
$o23 = & $ps -NoProfile -ExecutionPolicy Bypass -File "$k\23 avisos de administrador.ps1" -Silencioso 2>&1
foreach ($l in $o23) { Dice ("   paso23: " + $l) }
$s = Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System"
Ok (($s.ConsentPromptBehaviorAdmin -eq 0) -and ($s.PromptOnSecureDesktop -eq 0) -and ($s.EnableLUA -eq 1)) ("   ConsentPromptBehaviorAdmin=0, PromptOnSecureDesktop=0 y EnableLUA sigue en 1 (" + $s.ConsentPromptBehaviorAdmin + "," + $s.PromptOnSecureDesktop + "," + $s.EnableLUA + ")")

# ---------- 7) paso 24: iconos ----------
Dice "7) Paso 24 (iconos del negocio)"
$ws = New-Object -ComObject WScript.Shell
$esc = [Environment]::GetFolderPath("CommonDesktopDirectory")
foreach ($nn in @("Facturador.lnk", "Reparar.lnk")) { $a = $ws.CreateShortcut((Join-Path $esc $nn)); $a.TargetPath = "$env:SystemRoot\System32\notepad.exe"; $a.Save() }
if (Test-Path "C:\PantallaCliente\iconos") { Remove-Item "C:\PantallaCliente\iconos" -Recurse -Force }
$o24 = & $ps -NoProfile -ExecutionPolicy Bypass -File "$k\24 iconos del negocio.ps1" -Silencioso 2>&1
foreach ($l in $o24) { Dice ("   paso24: " + $l) }
$i1 = $ws.CreateShortcut((Join-Path $esc "Reparar.lnk")).IconLocation
$i2 = $ws.CreateShortcut((Join-Path $esc "Facturador.lnk")).IconLocation
Ok (($i1 -like "*iconos\reparar.ico*") -and (Test-Path "C:\PantallaCliente\iconos\reparar.ico")) ("   Reparar.lnk usa reparar.ico reconstruido desde el texto (" + $i1 + ")")
Ok ($i2 -like "*iconos\facturador-*.ico*") ("   Facturador.lnk usa el icono del negocio (" + $i2 + ")")

# ---------- 8) paso 25 en modo de prueba y real ----------
Dice "8) Paso 25 (ajustes de version)"
$kr = "C:\kit-raiz"; if (Test-Path $kr) { Remove-Item $kr -Recurse -Force }
New-Item -ItemType Directory $kr | Out-Null
foreach ($f in Get-ChildItem -LiteralPath $kitOrig -File) { if ($f.Extension -in ".ps1", ".bat", ".txt") { Copy-Item $f.FullName $kr } }
$o25 = & $ps -NoProfile -ExecutionPolicy Bypass -File "$kr\25 ajustes de version.ps1" -Silencioso -Prueba -Raiz $kr 2>&1
foreach ($l in $o25) { Dice ("   paso25 (prueba): " + $l) }
$aj = $null; try { $aj = Get-Content "$kr\datos\ajustes-version.json" -Raw | ConvertFrom-Json } catch { $null = 1 }
Ok ($aj -and $aj.completo -and ($aj.version -eq "3.9 impresion directa 4dic")) "   modo de prueba: completo y con la version del kit"
Ok ((Test-Path "$kr\controlador AON PR-255\amd64\aonposdrv6.dll") -and (Test-Path "$kr\iconos\reparar.ico")) "   reconstruyo el controlador y los iconos en la carpeta del kit"
$o25b = & $ps -NoProfile -ExecutionPolicy Bypass -File "$kr\25 ajustes de version.ps1" -Silencioso -Prueba -Raiz $kr 2>&1
Ok (($o25b -join " ") -match "ya estaban hechos") "   segunda corrida: dice que ya estaban hechos y no repite"
# real (sobre C:\PantallaCliente del ejecutor): crea las tareas programadas
if (Test-Path "C:\PantallaCliente\datos\ajustes-version.json") { Remove-Item "C:\PantallaCliente\datos\ajustes-version.json" -Force }
$o25r = & $ps -NoProfile -ExecutionPolicy Bypass -File "$k\25 ajustes de version.ps1" -Silencioso 2>&1
foreach ($l in $o25r) { Dice ("   paso25 (real): " + $l) }
$ar = $null; try { $ar = Get-Content "C:\PantallaCliente\datos\ajustes-version.json" -Raw | ConvertFrom-Json } catch { $null = 1 }
Dice ("   resultado: " + ($ar | ConvertTo-Json -Depth 4 -Compress))
$tb = Get-ScheduledTask -TaskName "La Bomba Kit - Actualizador al encender" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue
Ok ([bool]$tb) "   existe la tarea 'Actualizador al encender'"
if ($tb) {
  $tr = @($tb.Triggers)[0]
  Ok ($tr.CimClass.CimClassName -eq "MSFT_TaskBootTrigger") ("   su disparador es el arranque de la PC (" + $tr.CimClass.CimClassName + ")")
  Ok ($tr.Delay -eq "PT5M") ("   con 5 minutos de espera (" + $tr.Delay + ")")
  Ok (($tr.Repetition.Interval -eq "PT10M") -and ($tr.Repetition.Duration -eq "PT40M")) ("   y se repite cada 10 minutos durante 40 (" + $tr.Repetition.Interval + " / " + $tr.Repetition.Duration + ")")
  $ac = @($tb.Actions)[0]
  Ok ($ac.Arguments -like "*20 actualizador.ps1*-Arranque*") ("   corre el actualizador con -Arranque (" + $ac.Arguments + ")")
  Ok ($tb.Principal.UserId -eq "SYSTEM") "   como SYSTEM"
}
Ok ([bool](Get-ScheduledTask -TaskName "La Bomba Kit - Actualizador" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue)) "   sigue existiendo la tarea de la madrugada"
Ok ([bool](Get-ScheduledTask -TaskName "La Bomba Kit - Relanzar" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue)) "   y la de relanzar"

Dice ("RESULTADO: " + ($script:Pasos - $script:Fallos) + " de " + $script:Pasos + " comprobaciones bien; fallos: " + $script:Fallos)
if ($script:Fallos -gt 0) { exit 1 }
