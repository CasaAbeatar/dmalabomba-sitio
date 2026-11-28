// equipos-orden: firma y administra las ORDENES a las computadoras de caja (16 nov 2026; v3 del 28 nov 2026: agrega la op firmar_script y el helper reservarYFirmar; el resto igual a la v2).
// Seguridad (ver /tmp/revision/canal-firmado.md): verify_jwt activo + sesion de ADMINISTRADOR del facturador revisada con Auth aqui mismo;
// firma ECDSA P-256 / SHA-256 (formato P1363, r||s) con una clave privada que vive SOLO en Vault; la base solo guarda ordenes ya firmadas.
// La clave privada nunca se devuelve ni se escribe en logs. Lista cerrada de acciones y parametros validada en la base (equipo_orden_reservar).
import { createClient } from 'npm:@supabase/supabase-js@2';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SVC = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORIGENES = ['https://panel.dmalabomba.com', 'https://dmalabomba.com', 'https://www.dmalabomba.com', 'http://localhost:8000'];
const admin = createClient(URL_, SVC, { auth: { persistSession: false, autoRefreshToken: false } });

const cors = (req: Request) => {
  const o = req.headers.get('origin') ?? '';
  return { 'Access-Control-Allow-Origin': ORIGENES.includes(o) ? o : ORIGENES[0], 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '600', Vary: 'Origin' };
};
const json = (req: Request, b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const b64 = (u: Uint8Array) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const deb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (u: Uint8Array) => [...u].map((x) => x.toString(16).padStart(2, '0')).join('');

// Cadena EXACTA que se firma y que la PC reconstruye (15 ordenes.ps1, Orden-Cadena). Si se cambia aqui, hay que cambiarla alla.
function canonParametros(p: Record<string, string>): string {
  return Object.keys(p).sort().map((k) => `${k}=${p[k]}`).join('&');
}
function cadena(o: any): string {
  return ['LB1', o.estacion, o.id, o.contador, o.accion, o.creada, o.vence, o.nonce, o.kid, canonParametros(o.parametros ?? {})].join('|');
}

async function adminActual(req: Request): Promise<{ usuario: string } | Response> {
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return json(req, { ok: false, error: 'Sesion no valida.' }, 401);
  const { data: ud, error: ue } = await admin.auth.getUser(jwt);
  if (ue || !ud?.user?.id) return json(req, { ok: false, error: 'La sesion ya no es valida. Entre de nuevo.' }, 401);
  const { data: u } = await admin.rpc('fxs_usuario_por_auth', { p_auth: ud.user.id });
  if (!u || u.activo !== true || u.admin !== true || !UUID.test(String(u.id))) return json(req, { ok: false, error: 'Solo para administradores.' }, 403);
  return { usuario: String(u.usuario ?? '').slice(0, 40) };
}

async function claveFirma(kid: string): Promise<CryptoKey> {
  const { data, error } = await admin.rpc('equipos_clave_privada', { p_kid: kid });
  if (error || !data) throw new Error('sin clave privada');
  return await crypto.subtle.importKey('pkcs8', deb64(String(data)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}


// Reserva la orden en la base (contador, nonce, kid, vigencia; la base valida lista cerrada y parametros), la firma con la clave del Vault y guarda la firma.
async function reservarYFirmar(req: Request, usuario: string, estacion: string, accion: string, parametros: Record<string, string>, ttl: number, sha256?: string): Promise<Response> {
  const { data: r, error: re } = await admin.rpc('equipo_orden_reservar', { p_estacion: estacion, p_accion: accion, p_parametros: parametros, p_ttl: ttl, p_actor: usuario });
  if (re || !r) return json(req, { ok: false, error: String(re?.message ?? 'No se pudo crear la orden').slice(0, 160) }, 400);
  const clave = await claveFirma(r.kid);
  const firma = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, clave, new TextEncoder().encode(cadena(r)))); // P1363 r||s
  const { data: ok, error: fe } = await admin.rpc('equipo_orden_firmar', { p_id: r.id, p_firma: b64(firma), p_actor: usuario });
  if (fe || ok !== true) return json(req, { ok: false, error: 'No se pudo guardar la firma.' }, 500);
  console.log(JSON.stringify({ ev: 'orden_firmada', id: r.id, estacion, accion, por: usuario }));
  const sal: Record<string, unknown> = { ok: true, id: r.id, estacion, orden: accion, contador: r.contador, vence: r.vence, nota: 'La PC la recibe en su proximo sondeo (unos 10 segundos); el resultado vuelve por su canal y se ve en el panel.' };
  if (sha256) sal.sha256 = sha256;
  return json(req, sal);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return json(req, { ok: false, error: 'Metodo no permitido' }, 405);
  const quien = await adminActual(req);
  if (quien instanceof Response) return quien;
  let b: any = {};
  try { b = await req.json(); } catch { /* vacio */ }
  const op = String(b.op ?? '');
  try {
    if (op === 'estado') {
      const { data: est } = await admin.rpc('equipos_canal_estado');
      const { data: claves } = await admin.from('equipos_firma_publicas').select('kid, pub_blob, activa, creada').order('creada', { ascending: false });
      return json(req, { ok: true, estado: est, claves_publicas: claves ?? [] });
    }
    if (op === 'interruptor') {
      if (typeof b.activo !== 'boolean') return json(req, { ok: false, error: 'Falta activo (true o false).' }, 400);
      await admin.rpc('equipos_canal_interruptor', { p_activo: b.activo, p_actor: quien.usuario });
      console.log(JSON.stringify({ ev: 'canal_interruptor', activo: b.activo, por: quien.usuario }));
      return json(req, { ok: true, activo: b.activo });
    }
    if (op === 'estacion') {
      if (!/^[a-z0-9-]{3,40}$/.test(String(b.estacion ?? '')) || typeof b.permitir !== 'boolean') return json(req, { ok: false, error: 'Estacion o valor no validos.' }, 400);
      const { data } = await admin.rpc('equipos_canal_estacion', { p_estacion: b.estacion, p_permitir: b.permitir, p_actor: quien.usuario });
      return json(req, { ok: data === true, estacion: b.estacion, permitir: b.permitir });
    }
    if (op === 'cancelar') {
      if (!UUID.test(String(b.id ?? ''))) return json(req, { ok: false, error: 'Orden no valida.' }, 400);
      const { data } = await admin.rpc('equipo_orden_cancelar', { p_id: b.id, p_actor: quien.usuario });
      return json(req, { ok: data === true });
    }
    if (op === 'generar_clave') {
      // Genera el par ECDSA P-256. La privada va directo a Vault; solo se devuelve la publica (blob BCRYPT ECS1, listo para el kit).
      const { data: est } = await admin.rpc('equipos_canal_estado');
      if (est?.kid_activa && b.rotar !== true) return json(req, { ok: false, error: 'Ya hay una clave de firma activa. Para cambiarla envie rotar:true (la anterior sigue aceptada por las PC hasta que se quite de su archivo).' }, 409);
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
      const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey));
      const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)); // 04 || X || Y
      const blob = new Uint8Array(8 + 64);
      blob.set([0x45, 0x43, 0x53, 0x31, 0x20, 0, 0, 0], 0); // 'ECS1' (ECDSA P-256 publica) + cbKey = 32
      blob.set(raw.slice(1), 8);
      const kid = hex(crypto.getRandomValues(new Uint8Array(4)));
      const { error } = await admin.rpc('equipos_clave_guardar', { p_kid: kid, p_priv: b64(pkcs8), p_pub_blob: b64(blob), p_actor: quien.usuario });
      if (error) throw new Error('no se pudo guardar la clave');
      console.log(JSON.stringify({ ev: 'clave_generada', kid, por: quien.usuario }));
      return json(req, { ok: true, kid, pub_blob: b64(blob), archivo_kit: `${kid}:${b64(blob)}` });
    }
    if (op === 'firmar') {
      const estacion = String(b.estacion ?? '');
      const accion = String(b.orden ?? '');
      const ttl = Number.isInteger(b.vigencia_s) ? b.vigencia_s : 300;
      if (!/^[a-z0-9-]{3,40}$/.test(estacion)) return json(req, { ok: false, error: 'Estacion no valida.' }, 400);
      return await reservarYFirmar(req, quien.usuario, estacion, accion, b.parametros ?? {}, ttl);
    }
    if (op === 'firmar_script') {
      // Orden 'ejecutar': el texto del script se guarda en la base (equipos_scripts, maximo 64 KB) y la orden FIRMADA lleva solo su sha256 (y tmax opcional).
      // La PC baja el texto por su canal autenticado y lo ejecuta SOLO si su SHA-256 coincide con el firmado. El texto del script nunca se escribe en los logs.
      const estacion = String(b.estacion ?? '');
      const script = b.script;
      const ttl = Number.isInteger(b.vigencia_s) ? b.vigencia_s : 300;
      if (!/^[a-z0-9-]{3,40}$/.test(estacion)) return json(req, { ok: false, error: 'Estacion no valida.' }, 400);
      if (typeof script !== 'string' || script.length < 1) return json(req, { ok: false, error: 'Falta el script (texto).' }, 400);
      if (script.includes('\u0000') || ((script as any).isWellFormed && !(script as any).isWellFormed())) return json(req, { ok: false, error: 'El script tiene caracteres no validos.' }, 400);
      const bytes = new TextEncoder().encode(script);
      if (bytes.length > 65536) return json(req, { ok: false, error: 'El script pasa de 64 KB.' }, 400);
      const parametros: Record<string, string> = { sha256: hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))) };
      if (b.tmax !== undefined && b.tmax !== null) {
        if (!Number.isInteger(b.tmax) || b.tmax < 5 || b.tmax > 900) return json(req, { ok: false, error: 'tmax debe ser un entero de 5 a 900 segundos.' }, 400);
        parametros.tmax = String(b.tmax);
      }
      const { data: g, error: ge } = await admin.rpc('equipo_script_guardar', { p_sha256: parametros.sha256, p_texto: script, p_actor: quien.usuario });
      if (ge || g !== true) return json(req, { ok: false, error: String(ge?.message ?? 'No se pudo guardar el script').slice(0, 160) }, 400);
      console.log(JSON.stringify({ ev: 'script_guardado', sha256: parametros.sha256, bytes: bytes.length, estacion, por: quien.usuario }));
      return await reservarYFirmar(req, quien.usuario, estacion, 'ejecutar', parametros, ttl, parametros.sha256);
    }
    return json(req, { ok: false, error: 'Operacion desconocida.' }, 400);
  } catch (e) {
    console.error(JSON.stringify({ ev: 'equipos_orden_error', op, detalle: String((e as Error).message).slice(0, 160) }));
    return json(req, { ok: false, error: 'No se pudo completar. Intente de nuevo.' }, 503);
  }
});
