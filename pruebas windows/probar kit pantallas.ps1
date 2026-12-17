# PRUEBA DEL KIT DE PANTALLAS p1.0 en Windows real (GitHub Actions windows-latest, Windows PowerShell 5.1).
# No instala nada en la PC ni toca la red: corre el reproductor con un programa de mentira (stub) en lugar de VLC, el vigilante de red en modo de prueba y las funciones de identidad,
# todo dentro de una carpeta temporal. Falla (codigo 1) si algo no se cumple.
$ErrorActionPreference = "Continue"
$kit = (Resolve-Path (Join-Path $PSScriptRoot "..\kit pc pantallas\v1.0 pantallas de la Soda 17 dic")).Path
$res = Join-Path $PSScriptRoot "resultados"; New-Item -ItemType Directory -Force -Path $res | Out-Null
$informe = Join-Path $res "kit pantallas.txt"
$script:Fallos = New-Object System.Collections.Generic.List[string]
$script:Total = 0
function Log($t) { Write-Host $t; Add-Content -LiteralPath $informe -Value $t }
function Prueba($nombre, $condicion, $detalle = "") {
  $script:Total++
  if ($condicion) { Log ("OK    " + $nombre) } else { Log ("FALLO " + $nombre + " " + $detalle); $script:Fallos.Add($nombre) }
}
function Esperar($bloque, $segundos) { $fin = (Get-Date).AddSeconds($segundos); while ((Get-Date) -lt $fin) { try { if (& $bloque) { return $true } } catch { $null = 1 }; Start-Sleep -Milliseconds 700 }; return $false }
function Json($ruta) { return ([IO.File]::ReadAllText($ruta, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json }
Remove-Item -LiteralPath $informe -Force -ErrorAction SilentlyContinue
Log ("Kit bajo prueba: " + $kit + "   PowerShell " + $PSVersionTable.PSVersion)

# 1) Todos los scripts del kit se leen sin errores de sintaxis
foreach ($f in @(Get-ChildItem -LiteralPath $kit -File -Filter "*.ps1")) {
  $errs = $null; $tok = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$tok, [ref]$errs)
  Prueba ("sintaxis: " + $f.Name) (@($errs).Count -eq 0) (($errs | ForEach-Object { "linea " + $_.Extent.StartLineNumber + ": " + $_.Message }) -join " | ")
}
# solo ASCII en los scripts nuevos (regla del kit)
foreach ($n in @("0 abrir caja y pantalla.ps1", "31 red.ps1", "funciones pantallas.ps1", "6 reparar.ps1", "7 salir.ps1", "10 diagnostico.ps1", "25 ajustes de version.ps1")) {
  $bytes = [IO.File]::ReadAllBytes((Join-Path $kit $n)); $malos = @($bytes | Where-Object { $_ -gt 127 }).Count
  Prueba ("solo ASCII: " + $n) ($malos -eq 0) ($malos.ToString() + " byte(s) no ASCII")
}

# 2) El paquete esta completo y la identidad acepta la estacion de las pantallas
$tmp = Join-Path $env:TEMP ("pantallas-prueba-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$prueba1 = @"
`$ErrorActionPreference = 'Stop'
. '$kit\config.ps1'
. '$kit\funciones.ps1'
. '$kit\funciones v3.ps1'
. '$kit\funciones pantallas.ps1'
`$faltan = @(Verificar-Paquete)
'FALTAN=' + (`$faltan -join ';')
`$ArchivoIdentidad = '$tmp\equipo.json'
[IO.File]::WriteAllText(`$ArchivoIdentidad, ('{"estacion":"pantallas-soda","token":"x","pc":"' + `$env:COMPUTERNAME + '"}'))
'IDENT=' + (Estado-Identidad).Estado
'NOMBRE=' + (Nombre-Estacion 'pantallas-soda')
'PISTA=' + (Pista-Estacion '')
'MODO=' + `$ModoPantallas
'VERSION=' + `$VersionKit
"@
Set-Content -LiteralPath "$tmp\prueba1.ps1" -Value $prueba1 -Encoding UTF8
$o = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$tmp\prueba1.ps1" 2>&1 | Out-String)
Log ("Salida de la prueba de paquete e identidad:`r`n" + $o)
Prueba "paquete completo (Verificar-Paquete no devuelve faltantes)" ($o -match "FALTAN=\s*[\r\n]")
Prueba "identidad pantallas-soda reconocida como ok" ($o -match "IDENT=ok")
Prueba "Pista-Estacion devuelve pantallas-soda en modo pantallas" ($o -match "PISTA=pantallas-soda")
Prueba "modo pantallas activo y version p1.1" (($o -match "MODO=True") -and ($o -match "VERSION=p1\.1"))

# 3) Listas de videos, huella y argumentos de VLC
$r = Join-Path $tmp "r"; $vid = Join-Path $r "videos"; $dat = Join-Path $r "datos"
foreach ($d in @("$vid\tv1", "$vid\tv2", "$vid\Pantalla 3", "$vid\otra carpeta", $dat)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
[IO.File]::WriteAllBytes("$vid\tv1\a.mp4", [byte[]](1..50)); [IO.File]::WriteAllBytes("$vid\tv2\b.mp4", [byte[]](1..60)); [IO.File]::WriteAllBytes("$vid\Pantalla 3\c.mkv", [byte[]](1..70)); [IO.File]::WriteAllBytes("$vid\otra carpeta\x.mp4", [byte[]](1..5)); [IO.File]::WriteAllBytes("$vid\comun.mp4", [byte[]](1..9)); [IO.File]::WriteAllBytes("$vid\notas.txt", [byte[]](1..3))
$prueba2 = @"
`$ErrorActionPreference = 'Stop'
. '$kit\config.ps1'
. '$kit\funciones pantallas.ps1'
`$script:PanEdadMin = 0
`$l = Pan-Listas '$vid'
'PROPIAS=' + ((`$l.Propias.Keys | Sort-Object) -join ',')
'COMUNES=' + @(`$l.Comunes).Count
'TV3=' + @(`$l.Propias[3]).Count
`$f1 = Pan-Firma `$l.Propias[1]; `$f1b = Pan-Firma `$l.Propias[1]; `$f2 = Pan-Firma `$l.Propias[2]
'FIRMA_ESTABLE=' + (`$f1 -eq `$f1b)
'FIRMA_DISTINTA=' + (`$f1 -ne `$f2)
`$a = Pan-Argumentos-Vlc 'C:\x\tv1.m3u8' 1 `$true
'ARGS=' + (`$a -join ' ')
"@
Set-Content -LiteralPath "$tmp\prueba2.ps1" -Value $prueba2 -Encoding UTF8
$o2 = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$tmp\prueba2.ps1" 2>&1 | Out-String)
Log ("Salida de la prueba de listas:`r`n" + $o2)
Prueba "listas propias tv1, tv2 y 'Pantalla 3' (y no 'otra carpeta')" ($o2 -match "PROPIAS=1,2,3")
Prueba "un video suelto comun y .txt ignorado" ($o2 -match "COMUNES=1")
Prueba "extension .mkv aceptada en Pantalla 3" ($o2 -match "TV3=1")
Prueba "la huella de la lista es estable y distinta entre listas" (($o2 -match "FIRMA_ESTABLE=True") -and ($o2 -match "FIRMA_DISTINTA=True"))
Prueba "argumentos de VLC: bucle, pantalla completa, pantalla 1, sin audio, lista entre comillas" (($o2 -match "--loop") -and ($o2 -match "--fullscreen") -and ($o2 -match "screennumber=1") -and ($o2 -match "--no-audio") -and ($o2 -match '"C:\\x\\tv1\.m3u8"'))

# 3b) Iconos nuevos: se escriben y son .ico validos
$prueba4 = @"
`$ErrorActionPreference = 'Stop'
. '$kit\config.ps1'
. '$kit\funciones pantallas.ps1'
'ICONOS=' + (Pan-Iconos '$tmp\kitinst')
foreach (`$n in 'actualizar-kit.ico','reparar.ico') { `$b = [IO.File]::ReadAllBytes('$tmp\kitinst\iconos\' + `$n); 'ICO ' + `$n + '=' + (`$b[0] -eq 0 -and `$b[2] -eq 1 -and `$b.Length -gt 1000) }
"@
Set-Content -LiteralPath "$tmp\prueba4.ps1" -Value $prueba4 -Encoding UTF8
$o5 = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$tmp\prueba4.ps1" 2>&1 | Out-String)
Log ("Iconos: " + $o5)
Prueba "iconos de Reparar y Actualizar kit se escriben como .ico validos" (($o5 -match "ICONOS=iconos listos") -and ($o5 -match "ICO actualizar-kit.ico=True") -and ($o5 -match "ICO reparar.ico=True"))

# 4) El reproductor con un programa de mentira: arranca, se recupera, atiende la orden de reinicio y detecta videos nuevos
$stub = Join-Path $tmp "vlc falso.cmd"
Set-Content -LiteralPath $stub -Value "@echo off`r`nping -n 900 127.0.0.1 >nul" -Encoding ASCII
$sup = Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ('"' + (Join-Path $kit "0 abrir caja y pantalla.ps1") + '"'), "-Prueba", "-Raiz", ('"' + $r + '"'), "-Reproductor", ('"' + $stub + '"'), "-Segundos", "2") -PassThru -WindowStyle Hidden
$pj = Join-Path $dat "pantallas.json"
$ok = Esperar { (Test-Path -LiteralPath $pj) -and ((Json $pj).tvs | Where-Object { $_.tv -eq 1 -and $_.corre }) } 60
Prueba "el reproductor deja pantallas.json con la TV1 reproduciendo" $ok
if (-not $ok) { try { Log ("reproductor.txt:`r`n" + [IO.File]::ReadAllText("$dat\reproductor.txt")) } catch { Log "sin reproductor.txt" } }
$j = $null; try { $j = Json $pj } catch { $null = 1 }
if ($j) {
  $tv1 = @($j.tvs | Where-Object { $_.tv -eq 1 })[0]
  Prueba "TV1: tiene pid y 1 video" (($tv1.pid -gt 0) -and ($tv1.videos -eq 1)) ("pid=" + $tv1.pid + " videos=" + $tv1.videos)
  Prueba "se uso una pantalla por televisor segun las pantallas conectadas" (@($j.tvs | Where-Object { $_.corre }).Count -le [int]$j.pantallas) ("pantallas=" + $j.pantallas)
  Log ("pantallas.json: " + ($j | ConvertTo-Json -Compress -Depth 4))
}
Prueba "se escribio la lista m3u8 de la TV1 con el video" ((Test-Path "$dat\listas\tv1.m3u8") -and ((Get-Content "$dat\listas\tv1.m3u8" -Raw) -match "a\.mp4"))
# matar el reproductor de la TV1: debe volver a abrirse solo
$pid1 = 0; if ($j) { $pid1 = [int](@($j.tvs | Where-Object { $_.tv -eq 1 })[0].pid) }
if ($pid1 -gt 0) { & taskkill.exe /PID $pid1 /T /F 2>&1 | Out-Null }
$ok = Esperar { $x = Json $pj; $t = @($x.tvs | Where-Object { $_.tv -eq 1 })[0]; $t.corre -and ($t.pid -ne $pid1) -and ($t.reinicios -ge 1) } 60
Prueba "si el reproductor se cierra se vuelve a abrir solo (reinicios >= 1, otro pid)" $ok
# orden de reinicio (marca datos\reiniciar reproductor.flag)
$epoch = [int64][Math]::Floor(([DateTime]::UtcNow - (New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc))).TotalSeconds)
$pidAntes = [int](@((Json $pj).tvs | Where-Object { $_.tv -eq 1 })[0].pid)
[IO.File]::WriteAllText("$dat\reiniciar reproductor.flag", [string]$epoch)
$ok = Esperar { $x = Json $pj; ([int64]$x.atendido -ge $epoch) -and (@($x.tvs | Where-Object { $_.tv -eq 1 })[0].corre) -and (@($x.tvs | Where-Object { $_.tv -eq 1 })[0].pid -ne $pidAntes) } 60
Prueba "la marca de reinicio se atiende (atendido = epoch, otro pid) y la marca se borra" ($ok -and -not (Test-Path "$dat\reiniciar reproductor.flag"))
# videos nuevos: la huella cambia y el reproductor de ese televisor se reinicia con la lista nueva
$pidAntes = [int](@((Json $pj).tvs | Where-Object { $_.tv -eq 1 })[0].pid)
[IO.File]::WriteAllBytes("$vid\tv1\nuevo.mp4", [byte[]](1..80))
$ok = Esperar { $x = Json $pj; $t = @($x.tvs | Where-Object { $_.tv -eq 1 })[0]; ($t.videos -eq 2) -and $t.corre -and ($t.pid -ne $pidAntes) } 60
Prueba "al agregar un video la TV1 se reinicia con 2 videos" $ok
Prueba "la lista m3u8 incluye el video nuevo" ((Get-Content "$dat\listas\tv1.m3u8" -Raw) -match "nuevo\.mp4")

# 4b) La orden "reiniciar_caja" en la sesion (15b) reinicia los reproductores
$idOrden = [guid]::NewGuid().ToString()
$ord = Join-Path $tmp "ordenes"; New-Item -ItemType Directory -Force -Path $ord | Out-Null
$epoch2 = [int64][Math]::Floor(([DateTime]::UtcNow - (New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc))).TotalSeconds)
[IO.File]::WriteAllText("$ord\sesion pedido.json", (ConvertTo-Json -Compress -InputObject ([ordered]@{ id = $idOrden; accion = "reiniciar_caja"; creado = $epoch2 })))
$p15 = Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ('"' + (Join-Path $kit "15b ordenes sesion.ps1") + '"'), "-Prueba", "-CarpetaOrdenes", ('"' + $ord + '"'), "-CarpetaDatos", ('"' + $dat + '"')) -PassThru -WindowStyle Hidden
[void]$p15.WaitForExit(120000)
$rr = $null; try { $rr = Json "$dat\orden sesion resultado.json" } catch { $null = 1 }
Prueba "orden reiniciar_caja respondida ok por la sesion" ($rr -and $rr.ok -and ([string]$rr.id -eq $idOrden) -and ([string]$rr.msg -match "reproductores reiniciados")) ($(if ($rr) { $rr.msg } else { "sin resultado" }))

# 4c) El latido lee pantallas.json y red.json: la parte nueva se prueba por separado
$prueba3 = @"
`$ErrorActionPreference = 'Stop'
`$Datos = '$dat'
`$detalle = [ordered]@{}
`$pj = ([IO.File]::ReadAllText("`$Datos\pantallas.json", [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json
`$tvl = @(`$pj.tvs)
`$detalle["pan"] = [ordered]@{ n = [int]`$pj.pantallas; act = @(`$tvl | Where-Object { `$_.estado -ne "sin pantalla" -and `$_.estado -ne "sin videos" }).Count; ok = @(`$tvl | Where-Object { `$_.corre }).Count; v = [int]((`$tvl | Measure-Object -Property videos -Sum).Sum); r = [int]((`$tvl | Measure-Object -Property reinicios -Sum).Sum); hace_s = [int]((Get-Date) - [DateTime]::Parse([string]`$pj.ts)).TotalSeconds }
'PAN=' + (`$detalle["pan"] | ConvertTo-Json -Compress)
"@
Set-Content -LiteralPath "$tmp\prueba3.ps1" -Value $prueba3 -Encoding UTF8
$o3 = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$tmp\prueba3.ps1" 2>&1 | Out-String)
Log ("Resumen que veria el latido: " + $o3)
Prueba "el resumen para el latido se arma (pan con n, act, ok, v, r)" ($o3 -match '"ok":\d' -and $o3 -match '"v":\d')
# el bloque real del latido debe existir en 11 latido.ps1
$lat = [IO.File]::ReadAllText((Join-Path $kit "11 latido.ps1"))
Prueba "11 latido.ps1 manda pan y red al panel" (($lat -match 'detalle\["pan"\]') -and ($lat -match 'detalle\["red"\]'))

# detener el reproductor de mentira
try { Stop-Process -Id $sup.Id -Force -ErrorAction SilentlyContinue } catch { $null = 1 }
foreach ($q in @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*vlc falso.cmd*" -or $_.CommandLine -like "*ping -n 900*" })) { & taskkill.exe /PID $q.ProcessId /T /F 2>&1 | Out-Null }

# 5) Vigilante de red en modo de prueba
$dat2 = Join-Path $tmp "red1"; New-Item -ItemType Directory -Force -Path $dat2 | Out-Null
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $kit "31 red.ps1") -Una -Prueba -CarpetaDatos $dat2 2>&1 | Out-Null
$rj = $null; try { $rj = Json "$dat2\red.json" } catch { $null = 1 }
Prueba "red: con internet real deja red.json con ok y via" ($rj -and ($null -ne $rj.ok) -and ($rj.via)) ($(if ($rj) { ($rj | ConvertTo-Json -Compress) } else { "sin red.json" }))
$dat3 = Join-Path $tmp "red2"; New-Item -ItemType Directory -Force -Path $dat3 | Out-Null
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $kit "31 red.ps1") -Prueba -CarpetaDatos $dat3 -Simular caida -Vueltas 14 -Segundos 1 2>&1 | Out-Null
$lr = ""; try { $lr = [IO.File]::ReadAllText("$dat3\red.txt") } catch { $null = 1 }
Log ("red.txt (caida simulada):`r`n" + $lr)
$rj2 = $null; try { $rj2 = Json "$dat3\red.json" } catch { $null = 1 }
Prueba "red: con la caida simulada empieza la busqueda y sube la escalera" (($lr -match "Empieza la busqueda") -and ($lr -match "\[prueba\]|WiFi: no hay|WiFi:") -and $rj2 -and ($rj2.fallos -ge 10) -and (-not $rj2.ok))
Prueba "red: nunca toca la red en modo de prueba (no hay lineas de adaptador activado o reiniciado de verdad)" (($lr -notmatch "Adaptador activado") -and ($lr -notmatch "Adaptador reiniciado") -and ($lr -notmatch "Direccion renovada"))
$dat4 = Join-Path $tmp "red3"; New-Item -ItemType Directory -Force -Path $dat4 | Out-Null
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $kit "31 red.ps1") -Prueba -CarpetaDatos $dat4 -Simular caida-luego-ok -Vueltas 8 -Segundos 1 2>&1 | Out-Null
$lr2 = ""; try { $lr2 = [IO.File]::ReadAllText("$dat4\red.txt") } catch { $null = 1 }
Log ("red.txt (caida y recuperacion simuladas):`r`n" + $lr2)
Prueba "red: cuando vuelve la red lo anota como recuperado" ($lr2 -match "Internet recuperado")

# 6) Diagnostico y reparar leen sin cambiar nada (diagnostico escribe su archivo)
$o4 = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $kit "10 diagnostico.ps1") -Silencioso 2>&1 | Out-String)
Log ("Diagnostico (primeras lineas): " + ($o4 -split "`r?`n" | Select-Object -First 8) -join " | ")
Prueba "10 diagnostico.ps1 corre y trae el modo de pantallas" (($o4 -match "DIAGNOSTICO de la mini PC") -and ($o4 -match "MODO: pantallas"))

Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
Log ""
Log ("RESULTADO: " + ($script:Total - $script:Fallos.Count) + " de " + $script:Total + " pruebas bien" + $(if ($script:Fallos.Count -gt 0) { "; FALLARON: " + ($script:Fallos -join " | ") } else { "" }))
if ($script:Fallos.Count -gt 0) { exit 1 }
exit 0
