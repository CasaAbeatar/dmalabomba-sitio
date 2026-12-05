# Prueba del kit v4.3 en Windows PowerShell 5.1 real (ejecutor de GitHub, administrador): lo NUEVO de la v4.3.
#  1) ningun script con errores de sintaxis; 2) la lista de archivos del paquete esta completa; 3) respaldo permanente de la llave de ordenes (guardar, restaurar, rotar);
#  4) paso 29 WiFi estable (plan de energia, sin errores, idempotente); 5) icono Actualizar kit; 6) ajustes de version completos (paso 25) en modo real.
$ErrorActionPreference = "Continue"
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$kit = (Get-ChildItem -LiteralPath (Join-Path $aqui "..\kit pc caja") -Directory | Where-Object { $_.Name -like "v4.3*" } | Select-Object -First 1).FullName
$res = Join-Path $aqui "resultados"; New-Item -ItemType Directory -Force $res | Out-Null
$sal = Join-Path $res "prueba kit v4.3.txt"
$script:Fallos = 0; $script:Pasos = 0
function Dice($t) { $l = "{0:HH:mm:ss}  {1}" -f (Get-Date), $t; Write-Host $l; Add-Content -LiteralPath $sal -Value $l }
function Ok($cond, $texto) { $script:Pasos++; if ($cond) { Dice ("  OK    " + $texto) } else { $script:Fallos++; Dice ("  FALLO " + $texto) } }
Dice ("Windows PowerShell " + $PSVersionTable.PSVersion + " en " + [Environment]::OSVersion.VersionString + "; kit: " + $kit)
if (-not $kit) { Dice "FALTA la carpeta del kit v4.3"; exit 1 }

# 1) sintaxis
$malos = 0
foreach ($f in Get-ChildItem -LiteralPath $kit -Filter *.ps1) { $e = $null; $t = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$t, [ref]$e); if ($e.Count) { $malos++; Dice ("SINTAXIS " + $f.Name + ": " + $e[0].Message + " L" + $e[0].Extent.StartLineNumber) } }
Ok ($malos -eq 0) "1) ningun script del kit tiene errores de sintaxis en 5.1"
# los scripts nuevos o tocados deben ser ASCII salvo los que ya traian BOM
foreach ($n in @("29 wifi usb.ps1", "28 actualizar kit.ps1", "25 ajustes de version.ps1")) {
  $b = [IO.File]::ReadAllBytes((Join-Path $kit $n)); $noAscii = @($b | Where-Object { $_ -gt 127 }).Count
  Ok ($noAscii -eq 0) ("1) " + $n + " es ASCII puro (sin acentos que Windows PowerShell 5.1 lea mal)")
}

# 2) lista de archivos del paquete
. (Join-Path $kit "config.ps1"); . (Join-Path $kit "funciones.ps1"); . (Join-Path $kit "funciones v3.ps1")
Ok ($VersionKit -like "4.3*") ("2) version del kit: " + $VersionKit)
$faltan = @(Verificar-Paquete)
Ok ($faltan.Count -eq 0) ("2) Verificar-Paquete: el paquete esta completo (faltan: " + ($faltan -join ", ") + ")")
foreach ($n in @("29 wifi usb.ps1", "28 actualizar kit.ps1", "carga 07 control-remoto.ico.txt", "carga 08 actualizar-kit.ico.txt")) { Ok ($script:ArchivosKit -contains $n) ("2) la lista de archivos del paquete incluye " + $n) }
Ok ((Get-Content (Join-Path $kit "ota serie.ps1") -Raw) -match '\$OtaSerie\s*=\s*43') "2) serie OTA 43"

# 3) respaldo permanente de la llave de ordenes
. (Join-Path $kit "funciones ordenes.ps1")
function Registrar-Tareas-Ordenes { return "stub de prueba" }   # la prueba no registra tareas reales
$R = "C:\t43raiz"; if (Test-Path $R) { Remove-Item $R -Recurse -Force }
New-Item -ItemType Directory -Force $R | Out-Null
"x" | Set-Content (Join-Path $R "15 ordenes.ps1"); "x" | Set-Content (Join-Path $R "15b ordenes sesion.ps1")
$llaveBuena = Join-Path $kit "orden clave publica.txt"
$kid = @(Ord-Claves-Conocidas $llaveBuena)
Ok ($kid.Count -ge 1) ("3) la llave del kit v4.3 es valida: " + ($kid -join ","))
$k = Join-Path $R "orden clave publica.txt"; $resp = Join-Path $R "ordenes\llaves respaldo.txt"
Copy-Item $llaveBuena $k
$r1 = Ord-Asegurar $R
Ok (Test-Path $resp) "3a) con la llave valida se crea el respaldo en ordenes\llaves respaldo.txt"
Ok ((@($r1.cambios) -join " ") -match "respaldo de la llave") ("3a) lo informa: " + (@($r1.cambios) -join " | "))
Ok (@($r1.problemas).Count -eq 0) ("3a) sin problemas: " + (@($r1.problemas) -join " | "))
$r2 = Ord-Asegurar $R
Ok (-not ((@($r2.cambios) -join " ") -match "respaldo de la llave")) "3b) segunda corrida: idempotente, no reescribe el respaldo"
# el caso real del 4 dic: un paquete SIN llave reemplaza el archivo
"# paquete sin llave`r`n" | Set-Content $k -Encoding UTF8
Ok (@(Ord-Claves-Conocidas $k).Count -eq 0) "3c) el archivo quedo sin llave valida (como el paquete 4.1)"
$r3 = Ord-Asegurar $R
Ok (@(Ord-Claves-Conocidas $k).Count -ge 1 -and (@(Ord-Claves-Conocidas $k) -join ",") -eq ($kid -join ",")) ("3c) la llave se RESTAURA sola desde el respaldo: " + (@(Ord-Claves-Conocidas $k) -join ","))
Ok ((@($r3.cambios) -join " ") -match "RESTAURADA") ("3c) lo informa: " + (@($r3.cambios) -join " | "))
# archivo borrado
Remove-Item $k -Force
$r4 = Ord-Asegurar $R
Ok ((@(Ord-Claves-Conocidas $k) -join ",") -eq ($kid -join ",")) "3d) con el archivo borrado tambien se restaura la llave desde el respaldo"
# rotacion legitima: un paquete con una llave nueva (ademas de la vieja) actualiza el respaldo y no se restaura nada
$nueva = "aaaa1111:" + (Get-Content $llaveBuena | Where-Object { $_ -match "^[0-9a-f]{8}:" } | Select-Object -First 1).Split(":")[1]
Add-Content $k $nueva -Encoding UTF8
$r5 = Ord-Asegurar $R
Ok (@(Ord-Claves-Conocidas $resp).Count -eq 2) ("3e) rotacion: el respaldo recoge la llave nueva (" + (@(Ord-Claves-Conocidas $resp) -join ",") + ")")
Ok (-not ((@($r5.cambios) -join " ") -match "RESTAURADA")) "3e) rotacion: no se restaura nada"
# permisos: la cuenta normal no escribe el respaldo
Ok (-not (Ord-Usuarios-Escriben (Join-Path $R "ordenes"))) "3f) la carpeta ordenes no es escribible por Usuarios (el respaldo queda protegido)"
Remove-Item $R -Recurse -Force -ErrorAction SilentlyContinue

# 4) paso 29 WiFi estable
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$o1 = @(& $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $kit "29 wifi usb.ps1") -Silencioso 2>&1 | ForEach-Object { [string]$_ })
$cod1 = $LASTEXITCODE
foreach ($l in $o1) { Dice ("    29: " + $l) }
Ok ($cod1 -eq 0) "4) 29 wifi usb.ps1 termina con codigo 0"
Ok ($o1[-1] -like "ESTADO: ok*") ("4) termina con ESTADO: ok (" + $o1[-1] + ")")
Ok (-not ($o1 -match "Exception|Cannot|No se puede")) "4) sin excepciones sin controlar"
$q = (& powercfg.exe /query SCHEME_CURRENT 19cbb8fa-5279-450e-9fac-8a3d5fedd0c1 12bbebe6-58d6-4636-95bb-3217ef867c1a 2>&1 | Out-String)
Ok (($q -match "Current AC Power Setting Index:\s*0x00000000") -or ($q -match "Valor de configuraci.n de CA actual:\s*0x00000000")) "4) el plan de energia deja el adaptador inalambrico en maximo rendimiento (CA = 0)"
$o2 = @(& $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $kit "29 wifi usb.ps1") -Silencioso 2>&1 | ForEach-Object { [string]$_ })
Ok ($LASTEXITCODE -eq 0 -and $o2[-1] -like "ESTADO: ok*") "4) segunda corrida: idempotente, termina bien"
Ok (-not ($o2 -match "^CAMBIO: servicio de WLAN|^CAMBIO: \d+ dispositivo")) "4) segunda corrida: no vuelve a cambiar el servicio ni los USB"

# 5) icono Actualizar kit
$escr = [Environment]::GetFolderPath("CommonDesktopDirectory")
$lnk = Join-Path $escr "Actualizar kit.lnk"; Remove-Item $lnk -Force -ErrorAction SilentlyContinue
$txt = Crear-Acceso-Actualizar
Ok (Test-Path $lnk) ("5) se crea el icono Actualizar kit en el Escritorio comun: " + $txt)
$ws = New-Object -ComObject WScript.Shell; $a = $ws.CreateShortcut($lnk)
Ok (([string]$a.Arguments + [string]$a.TargetPath) -match "28 actualizar kit\.ps1") ("5) el icono abre 28 actualizar kit.ps1 (" + $a.TargetPath + " " + $a.Arguments + ")")
Ok (($a.Description) -match "actualizaci") "5) tiene descripcion"
Remove-Item $lnk -Force -ErrorAction SilentlyContinue

# 6) ajustes de version (paso 25) en modo real sobre una copia en C:\PantallaCliente-prueba (no toca otra cosa que Windows del ejecutor)
$P = "C:\t43ajustes"; if (Test-Path $P) { Remove-Item $P -Recurse -Force }
New-Item -ItemType Directory -Force $P | Out-Null; Copy-Item (Join-Path $kit "*") $P -Recurse -Force
$o3 = @(& $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $P "25 ajustes de version.ps1") -Silencioso -Raiz $P -Forzar 2>&1 | ForEach-Object { [string]$_ })
foreach ($l in $o3) { Dice ("    25: " + $l) }
Ok ($o3 -match "29 wifi usb.ps1: ok") "6) el paso 25 corre el paso 29 sin fallo"
Ok ($o3 -match "Accesos: icono Actualizar kit listo") "6) el paso 25 crea el icono Actualizar kit"
$m = Join-Path $P "datos\ajustes-version.json"
if (Test-Path $m) { $j = Get-Content $m -Raw | ConvertFrom-Json; Ok ($null -ne $j.resultado.'29 wifi usb.ps1') ("6) ajustes-version.json registra el paso 29: " + $j.resultado.'29 wifi usb.ps1') } else { Ok $false "6) se escribio ajustes-version.json" }
Remove-Item $P -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $escr "Actualizar kit.lnk") -Force -ErrorAction SilentlyContinue

Dice ("RESULTADO: " + ($script:Pasos - $script:Fallos) + " de " + $script:Pasos + " comprobaciones bien; fallos: " + $script:Fallos)
exit $(if ($script:Fallos -gt 0) { 1 } else { 0 })
