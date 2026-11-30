# Servidor falso de La Bomba para la prueba de la autoconfiguracion (app 2.13.0). Corre en el ejecutor; el emulador lo ve en 10.0.2.2:8099.
# /enrolar: entrega la configuracion SOLO con el codigo de prueba y hasta 3 veces (como el servidor real); otro codigo -> 401.
# /sms y /latido: verifican la firma HMAC con la clave de la configuracion y lo registran en aprov-recibidos.jsonl.
import hashlib, hmac, json, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CODIGO = "E0123456789abcdef0123456789abcdef"
SECRETO = b"claveDePruebaLarga123"
BASE = "http://10.0.2.2:8099"
usos = 0

def firma(b):
    return hmac.new(SECRETO, b, hashlib.sha256).hexdigest()

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def responder(self, codigo, cuerpo, extra=None):
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)

    def do_POST(self):
        global usos
        n = int(self.headers.get("Content-Length") or 0)
        cuerpo = self.rfile.read(n)
        if self.path.startswith("/enrolar"):
            try:
                d = json.loads(cuerpo)
            except Exception:
                d = {}
            ok = d.get("tipo") == "enrolar" and d.get("codigo") == CODIGO and usos < 3
            with open("aprov-recibidos.jsonl", "a") as out:
                out.write(json.dumps({"t": time.time(), "ruta": "/enrolar", "codigo_ok": ok, "cuerpo": cuerpo.decode("utf8", "replace")}) + "\n")
            if not ok:
                return self.responder(401, b'{"ok":false,"error":"codigo"}')
            usos += 1
            cfg = {"ok": True, "empresa": "soda",
                   "regla": {"sender": "4066", "is_sender_regex": False, "sms_filter": "", "url": BASE + "/sms", "sim_slot": 0,
                             "template": "{\n  \"from\":\"%from%\",\n  \"text\":\"%text%\",\n  \"sentStamp\":%sentStamp%,\n  \"empresa\":\"soda\"\n}",
                             "headers": "{\"User-agent\":\"SMS Forwarder App\"}", "retries_number": 10, "ignore_ssl": False,
                             "chunked_mode": False, "store_failed": True, "local_mode": True, "is_sms_enabled": True,
                             "sign_hmac_sha256": True, "secreto": SECRETO.decode()},
                   "latido": {"enabled": True, "url": BASE + "/latido", "intervalo_min": 15}}
            return self.responder(200, json.dumps(cfg).encode())
        ok = hmac.compare_digest(self.headers.get("X-Signature", ""), firma(cuerpo))
        with open("aprov-recibidos.jsonl", "a") as out:
            out.write(json.dumps({"t": time.time(), "ruta": self.path, "firma_ok": ok, "cuerpo": cuerpo.decode("utf8", "replace")}) + "\n")
        if not ok:
            return self.responder(401, b"")
        resp = json.dumps({"ok": True, "comandos": []} if self.path.startswith("/latido") else {"ok": True, "nuevos": 0}).encode()
        self.responder(200, resp, {"X-Signature": firma(resp)})

    def log_message(self, *a):
        pass

ThreadingHTTPServer(("0.0.0.0", 8099), H).serve_forever()
