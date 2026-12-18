# PRUEBA DEL PLAN "KIT SIN CUADROS" (18 dic 2026) en Windows real (GitHub Actions windows-latest, Windows PowerShell 5.1, administrador).
# Cubre, para el kit de caja (v4.3) y el kit de pantallas (v1.0): sintaxis; blindaje sin UAC/SmartScreen/Defender/cortafuegos; acciones nuevas del canal de ordenes
# (abrir_programa, cerrar_programa, reiniciar_programa, leer_registro) y su catalogo cerrado; que Dialogo/Pausa/Pedir-Admin nunca muestren nada bajo SYSTEM (prueba
# real con una tarea programada SYSTEM, no una suposicion); politicas de Chrome/Edge nuevas; vlcrc y banderas de VLC; Windows Update sin aviso de reinicio con
# sesion abierta; y Unblock-File del paquete. NO toca UAC, SmartScreen, Defender ni el cortafuegos de Windows: eso sigue fuera de alcance, sin excepcion.
$ErrorActionPreference = "Continue"
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$res = Join-Path $aqui "resultados"; New-Item -ItemType Directory -Force -Path $res | Out-Null
$informe = Join-Path $res "kit sin cuadros.txt"
Remove-Item -LiteralPath $informe -Force -ErrorAction SilentlyContinue
$script:Fallos = New-Object System.Collections.Generic.List[string]
$script:Total = 0
function Log($t) { Write-Host $t; Add-Content -LiteralPath $informe -Value $t }
function Prueba($nombre, $condicion, $detalle = "") {
  $script:Total++
  if ($condicion) { Log ("OK    " + $nombre) } else { Log ("FALLO " + $nombre + " " + $detalle); $script:Fallos.Add($nombre) }
}

$kitCaja = (Resolve-Path (Join-Path $aqui "..\kit pc caja\v4.3 llave permanente y wifi 5 dic")).Path
$kitPant = (Resolve-Path (Join-Path $aqui "..\kit pc pantallas\v1.0 pantallas de la Soda 17 dic")).Path
Log ("Kit de caja: " + $kitCaja)
Log ("Kit de pantallas: " + $kitPant)
Log ("Windows PowerShell " + $PSVersionTable.PSVersion + " en " + [Environment]::OSVersion.VersionString)

# ===================== 1) Sintaxis de TODOS los scripts tocados (los dos kits) =====================
foreach ($kit in @($kitCaja, $kitPant)) {
  foreach ($f in @(Get-ChildItem -LiteralPath $kit -File -Filter "*.ps1")) {
    $errs = $null; $tok = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$tok, [ref]$errs)
    Prueba ("sintaxis: " + (Split-Path -Leaf $kit) + "\" + $f.Name) (@($errs).Count -eq 0) (($errs | ForEach-Object { "linea " + $_.Extent.StartLineNumber + ": " + $_.Message }) -join " | ")
  }
  # "programas permitidos.json" debe ser JSON valido
  try { $null = (Get-Content -LiteralPath (Join-Path $kit "programas permitidos.json") -Raw -Encoding UTF8) | ConvertFrom-Json; Prueba ("JSON valido: programas permitidos.json (" + (Split-Path -Leaf $kit) + ")") $true }
  catch { Prueba ("JSON valido: programas permitidos.json (" + (Split-Path -Leaf $kit) + ")") $false $_.Exception.Message }
}

# ===================== 2) Blindaje estatico: ni Read-Host ni MessageBox/ShowDialog crudos en las rutas de orden y OTA =====================
# Dialogo/Pausa/Pedir-Admin SI pueden aparecer (ahora se protegen solos con Sesion-Interactiva, probado como SYSTEM en la seccion 5); lo que nunca debe
# aparecer en estos archivos es una ventana o una espera de teclado escrita directo, sin pasar por esas funciones protegidas.
$rutasOrdenOta = @("15 ordenes.ps1", "15b ordenes sesion.ps1", "20 actualizador.ps1", "27 asegurar ordenes.ps1", "25 ajustes de version.ps1", "funciones ordenes.ps1")
foreach ($kit in @($kitCaja, $kitPant)) {
  foreach ($n in $rutasOrdenOta) {
    $ruta = Join-Path $kit $n
    if (-not (Test-Path -LiteralPath $ruta)) { Prueba ("existe " + $n + " (" + (Split-Path -Leaf $kit) + ")") $false; continue }
    $txt = Get-Content -LiteralPath $ruta -Raw -Encoding UTF8
    $malRaw = [regex]::Matches($txt, 'Read-Host|MessageBox|\.ShowDialog\(')
    Prueba ("sin Read-Host/MessageBox/ShowDialog crudo: " + $n + " (" + (Split-Path -Leaf $kit) + ")") ($malRaw.Count -eq 0) ($malRaw.Count.ToString() + " coincidencia(s)")
  }
  # Pausa/Dialogo/Pedir-Admin deben traer el guardian "Sesion-Interactiva" en su propia definicion
  foreach ($n in @("funciones.ps1", "funciones v3.ps1")) {
    $txt = Get-Content -LiteralPath (Join-Path $kit $n) -Raw -Encoding UTF8
    Prueba ("funciones protegidas con Sesion-Interactiva: " + $n + " (" + (Split-Path -Leaf $kit) + ")") ($txt -match 'function Sesion-Interactiva' -or $txt -match 'Sesion-Interactiva')
  }
}

# ===================== 3) Catalogo de acciones nuevas del canal de ordenes =====================
foreach ($kit in @($kitCaja, $kitPant)) {
  $nombreKit = Split-Path -Leaf $kit
  . (Join-Path $kit "funciones ordenes.ps1")
  foreach ($a in @("abrir_programa", "cerrar_programa", "reiniciar_programa", "leer_registro")) {
    Prueba ("accion nueva en la lista cerrada: " + $a + " (" + $nombreKit + ")") ($script:OrdAcciones -ccontains $a)
  }
  $script:OrdRaizProgramas = $kit

  # 3a) parametros validos / invalidos de las acciones nuevas (misma funcion que usa el receptor real)
  function OConP($accion, $params) { return [pscustomobject]@{ accion = $accion; parametros = [pscustomobject]$params } }
  $cat = (Get-Content -LiteralPath (Join-Path $kit "programas permitidos.json") -Raw -Encoding UTF8) | ConvertFrom-Json
  $progsValidos = @($cat.PSObject.Properties.Name | Where-Object { $_ -notlike "_*" })
  Prueba ("hay al menos un programa en el catalogo (" + $nombreKit + ")") ($progsValidos.Count -gt 0)
  foreach ($prog in $progsValidos) {
    $m = Ord-Parametros-Validos (OConP "abrir_programa" @{ programa = $prog })
    Prueba ("abrir_programa '" + $prog + "' ACEPTADO (" + $nombreKit + ")") ($null -eq $m) $m
  }
  $m = Ord-Parametros-Validos (OConP "abrir_programa" @{ programa = "no-existe-en-el-catalogo" })
  Prueba ("abrir_programa con programa fuera del catalogo RECHAZADO (" + $nombreKit + ")") ($null -ne $m)
  $m = Ord-Parametros-Validos (OConP "cerrar_programa" @{ programa = "_comentario" })
  Prueba ("cerrar_programa con la clave de comentario del JSON RECHAZADO (" + $nombreKit + ")") ($null -ne $m)
  $m = Ord-Parametros-Validos (OConP "abrir_programa" @{})
  Prueba ("abrir_programa sin parametro 'programa' RECHAZADO (" + $nombreKit + ")") ($null -ne $m)
  $m = Ord-Parametros-Validos (OConP "reiniciar_programa" @{ programa = $progsValidos[0]; extra = "x" })
  Prueba ("reiniciar_programa con un parametro de mas RECHAZADO (" + $nombreKit + ")") ($null -ne $m)

  foreach ($arch in $script:OrdArchivosRegistro) {
    $m = Ord-Parametros-Validos (OConP "leer_registro" @{ archivo = $arch })
    Prueba ("leer_registro '" + $arch + "' ACEPTADO (" + $nombreKit + ")") ($null -eq $m) $m
  }
  $m = Ord-Parametros-Validos (OConP "leer_registro" @{ archivo = "equipo.json" })
  Prueba ("leer_registro equipo.json (fuera de la lista) RECHAZADO (" + $nombreKit + ")") ($null -ne $m)
  $m = Ord-Parametros-Validos (OConP "leer_registro" @{ archivo = "..\..\windows\win.ini" })
  Prueba ("leer_registro con ruta (..\) RECHAZADO (" + $nombreKit + ")") ($null -ne $m)
  $m = Ord-Parametros-Validos (OConP "leer_registro" @{ archivo = "ordenes.log"; lineas = "500" })
  Prueba ("leer_registro con lineas fuera de 1-400 RECHAZADO (" + $nombreKit + ")") ($null -ne $m)
  $m = Ord-Parametros-Validos (OConP "leer_registro" @{ archivo = "ordenes.log"; lineas = "50" })
  Prueba ("leer_registro con lineas validas ACEPTADO (" + $nombreKit + ")") ($null -eq $m) $m
}

# ===================== 4) programas permitidos.json: Ord-Entrada-Programa / Ord-Programa-Valido =====================
foreach ($kit in @($kitCaja, $kitPant)) {
  $nombreKit = Split-Path -Leaf $kit
  . (Join-Path $kit "funciones ordenes.ps1")
  Prueba ("'_comentario' no es un programa valido (" + $nombreKit + ")") (-not (Ord-Programa-Valido "_comentario" $kit))
  Prueba ("'latido' es un programa valido (" + $nombreKit + ")") (Ord-Programa-Valido "latido" $kit)
  $e = Ord-Entrada-Programa "latido" $kit
  Prueba ("entrada de 'latido' trae 'tarea' (" + $nombreKit + ")") ([bool]$e.tarea)
}

# ===================== 5) PRUEBA SIN CUADROS: Dialogo/Pausa/Pedir-Admin bajo SYSTEM real (tarea programada), no una suposicion =====================
foreach ($kit in @($kitCaja, $kitPant)) {
  $nombreKit = Split-Path -Leaf $kit
  $marca = Join-Path $env:TEMP ("sin-cuadros-" + (Split-Path -Leaf $kit) + ".txt")
  Remove-Item -LiteralPath $marca -Force -ErrorAction SilentlyContinue
  $script1 = Join-Path $env:TEMP ("sin-cuadros-" + (Split-Path -Leaf $kit) + ".ps1")
  $kitEsc = $kit.Replace("'", "''")
  $marcaEsc = $marca.Replace("'", "''")
  $lineas = @(
    '$ErrorActionPreference = ''Continue''',
    (". '{0}\config.ps1'" -f $kitEsc),
    (". '{0}\funciones.ps1'" -f $kitEsc),
    (". '{0}\funciones v3.ps1'" -f $kitEsc),
    '$t0 = Get-Date',
    '$rD = Dialogo ''prueba'' ''esto nunca debe verse (corre como SYSTEM)'' @(''OK'')',
    '$dur1 = ((Get-Date) - $t0).TotalSeconds',
    '$t1 = Get-Date',
    'Pausa',
    '$dur2 = ((Get-Date) - $t1).TotalSeconds',
    ("Set-Content -LiteralPath '{0}' -Value ('dialogo_null=' + (`$null -eq `$rD) + ' dur_dialogo=' + `$dur1 + ' dur_pausa=' + `$dur2)" -f $marcaEsc)
  )
  Set-Content -LiteralPath $script1 -Value $lineas -Encoding UTF8
  $tarea = "Prueba Sin Cuadros " + (Split-Path -Leaf $kit)
  try {
    Unregister-ScheduledTask -TaskName $tarea -Confirm:$false -ErrorAction SilentlyContinue
    $ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
    $acc = New-ScheduledTaskAction -Execute $ps -Argument ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"" + $script1 + "`"")
    $pri = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
    $conf = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 1)
    Register-ScheduledTask -TaskName $tarea -Action $acc -Principal $pri -Settings $conf -Force | Out-Null
    Start-ScheduledTask -TaskName $tarea
    $fin = (Get-Date).AddSeconds(30); $listo = $false
    while ((Get-Date) -lt $fin) { if (Test-Path -LiteralPath $marca) { $listo = $true; break }; Start-Sleep -Milliseconds 500 }
    Prueba ("Dialogo/Pausa bajo SYSTEM terminan solos, sin ventana (" + $nombreKit + ")") $listo ("no aparecio la marca en 30 s (la tarea se colgaria si Dialogo o Pausa abrieran algo)")
    if ($listo) {
      $contenido = Get-Content -LiteralPath $marca -Raw
      Log ("  " + $contenido)
      Prueba ("Dialogo devolvio `$null bajo SYSTEM (" + $nombreKit + ")") ($contenido -match "dialogo_null=True")
    }
  } catch { Prueba ("prueba SYSTEM de Dialogo/Pausa (" + $nombreKit + ")") $false $_.Exception.Message }
  finally { Unregister-ScheduledTask -TaskName $tarea -Confirm:$false -ErrorAction SilentlyContinue }
}

# ===================== 6) Chrome/Edge: politicas nuevas del cambio 6 (solo kit de caja) =====================
. (Join-Path $kitCaja "config.ps1")
& (Join-Path $kitCaja "5 pantallas y permiso de ventanas.ps1") -Silencioso | Out-Null
foreach ($marca in @("Google\Chrome", "Microsoft\Edge")) {
  $base = "HKLM:\SOFTWARE\Policies\$marca"
  foreach ($d in @(@("RestoreOnStartup", 5), @("BrowserSignin", 0), @("SyncDisabled", 1), @("PasswordManagerEnabled", 0), @("AutofillAddressEnabled", 0), @("AutofillCreditCardEnabled", 0))) {
    $v = (Get-ItemProperty -Path $base -Name $d[0] -ErrorAction SilentlyContinue).($d[0])
    Prueba ($marca + " " + $d[0] + " = " + $d[1]) ($v -eq $d[1]) ("valor real: " + $v)
  }
}
foreach ($d in @(@("HideFirstRunExperience", 1), @("StartupBoostEnabled", 0))) {
  $v = (Get-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Edge" -Name $d[0] -ErrorAction SilentlyContinue).($d[0])
  Prueba ("Edge " + $d[0] + " = " + $d[1]) ($v -eq $d[1]) ("valor real: " + $v)
}

# ===================== 7) Windows Update y notificaciones: cambio 8 (los dos kits traen el mismo script) =====================
foreach ($kit in @($kitCaja, $kitPant)) {
  $nombreKit = Split-Path -Leaf $kit
  . (Join-Path $kit "config.ps1")
  & (Join-Path $kit "4 actualizaciones de Windows.ps1") -Silencioso | Out-Null
  $v = (Get-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU" -Name "NoAutoRebootWithLoggedOnUsers" -ErrorAction SilentlyContinue).NoAutoRebootWithLoggedOnUsers
  Prueba ("NoAutoRebootWithLoggedOnUsers = 1 (" + $nombreKit + ")") ($v -eq 1) ("valor real: " + $v)
  $v2 = (Get-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Microsoft\Windows\Explorer" -Name "DisableNotificationCenter" -ErrorAction SilentlyContinue).DisableNotificationCenter
  Prueba ("DisableNotificationCenter = 1 (" + $nombreKit + ")") ($v2 -eq 1) ("valor real: " + $v2)
}
# Ninguna de estas pruebas debe haber tocado UAC, SmartScreen, Defender ni el cortafuegos: lo confirmamos leyendo su estado, no cambiandolo.
$uac = (Get-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System" -Name "EnableLUA" -ErrorAction SilentlyContinue).EnableLUA
Prueba "UAC (EnableLUA) sigue encendido o sin tocar (no se bajo esta proteccion)" ($null -eq $uac -or $uac -eq 1) ("valor: " + $uac)

# ===================== 8) VLC: vlcrc y banderas sin cuadros (cambio 7, solo kit de pantallas) =====================
. (Join-Path $kitPant "config.ps1")
. (Join-Path $kitPant "funciones.ps1")
. (Join-Path $kitPant "funciones v3.ps1")
. (Join-Path $kitPant "funciones pantallas.ps1")
$vlcInstalado = Pan-Buscar-Vlc
if (-not $vlcInstalado) {
  Log "Instalando VLC con choco para la prueba (no viene en windows-latest por winget siempre)..."
  try { & choco install vlc -y --no-progress | Out-Null } catch { Log ("choco install vlc fallo: " + $_.Exception.Message) }
  $vlcInstalado = Pan-Buscar-Vlc
}
Prueba "VLC disponible en el runner para la prueba" ([bool]$vlcInstalado)
if ($vlcInstalado) {
  Prueba "Pan-Escribir-Vlcrc escribe el archivo" (Pan-Escribir-Vlcrc)
  $vlcrc = Join-Path $env:APPDATA "vlc\vlcrc"
  Prueba "vlcrc existe" (Test-Path -LiteralPath $vlcrc)
  if (Test-Path -LiteralPath $vlcrc) {
    $txtVlcrc = Get-Content -LiteralPath $vlcrc -Raw -Encoding UTF8
    foreach ($clave in @("qt-updates-notif=0", "qt-privacy-ask=0", "metadata-network-access=0")) {
      Prueba ("vlcrc trae " + $clave) ($txtVlcrc -match [regex]::Escape($clave))
    }
  }
  $args = Pan-Argumentos-Vlc "C:\no-existe-esta-lista.m3u8" 1 $true
  Prueba "Pan-Argumentos-Vlc incluye --no-qt-updates-notif" ($args -contains "--no-qt-updates-notif")
  # Se lanza VLC apuntando a una lista inexistente: con estas banderas NO debe aparecer ningun cuadro de error, y debe poder cerrarse con Pan-Detener-Vlc.
  $antesVentanas = @(Get-Process -Name vlc -ErrorAction SilentlyContinue).Count
  $p = Start-Process -FilePath $vlcInstalado -ArgumentList $args -PassThru
  Start-Sleep -Seconds 8
  $vlcProcs = @(Get-Process -Name vlc -ErrorAction SilentlyContinue)
  $ventanasNuevas = @($vlcProcs | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and $_.MainWindowTitle -notmatch "^VLC" })
  Prueba "VLC sin lista valida no muestra ninguna ventana de error (solo su propia ventana, si acaso)" ($ventanasNuevas.Count -eq 0) (($ventanasNuevas | ForEach-Object { $_.MainWindowTitle }) -join " | ")
  $cerrados = Pan-Detener-Vlc $false
  Start-Sleep -Seconds 2
  Prueba "Pan-Detener-Vlc cierra las copias lanzadas" ((@(Get-Process -Name vlc -ErrorAction SilentlyContinue)).Count -eq 0) ("cerradas: " + $cerrados)
}

# ===================== 9) Unblock-File del paquete (cambio 11) =====================
$paq = Join-Path $env:TEMP "paquete-prueba-unblock"
Remove-Item -LiteralPath $paq -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $paq | Out-Null
$archMarcado = Join-Path $paq "ejemplo.bat"
Set-Content -LiteralPath $archMarcado -Value "@echo off`r`necho prueba`r`n" -Encoding ASCII
Set-Content -LiteralPath ($archMarcado + ":Zone.Identifier") -Value "[ZoneTransfer]`r`nZoneId=3`r`n" -Encoding ASCII
$teniaZona = $null -ne (Get-Item -LiteralPath $archMarcado -Stream Zone.Identifier -ErrorAction SilentlyContinue)
Prueba "el archivo de prueba SI trae la marca de internet (Zone.Identifier) antes de Unblock-File" $teniaZona
Get-ChildItem -LiteralPath $paq -Recurse -File | Unblock-File
$siguioZona = $null -ne (Get-Item -LiteralPath $archMarcado -Stream Zone.Identifier -ErrorAction SilentlyContinue)
Prueba "Unblock-File quito la marca de internet (cambio 11)" (-not $siguioZona)

# ===================== resumen =====================
Log ""
Log ("TOTAL: " + $script:Total + "   FALLOS: " + $script:Fallos.Count)
if ($script:Fallos.Count -gt 0) { foreach ($f in $script:Fallos) { Log ("  - " + $f) }; exit 1 }
exit 0
