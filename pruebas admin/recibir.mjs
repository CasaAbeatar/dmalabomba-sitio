// Prueba de la pantalla «Por recibir» -> abrir factura de proveedor, rediseñada como preguntas (15 dic 2026). Datos INVENTADOS, nada sale a internet ni toca producción.
// Factura de ejemplo: 1 línea Coca-Cola 350 mL vidrio con PDF «12 BOT» (la memoria propone 24 por caja), 3 líneas listas y 1 línea sin pista.
// Uso: cd "pruebas admin" && node recibir.mjs   (CAPTURAS=ruta cambia dónde guarda las imágenes)
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { nuevaPagina, medir } from './arnes.mjs';
const salida = path.resolve(process.env.CAPTURAS || 'resultados-recibir');
fs.mkdirSync(salida, { recursive: true });
const nav = await chromium.launch({ channel: 'chrome' });
let fallos = 0;
const bien = (cond, msg) => { console.log((cond ? '  ok   ' : '  FALLA ') + msg); if (!cond) fallos++; };

const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
const CLAVE = '5'.repeat(50);
const cat = { config: { costo_precio_min: 25, costo_precio_max: 60 },
  categorias: [{ id: 'cat-gas', nombre: 'Gaseosas y refrescos', grupo: 'unitario', activo: true, entrada: 'local' }, { id: 'cat-sum', nombre: 'Suministros de cocina', grupo: 'suministro', activo: true, entrada: 'bodega' }],
  ubicaciones: [{ id: 'ub-soda', nombre: 'Local Soda', tipo: 'local', sociedad_id: 'soc-soda', predeterminada: true, activo: true }, { id: 'ub-bod', nombre: 'Bodega central', tipo: 'bodega', predeterminada: true, activo: true }] };
const arts = [['a-coca', 'Coca-Cola Original 350 mL vidrio'], ['a-fanta', 'Fanta Naranja 350 mL vidrio'], ['a-sprite', 'Sprite 350 mL vidrio'], ['a-zero', 'Coca-Cola Zero 350 mL vidrio']]
  .map(([id, nombre]) => ({ id, nombre, unidad: 'botella', categoria_id: 'cat-gas', activo: true }));
const sugDe = (i, art, nombre) => ({ fuente: 'memoria', articulo_id: art, articulo: nombre, unidad: 'botella', factor: i === 0 ? 24 : 1, factor_sugerido: i === 0 ? 24 : null, categoria_id: 'cat-gas', ubicacion_id: 'ub-soda', costo_unitario: i === 0 ? 15.36 : 368.73 });
const lineas = [
  { linea: 1, descripcion: 'COCA COLA ORIGINAL 350ML VIDRIO CAJA X24', cantidad: 12, unidad: 'Otros', costo_unitario_factura: 368.73, subtotal_crc: 4424.76, tarifa_iva: 13, cabys: '2202100000000', estado: 'pendiente',
    sugerencia: sugDe(0, 'a-coca', 'Coca-Cola Original 350 mL vidrio'), pdf: { estado: 'revision', regla: 'femsa_sub_unidad', linea_pdf: '12 BOT COCA COLA ORIGINAL 350ML VIDRIO 368,73', motivo: 'el PDF cobra botellas sueltas pero el nombre habla de caja de 24' } },
  ...[['FANTA NARANJA 350ML VIDRIO', 'a-fanta', 'Fanta Naranja 350 mL vidrio'], ['SPRITE 350ML VIDRIO', 'a-sprite', 'Sprite 350 mL vidrio'], ['COCA COLA ZERO 350ML VIDRIO', 'a-zero', 'Coca-Cola Zero 350 mL vidrio']].map(([d, a, n], i) => (
    { linea: i + 2, descripcion: d, cantidad: 12, unidad: 'Unid', costo_unitario_factura: 368.73, subtotal_crc: 4424.76, tarifa_iva: 13, cabys: '2202100000000', estado: 'pendiente', sugerencia: sugDe(1, a, n),
      pdf: { estado: 'confirmado', regla: 'femsa_sub_unidad', factor: 1, difiere: false, linea_pdf: '12 BOT ' + d + ' 368,73' } })),
  { linea: 5, descripcion: 'SERVILLETA ECO PAQ', cantidad: 3, unidad: 'Unid', costo_unitario_factura: 1500, subtotal_crc: 4500, tarifa_iva: 13, cabys: '', estado: 'pendiente', sugerencia: {}, pdf: { estado: 'sin_pista' } },
];
const cuadre = { xml_total: 123000, xml_neto: 108851.33, xml_iva: 14148.67, lineas_total: 108851.33, cuadra_xml: true, cuadra_entrada: true, recibidas_n: 0, recibidas_entrado: 0, recibidas_neto: 0, ignoradas_n: 0, pendientes_n: 5, pendientes_neto: 108851.33, pdf: { estado: 'coincide' } };
const datosApp = { cat, arts, hoy };

for (const [perfil, vista, tactil] of [['escritorio', { width: 1280, height: 1500 }, false], ['celular', { width: 390, height: 2900 }, true]]) {
  console.log('== ' + perfil);
  const { ctx, pag, errores } = await nuevaPagina(nav, vista, tactil);
  const recibidas = new Set(), llamadas = [];
  await ctx.route('**/rest/v1/rpc/*', async (ruta) => {
    const q = ruta.request(); if (q.method() !== 'POST') return ruta.fallback();
    const nombre = new URL(q.url()).pathname.split('/').pop(); let args = {}; try { args = JSON.parse(q.postData() || '{}'); } catch { /* sin cuerpo */ }
    const json = (cuerpo) => ruta.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
    if (nombre === 'fx_inv_factura') return json({ factura: { clave: CLAVE, proveedor_nombre: 'Embotelladora de prueba S.A.', proveedor_cedula: '3101000000', tipo: 'FE', consecutivo: '00100001010000000123', fecha: hoy + 'T12:00:00-06:00', total: 123000, moneda: 'CRC', sociedad_id: 'soc-soda', sociedad_nombre: 'Soda La Bomba', sociedad_codigo: 'soda', puede_recibir: true, estado_contable: { estado: 'aceptada', texto: 'Aceptada' }, cuadre },
      lineas: lineas.map((l) => recibidas.has(l.linea) ? { ...l, estado: 'recibida', recepcion: { articulo: 'Artículo de prueba', cantidad: 12, unidad: 'botella', ubicacion: 'Local Soda', costo_unitario: 368.73 } } : l), notas_proveedor: [] });
    if (nombre === 'fx_ia_propuestas') return json([]);
    if (nombre === 'fx_inv_costo_referencia') return json({ hay: true, costo_medio_anterior: 368.73, lotes_anteriores: 4, precio_venta_sin_iva: 885 });
    if (nombre === 'fx_inv_recibir') { llamadas.push(args); (args.p_lineas || []).forEach((x) => recibidas.add(x.linea)); return json({ recibidas: (args.p_lineas || []).map((x) => ({ linea: x.linea, articulo: 'Artículo de prueba', cantidad: x.cantidad, unidad: 'botella', ubicacion: 'Local Soda', costo_unitario: 368.73, valor: 4424.76 })), avisos: [] }); }
    return ruta.fallback();
  });
  await pag.goto('http://127.0.0.1:8131/facturacion/index.html', { waitUntil: 'load' });
  await pag.waitForTimeout(800);
  await pag.evaluate(async (d) => {
    const { cargarCss } = await import('/facturacion/js/m_inv_comun.js');
    await cargarCss(); // los mismos estilos que carga la aplicación (inventarios.css y recibir.css)
    const { abrirFactura } = await import('/facturacion/js/m_inv_recibir.js');
    const ctx = { cat: d.cat, articulos: { lista: async () => d.arts, olvidar() {} }, esAdmin: false, hoy: d.hoy, app: { socId: 'soc-soda', ir() {} }, abrir() {} };
    window.__prueba = abrirFactura(ctx, '5'.repeat(50));
  }, datosApp);
  await pag.waitForSelector('.rc-lin', { timeout: 8000 });
  await pag.waitForTimeout(900);

  const btnListas = (await pag.locator('.rc-aceptar').first().textContent()).trim();
  bien(btnListas === 'Recibir las 3 listas', 'un solo botón arriba: «' + btnListas + '»');
  bien(await pag.locator('.rc-lin[data-modo="lista"]').count() === 3, '3 líneas listas como filas compactas');
  bien(await pag.locator('.rc-lin[data-modo="pregunta"]').count() === 2, '2 líneas con duda (la Coca-Cola y la servilleta)');
  const orden = await pag.locator('.rc-lineas-lista > .rc-lin').evaluateAll((els) => els.map((e) => e.dataset.modo[0]).join(''));
  bien(orden === 'pplll', 'primero las preguntas y después las listas (' + orden + ')');
  const coca = pag.locator('.rc-lin[data-linea="1"]');
  const ops = await coca.locator('.rc-op').allInnerTexts();
  console.log('    opciones:', JSON.stringify(ops.map((t) => t.replace(/\n+/g, ' | '))));
  bien(ops.length === 2, 'la Coca-Cola trae dos respuestas');
  bien(/La más probable[\s\S]*12 botellas/.test(ops[0]) && /368,73 por botella/.test(ops[0]) && /Igual a las compras anteriores/.test(ops[0]), 'la más probable es «12 botellas», ₡368,73 por botella, igual a las compras anteriores');
  bien(/12 cajas de 24/.test(ops[1]) && /15,36 por botella/.test(ops[1]) && /24 veces más barato/.test(ops[1]) && /Entran 288 botellas/.test(ops[1]), 'la otra es «12 cajas de 24», 288 botellas, ₡15,36, 24 veces más barato');
  bien((await coca.locator('.rc-q-acc .btn').textContent()).trim() === 'Recibir 12 botellas', 'el botón dice «Recibir 12 botellas»');
  bien(await coca.locator('input[aria-label^="Cuántas unidades"]').inputValue() === '1', 'la probable ya está cargada en el campo de conversión (1)');
  bien(!(await coca.locator('.rc-panel').isVisible()), 'rubro, artículo, dónde y costo quedan detrás de «Cambiar» (cerrado)');
  const textoPantalla = await pag.locator('.rc-factura').innerText();
  bien(!/Falta algo|veces el costo de las compras anteriores|ver más/i.test(textoPantalla), 'no aparece «Falta algo», la alerta de «0 veces el costo» ni «ver más»');
  bien(!/12 BOT COCA COLA ORIGINAL 350ML VIDRIO 368,73/.test(textoPantalla), 'el texto completo del PDF no está a la vista');
  const sin = pag.locator('.rc-lin[data-linea="5"]');
  bien(await sin.locator('.rc-busca-in:visible').count() === 1 && !(await sin.locator('.rc-panel').isVisible()) && /¿Qué es esto\?/.test(await sin.locator('.rc-pregunta').innerText()), 'la línea sin pista pregunta «¿Qué es esto?» con buscador y no abre el formulario');
  console.log('    sin pista:', JSON.stringify((await sin.locator('.rc-pregunta').innerText()).replace(/\n+/g, ' | ')));
  await pag.screenshot({ path: path.join(salida, `${perfil} 1 inicio.png`) });

  // Elegir la otra respuesta fija el factor y la cantidad en los campos de siempre
  await coca.locator('.rc-op').nth(1).click();
  bien(await coca.locator('input[aria-label^="Cuántas unidades"]').inputValue() === '24', 'elegir «12 cajas de 24» pone 24 en la conversión');
  bien((await coca.locator('.rc-q-acc .btn').textContent()).trim() === 'Recibir 12 cajas de 24', 'el botón cambia a «Recibir 12 cajas de 24»');
  bien(await coca.locator('.rc-op.elegida .rc-op-tit').textContent() === '12 cajas de 24', 'la tarjeta elegida queda marcada «Elegida»');
  await pag.screenshot({ path: path.join(salida, `${perfil} 2 otra opcion elegida.png`) });
  await coca.locator('.rc-op').nth(0).click();
  bien((await coca.locator('.rc-q-acc .btn').textContent()).trim() === 'Recibir 12 botellas', 'volver a «12 botellas» restaura el botón');

  // Cambiar
  await coca.locator('.rc-q-izq .rc-cambiar').click();
  bien(await coca.locator('.rc-panel').isVisible() && await coca.locator('.rc-campos').isVisible(), '«Cambiar» muestra rubro, categoría, artículo, conversión y costo');
  await pag.screenshot({ path: path.join(salida, `${perfil} 3 cambiar abierto.png`) });
  await coca.locator('.rc-q-izq .rc-cambiar').click();
  bien(!(await coca.locator('.rc-panel').isVisible()), '«Cerrar» vuelve a esconderlos');

  // Ver cómo leí la factura
  await pag.locator('.rc-cuadre-linea summary').click();
  await pag.waitForTimeout(200);
  const leyo = await pag.locator('.rc-leyo').innerText();
  bien(/12 BOT COCA COLA/.test(leyo) && /Línea 5/.test(leyo), '«Ver cómo leí la factura» trae el PDF y la lectura de cada línea');
  await pag.locator('.rc-cuadre-linea').scrollIntoViewIfNeeded();
  await pag.screenshot({ path: path.join(salida, `${perfil} 4 como lei la factura.png`) });
  await pag.locator('.rc-cuadre-linea summary').click();

  const m = await medir(pag);
  const modalAncho = await pag.evaluate(() => { const c = document.querySelector('.modal-cuerpo'); return c ? { sw: c.scrollWidth, cw: c.clientWidth } : null; });
  bien(!m.desborde && !m.desliza.length && !m.fuera.length && (!modalAncho || modalAncho.sw <= modalAncho.cw + 1), 'sin scroll horizontal (' + JSON.stringify({ desborde: m.desborde, desliza: m.desliza, fuera: m.fuera, modalAncho }) + ')');

  // Botones que llaman a lo de siempre
  await coca.locator('.rc-q-acc .btn').click();
  await pag.waitForTimeout(900);
  const u1 = llamadas[0] && llamadas[0].p_lineas;
  bien(llamadas.length === 1 && u1.length === 1 && u1[0].linea === 1 && u1[0].factor === '1' && u1[0].cantidad === '12' && u1[0].articulo_id === 'a-coca', '«Recibir 12 botellas» llama a fx_inv_recibir con la línea 1, factor 1, cantidad 12: ' + JSON.stringify(u1));
  bien(await pag.locator('.rc-lin[data-linea="1"]').count() === 0, 'la línea recibida sale de las pendientes');
  bien((await pag.locator('.rc-aceptar').first().textContent()).trim() === 'Recibir las 3 listas', 'siguen las 3 listas arriba');
  await pag.screenshot({ path: path.join(salida, `${perfil} 5 despues de recibir.png`) });
  await pag.locator('.rc-aceptar').first().click();
  await pag.waitForTimeout(900);
  const u2 = llamadas[1] && llamadas[1].p_lineas;
  bien(llamadas.length === 2 && u2.length === 3 && u2.map((x) => x.linea).join() === '2,3,4' && u2.every((x) => x.factor === '1' && x.cantidad === '12'), '«Recibir las 3 listas» llama una sola vez a fx_inv_recibir con las líneas 2, 3 y 4: ' + JSON.stringify(u2.map((x) => [x.linea, x.factor, x.cantidad])));
  await pag.screenshot({ path: path.join(salida, `${perfil} 6 despues de las listas.png`) });
  bien(errores.length === 0, 'sin errores de consola' + (errores.length ? ': ' + errores.slice(0, 3).join(' | ') : ''));
  await ctx.close();
}
await nav.close();
console.log(fallos ? 'FALLOS ' + fallos : 'TODO BIEN');
process.exit(fallos ? 1 : 0);
