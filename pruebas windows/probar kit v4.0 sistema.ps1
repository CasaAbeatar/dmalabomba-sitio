# Prueba del receptor de ordenes del kit v4.0 COMO SISTEMA (SYSTEM) en Windows PowerShell 5.1 real (ejecutor de GitHub, administrador).
# Instala el kit con el script REAL (1 crear accesos...), registra las dos tareas programadas con la funcion REAL del instalador, comprueba los permisos con una cuenta normal
# y corre el receptor como SYSTEM contra un servidor simulado local (la llave de prueba y las ordenes firmadas las genera Node igual que la funcion de borde). No toca la base real ni ninguna PC de caja.
$ErrorActionPreference = "Continue"
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$kit = (Get-ChildItem (Join-Path $aqui "..\kit pc caja") -Directory | Where-Object { $_.Name -like "v4.0*" } | Select-Object -First 1).FullName
$res = Join-Path $aqui "resultados"; New-Item -ItemType Directory -Force $res | Out-Null
$sal = Join-Path $res "prueba receptor de ordenes v4.0 sistema.txt"
$script:Fallos = 0; $script:Pasos = 0
function Dice($t) { $l = "{0:HH:mm:ss}  {1}" -f (Get-Date), $t; Write-Host $l; Add-Content -LiteralPath $sal -Value $l }
function Ok($cond, $texto) { $script:Pasos++; if ($cond) { Dice ("  OK    " + $texto) } else { $script:Fallos++; Dice ("  FALLO " + $texto) } }
function Info($texto) { Dice ("  info  " + $texto) }
function Volcar($titulo, $ruta, $ultimas = 40) { Dice ("--- " + $titulo + " (" + $ruta + ")"); if (Test-Path -LiteralPath $ruta) { foreach ($x in @(Get-Content -LiteralPath $ruta -Tail $ultimas -Encoding UTF8 -ErrorAction SilentlyContinue)) { Dice ("    " + $x) } } else { Dice "    (no existe)" } }
Dice ("Windows PowerShell " + $PSVersionTable.PSVersion + " en " + [Environment]::OSVersion.VersionString + "; kit: " + $kit)

$C = "C:\PantallaCliente"; $ordDir = "$C\ordenes"; $datDir = "$C\datos"; $base = "C:\ordenes-prueba"; $srv = "$base\srv2"; $gen = "$base\gen2"
New-Item -ItemType Directory -Force $base, $srv, $gen | Out-Null

# 1) cuenta normal (la cajera) e instalacion con el script REAL
$clave = "Kp-2026-xZ9!q"
$r = net user cajaprueba $clave /add 2>&1; Dice ("1) net user: " + ($r -join " "))
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $kit "1 crear accesos y arranque automatico.ps1") -Silencioso 2>&1 | ForEach-Object { Dice ("   paso1: " + $_) }
foreach ($n in @("15 ordenes.ps1", "funciones ordenes.ps1", "15b ordenes sesion.ps1", "orden clave publica.txt", "11 latido.ps1", "config.ps1", "funciones v3.ps1")) { Ok (Test-Path -LiteralPath (Join-Path $C $n)) ("1) el instalador copio " + $n + " a C:\PantallaCliente") }
Dice ("   ACL de la raiz: " + ((& icacls.exe $C 2>&1) -join " | "))

# red de seguridad: el nombre de la base REAL apunta a esta misma PC (nada escucha en el 443), asi que NADA de esta prueba puede llegar a la base real aunque algo use la direccion del kit
$hostsRuta = "$env:SystemRoot\System32\drivers\etc\hosts"; $hostsOrig = [IO.File]::ReadAllBytes($hostsRuta)
Add-Content -LiteralPath $hostsRuta -Value "`r`n127.0.0.1 dwlbcbtwdungyrykgahm.supabase.co" -Encoding ASCII
Dice "   hosts: la base real queda apuntando a 127.0.0.1 durante la prueba"

function Como-Normal($nombre, $comando, $segundos) {
  $o = "C:\Windows\Temp\salida-$nombre.txt"; Remove-Item $o -Force -ErrorAction SilentlyContinue
  $bat = "C:\Windows\Temp\corre-$nombre.cmd"
  Set-Content -LiteralPath $bat -Value ('@echo off' + "`r`n(" + $comando + ') > "' + $o + '" 2>&1')
  icacls.exe $bat /grant "cajaprueba:(RX)" 2>&1 | Out-Null
  icacls.exe C:\Windows\Temp /grant "cajaprueba:(OI)(CI)M" 2>&1 | Out-Null
  Set-Service seclogon -StartupType Manual -ErrorAction SilentlyContinue; Start-Service seclogon -ErrorAction SilentlyContinue
  $cred = New-Object System.Management.Automation.PSCredential(($env:COMPUTERNAME + "\cajaprueba"), (ConvertTo-SecureString $clave -AsPlainText -Force))
  $pr = $null
  try { $pr = Start-Process -FilePath "cmd.exe" -ArgumentList ('/c "' + $bat + '"') -Credential $cred -WorkingDirectory "C:\Windows\Temp" -LoadUserProfile -WindowStyle Hidden -PassThru -ErrorAction Stop }
  catch { Dice ("   NO SE PUDO LANZAR COMO CUENTA NORMAL: " + $_.Exception.Message); return $null }
  if ($segundos -gt 0) {
    if (-not $pr.WaitForExit($segundos * 1000)) { Dice "   (sigue corriendo tras el tiempo; se cierra)"; Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq $pr.Id } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Stop-Process -Id $pr.Id -Force -ErrorAction SilentlyContinue }
    if (Test-Path $o) { foreach ($x in @(Get-Content $o)) { Dice ("      [" + $nombre + "] " + $x) } }
  }
  return $pr
}

# 2) las dos tareas programadas con la funcion REAL del instalador
Dice "2) Tareas programadas del receptor"
. "$C\config.ps1"; . "$C\funciones.ps1"; . "$C\funciones v3.ps1"; . "$C\funciones ordenes.ps1"
$msg = ""; try { $msg = Registrar-Tareas-Ordenes } catch { $msg = "ERROR: " + $_.Exception.Message }
Dice ("   " + $msg)
Dice ("   Orden en sesion: grupo=" + (Get-ScheduledTask -TaskName "La Bomba Kit - Orden en sesion" -TaskPath "\La Bomba\").Principal.GroupId + " nivel=" + (Get-ScheduledTask -TaskName "La Bomba Kit - Orden en sesion" -TaskPath "\La Bomba\").Principal.RunLevel)
$t1 = Get-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue
$t2 = Get-ScheduledTask -TaskName "La Bomba Kit - Orden en sesion" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue
Ok (($null -ne $t1) -and ($t1.Principal.UserId -match "SYSTEM") -and ($t1.Principal.RunLevel -eq "Highest")) "2) la tarea Ordenes existe y corre como SYSTEM con privilegios maximos"
Ok (($null -ne $t1) -and (@($t1.Triggers).Count -eq 2)) "2) la tarea Ordenes arranca con Windows y se repite cada 5 min (2 disparadores)"
Ok (($null -ne $t1) -and ($t1.Settings.MultipleInstances -eq "IgnoreNew")) "2) la tarea Ordenes nunca corre dos copias (IgnoreNew)"
Ok (($null -ne $t2) -and ([string]$t2.Principal.GroupId -match "(^|\\)Users$|S-1-5-32-545") -and ($t2.Principal.RunLevel -eq "Limited")) "2) la tarea Orden en sesion corre con el grupo Usuarios, sin privilegios"
Ok (($null -ne $t2) -and (@($t2.Triggers | Where-Object { $_ }).Count -eq 0)) "2) la tarea Orden en sesion no tiene horario (solo la inicia el receptor)"
# reversa escrita: se quitan y se vuelven a crear
Unregister-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "La Bomba Kit - Orden en sesion" -TaskPath "\La Bomba\" -Confirm:$false -ErrorAction SilentlyContinue
Ok (-not (Get-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue)) "2) la REVERSA documentada (Unregister-ScheduledTask) quita las tareas"
$msg = Registrar-Tareas-Ordenes; Dice ("   " + $msg)
Ok ([bool](Get-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue)) "2) se vuelven a crear sin problema (idempotente)"

# 3) la tarea REAL arranca como SYSTEM, con la llave placeholder y sin identidad: inerte (no sondea, no manda nada)
Dice "3) La tarea real arranca inerte (llave placeholder del kit, PC sin enlazar)"
Remove-Item "$ordDir\ordenes.log", "$ordDir\estado.json" -Force -ErrorAction SilentlyContinue
Remove-Item "$datDir\equipo.json" -Force -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\"
$t = 0; while (-not (Test-Path "$ordDir\ordenes.log") -and $t -lt 40) { Start-Sleep -Seconds 1; $t++ }
Start-Sleep -Seconds 6
Volcar "ordenes.log" "$ordDir\ordenes.log" 10
$lg = [IO.File]::ReadAllText("$ordDir\ordenes.log", [Text.Encoding]::UTF8)
Ok ($lg -match "Receptor iniciado") "3) la tarea corrio el receptor (bitacora en $ordDir)"
Ok ($lg -match "privilegios de administrador: True") "3) corre con privilegios de administrador (SYSTEM), como se documenta"
Ok ($lg -match "no esta enlazada") "3) sin identidad no sondea la base"
$vivo = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match "15 ordenes" })
Ok ($vivo.Count -eq 1) ("3) hay UNA sola copia del receptor viva (" + $vivo.Count + ")")
Start-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue; Start-Sleep -Seconds 5
$vivo2 = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match "15 ordenes" })
Ok ($vivo2.Count -eq 1) "3) iniciar la tarea otra vez NO crea una segunda copia"
Stop-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -ErrorAction SilentlyContinue
foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match "15 ordenes" })) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
Unregister-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -Confirm:$false -ErrorAction SilentlyContinue   # que su repeticion de 5 min no corra durante el resto de la prueba

# 4) permisos: la cuenta normal LEE la carpeta de ordenes y NO puede escribir en ella ni tocar la llave publica
Dice "4) Permisos frente a la cuenta normal (cajaprueba)"
Dice ("   ACL de ordenes: " + ((& icacls.exe $ordDir 2>&1) -join " | "))
Como-Normal "perm" ('(type "' + $ordDir + '\ordenes.log" | find /c /v "") && echo LEE-LOG-SI & (echo x > "' + $ordDir + '\estado.json") && echo ESCRIBE-ESTADO-SI || echo ESCRIBE-ESTADO-NO & (echo x > "' + $ordDir + '\desactivadas") && echo CREA-DESACTIVADAS-SI || echo CREA-DESACTIVADAS-NO & (echo x > "' + $ordDir + '\latido ya.txt") && echo CREA-LATIDO-YA-SI || echo CREA-LATIDO-YA-NO & (echo x > "' + $C + '\orden clave publica.txt") && echo ESCRIBE-LLAVE-SI || echo ESCRIBE-LLAVE-NO & (echo x > "' + $C + '\15 ordenes.ps1") && echo ESCRIBE-RECEPTOR-SI || echo ESCRIBE-RECEPTOR-NO & (echo x > "' + $datDir + '\prueba-normal.txt") && echo ESCRIBE-DATOS-SI || echo ESCRIBE-DATOS-NO') 60 | Out-Null
$perm = Get-Content "C:\Windows\Temp\salida-perm.txt" -ErrorAction SilentlyContinue | Out-String
Ok ($perm -match "LEE-LOG-SI") "4) la cuenta normal puede LEER la bitacora del receptor"
Ok ($perm -match "ESCRIBE-ESTADO-NO") "4) la cuenta normal NO puede escribir el estado anti-repeticion (estado.json)"
Ok ($perm -match "CREA-DESACTIVADAS-NO") "4) la cuenta normal NO puede crear el archivo desactivadas"
Ok ($perm -match "CREA-LATIDO-YA-NO") "4) la cuenta normal NO puede crear la senal latido ya.txt"
Ok ($perm -match "ESCRIBE-LLAVE-NO") "4) la cuenta normal NO puede cambiar la llave publica"
Ok ($perm -match "ESCRIBE-RECEPTOR-NO") "4) la cuenta normal NO puede cambiar el receptor"
Ok ($perm -match "ESCRIBE-DATOS-SI") "4) la cuenta normal SI escribe en datos (lo necesita el latido)"

# 5) el receptor como SYSTEM con ordenes firmadas (llave de prueba) contra el servidor simulado
Dice "5) Receptor como SYSTEM con ordenes firmadas de prueba"
Push-Location (Join-Path $aqui "ordenes"); & node "firmar-casos.mjs" $gen "caja-soda" 2>&1 | ForEach-Object { Dice ("   node: " + $_) }; Pop-Location
$ident = "$base\equipo prueba2.json"
[IO.File]::WriteAllText($ident, (ConvertTo-Json -InputObject ([ordered]@{ estacion = "caja-soda"; token = "tok-prueba"; pc = $env:COMPUTERNAME })), (New-Object Text.UTF8Encoding($false)))
icacls.exe $base /grant "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" 2>&1 | Out-Null
$py = Start-Process -FilePath "python" -ArgumentList @(('"' + (Join-Path $aqui "ordenes\servidor-simulado.py") + '"'), "--dir", $srv, "--puerto", "8778", "--identidad", ('"' + $ident + '"')) -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 3
# cola: la orden 1 (ejecutar, script ok) y la 17 (latido_ya)
$c1 = [IO.File]::ReadAllText("$gen\caso-01-cola.json", [Text.Encoding]::UTF8) | ConvertFrom-Json
$c17 = [IO.File]::ReadAllText("$gen\caso-17-cola.json", [Text.Encoding]::UTF8) | ConvertFrom-Json
$s1 = [IO.File]::ReadAllText("$gen\caso-01-scripts.json", [Text.Encoding]::UTF8)
[IO.File]::WriteAllText("$srv\cola.json", (ConvertTo-Json -InputObject @($c1[0], $c17[0]) -Depth 8), (New-Object Text.UTF8Encoding($false)))
[IO.File]::WriteAllText("$srv\scripts.json", $s1, (New-Object Text.UTF8Encoding($false)))
$id1 = $c1[0].id; $id17 = $c17[0].id
# el latido REAL (cuenta normal, sin identidad) queda esperando; el receptor SYSTEM le sube la senal y debe recibir su ack
Remove-Item "$datDir\latido ya ack.txt", "$ordDir\latido ya.txt" -Force -ErrorAction SilentlyContinue
# la PC "enlazada" para el latido real: identidad de prueba (la base real esta bloqueada por el archivo hosts)
Copy-Item $ident "$datDir\equipo.json" -Force
Remove-Item "$datDir\latido.txt" -Force -ErrorAction SilentlyContinue
$lat = Como-Normal "latido" ('powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $C + '\11 latido.ps1"') 0
$t = 0; while (-not (Test-Path "$datDir\latido.txt") -and $t -lt 120) { Start-Sleep -Seconds 2; $t += 2 }
Start-Sleep -Seconds 4
Dice ("   el latido real dio su primera vuelta tras ~" + $t + " s")
Volcar "latido.txt (latido real con identidad de prueba)" "$datDir\latido.txt" 6
Remove-Item "$base\system-salida.txt" -Force -ErrorAction SilentlyContinue
$args5 = '/c ""' + $env:SystemRoot + '\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "' + $C + '\15 ordenes.ps1" -Prueba -UnaVez -UrlBase http://127.0.0.1:8778 -CarpetaOrdenes "' + $ordDir + '" -CarpetaDatos "' + $datDir + '" -ArchivoClave "' + $gen + '\clave.txt" -IdentidadPrueba "' + $ident + '" > "' + $base + '\system-salida.txt" 2>&1"'
$acc = New-ScheduledTaskAction -Execute "cmd.exe" -Argument $args5
$pri = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName "PruebaSystemOrdenes" -Action $acc -Principal $pri -Force | Out-Null
Start-ScheduledTask -TaskName "PruebaSystemOrdenes"
$t = 0; do { Start-Sleep -Seconds 2; $t += 2; $st = (Get-ScheduledTask -TaskName "PruebaSystemOrdenes").State } while ($st -eq "Running" -and $t -lt 240)
Dice ("   la tarea SYSTEM termino tras ~" + $t + " s (estado " + $st + ")")
Volcar "salida del receptor SYSTEM" "$base\system-salida.txt" 40
$rr = @(); if (Test-Path "$srv\resultados.jsonl") { $rr = @(Get-Content "$srv\resultados.jsonl" -Encoding UTF8 | Where-Object { $_.Trim() } | ForEach-Object { $_ | ConvertFrom-Json }) }
$r1 = @($rr | Where-Object { $_.orden -eq $id1 }); $r17 = @($rr | Where-Object { $_.orden -eq $id17 })
Ok (($r1.Count -eq 1) -and ($r1[0].estado -eq "ejecutada")) ("5) como SYSTEM: la orden firmada 'ejecutar' se ejecuto: " + $(if ($r1.Count) { $r1[0].estado + " / " + $r1[0].resultado } else { "sin resultado" }))
Ok (($r1.Count -eq 1) -and ([string]$r1[0].salida -match 'usuario: (SYSTEM|.*\$)')) ("5) el script corrio como la cuenta del sistema: " + $(if ($r1.Count) { (([string]$r1[0].salida) -split "`n" | Where-Object { $_ -match "usuario" } | Select-Object -First 1) } else { "" }))
Ok (($r17.Count -eq 1) -and ($r17[0].estado -eq "ejecutada")) ("5) latido_ya: el latido REAL (cuenta normal) leyo la senal que dejo SYSTEM y respondio: " + $(if ($r17.Count) { $r17[0].estado + " / " + $r17[0].resultado } else { "sin resultado" }))
if (Test-Path "$datDir\latido ya ack.txt") { Info ("ack del latido: " + (Get-Content "$datDir\latido ya ack.txt" -Raw).Trim()) }
Volcar "arranque.txt (latido real)" "$datDir\arranque.txt" 12
Ok (Test-Path "$ordDir\estado.json") "5) SYSTEM guardo el estado anti-repeticion en la carpeta protegida"
$ac = (& icacls.exe "$ordDir\estado.json" 2>&1) -join " | "
Dice ("   ACL de estado.json: " + $ac)
$derU = ([regex]::Match($ac, 'Users:((?:\([A-Z,]+\))+)').Groups[1].Value -split '[()]' | Where-Object { $_ -and $_ -notin @("I", "OI", "CI", "IO", "NP") })
Dice ("   derechos de Users sobre estado.json: " + ($derU -join ","))
Ok (($derU.Count -gt 0) -and -not (@($derU | Where-Object { $_ -match '^(F|M|W|WD|AD|GA|GW|DC|D|WDAC|WO)$' }).Count)) "5) el estado.json no es escribible por el grupo Usuarios"
Ok (-not (Test-Path "$ordDir\trabajo\$id1.ps1")) "5) el script temporal se borro"
Volcar "ordenes.log" "$ordDir\ordenes.log" 25
if ($lat) { Stop-Process -Id $lat.Id -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match "11 latido" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

# 6) ayudante en sesion: informativo (el ejecutor de GitHub puede no tener una sesion de escritorio para la tarea del grupo Usuarios)
Dice "6) Ayudante en sesion (informativo)"
$o18 = [IO.File]::ReadAllText("$gen\caso-18-cola.json", [Text.Encoding]::UTF8) | ConvertFrom-Json
[IO.File]::WriteAllText("$srv\cola.json", (ConvertTo-Json -InputObject @($o18[0]) -Depth 8), (New-Object Text.UTF8Encoding($false)))
Remove-Item "$base\system-salida.txt" -Force -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName "PruebaSystemOrdenes"
$t = 0; do { Start-Sleep -Seconds 2; $t += 2; $st = (Get-ScheduledTask -TaskName "PruebaSystemOrdenes").State } while ($st -eq "Running" -and $t -lt 240)
$rr = @(Get-Content "$srv\resultados.jsonl" -Encoding UTF8 | Where-Object { $_.Trim() } | ForEach-Object { $_ | ConvertFrom-Json })
$r18 = @($rr | Where-Object { $_.orden -eq $o18[0].id })
Ok ($r18.Count -eq 1) ("6) diagnostico: la PC reporto un resultado: " + $(if ($r18.Count) { $r18[0].estado + " / " + $r18[0].resultado } else { "sin resultado" }))
if ($r18.Count) { Ok ([string]$r18[0].salida -match "DIAGNOSTICO del receptor") "6) y trae el diagnostico del receptor (tareas, procesos, llaves, bitacora)" }
Info ("sesion: " + $(if ($r18.Count) { $r18[0].resultado } else { "" }))

Unregister-ScheduledTask -TaskName "PruebaSystemOrdenes" -Confirm:$false -ErrorAction SilentlyContinue
Remove-Item "$datDir\equipo.json" -Force -ErrorAction SilentlyContinue
try { [IO.File]::WriteAllBytes($hostsRuta, $hostsOrig) } catch { $null = 1 }
Unregister-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "La Bomba Kit - Orden en sesion" -TaskPath "\La Bomba\" -Confirm:$false -ErrorAction SilentlyContinue
try { Stop-Process -Id $py.Id -Force -ErrorAction SilentlyContinue } catch { $null = 1 }
Copy-Item "$ordDir\ordenes.log" (Join-Path $res "ordenes bitacora sistema.log") -Force -ErrorAction SilentlyContinue
Dice ("RESULTADO: " + ($script:Pasos - $script:Fallos) + " de " + $script:Pasos + " comprobaciones correctas; fallos: " + $script:Fallos)
if ($script:Fallos -gt 0) { exit 1 }
