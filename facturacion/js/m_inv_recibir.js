// Por recibir: facturas de proveedores de las DOS empresas con líneas que todavía no entran al inventario (fx_inv_pendientes), y la ventana de cada factura
// (fx_inv_factura) donde se reciben las líneas (fx_inv_recibir) o se marcan «No es de inventario» (fx_inv_ignorar).
// Pantalla rediseñada (3 nov 2026): una fila compacta por factura en la lista y UNA FILA por línea dentro de la factura.
//  - Lista: facturas agrupadas por proveedor, con filtros y orden que se conservan al entrar y volver. «Recibir las N líneas seguras» recibe sin abrir la factura.
//  - Factura: las verdes (seguras) se aceptan juntas con un solo botón; las ámbar y rojas se abren en su misma fila para corregir y recibirse una por una.
// Lo que se escribe en el inventario NO cambió: sigue siendo fx_inv_recibir / fx_inv_ignorar con la misma clave de repetición por intención.
// Rótulos: «Categoría» = comida preparada, unitarios o suministros (el tratamiento en inventario); «Rubro» = Lácteos y quesos, Abarrotes secos, etc.
// Una factura que Contable o Hacienda rechazaron no se puede recibir (puede_recibir = false): solo se puede marcar «No es de inventario».
import { h, money, money0, num, fechaHora, horaCorta, debounce, campoBusqueda, sumaDias } from './util.js';
import { inv, cant, dinero } from './api_inventarios.js';
import { cargarCssPantallas } from './inv_pantallas_css.js';
import { debeGuardarAlias } from './invclave.js';
import { revisarConversion, unidadReal } from './inv_sentido.js';
import { ayudaLinea } from './m_inv_recibir_ayuda.js';
const uFac = (l) => unidadReal(l.cantidad, l.unidad).unidad; // «Unid» con decimales es peso: se muestra y se usa como kg
import {
  ventana, dialogo, cargando, falla, vacio, aviso, cantTxt, costoTxt, unidadTxt, dma, diaTxt, plural, empresaChip, numFactura, proveedorTxt, tipoDocTxt,
  accionSegura, botonSeguro, rotular, repetidaTxt, campoCantidad, leerCantidad, leerMonto, selectUbicacion, elegirArticulo, opcionDeArticulo,
  enfocar, toastOk, toastMal, norm, poner, ymdCR, proveedorPartes, GRUPOS, grupoDe } from './m_inv_comun.js';

/* =====================================================================================================================
   Ajustes y ganchos (lo que el agente de datos entrega después)
   ===================================================================================================================== */
// Banda costo/precio ÚNICA: la fija la base (fact.inv_config: costo_precio_min y costo_precio_max) y llega en fx_inv_catalogos().config. No hay valor de respaldo en la pantalla:
// si la base no la trae, la pantalla no juzga el costo contra el precio (se muestra la relación sin decir «normal» o «fuera de lo normal»).
const bandaCostoPrecio = (cat) => {
  const c = (cat && cat.config) || {}, mn = Number(c.costo_precio_min), mx = Number(c.costo_precio_max);
  return Number.isFinite(mn) && Number.isFinite(mx) && mn > 0 && mx > mn ? { min: mn, max: mx } : null;
};

// Diccionario de siglas de la IA (fact.ia_diccionario). La propuesta de la IA trae ia.siglas = [{ id, sigla, significado, confirmado }] (fx_ia_propuestas, solo las del proveedor que aparecen en la línea).
// «Confirmar» marca la sigla como confirmada por Emil, «Corregir» guarda el significado correcto (y la confirma) y «No es correcta» la rechaza: la IA deja de usarla.
const DICCIONARIO = {
  confirmar: (s) => inv.diccionarioConfirmar(s.id),
  corregir: (s, significado) => inv.diccionarioCorregir(s.id, significado),
  rechazar: (s) => inv.diccionarioRechazar(s.id),
  deshacer: (s) => inv.diccionarioDeshacer(s.id),
};
const siglasDe = (ia) => {
  if (!ia) return [];
  const bruto = Array.isArray(ia.siglas) ? ia.siglas : [];
  return bruto.filter((s) => s && s.id && s.sigla && s.significado && !s.confirmado && !s.rechazada);
};

// Estado contable (contrato 3.2) a color: verde aceptada, ámbar con aviso, rojo no entra
const CLASE_ESTADO = { aceptada: 'ok', parcial: 'espera', plazo_vencido: 'espera', rechazada: 'mal', rechazo_en_tramite: 'mal', rechazada_por_hacienda: 'mal' };
export const chipContable = (ec) => (ec ? h('span.chip.inv-contable' + (CLASE_ESTADO[ec.estado] ? '.' + CLASE_ESTADO[ec.estado] : ''), 'Contable: ' + (ec.texto || 'Sin dato')) : null);
const FUENTES = {
  memoria: 'Lo mismo que se usó la vez pasada con este proveedor',
  alias: 'Otro nombre que ya se le conoce a este artículo (alias guardado)',
  nombre: 'Es el mismo nombre de un artículo del inventario (sin contar mayúsculas, tildes ni puntuación)',
  memoria_cabys: 'Con este proveedor y este CABYS se usó este artículo (revise la conversión)',
  articulo_cabys: 'Es el único artículo con este mismo CABYS',
  cabys: 'Por su CABYS',
  servicio: 'La factura lo cobra como un servicio',
};
// Unidad de la factura (Hacienda) a la del inventario, para proponerla al crear un artículo nuevo
const UNIDAD_DE_FACTURA = { kg: 'kg', g: 'g', l: 'litro', lt: 'litro', ml: 'ml', unid: 'unidad', und: 'unidad', un: 'unidad', caja: 'caja', paq: 'paquete', bolsa: 'bolsa', lata: 'lata', botella: 'botella' };
const unidadSugerida = (u) => UNIDAD_DE_FACTURA[norm(u).replace(/\./g, '')] || 'unidad';
// El artículo general de comida preparada y suministros se llama «Rubro (en colones)»: en pantalla el dinero va con ₡, nunca con la palabra colones al lado
const limpiaNombre = (n) => String(n || '').replace(/\s*\(en colones\)\s*/i, '').trim();
// Cantidad con su unidad; si la unidad es el colón es dinero y se escribe con ₡
const cantR = (n, unidad) => (unidad === 'colon' ? money(n) : cantTxt(n, unidad));

// Detalle de una línea para el modo resumido: a qué artículo, rubro y bodega entra, y por qué el sistema lo propone
function detalleSeguro(cat, sociedadId, l) {
  const sg = l.sugerencia || {};
  const rub = (cat.categorias || []).find((x) => x.id === sg.categoria_id);
  const ubs = (cat.ubicaciones || []).filter((u) => u.activo !== false);
  let ub = sg.ubicacion_id ? ubs.find((u) => u.id === sg.ubicacion_id) : null;
  if (!ub && sg.categoria_id) {
    if (rub?.entrada_ubicacion_id) ub = ubs.find((u) => u.id === rub.entrada_ubicacion_id);
    else if (rub?.entrada === 'local') ub = ubs.find((u) => u.tipo === 'local' && u.sociedad_id === sociedadId && u.predeterminada);
    else ub = ubs.find((u) => u.tipo === 'bodega' && u.predeterminada);
  }
  const nombreRub = rub?.nombre || sg.categoria || '';
  const por = sg.fuente ? String(FUENTES[sg.fuente] || '') : '';
  const art = sg.articulo ? limpiaNombre(sg.articulo) : '';
  const cant = sg.unidad && sg.unidad !== 'colon' ? cantTxt(Number(l.cantidad) || 0, sg.unidad) : '';
  return h('span.rc-seg-art',
    h('span.rc-seg-art-n', art || (nombreRub ? 'Artículo nuevo' : 'Sin artículo')),
    h('small.rc-seg-art-d', [nombreRub ? 'Rubro: ' + nombreRub : '', ub ? 'Bodega: ' + ub.nombre : 'Bodega: por definir', cant ? 'Entra: ' + cant : ''].filter(Boolean).join(' · ')),
    por ? h('small.rc-seg-art-p', 'Por qué: ' + por.replace(/^./, (c) => c.toLowerCase())) : (art ? null : h('small.rc-seg-art-p', 'Por qué: solo se conoce el rubro por el CABYS; se crea un artículo nuevo al recibir.')));
}

// Decidir un enlace de verdad guarda su alias (solo administración): el texto del proveedor queda como otra forma de nombrar ese artículo, para ese proveedor.
// No se guarda alias si el texto solo difiere del nombre del artículo en mayúsculas, tildes, puntuación o espacios (eso es el mismo nombre, la base lo compara normalizado),
// ni si el sistema ya lo conocía. Es un efecto secundario: si falla, la recepción ya quedó hecha y no se avisa como error.
async function guardarAliases(ctx, f, infos) {
  if (!ctx.esAdmin) return 0;
  let n = 0;
  for (const a of infos.filter((x) => x && debeGuardarAlias(x))) {
    try { await inv.aliasGuardar({ descripcion: a.detalle, proveedor_cedula: f.proveedor_cedula || null, articulo_id: a.articuloId, factor: a.factor > 0 && a.factor !== 1 ? String(a.factor) : null, origen: 'decision', confirmado: true }); n++; }
    catch { /* el alias es una ayuda para la próxima vez; nada que reintentar ahora */ }
  }
  return n;
}

/* ---------- Lector de presentación (empaque, peso, volumen) a partir del texto de la factura ---------- */
// Esta lectura es solo para MOSTRAR y no decide nada: la conversión y los factores los lee la base con fact.inv_leer_presentacion (la misma regla que usa la IA).
// «GASEOSA LATA 355ML CAJA X24» -> { nombre: 'Gaseosa lata', texto: '355 mL · caja de 24' }
const PEQUENAS = new Set(['de', 'la', 'el', 'en', 'con', 'sin', 'por', 'los', 'las', 'una', 'uno', 'al', 'del', 'para', 'y']);
export function leerPresentacion(desc, unidadFactura = '') {
  let t = ' ' + String(desc || '').replace(/\s+/g, ' ').trim() + ' ';
  const partes = [];
  const quita = (re, formato) => { const m = t.match(re); if (!m) return null; t = t.replace(re, ' '); const p = formato(m); if (p) partes.push(p); return m; };
  const decimal = (s) => String(s).replace(',', '.');
  quita(/(?<![\w.])(\d+(?:[.,]\d+)?)\s?(ml|cc|lts?|litros?|l)\b\.?/i, (m) => { const u = /^(ml|cc)$/i.test(m[2]) ? 'mL' : 'L'; return num(decimal(m[1]), 3) + ' ' + u; });
  quita(/(?<![\w.])(\d+(?:[.,]\d+)?)\s?(kgs?|kilos?|grs?|g|gramos?|lbs?|libras?|oz)\b\.?/i, (m) => { const u = /^(kg|kilo)/i.test(m[2]) ? 'kg' : /^(g|gr|gramo)/i.test(m[2]) ? 'g' : /^(lb|libra)/i.test(m[2]) ? 'lb' : 'oz'; return num(decimal(m[1]), 3) + ' ' + u; });
  let pack = null;
  const sustantivo = (n) => { const base = (String(unidadFactura) + ' ' + String(desc || '')); return (/\bcaj|\bcj\b/i.test(base) ? 'caja' : /\bbols/i.test(base) ? 'bolsa' : /\bfard|\bbult/i.test(base) ? 'bulto' : /\bpaq/i.test(base) ? 'paquete' : 'empaque') + ' de ' + n; };
  const m1 = quita(/(?<![\w.])(?:x|por)\s?(\d{1,3})(?:\s?(?:u|uds?|unid\w*|und))?(?![\w])/i, (m) => { pack = sustantivo(m[1]); return ''; })
    || quita(/(?<![\w.])(\d{1,3})\s?(?:u|uds?|unid\w*|und)\b\.?/i, (m) => { pack = sustantivo(m[1]); return ''; })
    || quita(/\/\s?(\d{2,3})(?!\d)/, (m) => { pack = sustantivo(m[1]); return ''; });
  if (m1 && pack) partes.push(pack);
  t = t.replace(/\b(caja|cj|bolsa|fardo|bulto|paquete)\b\s*$/i, ' ').replace(/[-/,.\s]+$/g, ' ').replace(/^[-/,.\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  const nombre = t.split(' ').filter(Boolean).map((w, i) => {
    const bajo = w.toLowerCase();
    if (w.length <= 3 && w === w.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(w) && !PEQUENAS.has(bajo)) return w; // siglas cortas (CC, DPR) se dejan como vienen
    return i === 0 ? bajo.charAt(0).toUpperCase() + bajo.slice(1) : bajo;
  }).join(' ');
  return { nombre: nombre || String(desc || '').trim(), texto: partes.join(' · ') };
}

// Una frase corta para la fila: la primera oración, sin pasar de unos 110 caracteres
const frase = (t) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); const p = s.split(/(?<=[.!?])\s/)[0] || s; return p.length > 110 ? p.slice(0, 107).trimEnd() + '…' : p; };

/* ---------- Dos respuestas calculadas para una línea dudosa (15 dic 2026) ----------
   Solo PRESENTA y calcula: no cambia ninguna regla. Las conversiones posibles salen de lo que el sistema ya sabe (PDF, memoria de la línea, nombre, propuesta de Claude, lo que ya estaba cargado y «unidades sueltas»);
   cada una se compara con el costo de las compras anteriores (fact.inv_costo_referencia, el mismo dato de revisarCosto) y se muestran las dos más creíbles. */
const SUELTAS_PDF = /^(bots?|botellas?|unds?|unid\w*|uni|u|lat\w*)$/i;
// Lo que dice la línea del PDF junto a la cantidad de la factura («12 BOT»): { texto, suelta }. null si el PDF no la trae así.
export function unidadDelPdf(pdf, cantidad) {
  const t = String((pdf && pdf.linea_pdf) || '');
  const re = /(?<![\w.,])(\d+(?:[.,]\d+)?)\s?(bots?|botellas?|unds?|unid\w*|uni|u|lat\w*|cj|caj\w*|paq\w*|bols\w*|fard\w*)(?![a-záéíóúñ])/gi;
  for (const m of t.matchAll(re)) {
    if (Math.abs(Number(m[1].replace(',', '.')) - Number(cantidad)) < 0.0005) return { texto: m[0].toUpperCase(), suelta: SUELTAS_PDF.test(m[2]) };
  }
  return null;
}
// Costo para leer de un vistazo: ₡15,36 (con más decimales solo si es menos de ₡10)
const costoCorto = (n) => (Number(n) >= 10 ? money(n) : costoTxt(n));
const PRIORIDAD_ORIGEN = { pdf: 0, memoria: 1, hermana: 1.5, nombre: 2, unidad: 2.5, ia: 3, sistema: 4, suelta: 5 };
const ORIGEN_TXT = { pdf: 'coincide con el PDF', hermana: 'una línea igual de esta factura lo usa', memoria: 'la vez pasada se usó así', nombre: 'lo dice el nombre', unidad: 'es la unidad que cobra la factura', ia: 'lo propone Claude', sistema: 'lo que ya estaba cargado', suelta: 'unidades sueltas' };

/* ---------- Prueba de cordura al recibir (15 dic 2026) ----------
   El costo por unidad que resultaría contra el precio de venta sin IVA del producto equivalente: menos del 15 % o más del 100 % no es una compra creíble
   (casi siempre es una conversión mal puesta: «12X625 ML» cuando la línea ya cobra la botella suelta). Una línea así nunca sale como «lista»: se pregunta «¿Cuánto entra?». */
export const CORDURA = { min: 15, max: 100 };
export function corduraCosto(costo, venta) {
  const c = Number(costo), v = Number(venta);
  if (!(c > 0) || !(v > 0)) return { pct: null, malo: false };
  const pct = c / v * 100;
  return { pct, malo: pct < CORDURA.min || pct > CORDURA.max };
}
// Descripción sin la parte que dice cuántas trae («6U», «x12», «/24», «12X625 ML» deja 625 ML, «… 15» al final): sirve para encontrar la línea hermana de la misma factura
export function baseDescripcion(desc) {
  let t = ' ' + norm(desc).replace(/\s+/g, ' ').trim() + ' ';
  t = t.replace(/(?<![\w.])\d{1,3}\s?x\s?(?=\d)/g, ' ').replace(/(?<![\w.])(?:x|por)\s?\d{1,3}(?![\w])/g, ' ').replace(/(?<![\w.])\d{1,3}\s?(?:u|uds?|unid\w*|und)\b/g, ' ').replace(/\/\s?\d{1,3}(?!\d)/g, ' ');
  t = t.replace(/\s\d{1,3}\s*$/, ' ');
  return t.replace(/[^a-z0-9ñ. ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/* ---------- Peso, volumen y empaque que dice el nombre, llevados a la unidad del artículo (16 dic 2026) ---------- */
const MASA = { kg: 1000, kgs: 1000, kilo: 1000, kilos: 1000, g: 1, gr: 1, grs: 1, gramo: 1, gramos: 1, lb: 453.592, lbs: 453.592, libra: 453.592, libras: 453.592, oz: 28.3495 };
const VOL = { l: 1000, lt: 1000, lts: 1000, litro: 1000, litros: 1000, ml: 1, cc: 1, gal: 3785.41, galon: 3785.41, galones: 3785.41 };
const UNIDAD_ART = { kg: ['m', 1000], g: ['m', 1], litro: ['v', 1000], ml: ['v', 1] }; // dimensión y cuántos g o mL tiene la unidad del artículo
const redondea6 = (n) => Math.round(Number(n) * 1e6) / 1e6;
// Cuántas unidades del artículo trae UNA unidad de la factura según su nombre: «1/25KG» -> 25 kg, «2/9 KG» -> 18 kg, «1000G» -> 1 kg, «1/50UN» -> 50.
// unidadFac es lo que cobra la factura (kg, gal, lt…): si es peso o volumen, esa unidad también cuenta.
export function factoresDeNombre(desc, unidadArt, unidadFac = '') {
  const res = [], poner1 = (f, origen) => { const n = redondea6(f); if (n > 0 && n <= 99999 && !res.some((x) => x.f === n)) res.push({ f: n, origen }); };
  const a = UNIDAD_ART[unidadArt];
  let t = ' ' + norm(desc).replace(/(\d),(\d)/g, '$1.$2') + ' ';
  const mide = (cant, un) => {
    if (a && MASA[un] != null && a[0] === 'm') return cant * MASA[un] / a[1];
    if (a && VOL[un] != null && a[0] === 'v') return cant * VOL[un] / a[1];
    return null;
  };
  const cuenta = !a && ['unidad', 'paquete', 'caja', 'bolsa', 'botella', 'lata'].includes(unidadArt);
  t = t.replace(/(?<![\w.])(\d{1,3})\s?\/\s?(\d+(?:\.\d+)?)\s?(kgs?|gr?s?|lbs?|oz|lts?|l|ml|gal|un|und|u)(?![a-z])/g, (m, n, c, un) => { const tot = Number(n) * Number(c); if (/^(un|und|u)$/.test(un)) { if (cuenta) poner1(tot, 'nombre'); } else { const f = mide(tot, un); if (f != null) poner1(f, 'nombre'); } return ' '; });
  t.replace(/(?<![\w.\/])(\d+(?:\.\d+)?)\s?(kgs?|kilos?|gramos?|gr?s?|lbs?|libras?|oz|litros?|lts?|l|ml|cc|gal(?:on(?:es)?)?)(?![a-z])/g, (m, c, un) => { const f = mide(Number(c), un); if (f != null) poner1(f, 'nombre'); return ' '; });
  const u = norm(unidadFac).replace(/\./g, '');
  const f1 = mide(1, u === 'unid' ? '' : u);
  if (f1 != null) poner1(f1, 'unidad');
  return res;
}

/* ---------- Artículos parecidos por nombre (para «¿Qué es?») ---------- */
const PARADAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'sin', 'por', 'para', 'y', 'en', 'paq', 'paquete', 'caja', 'bolsa', 'unid', 'und', 'gde', 'grande', 'peq', 'kilo', 'kg', 'gr', 'grs', 'ml', 'lt']);
const fichas = (s) => norm(s).replace(/[^a-z0-9ñ ]/g, ' ').split(' ').filter((w) => w.length >= 3 && !/^\d/.test(w) && !PARADAS.has(w));
const parecen = (x, y) => x === y || (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x)));
// Devuelve [{ art, puntaje }] de mayor a menor parecido (0 a 100); solo artículos que comparten al menos una palabra con la línea
export function articulosParecidos(desc, articulos, { categoriaId = '', max = 3 } = {}) {
  const a = fichas(desc); if (!a.length) return [];
  const sal = [];
  for (const art of articulos || []) {
    if (!art || art.activo === false || art.unidad === 'colon') continue;
    const b = fichas(art.nombre); if (!b.length) continue;
    const comunes = a.filter((x) => b.some((y) => parecen(x, y))).length;
    if (!comunes) continue;
    const puntaje = Math.round(100 * comunes / Math.sqrt(a.length * b.length)) + (categoriaId && art.categoria_id === categoriaId ? 10 : 0);
    if (puntaje >= 40) sal.push({ art, puntaje: Math.min(puntaje, 100) });
  }
  return sal.sort((x, y) => y.puntaje - x.puntaje).slice(0, max);
}
// Compara un costo con el de las compras anteriores: { texto, tono } (tono: ok si es igual, mal si se aleja mucho)
export function compararCosto(costo, hist, fmt) {
  if (!(hist > 0) || !(costo > 0)) return { texto: 'Sin compras anteriores para comparar', tono: '' };
  const r = costo / hist, ref = ' (' + fmt(hist) + ')';
  if (Math.abs(r - 1) <= 0.02) return { texto: 'Igual a las compras anteriores' + ref, tono: 'ok' };
  if (r <= 0.5) return { texto: num(1 / r, 1).replace(/,0$/, '') + ' veces más barato que las compras anteriores' + ref, tono: 'mal' };
  if (r >= 2) return { texto: num(r, 1).replace(/,0$/, '') + ' veces más caro que las compras anteriores' + ref, tono: 'mal' };
  const pct = Math.round(Math.abs(r - 1) * 100);
  return { texto: pct + ' % ' + (r < 1 ? 'más barato' : 'más caro') + ' que las compras anteriores' + ref, tono: pct <= 15 ? '' : 'mal' };
}
// Devuelve hasta dos opciones { factor, probable, unica, titulo, entra, costo, compara, tono, origenes }. Con una sola conversión creíble devuelve esa como propuesta única (unica = true) para confirmarla en una línea.
export function opcionesDeConversion({ l, art, pres, pdf, pdfOk, sug, ia, factorInicial, hist, fmt, unidadFac, venta = 0, hermana = null, iaEmp = null }) {
  if (!art || art.unidad === 'colon') return [];
  const cantidad = Number(l.cantidad), subtotal = Number(l.subtotal_crc);
  if (!(cantidad > 0) || !(subtotal > 0)) return [];
  const cand = new Map();
  const agrega = (f, origen) => { const n = Math.round(Number(f) * 1e6) / 1e6; if (!(n > 0) || n > 99999) return; const o = cand.get(n) || new Set(); o.add(origen); cand.set(n, o); };
  if (pdfOk) agrega(pdf.factor, 'pdf');
  const upd = unidadDelPdf(pdf, cantidad);
  if (upd && upd.suelta) agrega(1, 'pdf');
  if (hermana && hermana.factor > 0) agrega(hermana.factor, 'hermana');
  if (sug && sug.fuente === 'memoria' && sug.factor != null) agrega(sug.factor, 'memoria');
  if (sug && sug.factor_sugerido != null) agrega(sug.factor_sugerido, 'nombre');
  const pack = /(?:caja|bolsa|fardo|bulto|paquete|empaque) de (\d+)/.exec((pres && pres.texto) || '');
  if (pack) agrega(pack[1], 'nombre');
  if (ia && ia.factor != null) agrega(ia.factor, 'ia');
  if (iaEmp && Number(iaEmp.factor) > 0) agrega(iaEmp.factor, 'ia');
  if (Number.isFinite(factorInicial)) agrega(factorInicial, 'sistema');
  for (const x of factoresDeNombre(l.descripcion, art.unidad, unidadFac)) agrega(x.f, x.origen);
  agrega(1, 'suelta');
  const costoDe = (f) => Math.round(subtotal / (cantidad * f) * 1e5) / 1e5;
  const clave = (f) => {
    const o = cand.get(f), prio = Math.min(...[...o].map((x) => PRIORIDAD_ORIGEN[x]));
    const raro = corduraCosto(costoDe(f), venta).malo ? 10 : 0; // un costo sin sentido contra lo que se vende nunca es la más probable
    return (hist > 0 ? Math.abs(Math.log(costoDe(f) / hist)) - (o.has('pdf') ? 0.1 : 0) + prio * 1e-3 : prio) + raro;
  };
  const dos = [...cand.keys()].sort((a, b) => clave(a) - clave(b)).slice(0, 2);
  const sustantivo = (/\b(caja|bolsa|fardo|bulto|paquete)s?\b/i.exec(((pres && pres.texto) || '') + ' ' + unidadFac + ' ' + (l.descripcion || '')) || [])[1];
  const noun = (sustantivo || 'paquete').toLowerCase();
  return dos.map((f, i) => {
    const total = Math.round(cantidad * f * 1000) / 1000, c = costoDe(f), cmp = compararCosto(c, hist, fmt);
    const titulo = f === 1 ? num(cantidad, 3) + ' ' + unidadTxt(art.unidad, total) : num(cantidad, 3) + ' ' + noun + (cantidad === 1 ? '' : 's') + ' de ' + num(f, 6);
    const cd = corduraCosto(c, venta);
    const ventaTxt = cd.pct == null ? '' : cd.malo ? (cd.pct < CORDURA.min ? 'Solo el ' : 'El ') + num(cd.pct, 0) + ' % del precio de venta (' + fmt(venta) + ' sin IVA): ' + (cd.pct < CORDURA.min ? 'no tiene sentido' : 'se vendería con pérdida') : 'El ' + num(cd.pct, 0) + ' % del precio de venta (' + fmt(venta) + ' sin IVA)';
    return { anomala: cd.malo, venta: ventaTxt, ventaTono: cd.pct == null ? '' : cd.malo ? 'mal' : 'ok', factor: f, probable: i === 0, unica: dos.length === 1, titulo, entra: 'Entran ' + num(total, 3) + ' ' + unidadTxt(art.unidad, total), costo: c, compara: cmp.texto, tono: cmp.tono, origenes: [...cand.get(f)].sort((a, b) => PRIORIDAD_ORIGEN[a] - PRIORIDAD_ORIGEN[b]).map((x) => ORIGEN_TXT[x]) };
  });
}

export async function abrir(ctx, id, pedido = {}) {
  if (id === 'factura' && pedido.clave) return abrirFactura(ctx, pedido.clave);
  return abrirLista(ctx, pedido);
}

/* =====================================================================================================================
   Lista de facturas por recibir
   ===================================================================================================================== */
// Los filtros y el orden se guardan al tocarlos (sessionStorage; si el navegador no deja, en memoria): al entrar a una factura y volver, o al salir y volver a entrar, la lista está como se dejó.
const LLAVE_LISTA = 'fx.inv.recibir.lista.v1';
let RESPALDO_LISTA = {};
const leerLista = () => { try { const t = sessionStorage.getItem(LLAVE_LISTA); const o = t ? JSON.parse(t) : null; if (o && typeof o === 'object') return o; } catch { /* sin almacenamiento */ } return RESPALDO_LISTA; };
const guardarLista = (o) => { RESPALDO_LISTA = o; try { sessionStorage.setItem(LLAVE_LISTA, JSON.stringify(o)); } catch { /* sin almacenamiento: la lista funciona igual */ } };
const PAGINA = 30; // facturas que se pintan de una vez; «Ver más facturas» agrega otras tantas
const ESTADOS = [['todas', 'Todas, por etapas'], ['verde', 'Solo verdes'], ['ambar', 'Solo ámbar'], ['rojo', 'Solo rojas'], ['rechazadas', 'Rechazadas (no entran)']];
const ORDENES = [['proveedor', 'Por proveedor'], ['recientes', 'Más recientes primero'], ['lineas', 'Todas las líneas']];
const dm = (x) => { const d = ymdCR(x); return d ? d.split('-').reverse().slice(0, 2).join('/') : ''; };

async function abrirLista(ctx) {
  await cargarCssPantallas();
  const cat = ctx.cat;
  // Empresa única: la bodega y los proveedores son del grupo. La primera vez la lista muestra las facturas de las dos empresas; si la persona filtra por una, se recuerda.
  const propia = (cat.empresas || []).some((e) => e.id === ctx.app.socId) ? ctx.app.socId : null; // solo ordena los botones: la de la sesión va primero
  const g = leerLista();
  const empresaGuardada = null; // 15 dic 2026 (orden de Emil): la lista siempre abre con las facturas de las dos empresas juntas; el filtro por empresa vale solo mientras la pantalla está abierta
  const est = {
    sociedad: empresaGuardada, q: String(g.q || ''), proveedor: String(g.proveedor || ''),
    estado: ESTADOS.some(([v]) => v === g.estado) ? g.estado : 'todas', orden: g.orden === 'recientes' || g.orden === 'lineas' ? g.orden : 'proveedor', sel: new Map(), mostrarL: 120,
    mostrar: Number(g.mostrar) >= PAGINA ? Number(g.mostrar) : PAGINA, datos: null, otra: null, otraVieja: true,
    pp: { abierto: !!(g.pp && g.pp.abierto), q: String((g.pp && g.pp.q) || ''), orden: g.pp && g.pp.orden === 'antigua' ? 'antigua' : 'proveedor' }, // «Pendiente desde octubre, por proveedor»
  };
  const persistir = () => guardarLista({ sociedad: est.sociedad || 'todas', q: est.q, proveedor: est.proveedor, estado: est.estado, orden: est.orden, mostrar: est.mostrar, pp: est.pp });
  let vivo = true, seq = 0;
  const buscar = h('input.campo', { type: 'search', placeholder: 'Proveedor, cédula, número o artículo', 'aria-label': 'Buscar factura por recibir', autocomplete: 'off', value: est.q });
  const filtroEmp = h('div.inv-segmento.rc-seg', { role: 'group', 'aria-label': 'De qué empresa' });
  const selProv = h('select.campo', { 'aria-label': 'Proveedor', onchange: () => { est.proveedor = selProv.value; est.mostrar = PAGINA; persistir(); pintar(); } });
  const selEstado = h('select.campo', { 'aria-label': 'Estado de las facturas', onchange: () => { est.estado = selEstado.value; est.mostrar = PAGINA; persistir(); pintar(); } },
    ...ESTADOS.map(([v, t]) => h('option', { value: v, selected: v === est.estado }, t)));
  const selOrden = h('select.campo', { 'aria-label': 'Cómo ordenar la lista', onchange: () => { est.orden = selOrden.value; persistir(); pintar(); } },
    ...ORDENES.map(([v, t]) => h('option', { value: v, selected: v === est.orden }, t)));
  selEstado.value = est.estado; selOrden.value = est.orden;
  const deshechos = h('div.inv-deshechos', { 'aria-live': 'polite' });
  const lista = h('div.inv-fac-lista.rc-lista', cargando('Buscando facturas por recibir…'));
  const resumen = h('p.rc-resumen', { 'aria-live': 'polite' });
  const otraNota = h('div.inv-otra-nota');
  /* ---- Pendiente desde el 1 de octubre, por proveedor y antigüedad (fx_inv_pendiente_por_proveedor). Solo para ver y abrir facturas: no recibe nada.
     La lista de abajo trae desde el corte de recepción; esta sección muestra TODO lo que sigue sin decidir desde octubre. Su filtro, su orden y si está abierta se conservan al volver. ---- */
  const pp = (() => {
    const cuerpo = h('div.rc-pp-cuerpo');
    const q = h('input.campo', { type: 'search', placeholder: 'Buscar proveedor', 'aria-label': 'Buscar proveedor entre lo pendiente desde octubre', autocomplete: 'off', value: est.pp.q });
    const ord = h('select.campo', { 'aria-label': 'Cómo ordenar los proveedores', onchange: () => { est.pp.orden = ord.value; persistir(); pintarPP(); } },
      h('option', { value: 'proveedor' }, 'Proveedor, de la A a la Z'), h('option', { value: 'antigua' }, 'Primero el de la factura más antigua'));
    ord.value = est.pp.orden;
    const resumenPP = h('span.rc-pp-res', 'cargando…');
    const det = h('details.rc-pp', { open: est.pp.abierto },
      h('summary', h('strong', 'Pendiente desde el 1 de octubre, por proveedor'), resumenPP),
      h('div.rc-pp-filtros', h('label.etq.rc-filtro', h('span', 'Buscar'), q), h('label.etq.rc-filtro', h('span', 'Orden'), ord)),
      cuerpo);
    let datos = null, cargando1 = false;
    async function cargarPP() {
      if (cargando1) return; cargando1 = true;
      try { datos = await inv.pendientePorProveedor(est.sociedad); pintarPP(); }
      catch (e) { poner(cuerpo, falla(e, () => { cargando1 = false; cargarPP(); }, 'No se pudo traer lo pendiente por proveedor')); }
      finally { cargando1 = false; }
    }
    function pintarPP() {
      if (!datos) return;
      const r = datos.resumen || {};
      poner(resumenPP, ' ' + plural(r.lineas || 0, 'línea', 'líneas') + ' en ' + plural(r.facturas || 0, 'factura', 'facturas') + ' de ' + plural(r.proveedores || 0, 'proveedor', 'proveedores') + ' · ' + money0(r.importe_sin_iva_crc || 0) + ' sin IVA' + (r.mas_antigua ? ' · la más antigua: ' + dma(r.mas_antigua) : ''));
      const buscado = norm(q.value);
      let provs = (datos.proveedores || []).filter((x) => !buscado || norm(x.nombre).includes(buscado));
      provs = [...provs].sort((a, b) => est.pp.orden === 'antigua' ? String(a.mas_antigua).localeCompare(String(b.mas_antigua)) || String(a.nombre).localeCompare(String(b.nombre), 'es') : String(a.nombre).localeCompare(String(b.nombre), 'es'));
      poner(cuerpo, provs.length ? provs.map((x) => h('details.rc-pp-prov',
        h('summary', h('strong.rc-pp-nom', proveedorTxt(x.nombre)), h('span.rc-pp-datos', plural(x.facturas, 'factura', 'facturas') + ' · ' + plural(x.lineas, 'línea', 'líneas') + ' · ' + money0(x.importe_sin_iva_crc) + ' sin IVA'),
          h('span.rc-pp-ant', 'La más antigua: ' + dma(x.mas_antigua) + ' (hace ' + plural(x.dias, 'día', 'días') + ')')),
        h('ul.rc-pp-facs', (x.detalle || []).map((f) => h('li',
          h('span.rc-pp-fac', 'N.° ' + numFactura(f.consecutivo) + ' · ' + dma(f.fecha) + ' · hace ' + plural(f.dias, 'día', 'días') + (est.sociedad ? '' : ' · ' + f.sociedad)),
          h('span.tenue', plural(f.lineas, 'línea', 'líneas')), h('span.cifra', money0(f.importe_sin_iva_crc)),
          f.rechazada ? h('span.chip.mal', 'Rechazada') : f.anterior_al_corte ? h('span.chip', 'Antes del corte de recepción') : null,
          h('button.btn.chico', { type: 'button', onclick: () => abrirFactura(ctx, f.clave) }, 'Abrir')))))) : vacio('Ningún proveedor coincide con lo que escribió.'));
    }
    q.addEventListener('input', debounce(() => { est.pp.q = q.value.trim(); persistir(); pintarPP(); }, 250));
    det.addEventListener('toggle', () => { est.pp.abierto = det.open; persistir(); if (det.open && !datos) { poner(cuerpo, cargando('Buscando lo pendiente por proveedor…')); cargarPP(); } });
    const alCambioPP = () => { if (!vivo) { document.removeEventListener('inv:cambio', alCambioPP); return; } datos = null; if (det.open) cargarPP(); };
    document.addEventListener('inv:cambio', alCambioPP);
    if (est.pp.abierto) { poner(cuerpo, cargando('Buscando lo pendiente por proveedor…')); cargarPP(); } else { poner(cuerpo, cargando('Se carga al abrir esta sección…')); resumenPP.textContent = ' toque para ver las facturas pendientes de octubre y noviembre'; }
    return { el: det };
  })();
  const campo = (txt, ctl) => h('label.etq.rc-filtro', h('span', txt), ctl);
  const contenido = [
    h('div.rc-filtros', filtroEmp,
      h('div.rc-filtros-fila', h('label.etq.inv-buscar.rc-filtro.rc-f-buscar', h('span', 'Buscar'), campoBusqueda(buscar, () => { est.q = ''; est.mostrar = PAGINA; persistir(); cargar(); })), campo('Proveedor', selProv), campo('Semáforo', selEstado), campo('Orden', selOrden))),
    resumen, otraNota, deshechos, pp.el, lista];
  const alCambio = () => { if (vivo) { est.otraVieja = true; cargar(); } };
  ventana({ titulo: 'Por recibir', contenido, alCerrar: () => { vivo = false; document.removeEventListener('inv:cambio', alCambio); } }).el.classList.add('rc-vent');
  document.addEventListener('inv:cambio', alCambio);
  if (est.q) buscar.dispatchEvent(new Event('input'));
  buscar.addEventListener('input', debounce(() => { est.q = buscar.value.trim(); est.mostrar = PAGINA; persistir(); cargar(); }, 350));

  function elegir(id) {
    if (est.sociedad === id) return;
    est.sociedad = id; est.proveedor = ''; est.mostrar = PAGINA; persistir();
    est.datos = null; pintarEmpresas(); cargar();
  }
  function pintarEmpresas() {
    const b = (id, t) => h('button.btn.inv-seg', { type: 'button', 'aria-pressed': String(est.sociedad === id), onclick: () => elegir(id) }, t);
    const empresas = cat.empresas || [];
    const mi = empresas.find((e) => e.id === propia);
    // La empresa de la sesión va primero; «Las dos empresas» después
    const otras = empresas.filter((e) => e.id !== propia);
    poner(filtroEmp, ...(mi ? [b(mi.id, mi.nombre), b(null, 'Las dos empresas'), ...otras.map((e) => b(e.id, e.nombre))] : [b(null, 'Las dos empresas'), ...empresas.map((e) => b(e.id, e.nombre))]));
  }
  // Con una sola empresa a la vista, avisa cuántas hay de la otra para que el número del inicio de Inventarios (las dos) cuadre
  function pintarOtra() {
    const falta = est.sociedad ? ((est.otra && est.otra.resumen && est.otra.resumen.por_empresa) || []).filter((e) => e.sociedad_id !== est.sociedad && Number(e.facturas) > 0) : [];
    poner(otraNota, falta.length ? h('p.tenue.inv-chico', falta.map((e) => 'Hay ' + plural(e.facturas, 'factura por recibir', 'facturas por recibir') + ' a nombre de ' + e.sociedad_nombre + '. Para verlas toque «Las dos empresas».').join(' ')) : null);
  }
  async function cargar() {
    const mia = ++seq;
    if (!est.datos) poner(lista, cargando('Buscando facturas por recibir…'));
    try {
      const pedirOtra = est.sociedad && est.otraVieja;
      const [d, otra, nt] = await Promise.all([inv.pendientes(est.sociedad, est.q, 100), pedirOtra ? inv.pendientes(null, '', 1).catch(() => null) : Promise.resolve(undefined), inv.notasProveedor('por_revisar', 300).catch(() => null)]);
      if (!vivo || mia !== seq) return;
      est.notasDe = mapaNotas(nt); // si no se pudieron traer, simplemente no se avisa en la lista (el detalle de cada factura las muestra igual)
      if (pedirOtra) { est.otra = otra; est.otraVieja = !otra; }
      est.datos = d; pintar(); pintarOtra();
    } catch (e) {
      if (!vivo || mia !== seq) return;
      poner(lista, falla(e, () => { est.datos = null; cargar(); }, 'No se pudieron traer las facturas por recibir'));
      poner(resumen);
    }
  }

  /* ---- Lo que se sabe de cada línea sin abrir la factura (para el semáforo de la fila y el botón «Recibir las N líneas seguras») ---- */
  // Es un cálculo rápido con la sugerencia que ya viene en la lista; al recibir, cada línea pasa por su semáforo completo (incluida la revisión de Claude) y lo que no lo pase se queda sin recibir.
  const pendiente = (l) => !l.estado || l.estado === 'pendiente';
  const grupoDeRubro = (id) => (cat.categorias || []).find((x) => x.id === id)?.grupo || '';
  function nivelRapido(l) {
    const sg = l.sugerencia || {};
    if (sg.no_inventario) return 'rojo';
    if (sg.fuente === 'memoria' && sg.articulo_id && Number(sg.factor) > 0) {
      if (sg.unidad === 'colon') return 'verde';
      return revisarConversion({ descripcion: l.descripcion, subtotal: l.subtotal_crc, cantidad: l.cantidad, factorActual: Number(sg.factor) }).aviso ? 'ambar' : 'verde';
    }
    return sg.categoria_id || sg.articulo_id ? 'ambar' : 'rojo';
  }
  // Seguras: las verdes y la comida preparada o suministro con rubro sugerido (entran por su valor: no hay conversión que revisar)
  const esSegura = (l) => { const n = nivelRapido(l); const sg = l.sugerencia || {}; return n === 'verde' || (n === 'ambar' && !!sg.categoria_id && grupoDeRubro(sg.categoria_id) !== 'unitario' && sg.fuente !== 'servicio'); };
  // Facturas que tienen una nota del proveedor por revisar (la nota trae su factura, o sus facturas candidatas si todavía no está ligada)
  function mapaNotas(r) {
    const m = new Map();
    ((r && r.notas) || []).forEach((n) => {
      const claves = n.factura_clave ? [n.factura_clave] : (n.candidatas || []).filter((c) => Number(c.coincidencias) > 0).map((c) => c.clave);
      claves.forEach((k) => { if (!m.has(k)) m.set(k, []); m.get(k).push(n); });
    });
    return m;
  }
  const notasDeFactura = (clave) => (est.notasDe && est.notasDe.get(clave)) || [];
  const infoFactura = (f) => {
    const ls = (f.lineas || []).filter(pendiente), puede = f.puede_recibir !== false;
    const niv = { verde: 0, ambar: 0, rojo: 0 };
    ls.forEach((l) => { niv[nivelRapido(l)]++; });
    return { f, ls, puede, n: ls.length, niv, seguras: puede ? ls.filter(esSegura).length : 0, todasNoInv: ls.length > 0 && ls.every((l) => (l.sugerencia || {}).no_inventario) };
  };
  // Etapas por factura: primero se ven las verdes; al aceptarlas aparecen las ámbar; al resolverlas, las rojas
  const nivelEtapa = (l) => { const v = nivelRapido(l); return v === 'verde' ? 'verde' : v === 'ambar' ? 'ambar' : 'rojo'; };
  function etapaDe(inf) {
    const forzado = ['verde', 'ambar', 'rojo'].includes(est.estado) ? [est.estado] : ['verde', 'ambar', 'rojo']; // con un color escogido solo se ve ese color
    for (const nivel of forzado) {
      const ls = inf.ls.filter((l) => nivelEtapa(l) === nivel);
      if (ls.length) return { nivel, ls, recibibles: nivel === 'rojo' ? [] : ls.filter(esSegura) };
    }
    return { nivel: null, ls: [], recibibles: [] };
  }
  const claveProv = (f) => f.proveedor_cedula || f.proveedor_nombre || 'sin dato';

  function pintar() {
    if (!est.datos) return;
    const d = est.datos, todas = d.facturas || [];
    const scroller = lista.closest('.modal-cuerpo'), yAntes = scroller ? scroller.scrollTop : 0;
    const infos = new Map(todas.map((f) => [f.clave, infoFactura(f)]));
    // Proveedores para el filtro (de lo que se ve; con cuántas facturas)
    const provs = new Map();
    todas.forEach((f) => { const k = claveProv(f); if (!provs.has(k)) provs.set(k, { nombre: proveedorTxt(f.proveedor_nombre), n: 0 }); provs.get(k).n++; });
    if (est.proveedor && !provs.has(est.proveedor)) est.proveedor = '';
    poner(selProv, h('option', { value: '' }, 'Todos los proveedores'), ...[...provs.entries()].sort((a, b) => a[1].nombre.localeCompare(b[1].nombre, 'es')).map(([k, p]) => h('option', { value: k }, p.nombre + ' (' + p.n + ')')));
    selProv.value = est.proveedor;
    const pasa = (f) => {
      const i = infos.get(f.clave);
      if (est.proveedor && claveProv(f) !== est.proveedor) return false;
      if (['verde', 'ambar', 'rojo'].includes(est.estado)) return i.puede && i.ls.some((l) => nivelEtapa(l) === est.estado);
      if (est.estado === 'rechazadas') return !i.puede;
      return true;
    };
    const facs = todas.filter(pasa);
    const totalFacs = Number((d.resumen || {}).facturas) || 0;
    const totSeg = facs.reduce((s, f) => s + infos.get(f.clave).seguras, 0), totLin = facs.reduce((s, f) => s + infos.get(f.clave).n, 0);
    poner(resumen, h('strong', plural(facs.length, 'factura por recibir', 'facturas por recibir')), ' · ' + plural(totLin, 'línea', 'líneas') + ' · ' + plural(totSeg, 'línea segura', 'líneas seguras'),
      d.truncado ? ' · se muestran las ' + todas.length + ' más recientes' + (totalFacs > todas.length ? ' de ' + totalFacs : '') + (est.sociedad ? '; use el buscador para ver las demás' : '; use el buscador o escoja una empresa para ver las demás') : '',
      h('span.tenue.inv-chico.rc-leyenda', ' Verde: segura. Ámbar: revisar. Rojo: falta algo o no es de inventario.'));
    if (!facs.length) {
      const filtrada = !!(est.q || est.proveedor || est.estado !== 'todas' || est.sociedad);
      poner(lista, vacio(filtrada ? 'Ninguna factura por recibir coincide con lo que escogió. Hay filtros puestos que pueden estar escondiendo facturas.' : 'No hay facturas por recibir. Todo lo que llegó ya se recibió o se marcó «No es de inventario».',
        filtrada ? h('button.btn.primario', { type: 'button', onclick: () => { est.q = ''; buscar.value = ''; est.proveedor = ''; est.estado = 'todas'; selEstado.value = 'todas'; est.sociedad = null; est.mostrar = PAGINA; est.datos = null; persistir(); pintarEmpresas(); cargar(); } }, 'Quitar los filtros y ver todas las facturas') : null));
    } else {
      const conEmpresa = !est.sociedad;
      const filaDe = (f, conProveedor) => fila(f, infos.get(f.clave), conProveedor, conEmpresa);
      let cuerpoLista, restan = 0;
      if (est.orden === 'lineas') {
        cuerpoLista = [vistaLineas(facs, infos, conEmpresa)];
      } else if (est.orden === 'recientes') {
        const orden = [...facs].sort((a, b) => String(b.llego || b.fecha).localeCompare(String(a.llego || a.fecha)));
        cuerpoLista = orden.slice(0, est.mostrar).map((f) => filaDe(f, true));
        restan = Math.max(0, orden.length - est.mostrar);
      } else {
        // Por proveedor: lo decidido en la primera factura de un proveedor ayuda a las siguientes. Un proveedor con varias facturas lleva su renglón de título;
        // el que tiene una sola muestra su nombre en la misma fila (así una factura sigue siendo UNA fila).
        const grupos = agrupar(facs, infos);
        const cuerpoG = []; let pintadas = 0;
        const normales = grupos.filter((x) => !x.aparte), aparte = grupos.filter((x) => x.aparte);
        const poneGrupos = (gs, titulo) => {
          let tituloPuesto = false;
          for (const gr of gs) {
            if (pintadas >= est.mostrar) break;
            if (!tituloPuesto && titulo) { cuerpoG.push(h('h3.rc-sep', titulo, h('span.inv-cuenta', String(gs.length)))); tituloPuesto = true; }
            if (gr.facturas.length > 1) cuerpoG.push(h('h3.rc-prov-cab', h('strong', proveedorTxt(gr.nombre)), h('span.rc-prov-datos', plural(gr.facturas.length, 'factura', 'facturas') + ' · ' + plural(gr.lineas, 'línea', 'líneas')), gr.aparte ? h('span.chip', 'Casi nunca es de inventario') : null));
            gr.facturas.forEach((f) => cuerpoG.push(filaDe(f, gr.facturas.length === 1)));
            pintadas += gr.facturas.length;
          }
        };
        poneGrupos(normales, normales.length && aparte.length ? 'Proveedores de mercadería' : '');
        poneGrupos(aparte, 'Ferretería, combustible y servicios');
        cuerpoLista = cuerpoG;
        restan = Math.max(0, facs.length - pintadas);
      }
      poner(lista, est.orden === 'lineas' ? cuerpoLista[0] : h('div.rc-filas', cuerpoLista), restan ? h('button.btn.rc-pag', { type: 'button', onclick: () => { est.mostrar += PAGINA; persistir(); pintar(); } }, 'Ver ' + plural(Math.min(PAGINA, restan), 'factura más', 'facturas más') + ' (quedan ' + restan + ')') : null);
    }
    if (scroller && yAntes) scroller.scrollTop = yAntes;
  }
  /* ---- Vista «Todas las líneas»: cada línea de todas las facturas, las verdes primero; se marcan y se reciben juntas ---- */
  const ORD_NIVEL = { verde: 0, segura: 1, ambar: 2, rojo: 3 };
  const nivelVista = (l) => { const n = nivelRapido(l); return n === 'verde' ? 'verde' : (esSegura(l) ? 'segura' : n); };
  function vistaLineas(facs, infos, conEmpresa) {
    const todas = [];
    for (const f of facs) { const inf = infos.get(f.clave); if (!inf.puede) continue; for (const l of inf.ls) { const v = nivelVista(l); if (['verde', 'ambar', 'rojo'].includes(est.estado) && nivelEtapa(l) !== est.estado) continue; todas.push({ f, l, v }); } }
    todas.sort((a, b) => ORD_NIVEL[a.v] - ORD_NIVEL[b.v] || String(a.f.proveedor_nombre).localeCompare(String(b.f.proveedor_nombre), 'es') || String(a.f.consecutivo).localeCompare(String(b.f.consecutivo)) || a.l.linea - b.l.linea);
    const marcada = (f, l) => !!est.sel.get(f.clave)?.has(l.linea);
    const poner1 = (f, l, si) => { let s = est.sel.get(f.clave); if (!s) est.sel.set(f.clave, (s = new Set())); si ? s.add(l.linea) : s.delete(l.linea); if (!s.size) est.sel.delete(f.clave); };
    const marcarSegun = (ok) => { est.sel.clear(); let ultima = -1; todas.forEach((x, i) => { if (ok(x.v)) { poner1(x.f, x.l, true); ultima = i; } }); est.mostrarL = Math.max(est.mostrarL, ultima + 1); pintar(); }; // toda línea marcada queda a la vista
    const nMarc = [...est.sel.values()].reduce((a, s) => a + s.size, 0);
    const totMarc = todas.filter((x) => marcada(x.f, x.l)).reduce((a, x) => a + (Number(x.l.subtotal_crc) || 0), 0);
    const cuenta = { verde: 0, segura: 0, ambar: 0, rojo: 0 }; todas.forEach((x) => { cuenta[x.v]++; });
    const barra = h('div.rc-sel-barra',
      h('div.rc-sel-botones',
        h('button.btn', { type: 'button', disabled: !cuenta.verde, onclick: () => marcarSegun((v) => v === 'verde') }, 'Marcar las ' + cuenta.verde + ' verdes'),
        h('button.btn', { type: 'button', disabled: !(cuenta.verde + cuenta.segura), onclick: () => marcarSegun((v) => v === 'verde' || v === 'segura') }, 'Marcar verdes y ámbar seguras (' + (cuenta.verde + cuenta.segura) + ')'),
        h('button.btn', { type: 'button', disabled: !nMarc, onclick: () => { est.sel.clear(); pintar(); } }, 'Quitar las marcas')),
      h('p.tenue.inv-chico.rc-sel-leyenda', 'Se marcan solo las que se pueden recibir sin revisar. Las ámbar con duda y las rojas se abren con «Revisar».'));
    const hasta = Math.min(todas.length, est.mostrarL);
    const filas = todas.slice(0, hasta).map(({ f, l, v }) => {
      const sg = l.sugerencia || {};
      const destino = sg.articulo ? limpiaNombre(sg.articulo) : (sg.categoria ? 'rubro «' + sg.categoria + '»' : 'sin artículo');
      const puedeMarcar = v === 'verde' || v === 'segura';
      const caja = puedeMarcar ? h('input', { type: 'checkbox', checked: marcada(f, l), 'aria-label': 'Marcar la línea ' + l.linea + ' de la factura N.° ' + numFactura(f.consecutivo), onchange: (e) => { poner1(f, l, e.target.checked); pintar(); } }) : h('span.rc-sel-vacio');
      return h('div.rc-lin' + (marcada(f, l) ? '.marcada' : ''),
        caja, h('i.rc-lin-punto.' + (v === 'segura' ? 'ambar' : v), { 'aria-hidden': 'true', title: v === 'verde' ? 'Verde' : v === 'segura' ? 'Ámbar segura' : v === 'ambar' ? 'Ámbar: revisar' : 'Roja' }),
        h('span.rc-lin-doc', h('strong', proveedorTxt(f.proveedor_nombre)), h('small', 'N.° ' + numFactura(f.consecutivo) + ' · línea ' + l.linea + (conEmpresa ? ' · ' + (f.sociedad_nombre || '') : ''))),
        h('span.rc-lin-art', h('span.rc-seg-desc', l.descripcion || ''), h('span.rc-seg-flecha', { 'aria-hidden': 'true' }, '→'), detalleSeguro(cat, f.sociedad_id, l)),
        h('span.rc-seg-cant.cifra', num(Number(l.cantidad) || 0, 3)),
        h('span.rc-lin-imp.cifra', money0(l.subtotal_crc)),
        puedeMarcar ? h('span.rc-lin-acc') : h('button.btn.chico', { type: 'button', onclick: () => abrirCola(f) }, 'Revisar'));
    });
    const btnRecibir = h('button.btn.primario.grande', { type: 'button', disabled: !nMarc }, nMarc ? 'Recibir ' + (nMarc === 1 ? 'la línea marcada' : 'las ' + nMarc + ' líneas marcadas') + ' · ' + money0(totMarc) : 'Marque las líneas que quiere recibir');
    btnRecibir.addEventListener('click', async () => {
      if (btnRecibir.disabled) return;
      btnRecibir.disabled = true;
      const grupos = [...est.sel.entries()];
      let i = 0;
      for (const [clave, set] of grupos) {
        i++; btnRecibir.textContent = 'Recibiendo ' + i + ' de ' + grupos.length + '…';
        const f = facs.find((x) => x.clave === clave);
        await new Promise((res) => { abrirFactura(ctx, clave, { previa: f, recibirSugeridas: true, soloLineas: new Set(set), alFin: res }).catch(res); });
      }
      est.sel.clear();
      if (vivo) { est.otraVieja = true; cargar(); }
    });
    return h('div.rc-lineas', barra, h('div.rc-lin-cab', h('span'), h('span'), h('span', 'Proveedor y factura'), h('span', 'Línea → artículo'), h('span.cifra', 'Cantidad'), h('span.cifra', 'Importe'), h('span')),
      h('div.rc-lin-filas', filas),
      hasta < todas.length ? h('button.btn.rc-pag', { type: 'button', onclick: () => { est.mostrarL += 120; pintar(); } }, 'Ver ' + Math.min(120, todas.length - hasta) + ' líneas más (quedan ' + (todas.length - hasta) + ')') : null,
      h('div.rc-sel-pie', btnRecibir));
  }
  // Lo que casi nunca es de inventario (ferretería, combustible, servicios) va al final
  const SIN_INVENTARIO = /ferreter|materiales|constru|combustible|gasolin|servicentro|estaci[oó]n de servicio|repuesto|el[eé]ctric|seguro|alquiler|internet|telecom|municipalidad/i;
  function agrupar(facs, infos) {
    const grupos = new Map();
    for (const f of facs) {
      const k = claveProv(f);
      if (!grupos.has(k)) grupos.set(k, { nombre: f.proveedor_nombre, facturas: [], lineas: 0 });
      const gr = grupos.get(k); gr.facturas.push(f); gr.lineas += infos.get(f.clave).n;
    }
    return [...grupos.values()].map((gr) => {
      const ls = gr.facturas.flatMap((f) => infos.get(f.clave).ls);
      gr.aparte = SIN_INVENTARIO.test(gr.nombre || '') || (ls.length > 0 && ls.filter((l) => l.sugerencia && l.sugerencia.no_inventario).length >= ls.length * 0.8);
      gr.facturas.sort((a, b) => String(b.llego || b.fecha).localeCompare(String(a.llego || a.fecha)));
      return gr;
    }).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
  }
  const pill = (nivel, n, uno, varios) => (n ? h('span.rc-pill.' + nivel, h('i', { 'aria-hidden': 'true' }), n + ' ' + (n === 1 ? uno : varios)) : null);

  // Una fila compacta por factura: documento, proveedor, líneas, semáforo, total y las acciones, todo en una sola línea (en celular baja a dos)
  // Cola de trabajo (16 nov 2026): al terminar una factura se abre sola la siguiente, en el orden en que se ven las filas; las ya trabajadas no vuelven
  const visitadas = new Set();
  function siguienteDe(clave) {
    visitadas.add(clave);
    const claves = [...lista.querySelectorAll('article.rc-fac[data-clave]:not(.rechazada)')].map((el) => el.dataset.clave);
    const i = Math.max(0, claves.indexOf(clave));
    const resto = claves.slice(i + 1).concat(claves.slice(0, i)).filter((c) => !visitadas.has(c) && (est.datos?.facturas || []).some((x) => x.clave === c && infoFactura(x).puede));
    if (!resto.length) return null;
    return { clave: resto[0], previa: est.datos.facturas.find((x) => x.clave === resto[0]), faltan: resto.length };
  }
  const abrirCola = (f) => { visitadas.clear(); return abrirFactura(ctx, f.clave, { previa: f, siguiente: siguienteDe }); };
  function fila(f, inf, conProveedor, conEmpresa) {
    const et = etapaDe(inf);
    const ec = f.estado_contable || {};
    const hoyLlego = f.llego && ymdCR(f.llego) === (est.datos.hoy || ctx.hoy);
    const cuando = hoyLlego ? 'hoy ' + horaCorta(f.llego) : dm(f.llego || f.fecha);
    const ver = () => abrirCola(f);
    const botones = [];
    if (!inf.puede) botones.push(h('button.btn', { type: 'button', onclick: ver }, 'Ver la factura'));
    else {
      if (inf.todasNoInv) botones.push(h('button.btn.primario', { type: 'button', onclick: () => pedirIgnorar(ctx, f, null, (r) => { quitarDeLista(f, r); }) }, 'Toda la factura no es de inventario'));
      else if (et.recibibles.length > 0) {
        const nR = et.recibibles.length, solo = new Set(et.recibibles.map((l) => l.linea));
        const rotulo = et.nivel === 'verde' ? (nR === 1 ? 'Recibir la línea verde' : 'Recibir las ' + nR + ' verdes') : (nR === 1 ? 'Recibir la ámbar segura' : 'Recibir las ' + nR + ' ámbar seguras');
        const bs = h('button.btn.primario', { type: 'button' }, rotulo);
        bs.addEventListener('click', async () => {
          if (bs.disabled) return;
          bs.disabled = true; bs.textContent = 'Recibiendo…';
          await new Promise((res) => { abrirFactura(ctx, f.clave, { previa: f, recibirSugeridas: true, soloLineas: solo, alFin: res }).catch(res); });
          if (bs.isConnected) { bs.disabled = false; bs.textContent = rotulo; }
        });
        botones.push(bs);
      }
      const porRevisar = inf.n - et.recibibles.length;
      botones.push(h('button.btn', { type: 'button', onclick: ver }, porRevisar > 0 && !inf.todasNoInv ? 'Revisar ' + plural(porRevisar, 'línea', 'líneas') : 'Ver la factura'));
    }
    return h('article.inv-fac.rc-fac' + (inf.puede ? '' : '.rechazada'), { 'data-clave': f.clave },
     h('div.rc-fac-fila',
      h('button.rc-fac-abrir', { type: 'button', onclick: ver, 'aria-label': 'Abrir la factura N.° ' + numFactura(f.consecutivo) + ' de ' + proveedorTxt(f.proveedor_nombre) },
        conProveedor ? h('strong.rc-fac-prov', proveedorTxt(f.proveedor_nombre)) : null,
        h('span.rc-fac-doc', 'N.° ' + numFactura(f.consecutivo) + ' · ' + cuando)),
      conEmpresa ? h('span.rc-fac-emp', empresaChip(f.sociedad_nombre, f.sociedad_codigo)) : null,
      h('span.rc-fac-estado', h('span.rc-fac-lineas', plural(inf.n, 'línea', 'líneas')), notasDeFactura(f.clave).length ? h('span.chip.espera', { title: 'Revise la nota antes de recibir: si anula la factura, no la reciba' }, 'Tiene una nota del proveedor por revisar') : null,
        inf.puede ? h('span.rc-pills', pill('verde', inf.niv.verde, 'verde', 'verdes'), pill('ambar', inf.niv.ambar, 'ámbar', 'ámbar'), pill('rojo', inf.niv.rojo, 'roja', 'rojas')) : h('span.chip.mal.rc-fac-rech', ec.texto || 'Rechazada, no entra')),
      h('span.rc-fac-total.cifra', { title: 'Total con IVA' }, money0(f.total)),
      h('div.rc-fac-acc', botones)),
     listaEtapa(inf, et));
  }
  // Lo que toca decidir ahora, a la vista: solo la etapa actual de la factura (verdes, luego ámbar, luego rojas), cada línea con su artículo y cantidad
  function listaEtapa(inf, et) {
    if (!inf.puede || inf.todasNoInv || !et.nivel) return null;
    const rot = { verde: 'Verdes', ambar: 'Ámbar', rojo: 'Rojas' }[et.nivel];
    const resto = inf.ls.length - et.ls.length;
    return h('div.rc-etapa',
      h('p.rc-etapa-tit', h('i.rc-lin-punto.' + et.nivel, { 'aria-hidden': 'true' }), h('strong', rot + ' (' + et.ls.length + ')'), resto && est.estado === 'todas' ? h('span.tenue', ' · después ' + (et.nivel === 'verde' ? 'siguen las ámbar y rojas' : 'siguen las rojas') + ' (' + resto + ')') : null),
      h('ul.rc-seguras', ...et.ls.map((l) => {
        const sg = l.sugerencia || {};
        const destino = sg.articulo ? limpiaNombre(sg.articulo) : (sg.categoria ? 'rubro «' + sg.categoria + '»' : 'sin artículo');
        return h('li', h('span.rc-seg-desc', l.descripcion || ('Línea ' + l.linea)), h('span.rc-seg-flecha', { 'aria-hidden': 'true' }, '→'), detalleSeguro(cat, inf.f?.sociedad_id, l), h('span.rc-seg-cant.cifra', num(Number(l.cantidad) || 0, 3)));
      })));
  }
  // La factura entera quedó «No es de inventario»: sale de la lista y deja un aviso con «Deshacer»
  function quitarDeLista(f, r) {
    const banda = h('div.inv-deshecho', h('p', h('strong', proveedorTxt(f.proveedor_nombre) + ', factura N.° ' + numFactura(f.consecutivo) + ': '), plural((r.ignoradas || []).length, 'línea quedó', 'líneas quedaron') + ' como «No es de inventario».'));
    const zona = h('div');
    const { boton } = botonSeguro('Deshacer', '', { zona, ocupado: 'Deshaciendo…',
      hacer: (idem) => inv.deshacerIgnorar(f.clave, null, idem),
      alTerminar: (x) => { poner(banda, h('p', 'Listo: ' + plural((x.reabiertas || []).length, 'línea volvió', 'líneas volvieron') + ' a «Por recibir».')); setTimeout(() => banda.remove(), 6000); } });
    banda.append(boton, zona);
    deshechos.prepend(banda);
    boton.focus({ preventScroll: true });
  }
  pintarEmpresas();
  await cargar();
  enfocar(lista.closest('.modal-cuerpo') || lista);
}
// La razón social, en pequeño, cuando el proveedor trae nombre comercial
const razonTxt = (n) => { const r = proveedorPartes(n).razon; return r ? h('small.inv-razon', r) : null; };

/* ---------- «No es de inventario» (varias líneas o toda la factura, con motivo) ---------- */
// lineas = null: todas las pendientes de la factura. alTerminar(r) recibe la respuesta de fx_inv_ignorar.
export function pedirIgnorar(ctx, f, lineas, alTerminar) {
  const motivo = h('input.campo', { type: 'text', maxlength: 200, 'aria-label': 'Motivo (opcional)', placeholder: 'Por ejemplo: es un repuesto de ferretería' });
  const rapidos = ['Ferretería o mantenimiento', 'Seguro o servicio', 'Alquiler o renting', 'Ya entró a mano'].map((t) => h('button.btn.chico.inv-rapido', { type: 'button', onclick: () => { motivo.value = t; motivo.focus(); } }, t));
  const recordar = h('input', { type: 'checkbox', checked: true });
  const zona = h('div');
  const ok = h('button.btn.primario', { type: 'button' }, lineas ? 'Sí, no es de inventario' : 'Sí, toda la factura');
  const acc = accionSegura({ boton: ok, zona, ocupado: 'Guardando…',
    hacer: (idem) => {
      const m = motivo.value.trim().replace(/\s+/g, ' ');
      if (m && m.length < 3) throw new Error('El motivo tiene que tener al menos 3 letras, o déjelo vacío.');
      return inv.ignorar(f.clave, lineas, m || null, recordar.checked, idem);
    },
    alTerminar: (r, { repetida }) => {
      d.cerrar();
      const n = (r.ignoradas || []).length, om = r.omitidas || [];
      toastOk((n ? plural(n, 'línea quedó', 'líneas quedaron') + ' como «No es de inventario».' : 'No había líneas pendientes que marcar.') + (om.length ? ' ' + plural(om.length, 'línea no se tocó', 'líneas no se tocaron') + ' (' + [...new Set(om.map((o) => o.razon))].join(', ') + ').' : '') + repetidaTxt(repetida));
      alTerminar?.(r);
    } });
  ok.addEventListener('click', () => acc.ejecutar());
  const que = lineas ? (lineas.length === 1 ? 'la línea ' + lineas[0] : plural(lineas.length, 'línea', 'líneas')) : 'todas las líneas pendientes';
  const d = dialogo({ titulo: 'No es de inventario', ancho: 560, contenido: [
    h('p', `¿Marcar ${que} de la factura N.° ${numFactura(f.consecutivo)} de ${proveedorTxt(f.proveedor_nombre)} como «No es de inventario»? No entra a la bodega. Se puede deshacer después.`),
    h('label.etq', 'Motivo (opcional)', motivo), h('div.inv-rapidos', rapidos),
    h('label.inv-casilla', recordar, h('span', 'Recordarlo: la próxima factura de este proveedor con lo mismo saldrá sugerida como «No es de inventario»')),
    lineas ? null : h('p.tenue.inv-chico', 'Las líneas que ya se recibieron no cambian.'),
    zona], botones: [{ texto: 'No, volver', onclick: (c) => c() }] });
  d.el.querySelector('.modal-pie').append(ok);
}

/* =====================================================================================================================
   Ventana de una factura: recibir sus líneas
   ===================================================================================================================== */
// 4 dic 2026 (orden de Emil): cuadre de la factura a la vista. El monto completo de la factura (XML y PDF) contra lo que entra al inventario, lo que se marcó «No es de inventario» y lo que falta recibir.
export function panelCuadre(c, extra = null) {
  if (!c || c.xml_total == null) return null;
  const fila = (txt, monto, nota, tono) => h('li', h('span', txt, nota ? h('small.tenue', ' · ' + nota) : null), h('strong.cifra' + (tono ? '.' + tono : ''), monto));
  const xmlOk = c.cuadra_xml !== false, entraOk = c.cuadra_entrada !== false, pdf = c.pdf?.estado;
  const todoOk = xmlOk && entraOk && pdf !== 'no_encontrado';
  const dif = Math.round((Number(c.recibidas_entrado || 0) - Number(c.recibidas_neto || 0)) * 100) / 100;
  const filas = [
    fila('Total de la factura según el XML', money(c.xml_total), 'neto ' + money(c.xml_neto) + ' + IVA ' + money(c.xml_iva)),
    fila('Suma de las líneas de la factura', money(c.lineas_total), xmlOk ? 'cuadra con el XML' : 'NO cuadra con el XML: diferencia ' + money(Math.abs(c.dif_lineas_xml || 0)), xmlOk ? 'ok' : 'mal'),
  ];
  if (Number(c.recibidas_n) > 0) filas.push(fila('Entra al inventario (sin IVA)', money(c.recibidas_entrado), (Number(c.recibidas_n) === 1 ? '1 línea' : c.recibidas_n + ' líneas') + (entraOk ? ', igual al neto de la factura' : ': la factura dice ' + money(c.recibidas_neto) + ' (hay ' + money(Math.abs(dif)) + (dif < 0 ? ' menos' : ' más') + ')'), entraOk ? 'ok' : 'mal'));
  if (Number(c.ignoradas_n) > 0) filas.push(fila('Marcado «No es de inventario» (sin IVA)', money(c.ignoradas_neto), c.ignoradas_n === 1 ? '1 línea' : c.ignoradas_n + ' líneas'));
  if (Number(c.pendientes_n) > 0) filas.push(fila('Falta recibir (sin IVA)', money(c.pendientes_neto), c.pendientes_n === 1 ? '1 línea' : c.pendientes_n + ' líneas'));
  filas.push(h('li', h('span', 'Total del PDF'), h('strong' + (pdf === 'coincide' ? '.ok' : pdf === 'no_encontrado' ? '.mal' : '.tenue'), pdf === 'coincide' ? 'Coincide con el XML' : pdf === 'no_encontrado' ? 'No se encontró ese total en el PDF: revíselo' : 'Esta factura no trae PDF con texto')));
  // 15 dic 2026 (orden de Emil): si todo cuadra, el cuadre es una sola línea («Todo cuadra») y el detalle queda cerrado detrás de «Ver el detalle»; si algo no cuadra, se muestra abierto.
  // Con `extra` (una función que devuelve la lectura de cada línea) el detalle se llama «Ver cómo leí la factura» y trae también esa lectura; se arma al abrirlo para que refleje lo último.
  const lectura = extra ? h('div.rc-leyo') : null;
  const alAbrir = (det) => { if (extra) det.addEventListener('toggle', () => { if (det.open) poner(lectura, extra()); }); return det; };
  const cab = h('h3', 'Cuadre de la factura', h('span.rc-cuadre-est' + (todoOk ? '.ok' : '.mal'), todoOk ? 'Todo cuadra' : 'Revise'));
  if (!todoOk) return h('section.rc-cuadre', { 'aria-label': 'Cuadre de la factura' }, cab, h('ul', filas),
    extra ? alAbrir(h('details.rc-leyo-det', h('summary', 'Ver cómo leí la factura'), lectura)) : null);
  return h('section.rc-cuadre.rc-cuadre-linea', { 'aria-label': 'Cuadre de la factura' },
    alAbrir(h('details', h('summary', h('span.rc-cuadre-tit', 'Cuadre de la factura'), h('span.rc-cuadre-est.ok', 'Todo cuadra'), h('span.rc-cuadre-ver', extra ? 'Ver cómo leí la factura' : 'Ver el detalle')), h('ul', filas), lectura)));
}

export async function abrirFactura(ctx, clave, { previa = null, recibirSugeridas = false, soloLineas = null, alRecibir = null, alFin = null, siguiente = null } = {}) {
  await cargarCssPantallas();
  let autoRecibir = recibirSugeridas;
  let silencioso = recibirSugeridas; // «Recibir las N líneas seguras» desde la lista: no se abre la ventana salvo que algo necesite revisarse
  const cat = ctx.cat;
  const banda = bandaCostoPrecio(cat);
  let vivo = true;
  let vent = null, pendInicial = null, avanzado = false; // cola: al quedar sin líneas por recibir se abre sola la factura siguiente de la lista (16 nov 2026)
  const cuerpo = h('div.inv-factura.rc-factura', cargando('Cargando la factura…'));
  const resultado = h('div.inv-resultado', { 'aria-live': 'polite' });
  const mostrar = () => { if (!silencioso) return; silencioso = false; vent = ventana({ titulo: 'Factura de proveedor', volver: 'Por recibir', contenido: [resultado, cuerpo], alCerrar: () => { vivo = false; } }); vent.el.classList.add('rc-vent'); };
  if (!silencioso) { silencioso = true; mostrar(); }
  const recordados = new Map(); // línea -> sugerencia que trajo la lista (por si la consulta de la factura no la repite)
  (previa?.lineas || []).forEach((l) => recordados.set(l.linea, l.sugerencia));
  let articulos = [];
  let iaPorLinea = new Map(); // línea -> propuesta de la IA (solo administración)
  const recordar = h('input', { type: 'checkbox', checked: true });
  // Lo que la persona ya llenó en cada línea pendiente (y si la fila está abierta): se conserva cuando la ventana se vuelve a pintar
  const memoria = new Map();
  const cordura = new Map(); // línea -> { pideFijo, alertas }: la prueba de cordura y las líneas hermanas que ya pidieron una respuesta

  async function cargar(primera = false) {
    let d;
    try { [d, articulos] = await Promise.all([inv.factura(clave), ctx.articulos.lista()]); }
    catch (e) {
      if (!vivo) return;
      if (autoRecibir && silencioso) { autoRecibir = false; silencioso = false; vivo = false; toastMal('No se pudo abrir la factura para recibirla: ' + ((e && e.message) || 'intente de nuevo') + ' Toque «Revisar» o «Ver la factura» para intentarlo de nuevo.'); alFin?.(); return; }
      poner(cuerpo, falla(e, () => { poner(cuerpo, cargando()); cargar(primera); }, 'No se pudo abrir la factura')); return;
    }
    if (!vivo) return;
    if (ctx.esAdmin) { const ia = await inv.iaPropuestas(clave).catch(() => []); iaPorLinea = new Map((ia || []).map((x) => [x.linea, x])); }
    if (!vivo) return;
    pintar(d);
    if (primera) enfocar(cuerpo);
  }

  // Cola de trabajo: terminada una factura, la persona no vuelve a la lista: se abre la siguiente (mismo orden que ve en la lista) o se cierra si ya no hay más
  function avanzar(f) {
    const sig = siguiente(clave), quien = proveedorTxt(f.proveedor_nombre);
    setTimeout(() => {
      if (!vivo) return;
      const fondo = vent?.el?.parentElement;
      if (!sig) { toastOk('Factura de ' + quien + ' completa. No quedan más facturas por recibir en la lista.'); fondo?._cerrar?.(); return; }
      toastOk('Factura de ' + quien + ' completa. Sigue ' + proveedorTxt(sig.previa.proveedor_nombre) + ', N.° ' + numFactura(sig.previa.consecutivo) + ' (' + (sig.faltan === 1 ? 'es la última' : 'quedan ' + sig.faltan) + ').');
      vivo = false; fondo?._cerrar?.();
      abrirFactura(ctx, sig.clave, { previa: sig.previa, siguiente, alRecibir, alFin });
    }, 700);
  }

  // Lo que entró, en palabras; el detalle va plegado para que no empuje lo importante
  function mostrarResultado(r, repetida) {
    const rec = r.recibidas || [];
    poner(resultado, aviso('ok',
      h('p', h('strong', rec.length === 1 ? 'Se recibió 1 línea.' : 'Se recibieron ' + rec.length + ' líneas.'), repetidaTxt(repetida)),
      rec.length ? h('details.rc-res-det', h('summary', 'Ver qué entró'),
        h('ul.inv-res-lista', rec.map((x) => h('li', `Línea ${x.linea}: ${limpiaNombre(x.articulo)}, ${cantR(x.cantidad, x.unidad)} a ${x.ubicacion}` + '' + (x.unidad === 'colon' ? '' : `, ${costoTxt(x.costo_unitario)} por ${unidadTxt(x.unidad, 1)}`) + ` (${money(x.valor)} sin IVA). Empresa de origen: ${x.sociedad_origen_nombre || 'sin dato'}.`)))) : null,
      ...(r.avisos || []).map((t) => h('p.inv-res-aviso', t))));
    resultado.scrollIntoView({ block: 'nearest' });
  }

  function pintar(d) {
    const f = d.factura || {}, ec = f.estado_contable || {};
    const scroller = cuerpo.closest('.modal-cuerpo'), yAntes = scroller ? scroller.scrollTop : 0;
    const puede = f.puede_recibir !== false;
    const lineas = d.lineas || [];
    const pend = lineas.filter((l) => l.estado === 'pendiente');
    const otras = lineas.filter((l) => l.estado !== 'pendiente');
    const formas = [];
    // Línea hermana (15 dic 2026): otra línea de la misma factura con la misma descripción base o el mismo precio por unidad de factura; se compara su conversión (la de ahora si está por recibir, la recibida si ya se recibió)
    const hermanasDe = (l0, a0 = null) => { // a0: artículo de la línea; si ambas líneas ya tienen artículo, la hermana debe ser el mismo artículo (mismo precio o nombre pero otro producto no es hermana)
      const base = baseDescripcion(l0.descripcion), pu = Number(l0.costo_unitario_factura);
      return lineas.filter((x) => x.linea !== l0.linea && x.estado !== 'ignorada' && Number(x.cantidad) > 0
          && ((base && baseDescripcion(x.descripcion) === base) || (pu > 0 && Math.abs(Number(x.costo_unitario_factura) - pu) <= pu * 0.0005)))
        .map((x) => { const fm = formas.find((y) => y.linea === x.linea); return { linea: x.linea, recibida: x.estado === 'recibida', art: fm ? fm.articuloId() : (x.recepcion && x.recepcion.articulo_id) || (x.sugerencia && x.sugerencia.articulo_id) || null, factor: fm ? fm.factorActual() : x.estado === 'recibida' && x.recepcion ? Number(x.recepcion.factor) : NaN }; })
        .filter((x) => Number.isFinite(x.factor) && x.factor > 0 && !(a0 && x.art && a0 !== x.art));
    };
    pend.forEach((l) => formas.push(formaLinea(f, l, puede, hermanasDe)));
    formas.filter((x) => x.marcarHermanas()).forEach((x) => x.repintar()); // primero se marcan todas, después se repintan las que cambiaron
    const zonaRecibir = h('div.rc-zona');
    const btnRecibir = h('button.btn.primario.grande.rc-aceptar', { type: 'button' }, 'Recibir las listas');
    // «Listas» = las seguras que se muestran como fila compacta (15 dic 2026). Una línea que ya se mostró como pregunta sigue siendo pregunta: se recibe con su propio botón.
    const seguras = () => formas.filter((x) => x.segura() && x.enLista() && (!soloLineas || soloLineas.has(x.linea)));
    const textoListas = h('p.rc-listas-txt');
    const tarjetaListas = h('div.rc-listas-barra', textoListas, btnRecibir);
    const caja = h('div.rc-lineas-lista', { role: 'list' });
    let ordenPrevio = '';
    const pintarBarra = () => {
      const n = seguras().length;
      rotular(btnRecibir, n === 1 ? 'Recibir la lista' : 'Recibir las ' + n + ' listas'); btnRecibir.hidden = !n; tarjetaListas.hidden = !n;
      poner(textoListas, h('strong', n === 1 ? '1 lista' : n + ' listas'), ' (las entendí bien y no piden nada)');
      // Primero lo que hay que decidir, después lo que ya está listo; solo se reordena si una línea cambió de grupo
      const orden = formas.map((x) => x.enLista() ? 'L' : 'P').join('');
      if (puede && orden !== ordenPrevio) { ordenPrevio = orden; caja.replaceChildren(...formas.filter((x) => !x.enLista()).map((x) => x.el), ...formas.filter((x) => x.enLista()).map((x) => x.el)); }
    };
    formas.forEach((x) => x.alCambiar(pintarBarra));
    formas.forEach((x) => x.alCambiar(() => formas.forEach((y) => { if (y !== x) y.revisarHermanas(); })));
    // Lo que se ve en «Ver cómo leí la factura»: la lectura de cada línea (factura, PDF, razón y sugerencia), armada al abrirlo
    const lecturaLineas = () => h('div', h('p.tenue.inv-chico', 'Así leí cada línea por recibir: lo que dice la factura, lo que dice el PDF y por qué la dejé lista o con duda.'), h('ul.rc-leyo-lista', formas.map((x) => x.leyo())));
    // Un solo botón para las seguras: sin abrir cada línea y sin confirmar de nuevo. Una clave por intención (reintentar no duplica).
    const accRecibir = accionSegura({ boton: btnRecibir, zona: zonaRecibir, ocupado: 'Recibiendo…',
      hacer: async (idem) => {
        await Promise.all(formas.map((x) => x.referencias())); // la prueba de cordura necesita el precio de venta antes de decidir qué está lista
        const sel0 = seguras();
        if (!sel0.length) throw new Error('Ninguna línea está lista para aceptarse sola. Revise las que dicen «Revisar».');
        for (const x of sel0) await x.preparar();
        const faltan = sel0.filter((x) => !x.tieneArticulo());
        if (faltan.length) { faltan[0].enfocarProblema(); throw new Error(faltan[0].problema() || 'No se pudo preparar una de las líneas seguras.'); }
        const mal = sel0.find((x) => x.problema());
        if (mal) { mal.enfocarProblema(); throw new Error(mal.problema()); }
        const infos = sel0.map((x) => x.aliasInfo()), r = await inv.recibir(sel0.map((x) => ({ ...x.datos(), recordar: recordar.checked })), idem);
        await guardarAliases(ctx, f, infos.map((i) => i && { ...i, recordar: recordar.checked }));
        return r;
      },
      alFallar: (e) => { if (silencioso) { silencioso = false; vivo = false; toastMal('No se pudo recibir la factura de ' + proveedorTxt(f.proveedor_nombre) + ': ' + ((e && e.message) || 'intente de nuevo') + ' Toque «Revisar» en esa factura para verla.'); } },
      alTerminar: async (r, { repetida }) => {
        const rec = r.recibidas || [];
        if (silencioso) { silencioso = false; vivo = false; ctx.articulos.olvidar(); toastOk((rec.length === 1 ? 'Se recibió 1 línea' : 'Se recibieron ' + rec.length + ' líneas') + ' de ' + proveedorTxt(f.proveedor_nombre) + '.' + repetidaTxt(repetida)); alRecibir?.(); return; }
        mostrarResultado(r, repetida);
        ctx.articulos.olvidar();
        await cargar();
      } });
    btnRecibir.addEventListener('click', () => accRecibir.ejecutar());
    const ignorarToda = h('button.btn.rc-toda-no', { type: 'button', onclick: () => pedirIgnorar(ctx, f, null, () => cargar()) }, 'Toda la factura no es de inventario');
    const contableAqui = f.sociedad_id && f.sociedad_id === ctx.app.socId;
    // Si algo no cuadra se ve arriba (abierto); si todo cuadra es una sola línea al final
    const cuadrePanel = panelCuadre(f.cuadre, pend.length && puede ? lecturaLineas : null);
    const cuadreArriba = !!cuadrePanel && !cuadrePanel.classList.contains('rc-cuadre-linea');

    poner(cuerpo,
      h('header.inv-fac-detalle-cab.rc-cab',
        h('div.rc-cab-prov', h('h2', proveedorTxt(f.proveedor_nombre)), razonTxt(f.proveedor_nombre),
          h('p.tenue', tipoDocTxt(f.tipo) + ' N.° ' + numFactura(f.consecutivo) + ' · emitida ' + diaTxt(f.fecha) + ' · cédula ' + (f.proveedor_cedula || 'sin dato'))),
        h('div.rc-cab-datos', h('div.inv-fac-emp', h('small', 'A nombre de'), empresaChip(f.sociedad_nombre, f.sociedad_codigo)),
          h('div.inv-fac-estado', chipContable(ec), h('span.inv-fac-total.cifra', 'Total con IVA ' + money(f.total)), f.moneda && f.moneda !== 'CRC' ? h('span.tenue', 'Factura en ' + f.moneda + ', tipo de cambio ' + num(f.tipo_cambio, 2)) : null),
          contableAqui
            ? h('button.btn.chico', { type: 'button', onclick: () => ctx.app.ir('contabilidad', { clave: f.clave, buscar: numFactura(f.consecutivo) }) }, 'Ir a Contabilidad')
            : h('small.tenue', 'Es de ' + (f.sociedad_nombre || 'la otra empresa') + ': en Contable se responde desde una sesión de esa empresa.'))),
      cuadreArriba ? cuadrePanel : null,
      !puede ? aviso('mal', h('p', h('strong', (ec.texto || 'Rechazada, no entra') + '. '), 'No se puede recibir al inventario. ' + (ec.estado === 'rechazada_por_hacienda' ? 'Espere la factura que la reemplace.' : 'Si la mercadería no se quedó, márquela «No es de inventario».')),
          // Lo mismo que le dice Contable antes de rechazar (m_recepcion.js): rechazar no mueve la bodega
          lineas.some((l) => l.estado === 'recibida') ? h('p', 'Lo que ya se recibió sigue en la bodega: rechazar la factura en Contable no lo saca. Para corregirlo, use «Deshacer la recepción» en cada línea (solo una persona administradora, y solo si ese lote todavía no se ha tocado) o registre una salida como «Devolución a proveedor», en «Salidas y mermas».') : null)
        : (f.aviso || ec.aviso) ? aviso('espera', h('p', f.aviso || ec.aviso)) : null,
      pend.length && (d.notas_proveedor || []).some((n) => n.estado === 'por_revisar')
        ? aviso('espera', h('p', h('strong', 'Esta factura tiene una nota del proveedor por revisar: '), d.notas_proveedor.filter((n) => n.estado === 'por_revisar').map((n) => tipoDocTxt(n.tipo) + ' N.° ' + numFactura(n.consecutivo) + ' del ' + dma(n.fecha)).join('; ') + '. Revísela antes de recibir: si anula la factura, no la reciba. Si la anula y ya no hace falta, márquela «No es de inventario».'),
            h('button.btn.chico', { type: 'button', onclick: () => ctx.abrir('notas') }, 'Abrir Notas de proveedor')) : null,
      pend.length ? h('section.inv-grupo.rc-lineas', h('h3', 'Líneas por recibir', h('span.inv-cuenta', String(pend.length))),
        puede ? h('p.tenue.rc-intro', 'Lo que ya entendí bien no pide nada. En cada duda, escoja la respuesta que corresponde y reciba.') : null,
        puede ? tarjetaListas : null,
        zonaRecibir,
        puede ? caja : h('div.rc-tabla', { role: 'list' }, formas.map((x) => x.el)),
        h('div.rc-pie', puede ? h('label.inv-casilla.rc-recordar', recordar, h('span', 'Recordar estas decisiones para este proveedor')) : null, ignorarToda))
        : aviso('ok', h('p', 'Esta factura ya no tiene líneas por recibir.')),
      otras.length ? h('details.rc-decididas', { open: !pend.length }, h('summary', plural(otras.length, 'línea ya decidida', 'líneas ya decididas')), h('div.inv-lineas', otras.map((l) => lineaDecidida(f, l)))) : null,
      cuadreArriba ? null : cuadrePanel,
      (d.notas_proveedor || []).length ? h('section.inv-grupo', h('h3', 'Notas del proveedor sobre esta factura'),
        h('ul.inv-datos-lista', d.notas_proveedor.map((n) => h('li', h('span', tipoDocTxt(n.tipo) + ' N.° ' + numFactura(n.consecutivo) + ' del ' + dma(n.fecha)), h('strong', ({ por_revisar: 'Por revisar', devuelta: 'Mercadería devuelta', ignorada: 'No afecta el inventario' })[n.estado] || n.estado || '')))),
        h('button.btn', { type: 'button', onclick: () => ctx.abrir('notas') }, 'Abrir Notas de proveedor')) : null);
    pintarBarra();
    if (pendInicial == null) pendInicial = pend.length;
    else if (siguiente && puede && !pend.length && pendInicial > 0 && !avanzado && vivo && !autoRecibir) { avanzado = true; avanzar(f); }
    if (scroller && yAntes && cuerpo.isConnected) scroller.scrollTop = yAntes;
    // «Recibir las N líneas seguras» desde la lista: se aceptan las verdes y la comida preparada o suministros con rubro; si algo falla se avisa y la factura se puede abrir con «Revisar»
    if (autoRecibir && !puede) { autoRecibir = false; if (silencioso) { silencioso = false; vivo = false; toastMal('La factura de ' + proveedorTxt(f.proveedor_nombre) + ' no se puede recibir ahora.'); } alFin?.(); }
    if (autoRecibir && puede) {
      autoRecibir = false;
      (async () => {
        try {
          await Promise.all(formas.map((x) => x.referencias()));
          if (!seguras().length) { if (silencioso) { silencioso = false; vivo = false; toastMal('No se recibió la factura de ' + proveedorTxt(f.proveedor_nombre) + ': ninguna línea está lista para aceptarse sola (los unitarios y lo dudoso se deciden uno a uno). Toque «Revisar» en esa factura.'); } return; }
          const r = await accRecibir.ejecutar();
          if (r == null && silencioso) mostrar(); // no se pudo confirmar (red): se abre la ventana para que se vea el «Reintentar»
        } finally { alFin?.(); }
      })();
    }
  }

  // «No es de inventario» de UNA línea: un solo toque, sin ventana de confirmación; queda en «Líneas ya decididas» con su «Deshacer»
  function botonIgnorar(f, l, clase, zona) {
    return botonSeguro('No es de inventario', clase, { zona, ocupado: 'Guardando…',
      hacer: (idem) => inv.ignorar(f.clave, [l.linea], null, recordar.checked, idem),
      alTerminar: (r, { repetida }) => { toastOk('Línea ' + l.linea + ': no es de inventario. Si fue un error, use «Deshacer» en «Líneas ya decididas».' + repetidaTxt(repetida)); return cargar(); } });
  }

  /* ---------- Una línea pendiente: una fila; si hay algo que revisar se abre en la misma fila ---------- */
  // Descripción de la línea tal como viene en la factura (filas bloqueadas)
  const descLinea = (l) => h('div.inv-linea-desc', h('strong', 'Línea ' + l.linea + ': ' + l.descripcion),
    h('small', 'En la factura: ' + num(l.cantidad, 3) + ' ' + uFac(l) + (unidadReal(l.cantidad, l.unidad).corregida ? ' (la factura dice «' + unidadReal(l.cantidad, l.unidad).original + '», pero por los decimales es peso)' : '') + ' a ' + costoTxt(l.costo_unitario_factura) + ' cada una, sin IVA · subtotal ' + money(l.subtotal_crc) + ' sin IVA' + (l.tarifa_iva != null ? ' · IVA ' + num(l.tarifa_iva, 2) + '%' : '')),
    l.cabys ? h('small', 'CABYS ' + l.cabys + (l.cabys_descripcion ? ': ' + l.cabys_descripcion : '')) : null);
  function formaLinea(f, l, puede, hermanasDe = () => []) {
    // Factura rechazada: la línea solo se lee; lo único que se puede hacer es marcarla «No es de inventario»
    if (!puede) {
      const zonaB = h('div.rc-zona');
      const { boton } = botonIgnorar(f, l, '', zonaB);
      const el = h('article.inv-linea.rc-lin.bloqueada', { 'data-linea': l.linea, role: 'listitem' }, h('div.rc-fila.rc-fila-simple', h('div.rc-c-leido', descLinea(l)), h('div.rc-c-acc', boton)), zonaB);
      return { el, semaforo: () => ({ nivel: 'rojo' }), verde: () => false, segura: () => false, sugerida: () => false, porColones: () => false, tieneArticulo: () => false, preparar: async () => false, alCambiar() {}, enLista: () => false, leyo: () => h('li'), problema: () => '', enfocarProblema() {}, datos: () => null, aliasInfo: () => null };
    }
    const sug = l.sugerencia || recordados.get(l.linea) || {};
    // Lo que dice el PDF de la factura (decisión de Emil: el PDF manda para leer unidades por paquete y precio unitario; el XML manda para lo fiscal). Lo calcula la base: fact.inv_pdf_leer.
    const pdf = l.pdf && l.pdf.estado ? l.pdf : null;
    const pdfOk = !!pdf && pdf.estado === 'confirmado' && Number(pdf.factor) > 0;
    // Lectura del empaque por Claude (fact.inv_pdf_ia_cache). Solo PROPONE: con confianza alta y una cita del PDF puede ser el valor de partida; si no, es una pregunta con respuestas calculadas.
    const pdfLect = pdf ? (pdf.estado_lectura || pdf.estado) : ''; // 'leida' (el PDF trae la línea pero no informa el empaque) o 'sin_leer'; 'estado' sigue siendo el del lector de la línea
    const iae = l.ia_empaque && Number(l.ia_empaque.factor) > 0 ? l.ia_empaque : null;
    const iaAlta = !!iae && iae.confianza === 'alta' && iae.evidencia_en_pdf === true && String(iae.evidencia || '').length > 5; // «lista» solo con confianza alta Y una cita que de verdad está en el PDF
    const iaTexto = (f) => 'Claude lee el empaque y propone ' + num(iae.factor, 6) + ' (confianza ' + iae.confianza + '): «' + String(iae.evidencia || 'sin cita').slice(0, 140) + '». Aquí hay ' + num(f, 6) + '.';
    const avisarCambio = [];
    const cambio = () => avisarCambio.forEach((fn) => fn());
    let art = sug.articulo_id ? articulos.find((a) => a.id === sug.articulo_id) || (sug.articulo ? { id: sug.articulo_id, nombre: sug.articulo, unidad: sug.unidad, categoria_id: sug.categoria_id } : null) : null;
    let cantidadTocada = false;
    const enColones = () => !!art && art.unidad === 'colon';
    const valorLinea = () => Math.round(Number(l.subtotal_crc) * 100) / 100; // lo que cuesta la línea sin IVA, en colones
    const pres = leerPresentacion(l.descripcion, uFac(l));
    const nombreBonito = pres.nombre.replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()); // «Sunfrut ora» -> «Sunfrut Ora»
    const nombreArt = h('strong.inv-art-nombre');
    const btnArt = h('button.btn', { type: 'button', onclick: () => escogerArticulo() }, 'Escoger artículo');
    // Rubro (de él salen la categoría, dónde se guarda y cuánto dura). El select vive fuera de la pantalla como modelo; lo que se ve es el buscador de rubros.
    const rubro = h('select.campo', { 'aria-label': 'Rubro de la línea ' + l.linea }, h('option', { value: '' }, 'Escoja el rubro…'),
      ...(cat.categorias || []).filter((c) => c.activo !== false).map((c) => h('option', { value: c.id }, c.nombre)));
    rubro.value = (art && art.categoria_id) || sug.categoria_id || '';
    const nombreNuevo = h('input.campo', { type: 'text', maxlength: 120, autocomplete: 'off', 'aria-label': 'Nombre del artículo de la línea ' + l.linea, value: (sug.articulo || l.descripcion || '').slice(0, 120) });
    const pintarBolsa = () => { const c = (cat.categorias || []).find((x) => x.id === rubro.value); filaNombre.hidden = !!art || !c || c.grupo !== 'unitario'; el.classList.toggle('por-valor', !!c && c.grupo !== 'unitario'); };
    rubro.addEventListener('change', () => { errorRubro.textContent = ''; pintarProducto(); if (art && art.categoria_id !== rubro.value) { art = null; pintarArticulo(true); cambio(); } pintarBolsa(); pintarBotones(); pintarSem(); });
    const filaNombre = h('label.etq.inv-c-nombre.rc-f-ancho', h('span', 'Nombre interno del artículo (sale de la factura; cámbielo solo si hace falta)'), nombreNuevo);
    const errorRubro = h('small.inv-eco.mal', { role: 'alert' });
    const factor = h('input.campo.inv-num', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Cuántas unidades del artículo trae cada unidad de la factura' });
    const factorEco = h('small.inv-eco');
    let notaAuto = ''; // explicación de por qué la conversión arrancó en 1 aunque el nombre diga otra cosa
    const avisoConv = h('p.inv-costo-aviso', { role: 'status', hidden: true }); // sentido comercial: ¿el costo por unidad que sale de esta conversión es creíble?
    const cantidad = campoCantidad({ etiqueta: 'Cantidad que entra', unidad: art?.unidad || '', alCambiar: () => { cantidadTocada = true; pintarCosto(); cambio(); } });
    const ubic = selectUbicacion(cat, { etiqueta: 'Dónde se guarda', alCambiar: () => { pintarSem(); cambio(); } });
    let venceEditada = false; // solo si una persona escribe la fecha se manda; si no, la base aplica la misma regla desde la fecha de la factura
    const vence = h('input.campo', { type: 'date', 'aria-label': 'Fecha de vencimiento', oninput: () => { venceEditada = true; pintarVence(); } });
    const venceEco = h('small.inv-eco');
    const noVence = h('input', { type: 'checkbox', onchange: () => { vence.disabled = noVence.checked; pintarVence(); } });
    const pintarVence = () => { venceEco.className = 'inv-eco'; if (noVence.checked) venceEco.textContent = 'No vence.'; else if (!vence.value) { venceEco.textContent = 'Escriba la fecha o marque «No vence».'; venceEco.className = 'inv-eco mal'; } else if (vence.value < ctx.hoy && venceEditada) { venceEco.textContent = 'La fecha no puede ser anterior a hoy.'; venceEco.className = 'inv-eco mal'; } else if (vence.value < ctx.hoy) { const cc = art && (cat.categorias || []).find((x) => x.id === art.categoria_id); venceEco.textContent = (!cc || cc.salida_automatica !== false) ? 'Por la fecha de la factura ya cumplió sus días: al recibirla entra y sale como consumo automático.' : 'Por la fecha de la factura ya venció.'; } else venceEco.textContent = 'Vence el ' + diaTxt(vence.value) + '.'; };
    const costoTxtEl = h('span.inv-costo');
    const costoAviso = h('p.inv-costo-aviso', { role: 'status', hidden: true });
    const relEl = h('p.inv-costo-rel', { role: 'status', hidden: true }); // la relación entre lo que cuesta y lo que se vende, cuando el artículo está emparentado con un producto del menú
    const refCosto = new Map(), refProm = new Map();
    const costoInput = h('input.campo.inv-num', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Costo sin IVA por unidad del artículo' });
    const costoDet = h('details.inv-corregir', h('summary', 'Corregir el costo'), h('label.etq', 'Costo sin IVA por unidad del artículo (₡)', costoInput, h('small', 'Solo si el costo de la factura no es el correcto. Déjelo vacío para usar el de la factura.')));
    const zona = h('div.rc-zona');
    // Dos decisiones por línea, las dos ya sugeridas: el rubro (por CABYS o memoria) y la categoría a la que pertenece ese rubro (comida preparada, unitarios, suministros)
    // A qué cajón del menú va un producto nuevo según el rubro del inventario: confitería y snacks a Pulpería, energéticas y maltas a Deportivas y energéticas, aguas y yogures a Refrescos, batidos, aguas; lo demás a Gaseosas, tés y jugos
    const cajonDeRubro = (nom) => (/confiter|snack/i.test(nom) ? '17' : /energ|malta/i.test(nom) ? '12' : /agua|yogur|l[aá]cteo/i.test(nom) ? '13' : '11');
    const grupoDeRubro = (id) => (cat.categorias || []).find((x) => x.id === id)?.grupo || '';
    let bolsa = grupoDeRubro(rubro.value);
    const selCat = h('select.campo', { 'aria-label': 'Categoría de la línea ' + l.linea }, ...['comida_preparada', 'pulperia', 'unitario', 'suministro'].map((g) => h('option', { value: g }, GRUPOS[g])));
    const llenarRubros = (g) => { const v = rubro.value; rubro.replaceChildren(h('option', { value: '' }, 'Escoja el rubro…'), ...(cat.categorias || []).filter((c) => c.activo !== false && c.grupo === g).map((c) => h('option', { value: c.id }, c.nombre))); rubro.value = grupoDeRubro(v) === g ? v : ''; if (!rubro.value) { const op = [...rubro.options].filter((o) => o.value); const sg = sug.categoria_id && op.find((o) => o.value === sug.categoria_id); rubro.value = sg ? sg.value : op[0]?.value || ''; } };
    const pintarBotones = () => { bolsa = grupoDeRubro(rubro.value) || bolsa; selCat.value = bolsa || ''; el.dataset.bolsa = bolsa; if (typeof buscar !== 'undefined') buscar.value = rubro.value || ''; };
    selCat.addEventListener('change', () => { bolsa = selCat.value; errorRubro.textContent = ''; if (art && grupoDe(cat, art) !== bolsa) { art = null; pintarArticulo(true); } llenarRubros(bolsa); pintarBolsa(); pintarBotones(); pintarSem(); cambio(); });
    // Unitarios (gaseosas, bebidas): la línea se empareja con el producto del menú que se vende, 1 a 1. Cualquier nombre que el proveedor use después para eso se recuerda y entra al mismo producto.
    const prodInput = h('input.campo', { type: 'text', autocomplete: 'off', placeholder: 'Escriba para buscar el producto que usted vende (ej. fresca, coca)…', 'aria-label': 'Producto del menú que se vende, línea ' + l.linea });
    const prodEco = h('small.inv-eco');
    const prodRes = h('div.inv-prod-res', { role: 'listbox', hidden: true });
    let prodLista = null;
    const filaProd = h('div.inv-prod-fila.rc-f-ancho', { hidden: true }, h('label.etq', h('span', 'Producto del menú que se vende'), prodInput), prodRes, prodEco);
    const malProd = (m) => { prodEco.textContent = m; prodEco.className = 'inv-eco mal'; };
    async function cargarProductos() {
      if (prodLista) return prodLista;
      try { prodLista = ((await inv.productosMenuGrupo(f.sociedad_id)) || {}).filas || []; } catch { prodLista = []; }
      return prodLista;
    }
    async function pintarProducto() {
      const uni = ctx.esAdmin && (grupoDeRubro(rubro.value) === 'unitario' || (!!art && grupoDe(cat, art) === 'unitario'));
      filaProd.hidden = !uni;
      if (!uni) return;
      await cargarProductos();
      const enl = art && prodLista.find((x) => x.articulo_id === art.id);
      if (enl) { prodInput.value = enl.nombre; prodEco.textContent = 'Este artículo es el producto «' + enl.nombre + '».'; prodEco.className = 'inv-eco'; }
    }
    async function emparentar(pr) {
      prodRes.hidden = true;
      if (!rubro.value) return malProd('Escoja primero el rubro de la línea.');
      prodInput.disabled = true; prodEco.textContent = 'Emparentando…'; prodEco.className = 'inv-eco';
      try {
        const nuevo = await inv.productoArticulo(pr.id, rubro.value, l.cabys || '', unidadSugerida(uFac(l)));
        prodLista = null; ctx.articulos.olvidar(); articulos = await ctx.articulos.lista(true);
        art = articulos.find((a) => a.id === nuevo.id) || nuevo;
        if (queNec) queSel = { id: 'otra', tipo: 'otra' };
        pintarArticulo(true); pintarBotones(); cambio(); guardarEstado();
        prodInput.value = pr.nombre;
        prodEco.textContent = 'Emparentado con «' + pr.nombre + '». Con «Recordar» marcado, lo que este proveedor traiga con este nombre entrará solo a este producto.'; prodEco.className = 'inv-eco';
      } catch (e) { malProd((e && e.message) || 'No se pudo emparentar. Intente de nuevo.'); }
      finally { prodInput.disabled = false; }
    }
    // Mientras se escribe sale la lista de coincidencias para tocar una (nombre o parte del nombre, sin tildes ni mayúsculas)
    prodInput.addEventListener('input', async () => {
      prodEco.textContent = '';
      const texto = prodInput.value.trim().replace(/\s+/g, ' ');
      const t = norm(texto);
      if (t.length < 2) { prodRes.hidden = true; return; }
      const ps = (await cargarProductos()).filter((x) => norm(x.nombre).includes(t)).slice(0, 8);
      const nombreNuevo2 = texto.charAt(0).toUpperCase() + texto.slice(1);
      const agregar = h('button.btn.inv-prod-op.inv-prod-nuevo', { type: 'button', onclick: () => agregarProducto(nombreNuevo2) }, h('strong', '＋ Agregar «' + nombreNuevo2 + '» al menú'), h('small', ' · con precio pendiente, igual que el yogur; se agrega en Soda y en Pollos'));
      prodRes.replaceChildren(...ps.map((x) => h('button.btn.inv-prod-op', { type: 'button', role: 'option', onclick: () => emparentar(x) }, h('strong', x.nombre), h('small', (x.precio > 0 ? ' · ' + money(x.precio) + ' con IVA' : ' · precio pendiente') + (x.sociedad_id && f.sociedad_id && x.sociedad_id !== f.sociedad_id ? ' · solo lo vende ' + (x.sociedad_nombre || 'la otra empresa') : '') + (x.articulo ? ' · ya enlazado con «' + x.articulo + '»' : '')))), agregar);
      prodRes.hidden = false;
    });
    // El producto no está en el menú: se agrega en ese momento (cajón según el rubro, precio pendiente) y la línea se empareja con él
    async function agregarProducto(nombre) {
      prodRes.hidden = true; prodInput.disabled = true; prodEco.textContent = 'Agregando «' + nombre + '» al menú…'; prodEco.className = 'inv-eco';
      try {
        const nombreCat = ((cat.categorias || []).find((x) => x.id === rubro.value)?.nombre) || '';
        const nuevo = await inv.productoCrear(nombre, f.sociedad_id, cajonDeRubro(nombreCat));
        prodLista = null;
        await emparentar({ id: nuevo.id, nombre });
        if (nuevo.nuevo) prodEco.textContent = 'Se agregó «' + nombre + '» al menú (código ' + nuevo.codigo + ', precio pendiente: fíjelo en Productos) y la línea quedó emparentada con él.';
      } catch (e) { malProd((e && e.message) || 'No se pudo agregar el producto. Intente de nuevo.'); prodInput.disabled = false; }
    }
    // Rubro: una lista visible con TODOS los rubros, agrupados por cómo se llevan (uno a uno, o bolsa por monto). Al escoger uno, la categoría se ajusta sola.
    const GRUPO_LISTA = { unitario: 'Unitarios · uno a uno (gaseosas, bebidas)', comida_preparada: 'Comida preparada · bolsa por monto', pulperia: 'Pulpería · bolsa por monto (helados, snacks y paquetillos, galletas, caramelos)', suministro: 'Suministros · bolsa por monto' };
    const nombreRubro = () => (cat.categorias || []).find((x) => x.id === rubro.value)?.nombre || '';
    const buscar = h('select.campo.inv-buscar-rubro', { 'aria-label': 'Rubro de la línea ' + l.linea },
      h('option', { value: '' }, 'Escoja el rubro…'),
      ...['unitario', 'comida_preparada', 'pulperia', 'suministro'].map((g) => h('optgroup', { label: GRUPO_LISTA[g] },
        ...(cat.categorias || []).filter((c) => c.activo !== false && c.grupo === g).sort((x, y) => String(x.nombre).localeCompare(String(y.nombre), 'es')).map((c) => h('option', { value: c.id }, c.nombre)))));
    buscar.value = rubro.value || '';
    buscar.addEventListener('change', () => {
      if (!aplicandoQue && queNec) queSel = { id: 'otra', tipo: 'otra' };
      const c = (cat.categorias || []).find((x) => x.id === buscar.value);
      if (!c) { rubro.value = ''; rubro.dispatchEvent(new Event('change')); return; }
      errorRubro.textContent = ''; bolsa = c.grupo; llenarRubros(c.grupo); rubro.value = c.id; rubro.dispatchEvent(new Event('change'));
    });
    const campoRubro = h('label.etq.rc-f-rubro', h('span', 'Rubro'), buscar);
    const campoCat = h('label.etq.rc-f-cat', h('span', 'Categoría'), selCat);
    const artFila = h('div.inv-campo-art.rc-f-art', h('span.etq', 'Artículo del inventario'), h('div.inv-art-fila', nombreArt, btnArt));
    const campoConv = h('label.etq.inv-c-conv.rc-f-conv', h('span', 'Presentación y conversión de unidades'), h('span.inv-con-unidad', h('span.inv-pre', 'Cada «' + (uFac(l) || 'unidad') + '» de la factura trae'), factor, h('span.inv-unidad.inv-u-art')), factorEco, avisoConv);
    const costoFila = h('div.inv-costo-fila.rc-costo', h('span.inv-costo-et', 'Costo sin IVA:'), costoTxtEl); // el costo sale de la factura: no se corrige a mano (si no cuadra, lo que se corrige es la conversión)
    const mas = h('details.inv-detalles.rc-mas-campos', { open: true }, h('summary', 'Cantidad, dónde se guarda y costo'),
      h('div.inv-linea-campos', cantidad.el, h('label.etq.inv-c-ubic', 'Dónde se guarda', ubic),
        h('div.etq.inv-c-vence', h('span', 'Vence'), vence, venceEco, h('label.inv-casilla.chica', noVence, h('span', 'No vence'))), costoDet));
    const sugTxt = sugerenciaTxt(sug);

    // Semáforo de la línea: verde = igual que una compra anterior de este proveedor y con sentido; ámbar = revisar; rojo = no se puede recibir así
    const ia = iaPorLinea.get(l.linea) || null;
    const iaEl = h('div.inv-ia', { hidden: !ia });
    const iaModelo = ia && /sonnet|opus/.test(ia.modelo || '') ? 'segunda revisión' : 'primera revisión';
    let sem = { nivel: 'rojo', razon: '' };
    // Dos renglones para que la persona verifique contra el PDF: qué conclusión se sacó y la línea tal como viene impresa
    function pdfTextos() {
      if (pdfLect === 'sin_leer') return { l1: 'PDF sin leer: no se encontró esta línea en el PDF.', l2: '', mal: true };
      if (pdfLect === 'leida' && pdf.estado !== 'confirmado') return { l1: 'El PDF trae la línea igual que la factura y no informa el empaque: la conversión la deciden el nombre, la prueba de cordura y su respuesta.', l2: pdf.linea_pdf ? 'En el PDF: «' + pdf.linea_pdf + '»' : '', mal: false };
      if (!pdf || !pdf.linea_pdf || pdf.estado === 'sin_pista' || pdf.estado === 'sin_pdf') return { l1: '', l2: '', mal: false };
      const dice = pdf.regla === 'femsa_sub_unidad' ? 'cada unidad cobrada trae ' + num(pdf.factor, 6) : 'el precio por unidad es ' + costoTxt(pdf.precio_pdf);
      const nombre = pdf.factor_texto != null ? 'el nombre dice ' + num(pdf.factor_texto, 6) : 'el nombre no dice nada';
      const l1 = pdf.estado === 'confirmado' ? 'El PDF confirma que ' + dice + (pdf.difiere ? ' (' + nombre + '; manda el PDF)' : '') + '.' : pdf.estado === 'leida' ? 'El PDF trae la línea igual que la factura y no informa el empaque: la conversión la deciden el nombre, la prueba de cordura y su respuesta.' : pdf.estado === 'sin_leer' ? 'PDF sin leer: no se encontró esta línea en el PDF. ' + (pdf.motivo || '') : 'El PDF no alcanza para confirmar la conversión: ' + (pdf.motivo || 'revísela a mano');
      return { l1, l2: 'En el PDF: «' + pdf.linea_pdf + '»', mal: pdf.estado !== 'confirmado' && pdf.regla === 'femsa_sub_unidad' };
    }
    function evaluarSem() {
      const fv = leerFactor();
      const rojo = (razon, bloquea) => ({ nivel: 'rojo', razon, bloquea: !!bloquea });
      if (sug.no_inventario) return rojo('Parece que no es de inventario (' + (sug.fuente === 'memoria' ? 'así se marcó la vez pasada' : sug.fuente === 'servicio' ? 'parece un servicio' : 'por su CABYS') + '). Si no lo es, toque «No es de inventario».');
      if (!art && !rubro.value) return rojo('Falta escoger el rubro.');
      if (!art && ia && ia.nivel === 'verde' && !sug.no_inventario) { const g0 = grupoDeRubro(rubro.value); if (g0 && g0 !== 'unitario') return { nivel: 'verde', razon: 'Entra por su valor a «' + (nombreRubro() || 'el rubro') + '» (' + money(valorLinea()) + ' sin IVA). Claude la revisó: ' + ia.razon }; }
      if (!art) return { nivel: 'ambar', razon: 'No hay un artículo igual todavía: al recibirla se crea uno nuevo en el rubro «' + (nombreRubro() || 'escogido') + '». Mire si no existe ya uno parecido.' };
      if (!Number.isFinite(fv) || fv <= 0) return rojo('Revise la conversión: debe ser mayor que cero.');
      // Prueba de cordura y línea hermana: se miden antes que nada, también cuando la revisión de precio ya puso la línea en rojo (así la pregunta sabe por qué)
      const cdc = costoCalculado(), cd = corduraCosto(cdc, ventaDe());
      let cordTxt = '', hermTxt = '', iaTxt = '';
      if (iae && !pdfOk && !enColones() && Number(iae.factor) !== fv) iaTxt = iaTexto(fv);
      if (cd.malo) cordTxt = 'Con la conversión que traía (cada una trae ' + num(fv, 6) + ') el costo sale a ' + costoCorto(cdc) + ' por ' + unidadTxt(art.unidad, 1) + ': el ' + num(cd.pct, 0) + ' % del precio de venta (' + costoCorto(ventaDe()) + ' sin IVA). No es creíble.';
      if (hermanaConf) hermTxt = textoHerm(hermanaConf, fv);
      const rev = enColones() || (pdfOk && fv === Number(pdf.factor)) ? { aviso: '' } : revisarConversion({ descripcion: l.descripcion, subtotal: l.subtotal_crc, cantidad: l.cantidad, factorActual: fv }, (n) => money(n));
      if (rev.aviso) return { ...rojo('El precio por unidad no tiene sentido con esta conversión. ' + rev.aviso, true), pide: !!(cordTxt || hermTxt || iaTxt), cordTxt, hermTxt, iaTxt };
      const motivos = [];
      if (cordTxt) motivos.push(cordTxt);
      if (hermTxt) motivos.push(hermTxt);
      if (iaTxt) motivos.push(iaTxt);
      if (sug.fuente !== 'memoria') motivos.push(sug.fuente ? 'Es una sugerencia del sistema, no una compra anterior de este proveedor (' + String(FUENTES[sug.fuente] || 'por parecido').replace(/^./, (c) => c.toLowerCase()) + ').' : 'No hay una compra anterior de este proveedor con lo mismo.');
      else if (sug.articulo_id && sug.articulo_id !== art.id) motivos.push('Se cambió el artículo que recordaba el sistema.');
      if (sug.fuente === 'memoria' && sug.factor != null && Number(sug.factor) !== fv && !(pdfOk && Number(pdf.factor) === fv)) motivos.push('La conversión es distinta a la de la vez pasada (' + num(sug.factor, 6) + ').');
      if (pdfOk && !enColones() && Number(pdf.factor) !== fv) motivos.push('El PDF de la factura dice que cada unidad cobrada trae ' + num(pdf.factor, 6) + ' y aquí hay ' + num(fv, 6) + '.');
      else if (pdf && pdf.estado === 'revision' && pdf.regla === 'femsa_sub_unidad' && !enColones()) motivos.push('No se pudo confirmar la conversión con el PDF. ' + (pdf.motivo || ''));
      if (notaAuto && fv === 1) motivos.push('La conversión quedó en 1 porque el precio de la factura cuadra con unidades sueltas.');
      if (ia) {
        if (ia.nivel !== 'verde') motivos.push('Claude pide revisarla.');
        if (!enColones() && ia.factor != null && Number(ia.factor) !== fv) motivos.push('Claude propone una conversión de ' + num(ia.factor, 6) + ' y aquí hay ' + num(fv, 6) + '.');
        if (ia.articulo_id && art && ia.articulo_id !== art.id) motivos.push('Claude propone otro artículo.');
      }
      if (unidadReal(l.cantidad, l.unidad).corregida) motivos.push('La factura dice «' + unidadReal(l.cantidad, l.unidad).original + '» pero por los decimales es peso (kg).');
      if (cd.malo) { /* la cordura ya lo dijo */ }
      else if (!costoAviso.hidden && costoAviso.textContent) motivos.push(costoAviso.textContent);
      else {
        const r = art && refCosto.get(art.id); const c = costoCalculado(); const hist = r && r.hay ? Number(r.costo_medio_anterior) : 0;
        if (hist > 0 && c > 0 && Number(r.lotes_anteriores) >= 1 && (c / hist > 1.35 || c / hist < 1 / 1.35)) motivos.push('El costo (' + money(c) + ') es ' + num(Math.abs(c / hist - 1) * 100, 0) + ' % ' + (c > hist ? 'más alto' : 'más bajo') + ' que el de las compras anteriores (' + money(hist) + ').');
      }
      if (motivos.length) return { nivel: 'ambar', razon: motivos.join(' '), pide: cd.malo || !!hermanaConf || !!iaTxt, cordTxt, hermTxt, iaTxt };
      return { nivel: 'verde', razon: 'Igual que la vez pasada con este proveedor: ' + limpiaNombre(art.nombre) + (enColones() ? ', entra por su valor' : ', cada una trae ' + num(fv, 6) + ' ' + unidadTxt(art.unidad, fv)) + '. El precio tiene sentido.' + (ia && ia.nivel === 'verde' ? ' Claude coincide.' : '') };
    }

    /* ----- Dos vistas de la misma línea (15 dic 2026): fila compacta si está lista; pregunta con dos respuestas calculadas si hay duda ----- */
    const lPunto = h('span.rc-punto.verde', { 'aria-hidden': 'true' }), lNom = h('strong.rc-leido-nom'), lPres = h('span.rc-leido-pres');
    const lCant = h('span.rc-l-cant'), lCosto = h('span.rc-l-costo'), lAcc = h('span.rc-l-acc');
    const vistaLista = h('div.rc-fila-lista', lPunto, h('span.rc-l-nom', lNom, lPres), lCant, lCosto, h('span.rc-l-est', 'lista'), lAcc);
    const qPunto = h('span.rc-punto', { 'aria-hidden': 'true' }), qNom = h('strong.rc-q-nom'), qDec = h('span.rc-q-dec');
    const qFac = h('p.rc-q-fac'), qRazon = h('p.rc-q-razon'), opsEl = h('div.rc-ops', { role: 'group', 'aria-label': 'Respuestas posibles de la línea ' + l.linea });
    const queTit = h('p.rc-q-pregunta'), queEl = h('div.rc-ops.rc-ops-que', { role: 'group', 'aria-label': '¿Qué es la línea ' + l.linea + '?' });
    const buscaIn = h('input.campo.rc-busca-in', { type: 'text', autocomplete: 'off', placeholder: 'Escriba para buscar el artículo (ej. servilleta)…', 'aria-label': 'Buscar el artículo de la línea ' + l.linea });
    const buscaRes = h('div.rc-busca-res', { role: 'listbox', hidden: true });
    const buscaEl = h('div.rc-busca', { hidden: true }, buscaIn, buscaRes);
    const queBloque = h('div.rc-bloque.rc-bloque-que', { hidden: true }, queTit, buscaEl, queEl);
    const convTit = h('p.rc-q-pregunta');
    const convAlerta = h('div.rc-q-alertas', { role: 'status' });
    const convBloque = h('div.rc-bloque.rc-bloque-conv', { hidden: true }, convTit, convAlerta, opsEl);
    const qOtra = h('p.rc-q-otra', { hidden: true }), qBloq = h('p.rc-q-bloq', { role: 'alert', hidden: true });
    const qDest = h('span.rc-q-dest'), qIzq = h('div.rc-q-izq', qDest), qAcc = h('div.rc-q-acc');
    const vistaPregunta = h('div.rc-pregunta', h('div.rc-q-tit', qPunto, qNom, qDec), qFac, qRazon, queBloque, convBloque, qOtra, qBloq, h('div.rc-q-pie', qIzq, qAcc));
    let modo = 'lista', fuePregunta = !!(cordura.get(l.linea) && cordura.get(l.linea).pideFijo), opcionTocada = false, aplicando = false, factorInicial = NaN, ops = [];
    // Prueba de cordura (15 dic 2026): si el costo por unidad no tiene sentido contra lo que se vende, o una línea igual de la misma factura usa otra conversión, la línea es una pregunta
    // hasta que la persona toque una respuesta. Lo que se encontró al principio se recuerda aunque la respuesta más probable ya sea otra.
    const antes = cordura.get(l.linea);
    let pideFijo = !!(antes && antes.pideFijo), hermanaConf = null, hermanaClave = '';
    const alertas = { cordura: '', hermana: '', ia: '', ...((antes && antes.alertas) || {}) };
    const guardarCordura = () => cordura.set(l.linea, { pideFijo, alertas: { ...alertas } }); // sobrevive a que la factura se vuelva a pintar (otra línea recibida)
    const ventaDe = () => { const r = art && refCosto.get(art.id); return r && r.hay && Number(r.precio_venta_sin_iva) > 0 ? Number(r.precio_venta_sin_iva) : 0; };
    const calcHermana = () => {
      if (!art || enColones()) return null;
      const fv = leerFactor();
      if (!Number.isFinite(fv) || fv <= 0) return null;
      if (pdfOk && fv === Number(pdf.factor)) return null; // el PDF confirmado manda sobre lo que use otra línea
      return hermanasDe(l, art ? art.id : null).find((x) => Math.abs(x.factor - fv) > 1e-9) || null;
    };
    const textoHerm = (hc, fv) => 'La línea ' + hc.linea + ' de esta factura, igual a esta, usa ' + num(hc.factor, 6) + (hc.recibida ? ' (ya recibida)' : '') + ' y aquí hay ' + num(fv, 6) + '.';
    // Marca la línea hermana SIN repintar (así todas las líneas de una factura se marcan con lo que cada una traía, antes de que alguna cambie su conversión). Devuelve si cambió.
    const marcarHermanas = () => {
      const hc = calcHermana(), k = hc ? hc.linea + ':' + hc.factor : '';
      hermanaConf = hc;
      if (hc) { pideFijo = true; if (!alertas.hermana) alertas.hermana = textoHerm(hc, leerFactor()); guardarCordura(); }
      const cambio = k !== hermanaClave; hermanaClave = k; return cambio;
    };
    // «¿Qué es?» (16 dic 2026): las respuestas calculadas de qué artículo o rubro es la línea. queSel = la respuesta tocada (o la más probable ya cargada); queNec se queda una vez que la pregunta se hizo.
    let queOps = null, queSel = null, queNec = false, propOk = false, aplicandoQue = false, convResp = true, histCosto = 0;
    const destAviso = h('small.rc-dest-aviso', { role: 'status' }); // destino sugerido por la categoría; si se escoge otro, avisa sin bloquear
    // Botones de acción: «Recibir esta línea» (una sola línea, una sola clave), «No es de inventario» (un toque) y «Cambiar» (abre la fila de una verde)
    const btnUna = h('button.btn.rc-recibir-una', { type: 'button' }, 'Recibir esta línea');
    const aliasInfo = () => (art ? { detalle: l.descripcion, articuloNombre: art.nombre, articuloId: art.id, unidad: art.unidad, factor: Number(leerFactor()), sugerencia: sug } : null);
    const accUna = accionSegura({ boton: btnUna, zona, ocupado: 'Recibiendo…',
      hacer: async (idem) => {
        if (!(await asegurarArticulo())) throw new Error(errorRubro.textContent || 'Línea ' + l.linea + ': falta completar el rubro.');
        const p = problema(); if (p) { enfocarProblema(); throw new Error(p); }
        const info = aliasInfo(), r = await inv.recibir([{ ...datosLinea(), recordar: recordar.checked }], idem);
        await guardarAliases(ctx, f, [{ ...info, recordar: recordar.checked }]);
        return r;
      },
      alTerminar: async (r, { repetida }) => { mostrarResultado(r, repetida); ctx.articulos.olvidar(); await cargar(); } });
    btnUna.addEventListener('click', () => accUna.ejecutar());
    const { boton: ignorarBtn } = botonIgnorar(f, l, '', zona);
    const btnCambiar = h('button.btn.rc-cambiar', { type: 'button', onclick: () => { tocada = true; abierta = !abierta; pintarSem(); } }, 'Cambiar');
    const panelAcc = h('div.rc-panel-acc');
    // Dice «corto» lo que sea largo y deja «ver más»
    const razonL = h('p.rc-razon'), verMas = h('button.rc-vermas', { type: 'button', 'aria-expanded': 'false', onclick: () => { const ab = masEl.hidden; masEl.hidden = !ab; verMas.textContent = ab ? 'ver menos' : 'ver más'; verMas.setAttribute('aria-expanded', String(ab)); } }, 'ver más');
    const masEl = h('div.rc-mas', { hidden: true }, iaEl);
    // Diccionario de siglas: «SIGLA = significado» con «Confirmar» y «Corregir» (solo en las ámbar)
    const siglaEl = h('div.rc-siglas', { hidden: true });
    const pintarSiglas = () => {
      const ss = sem.nivel === 'ambar' ? siglasDe(ia) : [];
      siglaEl.hidden = !ss.length;
      poner(siglaEl, ...ss.map((s) => {
        const msg = h('small.inv-eco'), editor = h('div.rc-sigla-ed', { hidden: true });
        const nuevo = h('input.campo', { type: 'text', maxlength: 120, 'aria-label': 'Qué significa ' + s.sigla, placeholder: 'Qué significa' });
        const hecho = (t) => {
          msg.textContent = t; msg.className = 'inv-eco';
          // «Deshacer» deja la sigla como estaba (pendiente, con el significado que propuso la IA)
          const bD = h('button.btn.chico', { type: 'button', onclick: async () => { bD.disabled = true; try { const r = await DICCIONARIO.deshacer(s); s.confirmado = false; s.rechazada = false; if (r && r.significado) s.significado = r.significado; pintarSiglas(); } catch (e) { bD.disabled = false; msg.textContent = (e && e.message) || 'No se pudo deshacer.'; msg.className = 'inv-eco mal'; } } }, 'Deshacer');
          msg.append(' ', bD);
        };
        const bConf = h('button.btn.chico', { type: 'button', onclick: async () => { bConf.disabled = true; try { await DICCIONARIO.confirmar(s); hecho('Confirmada: «' + s.sigla + '» = ' + s.significado + '.'); s.confirmado = true; bCorr.hidden = bNo.hidden = true; bConf.hidden = true; } catch (e) { bConf.disabled = false; msg.textContent = (e && e.message) || 'No se pudo confirmar.'; msg.className = 'inv-eco mal'; } } }, 'Confirmar');
        const bGuardar = h('button.btn.chico.primario', { type: 'button', onclick: async () => { const t = nuevo.value.trim(); if (t.length < 2) { msg.textContent = 'Escriba qué significa (al menos 2 letras).'; msg.className = 'inv-eco mal'; return; } bGuardar.disabled = true; try { await DICCIONARIO.corregir(s, t); hecho('Corregida: «' + s.sigla + '» = ' + t + '.'); s.significado = t; s.confirmado = true; editor.hidden = true; bConf.hidden = bCorr.hidden = bNo.hidden = true; } catch (e) { bGuardar.disabled = false; msg.textContent = (e && e.message) || 'No se pudo corregir.'; msg.className = 'inv-eco mal'; } } }, 'Guardar el significado');
        editor.append(nuevo, bGuardar);
        const bCorr = h('button.btn.chico', { type: 'button', onclick: () => { editor.hidden = !editor.hidden; if (!editor.hidden) nuevo.focus(); } }, 'Corregir');
        const bNo = h('button.btn.chico', { type: 'button', onclick: async () => { bNo.disabled = true; try { await DICCIONARIO.rechazar(s); hecho('Rechazada: la IA ya no usará «' + s.sigla + '» = ' + s.significado + '.'); s.rechazada = true; bConf.hidden = bCorr.hidden = bNo.hidden = true; editor.hidden = true; } catch (e) { bNo.disabled = false; msg.textContent = (e && e.message) || 'No se pudo rechazar.'; msg.className = 'inv-eco mal'; } } }, 'No es correcta');
        return h('div.rc-sigla', h('span.rc-sigla-txt', h('strong', s.sigla), ' = ', s.significado), h('span.rc-sigla-bot', bConf, bCorr, bNo), editor, msg);
      }));
    };
    // Orden de Emil (21 nov 2026): ver el PDF original y consultar con Claude (que también busca en internet) dentro de la misma línea. Solo administración.
    const aplicarPropuesta = (p) => {
      const u = Number(p && p.unidades_por_unidad_factura);
      if (!(Number.isFinite(u) && u > 0)) throw new Error('La propuesta no trae una conversión para cargar.');
      if (enColones()) return 'Este artículo se controla por su valor en colones, así que la conversión no cambia. Si prefiere contarlo por unidades, escoja un artículo por unidad.';
      factor.value = String(u).replace('.', ','); factor.dispatchEvent(new Event('input', { bubbles: true }));
      abierta = true; tocada = true; pintarSem();
      return 'Se cargó la conversión: cada «' + (uFac(l) || 'unidad') + '» trae ' + num(u, 6) + '. Revise y reciba la línea.';
    };
    const ayuda = ctx.esAdmin ? ayudaLinea({ clave, linea: l.linea, aplicar: aplicarPropuesta }) : null;
    const panel = h('div.rc-panel', { hidden: true },
      h('div.rc-razon-fila', razonL, verMas), masEl, siglaEl,
      h('div.rc-campos', campoRubro, campoCat, artFila, campoConv, costoFila, filaNombre, filaProd, errorRubro),
      costoAviso, relEl, destAviso, mas, ayuda, panelAcc, zona);
    let abierta = null, tocada = Boolean(memoria.get(l.linea)?.tocada2); // abierta: se abre sola si hay algo que revisar, salvo que la persona la haya abierto o cerrado
    if (memoria.has(l.linea) && memoria.get(l.linea).abierta != null) abierta = memoria.get(l.linea).abierta;
    const esSegura = () => !pideFijo && !(pdfLect === 'sin_leer' && sug.fuente !== 'memoria') && (sem.nivel === 'verde' || sem.nivel === 'ambar' && !sem.pide && !sug.no_inventario && !sem.bloquea && !!rubro.value && sug.fuente !== 'servicio' && !!(sug.categoria_id || art) && (grupoDeRubro(rubro.value) || (art && grupoDe(cat, art)) || '') !== 'unitario');
    function pintarSem() {
      marcarHermanas();
      sem = evaluarSem();
      if (sem.pide) { pideFijo = true; if (sem.cordTxt && !alertas.cordura) alertas.cordura = sem.cordTxt; if (sem.hermTxt && !alertas.hermana) alertas.hermana = sem.hermTxt; if (sem.iaTxt && !alertas.ia) alertas.ia = sem.iaTxt; guardarCordura(); }
      el.dataset.semaforo = sem.nivel;
      // Dos respuestas calculadas (solo presentación): se recalculan con lo último que se sabe (conversión escrita, costo de las compras anteriores)
      const rc = art && refCosto.get(art.id), hist = rc && rc.hay && Number(rc.lotes_anteriores) >= 1 ? Number(rc.costo_medio_anterior) : 0;
      histCosto = hist;
      ops = opcionesDeConversion({ l, art: artConv(), pres, pdf, pdfOk, sug, ia, factorInicial, hist, fmt: costoCorto, unidadFac: uFac(l), venta: ventaDe(), hermana: hermanaConf || (hermanasDe(l, art ? art.id : null)[0] || null), iaEmp: iae });
      if (!esSegura()) fuePregunta = true;
      modo = fuePregunta ? 'pregunta' : 'lista';
      // Qué es la línea: se calcula una vez; la respuesta más probable ya queda cargada (si el estado no la tiene, se aplica) y la persona puede tocar otra
      if (modo === 'pregunta' && queOps === null && !aplicandoQue) {
        queOps = calcularQue();
        const prev = memoria.get(l.linea);
        queNec = necesitaQue() || !ops.length;
        if (prev && prev.que) queSel = prev.que === 'otra' ? { id: 'otra', tipo: 'otra' } : queOps.find((o) => o.id === prev.que) || null;
        else if (queNec && queOps.length && !queOps[0].sinPista && queOps[0].puntaje >= 50) {
          queSel = queOps[0];
          if (!estadoCoincide(queSel)) { aplicarQue(queSel); return; }
        }
        propOk = !!(prev && prev.propOk);
      }
      // Una duda con respuestas posibles arranca con la más probable ya cargada en los campos de siempre; si la persona escoge otra o escribe una conversión, no se vuelve a tocar
      // (espera a conocer el precio de venta y el costo de antes: sin eso la más probable es una adivinanza)
      const refListo = !art || enColones() || (refCosto.has(art.id) && refCosto.get(art.id) !== null);
      if (modo === 'pregunta' && ops.length >= 1 && refListo && !opcionTocada && !aplicando && !memoria.has(l.linea) && Number.isFinite(factorInicial)) {
        const pr = ops.find((o) => o.probable);
        if (pr && Math.abs(pr.factor - leerFactor()) > 1e-9) { ponerFactor(pr.factor); guardarEstado(); return; }
      }
      el.dataset.modo = modo; el.dataset.opciones = ops.length ? 'si' : 'no';
      if (!tocada) abierta = false; // 16 dic 2026: nada se abre solo; los campos están detrás de «Cambiar»
      razonL.textContent = frase(sem.razon);
      razonL.hidden = false;
      // Lo largo (la razón completa, lo que sugiere el sistema, la propuesta de Claude) queda detrás de «ver más»
      const completa = sem.razon.length > frase(sem.razon).length;
      poner(masEl, completa ? h('p.rc-razon-full', sem.razon) : null, sugTxt ? h('p.inv-sug' + (sug.no_inventario ? '.no-inv' : ''), h('span.inv-sug-et', 'Sugerencia: '), sugTxt) : null, iaEl);
      if (ia) {
        const fv = leerFactor();
        const usar = !enColones() && ia.factor != null && Number.isFinite(fv) && Number(ia.factor) !== fv;
        iaEl.hidden = false;
        iaEl.replaceChildren(...[h('strong', 'Propuesta de Claude (' + iaModelo + '): '), ia.razon + ' ',
          usar ? h('button.btn.chico', { type: 'button', onclick: () => { factor.value = String(ia.factor).replace('.', ','); factor.dispatchEvent(new Event('input', { bubbles: true })); } }, 'Usar la conversión propuesta (' + num(ia.factor, 6) + ')') : null].filter(Boolean));
      }
      verMas.hidden = !masEl.childNodes.length || !(completa || sugTxt || ia);
      pintarSiglas();
      pintarFila();
      pintarAccion();
      el.classList.toggle('abierta', !!abierta);
      panel.hidden = !abierta;
      avisarCambio.forEach((fn) => fn());
    }
    // «₡» en su propia columna y las cifras alineadas a la derecha (mismo estilo que el resto del texto)
    const monto = (txt, sufijo) => h('span.rc-mon', h('i', '₡'), h('b', String(txt).replace(/^-?₡/, '')), sufijo ? h('small', sufijo) : null);
    function pintarFila() {
      // 23 dic 2026 (Emil): si la persona ya contestó «¿Qué es?» con «producto nuevo» (art queda null a propósito),
      // el nombre del botón debe ser el de esa respuesta elegida, nunca la propuesta de Claude (que puede seguir
      // señalando el artículo que la persona descartó). La propuesta nunca gana sobre lo que la persona decidió.
      const nom = queSel && queSel.tipo === 'rubro' ? nombreBonito
        : art && !enColones() ? limpiaNombre(art.nombre) : ia && ia.articulo && !enColones() ? ia.articulo : nombreBonito;
      // Si el PDF contradice el empaque que dice el nombre (8U y el PDF cobra unidades sueltas), no se repite el empaque del nombre en la fila
      const presTxt = pdfOk && pdf.difiere ? pres.texto.split(' · ').filter((x) => !/^(caja|bolsa|fardo|bulto|paquete|empaque) de \d+$/.test(x)).join(' · ') : pres.texto;
      const c = costoCalculado();
      const entran = art && !enColones() ? Number(l.cantidad) * Number(leerFactor()) : 0;
      const bolsaTxt = bolsa || grupoDeRubro(rubro.value);
      const donde = ubic.value ? (ubic.selectedOptions[0]?.textContent || '') : '';
      // Fila compacta (línea lista)
      lPunto.className = 'rc-punto ' + sem.nivel;
      // 15 dic 2026 (Emil): lo primero que se ve es el producto TAL COMO LO DICE LA FACTURA; a dónde entra (artículo o rubro) va aparte, en su propia línea
      const textoFactura = String(l.descripcion || '').replace(/\s+/g, ' ').trim();
      const destinoTxt = nom && textoFactura.toLowerCase() !== String(nom).toLowerCase() ? nom : '';
      lNom.textContent = textoFactura || nom;
      lPres.textContent = '';
      if (destinoTxt) lPres.replaceChildren(h('small.rc-entra', 'Entra como: ', h('b', destinoTxt), presTxt && !(art && !enColones()) ? ' · ' + presTxt : ''));
      else lPres.textContent = art && !enColones() ? '' : presTxt ? ' · ' + presTxt : '';
      lCant.textContent = art && !enColones() && entran > 0 ? num(entran, 3) + ' ' + unidadTxt(art.unidad, entran) : num(l.cantidad, 3) + ' ' + uFac(l);
      lCosto.replaceChildren(enColones() ? monto(money(valorLinea()), 'en total') : c != null && c > 0 ? monto(costoTxt(c), 'cada una') : '');
      // Pregunta (línea con duda): «¿Qué es?» y «¿Cuánto entra?», cada una con sus respuestas ya calculadas y un solo botón al final
      qPunto.className = 'rc-punto ' + sem.nivel;
      qNom.textContent = String(l.descripcion || '').replace(/\s+/g, ' ').trim() || nom;
      qDec.textContent = ' · ' + ((queSel ? queSel.tipo === 'no_inv' : sug.no_inventario && sem.nivel === 'rojo') ? 'parece que no es de inventario' : 'hay que decidir');
      const pd = unidadDelPdf(pdf, l.cantidad), pdfTxt = pd ? pd.texto : pdf && pdf.linea_pdf && pdf.estado !== 'sin_pdf' && pdf.estado !== 'sin_pista' ? String(pdf.linea_pdf).slice(0, 48) : '';
      const paq = /(caja|bolsa|fardo|bulto|paquete|empaque) de \d+/.exec(pres.texto || '');
      qFac.replaceChildren('La factura dice: ', h('strong', num(l.cantidad, 3) + ' ' + uFac(l) + ' × ' + costoTxt(l.costo_unitario_factura)), paq ? ' (el nombre dice «' + paq[0] + '»)' : '', pdfTxt ? ' · el PDF dice «' + pdfTxt + '»' : '');
      qRazon.textContent = ''; qRazon.hidden = true;
      pintarQue();
      const elegida = pintarConv(nom);
      qBloq.hidden = !sem.bloquea; qBloq.textContent = qBloq.hidden ? '' : frase(sem.razon);
      const sinNoInv = queSel && queSel.tipo === 'no_inv';
      if (sinNoInv) rotular(btnUna, 'Recibir esta línea');
      else rotular(btnUna, queNec && queSel && queSel.tipo !== 'otra' ? 'Recibir como ' + nom + (ops.length > 1 && elegida ? ', ' + elegida.titulo : '') : ops.length && elegida ? 'Recibir ' + elegida.titulo : 'Recibir esta línea');
      rotular(ignorarBtn, sinNoInv ? 'Marcar «No es de inventario»' : 'No es de inventario');
      qDest.textContent = sinNoInv ? 'Es un gasto o consumible: no entra a la bodega' : nombreRubro() ? 'Va a ' + [donde, nombreRubro(), GRUPOS[bolsaTxt] || ''].filter(Boolean).join(' · ') : sug.no_inventario ? 'No es de inventario (sugerido)' : '';
      pintarDestinoSugerido();
    }
    // Lo que se necesita para poder recibir la línea: haber contestado «¿Qué es?» y, si el costo es raro, haber confirmado la propuesta
    const respondida = () => (!queNec || !!queSel) && convResp && !sem.bloquea;

    /* ----- «¿Qué es?»: artículo, rubro o «No es de inventario» ----- */
    // Artículo que se usaría para saber la unidad: el escogido, o uno nuevo por unidad si el rubro es de unitarios (bebidas)
    function artConv() { return art || (grupoDeRubro(rubro.value) === 'unitario' ? { id: '', nombre: pres.nombre, unidad: unidadSugerida(uFac(l)) } : null); }
    // Cuando hace falta preguntar: nada escogido, sugerencia débil (solo por CABYS), «No es de inventario» sugerido o Claude propone otro artículo
    function necesitaQue() {
      if (sug.no_inventario || !art || !rubro.value) return true;
      if (['cabys', 'articulo_cabys', 'memoria_cabys', 'servicio'].includes(sug.fuente)) return true;
      return !!(ia && ia.articulo_id && ia.articulo_id !== art.id);
    }
    const ubicNombre = (id) => (cat.ubicaciones || []).find((u) => u.id === id)?.nombre || '';
    const destinoDe = (catId, a) => { const rb = (cat.categorias || []).find((x) => x.id === catId); const ub = ubicNombre(ubicacionPorOmision(a || { categoria_id: catId })); return ['Va a ' + (ub || 'una bodega por definir'), rb ? rb.nombre : ''].filter(Boolean).join(' · '); };
    function calcularQue() {
      const c = [], ya = new Set();
      const mete = (o) => { if (ya.has(o.id)) return; ya.add(o.id); c.push(o); };
      const pOrigen = { memoria: 100, alias: 95, nombre: 90, memoria_cabys: 70, articulo_cabys: 62, cabys: 55 };
      const delSistema = (a, base, why) => mete({ id: 'a:' + a.id, tipo: 'art', art: a, puntaje: base + (art && art.id === a.id ? 30 : 0), titulo: 'Es ' + limpiaNombre(a.nombre), destino: destinoDe(a.categoria_id, a), por: why });
      if (sug.no_inventario) mete({ id: 'no', tipo: 'no_inv', puntaje: sug.fuente === 'memoria' ? 96 : 84, titulo: 'No es de inventario', destino: 'Es un gasto o consumible: no entra a la bodega', por: sug.fuente === 'memoria' ? 'así se marcó la vez pasada' : sug.fuente === 'servicio' ? 'parece un servicio' : 'por su CABYS normalmente no lo es' });
      const aSug = sug.articulo_id ? articulos.find((a) => a.id === sug.articulo_id) || (art && art.id === sug.articulo_id ? art : null) : null;
      if (aSug) delSistema(aSug, pOrigen[sug.fuente] || 50, String(FUENTES[sug.fuente] || 'lo propone el sistema').replace(/^./, (x) => x.toLowerCase()));
      if (ia && ia.articulo_id) { const aIa = articulos.find((a) => a.id === ia.articulo_id); if (aIa) delSistema(aIa, ia.nivel === 'verde' ? 80 : 58, 'lo propone Claude'); }
      if (art && !aSug) delSistema(art, 66, 'lo que ya estaba cargado');
      const rubroId = sug.categoria_id || (art && art.categoria_id) || rubro.value || '';
      for (const x of articulosParecidos(l.descripcion, articulos, { categoriaId: rubroId, max: 2 })) delSistema(x.art, Math.min(x.puntaje, 75), 'se parece en el nombre a «' + l.descripcion.slice(0, 40) + '»');
      const rb = rubroId && (cat.categorias || []).find((x) => x.id === rubroId && x.activo !== false);
      if (rb) {
        const nuevoUnit = rb.grupo === 'unitario';
        mete({ id: 'r:' + rb.id, tipo: 'rubro', rubroId: rb.id, grupo: rb.grupo, puntaje: (!art && rubro.value === rb.id ? 66 : 56), titulo: 'Es ' + (nuevoUnit ? nombreBonito + ' (producto nuevo)' : rb.nombre), destino: destinoDe(rb.id), por: nuevoUnit ? 'es del rubro «' + rb.nombre + '» por su CABYS' : 'se lleva por su valor en «' + rb.nombre + '», por su CABYS' });
      }
      c.sort((x, y) => y.puntaje - x.puntaje);
      const reales = c.filter((o) => o.tipo !== 'no_inv');
      if (!reales.length && c.length) return c.slice(0, 1);
      if (!reales.length) return [{ id: 'no', tipo: 'no_inv', puntaje: 10, sinPista: true, titulo: 'No es de inventario', destino: 'Es un gasto o consumible: no entra a la bodega', por: 'por si es un repuesto, herramienta o servicio' }];
      return c.slice(0, 2);
    }
    function estadoCoincide(o) {
      if (o.tipo === 'no_inv') return true;
      if (o.tipo === 'art') return !!art && art.id === o.art.id;
      return (!art && rubro.value === o.rubroId) || (!!art && art.categoria_id === o.rubroId && enColones());
    }
    // Contestar «¿Qué es?»: pone ese artículo o rubro en los campos de siempre (los mismos de «Cambiar»)
    function aplicarQue(o) {
      aplicandoQue = true;
      try {
        queSel = o;
        if (o.tipo === 'art') { if (!art || art.id !== o.art.id) { art = o.art; opcionTocada = false; pintarArticulo(true); } }
        else if (o.tipo === 'rubro') {
          if (art && !(art.categoria_id === o.rubroId && enColones())) { art = null; opcionTocada = false; pintarArticulo(true); }
          if (rubro.value !== o.rubroId) { buscar.value = o.rubroId; buscar.dispatchEvent(new Event('change')); }
          pintarBolsa(); pintarBotones();
        }
      } finally { aplicandoQue = false; }
      cambio(); guardarEstado(); pintarSem();
    }
    function pintarQue() {
      const ver = queNec && !!queOps && queOps.length > 0;
      queBloque.hidden = !ver; if (!ver) return;
      const sinPista = queOps[0].sinPista;
      queTit.textContent = sinPista ? '¿Qué es esto?' : '¿Qué es?';
      buscaEl.hidden = !sinPista;
      const foco = queEl.contains(document.activeElement) ? [...queEl.children].indexOf(document.activeElement) : -1;
      const otraSel = !!queSel && queSel.tipo === 'otra';
      const tarjeta = (o, i) => { const sel = queSel && queSel.id === o.id; return h('button.rc-op.rc-op-que' + (sel ? '.elegida' : '') + (i === 0 && !sinPista ? '.probable' : ''), { type: 'button', 'aria-pressed': String(!!sel), onclick: () => aplicarQue(o) },
        h('span.rc-op-tag' + (i === 0 && !sinPista ? '' : '.vacio'), i === 0 && !sinPista ? 'La más probable' : ' '),
        h('strong.rc-op-tit', o.titulo), h('span.rc-op-l', o.destino), h('span.rc-op-l', o.por ? 'Por qué: ' + o.por : ' '),
        h('span.rc-op-sel', sel ? 'Elegida' : 'Elegir esta')); };
      const otra = h('button.rc-op.rc-op-que.rc-op-otra' + (otraSel ? '.elegida' : ''), { type: 'button', 'aria-pressed': String(otraSel), onclick: () => { queSel = { id: 'otra', tipo: 'otra' }; tocada = true; abierta = true; guardarEstado(); pintarSem(); } },
        h('span.rc-op-tag.vacio', ' '), h('strong.rc-op-tit', 'Otra cosa'), h('span.rc-op-l', 'Escoger yo el artículo o el rubro'), h('span.rc-op-l', ' '), h('span.rc-op-sel', otraSel ? 'Elegida' : 'Elegir esta'));
      queEl.className = 'rc-ops rc-ops-que' + (queOps.length === 1 ? ' dos' : '');
      queEl.replaceChildren(...queOps.map(tarjeta), otra);
      if (foco >= 0) queEl.children[foco]?.focus({ preventScroll: true });
    }
    // Buscador compacto (solo cuando no hay ninguna respuesta calculable): escribir y tocar el artículo
    buscaIn.addEventListener('input', () => {
      const t = norm(buscaIn.value);
      if (t.length < 2) { buscaRes.hidden = true; return; }
      const lis = articulos.filter((a) => a.activo !== false && a.unidad !== 'colon' && norm(a.nombre).includes(t)).slice(0, 5);
      buscaRes.replaceChildren(...(lis.length ? lis.map((a) => h('button.btn.rc-busca-op', { type: 'button', role: 'option', onclick: () => { buscaRes.hidden = true; buscaIn.value = ''; aplicarQue({ id: 'a:' + a.id, tipo: 'art', art: a, titulo: 'Es ' + limpiaNombre(a.nombre) }); } }, h('strong', limpiaNombre(a.nombre)), h('small', ' · ' + (destinoDe(a.categoria_id, a))))) : [h('p.tenue.rc-busca-no', 'No hay un artículo con ese nombre. Toque «Otra cosa» para crearlo en un rubro.')]));
      buscaRes.hidden = false;
    });

    /* ----- «¿Cuánto entra?»: la conversión (dos respuestas, o una propuesta para confirmar) ----- */
    // Devuelve la respuesta elegida (o null)
    function pintarConv(nom) {
      const ac = artConv(), fv = leerFactor();
      const elegida0 = ops.find((o) => Number.isFinite(fv) && Math.abs(o.factor - fv) < 1e-9) || null;
      const raro = ops.length === 1 && histCosto > 0 && (ops[0].costo / histCosto > 1.35 || ops[0].costo / histCosto < 1 / 1.35);
      const exige = raro || pideFijo;
      const elegida = exige && !propOk ? null : elegida0;
      const personal = !!ops.length && !elegida0 && Number.isFinite(fv);
      convResp = !ops.length || (exige ? propOk || personal : true);
      const hayExtra = !!ac && (sem.bloquea || raro || pideFijo) && ops.length <= 1;
      const ver = modo === 'pregunta' && (ops.length > 0 || hayExtra) && (!queNec || !!queSel);
      convBloque.hidden = !ver; if (!ver) { qOtra.hidden = true; qOtra.textContent = ''; return elegida; }
      convTit.textContent = raro ? 'El costo se aleja de lo de siempre. ¿Es así?' : pideFijo ? '¿Cuánto entra?' : ops.length === 1 ? '¿Es así?' : '¿Cuánto entra?';
      convAlerta.replaceChildren(...(exige && !propOk ? [alertas.cordura ? h('p.rc-q-alerta.mal', alertas.cordura) : null, alertas.hermana ? h('p.rc-q-alerta.herm', alertas.hermana) : null, alertas.ia ? h('p.rc-q-alerta.ia', alertas.ia) : null].filter(Boolean) : []));
      const foco = opsEl.contains(document.activeElement) ? [...opsEl.children].indexOf(document.activeElement) : -1;
      opsEl.className = 'rc-ops' + (ops.length + (hayExtra ? 1 : 0) === 1 ? ' uno' : '');
      const tarjetas = ops.map((o) => h('button.rc-op' + (o === elegida ? '.elegida' : '') + (o.probable ? '.probable' : '') + (o.anomala ? '.anomala' : ''), { type: 'button', 'aria-pressed': String(o === elegida), onclick: () => elegirOpcion(o) },
        h('span.rc-op-tag' + (o.probable ? '' : '.vacio'), o.unica ? 'Lo que entendí' : o.probable ? 'La más probable' : ' '),
        h('strong.rc-op-tit', o.titulo),
        h('span.rc-op-l', o.entra),
        h('span.rc-op-l', costoCorto(o.costo) + ' por ' + unidadTxt(ac.unidad, 1)),
        h('span.rc-op-l' + (o.tono ? '.' + o.tono : ''), o.compara),
        h('span.rc-op-l' + (o.ventaTono ? '.' + o.ventaTono : ''), o.venta || ' '),
        h('span.rc-op-sel', o === elegida ? 'Elegida' : o.unica ? 'Sí, es así' : 'Elegir esta')));
      if (hayExtra) tarjetas.push(h('button.rc-op.rc-op-otra', { type: 'button', onclick: () => { tocada = true; abierta = true; guardarEstado(); pintarSem(); } },
        h('span.rc-op-tag.vacio', ' '), h('strong.rc-op-tit', 'Revisar cuántas trae'), h('span.rc-op-l', 'Escribir la conversión yo mismo'), h('span.rc-op-l', ' '), h('span.rc-op-l', ' '), h('span.rc-op-l', ' '), h('span.rc-op-sel', 'Abrir «Cambiar»')));
      opsEl.replaceChildren(...tarjetas);
      if (foco >= 0) opsEl.children[foco]?.focus({ preventScroll: true });
      qOtra.hidden = !personal; qOtra.textContent = qOtra.hidden ? '' : 'Está cargada otra conversión: cada «' + (uFac(l) || 'unidad') + '» trae ' + num(fv, 6) + '. Escoja una de las respuestas o siga con esa.';
      return elegida;
    }
    // Escoger una de las dos respuestas: fija la conversión (y con ella la cantidad y el costo) en los mismos campos de siempre
    function ponerFactor(f) {
      aplicando = true;
      try { factor.value = String(f).replace('.', ','); factor.dispatchEvent(new Event('input', { bubbles: true })); } finally { aplicando = false; }
    }
    function elegirOpcion(o) { opcionTocada = true; propOk = true; ponerFactor(o.factor); guardarEstado(); pintarSem(); }
    // El destino por norma sale de la categoría del artículo (fact.inv_categorias.entrada, la misma columna que usa la base para sugerir): bebidas, helados, pulpería, medicinas, snacks, galletas y caramelos a Local Soda; el resto a Bodega central.
    // Si la persona escoge otro lugar no se le impide nada: solo se le dice cuál era el sugerido y se le ofrece volver a él con un toque.
    function pintarDestinoSugerido() {
      const sugerido = art ? ubicacionPorOmision(art) : '';
      destAviso.replaceChildren(); destAviso.className = 'rc-dest-aviso'; destAviso.hidden = !(sugerido && ubic.value);
      if (destAviso.hidden) return;
      const nomUb = (id) => (cat.ubicaciones || []).find((u) => u.id === id)?.nombre || 'otro lugar';
      if (ubic.value === sugerido) { destAviso.classList.add('ok'); destAviso.textContent = 'Destino sugerido por su categoría: ' + nomUb(sugerido) + '.'; return; }
      destAviso.classList.add('distinto');
      destAviso.append('Esta categoría se guarda por norma en ' + nomUb(sugerido) + ' y usted escogió ' + nomUb(ubic.value) + '. Puede dejarlo así. ',
        h('button.btn.chico.rc-dest-volver', { type: 'button', onclick: () => { ubic.value = sugerido; ubic.dispatchEvent(new Event('change')); } }, 'Usar ' + nomUb(sugerido)));
    }
    function pintarAccion() {
      // Si la IA sugiere «No es de inventario» (roja), la persona manda: también puede decir que sí es de inventario
      const sugeridaNo = modo === 'pregunta' && queNec ? !!queSel && queSel.tipo === 'no_inv' : sem.nivel === 'rojo' && sug.no_inventario;
      btnCambiar.textContent = abierta ? 'Cerrar' : sugeridaNo ? 'Sí es de inventario' : modo === 'pregunta' && queNec ? 'Cambiar a mano' : 'Cambiar';
      let principal;
      if (modo === 'lista') { principal = btnCambiar; lAcc.replaceChildren(btnCambiar); qAcc.replaceChildren(); }
      else { principal = sugeridaNo ? ignorarBtn : btnUna; qIzq.append(btnCambiar); qAcc.replaceChildren(principal); }
      panelAcc.replaceChildren(...[btnUna, ignorarBtn].filter((b) => b !== principal));
      btnUna.classList.toggle('primario', principal === btnUna);
      ignorarBtn.classList.toggle('primario', principal === ignorarBtn);
      if (!btnUna.dataset.ocupado) btnUna.disabled = modo === 'pregunta' ? !respondida() : !!sem.bloquea;
    }
    const el = h('article.inv-linea.rc-lin', { 'data-linea': l.linea, role: 'listitem' }, vistaLista, vistaPregunta, panel);

    function ponerUnidadCant() { const u = el.querySelector('.inv-campo-cant .inv-unidad'); if (u && enColones()) u.textContent = '₡ sin IVA'; }
    function pintarArticulo(cambiar) {
      pintarProducto();
      nombreArt.textContent = art ? (art.unidad === 'colon' ? limpiaNombre(art.nombre) : art.nombre + ' (se cuenta en ' + unidadTxt(art.unidad, 2) + ')') : 'Sin escoger';
      el.classList.toggle('en-colones', enColones());
      nombreArt.classList.toggle('falta', !art);
      btnArt.textContent = art ? 'Cambiar artículo' : 'Escoger uno que ya existe';
      filaNombre.hidden = true; errorRubro.textContent = ''; if (art && art.categoria_id) rubro.value = art.categoria_id;
      el.querySelector('.inv-u-art').textContent = art ? unidadTxt(art.unidad, 2) + ' del artículo' : 'del artículo';
      cantidad.unidad(art?.unidad || ''); ponerUnidadCant();
      el.dataset.grupo = grupoDe(cat, art) || '';
      if (!cambiar) { pintarSem(); return; }
      // Valores por omisión de ese artículo: los de la sugerencia si es el mismo; si no, la regla del contrato (3.3)
      const mismo = art && sug.articulo_id === art.id;
      let fac = mismo && sug.factor != null ? Number(sug.factor) : sug.factor_sugerido != null ? Number(sug.factor_sugerido) : 1;
      // El nombre puede decir «8U» y la factura cobrar cada unidad suelta: si con ese número el costo por litro no es creíble y con 1 sí, se empieza en 1 (y se explica)
      notaAuto = '';
      if (pdfOk && !enColones()) { fac = Number(pdf.factor); } // decisión 12 nov 2026: si el PDF confirma cuántas unidades trae la línea, manda el PDF sobre la memoria de la vez pasada
      else if (iaAlta && !enColones() && !(mismo && sug.factor != null && sug.fuente === 'memoria') && sug.factor_sugerido == null) { fac = Number(iae.factor); } // alta + cita del PDF: parte de ahí (sigue pasando por la prueba de cordura)
      else if (!(mismo && sug.factor != null && sug.fuente === 'memoria') && fac !== 1) { const r0 = revisarConversion({ descripcion: l.descripcion, subtotal: l.subtotal_crc, cantidad: l.cantidad, factorActual: fac }, (n) => money(n)); fac = r0.factor; if (r0.cambiado) notaAuto = r0.aviso; }
      factor.value = String(fac).replace('.', ',');
      if (!cantidadTocada) cantidad.poner(Math.round(Number(l.cantidad) * fac * 1000) / 1000);
      ubic.value = (mismo && sug.ubicacion_id) || ubicacionPorOmision(art) || '';
      const ven = mismo ? sug.vence_en : venceDe(art);
      venceEditada = false; noVence.checked = true; vence.disabled = true; vence.value = ''; // decisión 10 nov 2026: no se maneja vencimiento al recibir
      if (enColones()) aplicarColones();
      pintarFactor(); pintarCosto(); pintarVence(); pintarSem();
    }
    // Comida preparada y suministros se llevan por su valor: la línea entra por lo que costó sin IVA (cada unidad de la factura trae su precio)
    function aplicarColones() {
      const q = Number(l.cantidad) || 1;
      const fac = Math.round((valorLinea() / q) * 1e6) / 1e6;
      factor.value = String(fac).replace('.', ',');
      cantidad.poner(valorLinea()); ponerUnidadCant();
      cantidadTocada = false;
      costoInput.value = '1'; costoDet.open = false;
    }
    function ubicacionPorOmision(a) {
      if (!a) return '';
      const c = (cat.categorias || []).find((x) => x.id === a.categoria_id);
      const activas = (cat.ubicaciones || []).filter((u) => u.activo !== false);
      if (c?.entrada_ubicacion_id && activas.some((u) => u.id === c.entrada_ubicacion_id)) return c.entrada_ubicacion_id;
      if (c?.entrada === 'local') return activas.find((u) => u.tipo === 'local' && u.sociedad_id === f.sociedad_id && u.predeterminada)?.id || '';
      return activas.find((u) => u.tipo === 'bodega' && u.predeterminada)?.id || '';
    }
    function venceDe(a) {
      if (!a || a.no_vence) return null;
      const c = (cat.categorias || []).find((x) => x.id === a.categoria_id);
      // vigencia_efectiva (de fx_inv_articulos) ya resolvió la de la categoría: null = no vence
      const vig = 'vigencia_efectiva' in a ? a.vigencia_efectiva : (a.vigencia_dias ?? c?.vigencia_dias);
      if (vig == null) return null;
      // La entrada cuenta desde la fecha de la factura y la vigencia son días completos contando ese día (7 = hasta el séptimo día; sale el octavo)
      const desde = f.fecha && ymdCR(f.fecha) < ctx.hoy ? ymdCR(f.fecha) : ctx.hoy;
      return sumaDias(desde, Math.max(Number(vig) - 1, 0));
    }
    const leerFactor = () => { const t = String(factor.value).trim().replace(',', '.'); return /^\d*(\.\d{0,6})?$/.test(t) && /\d/.test(t) ? Number(t) : NaN; };
    function pintarFactor() {
      const fv = leerFactor();
      if (!Number.isFinite(fv) || fv <= 0) { factorEco.textContent = 'Escriba cuántas trae cada una (mayor que cero, hasta 6 decimales). Si es lo mismo, escriba 1.'; factorEco.className = 'inv-eco mal'; pintarSem(); return; }
      factorEco.className = 'inv-eco';
      const rev = enColones() || (pdfOk && fv === Number(pdf.factor)) ? { aviso: '' } : revisarConversion({ descripcion: l.descripcion, subtotal: l.subtotal_crc, cantidad: l.cantidad, factorActual: fv }, (n) => money(n));
      // Si la persona escribió una conversión creíble no se le dice nada; si no lo es, se le explica con la cifra (no se cambia lo que escribió)
      const soloNota = !(rev.aviso && !rev.cambiado); avisoConv.textContent = rev.aviso && !rev.cambiado ? rev.aviso : (fv === 1 ? notaAuto : ''); avisoConv.classList.toggle('nota', soloNota && !!avisoConv.textContent); avisoConv.hidden = !avisoConv.textContent;
      factorEco.textContent = 'La factura dice ' + num(l.cantidad, 3) + ' × ' + num(fv, 6) + ' = ' + (art ? cantR(Math.round(Number(l.cantidad) * fv * 1000) / 1000, art.unidad) : num(Number(l.cantidad) * fv, 3)) + ' en total. ' + (Number(l.cantidad) > 1 ? 'Este número es POR CADA «' + (uFac(l) || 'unidad') + '», no el total: si cada una es 1 artículo, deje 1. ' : '') + 'Si llegó menos, corrija la cantidad.';
      pintarSem();
    }
    // 4 dic 2026: lo que entra en total (cantidad × costo) siempre a la vista y contra el neto de la factura, para ver de un vistazo que el monto completo entra
    function totalEntra(c) {
      const q = cantidad.leer(), t = Number.isFinite(q) && c != null ? Math.round(q * c * 100) / 100 : null;
      if (t == null) return '';
      const dif = Math.round((t - valorLinea()) * 100) / 100;
      return ' · Total que entra ' + money(t) + ' sin IVA' + (Math.abs(dif) <= Math.max(1, Number(l.cantidad) * 0.5) ? ' (igual a la factura)' : ' (la factura dice ' + money(valorLinea()) + ': hay ' + money(Math.abs(dif)) + (dif < 0 ? ' menos' : ' más') + ' que entra)');
    }
    function costoCalculado() {
      if (enColones()) return 1; // 25 nov 2026: entra por su valor, el costo es ₡1 por colón; el factor de empaque del texto («paq 100 unds») no cuenta
      const fv = leerFactor();
      if (!Number.isFinite(fv) || fv <= 0) return null;
      const mismo = art && sug.articulo_id === art.id && sug.factor != null && Number(sug.factor) === fv && sug.costo_unitario != null;
      return mismo ? Number(sug.costo_unitario) : Math.round(Number(l.subtotal_crc) / (Number(l.cantidad) * fv) * 1e5) / 1e5;
    }
    function pintarCosto() {
      const c = costoCalculado();
      costoTxtEl.textContent = c == null ? 'Se calcula al escribir la conversión.' : costoTxt(c) + ' por ' + unidadTxt(art?.unidad || 'unidad', 1) + ' (sale de la factura)';
      revisarCosto(c);
    }
    // Revisión por patrón: un costo muy lejos del precio de venta (o del costo anterior) casi siempre es un factor de caja mal escrito
    function revisarCosto(c) {
      costoAviso.hidden = true; costoAviso.textContent = '';
      relEl.hidden = true; relEl.textContent = '';
      if (c == null || !art || !(c > 0) || enColones()) return;
      const id = art.id;
      if (!refCosto.has(id)) {
        refCosto.set(id, null);
        refProm.set(id, inv.costoReferencia(id).then((r) => { refCosto.set(id, r || { hay: false }); }).catch(() => { refCosto.set(id, { hay: false }); }));
      }
      const r = refCosto.get(id);
      if (!r) {
        // 1 ene 2027 (bug corregido): antes, solo la primera línea que pedía la referencia de un artículo quedaba enganchada para repintarse cuando llegara;
        // cualquier otra línea de la misma factura con el MISMO artículo (frecuente en facturas de Femsa con líneas hermanas) se quedaba con el semáforo
        // a medio calcular para siempre y nunca entraba en «Recibir las listas», aunque se viera verde. Ahora cada línea que pide la referencia se
        // re-revisa sola cuando la respuesta (compartida, una sola llamada por artículo) llega, sin importar quién la pidió primero.
        refProm.get(id).then(() => { if (art && art.id === id) revisarCosto(costoCalculado()); });
        return;
      }
      if (!r.hay) return;
      let t = '';
      const v = Number(r.precio_venta_sin_iva);
      if (v > 0) { const pc = c / v * 100; relEl.textContent = 'Se vende a ' + money(v) + ' sin IVA y entra a ' + money(c) + ' sin IVA: el costo es el ' + num(pc, 0) + ' % del precio de venta' + (!banda ? '.' : pc >= banda.min && pc <= banda.max ? ' (relación normal).' : ' (fuera de lo normal, revise).'); relEl.hidden = false; }
      const hist = Number(r.costo_medio_anterior);
      if (v > 0) {
        const pct = c / v * 100;
        if (banda && (pct < banda.min || pct > banda.max)) t = 'Este costo es el ' + num(pct, 0) + ' % del precio de venta sin IVA (' + money(v) + '). Lo normal está entre ' + num(banda.min, 0) + ' % y ' + num(banda.max, 0) + ' %. Revise cuántas unidades trae cada «' + (uFac(l) || 'unidad') + '» de la factura: casi seguro la conversión está mal.';
      }
      if (!t && hist > 0 && Number(r.lotes_anteriores) >= 1) {
        const razon = c / hist;
        if (razon < 0.2 || razon > 5) t = 'Este costo es ' + num(razon, 1) + ' veces el costo de las compras anteriores (' + money(hist) + '). Revise la conversión de la caja.';
      }
      if (t) { costoAviso.textContent = t; costoAviso.hidden = false; }
      pintarSem();
    }
    factor.addEventListener('input', () => { if (!aplicando) opcionTocada = true; cantidadTocada = false; const fv = leerFactor(); if (Number.isFinite(fv) && fv > 0) cantidad.poner(Math.round(Number(l.cantidad) * fv * 1000) / 1000); pintarFactor(); pintarCosto(); cambio(); });
    // Sin artículo todavía: se crea con el nombre y el rubro de esta línea (o se usa el que ya tenga ese nombre) y se llenan solos la categoría, dónde se guarda y el vencimiento
    async function asegurarArticulo() {
      if (art) return true;
      if (!rubro.value) { errorRubro.textContent = 'Escoja el rubro de la línea ' + l.linea + ' para poder recibirla.'; abierta = true; tocada = true; pintarSem(); buscar.focus(); return false; }
      const nombre = nombreNuevo.value.trim();
      const crPre = (cat.categorias || []).find((x) => x.id === rubro.value);
      if ((!crPre || crPre.grupo === 'unitario') && nombre.length < 2) { errorRubro.textContent = 'Escriba el nombre del artículo (al menos 2 letras).'; abierta = true; tocada = true; pintarSem(); nombreNuevo.focus(); return false; }
      errorRubro.textContent = ''; rubro.disabled = nombreNuevo.disabled = true;
      try {
        const cr = (cat.categorias || []).find((x) => x.id === rubro.value);
        const porColones = !!cr && cr.grupo !== 'unitario';
        const nuevo = porColones
          ? (articulos.find((a) => a.categoria_id === rubro.value && a.unidad === 'colon' && a.activo !== false) || await inv.articuloRapido(cr.nombre + ' (en colones)', rubro.value, '', 'colon'))
          : await inv.articuloRapido(nombre, rubro.value, l.cabys || '', unidadSugerida(uFac(l)));
        ctx.articulos.olvidar();
        articulos = await ctx.articulos.lista(true);
        art = articulos.find((a) => a.id === nuevo.id) || nuevo;
        const facPrevio = factor.value, tocoPrevio = opcionTocada, cantTocada = cantidadTocada;
        pintarArticulo(true);
        if (tocoPrevio && facPrevio !== factor.value) { ponerFactor(Number(String(facPrevio).replace(',', '.'))); opcionTocada = true; cantidadTocada = cantTocada; }
        guardarEstado();
        return true;
      } catch (e) { errorRubro.textContent = (e && e.message) || 'No se pudo crear el artículo. Intente de nuevo.'; return false; }
      finally { rubro.disabled = nombreNuevo.disabled = false; }
    }
    async function escogerArticulo() {
      const opciones = articulos.filter((a) => a.activo !== false).map(opcionDeArticulo);
      const elegido = await elegirArticulo({
        titulo: 'Artículo para la línea ' + l.linea, opciones, sugerido: sug.articulo_id || null,
        ayuda: '«' + l.descripcion + '»' + (l.cabys ? ' · CABYS ' + l.cabys : '') + '. ' + (ctx.esAdmin ? '' : 'Si no está en la lista, pídale a un administrador que lo cree en «Catálogo».'),
        crear: ctx.esAdmin ? async (texto) => {
          const { formArticulo } = await import('./m_inv_catalogo.js');
          const nuevo = await formArticulo(ctx, null, { nombre: texto || l.descripcion.slice(0, 120), cabys: l.cabys || '', categoria_id: sug.categoria_id || '', unidad: unidadSugerida(uFac(l)) });
          if (!nuevo) return null;
          articulos = await ctx.articulos.lista(true);
          return opcionDeArticulo(articulos.find((a) => a.id === nuevo.id) || nuevo);
        } : null,
      });
      if (!elegido) return;
      art = elegido.a || articulos.find((a) => a.id === elegido.id) || null;
      opcionTocada = false; if (queNec) queSel = { id: 'otra', tipo: 'otra' };
      pintarArticulo(true);
      cambio(); guardarEstado();
    }
    function guardarEstado() {
      memoria.set(l.linea, { art, factor: factor.value, cantidad: cantidad.leer(), tocada: cantidadTocada, ubic: ubic.value, vence: vence.value, editada: venceEditada, noVence: noVence.checked, costoAbierto: costoDet.open, costo: costoInput.value, abierta, tocada2: tocada, que: queSel ? queSel.id : null, propOk });
    }
    function problema() {
      if (!art) return 'Línea ' + l.linea + ': escoja el artículo.';
      const fv = leerFactor();
      if (!Number.isFinite(fv) || fv <= 0 || fv > 99999999) return 'Línea ' + l.linea + ': revise la conversión (mayor que cero y hasta 99 999 999)' + (Number.isFinite(fv) ? '; ahora dice ' + num(fv, 6) : '; ahora está vacía o no es un número') + '.';
      if (!cantidad.valido()) return 'Línea ' + l.linea + ': revise la cantidad que entra.';
      if (!ubic.value) return 'Línea ' + l.linea + ': escoja dónde se guarda.';
      if (!noVence.checked) { if (!vence.value) return 'Línea ' + l.linea + ': escriba la fecha de vencimiento o marque «No vence».'; if (vence.value < ctx.hoy && venceEditada) return 'Línea ' + l.linea + ': la fecha de vencimiento no puede ser anterior a hoy.'; }
      if (costoDet.open && costoInput.value.trim()) { const c = leerMonto(costoInput.value); if (!Number.isFinite(c) || c < 0) return 'Línea ' + l.linea + ': el costo corregido no es un monto válido.'; }
      return '';
    }
    function enfocarProblema() { abierta = true; tocada = true; pintarSem(); el.scrollIntoView({ block: 'center' }); if (!art) buscar.focus({ preventScroll: true }); else if (cantidad.input && !cantidad.valido()) { mas.open = true; cantidad.input.focus({ preventScroll: true }); } }
    function datosLinea() {
      const x = { clave: f.clave, linea: l.linea, articulo_id: art.id, factor: String(leerFactor()), cantidad: cant(cantidad.leer()), ubicacion_id: ubic.value };
      if (noVence.checked) x.sin_vencimiento = true; else if (venceEditada) x.vence_en = vence.value;
      if (enColones()) x.costo_unitario = '1'; else if (costoDet.open && costoInput.value.trim()) x.costo_unitario = dinero(leerMonto(costoInput.value));
      return x;
    }

    if (bolsa) llenarRubros(bolsa); else if (art) bolsa = grupoDe(cat, art) || '';
    pintarArticulo(true); pintarBolsa(); pintarBotones();
    const previo = memoria.get(l.linea);
    if (previo) {
      if (previo.art) { art = articulos.find((a) => a.id === previo.art.id) || previo.art; pintarArticulo(false); }
      factor.value = previo.factor; cantidadTocada = previo.tocada;
      if (Number.isFinite(previo.cantidad)) cantidad.poner(previo.cantidad);
      ubic.value = previo.ubic; vence.value = ''; venceEditada = false; noVence.checked = true; vence.disabled = true;
      costoDet.open = previo.costoAbierto; costoInput.value = previo.costo;
      // 25 nov 2026: lo guardado de antes no puede dejar un artículo en colones con un factor de empaque o una cantidad ajena al valor de la línea; si la persona no escribió la cantidad, vuelve al valor
      if (enColones()) { const q0 = Number(l.cantidad) || 1; factor.value = String(Math.round((valorLinea() / q0) * 1e6) / 1e6).replace('.', ','); if (!cantidadTocada || !cantidad.valido()) { cantidad.poner(valorLinea()); cantidadTocada = false; } costoInput.value = '1'; costoDet.open = false; if (!ubic.value) ubic.value = (sug.articulo_id === art.id && sug.ubicacion_id) || ubicacionPorOmision(art) || ''; }
      pintarFactor(); pintarCosto(); pintarVence();
    }
    // Sin artículo escogido y sin conversión sugerida, el campo no se deja vacío: si el texto no trae presentación, cada unidad de la factura es una unidad del artículo (1)
    if (!art && !String(factor.value).trim()) { factor.value = String(sug.factor_sugerido != null ? sug.factor_sugerido : 1).replace('.', ','); pintarFactor(); pintarCosto(); }
    factorInicial = leerFactor();
    pintarSem();
    el.addEventListener('change', () => setTimeout(pintarBotones, 0));
    el.addEventListener('input', guardarEstado); el.addEventListener('change', guardarEstado); costoDet.addEventListener('toggle', guardarEstado);
    btnCambiar.addEventListener('click', guardarEstado);
    // Cómo se leyó esta línea, para «Ver cómo leí la factura»: lo que dice la factura, lo que dice el PDF y por qué quedó lista o con duda
    function leyo() {
      const pt = pdfTextos();
      return h('li', h('strong', 'Línea ' + l.linea + ': ' + l.descripcion),
        h('small', 'En la factura: ' + num(l.cantidad, 3) + ' ' + uFac(l) + ' a ' + costoTxt(l.costo_unitario_factura) + ' cada una, sin IVA' + (pdf && pdf.codigo ? ' · código del proveedor ' + pdf.codigo : '') + (l.cabys ? ' · CABYS ' + l.cabys : '')),
        pt.l1 ? h('small', pt.l1) : null, pt.l2 ? h('small', pt.l2) : null,
        h('small', (modo === 'lista' ? 'Lista: ' : 'Duda: ') + sem.razon),
        sugTxt ? h('small', 'Sugerencia del sistema: ' + sugTxt) : null,
        ia ? h('small', 'Claude (' + iaModelo + '): ' + ia.razon) : null);
    }
    return {
      el,
      semaforo: () => sem,
      verde: () => sem.nivel === 'verde',
      porColones: () => { const g = grupoDeRubro(rubro.value) || (art && grupoDe(cat, art)) || ''; return !!g && g !== 'unitario'; },
      sugerida: () => !!rubro.value && !sug.no_inventario && sug.fuente !== 'servicio' && !!(sug.categoria_id || art),
      // Segura = lo que «Aceptar las líneas seguras» recibe: las verdes y la comida preparada o suministro con rubro sugerido (entran por su valor: no hay conversión que revisar)
      segura: esSegura,
      enLista: () => modo === 'lista',
      // Para la prueba de cordura y las líneas hermanas de la misma factura
      articuloId: () => (art ? art.id : null),
      factorActual: () => (art && !enColones() ? leerFactor() : NaN),
      referencias: () => (art && refProm.get(art.id)) || Promise.resolve(),
      marcarHermanas, repintar: () => pintarSem(),
      revisarHermanas: () => { if (marcarHermanas()) pintarSem(); },
      leyo,
      tieneArticulo: () => !!art,
      aliasInfo,
      preparar: asegurarArticulo,
      alCambiar: (fn) => avisarCambio.push(fn),
      linea: l.linea, problema, enfocarProblema, datos: datosLinea,
    };
  }
  function sugerenciaTxt(s) {
    if (!s || !s.fuente) return null;
    if (s.no_inventario) return (s.fuente === 'memoria' ? 'la vez pasada esto se marcó «No es de inventario»' : s.fuente === 'servicio' ? 'parece un servicio: normalmente no es de inventario' : 'por su CABYS normalmente no es de inventario') + (s.motivo ? ' (' + s.motivo + ')' : '') + '. Si es así, toque «No es de inventario».';
    if (s.articulo) return limpiaNombre(s.articulo) + ' (' + FUENTES[s.fuente] + (s.factor != null && s.fuente === 'memoria' ? ', cada una trae ' + num(s.factor, 6) + ' ' + unidadTxt(s.unidad, s.factor) : s.factor_sugerido != null ? ', por el nombre parece que cada una trae ' + num(s.factor_sugerido, 6) + ' ' + unidadTxt(s.unidad, s.factor_sugerido) : '') + ').';
    if (s.categoria) return 'por su CABYS parece del rubro «' + s.categoria + '». Al recibirla el artículo se crea solo en ese rubro (en unitarios, escoja primero el producto del menú que se vende; si ya existe un artículo, cámbielo arriba).';
    return null;
  }

  /* ---------- Una línea ya decidida: recibida, «No es de inventario» o que no aplica (una sola línea cada una) ---------- */
  function lineaDecidida(f, l) {
    const quien = (l.decidido_por_nombre || l.decidido_por) ? ' · ' + (l.decidido_por_nombre || l.decidido_por) + (l.decidido_en ? ', ' + fechaHora(l.decidido_en) : '') : '';
    const zona = h('div.rc-zona');
    if (l.estado === 'recibida') {
      const r = l.recepcion || {};
      const deshacer = ctx.esAdmin ? h('button.btn.peligro', { type: 'button', onclick: () => pedirDeshacerRecepcion(f, l, () => cargar()) }, 'Deshacer la recepción') : null;
      return h('article.inv-linea.rc-dec.decidida.recibida', { 'data-linea': l.linea },
        h('span.chip.ok', 'Recibida'),
        h('div.rc-dec-txt', h('strong', 'Línea ' + l.linea + ': ' + l.descripcion),
          h('small', `${limpiaNombre(r.articulo) || 'Artículo'}: ${cantR(r.cantidad, r.unidad)} a ${r.ubicacion || 'sin dato'}` + '' + (r.costo_unitario != null && r.unidad !== 'colon' ? ', ' + costoTxt(r.costo_unitario) + ' por ' + unidadTxt(r.unidad, 1) + ' sin IVA' : '') + quien),
          r.lote_estado && r.lote_estado !== 'activo' ? h('small.tenue', 'El lote está ' + ({ agotado: 'agotado (ya se usó todo)', vencido: 'con el plazo cumplido', anulado: 'anulado' })[r.lote_estado] + (r.lote_cantidad_actual != null ? ' · quedan ' + cantR(r.lote_cantidad_actual, r.unidad) : '') + '.') : null),
        deshacer ? h('div.rc-dec-acc', deshacer, zona) : null);
    }
    if (l.estado === 'ignorada') {
      const { boton } = botonSeguro('Deshacer', '', { zona, ocupado: 'Deshaciendo…', hacer: (idem) => inv.deshacerIgnorar(f.clave, [l.linea], idem), alTerminar: (r, { repetida }) => { toastOk('La línea ' + l.linea + ' volvió a «Por recibir».' + repetidaTxt(repetida)); return cargar(); } });
      boton.setAttribute('aria-label', 'Deshacer: la línea ' + l.linea + ' vuelve a «Por recibir»');
      return h('article.inv-linea.rc-dec.decidida.ignorada', { 'data-linea': l.linea },
        h('span.chip', 'No es de inventario'),
        h('div.rc-dec-txt', h('strong', 'Línea ' + l.linea + ': ' + l.descripcion), h('small', (l.motivo ? 'Motivo: ' + l.motivo : 'Sin motivo') + quien)),
        h('div.rc-dec-acc', boton, zona));
    }
    return h('article.inv-linea.rc-dec.decidida.no-aplica', { 'data-linea': l.linea },
      h('span.chip', 'No aplica'),
      h('div.rc-dec-txt', h('strong', 'Línea ' + l.linea + ': ' + l.descripcion), h('small', Number(l.cantidad) > 0 ? 'Este tipo de documento no entra al inventario.' : 'La línea trae cantidad cero: no hay nada que recibir.')));
  }
  // Administrador: deshacer una recepción (solo si el lote está intacto). Motivo obligatorio.
  function pedirDeshacerRecepcion(f, l, alTerminar) {
    const motivo = h('input.campo', { type: 'text', maxlength: 200, 'aria-label': 'Motivo', placeholder: 'Por ejemplo: se escogió el artículo equivocado' });
    const zona = h('div');
    const ok = h('button.btn.peligro', { type: 'button' }, 'Sí, deshacer la recepción');
    const acc = accionSegura({ boton: ok, zona, ocupado: 'Deshaciendo…',
      hacer: (idem) => { const m = motivo.value.trim(); if (m.length < 3) { motivo.focus(); throw new Error('Escriba el motivo (al menos 3 letras).'); } return inv.recepcionDeshacer(f.clave, l.linea, m, idem); },
      alTerminar: (r, { repetida }) => { d.cerrar(); toastOk('Se deshizo la recepción de la línea ' + l.linea + ': volvió a «Por recibir».' + repetidaTxt(repetida)); alTerminar?.(); } });
    ok.addEventListener('click', () => acc.ejecutar());
    const d = dialogo({ titulo: 'Deshacer la recepción', ancho: 540, contenido: [
      h('p', `La línea ${l.linea} («${l.descripcion}») sale del inventario y vuelve a «Por recibir». Solo se puede si nadie ha usado ni trasladado ese lote.`),
      h('label.etq', 'Motivo (obligatorio)', motivo), zona], botones: [{ texto: 'No, volver', onclick: (c) => c() }] });
    d.el.querySelector('.modal-pie').append(ok);
  }

  await cargar(true);
}
