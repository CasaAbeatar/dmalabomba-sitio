// Prueba de la pantalla «Llaves de Hacienda» (15 dic 2026) con datos inventados: escritorio y celular, y las dos ventanas (ver y cambiar el código).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { nuevaPagina, medir } from './arnes.mjs';
const salida = path.resolve(process.env.CAPTURAS || 'resultados-llaves');
fs.mkdirSync(salida, { recursive: true });
const nav = await chromium.launch({ channel: 'chrome' });
let fallos = 0;
for (const [perfil, vista, tactil] of [['pc', { width: 1366, height: 900 }, false], ['celular', { width: 390, height: 844 }, true]]) {
  const { ctx, pag, errores } = await nuevaPagina(nav, vista, tactil);
  await pag.goto('http://127.0.0.1:8131/facturacion/index.html#admin/llaves-hacienda', { waitUntil: 'load' });
  await pag.waitForSelector('.hac-emp', { timeout: 15000 }).catch(() => { fallos++; console.log(perfil, 'NO SE PINTÓ la pantalla'); });
  await pag.waitForTimeout(600);
  const m = await medir(pag);
  console.log(perfil, JSON.stringify({ empresas: await pag.locator('.hac-emp').count(), ambientes: await pag.locator('.hac-amb').count(), desborde: m.desborde, desliza: m.desliza, fuera: m.fuera, errores }));
  if (m.desborde || m.desliza.length || m.fuera.length) fallos++;
  await pag.screenshot({ path: path.join(salida, `${perfil} llaves.png`), fullPage: true });
  // Ver el código: pide el PIN y muestra el código
  await pag.locator('.hac-emp').first().getByRole('button', { name: 'Ver el código' }).click();
  await pag.locator('.modal input[type=password]').fill('1234');
  await pag.getByRole('dialog').getByRole('button', { name: 'Continuar' }).click();
  await pag.waitForSelector('.hac-codigo', { timeout: 8000 }).catch(() => { fallos++; console.log(perfil, 'NO salió el código'); });
  const cod = await pag.locator('.hac-codigo').textContent().catch(() => null);
  console.log(perfil, 'código mostrado:', cod);
  await pag.screenshot({ path: path.join(salida, `${perfil} llaves ver codigo.png`) });
  await pag.getByRole('dialog').getByRole('button', { name: 'Cerrar', exact: true }).click();
  // Cambiar el código: validación y envío
  await pag.locator('.hac-emp').first().getByRole('button', { name: 'Cambiar el código' }).click();
  await pag.getByRole('dialog').getByRole('button', { name: 'Cambiar el código' }).click();
  const msg = await pag.locator('.error-caja').textContent().catch(() => '');
  console.log(perfil, 'validación:', msg);
  if (!/4 a 12/.test(msg || '')) fallos++;
  await pag.screenshot({ path: path.join(salida, `${perfil} llaves cambiar codigo.png`) });
  await ctx.close();
}
await nav.close();
console.log(fallos ? 'FALLOS ' + fallos : 'TODO BIEN');
process.exit(fallos ? 1 : 0);
