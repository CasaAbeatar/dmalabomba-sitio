// Arnés de pruebas de la administración del facturador (1 dic 2026).
// Sirve la carpeta del repositorio en 127.0.0.1, entra con una SESIÓN FALSA (sin credenciales reales) e intercepta TODAS las llamadas a Supabase
// (rest/rpc, auth, functions, storage) con datos INVENTADOS. Nada sale a internet ni toca producción.
// Uso: node arnes.mjs  (CAPTURAS=ruta cambia dónde guarda las imágenes; PRUEBAS=ruta1,ruta2 limita las pantallas)
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..');
const salida = path.resolve(process.env.CAPTURAS || path.join(aqui, 'resultados'));
fs.mkdirSync(salida, { recursive: true });
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
const servidor = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(raiz, p);
  if (!f.startsWith(raiz) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('no'); }
  r.writeHead(200, { 'content-type': tipos[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise((ok) => servidor.listen(8131, '127.0.0.1', ok));
const base = 'http://127.0.0.1:8131/facturacion/index.html';

import { responder } from './datos.mjs';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const ahoraS = Math.floor(Date.now() / 1000);
const jwt = [b64({ alg: 'HS256', typ: 'JWT' }), b64({ sub: '00000000-0000-0000-0000-000000000001', role: 'authenticated', aud: 'authenticated', exp: ahoraS + 36000 }), 'firma-falsa'].join('.');
const sesion = { access_token: jwt, refresh_token: 'refresco-falso', token_type: 'bearer', expires_in: 36000, expires_at: ahoraS + 36000, user: { id: '00000000-0000-0000-0000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'admin-prueba@ejemplo.invalid' } };

export const llamadas = [];
export async function nuevaPagina(nav, vista, tactil) {
  const ctx = await nav.newContext({ viewport: vista, hasTouch: tactil, isMobile: tactil, deviceScaleFactor: tactil ? 2 : 1, locale: 'es-CR', timezoneId: 'America/Costa_Rica' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (ruta) => ruta.abort()); // nada sale de la máquina (se registra primero: Playwright da prioridad a la última ruta)
  await ctx.addInitScript((s) => { try { localStorage.setItem('sb-facturador', JSON.stringify(s)); localStorage.setItem('fx_empresa', JSON.stringify({ codigo: 'pollos', nombre: 'Pollos La Bomba' })); } catch { /* nada */ } }, sesion);
  await ctx.route('**/rest/v1/rpc/*', async (ruta) => {
    const q = ruta.request();
    if (q.method() === 'OPTIONS') return ruta.fulfill({ status: 204, headers: cors });
    const nombre = new URL(q.url()).pathname.split('/').pop();
    let args = {}; try { args = JSON.parse(q.postData() || '{}'); } catch { /* sin cuerpo */ }
    llamadas.push(nombre);
    const r = responder(nombre, args);
    return ruta.fulfill({ status: r.estado, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(r.cuerpo) });
  });
  await ctx.route('**/rest/v1/*', (ruta) => ruta.request().method() === 'OPTIONS' ? ruta.fulfill({ status: 204, headers: cors }) : ruta.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: '[]' }));
  await ctx.route('**/auth/v1/**', (ruta) => ruta.request().method() === 'OPTIONS' ? ruta.fulfill({ status: 204, headers: cors }) : ruta.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(ruta.request().url().includes('/user') ? sesion.user : sesion) }));
  await ctx.route('**/functions/v1/**', (ruta) => ruta.request().method() === 'OPTIONS' ? ruta.fulfill({ status: 204, headers: cors }) : ruta.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: '{"ok":true}' }));
  await ctx.route('**/storage/v1/**', (ruta) => ruta.fulfill({ status: 404, headers: cors, body: '{}' }));
  const pag = await ctx.newPage();
  const errores = [];
  pag.on('pageerror', (e) => errores.push(String(e)));
  pag.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|favicon|ERR_FAILED/i.test(m.text())) errores.push(m.text()); });
  return { ctx, pag, errores };
}

// Medidas de sobrecarga de la pantalla visible (solo lo que se ve, sin lo oculto)
export const medir = (pag) => pag.evaluate(() => {
  const visible = (e) => { const b = e.getBoundingClientRect(); const s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[hidden]'); };
  const centro = document.querySelector('.fx-centro') || document.querySelector('#raiz') || document.body;
  const dentro = (e) => centro.contains(e);
  const botones = [...document.querySelectorAll('button, a.btn, [role=button], input[type=button], input[type=submit]')].filter((e) => visible(e) && dentro(e));
  const campos = [...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea')].filter((e) => visible(e) && dentro(e));
  const ancho = document.documentElement.clientWidth;
  const desliza = [...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return (s.overflowX === 'auto' || s.overflowX === 'scroll') && e.scrollWidth > e.clientWidth + 1 && visible(e); }).slice(0, 4).map((e) => e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0]);
  const fuera = [...document.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > ancho + 1 && visible(e) && !e.closest('.fx-nav,.fx-rail,.fx-hoja,.fx-barra'); }).slice(0, 4).map((e) => e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0]);
  return { botones: botones.length, campos: campos.length, desborde: document.documentElement.scrollWidth > ancho + 1, desliza, fuera, alto: Math.round(document.documentElement.scrollHeight), titulo: (document.querySelector('.cab-titulo, h1')?.textContent || '').trim().slice(0, 60) };
});

export const nombreSeguro = (s) => s.replace(/[^a-z0-9áéíóúñ]+/gi, '-').replace(/^-|-$/g, '');

if (import.meta.url === 'file://' + process.argv[1].replace(/ /g, '%20') || process.argv[1].endsWith('arnes.mjs')) {
  const nav = await chromium.launch({ channel: 'chrome' });
  const RUTAS = (process.env.PRUEBAS ? process.env.PRUEBAS.split(',') : ['inicio', 'admin', 'admin/inventarios', 'admin/productos', 'admin/contabilidad', 'admin/respaldos', 'admin/usuarios', 'admin/alertas-hacienda', 'admin/informes', 'admin/bodega', 'admin/avisos', 'admin/numeracion', 'admin/configuracion', 'admin/pantalla-cliente']);
  const informe = [];
  for (const [perfil, vista, tactil] of [['pc', { width: 1366, height: 800 }, false], ['celular', { width: 390, height: 844 }, true]]) {
    const { ctx, pag, errores } = await nuevaPagina(nav, vista, tactil);
    for (const ruta of RUTAS) {
      errores.length = 0;
      await pag.goto(base + '#' + ruta, { waitUntil: 'load' });
      await pag.waitForTimeout(1800);
      const m = await medir(pag);
      const archivo = path.join(salida, `${perfil} ${nombreSeguro(ruta)}.png`);
      await pag.screenshot({ path: archivo, fullPage: false });
      informe.push({ perfil, ruta, ...m, errores: errores.slice(0, 2).join(' | ').slice(0, 160) });
      console.log(perfil.padEnd(8), ruta.padEnd(24), 'botones', String(m.botones).padStart(3), 'campos', String(m.campos).padStart(2), m.desborde ? 'DESBORDE' : '', m.desliza.length ? 'DESLIZA ' + m.desliza.join(',') : '', m.fuera.length ? 'FUERA ' + m.fuera.join(',') : '', errores.length ? 'ERR ' + errores[0].slice(0, 80) : '');
    }
    await ctx.close();
  }
  fs.writeFileSync(path.join(salida, 'medidas.json'), JSON.stringify({ llamadasSinDatos: [...new Set(llamadas)].sort(), informe }, null, 1));
  await nav.close(); servidor.close();
  process.exit(0);
}
