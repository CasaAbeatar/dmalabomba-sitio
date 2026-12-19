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
$id = [string]$p.id; $accion = [string]$p.accion
if ($id -cnotmatch '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') { exit 0 }
# v4.4 (canal abierto): se agregan "sesion", "entrada", "abrir_programa", "reiniciar_programa" a la lista cerrada de acciones que puede pedir el receptor.
if ($accion -cnotin @("diagnostico", "reparar", "reiniciar_caja", "captura", "actividad", "sesion", "entrada", "abrir_programa", "reiniciar_programa")) { Responder $id $false "accion no permitida en sesion"; exit 0 }
if (($epoch - [int64]$p.creado) -gt 180 -or ($epoch - [int64]$p.creado) -lt -60) { Responder $id $false "pedido vencido"; exit 0 }
function B64Url-Decode-Texto([string]$s) {
  $t = $s.Replace('-', '+').Replace('_', '/'); switch ($t.Length % 4) { 2 { $t += "==" } 3 { $t += "=" } }
  return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($t))
}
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
    "sesion" {
      # Igual que 'comando' del receptor (SYSTEM, sin ventana) pero CON ventana visible, en esta sesion, para dialogos de apps (VLC, impresoras, etc).
      $texto = $null
      try { $texto = B64Url-Decode-Texto ([string]$p.parametros.texto_b64) } catch { Responder $id $false "texto_b64 no se pudo decodificar"; break }
      $tmax = 120; if ($p.parametros.tmax) { $tmax = [int]$p.parametros.tmax }
      $trab = Join-Path $Ord "trabajo-sesion"; New-Item -ItemType Directory -Force -Path $trab -ErrorAction SilentlyContinue | Out-Null
      $rutaScript = Join-Path $trab ($id + ".ps1"); $so = Join-Path $trab ($id + ".out.txt")
      [IO.File]::WriteAllText($rutaScript, ("[Console]::OutputEncoding = [Text.Encoding]::UTF8`r`n" + $texto), (New-Object Text.UTF8Encoding($true)))
      $pr = Start-Process -FilePath $ps -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Normal", "-File", ('"' + $rutaScript + '"')) -PassThru -RedirectStandardOutput $so
      $null = $pr.Handle
      $agotado = -not $pr.WaitForExit($tmax * 1000)
      if ($agotado) { try { & taskkill.exe /PID $pr.Id /T /F | Out-Null } catch { $null = 1 } }
      $salida = ""; try { if (Test-Path -LiteralPath $so) { $salida = [IO.File]::ReadAllText($so, [Text.Encoding]::UTF8) } } catch { $null = 1 }
      Remove-Item -LiteralPath $rutaScript, $so -Force -ErrorAction SilentlyContinue
      if ($agotado) { Responder $id $false ("tiempo agotado (" + $tmax + " s)") $salida }
      else { Responder $id ($pr.ExitCode -eq 0) ("codigo " + $pr.ExitCode) $salida }
    }
    "entrada" {
      if (-not ([System.Management.Automation.PSTypeName]'LBEntrada').Type) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class LBEntrada {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
  public const uint MOUSEEVENTF_LEFTDOWN = 0x02, MOUSEEVENTF_LEFTUP = 0x04;
}
"@
      }
      $tipo = [string]$p.parametros.tipo
      try {
        switch ($tipo) {
          "mover" { [void][LBEntrada]::SetCursorPos([int]$p.parametros.x, [int]$p.parametros.y); Responder $id $true ("mouse movido a " + $p.parametros.x + "," + $p.parametros.y) }
          "clic" {
            [void][LBEntrada]::SetCursorPos([int]$p.parametros.x, [int]$p.parametros.y)
            [LBEntrada]::mouse_event([LBEntrada]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0); Start-Sleep -Milliseconds 40; [LBEntrada]::mouse_event([LBEntrada]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
            Responder $id $true ("clic en " + $p.parametros.x + "," + $p.parametros.y)
          }
          "doble_clic" {
            [void][LBEntrada]::SetCursorPos([int]$p.parametros.x, [int]$p.parametros.y)
            foreach ($i in 1, 2) { [LBEntrada]::mouse_event([LBEntrada]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0); Start-Sleep -Milliseconds 40; [LBEntrada]::mouse_event([LBEntrada]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0); Start-Sleep -Milliseconds 60 }
            Responder $id $true ("doble clic en " + $p.parametros.x + "," + $p.parametros.y)
          }
          "texto" {
            Add-Type -AssemblyName System.Windows.Forms
            $txt = B64Url-Decode-Texto ([string]$p.parametros.texto_b64)
            [System.Windows.Forms.SendKeys]::SendWait(($txt -replace '([+^%~(){}])', '{$1}'))
            Responder $id $true ("texto escrito (" + $txt.Length + " letras)")
          }
          "tecla" {
            Add-Type -AssemblyName System.Windows.Forms
            $m = @{ ENTER = "{ENTER}"; ESC = "{ESC}"; TAB = "{TAB}"; "CTRL+ALT+DEL" = $null; F5 = "{F5}"; ESCAPE = "{ESC}" }
            $k = [string]$p.parametros.tecla
            if ($k -ceq "CTRL+ALT+DEL") { Responder $id $false "CTRL+ALT+DEL no se puede simular por software (SAS de Windows); no se hizo nada" }
            elseif ($m.ContainsKey($k) -and $m[$k]) { [System.Windows.Forms.SendKeys]::SendWait($m[$k]); Responder $id $true ("tecla " + $k + " enviada") }
            else { [System.Windows.Forms.SendKeys]::SendWait("{" + $k + "}"); Responder $id $true ("tecla " + $k + " enviada") }
          }
          default { Responder $id $false ("tipo de entrada no reconocido: " + $tipo) }
        }
      } catch { Responder $id $false ("error simulando entrada: " + $_.Exception.Message) }
    }
    "abrir_programa" {
      $nombre = B64Url-Decode-Texto ([string]$p.parametros.nombre_b64)
      try { $pr = Start-Process -FilePath $nombre -PassThru -WindowStyle Normal; Responder $id $true ("'" + $nombre + "' abierto (pid " + $pr.Id + ")") } catch { Responder $id $false ("no se pudo abrir '" + $nombre + "': " + $_.Exception.Message) }
    }
    "reiniciar_programa" {
      $nombre = B64Url-Decode-Texto ([string]$p.parametros.nombre_b64)
      $base = [IO.Path]::GetFileNameWithoutExtension($nombre)
      try { Get-Process -Name $base -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 1 } catch { $null = 1 }
      try { $pr = Start-Process -FilePath $nombre -PassThru -WindowStyle Normal; Responder $id $true ("'" + $nombre + "' reiniciado (pid " + $pr.Id + ")") } catch { Responder $id $false ("no se pudo reabrir '" + $nombre + "': " + $_.Exception.Message) }
    }
  }
} catch { Responder $id $false ("error en la sesion: " + $_.Exception.Message) }
