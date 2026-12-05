# 24 Iconos del negocio (v3.9, 4 dic 2026).
# Pedido de Emil el 4 dic 2026: los accesos del kit tenian el icono de la ventanita negra de comandos y no se distinguian entre si.
# Facturador: baldosa con la cupula del logo de la empresa (Soda: roja con la bomba de gasolina en ambar; Pollos: ambar con el gallo en rojo).
# Reparar: baldosa verde con flechas circulares y una llave. El icono del facturador se elige segun la identidad de ESTA computadora (equipo.json).
param([switch]$Silencioso)
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
try { Aplicar-Iconos } catch { Write-Host ("No se pudieron poner los iconos: " + $_.Exception.Message) }
Pausa
