
import { createHash, webcrypto as wc } from 'node:crypto';
const crypto_ = wc as any;
(globalThis as any).Deno = { env: { get: (k: string) => 'x' }, serve: (h: any) => { (globalThis as any).__h = h; } };
const kp = await crypto_.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pkcs8 = Buffer.from(await crypto_.subtle.exportKey('pkcs8', kp.privateKey)).toString('base64');
const log: any = { scripts: {}, ordenes: {}, firmas: {} };
let contador = 0;
(globalThis as any).__admin = {
  auth: { getUser: async () => ({ data: { user: { id: 'u' } }, error: null }) },
  from: () => ({ select: () => ({ order: async () => ({ data: [] }) }) }),
  rpc: async (n: string, a: any) => {
    if (n === 'fxs_usuario_por_auth') return { data: { activo: true, admin: true, id: '11111111-1111-1111-1111-111111111111', usuario: 'emil' } };
    if (n === 'equipo_script_guardar') { const h = createHash('sha256').update(a.p_texto, 'utf8').digest('hex'); if (h !== a.p_sha256) return { error: { message: 'el sha256 no coincide con el texto' } }; log.scripts[h] = a.p_texto; return { data: true }; }
    if (n === 'equipo_orden_reservar') { contador++; const o = { id: '22222222-2222-2222-2222-22222222222' + contador, estacion: a.p_estacion, accion: a.p_accion, parametros: a.p_parametros, contador, nonce: 'ab12', kid: 'k1', creada: 1000, vence: 1000 + a.p_ttl }; log.ordenes[o.id] = o; return { data: o }; }
    if (n === 'equipos_clave_privada') return { data: pkcs8 };
    if (n === 'equipo_orden_firmar') { log.firmas[a.p_id] = a.p_firma; return { data: true }; }
    return { data: null };
  },
};
await import('./fn.ts');
const h = (globalThis as any).__h;
const llamar = async (body: any, auth = 'Bearer x') => { const r = await h(new Request('http://x', { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })); return { st: r.status, j: await r.json() }; };
let fallos = 0; const ok = (c: boolean, t: string) => { console.log((c ? 'OK    ' : 'FALLO ') + t); if (!c) fallos++; };
const txt = 'Write-Output "hola ñandú"\r\nexit 0\r\n';
const r1 = await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: txt, vigencia_s: 120, tmax: 30 });
ok(r1.st === 200 && r1.j.ok === true, 'firmar_script responde ok: ' + JSON.stringify(r1.j).slice(0, 140));
const sha = createHash('sha256').update(txt, 'utf8').digest('hex');
ok(r1.j.sha256 === sha && log.scripts[sha] === txt, 'el sha256 es el del texto UTF-8 y el texto quedo guardado');
const o = log.ordenes[r1.j.id];
ok(o.accion === 'ejecutar' && o.parametros.sha256 === sha && o.parametros.tmax === '30' && Object.keys(o.parametros).length === 2, 'la orden lleva SOLO sha256 y tmax (el texto no viaja)');
const cad = ['LB1', o.estacion, o.id, o.contador, o.accion, o.creada, o.vence, o.nonce, o.kid, 'sha256=' + sha + '&tmax=30'].join('|');
const v = await crypto_.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, Buffer.from(log.firmas[r1.j.id], 'base64'), new TextEncoder().encode(cad));
ok(v === true && Buffer.from(log.firmas[r1.j.id], 'base64').length === 64, 'la firma P1363 (64 bytes) verifica con la publica sobre la cadena LB1');
const r2 = await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: 'x'.repeat(65537) });
ok(r2.st === 400 && /64 KB/.test(r2.j.error), 'mas de 64 KB se rechaza');
const r2b = await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: 'x'.repeat(65536) });
ok(r2b.st === 200, 'exactamente 64 KB se acepta');
const r2c = await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: 'ñ'.repeat(40000) });
ok(r2c.st === 400, 'el limite es en bytes UTF-8 (40000 letras de 2 bytes = 80000 bytes se rechaza)');
ok((await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: 'a', tmax: 4 })).st === 400, 'tmax 4 se rechaza');
ok((await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: 'a', tmax: 901 })).st === 400, 'tmax 901 se rechaza');
ok((await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: 'a', tmax: '30' })).st === 400, 'tmax como texto se rechaza');
ok((await llamar({ op: 'firmar_script', estacion: 'Caja Soda', script: 'a' })).st === 400, 'estacion con forma invalida se rechaza');
ok((await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: 5 })).st === 400, 'script que no es texto se rechaza');
ok((await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: '' })).st === 400, 'script vacio se rechaza');
ok((await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: 'a\u0000b' })).st === 400, 'script con NUL se rechaza');
ok((await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: 'a\ud800b' })).st === 400, 'script con sustituto suelto se rechaza');
const r3 = await llamar({ op: 'firmar_script', estacion: 'caja-soda', script: 'a' }, '');
ok(r3.st === 401, 'sin sesion: 401');
const r4 = await llamar({ op: 'firmar', estacion: 'caja-soda', orden: 'diagnostico', parametros: {}, vigencia_s: 300 });
ok(r4.st === 200 && r4.j.orden === 'diagnostico' && log.ordenes[r4.j.id].accion === 'diagnostico', 'la op firmar de siempre sigue igual');
console.log(fallos ? 'FALLOS: ' + fallos : 'TODO OK');
process.exit(fallos ? 1 : 0);
