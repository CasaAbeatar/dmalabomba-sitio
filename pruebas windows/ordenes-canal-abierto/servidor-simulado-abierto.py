#!/usr/bin/env python3
"""Servidor SIMULADO de las funciones SQL de la base (PostgREST /rest/v1/rpc/...) para probar el RECEPTOR DEL CANAL ABIERTO (v4.4, copia de trabajo) sin tocar la base real.
Copia de "servidor-simulado.py" (kit v4.0) + dos RPC nuevas que usan archivo_subir/archivo_bajar: equipo_archivo_obtener (entrega el contenido en base64 para bajar)
y equipo_archivo_subir (recibe el contenido en base64 y lo guarda en subidas.jsonl). No son funciones reales de Supabase: son SOLO el estandin de pruebas de este canal.
Lee/escribe en la carpeta --dir: cola.json, scripts.json, archivos.json ({id de orden: contenido base64 a entregar en archivo_bajar}), resultados.jsonl, subidas.jsonl, peticiones.log,
hora_mas.txt y fallar_resultados.flag."""
import argparse, json, os, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ap = argparse.ArgumentParser()
ap.add_argument('--dir', required=True)
ap.add_argument('--puerto', type=int, default=8777)
ap.add_argument('--estacion', default='caja-soda')
ap.add_argument('--token', default='tok-prueba')
ap.add_argument('--identidad', default='')
a = ap.parse_args()
D = a.dir
os.makedirs(D, exist_ok=True)


def leer(nombre, defecto):
    try:
        with open(os.path.join(D, nombre), encoding='utf-8-sig') as f:
            return json.load(f)
    except Exception:
        return defecto


def anotar(linea):
    with open(os.path.join(D, 'peticiones.log'), 'a', encoding='utf-8') as f:
        f.write('%s %s\n' % (time.strftime('%H:%M:%S'), linea))


class H(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def responder(self, codigo, cuerpo):
        datos = json.dumps(cuerpo, ensure_ascii=False).encode('utf-8')
        self.send_response(codigo)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(datos)))
        self.end_headers()
        self.wfile.write(datos)

    def do_POST(self):
        largo = int(self.headers.get('Content-Length') or 0)
        crudo = self.rfile.read(largo)
        try:
            cuerpo = json.loads(crudo.decode('utf-8'))
        except Exception:
            return self.responder(400, {'message': 'json'})
        nombre = self.path.rsplit('/', 1)[-1]
        if not self.headers.get('apikey'):
            return self.responder(401, {'message': 'sin apikey'})
        autorizado = cuerpo.get('p_estacion') == a.estacion and cuerpo.get('p_token') == a.token
        anotar('%s autorizado=%s' % (nombre, autorizado))
        if not autorizado:
            return self.responder(200, {'ok': False})
        if nombre == 'equipo_ordenes_sondeo':
            mas = 0
            try:
                mas = int(open(os.path.join(D, 'hora_mas.txt')).read().strip())
            except Exception:
                mas = 0
            return self.responder(200, {'ok': True, 'hora': int(time.time()) + mas, 'ordenes': leer('cola.json', [])})
        if nombre == 'equipo_script_obtener':
            texto = leer('scripts.json', {}).get(cuerpo.get('p_orden'))
            if texto is None:
                return self.responder(200, {'ok': False, 'motivo': 'no hay orden vigente para ese script'})
            return self.responder(200, {'ok': True, 'texto': texto})
        if nombre == 'equipo_orden_resultado':
            if os.path.exists(os.path.join(D, 'fallar_resultados.flag')):
                return self.responder(500, {'message': 'simulado: fallo'})
            reg = {'orden': cuerpo.get('p_orden'), 'estado': cuerpo.get('p_estado'), 'resultado': cuerpo.get('p_resultado'), 'salida': cuerpo.get('p_salida'),
                   'captura_letras': len(cuerpo.get('p_captura') or ''), 'hora': time.time(), 'existe_identidad': os.path.exists(a.identidad) if a.identidad else None}
            with open(os.path.join(D, 'resultados.jsonl'), 'a', encoding='utf-8') as f:
                f.write(json.dumps(reg, ensure_ascii=True) + '\n')
            return self.responder(200, {'ok': True, 'aplicado': True})
        return self.responder(404, {'message': 'funcion desconocida'})


ThreadingHTTPServer.daemon_threads = True
srv = ThreadingHTTPServer(('127.0.0.1', a.puerto), H)
print('servidor simulado en 127.0.0.1:%d' % a.puerto, flush=True)
srv.serve_forever()
