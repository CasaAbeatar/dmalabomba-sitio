# 29 Adaptador WiFi (v4.3, 5 dic 2026). Deja el WiFi estable en una PC de caja, sobre todo con un adaptador USB: Windows no debe apagarlo para ahorrar energia.
# Pedido de Emil el 5 dic 2026 (PC de Pollos con adaptador WiFi USB Cudy WU1400): replicar como paso del kit lo que se haria a mano, para Soda y Pollos por igual.
# Lo corre el actualizador en el aire (paso "25 ajustes de version.ps1", como SYSTEM), INSTALAR TODO y a mano un administrador. Es IDEMPOTENTE y no toca nada si no hay WiFi.
# Hace: (1) plan de energia: "Modo de ahorro de energia del adaptador inalambrico" = maximo rendimiento (corriente alterna y bateria); (2) a cada adaptador WiFi y a cada dispositivo USB:
#   quitar "Permitir que el equipo apague este dispositivo para ahorrar energia"; (3) servicio "Configuracion automatica de WLAN" en automatico; (4) informa si el perfil de la red WiFi es de TODOS los usuarios
#   (si es solo del usuario, la PC no se conecta hasta que alguien inicia sesion: lo dice, no lo cambia, porque cambiarlo exige exportar la clave de la red).
# Salida: una linea por cosa ("CAMBIO: ...", "AVISO: ...") y al final "ESTADO: ok". Termina siempre con codigo 0.
# REVERSA: powercfg /setacvalueindex SCHEME_CURRENT 19cbb8fa-5279-450e-9fac-8a3d5fedd0c1 12bbebe6-58d6-4636-95bb-3217ef867c1a 3 (y lo mismo con /setdcvalueindex), y en el Administrador de dispositivos volver a marcar "Permitir que el equipo apague este dispositivo".
param([switch]$Silencioso)
$ErrorActionPreference = "Continue"
$cambios = 0
function Linea($t) { Write-Output $t }

# 1) Plan de energia: adaptador inalambrico en maximo rendimiento (0 = maximo rendimiento, 3 = maximo ahorro)
try {
  & powercfg.exe /setacvalueindex SCHEME_CURRENT 19cbb8fa-5279-450e-9fac-8a3d5fedd0c1 12bbebe6-58d6-4636-95bb-3217ef867c1a 0 2>&1 | Out-Null
  & powercfg.exe /setdcvalueindex SCHEME_CURRENT 19cbb8fa-5279-450e-9fac-8a3d5fedd0c1 12bbebe6-58d6-4636-95bb-3217ef867c1a 0 2>&1 | Out-Null
  & powercfg.exe /setactive SCHEME_CURRENT 2>&1 | Out-Null
  Linea "CAMBIO: plan de energia, adaptador inalambrico en maximo rendimiento"
} catch { Linea ("AVISO: plan de energia: " + $_.Exception.Message) }

# 2) Adaptadores WiFi: sin apagado por ahorro de energia
$wifi = @()
try { $wifi = @(Get-NetAdapter -Physical -ErrorAction Stop | Where-Object { ([string]$_.PhysicalMediaType -match "802\.11") -or ([string]$_.InterfaceDescription -match "Wi-?Fi|Wireless|WLAN|802\.11") }) } catch { Linea ("AVISO: no se pudo listar los adaptadores: " + $_.Exception.Message) }
if ($wifi.Count -eq 0) { Linea "AVISO: no hay adaptador WiFi en esta PC (nada que ajustar en el adaptador)" }
foreach ($a in $wifi) {
  $nombre = [string]$a.Name; $desc = [string]$a.InterfaceDescription
  try {
    $pm = Get-NetAdapterPowerManagement -Name $nombre -ErrorAction Stop
    if ([string]$pm.AllowComputerToTurnOffDevice -ne "Disabled") {
      Set-NetAdapterPowerManagement -Name $nombre -AllowComputerToTurnOffDevice Disabled -ErrorAction Stop
      $cambios++; Linea ("CAMBIO: " + $desc + " ya no se apaga para ahorrar energia")
    } else { Linea ("OK: " + $desc + " ya estaba sin apagado por ahorro de energia") }
  } catch { Linea ("AVISO: " + $desc + ": no se pudo cambiar el ahorro de energia (" + $_.Exception.Message + ")") }
}

# 3) Dispositivos USB: sin apagado por ahorro (el WiFi USB y tambien el tacto de la pantalla)
try {
  $n = 0
  foreach ($d in @(Get-CimInstance -Namespace root\wmi -ClassName MSPower_DeviceEnable -ErrorAction Stop | Where-Object { [string]$_.InstanceName -like "USB\*" -and $_.Enable })) {
    try { Set-CimInstance -InputObject $d -Property @{ Enable = $false } -ErrorAction Stop; $n++ } catch { $null = 1 }
  }
  if ($n -gt 0) { $cambios++; Linea ("CAMBIO: " + $n + " dispositivo(s) USB ya no se apagan para ahorrar energia") } else { Linea "OK: los dispositivos USB ya estaban sin apagado por ahorro de energia" }
} catch { Linea ("AVISO: dispositivos USB: " + $_.Exception.Message) }

# 4) Servicio de WLAN en automatico
try {
  $s = Get-Service -Name "WlanSvc" -ErrorAction Stop
  if ([string]$s.StartType -ne "Automatic") { Set-Service -Name "WlanSvc" -StartupType Automatic -ErrorAction Stop; $cambios++; Linea "CAMBIO: servicio de WLAN en automatico" }
  if ($s.Status -ne "Running") { Start-Service -Name "WlanSvc" -ErrorAction SilentlyContinue }
} catch { Linea "AVISO: servicio de WLAN no disponible (normal si la PC nunca tuvo WiFi)" }

# 5) Perfil de red: de todos los usuarios o solo del usuario (informa, no cambia)
try {
  $txt = (& netsh.exe wlan show profiles 2>&1 | Out-String)
  $todos = [regex]::Matches($txt, "(?im)^\s*(All User Profile|Perfil de todos los usuarios)\s*:").Count
  $solo = [regex]::Matches($txt, "(?im)^\s*(User Profile|Perfil de usuario)\s*:").Count
  if ($todos -gt 0) { Linea ("OK: " + $todos + " perfil(es) WiFi de todos los usuarios (la PC se conecta aunque nadie haya iniciado sesion)") }
  elseif ($solo -gt 0) { Linea ("AVISO: los " + $solo + " perfil(es) WiFi son solo del usuario: la PC se conecta despues de iniciar sesion, no antes (el inicio de sesion es automatico, asi que en la practica es al encender)") }
  else { Linea "AVISO: no hay ninguna red WiFi guardada en esta PC" }
} catch { $null = 1 }

Linea ("ESTADO: ok (" + $cambios + " cambio(s))")
exit 0
