# AYUDANTE EN SESION del receptor de ordenes (kit v4.0, 28 nov 2026). Lo inicia SOLO el receptor (15 ordenes.ps1, SYSTEM) con la tarea programada "La Bomba Kit - Orden en sesion",
# que corre con la cuenta normal de la caja (grupo Usuarios, sin privilegios) DENTRO de la sesion con pantalla. Hace lo que necesita ventanas o pantalla:
# diagnostico (10 diagnostico.ps1), reparar (6 reparar.ps1), reiniciar_caja, captura de pantalla y actividad (minutos sin tocar teclado ni pantalla).
# El pedido lo escribe el receptor en "ordenes\sesion pedido.json" (carpeta que la cuenta de la caja solo LEE) con el id de la orden ya verificada; aqui no se verifica firma
# porque este script no recibe nada de internet ni de la cuenta de la caja: solo hace una accion de una lista cerrada y fija. Si el pedido falta, esta vencido (mas de 3 min) o dice otra cosa, no hace nada.
# El resultado queda en "datos\orden sesion resultado.json" (lo lee el receptor). Los parametros -Prueba/-CarpetaOrdenes/-CarpetaDatos son SOLO para las pruebas automaticas.
param([switch]$Prueba, [string]$CarpetaOrdenes = "", [string]$CarpetaDatos = "")
$ErrorActionPreference = "Continue"
$Kit = $PSScriptRoot
. "$Kit\config.ps1"
. "$Kit\funciones ordenes.ps1"   # "kit sin cuadros": catalogo de programas permitidos (Ord-Entrada-Programa)
$Ord = Join-Path $Kit "ordenes"; $Dat = $Datos
if ($Prueba) { if ($CarpetaOrdenes) { $Ord = $CarpetaOrdenes }; if ($CarpetaDatos) { $Dat = $CarpetaDatos } }
$archPedido = Join-Path $Ord "sesion pedido.json"; $archRes = Join-Path $Dat "orden sesion resultado.json"
function Escribir-Atomico($ruta, $texto) {
  $tmp = $ruta + ".tmp"
  [IO.File]::WriteAllText($tmp, $texto, (New-Object Text.UTF8Encoding($false)))
  if (Test-Path -LiteralPath $ruta) { Move-Item -LiteralPath $tmp -Destination $ruta -Force } else { Move-Item -LiteralPath $tmp -Destination $ruta }
}
function Responder($id, $ok, $msg, $salida = $null, $captura = $null, $minutos = $null) {
  $o = [ordered]@{ id = $id; ok = [bool]$ok; msg = [string]$msg; salida = $salida; captura = $captura; minutos = $minutos; usuario = $env:USERNAME; hora = (Get-Date).ToString("s") }
  try { Escribir-Atomico $archRes (ConvertTo-Json -InputObject $o -Compress -Depth 4) } catch { $null = 1 }
}
$epoch = [int64][Math]::Floor(([DateTime]::UtcNow - (New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc))).TotalSeconds)
$p = $null
try { $p = [IO.File]::ReadAllText($archPedido, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json } catch { exit 0 }
$id = [string]$p.id; $accion = [string]$p.accion; $programa = [string]$p.programa
if ($id -cnotmatch '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') { exit 0 }
if ($accion -cnotin @("diagnostico", "reparar", "reiniciar_caja", "captura", "actividad", "abrir_programa", "cerrar_programa", "reiniciar_programa")) { Responder $id $false "accion no permitida en sesion"; exit 0 }
if (($epoch - [int64]$p.creado) -gt 180 -or ($epoch - [int64]$p.creado) -lt -60) { Responder $id $false "pedido vencido"; exit 0 }
$ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
function Correr-Script($archivo, $extra, $segundos) {
  $ruta = Join-Path $Kit $archivo
  if (-not (Test-Path -LiteralPath $ruta)) { return @{ ok = $false; codigo = $null; msg = "falta $archivo" } }
  $args2 = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", ('"' + $ruta + '"')) + $extra
  $pr = Start-Process -FilePath $ps -ArgumentList $args2 -WindowStyle Hidden -PassThru
  $null = $pr.Handle
  if (-not $pr.WaitForExit($segundos * 1000)) { try { & taskkill.exe /PID $pr.Id /T /F | Out-Null } catch { $null = 1 }; return @{ ok = $false; codigo = $null; msg = "$archivo paso de $segundos s y se detuvo" } }
  return @{ ok = ($pr.ExitCode -eq 0); codigo = $pr.ExitCode; msg = "$archivo termino (codigo $($pr.ExitCode))" }
}
try {
  switch ($accion) {
    "actividad" {
      if (-not ([System.Management.Automation.PSTypeName]'LBIdle').Type) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class LBIdle {
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO p);
  public static long MinutosSinActividad() {
    LASTINPUTINFO li = new LASTINPUTINFO(); li.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref li)) return -1;
    uint ahora = unchecked((uint)Environment.TickCount);
    uint ms = unchecked(ahora - li.dwTime);
    return ms / 60000;
  }
}
"@
      }
      $min = [LBIdle]::MinutosSinActividad()
      if ($min -lt 0) { Responder $id $false "no se pudo medir la actividad" } else { Responder $id $true ("sin actividad hace " + $min + " min") $null $null ([int]$min) }
    }
    "diagnostico" {
      $r = Correr-Script "10 diagnostico.ps1" @("-Silencioso") 90
      $txt = ""; $f = Join-Path $Dat "diagnostico.txt"
      if (Test-Path -LiteralPath $f) { $txt = [IO.File]::ReadAllText($f, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF) }
      $ven = ([regex]::Match($txt, 'Ventanas de caja: (\d+)\s+Ventanas del cliente: (\d+)')); $pan = ([regex]::Match($txt, '(?m)^MODO: .*$'))
      $resumen = $r.msg; if ($ven.Success) { $resumen += ("; ventanas de caja " + $ven.Groups[1].Value + ", del cliente " + $ven.Groups[2].Value) }; if ($pan.Success) { $resumen += "; " + $pan.Value }
      Responder $id ($r.ok -or $txt.Length -gt 0) $resumen $txt
    }
    "reparar" {
      $r = Correr-Script "6 reparar.ps1" @("-Silencioso") 120
      $cola = ""; $f = Join-Path $Dat "registro.txt"; if (Test-Path -LiteralPath $f) { $cola = (@(Get-Content -LiteralPath $f -Tail 8 -Encoding UTF8) -join "`r`n") }
      Responder $id $r.ok ("reparar: " + $r.msg) $cola
    }
    "reiniciar_caja" {
      if ($ModoPantallas) {
        # p1.0: en la mini PC de las pantallas "reiniciar_caja" reinicia los reproductores de video: se deja la marca y el reproductor (0 abrir caja y pantalla.ps1) la atiende en su siguiente vuelta.
        . "$Kit\funciones.ps1"
        $flag = Join-Path $Dat "reiniciar reproductor.flag"
        [IO.File]::WriteAllText($flag, [string]$epoch)
        $corre = [bool](Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like "*0 abrir caja y pantalla.ps1*" } | Select-Object -First 1)
        if (-not $corre) { Lanzar-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Kit\0 abrir caja y pantalla.ps1`"") }
        $hecho = $false; $detalleTv = ""
        for ($i = 0; $i -lt 14; $i++) {
          Start-Sleep -Seconds 5
          try {
            $pj = ([IO.File]::ReadAllText((Join-Path $Dat "pantallas.json"), [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json
            if ([int64]$pj.epoch -ge $epoch -and (-not (Test-Path -LiteralPath $flag))) { $hecho = $true; $detalleTv = ((@($pj.tvs) | ForEach-Object { "TV" + $_.tv + ":" + $(if ($_.corre) { "reproduce" } else { $_.estado }) }) -join " "); break }
          } catch { $null = 1 }
        }
        if ($hecho) { Responder $id $true ("reproductores reiniciados (" + $detalleTv + ")") } else { Responder $id $false "se pidio el reinicio de los reproductores pero no hubo respuesta en 70 s" }
        break
      }
      . "$Kit\funciones.ps1"
      . "$Kit\funciones v3.ps1"
      Cerrar-Navegador $Perfil
      Start-Sleep -Seconds 3
      Arreglar-Cierre $Perfil
      $corre = [bool](Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like "*0 abrir caja y pantalla.ps1*" } | Select-Object -First 1)
      if (-not $corre) { Lanzar-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Kit\0 abrir caja y pantalla.ps1`"") }
      elseif (-not $ReabrirCajaSiSeCierra) { Lanzar-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Kit\6 reparar.ps1`" -Silencioso") }
      $visto = $false
      for ($i = 0; $i -lt 9; $i++) { Start-Sleep -Seconds 5; if (@(Ventanas-Nuestras $Perfil @(Procesos-Navegador $Perfil)).Count -gt 0) { $visto = $true; break } }
      if ($visto) { Responder $id $true "Chrome cerrado y la caja volvio a abrir" } else { Responder $id $false "se cerro Chrome pero no se vio la ventana de la caja en 45 s" }
    }
    { $_ -in @("abrir_programa", "cerrar_programa", "reiniciar_programa") } {
      # "kit sin cuadros": por nombre de una lista cerrada (programas permitidos.json, viaja en el paquete OTA). Nunca cuadros ni UAC: solo procesos y tareas ya instaladas.
      . "$Kit\funciones.ps1"
      . "$Kit\funciones v3.ps1"
      try { . "$Kit\funciones pantallas.ps1" } catch { Write-Verbose "sin funciones pantallas (kit de caja)" }
      $entrada = Ord-Entrada-Programa $programa $Kit
      if (-not $entrada) { Responder $id $false "programa no reconocido en el catalogo de esta PC"; break }
      $hechos = New-Object System.Collections.Generic.List[string]
      if ($accion -cin @("cerrar_programa", "reiniciar_programa")) {
        if ($entrada.cerrar_navegador -and (Get-Command Cerrar-Navegador -ErrorAction SilentlyContinue)) {
          Cerrar-Navegador $Perfil; Start-Sleep -Seconds 2; Arreglar-Cierre $Perfil; $hechos.Add("navegador cerrado")
        }
        if ($entrada.cerrar_vlc -and (Get-Command Pan-Detener-Vlc -ErrorAction SilentlyContinue)) {
          $n = Pan-Detener-Vlc $true; $hechos.Add($n.ToString() + " copia(s) de VLC cerradas")
        }
        if ($entrada.proceso_match) {
          $n2 = 0
          foreach ($pr in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { [string]$_.CommandLine -like ("*" + [string]$entrada.proceso_match + "*") })) {
            try { & taskkill.exe /PID $pr.ProcessId /T /F 2>&1 | Out-Null; $n2++ } catch { $null = 1 }
          }
          if ($n2 -gt 0) { $hechos.Add($n2.ToString() + " proceso(s) detenido(s)") }
        }
      }
      if ($accion -cin @("abrir_programa", "reiniciar_programa") -and $entrada.reiniciar_script) {
        $script1 = [string]$entrada.reiniciar_script
        $corre = [bool](Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { [string]$_.CommandLine -like ("*" + $script1 + "*") })
        if (-not $corre) { Lanzar-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"" + (Join-Path $Kit $script1) + "`""); $hechos.Add("'" + $script1 + "' lanzado") }
        else { $hechos.Add("'" + $script1 + "' ya estaba corriendo") }
      }
      if ($hechos.Count -eq 0) { Responder $id $false ("el catalogo no define como " + $accion + " el programa '" + $programa + "' en esta PC") }
      else { Responder $id $true ($programa + ": " + ($hechos -join "; ")) }
    }
    "captura" {
      Add-Type -AssemblyName System.Windows.Forms
      Add-Type -AssemblyName System.Drawing
      if (-not ([System.Management.Automation.PSTypeName]'LBDpi').Type) { Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class LBDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }' }
      [void][LBDpi]::SetProcessDPIAware()
      $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
      if ($vs.Width -lt 10 -or $vs.Height -lt 10) { Responder $id $false "no hay pantalla visible en esta sesion"; break }
      $bmp = New-Object System.Drawing.Bitmap($vs.Width, $vs.Height)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try { $g.CopyFromScreen($vs.Left, $vs.Top, 0, 0, $bmp.Size) } finally { $g.Dispose() }
      $w = [Math]::Min(1600, $vs.Width); $h = [int]($vs.Height * $w / $vs.Width)
      $bmp2 = New-Object System.Drawing.Bitmap($w, $h)
      $g2 = [System.Drawing.Graphics]::FromImage($bmp2)
      try { $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; $g2.DrawImage($bmp, 0, 0, $w, $h) } finally { $g2.Dispose(); $bmp.Dispose() }
      $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1
      $bytes = $null; $q = 60
      foreach ($q in @(60, 45, 30, 20)) {
        $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
        $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$q)
        $ms = New-Object IO.MemoryStream
        $bmp2.Save($ms, $codec, $ep); $bytes = $ms.ToArray(); $ms.Dispose()
        if ($bytes.Length -le 600000) { break }
      }
      $bmp2.Dispose()
      if ($bytes.Length -gt 650000) { Responder $id $false ("la captura pesa " + $bytes.Length + " bytes aun con calidad minima"); break }
      Responder $id $true ("captura de " + $vs.Width + "x" + $vs.Height + " enviada a " + $w + "x" + $h + ", " + [int]($bytes.Length / 1024) + " KB (calidad " + $q + ")") $null ([Convert]::ToBase64String($bytes))
    }
  }
} catch { Responder $id $false ("error en la sesion: " + $_.Exception.Message) }
