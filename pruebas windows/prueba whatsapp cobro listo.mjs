// Prueba de «Enviar por WhatsApp» en «Cobro listo» (16 dic 2026): el botón está SIEMPRE y activo desde el momento uno (solo se apaga si Hacienda rechaza), y abre la ventana de envío con dos opciones: «Solo el PDF» y «PDF y los dos XML». m_caja.js real en Chrome real.
// Base: el servidor de mentira de «prueba sinpe cobro.mjs» (sin claves ni datos reales; sesión de prueba falsa).
// El navegador carga el facturador de esta rama tal cual; lo único simulado es el servidor (Supabase): un servidor de mentira con estado, que contesta las funciones fx_*
// con la misma forma que las verdaderas. Así la prueba no toca la base de nadie, no usa claves ni datos reales y se puede repetir. Usuario de la sesión: «zzcajera» (empresa de pruebas).
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const raiz = path.resolve(process.cwd());
const salida = path.resolve(process.env.CAPTURAS || path.join(raiz, 'resultados'));
fs.mkdirSync(salida, { recursive: true });
const tipos = { '.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.json':'application/json','.webmanifest':'application/json','.woff2':'font/woff2' };
const servidor = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(raiz, p);
  if (!f.startsWith(raiz) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end('no'); }
  r.writeHead(200, { 'content-type': tipos[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise((ok) => servidor.listen(Number(process.env.PUERTO || 8129), '127.0.0.1', ok));
const base = 'http://127.0.0.1:' + (process.env.PUERTO || 8129);
const informe = { navegador: null, pruebas: [] };
const anotar = (nombre, ok, detalle = '') => { informe.pruebas.push({ nombre, ok: !!ok, detalle }); console.log(ok ? 'OK   ' : 'FALLA', nombre, detalle); };
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

/* ================= Servidor de mentira (con estado) ================= */
const SOC = 'a0000000-0000-4000-8000-000000000001';
const TURNO = 'b0000000-0000-4000-8000-000000000001';
const uid = (() => { let n = 0; return (p = 'c') => `${p}0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`; })();
const hace = (min) => new Date(Date.now() - min * 60000).toISOString();
const crearMundo = () => ({
  usuario: { usuario: 'zzcajera', nombre: 'ZZ Cajera', admin: false }, turno: null, ventas: new Map(), lineas: new Map(), pagos: [], comprobantes: new Map(), numero: 0, nComp: 0, conteos: [], cobros: [], llamadas: [], cierres: [],
  // SINPE: la bandera, la lista y las fallas que se le pueden provocar
  sinpe: { activa: true, ultimo_latido: hace(5), pagos: [], ajenos: [], usados: new Map(), falla: { flags: false, lista: false, revisar: false, usar: false }, lento: 0 },
  productos: [
    { id: 'd0000000-0000-4000-8000-000000000001', sociedad_id: SOC, cajon_id: 'e0000000-0000-4000-8000-000000000001', codigo: '010001', nombre: 'Casado con pollo', cabys: '6332100000100', precio_final: 3000, tarifa_iva: 13, unidad: 'Unid', es_servicio: false, activo: true, precio_abierto: false, nota: null, descripcion_libre: false, producto_nombre: 'Casado con pollo', modificador_nombre: null, nombre_venta: 'Casado con pollo' },
    { id: 'd0000000-0000-4000-8000-000000000002', sociedad_id: SOC, cajon_id: 'e0000000-0000-4000-8000-000000000001', codigo: '010002', nombre: 'Fresco natural', cabys: '2399000000100', precio_final: 1500, tarifa_iva: 13, unidad: 'Unid', es_servicio: false, activo: true, precio_abierto: false, nota: null, descripcion_libre: false, producto_nombre: 'Fresco natural', modificador_nombre: null, nombre_venta: 'Fresco natural' },
  ],
  cajones: [{ id: 'e0000000-0000-4000-8000-000000000001', sociedad_id: SOC, codigo: '01', nombre: 'Almuerzos', orden: 1, activo: true }],
});
let mundo = crearMundo();
const nuevoMundo = () => { mundo = crearMundo(); };
const totalDe = (vid) => (mundo.lineas.get(vid) || []).filter((l) => !l.quitada).reduce((s, l) => s + Number(l.total_linea), 0);
const err = (message, code = 'P0001', hint = '') => ({ __error: { message, code, hint, details: '' } });
const cuenta = (vid) => {
  const v = mundo.ventas.get(vid); if (!v) return err('Venta no existe');
  v.total = totalDe(vid);
  const comp = [...mundo.comprobantes.values()].find((c) => c.venta_id === vid);
  return { venta: v, lineas: (mundo.lineas.get(vid) || []).filter((l) => !l.quitada), pagos: mundo.pagos.filter((p) => p.venta_id === vid), cliente: null, comprobante: comp ? { ...comp, lineas_snapshot: undefined, pagos_snapshot: undefined } : null };
};
const sociedad = () => ({ id: SOC, codigo: 'pollos', codigo_acceso: 'pollos', nombre: 'Empresa de pruebas', nombre_comercial: 'Empresa de pruebas', cedula: null, ambiente: 'pruebas', correo: null, telefono: null, provincia: null, canton: null, distrito: null, otras_senas: null, terminales: [{ sucursal: 1, terminal: 1, nombre: 'Caja 1' }], turno: mundo.turno });
const numeroDe = (v) => '#' + String(v.numero).padStart(3, '0');
const pagoSinpeApi = (p) => ({ id: p.id, hora: p.hora, monto: p.monto, pagador: p.pagador, telefono: p.telefono || '', detalle: p.detalle || '', comprobante: p.comprobante, usado: mundo.sinpe.usados.has(p.id), usado_venta: mundo.sinpe.usados.get(p.id) || null });
const rpcs = {
  fx_contexto: () => ({ usuario: mundo.usuario.usuario, nombre: mundo.usuario.nombre, admin: mundo.usuario.admin, debe_cambiar_pin: false, empresa_sesion: SOC, sociedades: [sociedad()] }),
  fx_turno_sugerencia_apertura: () => ({ hay_turno_abierto: !!mundo.turno, turno_abierto_id: mundo.turno?.id || null, hay_cierre_anterior: false, sugerido: null, origen: null, horas_desde_cierre: null, ultimo_cierre: null }),
  fx_turno_abrir: (a) => { const ya = !!mundo.turno; if (!ya) mundo.turno = { id: TURNO, sociedad_id: SOC, terminal: 1, abierto_por: 'zzcajera', abierto_en: new Date().toISOString(), fondo_inicial: Number(a.p_fondo || 0), cerrado_por: null, cerrado_en: null, contado_efectivo: null, notas: null, numero_cierre: null, conteos_n: 0 }; return { ...mundo.turno, ya_abierto: ya }; },
  fx_turno_estado: () => {
    const t = mundo.turno; const vistos = [...mundo.ventas.values()].filter((v) => v.estado === 'abierta' || v.estado === 'prefacturada'); // el servidor cuenta todas las cuentas abiertas, vacías o no
    // Cierre ciego: lo que ve la cajera (sin lo esperado ni la diferencia), igual que fx_turno_estado para quien no es administrador
    return { turno: t, fondo: t?.fondo_inicial || 0, salidas: [], entradas: [], total_salidas: 0, total_entradas: 0, abiertas: vistos.length, ambiente: 'pruebas', contado_efectivo: t?.contado_efectivo ?? null, conteos: mundo.conteos.map((c, i) => ({ n: i + 1, monto: c, faltante: null, en: new Date().toISOString() })), ciego: true };
  },
  fx_venta_anular: (a) => { const v = mundo.ventas.get(a.p_venta); if (v) v.estado = 'anulada'; return { ok: true }; },
  fx_turno_conteo: (a) => { mundo.conteos.push(Number(a.p_efectivo)); const esperado = mundo.turno.fondo_inicial + mundo.pagos.filter((p) => p.medio === 'efectivo').reduce((s, p) => s + p.monto, 0); return { intento: mundo.conteos.length, recontar: Math.abs(Number(a.p_efectivo) - esperado) > 0.01, puede_cerrar: true }; },
  fx_turno_cerrar: (a) => {
    // Igual que fx_turno_cerrar de verdad: cualquier cuenta abierta o prefacturada del local, vacía o no, impide cerrar (hint «cuentas_abiertas»)
    const abiertas = [...mundo.ventas.values()].filter((v) => v.estado === 'abierta' || v.estado === 'prefacturada');
    if (abiertas.length) return err(abiertas.length === 1 ? 'Todavía hay 1 cuenta abierta. Cóbrela o anúlela antes de cerrar la caja.' : 'Todavía hay ' + abiertas.length + ' cuentas abiertas. Cóbrelas o anúlelas antes de cerrar la caja.', 'P0001', 'cuentas_abiertas');
    mundo.cierres.push({ efectivo: a.p_efectivo, notas: a.p_notas });
    mundo.turno = { ...mundo.turno, cerrado_por: 'zzcajera', cerrado_en: new Date().toISOString(), contado_efectivo: Number(a.p_efectivo), numero_cierre: 1 };
    const t = mundo.turno; mundo.turnoCerrado = t; mundo.turno = null;
    return { turno: t, fondo: t.fondo_inicial, salidas: [], entradas: [], total_salidas: 0, total_entradas: 0, abiertas: 0, ambiente: 'pruebas', contado_efectivo: t.contado_efectivo, conteos: [], ciego: true };
  },
  fx_catalogo: () => ({ cajones: mundo.cajones, productos: mundo.productos }),
  fx_ventas_abiertas: () => [...mundo.ventas.values()].filter((v) => v.estado === 'abierta' || v.estado === 'prefacturada').map((v) => ({ id: v.id, numero: v.numero, estado: v.estado, tipo_servicio: v.tipo_servicio, referencia: v.referencia, telefono: v.telefono, prefactura_numero: v.prefactura_numero, total: totalDe(v.id), creado_en: v.creado_en, cliente_id: v.cliente_id, lineas: (mundo.lineas.get(v.id) || []).filter((l) => !l.quitada).length, prefactura_revision: v.prefactura_revision, prefactura_vigente: v.prefactura_vigente })),
  fx_venta_crear: (a) => { const id = uid('f'); const v = { id, sociedad_id: SOC, turno_id: TURNO, numero: ++mundo.numero, canal: 'caja', estado: 'abierta', cliente_id: null, total: 0, creado_por: 'zzcajera', creado_en: new Date().toISOString(), cerrado_en: null, tipo_servicio: a.p_tipo, referencia: a.p_referencia, telefono: a.p_telefono, prefactura_numero: null, prefacturada_en: null, anulada_motivo: null, prefactura_revision: 0, prefactura_vigente: false, otros_cargos: 0, correos_elegidos: null }; mundo.ventas.set(id, v); mundo.lineas.set(id, []); return v; },
  fx_venta: (a) => cuenta(a.p_venta),
  fx_linea_agregar: (a) => { const p = mundo.productos.find((x) => x.id === a.p_producto); const ls = mundo.lineas.get(a.p_venta); const cant = Number(a.p_cantidad || 1); const ex = ls.find((l) => l.producto_id === p.id && !l.quitada); if (ex) { ex.cantidad += cant; ex.total_linea = ex.cantidad * ex.precio_final; } else ls.push({ id: uid('9'), venta_id: a.p_venta, producto_id: p.id, descripcion: p.nombre, cabys: p.cabys, tarifa_iva: p.tarifa_iva, es_servicio: false, cantidad: cant, precio_final: p.precio_final, total_linea: cant * p.precio_final, nota: null, orden: ls.length + 1, quitada: false, codigo_tarifa_iva: '08', unidad: 'Unid', codigo_comercial: null, precio_catalogo: p.precio_final, exoneracion: null, descuento: null }); return cuenta(a.p_venta); },
  fx_venta_reemplazo_info: () => ({ ok: true, reemplaza: false }),
  fx_sinpe_flags: () => { if (mundo.sinpe.falla.flags) return err('falla', 'XX000'); return { activa: mundo.sinpe.activa }; },
  fx_sinpe_lista: () => { const s = mundo.sinpe; if (s.falla.lista) return err('no hay respuesta', 'XX000'); return { activa: s.activa, ahora: new Date().toISOString(), ultimo_aviso: s.pagos[0]?.hora || null, ultimo_latido: s.ultimo_latido, pagos: s.pagos.map(pagoSinpeApi) }; },
  fx_sinpe_ref_revisar: (a) => {
    const s = mundo.sinpe; if (s.falla.revisar) return err('no hay respuesta', 'XX000');
    const ref = String(a.p_ref || '').trim(); if (!/^\d{10,}$/.test(ref)) return { activa: true, vacio: true };
    const p = s.pagos.find((x) => x.comprobante === ref); const ajeno = s.ajenos.find((x) => x.comprobante === ref);
    if (!p && !ajeno) return { activa: true, vacio: false, encontrado: false, repetido: false };
    if (ajeno) return { activa: true, vacio: false, encontrado: true, repetido: false, otra_empresa: true };
    const uso = s.usados.get(p.id); const v = a.p_venta ? mundo.ventas.get(a.p_venta) : null; const miNumero = v ? numeroDe(v) : null;
    return { activa: true, vacio: false, encontrado: true, repetido: !!uso && uso !== miNumero, repetido_venta: uso || null, otra_empresa: false, dias_antes: Math.floor((Date.now() - new Date(p.hora).getTime()) / 86400000), pago: { hora: p.hora, monto: p.monto } };
  },
  fx_sinpe_usar: (a) => { const s = mundo.sinpe; if (s.falla.usar) return err('no hay respuesta', 'XX000'); const v = a.p_venta ? mundo.ventas.get(a.p_venta) : null; if (a.p_usado === false) s.usados.delete(a.p_pago); else s.usados.set(a.p_pago, v ? numeroDe(v) : '#000'); return { ok: true }; },
  fx_cobrar: (a) => {
    const v = mundo.ventas.get(a.p_venta); if (!v) return err('Venta no existe'); if (v.estado === 'facturada') return err('La venta ya está cobrada');
    const total = totalDe(a.p_venta); const suma = a.p_pagos.reduce((s, p) => s + Number(p.monto), 0);
    if (Math.abs(suma - total) > 0.01) return err('Los pagos no suman el total');
    v.estado = 'facturada'; v.cerrado_en = new Date().toISOString();
    const pagos = a.p_pagos.map((p) => ({ id: uid('8'), venta_id: v.id, turno_id: TURNO, medio: p.medio, monto: Number(p.monto), referencia: p.referencia || null, creado_en: new Date().toISOString(), recibido: p.recibido ?? null, vuelto: p.recibido ? p.recibido - p.monto : null, cobrado_por: 'zzcajera' }));
    mundo.pagos.push(...pagos);
    const id = uid('7'); const comp = { id, sociedad_id: SOC, venta_id: v.id, tipo_doc: '04', consecutivo: '00100001040000000' + String(++mundo.nComp).padStart(3, '0'), clave: '5062711260031010000000010000104000000000' + String(mundo.nComp).padStart(2, '0') + '00000001', situacion: 'normal', fecha_emision: new Date().toISOString(), cliente_id: null, total, total_iva: Math.round(total * 13 / 113 * 100) / 100, estado: mundo.estadoInicial || 'procesando', mensaje: null, ambiente: 'pruebas', creado_en: new Date().toISOString(), cliente_snapshot: null, lineas_snapshot: mundo.lineas.get(v.id).map((l) => ({ ...l })), pagos_snapshot: pagos.map((p) => ({ medio: p.medio, monto: p.monto, referencia: p.referencia, recibido: p.recibido, vuelto: p.vuelto })), terminal: 1, emitido_por: 'zzcajera' };
    mundo.comprobantes.set(id, comp);
    // El medio de pago que viaja al servidor es el que la caja arma; la lista del SINPE ya no interviene en nada de esto
    mundo.cobros.push({ venta: v.id, pagos: a.p_pagos.map((p) => ({ ...p })), cliente: a.p_cliente });
    return { ...comp, sociedad: sociedad(), venta: v };
  },
  fx_comprobante: (a) => { const c = mundo.comprobantes.get(a.p_id); if (c && mundo.estadoVivo) { c.estado = mundo.estadoVivo; c.mensaje = mundo.mensajeVivo || null; } return c ? { ...c, sociedad: sociedad(), venta: mundo.ventas.get(c.venta_id), original: null, efectivo_recibido: null, vuelto: null } : err('No existe'); },
};
const manejarRpc = (nombre, args, yaAnotada = false) => {
  if (!yaAnotada) mundo.llamadas.push({ fn: nombre, args, t: Date.now() });
  const f = rpcs[nombre];
  if (!f) { mundo.sinImplementar = mundo.sinImplementar || new Set(); mundo.sinImplementar.add(nombre); return null; }
  return f(args || {});
};
const instalarServidor = async (ctx) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: 'u-zz', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400 * 30, aud: 'authenticated' }) + '.firma';
  // Sesión de prueba: un token de mentira que solo sirve contra este servidor de mentira (no es ninguna clave ni contraseña real)
  await ctx.addInitScript(({ jwt }) => { try { if (!localStorage.getItem('sb-facturador')) localStorage.setItem('sb-facturador', JSON.stringify({ access_token: jwt, refresh_token: 'r', expires_in: 2592000, expires_at: Math.floor(Date.now() / 1000) + 2592000, token_type: 'bearer', user: { id: 'u-zz', aud: 'authenticated', role: 'authenticated' } })); } catch { /* nada */ } }, { jwt });
  await ctx.route(/supabase\.co/, async (route) => {
    const q = route.request(); const u = new URL(q.url());
    const cab = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cab });
    const m = u.pathname.match(/^\/rest\/v1\/rpc\/(\w+)/);
    if (m) {
      let args = {}; try { args = JSON.parse(q.postData() || '{}'); } catch { /* nada */ }
      const lento = /^fx_sinpe_/.test(m[1]) ? mundo.sinpe.lento : 0;
      mundo.llamadas.push({ fn: m[1], args, t: Date.now() }); // se anota al llegar, no al contestar
      if (lento) await pausa(lento);
      const res = manejarRpc(m[1], args, true);
      if (res && res.__error) return route.fulfill({ status: 400, contentType: 'application/json', headers: cab, body: JSON.stringify(res.__error) });
      return route.fulfill({ status: 200, contentType: 'application/json', headers: cab, body: JSON.stringify(res ?? null) });
    }
    if (u.pathname.startsWith('/functions/v1/facturador-whatsapp')) {
      let cuerpo = {}; try { cuerpo = JSON.parse(q.postData() || '{}'); } catch { /* nada */ }
      mundo.wa = mundo.wa || []; mundo.wa.push(cuerpo);
      const comp = mundo.comprobantes.get(cuerpo.comprobante_id);
      const vista = (g) => ({ ok: true, grupo_id: 'g1', modo: 'simulado', simulado: true, telefono: '50688888888', desde: { numero: '8982-5035', es_respaldo: false }, envios: g, en_espera: g.some((e) => e.estado === 'espera_hacienda'), hay_error: false, hay_dudoso: false });
      const fila = (orden, documento, estado, texto) => ({ orden, documento, estado, texto, entrega: null, entrega_texto: null, error: null });
      if (cuerpo.accion === 'enviar') {
        const aceptado = (comp?.estado || mundo.estadoVivo) === 'aceptado';
        mundo.grupoWa = cuerpo.contenido === 'completo'
          ? [fila(1, 'pdf', 'simulado', 'Simulado (no se envió nada)'), fila(2, 'xml', 'simulado', 'Simulado (no se envió nada)'), aceptado ? fila(3, 'respuesta', 'simulado', 'Simulado (no se envió nada)') : fila(3, 'respuesta', 'espera_hacienda', 'Se enviará sola cuando Hacienda responda')]
          : [fila(1, 'pdf', 'simulado', 'Simulado (no se envió nada)')];
        return route.fulfill({ status: 200, contentType: 'application/json', headers: cab, body: JSON.stringify(vista(mundo.grupoWa)) });
      }
      const r = cuerpo.accion === 'preparar' ? { enviable: true, modo: 'simulado', estado_hacienda: comp?.estado || null, xml_listo: true, telefono_cliente: '', nombre_cliente: '', desde: { numero: '8982-5035', es_respaldo: false }, ultimo: null, opciones: {} } : cuerpo.accion === 'estado' ? { envios: mundo.grupoWa ? [vista(mundo.grupoWa)] : [] } : { ok: true };
      return route.fulfill({ status: 200, contentType: 'application/json', headers: cab, body: JSON.stringify(r) });
    }
    mundo.llamadas.push({ fn: q.method() + ' ' + u.pathname, t: Date.now() });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cab, body: u.pathname.startsWith('/rest/') ? '[]' : '{}' });
  });
};
export { nuevoMundo };

const nav = await chromium.launch({ channel: 'chrome' });
informe.navegador = nav.version();

/* ================= Pasos de la prueba ================= */
const C = { c1: '2026112715284002322660417', c2: '2026112714000000000000001', c3: '2026112713000000000000002', ayer: '2026112614000000000000004', ajeno: '2026112712000000000000005', nuevo: '2026112711000000000000006', libre: '2026112710000000000000007' };
const sembrar = () => {
  mundo.sinpe.pagos = [
    { id: 'p1', hora: hace(12), monto: 7500, pagador: 'ARAICA LARIOS TIFFANY MELANIE', telefono: '****-1234', detalle: 'Casado', comprobante: C.c1 },
    { id: 'p2', hora: hace(40), monto: 7500, pagador: 'JIMENEZ SOTO CARLOS', telefono: '****-5678', detalle: '', comprobante: C.c2 },
    { id: 'p3', hora: hace(55), monto: 3200, pagador: 'MORA VARGAS ANA', telefono: '', detalle: '', comprobante: C.c3 },
    { id: 'p4', hora: hace(30 * 60), monto: 7500, pagador: 'VARGAS ROJAS LUIS', telefono: '', detalle: '', comprobante: C.ayer },
  ];
  mundo.sinpe.ajenos = [{ comprobante: C.ajeno }];
};
const sesion = async ({ ancho, alto, usuario = null, cliente = false, antes = null }) => {
  nuevoMundo(); sembrar(); if (usuario) mundo.usuario = usuario; if (antes) antes();
  const ctx = await nav.newContext({ viewport: { width: ancho, height: alto }, hasTouch: ancho < 600 });
  await instalarServidor(ctx);
  const pag = await ctx.newPage();
  const errores = [];
  pag.on('pageerror', (e) => errores.push(String(e)));
  pag.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errores.push('consola: ' + m.text()); });
  await pag.goto(base + '/facturacion/?depurar', { waitUntil: 'load' }); await pag.waitForSelector('text=Abrir caja', { timeout: 15000 });
  let cli = null;
  if (cliente) {
    cli = await ctx.newPage(); cli.on('pageerror', (e) => errores.push('cliente: ' + String(e)));
    await cli.goto(base + '/facturacion/cliente/', { waitUntil: 'load' }); await cli.waitForTimeout(1200);
    await pag.bringToFront();
  }
  return { ctx, pag, cli, errores };
};
// Espera sondeando con evaluate: waitForFunction evalúa texto y la política de seguridad de la página (script-src 'self') lo bloquea en Chrome de Windows.
const esperar = async (pag, fn, ms = 15000) => { const t0 = Date.now(); for (;;) { if (await pag.evaluate(fn)) return; if (Date.now() - t0 > ms) throw new Error('Se acabó el tiempo esperando: ' + String(fn).slice(0, 80)); await pag.waitForTimeout(100); } };
const modalTxt = (pag) => pag.evaluate(() => { const m = [...document.querySelectorAll('.modal-fondo')].pop(); return m ? m.innerText : ''; });
const abrirCaja = async (pag, fondo = '20000') => {
  await pag.getByText('Abrir caja', { exact: true }).first().click();
  await pag.locator('input').first().fill(fondo);
  await pag.getByRole('button', { name: 'Abrir caja' }).last().click();
  await pag.waitForSelector('button.prod', { timeout: 15000 });
};
const armar = async (pag, casados = 2, frescos = 1) => {
  for (let i = 0; i < casados; i++) await pag.locator('button.prod', { hasText: 'Casado con pollo' }).click();
  for (let i = 0; i < frescos; i++) await pag.locator('button.prod', { hasText: 'Fresco natural' }).click();
  await pag.waitForTimeout(700);
};
const abrirCobro = async (pag) => { const ancho = await pag.evaluate(() => innerWidth); await (ancho < 600 ? pag.getByRole('button', { name: /^Cobrar ₡/ }) : pag.getByRole('button', { name: 'Cobrar', exact: true })).click(); await pag.waitForSelector('button.medio-btn', { timeout: 10000 }); await pag.waitForTimeout(500); };
const medio = (pag, m) => pag.locator('button.medio-btn[data-medio=' + m + ']').click();
const cobrarYa = async (pag) => {
  const t0 = Date.now();
  await pag.locator('.modal-fondo').last().getByRole('button', { name: /^Cobrar ₡/ }).click();
  await esperar(pag, () => /Cobro registrado/.test(document.body.innerText), 15000);
  return Date.now() - t0;
};
const cerrarExito = async (pag) => {
  await pag.getByRole('button', { name: 'Cerrar', exact: true }).click();
  try { await esperar(pag, () => !document.querySelector('.modal-fondo'), 6000); }
  catch { const t = await modalTxt(pag); await pag.screenshot({ path: path.join(salida, 'cobro modal que no cierra.png') }); throw new Error('Después de «Listo, cerrar» sigue una ventana abierta: ' + t.replace(/\n/g, ' | ').slice(0, 300)); }
  await pag.waitForTimeout(300);
};
const botonCobrar = (pag) => pag.locator('.modal-fondo').last().getByRole('button', { name: /^Cobrar ₡/ });
const notas = (pag) => pag.evaluate(() => { const e = document.querySelector('.sinpe-ref-notas'); return e && !e.hidden ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
const escribirRef = async (pag, v) => { const i = pag.locator('.modal-fondo').last().locator('input.campo').last(); await i.fill(v); await pag.waitForTimeout(900); };
const sinNull = (t) => !/\bnull\b|undefined|NaN/.test(t);
const ultimoCobro = () => mundo.cobros[mundo.cobros.length - 1];
const bad = (e) => e.filter((x) => !/favicon|sw\.js|manifest/i.test(x));

const waBtn = (pag) => pag.locator('.modal-fondo').last().getByRole('button', { name: 'Enviar por WhatsApp', exact: true });
const nota = (pag) => pag.evaluate(() => { const e = document.getElementById('cobro-wa-nota'); return e && !e.hidden ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
const dispositivos = [['escritorio', 1366, 768], ['celular', 390, 844]];
try {
  for (const [nom, ancho, alto] of dispositivos) {
    for (const auto of [true, false]) {
      const etq = `[${nom}${auto ? '' : ', impresión manual'}]`;
      const { ctx, pag, errores } = await sesion({ ancho, alto, antes: () => { mundo.estadoInicial = 'procesando'; } });
      await ctx.addInitScript((auto) => { localStorage.setItem('fx_impresion', JSON.stringify({ auto, papel: 80, copias: 1, formato: 'tiquete' })); }, auto);
      await pag.reload({ waitUntil: 'load' }); await pag.waitForSelector('text=Abrir caja', { timeout: 15000 });
      await abrirCaja(pag); await armar(pag); await abrirCobro(pag); await medio(pag, 'efectivo');
      await cobrarYa(pag); await pag.waitForTimeout(600);
      const b = waBtn(pag);
      anotar(`${etq} Con Hacienda sin responder (momento uno): el botón «Enviar por WhatsApp» se ve y está ACTIVO`, await b.count() === 1 && await b.isVisible() && !(await b.isDisabled()));
      anotar(`${etq} ...sin ninguna nota de espera debajo`, (await nota(pag)) === '');
      const sinFila = await pag.evaluate(() => { const f = [...document.querySelectorAll('.modal-fondo .botones')].pop(); return f ? { sw: f.scrollWidth <= f.clientWidth + 1, desb: document.documentElement.scrollWidth <= innerWidth + 1, n: f.querySelectorAll('button:not([hidden])').length } : null; });
      anotar(`${etq} Botones en filas visibles, sin tira lateral ni desborde de página`, sinFila && sinFila.sw && sinFila.desb, JSON.stringify(sinFila));
      await pag.screenshot({ path: path.join(salida, `whatsapp cobro listo ${nom} ${auto ? 'auto' : 'manual'} 1 momento uno.png`) });
      await b.click(); await pag.waitForSelector('.wa-factura', { timeout: 8000 });
      const m1 = pag.locator('.modal-fondo').last();
      const t = await pag.evaluate(() => document.querySelector('.wa-factura').innerText);
      anotar(`${etq} Abre la ventana de envío (preparar con el id del cobro) sin preguntar si el cliente tiene WhatsApp`, (mundo.wa || []).some((x) => x.accion === 'preparar' && x.comprobante_id) && !/tiene WhatsApp/i.test(t), t.replace(/\s+/g, ' ').slice(0, 100));
      const bPdf = m1.getByRole('button', { name: 'Enviar solo el PDF', exact: true }), bTodo = m1.getByRole('button', { name: 'Enviar PDF y los dos XML', exact: true });
      anotar(`${etq} Dos opciones claras: «Enviar solo el PDF» (destacada) y «Enviar PDF y los dos XML»`, await bPdf.isVisible() && await bTodo.isVisible() && /primario/.test(await bPdf.getAttribute('class')) && !/primario/.test(await bTodo.getAttribute('class')));
      await m1.locator('input.wa-tel').fill('8888-8888');
      await pag.screenshot({ path: path.join(salida, `whatsapp cobro listo ${nom} ${auto ? 'auto' : 'manual'} 2 ventana.png`) });
      await m1.locator('input.wa-tel').fill('123'); const antesEnv = (mundo.wa || []).filter((x) => x.accion === 'enviar').length;
      await bPdf.click(); await pag.waitForTimeout(300);
      anotar(`${etq} Número mal escrito: avisa «Revise el número: debe tener 8 dígitos, por ejemplo 8888-8888.» y no envía nada`, /Revise el número: debe tener 8 dígitos, por ejemplo 8888-8888\./.test(await modalTxt(pag)) && (mundo.wa || []).filter((x) => x.accion === 'enviar').length === antesEnv);
      await m1.locator('input.wa-tel').fill('+506 8888-8888');
      await bPdf.click(); try { await esperar(pag, () => /Simulación lista/.test(document.body.innerText), 8000); } catch (e) { console.log('MODAL:', (await modalTxt(pag)).replace(/\n/g, ' | ')); throw e; }
      anotar(`${etq} «Solo el PDF» manda contenido «pdf» y la lista muestra solo el PDF (en simulación)`, (mundo.wa || []).some((x) => x.accion === 'enviar' && x.contenido === 'pdf') && (await pag.locator('.wa-lista li').count()) === 1);
      await bTodo.click(); await esperar(pag, () => /saldría sola/.test(document.body.innerText), 8000);
      const lis = (await pag.locator('.wa-lista li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' '));
      anotar(`${etq} «PDF y los dos XML» con Hacienda sin responder: dice qué salió ya y qué falta (respuesta de Hacienda en espera, sola)`, (mundo.wa || []).some((x) => x.accion === 'enviar' && x.contenido === 'completo') && lis.length === 3 && /Se enviará sola cuando Hacienda responda/.test(lis[2]), lis.join(' | '));
      await pag.screenshot({ path: path.join(salida, `whatsapp cobro listo ${nom} ${auto ? 'auto' : 'manual'} 3 completo en espera.png`) });
      // Hacienda acepta: la ventana se actualiza sola (consulta el estado cada 8 s)
      mundo.grupoWa = mundo.grupoWa.map((e) => e.orden === 3 ? { ...e, estado: 'enviado', texto: 'Enviado' } : e);
      await esperar(pag, () => [...document.querySelectorAll('.wa-lista li')].some((x) => /Respuesta/.test(x.innerText) && /Enviado/.test(x.innerText)), 14000);
      anotar(`${etq} Al responder Hacienda la ventana se actualiza sola: la respuesta aparece como enviada`, true);
      await pag.screenshot({ path: path.join(salida, `whatsapp cobro listo ${nom} ${auto ? 'auto' : 'manual'} 4 completo enviado.png`) });
      // La ventana se cierra con algo todavía en espera: el reloj de 8 s se detiene y no sigue consultando
      mundo.grupoWa = [{ orden: 1, documento: 'pdf', estado: 'simulado', texto: 'Simulado' }, { orden: 2, documento: 'xml', estado: 'simulado', texto: 'Simulado' }, { orden: 3, documento: 'respuesta', estado: 'espera_hacienda', texto: 'Se enviará sola cuando Hacienda responda' }];
      await pag.locator('.modal-fondo').last().getByRole('button', { name: /^Cerrar/ }).first().click(); await pag.waitForTimeout(300);
      await pag.locator('.modal-fondo').last().getByRole('button', { name: 'Enviar por WhatsApp', exact: true }).click(); await pag.waitForSelector('.wa-lista li', { timeout: 8000 });
      await pag.locator('.modal-fondo').last().getByRole('button', { name: /^Cerrar ✕/ }).click(); await pag.waitForTimeout(300);
      const consultas0 = (mundo.wa || []).filter((x) => x.accion === 'estado').length; await pag.waitForTimeout(9500);
      anotar(`${etq} Cerrar la ventana con algo en espera detiene las consultas de 8 s`, (mundo.wa || []).filter((x) => x.accion === 'estado').length === consultas0);
      anotar(`${etq} Sin errores de JavaScript`, bad(errores).length === 0, bad(errores).join(' | ').slice(0, 300));
      await ctx.close();
    }
    // Rechazado: visible, apagado, dice que no está disponible
    {
      const { ctx, pag, errores } = await sesion({ ancho, alto, antes: () => { mundo.estadoInicial = 'rechazado'; mundo.estadoVivo = 'rechazado'; mundo.mensajeVivo = null; } });
      await abrirCaja(pag); await armar(pag); await abrirCobro(pag); await medio(pag, 'efectivo'); await cobrarYa(pag); await pag.waitForTimeout(800);
      const b = waBtn(pag);
      anotar(`[${nom}] Rechazado: botón visible, apagado y dice que no está disponible`, await b.isVisible() && await b.isDisabled() && /no está disponible/.test(await nota(pag)), await nota(pag));
      await pag.screenshot({ path: path.join(salida, `whatsapp cobro listo ${nom} rechazado.png`) });
      // Cerrar sigue cerrando y deja la cuenta siguiente
      await cerrarExito(pag);
      anotar(`[${nom}] «Cerrar» sigue cerrando la ventana`, !(await pag.evaluate(() => !!document.querySelector('.modal-fondo'))));
      anotar(`[${nom}] Rechazado: sin errores de JavaScript`, bad(errores).length === 0, bad(errores).join(' | ').slice(0, 300));
      await ctx.close();
    }
    // Aceptado desde el primer instante
    {
      const { ctx, pag } = await sesion({ ancho, alto, antes: () => { mundo.estadoInicial = 'aceptado'; mundo.estadoVivo = 'aceptado'; } });
      await abrirCaja(pag); await armar(pag); await abrirCobro(pag); await medio(pag, 'efectivo'); await cobrarYa(pag); await pag.waitForTimeout(800);
      anotar(`[${nom}] Aceptado de entrada: botón activo y sin nota`, !(await waBtn(pag).isDisabled()) && (await nota(pag)) === '');
      await ctx.close();
    }
  }
} finally {
  fs.writeFileSync(path.join(salida, 'whatsapp-cobro-listo.json'), JSON.stringify(informe, null, 1));
  await nav.close(); servidor.close();
}
const fallas = informe.pruebas.filter((x) => !x.ok);
console.log('\n' + (informe.pruebas.length - fallas.length) + '/' + informe.pruebas.length + ' pruebas bien');
process.exit(fallas.length ? 1 : 0);
