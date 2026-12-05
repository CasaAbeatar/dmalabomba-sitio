# 23 Avisos de permiso de administrador (v3.9, 4 dic 2026).
# Pedido de Emil el 4 dic 2026 en la PC de caja de Pollos: que Windows deje de pedirle permiso cada vez que un programa de la caja necesita permisos de administrador.
# Deja el aviso apagado SOLO para cuentas administradoras (ConsentPromptBehaviorAdmin = 0: el administrador aprueba solo, sin ventana).
# No se apaga UAC (EnableLUA queda en 1, la proteccion de Microsoft Store y de las cuentas normales sigue) y la cuenta de la cajera, que no es administradora, sigue sin poder instalar nada.
param([switch]$Silencioso)
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
Pedir-Admin $MyInvocation.MyCommand.Path

function Decir($t) { Write-Host $t; try { Add-Content -LiteralPath "$Datos\registro.txt" -Value ("{0:yyyy-MM-dd HH:mm:ss}  [uac] {1}" -f (Get-Date), $t) -ErrorAction Stop } catch { $null = 1 } }
New-Item -ItemType Directory -Force -Path $Datos | Out-Null

$k = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System"
try {
  Set-ItemProperty -Path $k -Name ConsentPromptBehaviorAdmin -Value 0 -Type DWord -ErrorAction Stop
  Set-ItemProperty -Path $k -Name PromptOnSecureDesktop -Value 0 -Type DWord -ErrorAction Stop
  $lua = (Get-ItemProperty -Path $k -Name EnableLUA -ErrorAction SilentlyContinue).EnableLUA
  Decir "Las cuentas administradoras ya no reciben el aviso de permisos (ConsentPromptBehaviorAdmin=0). EnableLUA=$lua (sigue encendido)."
} catch { Decir "No se pudo cambiar el aviso de administrador: $($_.Exception.Message)" }
Pausa
