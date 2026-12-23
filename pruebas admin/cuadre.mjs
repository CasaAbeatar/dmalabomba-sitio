// Prueba del «Cuadre de la factura» en una sola línea (15 dic 2026), con datos inventados: escritorio y celular.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { nuevaPagina, medir } from './arnes.mjs';
const salida = path.resolve(process.env.CAPTURAS || 'resultados-cuadre');
fs.mkdirSync(salida, { recursive: true });
const nav = await chromium.launch({ channel: 'chrome' });
let fallos = 0;
const bien = { xml_total: 113000, xml_neto: 100000, xml_iva: 13000, lineas_total: 100000, cuadra_xml: true, cuadra_entrada: true, recibidas_n: 3, recibidas_entrado: 100000, recibidas_neto: 100000, ignoradas_n: 0, pendientes_n: 0, pdf: { estado: 'coincide' } };
const mal = { ...bien, cuadra_entrada: false, recibidas_entrado: 98500, dif_lineas_xml: 0, pendientes_n: 1, pendientes_neto: 1500 };
for (const [perfil, vista, tactil] of [['pc', { width: 1366, height: 900 }, false], ['celular', { width: 390, height: 844 }, true]]) {
  const { ctx, pag, errores } = await nuevaPagina(nav, vista, tactil);
  await pag.goto('http://127.0.0.1:8131/facturacion/index.html', { waitUntil: 'load' });
  await pag.waitForTimeout(800);
  await pag.addStyleTag({ url: '/facturacion/css/recibir.css' });
  await pag.waitForTimeout(500);
  await pag.evaluate(async ({ bien, mal }) => {
    const { panelCuadre } = await import('/facturacion/js/m_inv_recibir.js');
    const cont = document.createElement('div'); cont.id = 'prueba-cuadre'; cont.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#FBF5E9;padding:16px;overflow:auto';
    cont.innerHTML = '<p style="margin:0 0 6px"><strong>Factura que cuadra (cerrada)</strong></p>';
    cont.appendChild(panelCuadre(bien));
    const t = document.createElement('p'); t.innerHTML = '<strong>Factura que NO cuadra (abierta)</strong>'; t.style.margin = '14px 0 6px'; cont.appendChild(t);
    cont.appendChild(panelCuadre(mal));
    document.body.appendChild(cont);
  }, { bien, mal });
  const cerrada = await pag.locator('.rc-cuadre-linea details').first().evaluate((d) => d.open);
  const lineas = await pag.locator('.rc-cuadre-linea li').first().isVisible();
  const mallis = await pag.locator('.rc-cuadre:not(.rc-cuadre-linea) li').count();
  console.log(perfil, JSON.stringify({ cerradaAlInicio: !cerrada, detalleVisible: lineas, filasDelQueNoCuadra: mallis }));
  if (cerrada || lineas || mallis < 4) fallos++;
  await pag.screenshot({ path: path.join(salida, `${perfil} cuadre cerrado.png`) });
  await pag.locator('.rc-cuadre-linea summary').first().click();
  const abierta = await pag.locator('.rc-cuadre-linea li').first().isVisible();
  console.log(perfil, 'al tocar «Ver el detalle» se ve el detalle:', abierta);
  if (!abierta) fallos++;
  const m = await medir(pag);
  console.log(perfil, JSON.stringify({ desborde: m.desborde, errores: errores.length }));
  if (m.desborde || errores.length) fallos++;
  await pag.screenshot({ path: path.join(salida, `${perfil} cuadre abierto.png`) });
  await ctx.close();
}
await nav.close();
console.log(fallos ? 'FALLOS ' + fallos : 'TODO BIEN');
process.exit(fallos ? 1 : 0);
