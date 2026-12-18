# DIAGNOSTICO (kit de pantallas p1.0, 17 dic 2026). Solo LEE: no cambia nada. Escribe datos\diagnostico.txt y lo muestra. Lo usan DIAGNOSTICO.bat y la orden firmada "diagnostico" (desde la sesion del usuario).
param([switch]$Silencioso, [switch]$AbrirPoliticas)
. "$PSScriptRoot\config.ps1"
. "$PSScriptRoot\funciones.ps1"
. "$PSScriptRoot\funciones pantallas.ps1"
New-Item -ItemType Directory -Force -Path $Datos | Out-Null
$l = New-Object System.Collections.Generic.List[string]
function L($t) { $l.Add([string]$t) }
function Cola($arch, $n) { $f = Join-Path $Datos $arch; if (Test-Path -LiteralPath $f) { L ("--- " + $arch + " (ultimas " + $n + " lineas) ---"); foreach ($x in @(Get-Content -LiteralPath $f -Tail $n -Encoding UTF8 -ErrorAction SilentlyContinue)) { L ("  " + $x) } } }
L ("=== DIAGNOSTICO de la mini PC de las pantallas  " + (Get-Date).ToString("yyyy-MM-dd HH:mm:ss") + " (hora de la PC) ===")
L ("Equipo: " + $env:COMPUTERNAME + "   Usuario: " + $env:USERNAME + "   Kit: " + $VersionKit)
try { $os = Get-CimInstance Win32_OperatingSystem; L ("Windows: " + $os.Caption + " " + $os.Version + "   Encendida hace " + [int]((Get-Date) - $os.LastBootUpTime).TotalMinutes + " min   RAM libre: " + [int]($os.FreePhysicalMemory / 1024) + " MB de " + [int]($os.TotalVisibleMemorySize / 1024)) } catch { L "Windows: no se pudo leer" }
try { $dr = New-Object IO.DriveInfo("C"); L ("Disco C: libre " + [Math]::Round($dr.AvailableFreeSpace / 1GB, 1) + " GB de " + [Math]::Round($dr.TotalSize / 1GB, 1) + " GB") } catch { $null = 1 }
try { $cpu = (Get-CimInstance Win32_Processor | Select-Object -First 1); L ("CPU: " + $cpu.Name + "   carga " + $cpu.LoadPercentage + " %") } catch { $null = 1 }
L ""
$pant = [System.Windows.Forms.Screen]::AllScreens
L ("Pantallas conectadas: " + $pant.Count)
$i = 0; foreach ($s in $pant) { $i++; L ("  Pantalla " + $i + ": " + $s.Bounds.Width + "x" + $s.Bounds.Height + " en (" + $s.Bounds.X + "," + $s.Bounds.Y + ")" + $(if ($s.Primary) { "  PRINCIPAL" } else { "" })) }
L ("MODO: pantallas: " + $pant.Count + " conectada(s), " + $(if ($PantallasSinAudio) { "sin audio" } else { "con audio" }))
L ""
$vlc = Pan-Buscar-Vlc
L ("VLC: " + $(if ($vlc) { $vlc + "  version " + (Get-Item -LiteralPath $vlc).VersionInfo.ProductVersion } else { "NO INSTALADO" }))
L ("Carpeta de videos: " + $CarpetaVideos + "  " + $(if (Test-Path -LiteralPath $CarpetaVideos) { "existe" } else { "NO EXISTE" }))
$lis = Pan-Listas $CarpetaVideos
L ("  Videos sueltos (comunes a los televisores sin carpeta propia): " + @($lis.Comunes).Count)
foreach ($k in @($lis.Propias.Keys | Sort-Object)) { $mb = 0; foreach ($f in $lis.Propias[$k]) { try { $mb += (Get-Item -LiteralPath $f).Length } catch { $null = 1 } }; L ("  TV" + $k + ": " + @($lis.Propias[$k]).Count + " video(s), " + [Math]::Round($mb / 1MB, 0) + " MB") }
try {
  $pj = ([IO.File]::ReadAllText((Join-Path $Datos "pantallas.json"), [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json
  L ("Reproductor (pantallas.json de " + $pj.ts + "):")
  foreach ($t in @($pj.tvs)) { L ("  TV" + $t.tv + ": " + $(if ($t.corre) { "REPRODUCE (pid " + $t.pid + ", desde " + $t.desde + ")" } else { $t.estado }) + "  videos=" + $t.videos + "  reinicios=" + $t.reinicios) }
} catch { L "Reproductor: sin pantallas.json (el reproductor no ha corrido o no escribio su estado)" }
L ("Copias de VLC corriendo: " + @(Get-Process -Name vlc -ErrorAction SilentlyContinue).Count)
L ""
L "--- Red ---"
try { foreach ($a in @(Get-NetAdapter -Physical -ErrorAction Stop)) { L ("  " + $a.Name + ": " + $a.Status + "  " + $a.LinkSpeed + "  (" + $a.InterfaceDescription + ")") } } catch { L "  no se pudieron leer los adaptadores" }
try { foreach ($ip in @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" })) { L ("  IP " + $ip.IPAddress + " en " + $ip.InterfaceAlias) } } catch { $null = 1 }
try { $rj = ([IO.File]::ReadAllText((Join-Path $Datos "red.json"), [Text.Encoding]::UTF8).TrimStart([char]0xFEFF)) | ConvertFrom-Json; L ("  Vigilante de red (" + $rj.ts + "): internet " + $(if ($rj.ok) { "SI" } else { "NO" }) + ", via " + $rj.via + " " + $rj.ssid + ", fallos seguidos " + $rj.fallos + ", redes WiFi guardadas " + $rj.wifi_guardados) } catch { L "  Vigilante de red: sin red.json (la tarea La Bomba Kit - Red no ha corrido)" }
L ("  Internet por IP (1.1.1.1 / 8.8.8.8): " + $(if (Probar-Internet) { "SI" } else { "NO" }))
L ""
L "--- Tareas programadas del kit ---"
try { foreach ($t in @(Get-ScheduledTask -TaskPath "\La Bomba\" -ErrorAction Stop)) { $inf = Get-ScheduledTaskInfo -TaskName $t.TaskName -TaskPath $t.TaskPath -ErrorAction SilentlyContinue; L ("  " + $t.TaskName + ": " + $t.State + "; ultima corrida " + $inf.LastRunTime + "; resultado " + $inf.LastTaskResult) } } catch { L "  sin tareas del kit (o no se pudieron leer)" }
L ""
L "--- Procesos del kit ---"
foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match '0 abrir caja|11 latido|15 ordenes|20 actualizador|31 red' })) { L ("  pid " + $p.ProcessId + ": " + (([string]$p.CommandLine -replace '\s+', ' ')).Substring(0, [Math]::Min(150, ([string]$p.CommandLine).Length))) }
L ""
L ""
L "--- Cuadros a la vista (ventanas de nivel superior con titulo, en esta sesion) ---"
try {
  $propias = @("vlc", "chrome", "powershell", "conhost", "explorer", "ShellExperienceHost")
  $vis = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle })
  if ($vis.Count -eq 0) { L "  ninguna" }
  foreach ($v in $vis) {
    $marca = $(if ($propias -notcontains $v.ProcessName) { "  <-- revisar: no es un programa esperado del kit" } else { "" })
    L ("  " + $v.ProcessName + " (pid " + $v.Id + "): " + $v.MainWindowTitle + $marca)
  }
} catch { L "  no se pudieron enumerar las ventanas" }
Cola "reproductor.txt" 8
Cola "red.txt" 8
Cola "latido.txt" 4
$txt = ($l -join "`r`n")
try { [IO.File]::WriteAllText((Join-Path $Datos "diagnostico.txt"), $txt, (New-Object Text.UTF8Encoding($true))) } catch { try { [IO.File]::WriteAllText((Join-Path $env:TEMP "diagnostico.txt"), $txt) } catch { $null = 1 } }
Write-Host $txt
if (-not $Silencioso) { Pausa }
exit 0
