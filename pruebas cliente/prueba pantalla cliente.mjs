// Pruebas de la pantalla del cliente (facturacion/cliente). Se corre desde la raiz del repo:
//   node "pruebas cliente/prueba pantalla cliente.mjs"
// Usa el modo ?demo=... de la propia pantalla (sin caja ni base de datos).
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const raiz = path.resolve(process.cwd());
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const srv = http.createServer((q, r) => { const p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(raiz, p);
  if (!f.startsWith(raiz) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('no'); }
  r.writeHead(200, { 'content-type': tipos[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const base = 'http://127.0.0.1:' + srv.address().port + '/facturacion/cliente/index.html?';
let total = 0, malas = 0;
const anotar = (n, ok, d = '') => { total++; if (!ok) malas++; console.log(ok ? 'OK   ' : 'FALLA', n, ok ? '' : d); };
const b = await chromium.launch();
const ir = async (w, h, q) => { const pg = await b.newPage({ viewport: { width: w, height: h } }); const errs = []; pg.on('pageerror', (e) => errs.push(String(e))); await pg.goto(base + q); await pg.waitForTimeout(900); pg.errs = errs; return pg; };
const lum = (rgb) => { const [r, g, bl] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
const rgbDe = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
const contraste = (a, c) => { const x = lum(rgbDe(a)), y = lum(rgbDe(c)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// 1) El ₡ queda en una sola columna y las cifras alineadas por posición (lista y pie), con céntimos parejos
for (const [w, h, nom] of [[1920, 1080, '1080p'], [1366, 768, '768p'], [1080, 1920, 'vertical']]) {
  const pg = await ir(w, h, 'demo=cuenta&empresa=soda&cliente=juridica&lineas=6');
  const g = await pg.evaluate(() => {
    const x = (sel, k) => [...document.querySelectorAll(sel)].map((e) => Math.round(e.getBoundingClientRect()[k]));
    return { simL: x('#cu-lista .cu-sim', 'left'), numR: x('#cu-lista .cu-num', 'right'), pSimL: x('#cu-sub .cu-sim', 'left'), pNumR: x('#cu-sub .cu-num', 'right'), n: document.querySelectorAll('#cu-lista .cu-fila').length, textosPie: [...document.querySelectorAll('#cu-sub .cu-num')].map((e) => e.textContent) };
  });
  const igual = (a) => a.length > 0 && a.every((v) => Math.abs(v - a[0]) <= 1);
  anotar(`${nom}: ₡ de la lista en la misma columna (${g.simL.length} filas)`, igual(g.simL) && g.simL.length === 6, JSON.stringify(g.simL));
  anotar(`${nom}: cifras de la lista alineadas a la derecha`, igual(g.numR), JSON.stringify(g.numR));
  anotar(`${nom}: ₡ del pie en la misma columna`, igual(g.pSimL) && g.pSimL.length === 3, JSON.stringify(g.pSimL));
  anotar(`${nom}: cifras del pie alineadas por posición`, igual(g.pNumR), JSON.stringify(g.pNumR));
  anotar(`${nom}: pie con céntimos parejos (todas con coma decimal)`, g.textosPie.every((t) => /,\d\d$/.test(t)), g.textosPie.join('|'));
  anotar(`${nom}: sin errores de página`, pg.errs.length === 0, pg.errs.join(';'));
  await pg.close();
}
// sin céntimos en ninguna cifra: no se agregan ,00
{ const pg = await ir(1920, 1080, 'demo=cuenta&empresa=soda&lineas=3');
  const t = await pg.evaluate(() => [...document.querySelectorAll('#cu-lista .cu-num, #cu-sub .cu-num')].map((e) => e.textContent));
  anotar('cifras enteras quedan enteras en la lista', t.slice(0, 3).every((x) => !/,/.test(x)), t.join('|'));
  await pg.close(); }

// 2) Identidad: Soda placa roja con logo ámbar; Pollos placa ámbar con logo rojo; neutro sin placa
{ const pg = await ir(1920, 1080, 'demo=cuenta&empresa=soda&cliente=fisica');
  const s = await pg.evaluate(() => { const m = document.querySelector('.cu-marca'), l = document.getElementById('cu-logo'), e = document.getElementById('cu-emp'); return { bg: getComputedStyle(m).backgroundColor, fg: getComputedStyle(e).color, logoVisible: !l.hidden, src: l.src, nat: l.naturalWidth, txt: e.textContent, px: parseFloat(getComputedStyle(e).fontSize), peso: getComputedStyle(e).fontWeight }; });
  anotar('Soda: placa roja #B81622', s.bg === 'rgb(184, 22, 34)', s.bg);
  anotar('Soda: letras ámbar #F3A62C', s.fg === 'rgb(243, 166, 44)', s.fg);
  anotar('Soda: logo ámbar cargado', s.logoVisible && /logo-soda-ambar\.svg$/.test(s.src) && s.nat > 0, `${s.src} ${s.nat}`);
  anotar('Soda: texto de la placa es «grande y negrita» (3,24:1 solo vale para letras grandes)', s.px * 1 >= 24 && Number(s.peso) >= 700 && contraste(s.bg, s.fg) >= 3, `${s.px}px ${s.peso}`);
  await pg.close(); }
{ const pg = await ir(1920, 1080, 'demo=cuenta&empresa=pollos&cliente=juridica');
  const s = await pg.evaluate(() => { const m = document.querySelector('.cu-marca'), l = document.getElementById('cu-logo'), e = document.getElementById('cu-emp'), ced = document.querySelector('.cli-ced-v'), tot = document.getElementById('cu-total');
    const ps = getComputedStyle(ced); return { bg: getComputedStyle(m).backgroundColor, fg: getComputedStyle(e).color, logoVisible: !l.hidden, src: l.src, nat: l.naturalWidth, cedBg: ps.backgroundColor, cedFg: ps.color, total: getComputedStyle(tot).color }; });
  anotar('Pollos: placa ámbar #F3A62C', s.bg === 'rgb(243, 166, 44)', s.bg);
  anotar('Pollos: letras rojas #B81622', s.fg === 'rgb(184, 22, 34)', s.fg);
  anotar('Pollos: logo rojo cargado', s.logoVisible && /logo-pollos\.svg$/.test(s.src) && s.nat > 0, `${s.src} ${s.nat}`);
  anotar('Pollos: la cédula ya no va en placa negra (fondo claro)', lum(rgbDe(s.cedBg)) > 0.6, s.cedBg);
  anotar('Pollos: cédula con contraste de 7:1 o más', contraste(s.cedBg, s.cedFg) >= 7, String(contraste(s.cedBg, s.cedFg).toFixed(2)));
  anotar('Pollos: total en rojo, no negro', s.total === 'rgb(184, 22, 34)', s.total);
  await pg.close(); }
{ const pg = await ir(1920, 1080, 'demo=cuenta&empresa=neutro&cliente=fisica');
  const s = await pg.evaluate(() => ({ logo: document.getElementById('cu-logo').hidden, bg: getComputedStyle(document.querySelector('.cu-marca')).backgroundColor, emp: document.getElementById('cu-emp').textContent }));
  anotar('Sin empresa: sin logo ni placa', s.logo && s.bg === 'rgba(0, 0, 0, 0)' && s.emp === '', JSON.stringify(s));
  await pg.close(); }

// 3) Ningún fondo grande es negro en ninguna vista de Pollos y Soda (sin «negro pesado»)
for (const emp of ['soda', 'pollos']) for (const v of ['cuenta', 'pago', 'pagado']) {
  const pg = await ir(1920, 1080, `demo=${v}&empresa=${emp}&cliente=juridica&medio=${v === 'pago' ? 'sinpe&sinpe=1' : 'efectivo'}`);
  const oscuros = await pg.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); if (r.width * r.height < 4000 || !r.width) return false; const bg = getComputedStyle(e).backgroundColor; const m = bg.match(/[\d.]+/g); if (!m || (m[3] !== undefined && Number(m[3]) === 0)) return false; const [rr, gg, bb] = m.slice(0, 3).map(Number); return (rr + gg + bb) / 3 < 60 && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).opacity !== '0' && !e.closest('.cerrar-cli'); }).map((e) => e.className || e.tagName));
  anotar(`${emp}/${v}: sin masas de fondo negro`, oscuros.length === 0, oscuros.join(','));
  await pg.close(); }

// 4) Todo cabe: sin desborde horizontal; la lista no se corta con 12 y 60 líneas; correo en una línea
for (const [w, h, nom] of [[1920, 1080, '1080p'], [1366, 768, '768p'], [1280, 720, '720p'], [1080, 1920, 'vertical']]) for (const n of [12, 60]) {
  const pg = await ir(w, h, `demo=cuenta&empresa=pollos&cliente=juridica&lineas=${n}`);
  const r = await pg.evaluate(() => { const l = document.getElementById('cu-lista'), d = document.documentElement; const c = document.querySelector('.cli-cor-v'); return { desborde: d.scrollWidth > d.clientWidth + 1, corta: l.scrollHeight > l.clientHeight + 1, correoLineas: c ? Math.round(c.getBoundingClientRect().height / parseFloat(getComputedStyle(c).lineHeight)) : 0, total: document.getElementById('cu-total').getBoundingClientRect().bottom <= innerHeight + 1 }; });
  anotar(`${nom} con ${n} líneas: sin desborde ni corte, total visible`, !r.desborde && !r.corta && r.total, JSON.stringify(r));
  anotar(`${nom} con ${n} líneas: correo en una sola línea`, r.correoLineas <= 1, String(r.correoLineas));
  await pg.close(); }

// 5) Copy de lo que depende del negocio, en futuro; privacidad: nada de datos en el almacenamiento
{ const pg = await ir(1920, 1080, 'demo=cuenta&empresa=soda&cliente=fisica');
  const t = await pg.evaluate(() => document.body.innerText);
  anotar('copy en futuro: «Le enviaremos su factura a:»', /Le enviaremos su factura a/.test(t), '');
  anotar('no dice «enviada» ni «ya se envió»', !/enviada|ya se envi|le enviamos su factura/i.test(t), '');
  const alm = await pg.evaluate(async () => ({ ls: Object.keys(localStorage).filter((k) => !/^(pc-emp|pc-soc.*)$/.test(k) && !/soc/i.test(k)), ss: Object.keys(sessionStorage), caches: (await caches.keys()).length }));
  anotar('sin datos del cliente en localStorage/sessionStorage (solo la empresa de la PC)', alm.ls.length === 0 && alm.ss.length === 0, JSON.stringify(alm));
  await pg.close(); }
// los correos desactivados no aparecen y los varios correos van uno por línea
{ const pg = await ir(1920, 1080, 'demo=pago&empresa=soda&cliente=varios');
  const t = await pg.evaluate(() => [...document.querySelectorAll('#pg-cli .cli-cor-l')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), e.textContent.replace(/\s+/g, '')]; }));
  anotar('varios correos: cada uno en su renglón', t.length === 3 && new Set(t.map((x) => x[0])).size === 3, JSON.stringify(t));
  await pg.close(); }

// 6) Vistas pago/pagado y espera siguen mostrando total y vuelto, sin errores
for (const [v, q, sel] of [['pago', 'medio=tarjeta', '#pg-total'], ['pagado', 'medio=efectivo', '#pd-vuelto'], ['espera', '', '#anuncios']]) {
  const pg = await ir(1920, 1080, `demo=${v}&empresa=pollos&cliente=fisica&${q}`);
  const ok = await pg.evaluate((s) => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }, sel);
  anotar(`vista ${v}: ${sel} visible`, ok && pg.errs.length === 0, pg.errs.join(';'));
  await pg.close(); }

// 7) Revisión independiente 1-dic: placa legible en pantalla chica o vertical, pie sin letra diminuta, «Recibido» con el ₡ en su columna, resumen de previas con decimales parejos
for (const [w, h, nom] of [[390, 844, 'celular'], [320, 568, 'celular chico'], [1080, 1920, 'vertical']]) for (const [emp, fgEsp] of [['soda', '#FFF5DE'], ['pollos', '#8C0E19']]) {
  const pg = await ir(w, h, `demo=cuenta&empresa=${emp}&cliente=juridica&lineas=4`);
  const r = await pg.evaluate(() => ({ fg: getComputedStyle(document.getElementById('cu-emp')).color, bg: getComputedStyle(document.querySelector('.cu-marca')).backgroundColor, sub: parseFloat(getComputedStyle(document.getElementById('cu-sub')).fontSize), desc: [...document.querySelectorAll('.cu-desc')].map((e) => parseFloat(getComputedStyle(e).fontSize)) }));
  anotar(`${nom}/${emp}: texto de la placa con contraste de 4,5:1 o más (${contraste(r.fg, r.bg).toFixed(1)}:1)`, contraste(r.fg, r.bg) >= 4.5, JSON.stringify(r));
  anotar(`${nom}/${emp}: pie y descuento de 12 px o más`, r.sub >= 11.99 && r.desc.every((x) => x >= 11.99), JSON.stringify(r));
  await pg.close(); }
{ const pg = await ir(1366, 768, 'demo=pagado&empresa=soda&medio=efectivo&cliente=fisica');
  const r = await pg.evaluate(() => ({ sim: document.querySelectorAll('#pd-det .cu-sim').length, num: [...document.querySelectorAll('#pd-det .cu-num')].map((e) => e.textContent) }));
  anotar('pagado: «Recibido» con ₡ en su propia columna y la cifra aparte', r.sim === 1 && r.num.length === 1 && /\d/.test(r.num[0]) && !/₡/.test(r.num[0]), JSON.stringify(r)); await pg.close(); }
// el service worker guarda el logo nuevo
{ const sw = fs.readFileSync('facturacion/cliente/sw.js', 'utf8'); anotar('sw.js: versión v10 y logo ámbar en la carcasa', /'v10'/.test(sw) && /logo-soda-ambar\.svg/.test(sw), ''); }
await b.close(); srv.close();
console.log(`\n${total - malas} ok / ${malas} fallas`); process.exit(malas ? 1 : 0);
