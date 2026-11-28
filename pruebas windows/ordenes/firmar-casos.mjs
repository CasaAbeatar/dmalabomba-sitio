// Genera, con una llave de PRUEBA creada solo en este CI, las ordenes firmadas de los casos de prueba del receptor (kit v4.0).
// Replica EXACTAMENTE lo que hace la funcion de borde equipos-orden (Supabase): misma cadena firmada, misma firma ECDSA P-256 / SHA-256 (WebCrypto, formato P1363)
// y mismo formato de llave publica (blob BCRYPT ECS1 de 72 bytes en base64). Asi se prueba la compatibilidad entre quien firma (Deno/WebCrypto) y quien verifica (PowerShell/CNG).
// Uso: node firmar-casos.mjs <carpeta de salida> <estacion de la PC>
import { webcrypto as crypto, createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const salida = process.argv[2] || '.';
const ESTACION = process.argv[3] || 'caja-soda';
fs.mkdirSync(salida, { recursive: true });

const b64 = (u) => Buffer.from(u).toString('base64');
const hex = (u) => Buffer.from(u).toString('hex');

// --- copia literal de equipos-orden/index.ts ---
function canonParametros(p) { return Object.keys(p).sort().map((k) => `${k}=${p[k]}`).join('&'); }
function cadena(o) { return ['LB1', o.estacion, o.id, o.contador, o.accion, o.creada, o.vence, o.nonce, o.kid, canonParametros(o.parametros ?? {})].join('|'); }
async function generarClave() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)); // 04 || X || Y
  const blob = new Uint8Array(8 + 64);
  blob.set([0x45, 0x43, 0x53, 0x31, 0x20, 0, 0, 0], 0);
  blob.set(raw.slice(1), 8);
  const kid = hex(crypto.getRandomValues(new Uint8Array(4)));
  return { kid, priv: kp.privateKey, blob: b64(blob) };
}
async function firmar(clave, o) {
  return b64(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, clave.priv, new TextEncoder().encode(cadena(o)))));
}
// --- fin de la copia ---

// Con la variable de entorno CLAVES_JWK (ruta de un archivo) las dos llaves se guardan la primera vez y se REUSAN despues: la prueba del camino OTA mete la llave publica en el paquete
// al empezar y necesita ordenes frescas (vigencia maxima 900 s) varios minutos despues, firmadas por esa misma llave.
async function claveDe(x) { return { kid: x.kid, blob: x.blob, priv: await crypto.subtle.importKey('jwk', x.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']) }; }
async function cargarOGenerar() {
  const arch = process.env.CLAVES_JWK;
  if (arch && fs.existsSync(arch)) { const j = JSON.parse(fs.readFileSync(arch, 'utf8')); return [await claveDe(j.A), await claveDe(j.B)]; }
  const a = await generarClave(), b = await generarClave();
  if (arch) {
    const ex = async (k) => ({ kid: k.kid, blob: k.blob, jwk: await crypto.subtle.exportKey('jwk', k.priv) });
    fs.writeFileSync(arch, JSON.stringify({ A: await ex(a), B: await ex(b) }));
  }
  return [a, b];
}
const [A, B] = await cargarOGenerar();   // A = la llave que conoce la PC; B = una llave que la PC NO conoce
fs.writeFileSync(path.join(salida, 'clave.txt'), `# llave de PRUEBA generada en el CI\n${A.kid}:${A.blob}\n`);
fs.writeFileSync(path.join(salida, 'clave otra.txt'), `${B.kid}:${B.blob}\n`);

const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const ahora = Math.floor(Date.now() / 1000);
const MARCA = (n) => `C:\\ordenes-prueba\\marca${n}.txt`;
const scripts = {
  ok: `Write-Output "hola ñandú"\r\nWrite-Output ("usuario: " + [Environment]::UserName)\r\nAdd-Content -Path "${MARCA(1)}" -Value "x"\r\nexit 0\r\n`,
  falla: `Write-Output "antes de salir"\r\n[Console]::Error.WriteLine("mensaje en stderr")\r\nexit 3\r\n`,
  lento: `Write-Output "empiezo"\r\nStart-Sleep -Seconds 60\r\nAdd-Content -Path "${MARCA(3)}" -Value "no debio llegar"\r\n`,
  otro: `Add-Content -Path "${MARCA(2)}" -Value "no debio ejecutarse"\r\n`,
  simple: `Write-Output "simple"\r\n`,
};

let n = 0;
const casos = [];
async function orden({ accion = 'ejecutar', parametros = {}, contador, clave = A, kidDecl = null, estacion = ESTACION, creada = ahora, vence = ahora + Number(process.env.VIGENCIA_S || 300), id = randomUUID(), nonce = hex(randomBytes(12)) }) {
  const o = { id, estacion, accion, parametros, contador, nonce, kid: kidDecl ?? clave.kid, creada, vence };
  o.firma = await firmar(clave, o);
  return o;
}
async function caso(nombre, { esperado, contiene = '', ordenes, scripts: sc = {}, extra = {} }) {
  n++;
  const num = String(n).padStart(2, '0');
  fs.writeFileSync(path.join(salida, `caso-${num}-cola.json`), JSON.stringify(ordenes));
  fs.writeFileSync(path.join(salida, `caso-${num}-scripts.json`), JSON.stringify(sc));
  casos.push({ num, nombre, esperado, contiene, id: ordenes[0]?.id ?? '', ...extra });
}

// 01 firma valida: ejecuta; la salida vuelve con acentos
const o1 = await orden({ parametros: { sha256: sha(scripts.ok), tmax: '60' }, contador: 1 });
await caso('firma valida: ejecuta el script firmado y devuelve su salida con acentos', { esperado: 'ejecutada', contiene: 'hola ñandú', ordenes: [o1], scripts: { [o1.id]: scripts.ok } });
// 02 el script termina con error
const o2 = await orden({ parametros: { sha256: sha(scripts.falla) }, contador: 2 });
await caso('script con codigo de salida 3: queda como fallida y devuelve la salida y el stderr', { esperado: 'fallida', contiene: 'codigo de salida 3', ordenes: [o2], scripts: { [o2.id]: scripts.falla }, extra: { salida_contiene: 'mensaje en stderr' } });
// 03 tiempo maximo
const o3 = await orden({ parametros: { sha256: sha(scripts.lento), tmax: '5' }, contador: 3 });
await caso('tiempo maximo (5 s): el script se termina y queda como fallida', { esperado: 'fallida', contiene: 'tiempo agotado', ordenes: [o3], scripts: { [o3.id]: scripts.lento }, extra: { max_seg: 40 } });
// 04 firma de otra llave con el kid conocido
const o4 = await orden({ accion: 'latido_ya', contador: 4, clave: B, kidDecl: A.kid });
await caso('FIRMA INVALIDA (firmada con otra llave pero diciendo ser la conocida): se rechaza', { esperado: 'rechazada', contiene: 'firma invalida', ordenes: [o4] });
// 05 kid desconocido
const o5 = await orden({ accion: 'latido_ya', contador: 5, clave: B });
await caso('kid desconocido (llave que la PC no tiene): se rechaza', { esperado: 'rechazada', contiene: 'kid desconocido', ordenes: [o5] });
// 06 vencida
const o6 = await orden({ accion: 'latido_ya', contador: 6, creada: ahora - 1000, vence: ahora - 100 });
await caso('orden VENCIDA: se rechaza', { esperado: 'rechazada', contiene: 'vencida', ordenes: [o6] });
// 07 estacion equivocada
const o7 = await orden({ accion: 'latido_ya', contador: 7, estacion: 'caja-pollos' });
await caso('ESTACION equivocada (para otra caja, bien firmada): se rechaza', { esperado: 'rechazada', contiene: 'otra estacion', ordenes: [o7] });
// 08 contador repetido
const o8 = await orden({ accion: 'latido_ya', contador: 2 });
await caso('CONTADOR repetido (2, ya aceptado): se rechaza', { esperado: 'rechazada', contiene: 'contador 2 no es mayor', ordenes: [o8] });
// 09 nonce repetido
const o9 = await orden({ accion: 'latido_ya', contador: 9, nonce: o1.nonce });
await caso('NONCE repetido (el de la orden 1): se rechaza', { esperado: 'rechazada', contiene: 'nonce repetido', ordenes: [o9] });
// 10 id repetido
await caso('la MISMA orden 1 entregada otra vez: no se vuelve a ejecutar ni a reportar', { esperado: 'ninguno', ordenes: [o1], scripts: { [o1.id]: scripts.ok }, extra: { marca1_lineas: 1 } });
// 11 sha256 distinto
const o11 = await orden({ parametros: { sha256: sha(scripts.simple) }, contador: 11 });
await caso('SHA256 distinto: la base entrega un script diferente al firmado; se rechaza y NO se ejecuta', { esperado: 'rechazada', contiene: 'NO coincide con el sha256 firmado', ordenes: [o11], scripts: { [o11.id]: scripts.otro }, extra: { sin_marca2: true } });
// 12 accion fuera de la lista
const o12 = await orden({ accion: 'formatear_disco', contador: 12 });
await caso('ACCION fuera de la lista (bien firmada): se rechaza', { esperado: 'rechazada', contiene: 'accion fuera de la lista', ordenes: [o12] });
// 13 parametro extra en ejecutar
const o13 = await orden({ parametros: { sha256: sha(scripts.simple), tmax: '30', extra: '1' }, contador: 13 });
await caso('ejecutar con un parametro de mas: se rechaza', { esperado: 'rechazada', contiene: 'ejecutar solo admite', ordenes: [o13], scripts: { [o13.id]: scripts.simple } });
// 14 orden mal formada (parametro con espacio)
const o14 = await orden({ parametros: { sha256: sha(scripts.simple), tmax: '3 0' }, contador: 14 });
await caso('orden MAL FORMADA (valor de parametro con espacio): se ignora y queda en la bitacora', { esperado: 'ninguno', ordenes: [o14], extra: { log_contiene: 'ORDEN MAL FORMADA' } });
// 15 firma alterada despues de firmar
const o15 = await orden({ accion: 'latido_ya', contador: 15 });
o15.contador = 16;
await caso('orden ALTERADA despues de firmar (contador cambiado): se rechaza', { esperado: 'rechazada', contiene: 'firma invalida', ordenes: [o15] });
// 16 actualizar_kit sin sha256
const o16 = await orden({ accion: 'actualizar_kit', parametros: { version: '4.1' }, contador: 17 });
await caso('actualizar_kit sin sha256: se rechaza', { esperado: 'rechazada', contiene: 'parametros de actualizar_kit', ordenes: [o16] });
// 17 latido_ya
const o17 = await orden({ accion: 'latido_ya', contador: 18 });
await caso('latido_ya: la senal llega al latido (simulado) y se confirma', { esperado: 'ejecutada', contiene: 'latido atendio', ordenes: [o17], extra: { latido_simulado: true } });
// 18 diagnostico
const o18 = await orden({ accion: 'diagnostico', contador: 19 });
await caso('diagnostico: devuelve el resumen del receptor y, si hay sesion, el de 10 diagnostico.ps1', { esperado: 'ejecutada', contiene: 'diagnostico:', ordenes: [o18], extra: { salida_contiene: 'DIAGNOSTICO del receptor' } });
// 19 captura (informativo: depende de que el ejecutor tenga pantalla)
const o19 = await orden({ accion: 'captura', contador: 20 });
await caso('captura de pantalla (informativo: depende de que el ejecutor tenga escritorio)', { esperado: 'cualquiera', ordenes: [o19], extra: { informativo: true } });
// 20 reiniciar_windows (en pruebas nunca llama a shutdown)
const o20 = await orden({ accion: 'reiniciar_windows', contador: 21 });
await caso('reiniciar_windows (en pruebas NO llama a shutdown; las reglas de horario se aplican)', { esperado: 'cualquiera', ordenes: [o20], extra: { informativo: true } });
// 21 reloj de la base adelantado: la orden esta vigente por el reloj de la PC pero vencida por el de la base
const o21 = await orden({ accion: 'latido_ya', contador: 22 });
await caso('el vencimiento se mide con la HORA DE LA BASE (aqui adelantada 2000 s): se rechaza como vencida', { esperado: 'rechazada', contiene: 'vencida', ordenes: [o21], extra: { hora_base_mas: 2000 } });
// 22 tope por hora
const o22 = await orden({ accion: 'latido_ya', contador: 23 });
await caso('TOPE de ordenes por hora (60 ya aceptadas en la ultima hora): se rechaza', { esperado: 'rechazada', contiene: 'tope de ordenes por hora', ordenes: [o22], extra: { estado_con_tope: true } });
// 23 revocar (al final de los que usan identidad)
const o23 = await orden({ accion: 'revocar_equipo', contador: 24 });
await caso('revocar_equipo: avisa a la base ANTES de borrar la clave local, luego borra la identidad y deja revocado.txt', { esperado: 'ejecutada', contiene: 'equipo revocado', ordenes: [o23], extra: { revoca: true } });
// 24 apagado local (identidad restaurada por el script de pruebas)
const o24 = await orden({ parametros: { sha256: sha(scripts.simple) }, contador: 25 });
await caso('apagado local (archivo ordenes\\desactivadas): la orden valida NO se ejecuta; al quitarlo, si', { esperado: 'ejecutada', contiene: 'codigo 0', ordenes: [o24], scripts: { [o24.id]: scripts.simple }, extra: { apagado_local: true } });
// 25 estado local ilegible
const o25 = await orden({ parametros: { sha256: sha(scripts.simple) }, contador: 30 });
await caso('estado local ILEGIBLE (archivo y copia danados): se rechaza todo durante 15 min en vez de partir de cero', { esperado: 'rechazada', contiene: 'estado local reiniciado', ordenes: [o25], scripts: { [o25.id]: scripts.simple }, extra: { estado_ilegible: true } });
const o26 = await orden({ parametros: { sha256: sha(scripts.simple) }, contador: 31 });
await caso('pasado el bloqueo (se simula) la orden valida siguiente se ejecuta', { esperado: 'ejecutada', contiene: 'codigo 0', ordenes: [o26], scripts: { [o26.id]: scripts.simple }, extra: { quitar_bloqueo: true } });
// 27 resultado sin red
const o27 = await orden({ parametros: { sha256: sha(scripts.simple) }, contador: 40 });
await caso('resultado SIN RED: queda en cola en disco y se reenvia al volver', { esperado: 'ejecutada', contiene: 'codigo 0', ordenes: [o27], scripts: { [o27.id]: scripts.simple }, extra: { sin_red_resultado: true } });

fs.writeFileSync(path.join(salida, 'casos.json'), JSON.stringify({ estacion: ESTACION, kidA: A.kid, kidB: B.kid, casos }, null, 1));
fs.writeFileSync(path.join(salida, 'scripts muestra.txt'), Object.entries(scripts).map(([k, v]) => `## ${k} sha256=${sha(v)}\n${v}`).join('\n'));
console.log(`casos: ${casos.length}; llave de prueba ${A.kid}`);
