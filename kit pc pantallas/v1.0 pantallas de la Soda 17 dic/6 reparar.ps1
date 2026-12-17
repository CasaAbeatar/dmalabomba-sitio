# REPARAR (kit de pantallas p1.0, 17 dic 2026). Cierra y vuelve a abrir los reproductores de video, revisa el latido y el vigilante de red, limpia el DNS y VERIFICA la identidad de la mini PC.
# Lo usa el icono Reparar (cuenta normal, sin permisos de administrador) y la orden firmada "reparar" (la pide la sesion del usuario desde el receptor de ordenes).
param([switch]$Silencioso)
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
. "$PSScriptRoot\funciones v3.ps1"
. "$PSScriptRoot\funciones pantallas.ps1"
function Reg($t) { try { Add-Content -Path "$Datos\registro.txt" -Value ("{0:yyyy-MM-dd HH:mm:ss}  Reparar: {1}" -f (Get-Date), $t) } catch { $null = 1 } }
Registrar-Evento "reparacion" "Se uso Reparar en la mini PC de las pantallas"
# 1) Detener el reproductor (el programa que vigila y las copias de VLC); el latido no se toca
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.CommandLine -like "*0 abrir caja y pantalla.ps1*" -and $_.ProcessId -ne $PID } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
$n = Pan-Detener-Vlc
Reg ("se cerraron " + $n + " copia(s) de VLC")
Start-Sleep -Seconds 2
Remove-Item "$Datos\mantenimiento.txt" -Force -ErrorAction SilentlyContinue
Remove-Item "$Datos\reiniciar reproductor.flag" -Force -ErrorAction SilentlyContinue
# 2) Vaciar la memoria de nombres (DNS) de Windows
try { & ipconfig.exe /flushdns 2>&1 | Out-Null; Reg "memoria DNS limpiada" } catch { Reg "no se pudo limpiar el DNS" }
# 3) Abrir de nuevo el reproductor
Lanzar-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSScriptRoot\0 abrir caja y pantalla.ps1`"")
# 4) El latido debe seguir vivo: si no corre, se arranca
$lat = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like "*11 latido.ps1*" } | Select-Object -First 1
if (-not $lat) { Lanzar-Oculto ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSScriptRoot\11 latido.ps1`""); Reg "el latido no corria: se arranco" }
# 5) El vigilante de red (tarea de Windows como SYSTEM): si no esta corriendo, se intenta iniciar (sin permisos de administrador puede no dejar: se anota)
try {
  $viva = [bool](Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like "*31 red.ps1*" } | Select-Object -First 1)
  if (-not $viva) { Start-ScheduledTask -TaskName "La Bomba Kit - Red" -TaskPath "\La Bomba\" -ErrorAction Stop; Reg "el vigilante de red no corria: se inicio la tarea" }
} catch { Reg ("no se pudo iniciar el vigilante de red: " + $_.Exception.Message) }
# 6) Identidad: si falta, esta danada, es de otra PC o el panel no la reconoce, pide el codigo de enlace
try { [void](Asegurar-Identidad "reparar" "") } catch { Reg ("error al verificar la identidad: " + $_.Exception.Message) }
