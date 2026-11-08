// Modelo de salidas (7 nov 2026): pestaña de Inventarios, SOLO LECTURA. Consume fx_inv_modelo_panel (solo administrador).
// Es UN solo modelo: cada categoría muestra su nivel de detalle (Categoría completa o Por producto) y su estado. Los textos vienen de la base y se muestran tal cual.
// Orden: Hoy, agregados, estado por categoría, descuento por categoría (con gráfico), descuento por producto, alertas, glosario y nota técnica.
// La explicación larga (qué es, cómo calcula…) NO va aquí: vive en el «Manual del modelo de salidas de inventario».
import { h, money, num, fechaHora } from './util.js';
import { rpc } from './api.js';
import { cargarCssPantallas } from './inv_pantallas_css.js';
import { cargarCss, ventana, cargando, falla, vacio, poner, plural, dma, cantTxt } from './m_inv_comun.js';

const memoria = { categoria: '', estado: '' }; // el filtro se conserva al volver atrás
const ESTADOS = { descuenta: 'Descuenta', en_observacion: 'En observación', sin_descuento: 'Sin descuento', inactiva: 'Inactiva' };
const claseEstado = (e) => (e === 'descuenta' ? 'ok' : e === 'inactiva' ? '' : 'espera');
const diaCorto = (f) => dma(f).slice(0, 5);

// Gráfico de barras de 14 días: eje horizontal con fechas de izquierda a derecha (el día más reciente al final), eje vertical rotulado.
function grafico(dias, { unidad = 'colones', titulo }) {
  const W = 640, H = 220, L = 74, R = 12, T = 14, B = 44;
  const vals = dias.map((d) => Number(unidad === 'unidades' ? d.unidades : d.monto) || 0);
  const max = Math.max(...vals, 0);
  const tope = max > 0 ? max : 1;
  if (!dias.length) return h('p.tenue.inv-chico', 'Sin días para graficar.');
  const bw = (W - L - R) / dias.length;
  const fmt = (v) => (unidad === 'unidades' ? num(v, 0) + ' u.' : money(v));
  const barras = dias.map((d, i) => { const v = vals[i], alto = (v / tope) * (H - T - B); return `<rect x="${(L + i * bw + 3).toFixed(1)}" y="${(H - B - alto).toFixed(1)}" width="${(bw - 6).toFixed(1)}" height="${Math.max(alto, v > 0 ? 1 : 0).toFixed(1)}" fill="var(--inv-ms-barra, #b3261e)"><title>${dma(d.fecha)}: ${fmt(v)}</title></rect>`; }).join('');
  const etiquetas = dias.map((d, i) => (i % 2 === (dias.length - 1) % 2 ? `<text x="${(L + i * bw + bw / 2).toFixed(1)}" y="${H - B + 16}" text-anchor="middle" font-size="11" fill="currentColor">${diaCorto(d.fecha)}</text>` : '')).join('');
  const ejeY = [0, 0.5, 1].map((p) => `<line x1="${L}" x2="${W - R}" y1="${(H - B - p * (H - T - B)).toFixed(1)}" y2="${(H - B - p * (H - T - B)).toFixed(1)}" stroke="currentColor" opacity=".15"/><text x="${L - 6}" y="${(H - B - p * (H - T - B) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="currentColor">${fmt(tope * p)}</text>`).join('');
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${titulo}" style="max-width:100%;height:auto">${ejeY}${barras}${etiquetas}<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle" font-size="11" fill="currentColor" opacity=".8">Día de consumo (de izquierda a derecha, el más reciente al final)</text></svg>`;
  const caja = h('div.inv-ms-graf'); caja.innerHTML = svg; setTimeout(() => { caja.scrollLeft = caja.scrollWidth; }, 0); return caja;
}

export async function abrir(ctx) {
  cargarCss(); cargarCssPantallas();
  let vivo = true;
  const cuerpo = h('div.inv-ms', cargando('Cargando el modelo de salidas…'));
  ventana({ titulo: 'Salidas automáticas del modelo', volver: 'Salidas y mermas', contenido: [cuerpo], alCerrar: () => { vivo = false; } });
  const cargar = async () => {
    try {
      const d = await rpc('fx_inv_modelo_panel', {});
      if (!vivo) return;
      pintar(cuerpo, d);
    } catch (e) { if (vivo) poner(cuerpo, falla(e, cargar, 'No se pudo cargar el modelo de salidas')); }
  };
  await cargar();
}

function pintar(cuerpo, d) {
  const r = d.resumen || {};
  const cats = d.categorias || [], prods = d.productos || [];
  const hoy = h('section.inv-ms-hoy',
    h('h3', 'Hoy'),
    h('p', h('strong', r.rige_hoy ? 'El modelo rige hoy.' : 'El modelo no rige hoy.'), r.activo_desde ? ' Descuenta desde el ' + dma(r.activo_desde) + '.' : ''),
    r.ultima_corrida?.dia_aplicado ? h('p', 'Último día aplicado: ', h('strong', dma(r.ultima_corrida.dia_aplicado)), ' (corrió el ' + fechaHora(r.ultima_corrida.ejecutada_en) + ').') : null,
    r.ventas_reales?.texto ? h('p.tenue', r.ventas_reales.texto) : null,
    h('p', 'Próximas corridas: ', (r.proximas_corridas || []).filter((c) => !c.tecnico).map((c) => c.descripcion + ' (' + c.proxima_hora_costa_rica + ')').join('; ') || 'sin información', '.'),
    h('p', (d.alertas || []).length ? h('strong.mal', plural((d.alertas || []).length, 'alerta abierta', 'alertas abiertas')) : 'Sin alertas abiertas.'));
  const c = r.categorias || {}, da = r.descontado_acumulado || {}, u = r.unitarios || {};
  const agregados = h('section.inv-ms-agr', h('h3', 'En total'),
    h('ul.inv-ms-datos',
      h('li', h('span', 'Categorías que descuentan'), h('strong.cifra', `${c.descuentan ?? 0} de ${c.activas ?? 0}`)),
      h('li', h('span', 'En observación / sin descuento / inactivas'), h('strong.cifra', `${c.en_observacion ?? 0} / ${c.sin_descuento ?? 0} / ${c.inactivas ?? 0}`)),
      h('li', h('span', 'Descontado neto, de reversas ya restadas'), h('strong.cifra', money(da.neto_crc || 0))),
      h('li', h('span', 'Descontado bruto (dato aparte)'), h('strong.cifra', money(da.bruto_crc || 0))),
      h('li', h('span', 'Revertido'), h('strong.cifra', money(da.revertido_crc || 0))),
      h('li', h('span', 'Productos con descuento propio (descuentan / elegibles / total)'), h('strong.cifra', `${u.cubiertos ?? 0} / ${u.elegibles ?? 0} / ${u.productos ?? 0}`))),
    h('p.tenue.inv-chico', da.nota || 'Neto = lo descontado menos lo revertido. Montos en colones, al costo, sin IVA.'));

  const estado = h('section', h('h3', 'Estado por categoría'),
    h('div.inv-ms-lista', cats.map((k) => h('div.inv-ms-fila',
      h('div.inv-ms-tit', h('strong', k.categoria), h('span.chip' + (claseEstado(k.estado) ? '.' + claseEstado(k.estado) : ''), k.estado_texto || ESTADOS[k.estado] || k.estado), h('span.chip', k.nivel_detalle_texto || '')),
      h('p.tenue.inv-chico', 'Saldo: ' + (k.tipo === 'unitario' ? cantTxt(k.saldo?.cantidad, 'unidad') + ' · ' : '') + money(k.saldo?.valor_crc || 0) + (k.saldo?.vence_7d_pct ? ' · ' + num(k.saldo.vence_7d_pct, 0) + ' % vence en 7 días' : '')),
      k.motivo ? h('p.inv-chico', k.motivo) : null,
      (k.notas || []).map((n) => h('p.tenue.inv-chico', n))))));

  const total14 = (d.categorias || []).reduce((acc, k) => { (k.descontado?.dias14 || []).forEach((x, i) => { acc[i] = acc[i] || { fecha: x.fecha, monto: 0, unidades: 0 }; acc[i].monto += Number(x.monto) || 0; acc[i].unidades += Number(x.unidades) || 0; }); return acc; }, []);
  const descuento = h('section', h('h3', 'Descuento por categoría'),
    h('p.tenue.inv-chico', 'Cifras netas, con las reversas ya restadas, al costo y sin IVA. El día que se ve es el día de consumo al que corresponde el descuento, no el día en que corrió el proceso.'),
    h('h4', 'Todas las categorías, últimos 14 días (neto, en colones)'), grafico(total14, { titulo: 'Descuento neto por día, todas las categorías' }),
    h('div.inv-ms-lista', cats.filter((k) => (k.descontado?.neto_crc || 0) !== 0 || k.descuenta).map((k) => h('div.inv-ms-fila',
      h('div.inv-ms-tit', h('strong', k.categoria), h('span.cifra', 'Neto acumulado: ' + money(k.descontado?.neto_crc || 0))),
      h('p.tenue.inv-chico', 'Bruto: ' + money(k.descontado?.bruto_crc || 0) + ' · Revertido: ' + money(k.descontado?.revertido_crc || 0) + (k.tipo === 'unitario' ? ' · ' + cantTxt(k.descontado?.unidades_netas || 0, 'unidad') + ' netas' : '') + (k.tasa_diaria ? ' · Tasa: ' + num(k.tasa_diaria.valor, 1) + ' ' + k.tasa_diaria.unidad : '')),
      grafico(k.descontado?.dias14 || [], { unidad: 'colones', titulo: 'Descuento neto por día, ' + k.categoria })))));

  const sel = h('select.campo', { 'aria-label': 'Filtrar productos por categoría', onchange: () => { memoria.categoria = sel.value; pintarProductos(); } },
    h('option', { value: '' }, 'Todas las categorías'), [...new Set(prods.map((p) => p.categoria))].sort((a, b) => a.localeCompare(b, 'es')).map((n) => h('option', { value: n, selected: memoria.categoria === n }, n)));
  const listaP = h('div.inv-ms-lista');
  const pintarProductos = () => {
    const ver = prods.filter((p) => !memoria.categoria || p.categoria === memoria.categoria);
    poner(listaP, ver.length ? ver.map((p) => h('div.inv-ms-fila',
      h('div.inv-ms-tit', h('strong', p.producto), h('span.chip', p.origen_texto || p.origen), h('span.chip' + (claseEstado(p.estado) ? '.' + claseEstado(p.estado) : ''), ESTADOS[p.estado] || p.estado || ''), h('span.chip' + (p.elegible ? '.ok' : '.espera'), p.elegible ? 'Elegible' : 'No elegible')),
      h('p.tenue.inv-chico', p.categoria + ' · Tasa diaria: ' + num(p.tasa_diaria, 2) + ' ' + (p.unidad_tasa || '') + ' · Descontado: ' + (p.descontado_unidades != null ? cantTxt(p.descontado_unidades, 'unidad') + ' (' + money(p.descontado_crc || 0) + ')' : money(p.descontado_crc || 0))),
      p.motivo ? h('p.inv-chico', p.motivo) : null)) : vacio('No hay productos en esa categoría.'));
  };
  pintarProductos();
  const productos = h('section', h('h3', 'Descuento por producto'), h('label.etq', 'Categoría', sel), listaP);

  const alertas = h('section', h('h3', 'Alertas'), (d.alertas || []).length ? h('ul', d.alertas.map((a) => h('li', a.texto || a.mensaje || JSON.stringify(a)))) : h('p', 'Sin alertas abiertas.'));
  const glosario = h('section', h('h3', 'Glosario'), h('dl.inv-ms-glos', (d.glosario || []).map((g) => [h('dt', g.termino), h('dd', g.texto)])));
  const nota = d.nota_tecnica_transicion ? h('section.inv-ms-nota', h('h3', d.nota_tecnica_transicion.titulo || 'Nota técnica de transición'), h('p.tenue.inv-chico', d.nota_tecnica_transicion.texto)) : null;
  poner(cuerpo, hoy, agregados, estado, descuento, productos, alertas, glosario, nota, h('p.tenue.inv-chico', 'Datos al ' + dma(d.fecha_de_corte) + '. Solo lectura: esta pestaña no cambia nada.'));
}
