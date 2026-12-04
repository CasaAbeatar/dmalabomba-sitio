@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "26 dns publico.ps1" -Revertir
