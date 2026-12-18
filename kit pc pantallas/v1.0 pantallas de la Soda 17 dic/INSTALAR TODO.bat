@echo off
cd /d "%~dp0"
if not exist "instalar todo.ps1" (
  echo Falta el archivo "instalar todo.ps1" en esta carpeta.
  echo Extraiga TODO el contenido del zip en una carpeta y abra de nuevo INSTALAR TODO.bat desde esa carpeta.
  pause
  exit /b 1
)
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Se pedira permiso de administrador. Diga que si.
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
rem "kit sin cuadros" (18 dic 2026, cambio 11): quita la marca de zona de internet (MOTW) de todo el paquete que el
rem administrador ya eligio abrir, para que Windows no muestre "Windows protegio su PC" en los .bat/.ps1 de la carpeta.
rem No baja SmartScreen ni ninguna otra proteccion: solo el metadato de este paquete ya aceptado.
powershell -NoProfile -Command "Get-ChildItem -LiteralPath '%~dp0' -Recurse -File | Unblock-File" >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -File "instalar todo.ps1"
if errorlevel 1 pause
