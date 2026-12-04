#!/usr/bin/env python3
"""Empaqueta el paquete OTA del kit v4.0 (serie 40, receptor de ordenes firmadas) con la llave PUBLICA de las ordenes dentro.

Que hace (todo local; NO publica nada, NO sube nada, NO manda ordenes a ninguna PC):
  1) valida la linea "kid:blob" de la llave publica de ordenes (formato que exige el receptor: kid de 4 a 16 letras minusculas o numeros; blob ECS1 de 72 bytes en base64,
     96 caracteres; el punto debe estar de verdad en la curva P-256, asi una linea mal copiada se rechaza aqui y no en las PC);
  2) arma una copia de trabajo del kit con "orden clave publica.txt" = cabecera + esa linea (la llave real viaja en el MISMO paquete OTA: las PC con v3.8/v3.9 la reciben por el aire);
  3) con --llave (la privada OTA de produccion, RSA 3072, la que firma manifiestos): llama a crear_lanzamiento.py (el mismo de las series 36 a 39: zip determinista, manifiesto
     que CONSERVA las series anteriores de la carpeta de salida y firma RSA SHA-256 con openssl) y comprueba el resultado reabriendo el zip;
     sin --llave: deja solo el paquete CANDIDATO (zip + candidato-lanzamiento.json + LEEME candidato.txt en ota-kit/lanzamientos/serie 40), sin manifiesto ni firma.

Uso, paso a paso, cuando el coordinador entregue la linea real (la llave privada OTA sale de la boveda y NUNCA se guarda en el repositorio):
  A) candidato (sin firmar):
       python3 ota-kit/empaquetar_v40.py --linea-clave "1a2b3c4d:RUNTMS..."            (o --linea-clave-archivo archivo.txt)
  B) firmado, solo cuando se ordene publicar:
       1. copiar la carpeta publicada actual (manifiesto.json, manifiesto.json.firma, paquetes/) a una carpeta de trabajo (conserva las series 37 a 39)
       2. python3 ota-kit/empaquetar_v40.py --linea-clave "..." --llave /ruta/llave-ota-privada.pem --salida /ruta/carpeta-de-trabajo --estaciones caja-pollos [--desde 2026-11-29T08:00:00Z]
       3. subir manifiesto.json, manifiesto.json.firma y paquetes/kit-40.zip a www.dmalabomba.com/kit-caja/ota/ Y a dma-sitio.pages.dev/kit-caja/ota/ (los dos origenes iguales)
     Con --actualizar-kit tambien se escribe la linea en "orden clave publica.txt" de la carpeta del kit v4.0 (para la instalacion manual de una PC SIN kit y para dejar el repositorio al dia).
Sin --prueba se rechaza la llave de pruebas del repositorio y cualquier archivo de linea que diga PRUEBA. Con --prueba (solo las pruebas automaticas) se acepta y la direccion del paquete puede ser relativa.
Cualquier otro argumento (--desde, --dias, --url-base, --relativa, --notas, --minimo-actualizador, --extra-entrada) se pasa tal cual a crear_lanzamiento.py.
"""
import argparse, base64, glob, hashlib, json, os, re, shutil, subprocess, sys, tempfile, zipfile

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CREAR = os.path.join(RAIZ, "ota-kit", "crear_lanzamiento.py")
LLAVE_PRUEBA = os.path.join(RAIZ, "ota-kit", "pruebas", "llave-prueba-NO-USAR-EN-PRODUCCION.txt")
NOMBRE_CLAVE = "orden clave publica.txt"
CABECERA = ("# Llaves PUBLICAS que verifican las ordenes firmadas del panel (una por linea, formato  kid:base64). No son secretas. Solo lectura para la cuenta de la caja.\r\n"
            "# La privada vive solo en la boveda de la base. Rotacion: se agrega la linea de la llave nueva SIN quitar la vieja; cuando todas las PC la tengan, se quita la vieja.\r\n"
            "# Sin ninguna linea valida, esta PC rechaza TODAS las ordenes (inerte).\r\n")
# curva P-256 (secp256r1)
P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff
B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b


def validar_linea(linea):
    m = re.fullmatch(r"([a-z0-9]{4,16}):([A-Za-z0-9+/]{96})", linea)
    if not m:
        raise SystemExit("La linea de la llave no tiene la forma kid:blob (kid de 4 a 16 letras minusculas o numeros, blob de 96 caracteres base64): %r" % linea[:60])
    kid, blob = m.group(1), m.group(2)
    b = base64.b64decode(blob, validate=True)
    if len(b) != 72 or b[0:4] != b"ECS1" or b[4:8] != bytes([0x20, 0, 0, 0]):
        raise SystemExit("El blob no es una llave publica ECS1 de P-256 (72 bytes, cabecera ECS1 y longitud 32)")
    x = int.from_bytes(b[8:40], "big"); y = int.from_bytes(b[40:72], "big")
    if not (0 < x < P and 0 < y < P) or (y * y - (x * x * x - 3 * x + B)) % P != 0:
        raise SystemExit("El punto de la llave NO esta en la curva P-256: la linea esta mal copiada o danada")
    return kid, blob, hashlib.sha256(b).hexdigest()


def main():
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument("--kit", default=None, help="carpeta del kit v4.0 (por omision la de 'kit pc caja/v4.0*')")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--linea-clave", default=None)
    g.add_argument("--linea-clave-archivo", default=None)
    ap.add_argument("--llave", default=None, help="llave PRIVADA OTA de produccion (RSA). Sin ella solo se deja el candidato sin firmar")
    ap.add_argument("--salida", default=None, help="carpeta de trabajo del manifiesto (con --llave); debe traer lo ya publicado para conservar las series anteriores")
    ap.add_argument("--estaciones", default=None, help="obligatorio con --llave: caja-pollos, caja-soda o * (no hay valor por omision a proposito)")
    ap.add_argument("--actualizar-kit", action="store_true", help="tambien escribe la linea en 'orden clave publica.txt' de la carpeta del kit")
    ap.add_argument("--prueba", action="store_true", help="SOLO pruebas automaticas")
    a, resto = ap.parse_known_args()

    kit = a.kit
    if not kit:
        c = sorted(glob.glob(os.path.join(RAIZ, "kit pc caja", "v4.0*")))
        if not c:
            raise SystemExit("No encuentro la carpeta del kit v4.0")
        kit = c[0]
    kit = os.path.abspath(kit)
    for n in ("config.ps1", "ota serie.ps1", "15 ordenes.ps1", "15b ordenes sesion.ps1", "funciones ordenes.ps1", "27 asegurar ordenes.ps1", "20 actualizador.ps1", "21 relanzar.ps1", "11 latido.ps1"):
        if not os.path.isfile(os.path.join(kit, n)):
            raise SystemExit("A la carpeta del kit le falta %s: no es el kit v4.0" % n)

    if a.linea_clave_archivo:
        txt = open(a.linea_clave_archivo, encoding="utf-8-sig").read()
        if re.search(r"PRUEBA", txt, re.I) and not a.prueba:
            raise SystemExit("El archivo de la linea dice PRUEBA: es una llave de pruebas, no la real. Si es una corrida de pruebas use --prueba")
        lineas = [l.strip() for l in txt.splitlines() if l.strip() and not l.strip().startswith("#")]
        if len(lineas) != 1:
            raise SystemExit("El archivo debe traer exactamente UNA linea kid:blob (trae %d)" % len(lineas))
        linea = lineas[0]
    else:
        linea = a.linea_clave.strip()
    kid, blob, huella = validar_linea(linea)

    if a.llave:
        if not a.estaciones:
            raise SystemExit("Con --llave hay que decir --estaciones (caja-pollos, caja-soda o *): el alcance del lanzamiento lo decide quien publica")
        if not a.salida:
            raise SystemExit("Con --llave hay que decir --salida (la carpeta de trabajo con lo ya publicado)")
        if (not a.prueba) and (os.path.abspath(a.llave) == os.path.abspath(LLAVE_PRUEBA) or open(a.llave, "rb").read() == open(LLAVE_PRUEBA, "rb").read()):
            raise SystemExit("Esa es la llave de PRUEBAS del repositorio: no firma lanzamientos de verdad")

    with tempfile.TemporaryDirectory() as tmp:
        stage = os.path.join(tmp, "kit")
        os.makedirs(stage)
        for n in os.listdir(kit):
            if os.path.isfile(os.path.join(kit, n)) and (os.path.splitext(n)[1].lower() in (".ps1", ".bat") or n == "cargas indice.txt" or re.match(r"^carga \d\d [A-Za-z0-9._-]+\.txt$", n)):   # v3.9: el controlador y los iconos viajan como cargas de texto
                shutil.copyfile(os.path.join(kit, n), os.path.join(stage, n))
        contenido = ("﻿" + CABECERA + linea + "\r\n").encode("utf-8")
        open(os.path.join(stage, NOMBRE_CLAVE), "wb").write(contenido)
        if a.actualizar_kit:
            open(os.path.join(kit, NOMBRE_CLAVE), "wb").write(contenido)
            print("Linea escrita en %s" % os.path.join(kit, NOMBRE_CLAVE))

        if a.llave:
            salida = os.path.abspath(a.salida)
            cmd = [sys.executable, CREAR, stage, "--llave", a.llave, "--salida", salida, "--estaciones", a.estaciones] + resto
            r = subprocess.run(cmd, capture_output=True, text=True)
            sys.stdout.write(r.stdout); sys.stderr.write(r.stderr)
            if r.returncode != 0:
                raise SystemExit("crear_lanzamiento.py fallo")
            cfg = open(os.path.join(stage, "config.ps1"), encoding="utf-8-sig").read()
            serie = int(re.search(r"\$OtaSerie\s*=\s*(\d+)", open(os.path.join(stage, "ota serie.ps1"), encoding="utf-8-sig").read()).group(1))
            zpath = os.path.join(salida, "paquetes", "kit-%d.zip" % serie)
            man = json.load(open(os.path.join(salida, "manifiesto.json"), encoding="utf-8"))
            ent = [l for l in man["lanzamientos"] if l["serie"] == serie][0]
            if hashlib.sha256(open(zpath, "rb").read()).hexdigest() != ent["sha256"]:
                raise SystemExit("El SHA-256 del zip no coincide con el manifiesto (no deberia pasar)")
            comprobar_zip(zpath, linea)
            print("Manifiesto firmado con las series: %s" % ", ".join(str(l["serie"]) for l in man["lanzamientos"]))
            print("llave de ordenes: kid=%s  sha256(blob)=%s  (comparar con lo que entrego el coordinador)" % (kid, huella))
        else:
            # candidato sin firmar: se usa la llave de pruebas SOLO para poder correr crear_lanzamiento.py; el manifiesto que sale se descarta
            tmpsal = os.path.join(tmp, "salida")
            subprocess.check_call([sys.executable, CREAR, stage, "--llave", LLAVE_PRUEBA, "--salida", tmpsal, "--estaciones", "caja-pollos"], stdout=subprocess.DEVNULL)
            cfg = open(os.path.join(stage, "config.ps1"), encoding="utf-8-sig").read()
            version = re.search(r'\$VersionKit\s*=\s*"([^"]+)"', cfg).group(1)
            serie = int(re.search(r"\$OtaSerie\s*=\s*(\d+)", open(os.path.join(stage, "ota serie.ps1"), encoding="utf-8-sig").read()).group(1))
            destino = os.path.join(RAIZ, "ota-kit", "lanzamientos", "serie %d" % serie)
            os.makedirs(os.path.join(destino, "paquetes"), exist_ok=True)
            zdest = os.path.join(destino, "paquetes", "kit-%d.zip" % serie)
            shutil.copyfile(os.path.join(tmpsal, "paquetes", "kit-%d.zip" % serie), zdest)
            comprobar_zip(zdest, linea)
            sha = hashlib.sha256(open(zdest, "rb").read()).hexdigest()
            cand = {"version": version, "serie": serie, "estaciones": ["(lo decide quien publica)"], "url": "https://www.dmalabomba.com/kit-caja/ota/paquetes/kit-%d.zip" % serie,
                    "sha256": sha, "bytes": os.path.getsize(zdest), "minimo_actualizador": 1, "llave_ordenes_kid": kid,
                    "nota": "CANDIDATO sin firmar, con la llave publica de ordenes kid=%s dentro. El manifiesto y su firma se generan con la llave privada OTA de produccion." % kid}
            open(os.path.join(destino, "candidato-lanzamiento.json"), "w", encoding="utf-8", newline="\n").write(json.dumps(cand, indent=2) + "\n")
            open(os.path.join(destino, "LEEME candidato.txt"), "w", encoding="utf-8", newline="\n").write(
                "Lanzamiento CANDIDATO serie %d (%s). NO esta firmado ni publicado.\n\nPaquete: paquetes/kit-%d.zip  sha256=%s  bytes=%d  llave de ordenes kid=%s\n\n"
                "Para publicarlo (lo decide Emil; este repositorio no tiene la llave privada OTA):\n"
                "  1) Copiar la carpeta publicada actual (manifiesto.json, manifiesto.json.firma, paquetes/) a una carpeta de trabajo (conserva las series 37 a 39).\n"
                "  2) python3 ota-kit/empaquetar_v40.py --linea-clave \"<la misma linea>\" --llave <llave-ota-privada.pem> --salida <carpeta de trabajo> --estaciones caja-pollos [--desde ...]\n"
                "     (el zip sale identico: mismo SHA-256 que arriba).\n"
                "  3) Subir manifiesto.json, manifiesto.json.firma y paquetes/kit-%d.zip a www.dmalabomba.com/kit-caja/ota/ Y a dma-sitio.pages.dev/kit-caja/ota/.\n"
                % (serie, version, serie, sha, os.path.getsize(zdest), kid, serie))
            print("Candidato listo: serie %d %s sha256=%s kid=%s" % (serie, version, sha, kid))


def comprobar_zip(zpath, linea):
    with zipfile.ZipFile(zpath) as z:
        nombres = z.namelist()
        if len(nombres) > 80:
            raise SystemExit("El paquete trae mas de 80 archivos")
        for n in nombres:
            if os.path.splitext(n)[1].lower() not in (".ps1", ".bat", ".txt") or len(n) > 80 or re.search(r'[\\/:*?"<>|]|\.\.', n):
                raise SystemExit("Entrada no permitida en el paquete: %r" % n)
        if NOMBRE_CLAVE not in nombres:
            raise SystemExit("El paquete no trae %s" % NOMBRE_CLAVE)
        k = z.read(NOMBRE_CLAVE).decode("utf-8-sig")
        lineas = [l.strip() for l in k.splitlines() if l.strip() and not l.strip().startswith("#")]
        if lineas != [linea]:
            raise SystemExit("La llave dentro del zip no es la entregada")
        for n in ("15 ordenes.ps1", "15b ordenes sesion.ps1", "funciones ordenes.ps1", "27 asegurar ordenes.ps1", "20 actualizador.ps1"):
            if n not in nombres:
                raise SystemExit("Al paquete le falta %s" % n)
    print("Zip comprobado: %d archivos, la llave de ordenes va dentro" % len(nombres))


main()
