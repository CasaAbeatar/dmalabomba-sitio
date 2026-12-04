# Agente de impresion directa ESC/POS (v3.9). Lo carga "servidor publicidad.ps1": mismo servidor local, solo 127.0.0.1.
# El facturador (en el navegador) convierte el tiquete a bytes ESC/POS y los manda por HTTP; aqui se escriben en la cola de Windows en modo RAW
# (sin controlador grafico, sin hoja de 297 mm: el papel sale del largo del contenido y la impresora corta sola) y, si se pide, se manda el pulso de la caja de dinero.
# Pruebas: si existe la variable de entorno KIT_IMPRESORA_ARCHIVO, los bytes se anexan a ese archivo en vez de ir a una cola.

if (-not ("SpoolerRawLB" -as [type])) {
  try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SpoolerRawLB {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOW { [MarshalAs(UnmanagedType.LPWStr)] public string pDocName; [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile; [MarshalAs(UnmanagedType.LPWStr)] public string pDataType; }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)] public static extern bool OpenPrinter(string nombre, out IntPtr h, IntPtr pd);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)] public static extern int StartDocPrinter(IntPtr h, int nivel, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOW di);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool WritePrinter(IntPtr h, byte[] datos, int cuantos, out int escritos);
  public static string Enviar(string cola, string titulo, byte[] bytes) {
    IntPtr h;
    if (!OpenPrinter(cola, out h, IntPtr.Zero)) return "OpenPrinter fallo (error " + Marshal.GetLastWin32Error() + ")";
    try {
      DOCINFOW di = new DOCINFOW(); di.pDocName = titulo; di.pOutputFile = null; di.pDataType = "RAW";
      if (StartDocPrinter(h, 1, di) == 0) return "StartDocPrinter fallo (error " + Marshal.GetLastWin32Error() + ")";
      try {
        if (!StartPagePrinter(h)) return "StartPagePrinter fallo (error " + Marshal.GetLastWin32Error() + ")";
        int esc;
        bool ok = WritePrinter(h, bytes, bytes.Length, out esc);
        EndPagePrinter(h);
        if (!ok || esc != bytes.Length) return "WritePrinter fallo (error " + Marshal.GetLastWin32Error() + ", escritos " + esc + " de " + bytes.Length + ")";
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
    return "";
  }
}
"@
  } catch { $script:ErrorSpoolerRaw = $_.Exception.Message }
}

$script:ColaImpresion = $null
$script:ColaImpresionHasta = [DateTime]::MinValue

function Cola-Termica {
  # Nombre de la cola de la impresora termica: el que dejo el paso 22 en datos\impresora.json; si no, la que parezca termica; si no, la predeterminada.
  if ($script:ColaImpresion -and (Get-Date) -lt $script:ColaImpresionHasta) { return $script:ColaImpresion }
  $n = $null
  try { $j = Get-Content -LiteralPath (Join-Path $Datos "impresora.json") -Raw -ErrorAction Stop | ConvertFrom-Json; if ($j.impresora) { $n = [string]$j.impresora } } catch { $null = 1 }
  if (-not $n -or -not (Get-Printer -Name $n -ErrorAction SilentlyContinue)) {
    $n = $null
    try {
      $p = @(Get-Printer -ErrorAction Stop | Where-Object { $_.Name -match 'AON|POS|PR-2|PR-1|Termica|tiquetes' -or $_.DriverName -match 'AON|POS' }) | Select-Object -First 1
      if ($p) { $n = $p.Name }
    } catch { $null = 1 }
  }
  if (-not $n) { try { $d = Get-CimInstance Win32_Printer -Filter "Default=True" -ErrorAction Stop; if ($d) { $n = $d.Name } } catch { $null = 1 } }
  $script:ColaImpresion = $n
  $script:ColaImpresionHasta = (Get-Date).AddSeconds(30)
  return $n
}

function Impresora-Lista {
  if ($env:KIT_IMPRESORA_ARCHIVO) { return $true }
  if (-not ("SpoolerRawLB" -as [type])) { return $false }
  return [bool](Cola-Termica)
}

function Enviar-Impresora([byte[]]$bytes, [string]$titulo) {
  # Devuelve "" si salio bien, o el motivo del fallo.
  if (-not $bytes -or $bytes.Length -eq 0) { return "sin datos" }
  if ($env:KIT_IMPRESORA_ARCHIVO) {
    try { $f = [IO.File]::Open($env:KIT_IMPRESORA_ARCHIVO, [IO.FileMode]::Append, [IO.FileAccess]::Write); try { $f.Write($bytes, 0, $bytes.Length) } finally { $f.Dispose() }; return "" }
    catch { return "no se pudo escribir el archivo de prueba: " + $_.Exception.Message }
  }
  if (-not ("SpoolerRawLB" -as [type])) { return "el acceso a la cola de impresion no se pudo cargar: " + $script:ErrorSpoolerRaw }
  $cola = Cola-Termica
  if (-not $cola) { return "no hay impresora termica instalada" }
  if (-not $titulo) { $titulo = "La Bomba" }
  $e = [SpoolerRawLB]::Enviar($cola, ($titulo -replace '[^\w \.\-]', '').Trim(), $bytes)
  if ($e) { $script:ColaImpresionHasta = [DateTime]::MinValue }
  return $e
}

# Pulso que abre la caja de dinero (CDK-58BR por el puerto de la impresora): ESC p 0 25 250 (pin 2, 50 ms encendido, 500 ms apagado).
$script:PulsoCaja = [byte[]](0x1B, 0x70, 0x00, 25, 250)
function Abrir-Caja-Dinero { return (Enviar-Impresora $script:PulsoCaja "Abrir caja") }

function Estado-Impresora-Json {
  $cola = ""; try { $cola = [string](Cola-Termica) } catch { $null = 1 }
  $lista = $false; try { $lista = Impresora-Lista } catch { $null = 1 }
  return ('{{"lista":{0},"cola":{1},"caja":true,"version":"3.9"}}' -f $(if ($lista) { "true" } else { "false" }), ('"' + ($cola -replace '\\', '\\' -replace '"', '\"') + '"'))
}
