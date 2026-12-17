# Detiene los reproductores de video y su vigilancia (para mantenimiento de la mini PC). Para volver: icono Reparar o reiniciar la PC.
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
. "$PSScriptRoot\funciones pantallas.ps1"
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.CommandLine -like "*0 abrir caja y pantalla.ps1*" -and $_.ProcessId -ne $PID } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
New-Item -ItemType Directory -Force -Path $Datos | Out-Null
Set-Content -Path "$Datos\mantenimiento.txt" -Value (Get-Date).ToString("s")
[void](Pan-Detener-Vlc)
