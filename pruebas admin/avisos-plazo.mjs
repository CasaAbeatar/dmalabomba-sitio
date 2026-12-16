// Prueba de «Avisos de hoy» del inventario (15 dic 2026): textos del plazo de salida, escritorio 1440 y celular 390, con datos inventados
// y sesión falsa (no toca producción). Uso: ETIQUETA=antes|despues CAPTURAS=ruta node "pruebas admin/avisos-plazo.mjs"
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { nuevaPagina } from './arnes.mjs';
const salida = path.resolve(process.env.CAPTURAS || 'resultados-avisos-plazo');
const etiqueta = process.env.ETIQUETA || 'despues';
fs.mkdirSync(salida, { recursive: true });
const hoy = new Date().toISOString().slice(0, 10);
const dia = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
// Productos mezclados a propósito: todos reciben el mismo trato en pantalla, sin importar la categoría
const alertas = {
  hoy, dias_aviso: 2, por_recibir: 3, facturas_por_recibir: 2, notas_por_revisar: 0, conteos_abiertos: [], rechazos_con_bodega: [],
  vencidos: [
    { tipo: 'vencido', referencia: 'L1', estado_clave: 'v1', articulo: 'Pollo entero', articulo_id: 'a1', ubicacion: 'Pollos La Bomba', ubicacion_id: 'u1', lote_id: 'L1', cantidad: 6.5, unidad: 'kg', valor: 18500, vence_en: dia(-1), salio_hoy: true },
    { tipo: 'vencido', referencia: 'L2', estado_clave: 'v2', articulo: 'Aceite de cocina', articulo_id: 'a2', ubicacion: 'Bodega central', ubicacion_id: 'u2', lote_id: 'L2', cantidad: 3, unidad: 'litro', valor: 7200, vence_en: dia(-2), salio_hoy: false },
    { tipo: 'vencido', referencia: 'L3', estado_clave: 'v3', articulo: 'Gaseosa Fanta 600 ml', articulo_id: 'a3', ubicacion: 'Soda La Bomba', ubicacion_id: 'u3', lote_id: 'L3', cantidad: 12, unidad: 'botella', valor: 5400, vence_en: dia(-1), salio_hoy: false },
  ],
  vencen_pronto: [{ tipo: 'vence_pronto', referencia: 'L4', estado_clave: 'p1', articulo: 'Salsa de tomate', articulo_id: 'a4', ubicacion: 'Bodega central', ubicacion_id: 'u2', lote_id: 'L4', cantidad: 4, unidad: 'bolsa', valor: 3800, vence_en: dia(1), dias_para_vencer: 1 }],
  bajo_minimo: [{ tipo: 'minimo', referencia: 'A5', estado_clave: 'm1', articulo: 'Arroz', articulo_id: 'a5', ubicacion: 'Soda La Bomba', ubicacion_id: 'u3', existencia: 4, minimo: 10, faltante: 6, unidad: 'kg' }],
};
const nav = await chromium.launch({ channel: 'chrome' });
let fallos = 0;
for (const [perfil, vista, tactil] of [['escritorio', { width: 1440, height: 900 }, false], ['celular', { width: 390, height: 844 }, true]]) {
  const { ctx, pag, errores } = await nuevaPagina(nav, vista, tactil);
  await pag.route('**/rest/v1/rpc/fx_inv_alertas', (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(alertas) }));
  await pag.goto('http://127.0.0.1:8131/facturacion/index.html', { waitUntil: 'load' });
  await pag.waitForTimeout(800);
  for (const css of ['inventarios.css', 'inv_pantallas.css']) await pag.addStyleTag({ url: '/facturacion/css/' + css });
  await pag.evaluate(async () => { const m = await import('/facturacion/js/m_inv_hoy.js'); m.abrir({ abrir() {}, hoy: new Date().toISOString().slice(0, 10) }, null, {}); });
  await pag.waitForSelector('.inv-grupo', { timeout: 8000 });
  await pag.waitForTimeout(500);
  const texto = await pag.locator('.inv-hoy-detalle').innerText();
  fs.writeFileSync(path.join(salida, `${perfil} texto ${etiqueta}.txt`), texto);
  await pag.screenshot({ path: path.join(salida, `${perfil} avisos de hoy ${etiqueta}.png`), fullPage: false });
  const alto = await pag.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  console.log(perfil, etiqueta, 'desborde:', alto, 'errores:', errores.length ? errores.join(' | ').slice(0, 200) : 'ninguno');
  if (alto || errores.length) fallos++;
  await ctx.close();
}
await nav.close();
process.exit(fallos ? 1 : 0);
