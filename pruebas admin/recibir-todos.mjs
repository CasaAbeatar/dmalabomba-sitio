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
  A('a-lim', 'Químicos y limpieza (en colones)', 'colon', 'c-lim'), A('a-fru', 'Frutas y verduras (en colones)', 'colon', 'c-fru'),
  // Casos de la auditoría de unidades (15 dic 2026)
  A('a-sunf', 'Sunfrut Naranja 1 L', 'botella', 'c-gas'), A('a-fanta', 'Fanta Uva 3 L PET', 'botella', 'c-gas'), A('a-coca15', 'Coca-Cola 1,5 L PET', 'botella', 'c-gas'),
  A('a-cielo', 'Cielo Toronja 670 mL', 'botella', 'c-gas'), A('a-electro', 'Electrolife Mora Azul 625 mL', 'botella', 'c-ene')];
const refs = { 'a-coca': [663.72, 1800], 'a-gato': [15.0, 40], 'a-pan': [400, 700], 'a-coca2': [442.48, 1100], 'a-serv': [1500, 2500], 'a-yog': [2400, 3000],
  'a-sunf': [780.97, 1500], 'a-fanta': [1843.66, 3200], 'a-coca15': [958.7, 1800], 'a-cielo': [283.19, 700], 'a-electro': [1430, 1900] };
const sg = (fuente, o = {}) => ({ fuente, articulo_id: null, articulo: null, unidad: null, factor: null, factor_sugerido: null, categoria_id: null, ubicacion_id: null, no_inventario: false, costo_unitario: null, ...o });
const sv = (art, nombre, unidad, factor, catId, f = 'memoria') => sg(f, { articulo_id: art, articulo: nombre, unidad, factor, categoria_id: catId });
const L = (n, d, q, u, sub, cabys, sugerencia, pdf = { estado: 'sin_pista' }) => ({ linea: n, descripcion: d, cantidad: q, unidad: u, costo_unitario_factura: Math.round(sub / q * 1e5) / 1e5, subtotal_crc: sub, tarifa_iva: 13, cabys, cabys_descripcion: 'Descripción CABYS', estado: 'pendiente', sugerencia, pdf });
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
  // --- Auditoría de unidades, 15 dic 2026 ---
  // Sunfrut: dos líneas idénticas, una con la memoria en 1 y la otra en 6 (el paquete de 6 x 1 L)
  L(24, 'Sunfrut Naranja', 1, 'Unid', 4685.84, '2202900000010', sv('a-sunf', 'Sunfrut Naranja 1 L', 'botella', 1, 'c-gas')),
  L(25, 'Sunfrut Naranja', 1, 'Unid', 4685.84, '2202900000010', sv('a-sunf', 'Sunfrut Naranja 1 L', 'botella', 6, 'c-gas')),
  // Femsa: el nombre y la memoria dicen 6 pero el PDF confirma 3 botellas (3 x 1): manda el PDF
  L(26, 'FANTA UVA  3L 6U', 3, 'Unid', 5530.97, '2202100000020', sv('a-fanta', 'Fanta Uva 3 L PET', 'botella', 6, 'c-gas'),
    { estado: 'confirmado', factor: 1, sub_unidad: 1, vendidas: 3, regla: 'femsa_sub_unidad', formato: 'nuevo', difiere: true, factor_texto: 6, precio_pdf: 1843.66, codigo: 'BOT164245',
      linea_pdf: 'FANTA UVA 3L 6U 6,250.003.00BOT 6,250.00164245 FANTA 0.001,843.663.00 3.00', motivo: 'El PDF imprime 1 por unidad cobrada (3 x 1 = 3 vendidas).' }),
  // Lo mismo, pero el PDF no se pudo leer: la memoria dice 6 y el costo (₡307) sería el 10 % del precio de venta
  L(27, 'FANTA UVA 3L 6U', 3, 'Unid', 5530.97, '2202100000020', sv('a-fanta', 'Fanta Uva 3 L PET', 'botella', 6, 'c-gas'),
    { estado: 'revision', regla: 'femsa_sub_unidad', linea_pdf: 'FANTA UVA 3L 6U ...', motivo: 'No se pudo leer la sub-unidad del PDF.' }),
  // Coca 1,5 L: la memoria dice 12 (caja) pero esta vez el PDF cobra 6 botellas sueltas
  L(28, 'C-C 1.5LPET', 6, 'Unid', 5752.21, '2202100000030', sv('a-coca15', 'Coca-Cola 1,5 L PET', 'botella', 12, 'c-gas'),
    { estado: 'confirmado', factor: 1, sub_unidad: 1, vendidas: 6, regla: 'femsa_sub_unidad', formato: 'viejo', difiere: false, factor_texto: null, precio_pdf: 958.7, codigo: 'BOT163689',
      linea_pdf: '5 752.216 BOT163689 C-C 1.5LPET 958.70COCA-COLA 16.00', motivo: 'El PDF imprime 1 por unidad cobrada (6 x 1 = 6 vendidas).' }),
  // Sin PDF que lo confirme, solo la cordura: 12 por botella sería ₡79 contra ₡1.800 de venta
  L(29, 'COCA-COLA ORIGINAL 1.5 L', 4, 'Unid', 3800, '2202100000030', sv('a-coca15', 'Coca-Cola 1,5 L PET', 'botella', 12, 'c-gas')),
  // Cielo: una línea quedó en 1 y su hermana (mismo precio) usa 15; con 1 la botella costaría más de lo que se vende
  L(30, 'CIELO TORONJA PET NO RETORNABLE 670 ML 15', 1, 'Unid', 4247.79, '2202100000040', sv('a-cielo', 'Cielo Toronja 670 mL', 'botella', 1, 'c-gas')),
  L(31, 'CIELO TORONJA PET NO RETORNABLE 670 ML 15', 1, 'Unid', 4247.79, '2202100000040', sv('a-cielo', 'Cielo Toronja 670 mL', 'botella', 15, 'c-gas')),
  // Electrolife: el nombre dice 12X625 ML pero la línea cobra ₡1.430 por botella; con 12 saldría ₡119 (6 % de lo que se vende)
  L(32, 'ELECTROLIFE BEBIDA HIDRATANTE ZERO MORA AZUL 12X625 ML (2478)', 6, 'Unid', 8580, '2202990000050', sv('a-electro', 'Electrolife Mora Azul 625 mL', 'botella', 12, 'c-ene')),
  // Capa de IA sobre el lector (15 dic 2026): Claude solo PROPONE. Media: pregunta. Alta con cita y de acuerdo: lista. Alta con cita y en desacuerdo: pregunta.
  { ...L(33, 'COCA COLA 355 ML PET IA MEDIA', 2, 'Unid', 10619.47, '2202100000060', sv('a-coca2', 'Coca-Cola 355 mL', 'botella', 12, 'c-gas')), ia_empaque: { tipo_empaque: 'paquete', sub_unidades: 6, factor: 6, confianza: 'media', evidencia_en_pdf: false, nivel: 3, evidencia: 'el nombre sugiere un paquete pequeño' } },
  { ...L(34, 'COCA COLA 355 ML PET IA ALTA', 2, 'Unid', 10619.47, '2202100000061', sv('a-coca2', 'Coca-Cola 355 mL', 'botella', 12, 'c-gas')), ia_empaque: { tipo_empaque: 'paquete', sub_unidades: 12, factor: 12, confianza: 'alta', evidencia_en_pdf: true, nivel: 1, evidencia: 'PDF: CJ 12 UN x 355 ML por caja' } },
  { ...L(35, 'COCA COLA 355 ML PET IA ALTA OTRO', 2, 'Unid', 10619.47, '2202100000062', sv('a-coca2', 'Coca-Cola 355 mL', 'botella', 12, 'c-gas')), ia_empaque: { tipo_empaque: 'paquete', sub_unidades: 6, factor: 6, confianza: 'alta', evidencia_en_pdf: true, nivel: 2, evidencia: 'PDF: PAQ 6 UN x 355 ML' } },
  { ...L(38, 'COCA COLA 355 ML PET IA SIN CITA', 2, 'Unid', 10000, '2202100000065', sg('cabys', { categoria_id: 'c-gas', categoria: 'Gaseosas y refrescos' })), ia_empaque: { tipo_empaque: 'paquete', sub_unidades: 6, factor: 6, confianza: 'alta', evidencia_en_pdf: false, nivel: 3, evidencia: 'cita que no esta en el PDF' } },
  // PDF sin leer y sin memoria del proveedor: no sale lista (con memoria, L37, sí)
  L(39, 'COCA COLA 355 ML PET SIN LEER SIN MEMORIA', 2, 'Unid', 10619.47, '2202100000066', sv('a-coca2', 'Coca-Cola 355 mL', 'botella', 12, 'c-gas', 'articulo_cabys'), { estado: 'sin_pista', estado_lectura: 'sin_leer', confianza: 'baja', regla: 'generico', motivo: 'No se encontro la linea en el PDF.' }),
  // Mismo precio y otro artículo: no son hermanas aunque usen otra conversión
  L(40, 'SERVILLETAS PAQUETE A', 2, 'Unid', 3000, '2202100000067', sv('a-serv', 'Servilletas ECO', 'paquete', 1, 'c-des')),
  L(41, 'PAN BLANCO GRANDE B', 2, 'Unid', 3000, '2202100000068', sv('a-pan', 'Pan blanco grande 550 g', 'unidad', 4, 'c-gas')),
  // El PDF trae la línea pero no informa el empaque (lector genérico) y el PDF sin leer: se dice con claridad
  L(36, 'COCA COLA 355 ML PET PDF LEIDO', 2, 'Unid', 10619.47, '2202100000063', sv('a-coca2', 'Coca-Cola 355 mL', 'botella', 12, 'c-gas'),
    { estado: 'sin_pista', estado_lectura: 'leida', confianza: 'alta', regla: 'generico', empaque_pdf: 'no_informa', motivo: 'El PDF trae la linea igual que la factura pero no informa el empaque.', linea_pdf: '2 COCA COLA 355 ML PET PDF LEIDO 5,309.74 10,619.47' }),
  L(37, 'COCA COLA 355 ML PET PDF SIN LEER', 2, 'Unid', 10619.47, '2202100000064', sv('a-coca2', 'Coca-Cola 355 mL', 'botella', 12, 'c-gas'),
    { estado: 'sin_pista', estado_lectura: 'sin_leer', confianza: 'baja', regla: 'generico', motivo: 'No se encontro la linea en el PDF.' }),
];
const ESPERADO = { 1: 'lista', 2: 'sin pista', 3: 'que', 4: 'sin pista', 5: 'que', 6: 'lista', 7: 'que', 8: 'noinv', 9: 'lista', 10: 'lista', 11: 'lista', 12: 'lista', 13: 'noinv', 14: 'lista', 15: 'lista', 16: 'lista', 17: 'conv', 18: 'costo', 19: 'que+conv', 20: 'que', 21: 'sin pista', 22: 'lista', 23: 'lista', 24: 'cord', 25: 'cord', 26: 'lista', 27: 'cord', 28: 'lista', 29: 'cord', 30: 'cord', 31: 'cord', 32: 'cord', 33: 'cord', 34: 'lista', 35: 'cord', 36: 'lista', 37: 'lista', 38: 'que', 39: 'sinleer', 40: 'lista', 41: 'lista' };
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
  // 2b) Prueba de cordura (15 dic 2026)
  const opsDe = async (n) => (await lin(n).locator('.rc-op:visible').allInnerTexts()).map((x) => x.replace(/\n+/g, ' | '));
  for (const n of [24, 25, 27, 29, 30, 31, 32]) {
    const ops2 = await opsDe(n), tx = await t(n);
    bien(/¿Cuánto entra\?/.test(tx) && ops2.length >= 2 && await lin(n).locator('.rc-q-acc .btn').first().isDisabled(), 'L' + n + ' no sale lista: pregunta «¿Cuánto entra?» con ' + ops2.length + ' respuestas y el botón espera la respuesta');
  }
  bien(/La línea 25 de esta factura, igual a esta, usa 6/.test(await t(24)) && /La línea 24 de esta factura, igual a esta, usa 1/.test(await t(25)), 'L24 y L25 (Sunfrut f=1 y f=6): cada una muestra a su hermana («la línea 25 usa 6» / «la línea 24 usa 1»)');
  bien(/La línea 31 de esta factura, igual a esta, usa 15/.test(await t(30)) && /La línea 30 de esta factura, igual a esta, usa 1 /.test(await t(31)), 'L30 y L31 (Cielo f=1 y f=15): cada una muestra a su hermana');
  bien(/el 312 % del precio de venta/.test(await t(30)) || /el \d+ % del precio de venta[^|]*No es creíble/.test(await t(30)), 'L30: señala el costo anómalo (la botella costaría más de lo que se vende)');
  bien(/el 4 % del precio de venta/.test(await t(29)) && /No es creíble/.test(await t(29)), 'L29 (Coca 1,5 L f=12 sin PDF): señala el costo anómalo (4 % del precio de venta)');
  bien((await opsDe(29)).some((x) => /Solo el 4 % del precio de venta[\s\S]*no tiene sentido/.test(x)) && (await opsDe(29)).some((x) => /El 53 % del precio de venta/.test(x)), 'L29: las dos respuestas traen su costo contra el precio de venta (la de 12 señalada como «no tiene sentido», la de 1 normal)');
  bien(/el 6 % del precio de venta/.test(await t(32)) && (await opsDe(32)).some((x) => /Entran 72 botellas/.test(x)) && (await opsDe(32)).some((x) => /Entran 6 botellas/.test(x)), 'L32 (Electrolife 12X625 con precio por botella): ofrece 12 y 1 botella, señala el 6 %');
  bien(/el 10 % del precio de venta/.test(await t(27)) && /6/.test((await opsDe(27)).join(' ')), 'L27 (Fanta, PDF sin leer, memoria 6): la cordura la deja en pregunta con 6 y 1');
  // Capa de IA: solo propone
  bien(/Claude lee el empaque y propone 6 \(confianza media\)/.test(await t(33)) && /¿Cuánto entra\?/.test(await t(33)) && await lin(33).locator('.rc-q-acc .btn').first().isDisabled(), 'L33 (IA media propone 6, la memoria dice 12): no se aplica, pregunta «¿Cuánto entra?» con la propuesta de Claude');
  bien((await opsDe(33)).some((x) => /Entran 12 botellas/.test(x)) && (await opsDe(33)).some((x) => /Entran 24 botellas/.test(x) || /Entran 12 botellas/.test(x)), 'L33: las respuestas traen cuántas botellas entran con su costo');
  bien(/Claude lee el empaque y propone 6 \(confianza alta\)/.test(await t(35)) && /PAQ 6 UN/.test(await t(35)), 'L35 (IA alta con cita pero distinta a lo recordado): pregunta, no se aplica por su cuenta');
  bien(!/Claude lee el empaque/.test(await lin(34).innerText()), 'L34 (IA alta y de acuerdo con lo recordado): lista, sin ruido');
  bien(/¿Qué es\?/.test(await t(38)) && !(await lin(38).locator('.rc-fila-lista:visible').count()), 'L38 (IA alta pero su cita no está en el PDF): no sale lista por la IA');
  bien(!(await lin(39).locator('.rc-fila-lista:visible').count()) && !/línea 4[01] de esta factura/.test(await lin(40).innerText() + await lin(41).innerText()), 'L39 (PDF sin leer, sin memoria) no sale lista; L40 y L41 (mismo precio, otro artículo) no se marcan hermanas');
  await pag.locator('summary:has-text("Cuadre de la factura")').first().click(); await pag.waitForTimeout(200); if (!(await pag.locator('.rc-leyo-lista').count())) await pag.locator('.rc-leyo-det summary').first().click(); await pag.waitForTimeout(300);
  const leyoTxt = await pag.locator('.rc-leyo-lista').first().innerText();
  bien(/Línea 36[\s\S]*?no informa el empaque[\s\S]*?Línea 37/.test(leyoTxt), 'L36: «Ver cómo leí la factura» dice que el PDF trae la línea y no informa el empaque');
  bien(/Línea 37[\s\S]*?PDF sin leer/.test(leyoTxt), 'L37: «Ver cómo leí la factura» dice «PDF sin leer»');
  // Las dos respuestas no se confunden con la antigua: la más probable es la que tiene sentido, y la de PDF manda sobre la memoria
  bien(/\b3 botellas/.test(await lin(26).locator('.rc-fila-lista').innerText()) && /1\s843,66/.test(await lin(26).locator('.rc-fila-lista').innerText()), 'L26 (Fanta 3L, memoria 6, PDF 3 BOT): lista y entran 3 botellas, manda el PDF (' + (await lin(26).locator('.rc-fila-lista').innerText()).replace(/\n+/g, ' | ') + ')');
  bien(/\b6 botellas/.test(await lin(28).locator('.rc-fila-lista').innerText()) && /958,70/.test(await lin(28).locator('.rc-fila-lista').innerText()), 'L28 (Coca 1,5 L, memoria 12, PDF 6 BOT): lista y entran 6 botellas (' + (await lin(28).locator('.rc-fila-lista').innerText()).replace(/\n+/g, ' | ') + ')');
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
