# ASEGURAR EL RECEPTOR DE ORDENES (kit v4.0, 28 nov 2026). Lo corre el actualizador OTA (20 actualizador.ps1, como SYSTEM) en cada corrida y justo antes de relanzar tras aplicar una
# actualizacion; tambien se puede correr a mano como administrador. Es IDEMPOTENTE: si la PC ya tiene todo, no cambia nada y dice "ESTADO: ok".
# Deja listo, SIN pedir nada y sin cerrar ni mover ninguna ventana de la caja: (1) la carpeta "ordenes" (solo SYSTEM y administradores escriben), (2) "orden clave publica.txt"
# en la ruta de instalacion, (3) las tareas programadas "La Bomba Kit - Ordenes" (SYSTEM) y "La Bomba Kit - Orden en sesion" (grupo Usuarios), (4) el receptor corriendo.
# Usa las MISMAS funciones que "instalar todo.ps1" (Ord-Asegurar y Registrar-Tareas-Ordenes, en "funciones ordenes.ps1"): aqui no hay logica propia.
# Salida (una linea por cosa): "CAMBIO: ..." lo que se arreglo, "PROBLEMA: ..." lo que no se pudo, y al final "ESTADO: ok" o "ESTADO: con problemas". Termina siempre con codigo 0
# (quien lo llama decide con las lineas; un fallo aqui nunca debe tumbar una actualizacion).
# REVERSA: Unregister-ScheduledTask -TaskName "La Bomba Kit - Ordenes" -TaskPath "\La Bomba\" -Confirm:$false (y lo mismo con "La Bomba Kit - Orden en sesion").
param([string]$Raiz = "")
$ErrorActionPreference = "Stop"
if (-not $Raiz) { $Raiz = $PSScriptRoot }
$hayProblemas = $false
try {
  . (Join-Path $Raiz "funciones ordenes.ps1")
  $r = Ord-Asegurar $Raiz
  foreach ($c in @($r.cambios)) { Write-Output ("CAMBIO: " + $c) }
  foreach ($p in @($r.problemas)) { Write-Output ("PROBLEMA: " + $p); $hayProblemas = $true }
} catch {
  Write-Output ("PROBLEMA: " + $_.Exception.Message)
  $hayProblemas = $true
}
if ($hayProblemas) { Write-Output "ESTADO: con problemas" } else { Write-Output "ESTADO: ok" }
exit 0
