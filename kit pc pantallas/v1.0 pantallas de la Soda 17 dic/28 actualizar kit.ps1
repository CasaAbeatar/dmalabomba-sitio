# ACTUALIZAR KIT (v4.3, 4 dic 2026). Lo abre el icono "Actualizar kit" del Escritorio. Pide permiso de administrador y le dice al actualizador (20 actualizador.ps1) que revise AHORA,
# sin esperar la ventana de 03:00 a 05:00 ni el siguiente encendido. Si hay un lanzamiento nuevo firmado para esta PC lo instala; si no, dice que ya esta al dia.
# Aviso: al instalar una version nueva la caja se cierra y se vuelve a abrir sola (unos segundos). No copia ni cambia nada por su cuenta: todo lo hace el actualizador, que verifica la firma.
param([switch]$Silencioso)
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
Pedir-Admin $MyInvocation.MyCommand.Path
$act = Join-Path $PSScriptRoot "20 actualizador.ps1"
Write-Host "ACTUALIZAR KIT"
Write-Host ("Version instalada: " + $VersionKit)
Write-Host "Buscando la ultima actualizacion. Si hay una nueva, la caja se cierra y se vuelve a abrir sola."
Write-Host ""
if (-not (Test-Path -LiteralPath $act)) { Write-Host "No se encontro el actualizador en esta computadora."; Pausa; exit 1 }
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $act -Ahora 2>&1 | ForEach-Object { Write-Host ([string]$_) }
Write-Host ""
$estado = Join-Path $Datos "ota estado.json"
try {
  if (Test-Path -LiteralPath $estado) {
    $e = (Get-Content -LiteralPath $estado -Raw -Encoding UTF8) | ConvertFrom-Json
    Write-Host ("Resultado: " + [string]$e.m)
    Write-Host ("Version del kit ahora: " + [string]$e.v)
  }
} catch { Write-Host "No se pudo leer el resultado de la actualizacion." }
Pausa
exit 0
