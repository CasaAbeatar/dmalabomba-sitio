// Prueba de interacción de la administración (1 dic 2026): Usuarios («Editar usuario») e Inventarios (menú agrupado). Uso: RAIZ=<repo> SALIDA=<dir> node "pruebas admin/interaccion.mjs"
import { chromium } from 'playwright';
import path from 'node:path';
const raiz = process.env.RAIZ, salida = process.env.SALIDA;
const { nuevaPagina } = await import(path.join(raiz, 'pruebas admin', 'arnes.mjs'));
const base = 'http://127.0.0.1:8131/facturacion/index.html';
const nav = await chromium.launch({ channel: 'chrome' });
let ok = 0, mal = 0;
const t = (c, n) => { if (c) ok++; else { mal++; console.log('FALLA:', n); } };
for (const [perfil, vista, tactil] of [['pc', { width: 1366, height: 800 }, false], ['celular', { width: 390, height: 844 }, true], ['celular chico', { width: 320, height: 568 }, true]]) {
  const { ctx, pag, errores } = await nuevaPagina(nav, vista, tactil);
  const guardados = [];
  await ctx.route('**/rest/v1/rpc/fx_usuario_guardar', async (r) => { guardados.push(JSON.parse(r.request().postData() || '{}').p); await r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"ok":true}' }); });
  await pag.goto(base + '#admin/usuarios', { waitUntil: 'load' }); await pag.waitForTimeout(1800);
  const tarj = pag.locator('.mt-item', { hasText: 'Cajera de prueba' });
  t(await tarj.locator('button').count() === 2, perfil + ': la tarjeta de la cajera tiene 2 botones');
  t(await pag.locator('.mt-item', { hasText: 'Administrador de prueba' }).locator('button').count() === 1, perfil + ': el propio administrador tiene 1 botón');
  const abrirEditar = () => tarj.getByRole('button', { name: 'Editar usuario' }).evaluate((e) => { e.scrollIntoView({ block: 'center' }); e.click(); }); await abrirEditar(); await pag.waitForTimeout(400); // al centro: la barra de abajo tapa el borde inferior en 320x568
  await pag.screenshot({ path: path.join(salida, `${perfil} usuarios editar ventana.png`) });
  const m = pag.locator('.modal');
  t(await m.getByText('Tipo de usuario').count() === 1, perfil + ': muestra Tipo de usuario');
  t(await m.getByRole('button', { name: 'Cancelar' }).count() === 0, perfil + ': «Editar usuario» no repite «Cancelar» (queda ✕ arriba)');
  t(await m.getByRole('radiogroup', { name: 'Tipo de usuario' }).count() === 1, perfil + ': las opciones Caja/Administrador forman un radiogroup con nombre');
  // sin cambios: cierra sin llamar
  await m.getByRole('button', { name: 'Guardar' }).click(); await pag.waitForTimeout(400);
  t(guardados.length === 0 && await pag.locator('.modal').count() === 0, perfil + ': sin cambios no guarda y cierra');
  // cambia nombre y tipo
  await abrirEditar(); await pag.waitForTimeout(300);
  await pag.locator('.modal input[aria-label="Nombre de la persona"]').fill('Cajera Nueva');
  await pag.locator('.modal label', { hasText: 'Administrador' }).click(); await pag.waitForTimeout(200);
  t(await pag.locator('.modal p.mt-nota:visible').count() === 1, perfil + ': aviso inline al pasar a administrador');
  { const sel = await pag.locator('.modal .mt-radios label', { hasText: 'Administrador' }).evaluate((e) => ({ bg: getComputedStyle(e).backgroundColor, fg: getComputedStyle(e).color, marca: getComputedStyle(e, '::after').content })); t(sel.bg === 'rgb(230, 244, 236)' && /✓/.test(sel.marca), perfil + ': la opción escogida va en verde con ✓ ' + JSON.stringify(sel)); }
  await pag.screenshot({ path: path.join(salida, `${perfil} usuarios editar cambio tipo.png`) });
  await pag.locator('.modal').getByRole('button', { name: 'Guardar' }).click(); await pag.waitForTimeout(700);
  t(guardados.length === 2 && guardados[0].nombre === 'Cajera Nueva' && guardados[1].admin === true && guardados[0].id === 'u2', perfil + ': dos llamadas (nombre y admin) con los datos ' + JSON.stringify(guardados));
  t(await pag.locator('.modal').count() === 0, perfil + ': cierra al guardar');
  t(await pag.locator('#toasts .toast').count() === 1, perfil + ': un solo aviso al guardar varios cambios');
  // Enter en el nombre guarda
  guardados.length = 0;
  await abrirEditar(); await pag.waitForTimeout(300);
  await pag.locator('.modal input[aria-label="Nombre de la persona"]').fill('Cajera Enter'); await pag.keyboard.press('Enter'); await pag.waitForTimeout(700);
  t(guardados.length === 1 && guardados[0].nombre === 'Cajera Enter' && await pag.locator('.modal').count() === 0, perfil + ': Enter en el nombre guarda y cierra');
  // clave inválida
  guardados.length = 0;
  await abrirEditar(); await pag.waitForTimeout(300);
  if (await pag.locator('.modal input[aria-label="clave de 4 números"]').count()) {
    await pag.locator('.modal input[aria-label="clave de 4 números"]').fill('12'); await pag.locator('.modal').getByRole('button', { name: 'Guardar' }).click(); await pag.waitForTimeout(300);
    t(await pag.locator('.modal .error-caja:visible').count() === 1 && guardados.length === 0, perfil + ': clave de menos de 4 números se rechaza');
  } else console.log(perfil, '(el mock no es administrador general: sin campo de clave)');
  await pag.keyboard.press('Escape');
  // Inventarios
  await pag.goto(base + '#admin/inventarios', { waitUntil: 'load' }); await pag.waitForTimeout(1800);
  const ids = await pag.locator('.inv-sec').evaluateAll((e) => e.map((x) => x.dataset.sec));
  t(!ids.includes('recibir') && ids.includes('salidas') && ids.length >= 7, perfil + ': menú sin «recibir» duplicado: ' + ids.join(','));
  t(await pag.locator('.inv-menu-tit').count() === 3, perfil + ': 3 títulos de grupo');
  const entradas = await pag.locator('.inv-hoy-tarj, .inv-sec').count(); console.log(perfil, 'entradas visibles en Inventarios:', entradas);
  await pag.screenshot({ path: path.join(salida, `${perfil} inventarios menu.png`) });
  await pag.locator('[data-hoy=recibir]').evaluate((e) => { e.scrollIntoView({ block: 'center' }); e.click(); }); await pag.waitForTimeout(1200);
  t(await pag.locator('.modal, .inv-ventana, .ventana').count() > 0, perfil + ': la tarjeta «Líneas por recibir» abre Por recibir');
  await pag.screenshot({ path: path.join(salida, `${perfil} inventarios por recibir abre.png`) });
  t(!errores.length, perfil + ': sin errores de consola ' + errores.slice(0, 2).join('|'));
  await ctx.close();
}
console.log('OK', ok, 'MAL', mal);
await nav.close(); process.exit(mal ? 1 : 0);
