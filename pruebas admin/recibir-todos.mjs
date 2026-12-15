// Prueba de «Por recibir» para TODOS los productos (16 dic 2026): cada línea es una fila «lista» o UNA pregunta con respuestas calculadas; ninguna con formulario abierto.
// Las líneas están armadas a partir de las pendientes reales de producción (solo lectura), con proveedores y precios genéricos. Nada sale a internet ni toca producción.
// Uso: cd "pruebas admin" && node recibir-todos.mjs   (CAPTURAS=ruta cambia dónde guarda las imágenes)
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { nuevaPagina, medir } from './arnes.mjs';
const salida = path.resolve(process.env.CAPTURAS || 'resultados-recibir-todos');
fs.mkdirSync(salida, { recursive: true });
const nav = await chromium.launch({ channel: 'chrome' });
let fallos = 0;
const bien = (cond, msg) => { console.log((cond ? '  ok   ' : '  FALLA ') + msg); if (!cond) fallos++; };
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
const CLAVE = '6'.repeat(50);

const C = (id, nombre, grupo, entrada = 'bodega') => ({ id, nombre, grupo, activo: true, entrada });
const cat = { config: { costo_precio_min: 25, costo_precio_max: 60 },
  categorias: [C('c-gas', 'Gaseosas y refrescos', 'unitario', 'local'), C('c-ene', 'Energéticas y maltas', 'unitario', 'local'), C('c-yog', 'Yogures y lácteos', 'unitario', 'local'),
    C('c-car', 'Carnes y pescados', 'comida_preparada'), C('c-emb', 'Embutidos', 'comida_preparada'), C('c-cond', 'Condimentos y salsas', 'comida_preparada'), C('c-cer', 'Cereales, granos y pastas', 'comida_preparada'),
    C('c-fru', 'Frutas y verduras', 'comida_preparada'), C('c-sna', 'Snacks y paquetillos', 'pulperia', 'local'), C('c-dul', 'Caramelos y dulces', 'pulperia', 'local'),
    C('c-des', 'Desechables y empaques', 'suministro'), C('c-lim', 'Químicos y limpieza', 'suministro')],
  ubicaciones: [{ id: 'ub-soda', nombre: 'Local Soda', tipo: 'local', sociedad_id: 'soc-soda', predeterminada: true, activo: true }, { id: 'ub-bod', nombre: 'Bodega central', tipo: 'bodega', predeterminada: true, activo: true }] };
const A = (id, nombre, unidad, categoria_id) => ({ id, nombre, unidad, categoria_id, activo: true });
const arts = [A('a-coca', 'Coca-Cola 355 mL PET', 'botella', 'c-gas'), A('a-gato', 'Gatorade Cero sabores 600 mL', 'botella', 'c-ene'), A('a-yog', 'Yogurt griego 150 g', 'unidad', 'c-yog'),
  A('a-pan', 'Pan blanco grande 550 g', 'unidad', 'c-gas'), A('a-serv', 'Servilletas ECO', 'paquete', 'c-des'), A('a-coca2', 'Coca-Cola Original 355 mL', 'botella', 'c-gas'),
  A('a-carn', 'Carnes y pescados (en colones)', 'colon', 'c-car'), A('a-emb', 'Embutidos (en colones)', 'colon', 'c-emb'), A('a-dul', 'Caramelos y dulces (en colones)', 'colon', 'c-dul'),
  A('a-cond', 'Condimentos y salsas (en colones)', 'colon', 'c-cond'), A('a-cer', 'Cereales, granos y pastas (en colones)', 'colon', 'c-cer'), A('a-des', 'Desechables y empaques (en colones)', 'colon', 'c-des'),
  A('a-lim', 'Químicos y limpieza (en colones)', 'colon', 'c-lim'), A('a-fru', 'Frutas y verduras (en colones)', 'colon', 'c-fru')];
const refs = { 'a-coca': [663.72, 1800], 'a-gato': [15.0, 40], 'a-pan': [400, 700], 'a-coca2': [442.48, 1100], 'a-serv': [1500, 2500], 'a-yog': [2400, 3000] };
const sg = (fuente, o = {}) => ({ fuente, articulo_id: null, articulo: null, unidad: null, factor: null, factor_sugerido: null, categoria_id: null, ubicacion_id: null, no_inventario: false, costo_unitario: null, ...o });
const sv = (art, nombre, unidad, factor, catId, f = 'memoria') => sg(f, { articulo_id: art, articulo: nombre, unidad, factor, categoria_id: catId });
const L = (n, d, q, u, sub, cabys, sugerencia) => ({ linea: n, descripcion: d, cantidad: q, unidad: u, costo_unitario_factura: Math.round(sub / q * 1e5) / 1e5, subtotal_crc: sub, tarifa_iva: 13, cabys, cabys_descripcion: 'Descripción CABYS', estado: 'pendiente', sugerencia, pdf: { estado: 'sin_pista' } });
// esperado: 'lista' o 'pregunta' (+ qué trae)
const lineas = [
  L(1, 'REFRESCO GASEOSO SABORES 600 ML', 60, 'Unid', 39823.01, '2449001000000', sv('a-coca', 'Coca-Cola 355 mL PET', 'botella', 1, 'c-gas')),
  L(2, '12R22.5 SD767', 4, 'Unid', 513274.36, '2511000000000', {}),
  L(3, 'Sunfrut Ora', 1, 'Unid', 4685.84, '2202900000000', sg('cabys', { categoria_id: 'c-gas', categoria: 'Gaseosas y refrescos' })),
  L(4, 'Charmin', 1, 'Unid', 8113.86, '3260000000000', {}),
  L(5, 'Gatorade', 1, 'Unid', 14154.87, '2202990000000', sv('a-gato', 'Gatorade Cero sabores 600 mL', 'botella', null, 'c-ene', 'articulo_cabys')),
  L(6, 'Molida Res', 2.446, 'Kg', 11019.11, '2111000000000', sg('cabys', { categoria_id: 'c-car', categoria: 'Carnes y pescados' })),
  L(7, 'YogurtGriego', 1, 'Unid', 2473.45, '2292000000000', sg('cabys', { categoria_id: 'c-yog', categoria: 'Yogures y lácteos' })),
  L(8, 'Tinta HP664', 1, 'Unid', 13269.91, '4521000000000', sg('cabys', { no_inventario: true })),
  L(9, 'TOCINETA REBANADA CRUDA SMITHFIELD 1/6.8 KG', 1, 'Otros', 30659.46, '2112000000000', sv('a-emb', 'Embutidos (en colones)', 'colon', 30659.46, 'c-emb', 'memoria_cabys')),
  L(10, 'SALSA BARBACOA ZAFRÁN 1/1 GAL.', 2, 'Gal', 10902, '2391000000000', sg('cabys', { categoria_id: 'c-cond', categoria: 'Condimentos y salsas' })),
  L(11, 'TOALLA MANO SCOTT BASIC AIRFLEX 4/200 MT', 1, 'Otros', 17617.96, '3212000000000', sg('cabys', { categoria_id: 'c-des', categoria: 'Desechables y empaques' })),
  L(12, 'HARINA GEMINA BOLLO FINO 1/25KG', 1, 'Otros', 12626.45, '2311000000000', sv('a-cer', 'Cereales, granos y pastas (en colones)', 'colon', 12626.45, 'c-cer', 'memoria_cabys')),
  L(13, 'COLADOR CHINO 10PULG. GRUESO ACERO WINCO 1/1', 1, 'Unid', 21607.32, '4281000000000', sg('cabys', { no_inventario: true })),
  L(14, 'CHULETA ENTERA CERDO 2/9 KG APROX (P/KG)', 41.85, 'Kg', 62230.95, '2113000000000', sg('cabys', { categoria_id: 'c-car', categoria: 'Carnes y pescados' })),
  L(15, 'ZANAHORIA KILO', 2.17, 'Unid', 2782.33, '2131000000000', sg('cabys', { categoria_id: 'c-fru', categoria: 'Frutas y verduras' })),
  L(16, 'LAVAP. IREX MANZANA 1000G', 6, 'Unid', 8415.93, '3531000000000', sg('cabys', { categoria_id: 'c-lim', categoria: 'Químicos y limpieza' })),
  L(17, 'COCA COLA ORIGINAL 355ML', 1, 'Unid', 442.48, '2202100000000', sv('a-coca2', 'Coca-Cola Original 355 mL', 'botella', null, 'c-gas', 'nombre')),
  L(18, 'PAN BREDDY BLANCO GRANDE 550 G', 1, 'Unid', 1039.6, '2341000000000', sv('a-pan', 'Pan blanco grande 550 g', 'unidad', null, 'c-gas', 'nombre')),
  L(19, 'POWERADE ZERO 591ML', 12, 'Unid', 9292.04, '2202990000001', sg('cabys', { categoria_id: 'c-gas', categoria: 'Gaseosas y refrescos' })),
  L(20, 'SERVILLETA ECO PAQ', 3, 'Unid', 4500, '', {}),
  L(21, 'ESCAMADOR 36 CMS', 1, 'Unid', 1345.14, '', {}),
  L(22, 'Cajetas de Coquitos.', 30, 'Unid', 7302, '2341000000001', sv('a-dul', 'Caramelos y dulces (en colones)', 'colon', 243.4, 'c-dul', 'memoria')),
  L(23, 'FILTRO PAPEL P/ACEITE CONICO 1/50UN #56109', 1, 'Otros', 4580.1, '3212000000001', sg('cabys', { categoria_id: 'c-des', categoria: 'Desechables y empaques', factor_sugerido: 50 })),
];
const ESPERADO = { 1: 'lista', 2: 'sin pista', 3: 'que', 4: 'sin pista', 5: 'que', 6: 'lista', 7: 'que', 8: 'noinv', 9: 'lista', 10: 'lista', 11: 'lista', 12: 'lista', 13: 'noinv', 14: 'lista', 15: 'lista', 16: 'lista', 17: 'conv', 18: 'costo', 19: 'que+conv', 20: 'que', 21: 'sin pista', 22: 'lista', 23: 'lista' };
const total = lineas.reduce((s, x) => s + x.subtotal_crc, 0);
const cuadre = { xml_total: total * 1.13, xml_neto: total, xml_iva: total * 0.13, lineas_total: total, cuadra_xml: true, cuadra_entrada: true, recibidas_n: 0, recibidas_entrado: 0, recibidas_neto: 0, ignoradas_n: 0, pendientes_n: lineas.length, pendientes_neto: total, pdf: { estado: 'coincide' } };
const datosApp = { cat, arts, hoy };

for (const [perfil, vista, tactil] of [['escritorio', { width: 1280, height: 1500 }, false], ['celular', { width: 390, height: 2900 }, true]]) {
  console.log('== ' + perfil);
  const { ctx, pag, errores } = await nuevaPagina(nav, vista, tactil);
  const decididas = new Map(), llamadas = [], ignoradas = [], rapidos = [];
  await ctx.route('**/rest/v1/rpc/*', async (ruta) => {
    const q = ruta.request(); if (q.method() !== 'POST') return ruta.fallback();
    const nombre = new URL(q.url()).pathname.split('/').pop(); let args = {}; try { args = JSON.parse(q.postData() || '{}'); } catch { /* sin cuerpo */ }
    const json = (cuerpo) => ruta.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
    if (nombre === 'fx_inv_factura') return json({ factura: { clave: CLAVE, proveedor_nombre: 'Proveedor de prueba S.A.', proveedor_cedula: '3101000000', tipo: 'FE', consecutivo: '00100001010000000456', fecha: hoy + 'T12:00:00-06:00', total: total * 1.13, moneda: 'CRC', sociedad_id: 'soc-soda', sociedad_nombre: 'Soda La Bomba', sociedad_codigo: 'soda', puede_recibir: true, estado_contable: { estado: 'aceptada', texto: 'Aceptada' }, cuadre },
      lineas: lineas.map((l) => decididas.has(l.linea) ? { ...l, estado: decididas.get(l.linea), recepcion: { articulo: 'Artículo de prueba', cantidad: 1, unidad: 'unidad', ubicacion: 'Local Soda', costo_unitario: 1 } } : l), notas_proveedor: [] });
    if (nombre === 'fx_ia_propuestas') return json([]);
    if (nombre === 'fx_inv_costo_referencia') { const r = refs[args.p_articulo]; return json(r ? { hay: true, costo_medio_anterior: r[0], lotes_anteriores: 4, precio_venta_sin_iva: r[1] } : { hay: false }); }
    if (nombre === 'fx_inv_articulo_rapido') { rapidos.push(args); return json({ id: 'a-nuevo-' + rapidos.length, nombre: args.p_nombre, unidad: args.p_unidad || 'unidad', categoria_id: args.p_categoria_id, activo: true }); }
    if (nombre === 'fx_inv_ignorar') { ignoradas.push(args); (args.p_lineas || []).forEach((n) => decididas.set(n, 'ignorada')); return json({ ignoradas: args.p_lineas || [], omitidas: [] }); }
    if (nombre === 'fx_inv_recibir') { llamadas.push(args); (args.p_lineas || []).forEach((x) => decididas.set(x.linea, 'recibida')); return json({ recibidas: (args.p_lineas || []).map((x) => ({ linea: x.linea, articulo: 'Artículo de prueba', cantidad: x.cantidad, unidad: 'unidad', ubicacion: 'Local Soda', costo_unitario: 1, valor: 1 })), avisos: [] }); }
    return ruta.fallback();
  });
  await pag.goto('http://127.0.0.1:8131/facturacion/index.html', { waitUntil: 'load' });
  await pag.waitForTimeout(800);
  await pag.evaluate(async (d) => {
    const { cargarCss } = await import('/facturacion/js/m_inv_comun.js');
    await cargarCss();
    const { abrirFactura } = await import('/facturacion/js/m_inv_recibir.js');
    const ctx = { cat: d.cat, articulos: { lista: async () => d.arts, olvidar() {} }, esAdmin: false, hoy: d.hoy, app: { socId: 'soc-soda', ir() {} }, abrir() {} };
    window.__prueba = abrirFactura(ctx, '6'.repeat(50));
  }, datosApp);
  await pag.waitForSelector('.rc-lin', { timeout: 8000 });
  await pag.waitForTimeout(1200);
  const lin = (n) => pag.locator('.rc-lin[data-linea="' + n + '"]');

  // 1) Ninguna línea con formulario abierto por defecto
  const abiertas = await pag.locator('.rc-lin .rc-panel').evaluateAll((els) => els.filter((e) => !e.hidden && e.getBoundingClientRect().height > 0).map((e) => e.closest('.rc-lin').dataset.linea));
  bien(abiertas.length === 0, 'ninguna línea abre el formulario por defecto (abiertas: ' + JSON.stringify(abiertas) + ')');
  const campos = await pag.locator('.rc-lin:not([data-modo="lista"]) select:visible, .rc-lin:not([data-modo="lista"]) .inv-num:visible').count();
  bien(campos === 0, 'ningún selector ni campo de conversión visible en las preguntas (' + campos + ')');
  const nListas = await pag.locator('.rc-lin[data-modo="lista"]').count(), nPreg = await pag.locator('.rc-lin[data-modo="pregunta"]').count();
  const esperLista = Object.values(ESPERADO).filter((x) => x === 'lista').length;
  bien(nListas === esperLista && nListas + nPreg === lineas.length, 'listas: ' + nListas + ' (esperadas ' + esperLista + '), preguntas: ' + nPreg + ' (' + lineas.length + ' en total)');
  bien(!/Falta escoger el rubro|Falta completar|falta completar|Revise la conversión|veces el costo de las compras anteriores/.test(await pag.locator('.rc-factura').innerText()), 'sin alertas rojas sueltas («Falta escoger el rubro», «falta completar», «veces el costo»)');
  bien((await pag.locator('.rc-aceptar').first().textContent()).trim() === 'Recibir las ' + esperLista + ' listas', 'un solo botón de listas: «' + (await pag.locator('.rc-aceptar').first().textContent()).trim() + '»');
  // 2) Cada pregunta trae su botón y respuestas
  for (const [n, tipo] of Object.entries(ESPERADO)) {
    if (tipo === 'lista') continue;
    const el = lin(n);
    const txt = (await el.locator('.rc-pregunta').innerText()).replace(/\n+/g, ' | ');
    const nOps = await el.locator('.rc-op:visible').count(), btn = (await el.locator('.rc-q-acc .btn').first().textContent()).trim();
    const dis = await el.locator('.rc-q-acc .btn').first().isDisabled();
    console.log('    L' + n + ' [' + tipo + '] ' + nOps + ' resp · botón «' + btn + '»' + (dis ? ' (apagado)' : '') + ' :: ' + txt.slice(0, 260));
    bien(nOps >= 1 || tipo === 'sin pista', 'L' + n + ' tiene respuestas visibles');
    if (tipo === 'sin pista') bien(await el.locator('.rc-busca-in:visible').count() === 1 && /¿Qué es esto\?/.test(txt), 'L' + n + ' pregunta «¿Qué es esto?» con buscador compacto');
    if (tipo === 'que' || tipo === 'que+conv') bien(/Otra cosa/.test(txt) && /¿Qué es\?/.test(txt), 'L' + n + ' trae «Otra cosa»');
  }
  // 3) Casos
  const t = async (n) => (await lin(n).locator('.rc-pregunta').innerText()).replace(/\n+/g, ' | ');
  const bt = async (n) => (await lin(n).locator('.rc-q-acc .btn').first().textContent()).trim();
  bien(/Es Servilletas ECO/.test(await t(20)) && (await bt(20)) === 'Recibir como Servilletas ECO', 'L20: «Es Servilletas ECO» y el botón «Recibir como Servilletas ECO» (' + await bt(20) + ')');
  bien(/Es Sunfrut Ora \(producto nuevo\)[\s\S]*Va a Local Soda · Gaseosas y refrescos/.test(await t(3)), 'L3: «Es Sunfrut Ora (producto nuevo)», va a Local Soda · Gaseosas y refrescos');
  bien(/Es Gatorade Cero sabores 600 mL/.test(await t(5)) && /Energéticas y maltas/.test(await t(5)), 'L5: propone el artículo de Gatorade por su CABYS');
  bien(/Es Yogurt griego 150 g/.test(await t(7)), 'L7: «YogurtGriego» se parece al artículo «Yogurt griego 150 g»');
  bien(/No es de inventario/.test(await t(8)) && (await bt(8)) === 'Marcar «No es de inventario»', 'L8: Tinta, «No es de inventario» como respuesta más probable');
  bien(/¿Es así\?/.test(await t(17)) && /Sí, es así|Elegida/.test(await t(17)) && (await bt(17)) === 'Recibir 1 botella', 'L17: una sola conversión, propuesta en una línea y botón «' + await bt(17) + '»');
  bien(/El costo se aleja/.test(await t(18)) && await lin(18).locator('.rc-q-acc .btn').first().isDisabled(), 'L18: costo raro es una respuesta a confirmar y el botón espera (' + (await t(18)).slice(0, 120) + ')');
  bien(/12 unidades/.test(await t(19)) && /Es Powerade Zero/i.test(await t(19)), 'L19: pregunta qué es y cuánto entra (12 unidades)');
  await pag.screenshot({ path: path.join(salida, `${perfil} 1 inicio.png`), fullPage: false });
  await pag.locator('.rc-lineas-lista').screenshot({ path: path.join(salida, `${perfil} 2 todas las lineas.png`) });

  // 4) Botones llaman a lo de siempre
  await lin(20).locator('.rc-q-acc .btn').click(); await pag.waitForTimeout(800);
  let u = llamadas[llamadas.length - 1]?.p_lineas || [];
  bien(u.length === 1 && u[0].linea === 20 && u[0].articulo_id === 'a-serv' && u[0].factor === '1' && u[0].cantidad === '3', 'L20 recibe con fx_inv_recibir: artículo a-serv, factor 1, cantidad 3: ' + JSON.stringify(u));
  await lin(19).locator('.rc-q-acc .btn').click(); await pag.waitForTimeout(900);
  u = llamadas[llamadas.length - 1]?.p_lineas || [];
  bien(rapidos.length === 1 && rapidos[0].p_categoria_id === 'c-gas' && u.length === 1 && u[0].linea === 19 && /^a-nuevo-/.test(u[0].articulo_id) && u[0].factor === '1' && u[0].cantidad === '12', 'L19 crea el artículo en Gaseosas y recibe 12 con factor 1: ' + JSON.stringify(rapidos.map((x) => x.p_nombre)) + ' ' + JSON.stringify(u));
  await lin(18).locator('.rc-op').first().click(); await pag.waitForTimeout(300);
  bien(!(await lin(18).locator('.rc-q-acc .btn').first().isDisabled()), 'L18: al confirmar la propuesta el botón se habilita');
  await lin(18).locator('.rc-q-acc .btn').click(); await pag.waitForTimeout(800);
  u = llamadas[llamadas.length - 1]?.p_lineas || [];
  bien(u.length === 1 && u[0].linea === 18 && u[0].articulo_id === 'a-pan' && u[0].factor === '1', 'L18 recibe tras confirmar: ' + JSON.stringify(u));
  await lin(8).locator('.rc-q-acc .btn').click(); await pag.waitForTimeout(800);
  bien(ignoradas.length === 1 && JSON.stringify(ignoradas[0].p_lineas) === '[8]', 'L8 «No es de inventario» llama a fx_inv_ignorar con la línea 8: ' + JSON.stringify(ignoradas[0] && ignoradas[0].p_lineas));
  // sin pista: buscar y elegir, o «No es de inventario»
  await lin(2).locator('.rc-busca-in').fill('coca'); await pag.waitForTimeout(200);
  bien(await lin(2).locator('.rc-busca-op').count() >= 1, 'L2: el buscador compacto encuentra artículos al escribir');
  await lin(2).locator('.rc-busca-op').first().click(); await pag.waitForTimeout(300);
  bien(/Recibir como/.test(await bt(2)), 'L2: al elegir un artículo el botón dice «' + await bt(2) + '»');
  await lin(4).locator('.rc-op-otra').first().click(); await pag.waitForTimeout(300);
  bien(await lin(4).locator('.rc-panel').isVisible(), 'L4: «Otra cosa» abre «Cambiar» (rubro, artículo y conversión)');
  await pag.screenshot({ path: path.join(salida, `${perfil} 3 despues de recibir y otra cosa.png`) });
  await pag.locator('.rc-aceptar').first().click(); await pag.waitForTimeout(1000);
  u = llamadas[llamadas.length - 1]?.p_lineas || [];
  bien(u.length === esperLista && u.every((x) => ESPERADO[x.linea] === 'lista'), '«Recibir las ' + esperLista + ' listas» manda solo las listas en una sola llamada: ' + u.map((x) => x.linea).join(','));
  const m = await medir(pag);
  const modalAncho = await pag.evaluate(() => { const c = document.querySelector('.modal-cuerpo'); return c ? { sw: c.scrollWidth, cw: c.clientWidth } : null; });
  bien(!m.desborde && !m.desliza.length && !m.fuera.length && (!modalAncho || modalAncho.sw <= modalAncho.cw + 1), 'sin scroll horizontal (' + JSON.stringify({ desborde: m.desborde, desliza: m.desliza, fuera: m.fuera, modalAncho }) + ')');
  await pag.screenshot({ path: path.join(salida, `${perfil} 4 final.png`) });
  bien(errores.length === 0, 'sin errores de consola' + (errores.length ? ': ' + errores.slice(0, 3).join(' | ') : ''));
  await ctx.close();
}
await nav.close();
console.log(fallos ? 'FALLOS ' + fallos : 'TODO BIEN');
process.exit(fallos ? 1 : 0);
