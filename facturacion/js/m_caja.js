// Caja: la pantalla que usa el cajero todo el día (abrir caja, cuentas, productos, prefactura y cobro).
import { crearFormularioApertura } from './ui_apertura.js';
import { crearZonaEfectivo } from './ui_efectivo_rapido.js';
import { errorActividad, limpiarActividad } from './ui_cedula.js';
import { selectorCliente } from './ui_cliente.js';
import { estadoDireccion } from './direccion_cliente.js';
import { apiM } from './api_mantenimiento.js';
import { esTransitorio, esPinObligatorio } from './api.js';
import { reemplazoInfo, cobrarReemplazo, esRespuestaDeNegocio, tiposIdentificacion, avisoTipoId, correoActivo } from './api_documentos.js';
import { cargarBanderaSinpe } from './api_sinpe.js';
import { datosParaPantalla } from './sinpe_comprobante.js';
import { sinpeActivo } from './bandera_sinpe.js';
import { escogerSinpe, notasComprobante } from './ui_sinpe.js';
import { flotanteSinpe } from './sinpe_flotante.js';
import { TARIFAS_IVA, tarifaDeLinea, desgloseIva, tarifaHabitual } from './iva.js';
import { infoActividad, textoActividad } from './actividades.js';
import { ordenarMenu } from './orden_menu.js';
import { enviarPorWhatsappDeCaja } from './m_whatsapp_factura.js';
import { h, money, money0, alinearColones, num, leerNumero, toast, modal, pedir, confirmar, conBoton, esqueleto, bloqueError, nombreLocal, textoDeError, TIPOS_SERVICIO, TIPOS_DOC, TIPOS_ID, MEDIOS, describirEstado, traducirHacienda, numeroDoc, nombrePropio } from './util.js';

const CSS_URL = new URL('../css/caja.css', import.meta.url).href;
function cargarCss() {
  return new Promise((ok) => {
    if (document.getElementById('css-caja')) return ok();
    const l = h('link', { id: 'css-caja', rel: 'stylesheet', href: CSS_URL });
    l.onload = l.onerror = () => ok();
    document.head.append(l);
    setTimeout(ok, 1500);
  });
}

const lsGet = (k) => { try { return localStorage.getItem('fx_' + k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem('fx_' + k, v); } catch { /* sin almacenamiento */ } };
const cents = (n) => Math.round((Number(n) || 0) * 100);
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const AUTO_NOMBRE = /^Cuenta (\d+)$/;
const esNombreAuto = (r) => AUTO_NOMBRE.test(String(r || '').trim());
const numCuenta = (n) => '#' + String(n || '').split('-').pop();
const leerCant = (s) => Number(String(s ?? '').trim().replace(',', '.'));
const r3 = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;
const plano = (n) => String(Number(n)); // para campos de texto: sin separador de miles
// Lo que se muestra en lugar del precio: el genérico pide detalle y precio al agregarlo
const textoPrecio = (p) => (p.descripcion_libre ? 'Precio en la cuenta' : p.precio_abierto ? 'Precio abierto' : money(p.precio_final));
const fino = () => window.matchMedia?.('(pointer:fine)').matches ?? true;
// Lleva un campo a la parte que sí se ve de su ventana cuando se abre el teclado del celular (el pie con los botones lo tapaba).
// Se repite un instante después porque el teclado tarda en abrirse, y otra vez si la ventana visible cambia de tamaño.
// Si el teclado tapa la parte de abajo SIN achicar la página (iPhone y Android recientes), se agrega espacio al final del contenido
// mientras el campo tiene el foco, para que pueda subir lo suficiente. El espacio va dentro del contenido (no en la ventana) para que el
// pie fijo con «Volver» y «Cobrar» no cambie de lugar.
function llevarALaVista(el) {
  const cont = el.closest('.modal-cuerpo');
  const relleno = el.closest('.cobro') || cont;
  const ir = () => {
    if (!el.isConnected || document.activeElement !== el) return;
    const vv = window.visualViewport;
    const tapado = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    if (relleno) relleno.style.paddingBottom = tapado > 80 ? tapado + 'px' : '';
    const bloque = el.closest('.cobro') ? 'nearest' : 'center'; // en el cobro, solo lo necesario: la franja fija de arriba sigue a la vista
    try { el.scrollIntoView({ block: bloque, inline: 'nearest' }); } catch { el.scrollIntoView(); }
    if (tapado > 80) {
      const r = el.getBoundingClientRect(), limite = vv.offsetTop + vv.height - 16;
      if (r.bottom > limite) (cont || document.scrollingElement).scrollTop += r.bottom - limite;
    }
  };
  setTimeout(ir, 60);
  setTimeout(ir, 350);
  const vv = window.visualViewport;
  if (vv) vv.addEventListener('resize', ir);
  el.addEventListener('blur', () => {
    if (vv) vv.removeEventListener('resize', ir);
    if (relleno) relleno.style.paddingBottom = '';
  }, { once: true });
}
// Envuelve lo que hace un botón: si algo falla, se avisa en palabras en vez de dejar un error sin atender en la consola
const seguro = (fn) => (...a) => Promise.resolve().then(() => fn(...a)).catch((e) => { console.error(e); toast(textoDeError(e), 'error', 7000); });
let moduloImp = null;
const imp = async () => {
  try { moduloImp = await import('./imprimir.js'); return moduloImp; }
  catch (e) { console.error(e); throw new Error('La impresión no está disponible por ahora. Recargue la página e intente de nuevo.'); }
};
// Ajustes de impresión de ESTE aparato: son los mismos que edita el botón «Impresora» (imprimir.js: leerAjustes).
// Si el módulo de impresión todavía no cargó, se leen directo de donde él los guarda con los mismos valores por defecto.
function ajustesImp() {
  try { if (moduloImp?.leerAjustes) return moduloImp.leerAjustes(); } catch { /* se usa la lectura directa */ }
  let g = {};
  try { g = JSON.parse(localStorage.getItem('fx_impresion') || '{}') || {}; } catch { g = {}; }
  return { papel: Number(g.papel) === 58 ? 58 : 80, copias: Math.min(5, Math.max(1, parseInt(g.copias, 10) || 1)), auto: !!g.auto, formato: g.formato === 'carta' ? 'carta' : 'tiquete', hoja: g.hoja === 'a4' ? 'a4' : 'carta' };
}
const textoImpresion = (a) => (a.formato === 'carta' ? 'hoja carta o PDF' : 'rollo de ' + a.papel + ' mm') + ', ' + a.copias + (a.copias === 1 ? ' copia' : ' copias');
// Estado del comprobante para la pantalla de éxito. Es el de describirEstado (util.js) más un caso: Hacienda lo aceptó PERO dejó un aviso
// (por ejemplo, la ubicación del emisor). En ese caso se dice «Aceptado con aviso» y el aviso en palabras simples, para que no parezca un rechazo.
function describirCobro(estado, mensaje) {
  const d = describirEstado(estado, mensaje);
  const items = traducirHacienda(mensaje).items;
  if (d.estado === 'aceptado') {
    // El aviso -37 (provincia, cantón o distrito de la empresa) no le sirve a quien cobra: se corrige una vez en los datos de la empresa
    const avisos = items.filter((i) => i.codigo && i.codigo !== '-37');
    if (!avisos.length) return d;
    return { ...d, chip: 'Aceptado por Hacienda con aviso', clase: 'espera',
      texto: 'Cobro registrado. Hacienda aceptó el comprobante, pero dejó un aviso: ' + avisos.map((i) => i.texto).join(' ') + ' No hace falta repetir el cobro.' };
  }
  if (d.estado === 'rechazado') {
    // El código -37 (provincia, cantón o distrito del emisor) es solo un aviso: no es la causa del rechazo, así que no se mezcla con el motivo real
    const causas = items.filter((i) => i.codigo !== '-37');
    if (causas.length && causas.length < items.length) {
      return { ...d, texto: 'Cobro registrado, pero Hacienda no aceptó el comprobante. Motivo: ' + causas.map((i) => i.texto).join(' ') + ' Avise a un administrador; el documento queda en «Anular y reimprimir».' };
    }
  }
  return d;
}
// Firma de una cuenta (para saber si un cambio que falló por la red sí llegó al servidor)
const firmaCuenta = (c) => JSON.stringify([c.venta.total, c.venta.estado, (c.lineas || []).map((l) => [l.id, Number(l.cantidad), cents(l.precio_final), l.nota || '', l.producto_id, l.descripcion, l.codigo_tarifa_iva || '', Number(l.tarifa_iva), l.descuento ? [l.descuento.porcentaje, l.descuento.codigo] : null])]);

/* ---------- Descuento por línea ---------- */
// La columna venta_lineas.descuento llega en cada línea de fx_venta ({ porcentaje, codigo, motivo, completo? }); sin descuento es null.
// total_linea ya viene rebajado de la base; el precio original (cantidad por precio de cada uno) se calcula aquí solo para mostrarlo tachado.
const descDe = (l) => (l && l.descuento && typeof l.descuento === 'object' && Number(l.descuento.porcentaje) > 0 ? l.descuento : null);
const pctTxt = (p) => String(Number(p)).replace('.', ',') + ' %';
const brutoLinea = (l) => Math.round(Number(l.cantidad) * cents(l.precio_final)) / 100;
const NOMBRE_DESC = { '07': 'Descuento comercial', '05': 'Descuento de temporada', '06': 'Descuento promocional', '01': 'Cortesía (regalía)', '03': 'Cortesía (bonificación)' };
const rotuloDesc = (d) => (Number(d.porcentaje) >= 100 ? 'Cortesía 100 %' : 'Descuento ' + pctTxt(d.porcentaje));
// Una cuenta donde TODAS las líneas son cortesía al 100 % queda en total cero y se registra sin cobrar nada (la base lo permite: fx_cobrar con pagos vacíos)
const esCortesiaTotal = (c) => !!c && (c.lineas || []).length > 0 && c.lineas.every((l) => Number(descDe(l)?.porcentaje) >= 100);
const sePuedeCobrar = (c) => !!c && (c.lineas || []).length > 0 && (Number(c.venta.total) > 0 || esCortesiaTotal(c));

const RAPIDOS = [1000, 2000, 5000, 10000, 20000];

// Cuentas con un cobro en camino ahora mismo. Vale para todo el módulo (no solo para una ventana): así ninguna ventana nueva, ni la Caja montada otra vez,
// puede enviar la misma venta dos veces.
const ventasEnCobro = new Set();
// Cuentas cuyo cobro se envió pero no se pudo confirmar (sin conexión): no se vuelve a cobrar hasta que se revise con «Revisar si se cobró».
const ventasEnDuda = new Set();

// Si el cobro termina cuando la Caja ya no está en pantalla (la persona cambió de pantalla con el cobro en camino), el resultado no se pierde de vista nunca:
// sale una ventana con el número del documento, el estado y, si la impresión automática está encendida, se imprime igual.
function avisoCobroSinCaja(comp, app, aviso) {
  const aj = ajustesImp();
  imp().then((m) => m.abrirCajaSiEfectivo(comp)).catch(() => {}); // la caja de dinero se abre sola si se cobró en efectivo
  const num = numeroDoc(comp.consecutivo);
  const nombreDoc = comp.tipo_doc === '01' ? 'factura' : 'tiquete';
  const impEstado = h('p.tenue-linea', { role: 'status' });
  const d = describirCobro(comp.estado, comp.mensaje);
  const imprimir = async (fmt) => {
    impEstado.className = 'tenue-linea'; impEstado.textContent = 'Enviando a la impresora…';
    try {
      await (await imp()).imprimirComprobante(comp.id, { formato: fmt, copias: aj.copias });
      impEstado.textContent = 'Se abrió la impresión. Si no salió, toque el botón otra vez.';
    } catch (e) { impEstado.className = 'tenue-linea msg-mal'; impEstado.textContent = 'No se pudo imprimir: ' + textoDeError(e) + ' Toque el botón otra vez.'; }
  };
  const texto = 'Cobro registrado, ' + nombreDoc + (num ? ' N.° ' + num : '') + ' por ' + money(comp.total) + '.';
  toast(texto, 'ok', 12000);
  modal({ titulo: 'Cobro registrado', ancho: 480,
    contenido: h('div.exito',
      h('div.gran', '✓ ' + texto),
      aviso ? h('div.error-caja', aviso) : null,
      h('p.tenue-linea', 'El cobro terminó mientras estaba en otra pantalla. ' + d.texto),
      impEstado,
      h('div.botones',
        h('button.btn.primario.grande', { type: 'button', onclick: () => imprimir(aj.formato === 'carta' ? 'carta' : 'tiquete') }, aj.formato === 'carta' ? 'Imprimir hoja carta o PDF' : 'Imprimir en rollo de ' + aj.papel + ' mm'),
        h('button.btn', { type: 'button', onclick: () => app.ir('anular', comp.id ? { comprobante: String(comp.id) } : null) }, 'Ver en «Anular y reimprimir»'))),
    botones: [{ texto: 'Cerrar', clase: 'primario', onclick: (c) => c() }] });
  if (aj.auto) imprimir(aj.formato === 'carta' ? 'carta' : 'tiquete');
}

// Cliente sin NINGÚN dato de dirección (solo avisa si la base mandó esos datos: así no se asusta a nadie por una llave que no llegó).
// Una dirección a medias es normal y no se avisa: en el comprobante sale solo lo que el cliente sí tiene (js/direccion_cliente.js).
const sinDireccion = (c) => !!c && ('provincia' in c || 'otras_senas' in c) && ['01', '02', '03', '04'].includes(String(c.tipo_id)) && estadoDireccion(c) === 'sin';

// Busca por palabras parciales en cualquier orden, sin tildes ni mayúsculas; por código completo o por prefijo
function buscarEn(productos, q) {
  const tokens = norm(q).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const out = [];
  for (const p of productos) {
    if (!tokens.every((t) => p._n.includes(t) || p.codigo.startsWith(t))) continue;
    const t0 = tokens[0];
    let s = 4;
    if (p.codigo === t0) s = 0;
    else if (/^\d+$/.test(t0) && p.codigo.startsWith(t0)) s = 1;
    else if (p._n.startsWith(t0)) s = 2;
    else if ((' ' + p._n).includes(' ' + t0)) s = 3;
    out.push([s, p]);
  }
  out.sort((a, b) => a[0] - b[0] || (a[1].codigo < b[1].codigo ? -1 : a[1].codigo > b[1].codigo ? 1 : 0));
  return out.map((x) => x[1]);
}

// Medios que ofrece la pantalla de cobro, en este orden: Efectivo al medio, el único que puede dejar faltante si se marca por error (decisión de Emil, 4 nov 2026). «Transferencia» se registra como SINPE Móvil
const MEDIOS_CAJA = [['tarjeta', 'Tarjeta'], ['efectivo', 'Efectivo'], ['sinpe', 'SINPE Móvil']];
const MEDIO_CAJA_VALIDO = (m) => MEDIOS_CAJA.some(([k]) => k === m);
// Reparte los pagos: lo que no es efectivo no puede pasar del total; el efectivo cubre el resto y da vuelto. Todo en céntimos.
function calcularPagos(entradas, totalC) {
  let noEf = 0, ef = 0;
  for (const e of entradas) { const c = cents(e.recibido); if (e.medio === 'efectivo') ef += c; else noEf += c; }
  if (noEf > totalC) return { ok: false, error: 'Tarjeta y SINPE suman más que el total. Baje ese monto.', falta: 0, vuelto: 0, aplicados: [] };
  const resto = totalC - noEf;
  const efAplic = Math.min(ef, resto);
  const falta = totalC - noEf - efAplic;
  const vuelto = ef - efAplic;
  if (ef > 0 && efAplic === 0) return { ok: false, error: 'El total ya está cubierto con los otros medios de pago. Quite el monto en efectivo o baje el otro pago.', falta: 0, vuelto: 0, aplicados: [] };
  let restoEf = resto;
  const aplicados = [];
  for (const e of entradas) {
    const c = cents(e.recibido);
    if (e.medio === 'efectivo') {
      const a = Math.min(c, restoEf); restoEf -= a;
      if (a > 0) aplicados.push({ medio: 'efectivo', monto: a / 100, referencia: e.ref || null });
    } else if (c > 0) aplicados.push({ medio: e.medio, monto: c / 100, referencia: e.ref || null });
  }
  // Cada pago en efectivo lleva lo que entregó el cliente ("recibido"): lo aplicado a la venta, y el vuelto va en el último pago en efectivo.
  const efectivos = aplicados.filter((a) => a.medio === 'efectivo');
  efectivos.forEach((a) => { a.recibido = a.monto; });
  if (efectivos.length && vuelto > 0) { const u = efectivos[efectivos.length - 1]; u.recibido = (Math.round(u.monto * 100) + vuelto) / 100; }
  return { ok: falta === 0 && (aplicados.length > 0 || totalC === 0), error: null, falta, vuelto, aplicados }; // total cero (cortesía completa): no hay pagos y está bien
}

export default {
  id: 'caja',
  titulo: 'Caja',
  async mount(root, app) {
    await cargarCss();
    const api = app.api;
    const socId = app.soc.id;
    let vivo = true;
    let pantalla = null; // pantalla del cliente (módulo aparte y opcional; si falla o no hay pantalla emparejada, no pasa nada)
    import('./pantalla_emisor.js').then((m) => { if (vivo) { pantalla = m.iniciar(app); pantalla.cuenta(cur); } }).catch(() => {});
    let pedidosWeb = null; // aviso de pedidos nuevos por WhatsApp/web (módulo aparte y opcional; si falla, la caja ni se entera)
    import('./m_pedidos_web.js').then((m) => {
      if (!vivo) return;
      pedidosWeb = m.iniciar(app, { abrirCuenta: async (id) => { await accion(async () => { cur = await api.venta(id); guardarActiva(); }); repintar(); cambiarVista('cuenta'); } });
    }).catch(() => {});
    document.body.classList.add('fx-caja');
    /* ---------- Estado ---------- */
    let catalogo = { cajones: [], productos: [] };
    let catalogoJson = '';
    let barraAviso = null, avisoEl = null;
    let productos = [];
    const prodPorId = new Map();
    let abiertas = [];
    let cur = null; // respuesta de fx_venta de la cuenta activa
    let cajonSel = null;
    let grupoSel = null; // clave de 4 dígitos (cajón + producto) cuyas opciones están abiertas en el panel de opciones; null = panel cerrado
    let vista = 'productos'; // celular: productos | cuenta
    let turnoMostrado = null;
    let ocupadas = 0;
    let cola = Promise.resolve();
    let cambios = 0; // cuenta los cambios hechos aquí: una lectura que empezó antes de un cambio no puede pisarlo
    let zonaCambioEn = 0; // cuándo se movió lo que hay bajo el dedo (panel de opciones, cajón)
    const recienMovida = () => performance.now() - zonaCambioEn < 450; // un segundo toque casi simultáneo no agrega nada
    let roCajones = null; // observador del tamaño de la tira de cajones (se desconecta al salir)
    let totalesAlineados = new Map(); // total de cada línea ya con el ₡ alineado (se calcula al pintar la cuenta)
    let zonaEfectivo = null; // las cajitas de entrada y salida de efectivo (arriba a la derecha); se actualizan solas, sin tocar la cuenta
    let buscador = null, asideCuenta = null, barraCuentas = null, gridProd = null, tabsCajon = null, panelOpc = null, medioCat = null, barraMovil = null, cajaEl = null, buscadorWrap = null;
    const tarjetas = new Map(); // producto_id -> badge (productos que se cobran con un toque)
    const tarjetasMod = new Map(); // producto_id -> badge (opciones del producto abierto)
    const tarjetasGrupo = new Map(); // clave de producto con modificadores -> badge con el total de sus modificadores en la cuenta
    const btnsGrupo = new Map(); // clave de producto con modificadores -> su mosaico (para marcar el que tiene las opciones abiertas)
    const gruposActuales = new Map(); // clave -> grupo del cajón que se está viendo
    const timers = [];

    // Las acciones sobre la cuenta se hacen una tras otra para que dos toques rápidos no se pisen.
    // Si la falla es de red o del servidor (transitoria), la cuenta se queda como estaba en pantalla y sale «Intentar de nuevo».
    function quitarAviso() { avisoEl?.remove(); avisoEl = null; requestAnimationFrame(midePegajosos); }
    function avisoDeRed(e, fn, antes, idCuenta) {
      quitarAviso();
      const intentar = h('button.btn.primario', { type: 'button' }, 'Intentar de nuevo');
      intentar.addEventListener('click', () => conBoton(intentar, async () => {
        // Antes de repetir se lee la cuenta del servidor: si el cambio sí había llegado, no se vuelve a hacer (así no se duplica un producto)
        const v = await api.venta(idCuenta);
        cur = v; guardarActiva();
        if (firmaCuenta(v) !== antes) { quitarAviso(); repintar(); toast('El cambio sí se había guardado. La cuenta se actualizó con lo que hay guardado; revise que esté como esperaba.'); return; }
        quitarAviso();
        await accion(fn);
      }));
      avisoEl = h('div.aviso-red', { role: 'alert' },
        h('div.aviso-red-txt', h('strong', 'El último cambio no se guardó. '), textoDeError(e) + ' Su cuenta sigue en pantalla.'),
        h('div.fila', intentar, h('button.btn', { type: 'button', onclick: quitarAviso }, 'Dejar la cuenta como está')));
      barraAviso?.replaceChildren(avisoEl);
      requestAnimationFrame(midePegajosos);
    }
    // estado (opcional): recibe { ok } o { error }, para que una ventana pueda quedarse abierta si el servidor rechazó lo escrito
    function accion(fn, estado) {
      const p = cola.then(async () => {
        if (!vivo) return;
        ocupadas++;
        const antes = cur ? firmaCuenta(cur) : null, idCuenta = cur?.venta?.id || null;
        try { await fn(); if (estado) estado.ok = true; if (avisoEl) quitarAviso(); }
        catch (e) {
          if (estado) estado.error = e;
          if (esTransitorio(e) && idCuenta) avisoDeRed(e, fn, antes, idCuenta);
          else toast(textoDeError(e), 'error', 7000);
          // Alguien desactivó ese producto desde otro aparato: se vuelve a pedir el menú para que ya no aparezca
          if (/desactivado y no se puede vender/i.test(e?.message || '')) setTimeout(revisarCatalogo, 500);
          // Otro aparato cerró la caja mientras esta pantalla la creía abierta: se pone al día el turno y la pantalla pasa a «La caja está cerrada»
          if (/abra el turno de caja|turno (ya )?(est[aá] )?cerrado|turno no existe/i.test(e?.message || '')) setTimeout(() => { if (vivo) app.refrescar().catch(() => {}); }, 400);
          if (cur && asideCuenta) pintarCuenta();
        }
        finally { ocupadas--; cambios++; }
      });
      cola = p;
      return p;
    }

    /* ---------- Carga de datos ---------- */
    // El catálogo queda en memoria (api.catalogo): al volver a la Caja o cambiar de local no se pide otra vez hasta que alguien edite productos
    function usarCatalogo(c) {
      catalogo = c;
      catalogoJson = JSON.stringify(c);
      productos = (c.productos || []).map((p) => ({ ...p, _n: norm(p.nombre) })).sort((a, b) => (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0));
      prodPorId.clear();
      productos.forEach((p) => prodPorId.set(p.id, p));
      if (!c.cajones.some((x) => x.id === cajonSel)) cajonSel = c.cajones[0]?.id || null;
    }
    async function cargarCatalogo() { usarCatalogo(await api.catalogo(socId)); }
    // Cada 5 minutos se vuelve a pedir en silencio por si se cambió un precio desde otro aparato
    async function revisarCatalogo() {
      if (!vivo || document.hidden || !cajaEl || ocupadas > 0 || document.querySelector('.modal-fondo')) return;
      try {
        const nuevo = await api.catalogo(socId, false, { forzar: true });
        if (!vivo || JSON.stringify(nuevo) === catalogoJson) return;
        usarCatalogo(nuevo);
        pintarCajones(); pintarProductos();
        if (cur) { cur = await api.venta(cur.venta.id); repintar(); }
        toast('Se actualizaron los productos o precios del menú.');
      } catch { /* sin conexión: queda el menú que ya está en pantalla */ }
    }
    async function cargarAbiertas() { abiertas = (await api.ventasAbiertas(socId)) || []; }
    async function elegirInicial() {
      // La caja siempre queda en una cuenta lista para llenar (5 nov 2026): si no hay ninguna que no esté en espera (cuentas todas en espera, o ninguna),
      // se usa la vacía que ya exista o se abre una nueva. Una cuenta en espera no se abre sola: se toca su nombre en la barra.
      const guardada = lsGet('cuenta_' + socId);
      const id = (abiertas.find((a) => a.id === guardada && a.tipo_servicio !== 'espera') || abiertas.find((a) => a.tipo_servicio !== 'espera'))?.id || null;
      if (id) { cur = await api.venta(id); guardarActiva(); } else await abrirCuentaParaElSiguiente();
    }
    function ventaVacia(v) { return { venta: v, lineas: [], pagos: [], cliente: null, comprobante: null }; }
    let lugarQueQuedo = -1; // dónde estaba la cuenta que se acaba de cobrar o anular: la caja sigue en la vecina, no salta a la más antigua
    function sacarDeLista(id) { lugarQueQuedo = abiertas.findIndex((a) => a.id === id); abiertas = abiertas.filter((a) => a.id !== id); }
    async function pasarALaSiguiente() {
      const vecina = lugarQueQuedo >= 0 && abiertas.length ? abiertas[Math.min(lugarQueQuedo, abiertas.length - 1)] : null;
      lugarQueQuedo = -1;
      const lista = (a) => a && a.tipo_servicio !== 'espera';
      const sig = [vecina, abiertas.find((a) => a.id === lsGet('cuenta_' + socId)), ...abiertas].find(lista);
      // Sin otra cuenta lista para llenar (todas en espera, o ninguna): se abre una nueva, la caja nunca queda sin cuenta activa
      if (sig) { cur = await api.venta(sig.id); guardarActiva(); } else await abrirCuentaParaElSiguiente();
    }
    // Al cobrar, la caja siempre queda en una cuenta nueva y vacía para el siguiente cliente, haya o no otras cuentas abiertas (4 nov 2026).
    // Si ya hay una vacía y sin nombre (la de un cobro anterior), se usa esa en lugar de abrir otra.
    async function abrirCuentaParaElSiguiente() {
      const vacia = abiertas.find((a) => a.estado === 'abierta' && Number(a.lineas) === 0 && (!String(a.referencia || '').trim() || esNombreAuto(a.referencia)));
      if (vacia) { cur = await api.venta(vacia.id); guardarActiva(); } else await crearCuentaBuffet();
    }
    function guardarActiva() { if (cur) lsSet('cuenta_' + socId, cur.venta.id); }
    function sincronizarBarra() {
      if (!cur) return;
      const v = cur.venta;
      const fila = { id: v.id, numero: v.numero, estado: v.estado, tipo_servicio: v.tipo_servicio, referencia: v.referencia, telefono: v.telefono, prefactura_numero: v.prefactura_numero, prefactura_vigente: v.prefactura_vigente, prefactura_revision: v.prefactura_revision, total: v.total, creado_en: v.creado_en, cliente_id: v.cliente_id, lineas: cur.lineas.length };
      const i = abiertas.findIndex((a) => a.id === v.id);
      if (i >= 0) abiertas[i] = fila; else abiertas.push(fila);
      abiertas.sort((a, b) => (a.creado_en < b.creado_en ? -1 : 1));
    }
    function repintar(irAlFinal) {
      sincronizarBarra();
      pintarBarra(); pintarCuenta(irAlFinal); pintarMovil(); actualizarInsignias();
    }

    /* ---------- Sin turno: abrir caja ---------- */
    async function pintarSinTurno() {
      // Mismo formulario que «Apertura y cierre de caja»: el monto se escribe, se lee «Abrirá la caja con ₡X» y no se abre en ₡0 por descuido.
      if (!vivo) return;
      const form = crearFormularioApertura({ api, socId, terminal: app.terminal, local: nombreLocal(app.soc), soc: app.soc,
        alAbrir: async (res) => {
          await app.refrescar();
          if (res && res.ya_abierto) toast('La caja ya estaba abierta (la abrió ' + (res.abierto_por || 'otra persona') + ') con ' + money(res.fondo_inicial ?? 0) + '. No se cambió el efectivo con que abrió.', 'ok', 9000);
          if ((app.turno?.id || null) !== turnoMostrado) await iniciar();
        } });
      // Decisión de Emil (30 oct 2026): entradas y salidas de efectivo ya no se ven en Facturación (confunden a la vendedora); se anotan en «Apertura y cierre de caja».
      zonaEfectivo?.destruir(); zonaEfectivo = null;
      root.replaceChildren(h('div.caja-sin-turno'), h('div.caja-abrir.tarjeta',
        h('h1', 'Abrir caja'),
        h('p', 'La caja de ' + nombreLocal(app.soc) + ' está cerrada. Para empezar a vender, abra la caja.'),
        form.el));
      form.enfocar();
    }

    /* ---------- Lista flotante «SINPE» (bandera sinpe_tarjeta) ----------
       Pastilla pequeña «Ver SINPE» en la esquina; al tocarla abre una ventana flotante con la lista de solo lectura (filtro, hora del último aviso, «Refrescar» y refresco
       automático). Se cierra y no vuelve a abrirse sola. No muestra totales ni sumas ni conteos, no toca el cierre de turno y nada depende de ella (Emil, 17 nov 2026). Apagada la bandera, no existe. */
    let sinpeFlot = null;
    const sinpeFila = h('div.sinpe-flot-fila', { hidden: true }); // lugar fijo de la pastilla: esquina inferior derecha, al pie de la columna de la cuenta; mide 0 de alto, no mueve nada ni tapa cajones ni botones
    function quitarSinpeFija() { sinpeFlot?.destruir(); sinpeFlot = null; sinpeFila.hidden = true; }
    function sincronizarSinpeFija() {
      if (!vivo) return;
      if (!sinpeActivo()) { quitarSinpeFija(); return; }
      if (sinpeFlot || !cajaEl) return;
      sinpeFlot = flotanteSinpe({ soc: socId, empresa: app.empresa?.codigo || 'soda', anclaje: sinpeFila });
      sinpeFila.hidden = false;
    }
    const alBanderaSinpe = () => sincronizarSinpeFija();
    document.addEventListener('app:sinpe-bandera', alBanderaSinpe);

    /* ---------- Estructura de la caja con turno abierto ---------- */
    function armarCaja() {
      quitarSinpeFija();
      barraCuentas = h('div.cuentas-bar');
      buscador = crearBuscador({ alElegir: (p) => agregarProducto(p), enLinea: false });
      buscadorWrap = h('div.buscador', buscador.el);
      tabsCajon = h('div.cajones', { role: 'group', 'aria-label': 'Cajones de productos' });
      roCajones?.disconnect();
      if (typeof ResizeObserver === 'function') { roCajones = new ResizeObserver(midePegajosos); roCajones.observe(tabsCajon); }
      gridProd = h('div.productos', { role: 'group', 'aria-label': 'Productos del cajón' });
      panelOpc = h('aside.opciones#panel-opciones', { 'aria-label': 'Opciones del producto elegido', hidden: true });
      medioCat = h('div.catalogo-medio', gridProd, panelOpc);
      asideCuenta = h('aside.caja-cuenta', { 'aria-label': 'Cuenta activa' });
      barraMovil = h('div.barra-movil');
      barraAviso = h('div.avisos-caja');
      zonaEfectivo?.destruir(); zonaEfectivo = null;
      cajaEl = h('div.caja.v-' + vista,
        barraAviso,
        h('div.caja-cuerpo',
          h('div.caja-izq', barraCuentas, buscadorWrap,
            h('section.caja-catalogo', { 'aria-label': 'Productos' }, tabsCajon, medioCat)),
          h('div.caja-der', asideCuenta, sinpeFila)),
        barraMovil);
      root.replaceChildren(cajaEl);
      Promise.race([cargarBanderaSinpe(), new Promise((ok) => setTimeout(ok, 3000))]).then(sincronizarSinpeFija).catch(() => {});
      buscador.inp.addEventListener('focus', () => { cajaEl.classList.add('bus-activo'); if (!fino()) setTimeout(irAlBuscador, 250); });
      // La barra compacta se queda un instante después de cerrar el teclado: si no, al tocar «Cobrar» el botón se movería antes de soltar el dedo y el toque se perdería
      buscador.inp.addEventListener('blur', () => setTimeout(() => { if (cajaEl && document.activeElement !== buscador.inp) cajaEl.classList.remove('bus-activo'); }, 300));
      midePegajosos();
      pintarCajones(); pintarProductos();
      repintar();
      if (fino()) buscador.inp.focus();
    }
    function midePegajosos() {
      const cab = document.querySelector('.cabecera');
      const movil = window.matchMedia('(max-width:979px)').matches, bajo = window.matchMedia('(max-height:520px)').matches;
      if (cab) document.documentElement.style.setProperty('--cab-h', (movil ? 0 : cab.offsetHeight) + 'px');
      // Alto real de la barra de abajo (ya incluye el área segura del aparato): el panel de opciones se apoya justo encima
      document.documentElement.style.setProperty('--barra-h', (barraMovil && movil ? barraMovil.offsetHeight : 76) + 'px');
      if (buscadorWrap) document.documentElement.style.setProperty('--bus-h', buscadorWrap.offsetHeight + 'px');
      // En pantalla grande la parte izquierda mide justo lo que queda de pantalla: los cajones siempre arriba y solo se desplazan los productos y las opciones por dentro
      const izq = cajaEl?.querySelector('.caja-izq');
      if (izq) {
        if (window.matchMedia('(min-width:980px)').matches) {
          const arriba = izq.getBoundingClientRect().top + window.scrollY;
          izq.style.setProperty('--caja-alto', Math.max(0, Math.floor(window.innerHeight - arriba - 18)) + 'px');
        } else izq.style.removeProperty('--caja-alto');
      }
      if (tabsCajon) document.documentElement.style.setProperty('--cajones-h', tabsCajon.offsetHeight + 'px');
      // Celular: el panel de opciones queda fijo sobre la barra de abajo; su alto se reserva al final de la lista para que ningún producto quede tapado
      // (en celular acostado, de poca altura, el panel no se fija: queda en el flujo de la página y no se reserva espacio)
      document.documentElement.style.setProperty('--opc-h', (panelOpc && !panelOpc.hidden && movil && !bajo ? panelOpc.offsetHeight : 0) + 'px');
    }
    // En celular deja el buscador arriba de la pantalla (la cabecera de la app sube y se va)
    function irAlBuscador() {
      if (!cajaEl || !window.matchMedia('(max-width:979px)').matches) return;
      window.scrollTo({ top: Math.max(0, cajaEl.getBoundingClientRect().top + window.scrollY - 4) });
    }
    function cambiarVista(v) {
      vista = v;
      cajaEl.classList.remove('v-productos', 'v-cuenta'); cajaEl.classList.add('v-' + v);
      pintarMovil();
      irAlBuscador();
    }

    /* ---------- Buscador reutilizable ---------- */
    let contadorBus = 0;
    function crearBuscador({ alElegir, enLinea }) {
      const id = 'bus-' + (++contadorBus);
      let res = [], sel = 0;
      const inp = h('input.campo.buscador-inp', { id, type: 'text', placeholder: 'Nombre o código (ej. ham dob)', 'aria-label': 'Buscar producto', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search' });
      const borrar = h('button.btn', { type: 'button', hidden: true, onclick: () => { limpiar(); inp.focus(); } }, 'Borrar búsqueda');
      const lista = h('div.resultados', { role: 'listbox', 'aria-label': 'Resultados', hidden: true });
      const el = h('div.buscador-caja' + (enLinea ? '.en-linea' : ''),
        h('label.etq', { for: id }, h('span.rotulo', h('span', 'Buscar producto')),
          h('span.buscador-fila', inp, borrar)),
        lista);
      function marcar() { [...lista.querySelectorAll('.res-item')].forEach((b, i) => b.setAttribute('aria-selected', String(i === sel))); lista.querySelector('.res-item[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }
      function pintar() {
        const q = inp.value.trim();
        borrar.hidden = !inp.value;
        lista.replaceChildren();
        if (!q) { lista.hidden = true; res = []; return; }
        res = buscarEn(productos, q); sel = 0; lista.hidden = false;
        if (!res.length) { lista.append(h('div.res-vacio', 'No hay productos que coincidan con «' + q + '». Pruebe con menos letras.')); return; }
        res.slice(0, 50).forEach((p, i) => lista.append(h('button.res-item', {
          type: 'button', role: 'option', 'aria-selected': String(i === 0),
          onmousedown: (e) => e.preventDefault(), onclick: () => elegir(p),
        }, h('span.res-nom', p.nombre), h('span.res-pre' + (p.descripcion_libre || p.precio_abierto ? '.abierto' : ''), textoPrecio(p)),
        h('span.res-cod', p.codigo + ' · ' + (catalogo.cajones.find((c) => c.id === p.cajon_id)?.nombre || '')))));
        if (res.length > 50) lista.append(h('div.res-vacio', 'Hay ' + (res.length - 50) + ' más. Escriba más letras para acotar.'));
      }
      function limpiar() { inp.value = ''; pintar(); }
      async function elegir(p) {
        limpiar();
        if (!fino()) inp.blur();
        await alElegir(p);
        if (fino() && vivo) inp.focus();
      }
      inp.addEventListener('input', pintar);
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' && res.length) { e.preventDefault(); sel = Math.min(sel + 1, Math.min(res.length, 50) - 1); marcar(); }
        else if (e.key === 'ArrowUp' && res.length) { e.preventDefault(); sel = Math.max(sel - 1, 0); marcar(); }
        else if (e.key === 'Escape') { limpiar(); }
        else if (e.key === 'Enter') {
          e.preventDefault();
          const q = inp.value.trim();
          if (!q) return;
          const p = (/^\d{6}$/.test(q) ? productos.find((x) => x.codigo === q) : null) || res[sel];
          if (p) elegir(p); else toast('No encontré ese producto. Revise el código o el nombre.', 'error');
        }
      });
      return { el, inp, limpiar, pintar };
    }

    /* ---------- Cajones y productos ---------- */
    // Los cajones están siempre arriba. En pantalla ancha se ven los 16 a la vez; en pantalla angosta se acomodan en filas (nunca una tira que se deslice de lado).
    // Alto de lo que queda pegado arriba en el celular (buscador + tira de cajones): hasta ahí hay que bajar la lista para que no quede tapada
    const altoPegado = () => {
      const bus = buscadorWrap?.offsetHeight || 0;
      return bus + 8;
    };
    function pintarCajones() {
      // Cada cajón es un mosaico del mismo alto que los productos y las opciones, numerado con su código (01, 02…), que es también el comienzo del código de sus productos
      tabsCajon.replaceChildren(...catalogo.cajones.map((c) => h('button.cajon-btn.mos.mos-1', {
        type: 'button', title: c.nombre, 'aria-pressed': String(c.id === cajonSel),
        'aria-label': 'Cajón ' + c.codigo + ', ' + c.nombre,
        onclick: () => {
          zonaCambioEn = performance.now();
          cajonSel = c.id; grupoSel = null; pintarCajones(); pintarProductos();
          // Celular: si la página estaba bajada, la lista nueva se muestra desde su primer producto (sin tocar nada si ya se ve)
          if (window.matchMedia?.('(max-width:979px)').matches) requestAnimationFrame(() => {
            if (medioCat.getBoundingClientRect().top < altoPegado() - 2) window.scrollTo({ top: Math.max(0, medioCat.getBoundingClientRect().top + window.scrollY - altoPegado()), behavior: 'smooth' });
          });
        },
      }, h('span.mos-nombre', h('span.mos-num', { 'aria-hidden': 'true' }, c.codigo), c.nombre))));
      requestAnimationFrame(() => {
        midePegajosos();
      });
    }
    // Cascada de 3 niveles, igual que Prisma: cajón (nivel 1) → producto (nivel 2) → modificador (nivel 3).
    // Un artículo con modificador_nombre pertenece a un producto con opciones (código CCPPMM, mismo CCPP).
    // Los demás se cobran con un toque en el nivel 2. El modificador es el artículo final: lleva su propio precio, CABYS e IVA.
    function nivelesDelCajon(lista) {
      const salida = [], grupos = new Map();
      for (const p of lista) {
        if (!p.modificador_nombre) { salida.push({ directo: p }); continue; }
        const clave = p.codigo.slice(0, 4);
        let g = grupos.get(clave);
        if (!g) { g = { clave, nombre: p.producto_nombre || p.nombre, opciones: [] }; grupos.set(clave, g); salida.push({ grupo: g }); }
        g.opciones.push(p);
      }
      return salida;
    }
    const sonido = (b) => { b.classList.add('tocado'); setTimeout(() => b.classList.remove('tocado'), 180); };
    // Precio corto para el mosaico: sin «,00» cuando es un monto entero, para que quepa en una línea
    const precioCorto = (n) => (Number.isInteger(Number(n)) ? money0(n) : money(n));
    const textoPrecioCorto = (p) => (p.descripcion_libre ? 'Precio en la cuenta' : p.precio_abierto ? 'Precio abierto' : precioCorto(p.precio_final));
    // Mosaico de un artículo que se cobra con un toque. numero = su lugar en la lista que se ve; nivel 2 = producto (ámbar), nivel 3 = opción (verde azulado).
    // El número va pegado al nombre y el pie lleva el código a la izquierda y el precio a la derecha: no queda espacio en blanco dentro del mosaico.
    function tarjetaArticulo(p, nombre, alAgregar, numero, nivel = 2, registro = tarjetas) {
      const badge = h('span.prod-cuenta', { hidden: true, 'aria-hidden': 'true' });
      const btn = h('button.prod.mos.mos-' + nivel, {
        type: 'button', title: nombre + ' · código ' + p.codigo, 'aria-label': 'Agregar ' + p.nombre + ', ' + (p.descripcion_libre ? 'se escribe el detalle y el precio' : p.precio_abierto ? 'precio abierto' : money(p.precio_final)),
        onclick: (e) => { if (recienMovida()) return; sonido(e.currentTarget); alAgregar?.(); agregarProducto(p); },
      }, h('span.prod-nombre.mos-nombre', h('span.mos-num', { 'aria-hidden': 'true' }, String(numero ?? '')), nombre),
      h('span.prod-pie', h('span.prod-cod', p.codigo), h('span.prod-precio' + (p.precio_abierto || p.descripcion_libre ? '.abierto' : ''), textoPrecioCorto(p))), badge);
      registro.set(p.id, badge);
      return btn;
    }
    // Mosaico de un producto con opciones: al tocarlo se abre su panel de opciones al lado (o debajo) y queda marcado; los productos siguen a la vista.
    function tarjetaGrupo(g, numero) {
      const precios = g.opciones.filter((p) => !p.precio_abierto && !p.descripcion_libre && Number(p.precio_final) > 0).map((p) => Number(p.precio_final));
      const min = precios.length ? Math.min(...precios) : null, max = precios.length ? Math.max(...precios) : null;
      const n = g.opciones.length;
      const resumen = min == null ? 'Precio abierto' : min === max ? precioCorto(min) : 'desde ' + precioCorto(min);
      const badge = h('span.prod-cuenta', { hidden: true, 'aria-hidden': 'true' });
      const btn = h('button.prod.prod-grupo.mos.mos-2', {
        type: 'button', title: g.nombre + ' · ' + n + (n === 1 ? ' opción' : ' opciones'), 'aria-pressed': String(g.clave === grupoSel), 'aria-expanded': String(g.clave === grupoSel), 'aria-controls': 'panel-opciones',
        'aria-label': 'Ver las ' + n + (n === 1 ? ' opción' : ' opciones') + ' de ' + g.nombre + ', ' + (min == null ? 'precio abierto' : min === max ? money(min) : 'desde ' + money(min)),
        onclick: (e) => { sonido(e.currentTarget); abrirGrupo(g); },
      }, h('span.prod-nombre.mos-nombre', h('span.mos-num', { 'aria-hidden': 'true' }, String(numero ?? '')), g.nombre),
      h('span.prod-pie', h('span.prod-precio' + (min == null ? '.abierto' : ''), resumen), h('span.prod-flecha', { 'aria-hidden': 'true' }, '›')), badge);
      tarjetasGrupo.set(g.clave, badge);
      btnsGrupo.set(g.clave, btn);
      return btn;
    }
    function marcarGrupo() {
      for (const [clave, b] of btnsGrupo) { b.setAttribute('aria-pressed', String(clave === grupoSel)); b.setAttribute('aria-expanded', String(clave === grupoSel)); }
    }
    function abrirGrupo(g) {
      zonaCambioEn = performance.now();
      grupoSel = g.clave;
      marcarGrupo();
      pintarPanel(g);
      panelOpc.querySelector('.opciones-grid')?.scrollTo?.(0, 0);
      // Celular: la lista de productos sube hasta quedar justo debajo de la tira de cajones, así se ve la mayor parte posible entre la tira y el panel de opciones;
      // si el producto elegido quedara tapado por el panel, la página sube hasta que él quede arriba de la franja
      // Celular acostado: el panel corre con la página; se trae a la vista, justo arriba de la barra de abajo, para que «Cerrar opciones» y las opciones se alcancen sin buscar
      if (window.matchMedia?.('(max-width:979px) and (max-height:520px)').matches) { requestAnimationFrame(() => { if (!panelOpc.hidden) panelOpc.scrollIntoView({ block: 'start', behavior: 'smooth' }); }); return; }
      if (window.matchMedia?.('(max-width:979px)').matches) requestAnimationFrame(() => {
        const b = btnsGrupo.get(g.clave);
        if (!b || panelOpc.hidden) return;
        const arriba = altoPegado(), abajo = panelOpc.getBoundingClientRect().top - 6;
        const lista = gridProd.getBoundingClientRect(), r = b.getBoundingClientRect();
        let sube = lista.top - arriba;
        if (r.bottom - sube > abajo) sube = r.top - arriba;
        if (Math.abs(sube) > 2) window.scrollTo({ top: Math.max(0, window.scrollY + sube), behavior: 'smooth' });
      });
    }
    function cerrarPanel() {
      zonaCambioEn = performance.now();
      grupoSel = null;
      marcarGrupo();
      pintarPanel(null);
    }
    // Panel de opciones (nivel 3): sin «Volver». Los productos y los cajones se quedan a la vista; el panel se cambia tocando otro producto y se cierra con «Cerrar opciones».
    function pintarPanel(g) {
      tarjetasMod.clear();
      medioCat.classList.toggle('con-opciones', !!g);
      panelOpc.hidden = !g;
      if (!g) { panelOpc.replaceChildren(); midePegajosos(); return; }
      panelOpc.replaceChildren(
        h('div.opciones-cab',
          h('div.opciones-tit', h('strong', g.nombre), h('small', 'Toque la opción que desea agregar a la cuenta')),
          h('button.btn.cerrar-opc', { type: 'button', onclick: cerrarPanel, 'aria-label': 'Cerrar las opciones de ' + g.nombre }, 'Cerrar opciones')),
        h('div.opciones-grid', { role: 'group', 'aria-label': 'Opciones de ' + g.nombre }, ...g.opciones.map((p, i) => tarjetaArticulo(p, p.modificador_nombre, null, i + 1, 3, tarjetasMod))));
      actualizarInsignias();
      midePegajosos();
    }
    // Tres zonas a la vez: cajones (arriba), productos del cajón y, al lado, las opciones del producto elegido.
    // Sin «Volver»: tocar otro cajón o otro producto cambia lo que se ve sin pasos intermedios.
    function pintarProductos() {
      tarjetas.clear(); tarjetasGrupo.clear(); btnsGrupo.clear(); gruposActuales.clear();
      const lista = productos.filter((p) => p.cajon_id === cajonSel);
      if (!lista.length) {
        gridProd.replaceChildren(h('div.vacio', { style: 'grid-column:1/-1' }, 'Este cajón no tiene productos activos.'));
        grupoSel = null; pintarPanel(null);
        return;
      }
      // Productos de la A a la Z, con los adicionales al final y de últimos el adicional extra y las porciones extra
      const niveles = ordenarMenu(nivelesDelCajon(lista), (x) => (x.grupo ? x.grupo.nombre : x.directo.nombre));
      niveles.forEach((x) => { if (x.grupo) gruposActuales.set(x.grupo.clave, x.grupo); });
      const abierto = grupoSel ? gruposActuales.get(grupoSel) || null : null;
      if (grupoSel && !abierto) grupoSel = null; // el catálogo cambió y ese producto ya no existe
      gridProd.replaceChildren(...niveles.map((x, i) => (x.grupo ? tarjetaGrupo(x.grupo, i + 1) : tarjetaArticulo(x.directo, x.directo.nombre, null, i + 1, 2))));
      pintarPanel(abierto);
      actualizarInsignias();
    }
    function actualizarInsignias() {
      const cuenta = new Map(), porGrupo = new Map();
      (cur?.lineas || []).forEach((l) => {
        const n = Number(l.cantidad);
        cuenta.set(l.producto_id, (cuenta.get(l.producto_id) || 0) + n);
        const p = prodPorId.get(l.producto_id);
        if (p?.modificador_nombre) { const k = p.codigo.slice(0, 4); porGrupo.set(k, (porGrupo.get(k) || 0) + n); }
      });
      for (const registro of [tarjetas, tarjetasMod]) {
        for (const [id, badge] of registro) {
          const n = cuenta.get(id);
          badge.hidden = !n;
          if (n) badge.textContent = num(n, 3);
        }
      }
      for (const [clave, badge] of tarjetasGrupo) {
        const n = porGrupo.get(clave);
        badge.hidden = !n;
        if (n) badge.textContent = num(n, 3);
      }
      // Para quien usa lector de pantalla: la cantidad que ya lleva la cuenta se agrega al nombre del botón
      for (const registro of [tarjetas, tarjetasMod, tarjetasGrupo]) {
        for (const [id, badge] of registro) {
          const b = badge.parentElement;
          if (!b) continue;
          if (b.dataset.etq == null) b.dataset.etq = b.getAttribute('aria-label') || '';
          const n = registro === tarjetasGrupo ? porGrupo.get(id) : cuenta.get(id);
          b.setAttribute('aria-label', b.dataset.etq + (n ? ', ' + num(n, 3) + ' en la cuenta' : ''));
        }
      }
    }

    /* ---------- Barra de cuentas abiertas ---------- */
    function pintarBarra() {
      const botones = abiertas.map((c) => {
        const act = cur && cur.venta.id === c.id;
        return h('button.cuenta-btn' + (c.estado === 'prefacturada' ? '.prefact' : ''), {
          type: 'button', 'aria-pressed': String(!!act), 'data-id': c.id,
          onclick: () => { if (!act) accion(async () => { cur = await api.venta(c.id); guardarActiva(); repintar(); }); cambiarVista('cuenta'); },
        }, h('span.c-tipo', (c.tipo_servicio === 'buffet' && c.referencia ? numCuenta(c.numero) : (TIPOS_SERVICIO[c.tipo_servicio] || c.tipo_servicio)) + (c.estado === 'prefacturada' ? (c.prefactura_vigente === false ? ' · cambió, imprima otra prefactura' : ' · prefactura') : '')),
        h('span.c-ref', c.referencia || numCuenta(c.numero)),
        h('span.c-tot', c.lineas + (Number(c.lineas) === 1 ? ' producto · ' : ' productos · ') + money(c.total)));
      });
      // Las cuentas se acomodan en filas: todas a la vista, sin tira que se deslice de lado
      const lista = h('div.cuentas-lista', { role: 'group', 'aria-label': 'Cuentas abiertas' }, botones.length ? botones : h('span.cuentas-vacio', 'No hay cuentas abiertas. Toque un producto para empezar una.'));
      const envoltura = h('div.cuentas-envoltura', lista);
      // Los ajustes de la impresora ya no están aquí: viven en Administración, Configuración
      barraCuentas.replaceChildren(envoltura,
        h('button.btn.btn-efectivo', { type: 'button', 'aria-label': 'Entradas y salidas de efectivo', onclick: seguro(abrirEfectivo) }, h('span', 'Entradas y salidas'), h('span.btn-efectivo-sub', 'de efectivo')),
        // Orden de Emil (6 nov 2026): a la derecha de «Entradas y salidas» (antes «Efectivo», que se confundía con la forma de pago), un botón ámbar «Cuenta nueva» para abrir cuentas nuevas
        h('button.btn.ambar.btn-cuenta-nueva', { type: 'button', onclick: seguro(nuevaCuenta) }, 'Cuenta nueva'));
    }

    /* ---------- Cuenta nueva, poner en espera y cambiar nombre ---------- */
    // Decisión de Emil (3 nov 2026): la cuenta nueva no pregunta nada (se factura de una vez). Al final, «Poner en espera» pide solo un nombre
    // (Emil, Express, lo que sea) y la cuenta queda en la lista de arriba. Ya no se elige buffet / para llevar / express al abrir.
    function dialogoNombre({ titulo, boton, inicial }) {
      return new Promise((ok) => {
        let hecho = false;
        const nombre = h('input.campo', { type: 'text', maxlength: 60, value: inicial || '', autocomplete: 'off', placeholder: 'Ej. Emil, Express, mesa 3' });
        const err = h('div.error-caja', { hidden: true });
        const enviar = (cerrar) => {
          const ref = nombre.value.trim();
          if (!ref) { err.textContent = 'Escriba un nombre para encontrar la cuenta después.'; err.hidden = false; nombre.focus(); return; }
          hecho = true; cerrar(); ok(ref);
        };
        let cerrarFn;
        const m = modal({ titulo, ancho: 460, alCerrar: () => { if (!hecho) ok(null); },
          contenido: h('div.col', h('label.etq', 'Nombre de la cuenta', nombre), err),
          botones: [{ texto: 'Cancelar', onclick: (c) => c() }, { texto: boton, clase: 'primario', onclick: (c) => enviar(c) }] });
        cerrarFn = m.cerrar;
        nombre.addEventListener('keydown', (e) => { if (e.key === 'Enter') enviar(cerrarFn); });
        setTimeout(() => nombre.focus(), 60);
      });
    }

    // Ya no hay botón «Nueva cuenta» en la barra: la caja siempre abre sola la cuenta siguiente. Esta función queda para «Siguiente cliente» (tras un cobro)
    // y para «Intentar de nuevo» cuando la red falló al abrirla. Reutiliza la vacía que exista: nunca hay más de una cuenta nueva vacía.
    async function nuevaCuenta() {
      await accion(async () => {
        await abrirCuentaParaElSiguiente();
        repintar();
      });
      cambiarVista('productos');
      if (fino() && cur) buscador.inp.focus();
    }
    // Decisión de Emil (5 nov 2026): toda cuenta nace con nombre «Cuenta N» (N = el menor número que no usa otra cuenta abierta o en espera; al quedar
    // vacía la caja el conteo vuelve a 1, y un número que se liberó se reutiliza). «Poner en espera» ya no pregunta nada: es un toque, y la caja
    // queda en una cuenta nueva lista para llenar. «En espera e imprimir prefactura» hace además la prefactura y la imprime (tiquete).
    function nombreLibre() {
      const usados = new Set(abiertas.map((a) => AUTO_NOMBRE.exec(String(a.referencia || '').trim())).filter(Boolean).map((m) => Number(m[1])));
      let n = 1; while (usados.has(n)) n++;
      return 'Cuenta ' + n;
    }
    let esperando = false; // un segundo toque mientras se guarda no hace nada
    async function ponerEnEspera(imprimir) {
      if (!cur || esperando) return;
      esperando = true;
      try {
        await cola;
        if (!cur || !cur.lineas.length) return;
        const v = cur.venta, id = v.id;
        // Un nombre escrito por la cajera se respeta; si no, el del cliente elegido; si no, el «Cuenta N» que ya tenía (o uno nuevo)
        const real = v.referencia && !esNombreAuto(v.referencia) ? String(v.referencia).trim() : '';
        const ref = real || (cur.cliente?.nombre ? String(cur.cliente.nombre).trim().slice(0, 60) : '') || String(v.referencia || '').trim() || nombreLibre();
        const st = {}, fallas = {};
        await accion(async () => {
          cur = await api.ventaDatos(id, { tipo: 'espera', referencia: ref, telefono: v.telefono || '' });
          sincronizarBarra();
          if (imprimir) {
            try { cur = await api.prefacturar(id); sincronizarBarra(); fallas.prefOk = true; } catch (e) { fallas.pref = e; }
          }
          cur = null;
          // Sigue una cuenta nueva y vacía (o la vacía que ya haya); si falla, lo ya puesto en espera no se pierde
          try { await abrirCuentaParaElSiguiente(); } catch (e) { cur = null; fallas.nueva = e; }
          repintar();
        }, st);
        if (st.error) return;
        cambiarVista('productos');
        if (cur && fino()) buscador.inp.focus();
        let msg = 'En espera: ' + ref + '. Toque su nombre arriba para seguir con ella.', error = false;
        if (imprimir) {
          if (fallas.pref) { error = true; msg = 'La cuenta quedó en espera («' + ref + '») pero no se pudo crear la prefactura: ' + textoDeError(fallas.pref) + ' Ábrala arriba y toque «Prefactura (no es factura)».'; }
          else {
            try { await (await imp()).imprimirPrefactura(id); prefCambiada.delete(id); msg = 'En espera: ' + ref + '. Se abrió la impresión de la prefactura. Recuerde: esto no es una factura.'; }
            catch (e) { error = true; msg = 'La cuenta quedó en espera («' + ref + '») y la prefactura quedó creada, pero no se pudo imprimir: ' + textoDeError(e) + ' Ábrala arriba y toque «Imprimir prefactura otra vez».'; }
          }
        }
        if (fallas.nueva) { error = true; msg += ' No se pudo abrir la cuenta nueva (' + textoDeError(fallas.nueva) + '): toque «Intentar de nuevo» en la pantalla de la cuenta.'; }
        toast(msg, error ? 'error' : undefined, error ? 9000 : undefined);
      } finally { esperando = false; }
    }
    async function cambiarNombre() {
      if (!cur) return;
      const v = cur.venta, id = v.id;
      const ref = await dialogoNombre({ titulo: 'Nombre de la cuenta', boton: 'Guardar', inicial: v.referencia || '' });
      if (!ref) return;
      accion(async () => { cur = await api.ventaDatos(id, { tipo: v.tipo_servicio === 'buffet' ? 'espera' : v.tipo_servicio, referencia: ref, telefono: v.telefono || '' }); repintar(); toast('Nombre guardado.'); });
    }
    // Decisión de Emil (5 nov 2026): anular una cuenta no pregunta nada; con tocar «Anular esta cuenta» basta (sin motivo ni confirmación).
    const anulando = new Set(); // cuentas cuya anulación ya se mandó: un segundo toque rápido no la manda otra vez
    function anularCuenta() {
      if (!cur) return;
      const id = cur.venta.id;
      if (anulando.has(id)) return;
      anulando.add(id);
      accion(async () => {
        try { await api.ventaAnular(id, null); }
        catch (e) { anulando.delete(id); throw e; } // si falló, la cuenta sigue ahí y se puede volver a intentar
        sacarDeLista(id); await pasarALaSiguiente(); repintar(); toast('Cuenta anulada.');
      });
    }

    /* ---------- Productos en la cuenta ---------- */
    async function crearCuentaBuffet() {
      const v = await api.ventaCrear(socId, 'buffet', nombreLibre(), null, app.terminal);
      cur = ventaVacia(v); guardarActiva(); sincronizarBarra();
    }
    const PRECIO_PENDIENTE = 1; // marcador: la línea libre todavía no tiene precio (no se puede cobrar así)
    const sinPrecioLinea = (l) => !!prodPorId.get(l.producto_id)?.descripcion_libre && cents(l.precio_final) === cents(PRECIO_PENDIENTE);
    async function agregarProducto(p) {
      let precio = null;
      if (p.descripcion_libre) precio = PRECIO_PENDIENTE; // entra directo con el detalle normal; el precio se escribe en la línea
      if (p.precio_abierto && !p.descripcion_libre) {
        const v = await pedir({ titulo: p.nombre, etiqueta: 'Precio final con IVA incluido (₡)', tipo: 'number', boton: 'Agregar a la cuenta', nota: 'Escriba el monto y toque «Agregar a la cuenta» (o Enter).' });
        if (v == null) return;
        precio = leerNumero(v);
        if (!(precio > 0)) { toast('Escriba un precio mayor que cero.', 'error'); return; }
      }
      return accion(async () => {
        if (!cur) await crearCuentaBuffet();
        const antes = cur.lineas.length;
        cur = await api.lineaAgregar(cur.venta.id, p.id, 1, precio, null, p.descripcion_libre ? { descripcion: p.nombre } : {});
        repintar(cur.lineas.length > antes);
        if (p.descripcion_libre) setTimeout(() => document.querySelector('.precio-inp.pendiente')?.focus(), 80);
      });
    }
    /* ---------- Línea libre: detalle, cantidad, precio con IVA y tarifa de IVA ---------- */
    // Sirve para agregar el producto genérico («Servicio de alimentación») y para editar cualquier línea de la cuenta.
    // El precio final con IVA se conserva: la base se calcula hacia atrás con la tarifa elegida (el servidor y el XML hacen el cálculo exacto).
    function dialogoLinea({ producto, linea }) {
      const nueva = !linea;
      const prod = producto || prodPorId.get(linea.producto_id) || null;
      const tarIni = nueva ? tarifaDeLinea({ tarifa_iva: prod?.tarifa_iva ?? 13 }) : tarifaDeLinea(linea);
      let codigo = tarIni.codigo;
      const desc = h('textarea.campo.lin-desc', { rows: 3, maxlength: 200, 'aria-label': 'Detalle que sale en la factura', placeholder: 'Ej. 40 sándwiches y 100 refrescos' });
      desc.value = nueva ? (prod?.descripcion_libre ? '' : prod?.nombre || '') : linea.descripcion;
      const cuenta = h('small.tenue');
      const qty = h('input.campo', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Cantidad', value: nueva ? '1' : plano(linea.cantidad) });
      const precio = h('input.campo', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Precio final de cada uno, con IVA incluido', placeholder: 'Ej. 150000',
        value: nueva ? (Number(prod?.precio_final) > 0 ? plano(prod.precio_final) : '') : plano(linea.precio_final) });
      const err = h('div.error-caja', { hidden: true, role: 'alert' });
      const prev = h('div.lin-prev', { 'aria-live': 'polite' });
      const botTarifa = new Map();
      const sinCodigo = !tarIni.codigo; // línea vieja con 0 % y sin código: se muestra tal cual hasta que se elija una tarifa
      const boton = (t) => {
        const b = h('button.btn.tarifa-btn', { type: 'button', 'aria-pressed': String(t.codigo === codigo), onclick: () => { codigo = t.codigo; marcar(); pinta(); } }, t.nombre);
        botTarifa.set(t.codigo, b); return b;
      };
      const frecuentes = TARIFAS_IVA.filter((t) => t.frecuente).map(boton);
      const otras = TARIFAS_IVA.filter((t) => !t.frecuente).map(boton);
      const otraSel = !!codigo && TARIFAS_IVA.find((t) => t.codigo === codigo && !t.frecuente);
      function marcar() { for (const [c, b] of botTarifa) b.setAttribute('aria-pressed', String(c === codigo)); }
      const tarifaActual = () => TARIFAS_IVA.find((t) => t.codigo === codigo) || tarIni;
      const leer = () => {
        const d = desc.value.replace(/\s+/g, ' ').trim();
        const q = leerCant(qty.value), pr = leerNumero(precio.value);
        if (d.length < 3) return { error: 'Escriba el detalle de lo que se vende (mínimo 3 letras).', foco: desc };
        if (d.length > 200) return { error: 'El detalle puede tener hasta 200 letras.', foco: desc };
        if (!(q > 0) || !Number.isFinite(q)) return { error: 'La cantidad tiene que ser mayor que cero.', foco: qty };
        if (!(pr > 0) || !Number.isFinite(pr)) return { error: 'Escriba el precio final de cada uno, con IVA incluido, mayor que cero.', foco: precio };
        const qq = r3(q), tot = Math.round(qq * cents(pr));
        if (tot <= 0) return { error: 'El total de la línea no puede ser cero.', foco: qty };
        if (tot > 9999999999) return { error: 'El monto es demasiado grande. Revise la cantidad y el precio.', foco: precio };
        return { d, qq, pr, tot: tot / 100 };
      };
      function pinta() {
        cuenta.textContent = desc.value.length + ' de 200 letras';
        const r = leer();
        const q = r3(leerCant(qty.value)), pr = leerNumero(precio.value);
        const total = r.tot ?? (q > 0 && pr > 0 ? Math.round(q * cents(pr)) / 100 : 0);
        const t = tarifaActual(), dg = desgloseIva(total, t.pct);
        prev.replaceChildren(
          h('div.lin-prev-tit', 'Así saldrá en la factura'),
          h('div.lin-prev-det', desc.value.replace(/\s+/g, ' ').trim() || 'Escriba arriba el detalle de lo que se vende'),
          h('div.lin-prev-fila', h('span', (q > 0 ? num(q, 3) : '0') + ' × ' + money(pr > 0 ? pr : 0) + ' con IVA'), h('span', money(total))),
          h('div.lin-prev-fila.tenue', h('span', 'Base sin IVA (calculada hacia atrás)'), h('span', money(dg.base))),
          h('div.lin-prev-fila.tenue', h('span', 'IVA ' + t.nombre), h('span', money(dg.iva))),
          h('div.lin-prev-fila.total', h('span', 'Total de la línea, con IVA'), h('b', money(total))));
      }
      [desc, qty, precio].forEach((i) => i.addEventListener('input', pinta));
      const cancelar = h('button.btn', { type: 'button', onclick: () => m.cerrar() }, 'Cancelar');
      const guardar = h('button.btn.primario.grande', { type: 'button' }, nueva ? 'Agregar a la cuenta' : 'Guardar cambios');
      guardar.addEventListener('click', async () => {
        const r = leer();
        if (r.error) { err.textContent = r.error; err.hidden = false; r.foco?.focus(); return; }
        err.hidden = true;
        const st = {};
        guardar.disabled = true;
        const cambioTarifa = codigo && codigo !== tarIni.codigo ? codigo : null;
        if (nueva) {
          await accion(async () => {
            if (!cur) await crearCuentaBuffet();
            cur = await api.lineaAgregar(cur.venta.id, prod.id, r.qq, r.pr, null, { descripcion: r.d, codigoTarifa: cambioTarifa });
            repintar(true);
            toast('Agregado a la cuenta: ' + (r.d.length > 60 ? r.d.slice(0, 60) + '…' : r.d));
          }, st);
        } else {
          const cambios = {};
          if (r.d !== linea.descripcion) cambios.descripcion = r.d;
          if (r.qq !== Number(linea.cantidad)) cambios.cantidad = r.qq;
          if (cents(r.pr) !== cents(linea.precio_final)) cambios.precio = r.pr;
          if (cambioTarifa) cambios.codigoTarifa = cambioTarifa;
          if (!Object.keys(cambios).length) { m.cerrar(); toast('No hubo cambios en la línea.'); return; }
          await accion(async () => { cur = await api.lineaEditar(linea.id, cambios); repintar(); toast('Producto actualizado.'); }, st);
        }
        // Si el servidor rechazó lo escrito, la ventana sigue abierta para corregir; si fue la red, el aviso «Intentar de nuevo» se encarga
        if (st.error && !esTransitorio(st.error)) { guardar.disabled = false; return; }
        m.cerrar();
      });
      const m = modal({ titulo: nueva ? 'Agregar: ' + (prod?.nombre || 'línea') : 'Editar línea', ancho: 640,
        contenido: h('div.lin-dlg',
          nueva && prod?.descripcion_libre ? h('p.tenue-linea', 'Escriba lo que se vende y el precio final con IVA incluido. Puede agregar este servicio varias veces en la misma factura.') : h('p.tenue-linea', 'Cambie lo que necesite. El precio final con IVA se conserva: el IVA se calcula hacia atrás.'),
          h('label.etq', 'Detalle que sale en la factura', desc), cuenta,
          h('div.lin-nums', h('label.etq', 'Cantidad', qty), h('label.etq', 'Precio final de cada uno, con IVA incluido (₡)', precio)),
          h('div.etq', 'Tarifa de IVA'),
          h('div.tarifas', { role: 'group', 'aria-label': 'Tarifa de IVA' }, frecuentes),
          h('details.otras-tarifas', { open: !!otraSel }, h('summary', 'Otras tarifas'), h('div.tarifas', otras)),
          sinCodigo ? h('small.tenue', 'Esta línea tiene ' + tarIni.nombre + ' sin tipo definido. Elija una tarifa solo si necesita cambiarla.') : null,
          prev, err,
          h('div.lin-pie', cancelar, guardar)) });
      pinta();
    }

    function cambiarProducto(l) {
      let cerrarM;
      const b = crearBuscador({ enLinea: true, alElegir: async (p) => {
        if (p.id === l.producto_id) { toast('Ese es el mismo producto. Cambie la cantidad con los botones + y −.', 'error'); return; }
        cerrarM();
        let precio = null;
        if (p.precio_abierto) {
          const v = await pedir({ titulo: p.nombre, etiqueta: 'Precio final con IVA incluido (₡)', tipo: 'number', boton: 'Cambiar', nota: 'Escriba el monto y toque «Cambiar» (o Enter).' });
          if (v == null) return;
          precio = leerNumero(v);
          if (!(precio > 0)) { toast('Escriba un precio mayor que cero.', 'error'); return; }
        }
        await accion(async () => {
          await api.lineaAgregar(cur.venta.id, p.id, Number(l.cantidad), precio, l.nota || null);
          cur = await api.lineaQuitar(l.id);
          repintar();
          toast('Cambiado: ' + l.descripcion + ' por ' + p.nombre + '. El precio es el del menú.');
        });
      } });
      const m = modal({ titulo: 'Cambiar «' + l.descripcion + '» por otro producto', ancho: 600,
        contenido: h('div.col', h('p.tenue-linea', 'Se conserva la cantidad (' + num(l.cantidad, 3) + ') y la nota. El precio pasa a ser el del menú del producto nuevo.'), b.el),
        botones: [{ texto: 'Cancelar', onclick: (c) => c() }] });
      cerrarM = m.cerrar;
      b.inp.focus();
    }

    // Cada línea ocupa UNA fila de unos 64 px: nombre, cantidad (menos, número, más) y total, con el botón «Opciones» al lado.
    // Todo lo demás (precio de cada uno con IVA, nota, detalle e IVA, cambiar producto y quitar) está dentro de «Opciones».
    const lineasAbiertas = new Set();
    // Lo que se lee bajo el nombre de una línea cuya tarifa no es la normal
    const rotuloIva = (t) => t.pct > 0 ? 'IVA ' + String(t.pct).replace('.', ',') + ' %' : t.codigo === '01' ? 'IVA 0 % (no sujeto)' : t.codigo === '11' ? 'IVA 0 % sin derecho a crédito' : 'Exenta de IVA';

    /* ---------- Descuento de una línea ---------- */
    // La cajera ya pidió la autorización a la administradora (en persona, por llamada o por WhatsApp). Con las opciones de la línea abiertas ve UN solo campo pequeño «Desc %»
    // junto a la nota: escribe el porcentaje y lo aplica con Enter o con «Aplicar»; nunca se aplica solo al tocar fuera (decisión de Emil, 4 nov 2026, como lo hace Prisma).
    // Sin motivo: el código queda 07 Descuento Comercial (lo pone la base) y al 100 % la base lo vuelve cortesía (01). No se pide quién autorizó.
    // Lo escrito se conserva en descBorrador (texto) aunque la cuenta se repinte. La base valida (0,01 a 99,99 o 100, hasta 2 decimales) y deja la auditoría.
    const descBorrador = new Map(); // línea -> texto escrito en el campo «Desc %»
    const descError = new Map(); // línea -> último aviso junto al campo (sobrevive al repintado que sigue a un rechazo del servidor)
    const prefCambiada = new Set(); // cuentas con prefactura impresa a las que se les cambió un descuento después (la base todavía no marca la prefactura como vieja por eso)
    const pctCampo = (p) => String(Number(p)).replace('.', ',');
    // Lee lo escrito: { vacio } | { error } | { v }. Acepta coma o punto como decimal, hasta 2 decimales.
    function leerPct(txt) {
      const t = String(txt ?? '').replace(/[\s%]/g, '');
      if (!t) return { vacio: true };
      if (!/^\d{1,3}([.,]\d*)?$/.test(t)) return { error: 'Escriba solo números, por ejemplo 15 o 12,5.' };
      if ((t.split(/[.,]/)[1] || '').length > 2) return { error: 'Use hasta 2 decimales, por ejemplo 12,5 o 12,25.' };
      const v = Number(t.replace(',', '.'));
      if (!(v > 0)) return { error: 'El descuento debe ser mayor que 0. Para no dar descuento deje el campo vacío.' };
      if (v > 100) return { error: 'El descuento no puede pasar de 100 %. Con 100 la línea sale de cortesía.' };
      return { v };
    }
    // Quitar el descuento es un solo toque, sin motivo
    function quitarDescuento(l) {
      const vid = cur.venta.id, estabaPref = cur.venta.estado === 'prefacturada';
      return accion(async () => { await api.lineaDescuentoQuitar(l.id); cur = await api.venta(vid); if (estabaPref) prefCambiada.add(vid); descBorrador.delete(l.id); descError.delete(l.id); repintar(); toast('Descuento quitado: ' + l.descripcion + ' vuelve a su precio normal.'); });
    }
    // El campo «Desc %» (va en las opciones de la línea, a la par de la nota)
    function campoDescuento(l) {
      const aplicado = descDe(l), bruto = brutoLinea(l);
      const inp = h('input.campo.desc-inp', { type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: 6, placeholder: 'Ej. 15', 'aria-label': 'Descuento en porcentaje para ' + l.descripcion + ', de 0,01 a 99,99, o 100 para cortesía' });
      inp.value = descBorrador.has(l.id) ? descBorrador.get(l.id) : aplicado ? pctCampo(aplicado.porcentaje) : '';
      const prev = h('div.desc-prev', { 'aria-live': 'polite' });
      const err = h('div.desc-err', { hidden: true, role: 'alert' });
      const muestra = (t, enfocar = true) => {
        err.textContent = t; err.hidden = !t; inp.setAttribute('aria-invalid', t ? 'true' : 'false');
        if (t) descError.set(l.id, t); else descError.delete(l.id);
        if (t && enfocar) { inp.focus(); err.scrollIntoView?.({ block: 'nearest' }); }
      };
      if (descError.has(l.id)) muestra(descError.get(l.id), false);
      const pinta = () => {
        const r = leerPct(inp.value);
        if (r.v) {
          const queda = Math.round(bruto * 100 - Math.round(bruto * r.v + 1e-9)) / 100; // el descuento se redondea al céntimo como en la base, y la línea queda en lo que resta
          prev.replaceChildren(h('s', money(bruto).replace(/,00$/, '')), ' → ', h('b', r.v >= 100 ? 'Cortesía ₡0' : money(queda).replace(/,00$/, '')));
        } else prev.replaceChildren(aplicado && r.vacio ? 'Vacío y «Aplicar» quita el descuento' : '');
      };
      const ok = h('button.btn.desc-ok', { type: 'button', 'aria-label': 'Aplicar el descuento a ' + l.descripcion }, 'Aplicar');
      ok.addEventListener('click', () => conBoton(ok, async () => {
        const r = leerPct(inp.value);
        if (r.error) { muestra(r.error); return; }
        if (r.vacio) {
          if (aplicado) { muestra(''); await quitarDescuento(l); return; }
          muestra('Escriba el porcentaje, por ejemplo 15, y toque «Aplicar».'); return;
        }
        muestra('');
        const vid = cur.venta.id, estabaPref = cur.venta.estado === 'prefacturada';
        const st = {};
        await accion(async () => { await api.lineaDescuento(l.id, r.v); cur = await api.venta(vid); if (estabaPref) prefCambiada.add(vid); descBorrador.delete(l.id); descError.delete(l.id); repintar(); }, st);
        if (st.error) { descError.set(l.id, textoDeError(st.error)); pintarCuenta(); asideCuenta?.querySelector('[data-linea="' + l.id + '"] .desc-inp')?.focus(); } // el mensaje del servidor queda a la vista junto al campo, además del aviso
        else toast((r.v >= 100 ? 'Cortesía aplicada: ' : 'Descuento ' + pctTxt(r.v) + ' aplicado: ') + l.descripcion + '.');
      }));
      inp.addEventListener('input', () => { descBorrador.set(l.id, inp.value); if (!err.hidden) muestra(''); pinta(); });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } });
      pinta();
      return h('div.desc-cel', { 'data-desc': 'campo' },
        h('div.desc-rot', 'Desc %'),
        h('div.desc-ctl', inp, ok, aplicado ? h('button.btn.desc-quitar', { type: 'button', 'aria-label': 'Quitar el descuento de ' + l.descripcion, onclick: () => quitarDescuento(l) }, 'Quitar') : null),
        prev, err);
    }
    // El total de cada línea va con el ₡ en una sola columna: todas con o sin decimales (si alguna lleva céntimos, todas), rellenadas al mismo ancho
    function alinearTotales(lineas) {
      const enteras = lineas.every((l) => Number.isInteger(Math.round(Number(l.total_linea) * 100) / 100));
      const t = alinearColones(lineas.map((l) => (enteras ? money0(l.total_linea) : money(l.total_linea))));
      totalesAlineados = new Map(lineas.map((l, i) => [l.id, t[i]]));
    }
    function filaLinea(l) {
      const prod = prodPorId.get(l.producto_id);
      const editada = !!prod && !prod.precio_abierto && cents(l.precio_final) !== cents(prod.precio_final);
      const cantidad = Number(l.cantidad);
      const qty = h('input.campo.cant-inp', { type: 'text', inputmode: 'decimal', value: plano(cantidad), 'aria-label': 'Cantidad de ' + l.descripcion, autocomplete: 'off' });
      const pendiente = sinPrecioLinea(l);
      const precio = h('input.campo.precio-inp' + (pendiente ? '.pendiente' : ''), { type: 'text', inputmode: 'decimal', value: pendiente ? '' : plano(l.precio_final), placeholder: pendiente ? 'Escriba el precio' : '', 'aria-label': 'Precio final con IVA de cada ' + l.descripcion, autocomplete: 'off' });
      // Cantidad y precio se cambian ahí mismo, en la fila; el nombre (corto) abre las opciones de la línea
      const nota = h('input.campo.nota-inp', { type: 'text', maxlength: 120, value: l.nota || '', placeholder: 'Ej. sin cebolla', 'aria-label': 'Nota de ' + l.descripcion, autocomplete: 'off' });
      const editar = (cambio, aviso) => accion(async () => { cur = await api.lineaEditar(l.id, cambio); repintar(); if (aviso) toast(aviso); });
      qty.addEventListener('change', () => {
        const v = leerCant(qty.value);
        if (!(v > 0) || !Number.isFinite(v)) { toast('La cantidad tiene que ser mayor que cero. Para sacar el producto use «Opciones» y luego «Quitar de la cuenta».', 'error'); qty.value = plano(cantidad); return; }
        if (r3(v) !== cantidad) editar({ cantidad: r3(v) });
      });
      precio.addEventListener('change', () => {
        const v = leerNumero(precio.value);
        if (!(v > 0) || !Number.isFinite(v)) { toast('Escriba un precio mayor que cero (con IVA incluido).', 'error'); precio.value = plano(l.precio_final); return; }
        if (cents(v) !== cents(l.precio_final) || pendiente) editar({ precio: v });
      });
      nota.addEventListener('change', () => { if (nota.value.trim() !== (l.nota || '')) editar({ nota: nota.value.trim() }); });
      [qty, precio, nota].forEach((i) => {
        i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); i.blur(); } });
        i.addEventListener('focus', () => { llevarALaVista(i); if (i !== nota) setTimeout(() => { try { i.select(); } catch { /* sin selección */ } }, 0); }); // el número se reemplaza al escribir: 2 sobre «1» da 2, no 12
      });
      const tar = tarifaDeLinea(l);
      const nombreBase = prod && !prod.descripcion_libre ? (String(prod.nombre_venta || '').trim() || prod.nombre) : null; // lo que el catálogo manda al tiquete
      const detalleCambiado = !!prod && !prod.descripcion_libre && l.descripcion !== prod.nombre && l.descripcion !== nombreBase;
      const tarifaCambiada = !!prod && Number(l.tarifa_iva) !== Number(prod.tarifa_iva);
      const abierta = lineasAbiertas.has(l.id);
      // Solo se rotula lo que sale de lo normal: otra tarifa, otro detalle u otro precio que el del menú
      const marcas = [];
      if (tarifaCambiada || tar.pct !== 13) marcas.push(h('span' + (tarifaCambiada ? '.amb' : ''), rotuloIva(tar)));
      if (detalleCambiado) marcas.push(h('span.amb', 'Detalle cambiado'));
      if (editada) marcas.push(h('span.amb', 'Precio cambiado (el menú dice ' + money(prod.precio_final) + ')'));
      const desc = descDe(l);
      if (desc) marcas.unshift(h('span.desc-marca', rotuloDesc(desc)), h('span.desc-det', desc.motivo || NOMBRE_DESC[desc.codigo] || 'Descuento'));
      if (l.nota && !abierta) marcas.push(h('span.nota-vista', 'Nota: ' + l.nota));
      const id = l.id;
      // Nombre corto: lo que se lleva el cliente (la opción), sin repetir el producto. Si la línea tiene un detalle propio, se muestra ese.
      const corto = (!detalleCambiado && nombreBase) ? nombreBase : l.descripcion;
      const alternar = () => {
        if (abierta) lineasAbiertas.delete(id); else lineasAbiertas.add(id);
        pintarCuenta();
        asideCuenta?.querySelector('[data-linea="' + id + '"]')?.scrollIntoView({ block: 'nearest' });
      };
      const nombreBtn = h('button.linea-nombre', { type: 'button', 'aria-expanded': String(abierta), title: l.descripcion, 'aria-label': (abierta ? 'Cerrar las opciones de ' : 'Abrir las opciones de ') + l.descripcion, onclick: alternar }, corto);
      const quitar = h('button.linea-x', { type: 'button', 'aria-label': 'Quitar ' + l.descripcion + ' de la cuenta', title: 'Quitar de la cuenta', onclick: () => accion(async () => { cur = await api.lineaQuitar(l.id); lineasAbiertas.delete(l.id); repintar(); toast('Quitado: ' + l.descripcion); }) }, '×');
      return h('div.linea' + (editada ? '.editada' : '') + (desc ? '.con-descuento' : '') + (detalleCambiado || tarifaCambiada ? '.personalizada' : '') + (abierta ? '.abierta' : ''), { 'data-linea': l.id },
        nombreBtn, qty, precio,
        desc ? h('div.linea-total.con-desc', h('s.bruto', { title: 'Precio sin descuento' }, money(brutoLinea(l)).replace(/,00$/, '')), h('span.neto', totalesAlineados.get(l.id) ?? money(l.total_linea))) : h('div.linea-total', totalesAlineados.get(l.id) ?? money(l.total_linea)),
        quitar,
        marcas.length ? h('div.linea-sub', marcas) : null,
        abierta ? h('div.linea-pie',
          h('label.etq.pie-nota', 'Nota para esta línea', nota),
          campoDescuento(l),
          h('div.pie-botones',
            h('button.btn', { type: 'button', onclick: () => dialogoLinea({ linea: l }) }, 'Editar detalle e IVA'),
            h('button.btn', { type: 'button', onclick: () => cambiarProducto(l) }, 'Cambiar producto'),
            h('button.btn.peligro', { type: 'button', 'aria-label': 'Quitar ' + l.descripcion + ' de la cuenta', onclick: () => accion(async () => { cur = await api.lineaQuitar(l.id); lineasAbiertas.delete(l.id); repintar(); toast('Quitado: ' + l.descripcion); }) }, 'Quitar de la cuenta'))) : null);
    }

    /* ---------- Cliente de la cuenta y tarifa de IVA habitual ---------- */
    // El cliente se puede elegir ANTES de cobrar (aquí) o dentro de la ventana de cobro; en los dos casos queda guardado en la cuenta.
    const sinAviso = new Set(); // 'cuenta:cliente' donde la cajera pidió dejar el IVA normal: no se vuelve a insistir en esa cuenta
    // Tipos de identificación que admite la factura (sql/30a): se leen una vez y, si el cliente elegido no puede llevar factura (05, «Extranjero no domiciliado»),
    // se avisa ANTES de cobrar con el texto de la base, junto al botón «Quitar cliente». Si igual se cobra, fx_cobrar lo frena con el mismo texto (sql/30b), que se muestra tal cual.
    let tiposId = null;
    tiposIdentificacion().then((r) => { if (r) { tiposId = r; if (cur?.cliente) repintar(); } });
    const avisoTipoCliente = (cl) => {
      const a = cl ? avisoTipoId(tiposId, cl.tipo_id) : null;
      return a ? h('div.cc-aviso-tipo' + (a.bloquea ? '.mal' : ''), { role: a.bloquea ? 'alert' : 'note' }, a.texto) : null;
    };
    async function asignarCliente(cl) {
      if (!cur) return false;
      const id = cur.venta.id, st = {};
      await accion(async () => {
        // Una exoneración es de un cliente y un documento: si cambia o se quita el cliente, la cuenta vuelve al IVA normal antes del cambio
        if ((cur.lineas || []).some((l) => l.exoneracion) && (!cl || cl.id !== cur.venta.cliente_id)) { await api.ventaExonerar(id, null, '', false); }
        cur = await api.ventaDatos(id, cl ? { cliente: cl.id } : { quitarCliente: true });
        repintar();
        toast(cl ? 'Cliente elegido: ' + nombrePropio(cl.nombre) + '. Se emitirá una factura electrónica a su nombre.' : 'Cliente quitado. Se emitirá un tiquete electrónico.');
      }, st);
      return !st.error;
    }
    function elegirClienteCuenta() { selectorCliente(app, { alElegir: (cl) => { asignarCliente(cl); } }); }
    // Pone la tarifa del cliente en todas las líneas que todavía no la llevan. El precio final de cada línea no cambia: el IVA se calcula hacia atrás.
    async function aplicarTarifaCliente(t) {
      const st = {};
      await accion(async () => {
        const ids = cur.lineas.filter((l) => tarifaDeLinea(l).codigo !== t.codigo).map((l) => l.id);
        for (const idl of ids) cur = await api.lineaEditar(idl, { codigoTarifa: t.codigo });
        repintar();
        if (ids.length) toast('Listo: ' + t.texto + ' en ' + ids.length + (ids.length === 1 ? ' producto' : ' productos') + '. El precio final de cada una no cambia.');
      }, st);
      return !st.error;
    }
    // Aviso con palabras claras y botón grande. No aplica nada solo. alAplicar() se llama con la tarifa del cliente.
    function avisoTarifaCliente(cl, alAplicar, alRepintar = () => repintar()) {
      const t = tarifaHabitual(cl);
      if (!t || !cur) return null;
      const llave = cur.venta.id + ':' + cl.id;
      const pend = cur.lineas.filter((l) => tarifaDeLinea(l).codigo !== t.codigo);
      const frase = 'Este cliente normalmente ' + t.frase + '.';
      if (!cur.lineas.length) return h('div.aviso-tarifa', h('strong', frase), h('small', 'Cuando agregue productos aparecerá un botón para aplicarla a todas las líneas. No se aplica sola.'));
      if (!pend.length) return h('div.aviso-tarifa.lista', h('strong', 'Todas las líneas llevan ' + t.texto + '.'), h('small', 'El precio final de cada línea no cambió: solo cambia cuánto del precio es IVA.'));
      if (sinAviso.has(llave)) return h('div.aviso-tarifa.suave', h('div', h('strong', frase), h('small', 'En esta cuenta se dejó el IVA normal.')),
        h('button.btn.chico', { type: 'button', onclick: () => { sinAviso.delete(llave); alRepintar(); } }, 'Ver la opción otra vez'));
      return h('div.aviso-tarifa', { role: 'group', 'aria-label': 'Tarifa de IVA habitual del cliente' },
        h('strong', frase),
        h('small', 'No se aplica sola. El precio final de cada línea no cambia: solo cambia cuánto del precio es IVA.'),
        h('div.aviso-botones',
          h('button.btn.primario', { type: 'button', onclick: (e) => conBoton(e.currentTarget, () => alAplicar(t)) }, t.boton + (pend.length < cur.lineas.length ? ' (' + pend.length + ' de ' + cur.lineas.length + ')' : '')),
          h('button.btn.chico', { type: 'button', onclick: () => { sinAviso.add(llave); alRepintar(); } }, 'No, dejar el IVA normal')));
    }
    function panelCliente() {
      const cl = cur.cliente || null;
      if (!cl) {
        return h('div.cuenta-cliente',
          h('div.cc-fila',
            h('div.cc-txt', h('strong', 'Sin cliente'), h('small', 'Sale tiquete electrónico')),
            h('button.btn.chico', { type: 'button', onclick: elegirClienteCuenta }, 'Elegir cliente')));
      }
      return h('div.cuenta-cliente.con',
        h('div.cc-fila',
          h('div.cc-txt', h('strong', { title: nombrePropio(cl.nombre) }, 'Factura a nombre de ' + nombrePropio(cl.nombre)), h('small', (TIPOS_ID[cl.tipo_id] || 'Identificación') + ' ' + (cl.identificacion || ''))),
          h('div.fila', h('button.btn.chico', { type: 'button', onclick: elegirClienteCuenta }, 'Cambiar cliente'), h('button.btn.chico', { type: 'button', onclick: seguro(() => asignarCliente(null)) }, 'Quitar cliente'))),
        avisoTipoCliente(cl),
        avisoTarifaCliente(cl, aplicarTarifaCliente));
    }

    // Neto sin IVA e IVA de la cuenta, calculados línea por línea (el precio final ya trae el IVA)
    function pieDesgloseIva() {
      if (!cur || !cur.lineas.length) return null;
      const r2 = (x) => Math.round(x * 100) / 100;
      let neto = 0, iva = 0; const tasas = new Set();
      for (const l of cur.lineas) {
        const pct = Number(tarifaDeLinea(l).pct) || 0; tasas.add(pct);
        const n = r2(Number(l.total_linea) / (1 + pct / 100)); neto += n; iva += r2(Number(l.total_linea) - n);
      }
      const rot = tasas.size === 1 ? 'IVA ' + String([...tasas][0]).replace('.', ',') + ' %' : 'IVA';
      const rebajado = cur.lineas.reduce((a, l) => a + (descDe(l) ? Math.max(0, brutoLinea(l) - Number(l.total_linea)) : 0), 0);
      const col = alinearColones([...(rebajado > 0 ? ['\u2212' + money(r2(rebajado))] : []), money(r2(neto)), money(r2(iva))]); // el ₡ de las tres cifras en la misma columna
      const [cDesc, cNeto, cIva] = rebajado > 0 ? col : [null, ...col];
      return h('div.desglose', rebajado > 0 ? h('div.desg-desc', h('span', 'Descuentos ya restados'), h('span', cDesc)) : null,
        h('div', h('span', 'Neto sin IVA'), h('span', cNeto)), h('div', h('span', rot), h('span', cIva)));
    }

    // Entradas y salidas de efectivo: un botón siempre a la vista; las cajas se abren en una ventana y no ocupan lugar junto a la cuenta
    function abrirEfectivo() {
      if (!turnoMostrado) { toast('Abra la caja para anotar entradas y salidas de efectivo.', 'error'); return; }
      zonaEfectivo?.destruir();
      const zona = crearZonaEfectivo({ turnoId: turnoMostrado, enFlujo: true, conPie: app.admin, motivos: { entrada: app.ctx?.motivos_entrada_efectivo, salida: app.ctx?.motivos_salida_efectivo },
        alGuardar: (v) => import('./imprimir_caja.js').then((m) => m.imprimirValeAuto(app.soc, { ...(app.turno || {}), terminal: app.terminal }, { ...v, quien: app.ctx?.nombre || app.usuario, cuando: new Date() })).catch(() => false) });
      zonaEfectivo = zona;
      modal({ titulo: 'Entradas y salidas de efectivo', ancho: 640, contenido: zona.el, bloqueo: () => (zona.ocupado() ? 'Se está guardando el movimiento. Espere un momento.' : ''),
        alCerrar: () => { zona.destruir(); if (zonaEfectivo === zona) zonaEfectivo = null; } });
    }

    function pintarCuenta(irAlFinal) {
      if (!asideCuenta) return;
      pantalla?.cuenta(cur);
      const scroll = asideCuenta.querySelector('.cuenta-lineas')?.scrollTop || 0;
      if (!cur) {
        const abrirC = (c) => { accion(async () => { cur = await api.venta(c.id); guardarActiva(); repintar(); }); cambiarVista('cuenta'); };
        const tarjetas = abiertas.map((c) => h('button.esq-cuenta' + (c.estado === 'prefacturada' ? '.prefact' : ''), { type: 'button', onclick: () => abrirC(c) },
          h('b', c.referencia || ((TIPOS_SERVICIO[c.tipo_servicio] || c.tipo_servicio) + ' ' + numCuenta(c.numero))),
          h('small', (TIPOS_SERVICIO[c.tipo_servicio] || '') + (c.estado === 'prefacturada' ? ' · prefactura' : '')),
          h('span', c.lineas + (Number(c.lineas) === 1 ? ' producto · ' : ' productos · ') + money(c.total))));
        asideCuenta.replaceChildren(h('div.vacio-cuenta',
          h('h2', abiertas.length ? 'Cuentas abiertas' : 'No hay cuentas abiertas'),
          abiertas.length ? h('div.esquema', tarjetas) : null,
          h('p', 'La caja abre sola una cuenta nueva para el siguiente cliente (Cuenta 1, Cuenta 2…). Esta vez no se pudo: toque «Intentar de nuevo».'),
          h('button.btn.primario.grande', { type: 'button', onclick: seguro(nuevaCuenta) }, 'Intentar de nuevo')));
        return;
      }
      const v = cur.venta;
      const puede = sePuedeCobrar(cur) && !cur.lineas.some(sinPrecioLinea);
      const prefVieja = v.prefactura_vigente === false || prefCambiada.has(v.id); // un descuento cambiado después de imprimir también deja vieja la prefactura
      const detalle = [v.referencia, v.telefono].filter(Boolean).join(' · ');
      // Clientes en espera, para llevar y express pueden pedir ver su cuenta antes de pagar: la prefactura NO es un comprobante
      const prefBtn = (v.tipo_servicio === 'espera' || v.tipo_servicio === 'llevar' || v.tipo_servicio === 'express')
        ? h('button.btn.ambar', { type: 'button', disabled: !cur.lineas.length, onclick: (e) => prefacturar(e.currentTarget) }, v.estado === 'prefacturada' ? (prefVieja ? 'Imprimir prefactura nueva' : 'Imprimir prefactura otra vez') : 'Prefactura (no es factura)')
        : null;
      // El cliente y su aviso de tarifa van dentro de la parte que se desliza: así nunca le quitan lugar a las líneas
      const lineas = h('div.cuenta-lineas', panelCliente(),
        h('div.cuenta-items', cur.lineas.length ? [h('div.lineas-cab', { 'aria-hidden': 'true' }, h('span', 'Producto'), h('span', 'Cant.'), h('span', 'Precio'), h('span', 'Total'), h('span')), ...(alinearTotales(cur.lineas), cur.lineas.map(filaLinea))] : h('div.vacio', { style: 'margin:.8rem 0' }, 'La cuenta está vacía. Toque un producto o búsquelo arriba.')));
      asideCuenta.replaceChildren(
        h('div.cuenta-cab',
          h('div', h('h2', v.tipo_servicio === 'buffet' && v.referencia ? v.referencia : (TIPOS_SERVICIO[v.tipo_servicio] || v.tipo_servicio) + ' ' + numCuenta(v.numero)), h('div.sub', (v.tipo_servicio === 'buffet' && v.referencia ? [numCuenta(v.numero), v.telefono].filter(Boolean).join(' · ') : detalle) || (v.tipo_servicio === 'buffet' ? 'Cuenta nueva' : 'Falta el nombre'))),
          v.tipo_servicio === 'buffet' ? null : h('button.btn.chico', { type: 'button', onclick: seguro(cambiarNombre) }, 'Cambiar nombre')),
        lineas,
        h('div.cuenta-pie',
          v.estado === 'prefacturada' ? h('div.aviso-pref' + (prefVieja ? '.vieja' : ''), h('strong', 'PREFACTURA N.° ' + (v.prefactura_numero || '') + (Number(v.prefactura_revision) > 1 ? ' · revisión ' + v.prefactura_revision : '')),
            prefVieja ? 'La cuenta cambió después de imprimir la prefactura. Imprima una nueva para que el cliente vea el total correcto.' : 'No es una factura: es solo para que el cliente revise su cuenta.') : null,
          pieDesgloseIva(),
          h('div.pie-cobro',
            h('div.total-fila', h('span.et', 'Total a pagar (IVA incluido)'), h('div.total-monto', { 'aria-live': 'polite' }, money(v.total))),
            h('button.btn.primario.grande.btn-cobrar-aside', { type: 'button', disabled: !puede, onclick: seguro(abrirCobro) }, 'Cobrar'),
            v.tipo_servicio === 'buffet' ? h('div.fila-espera',
              h('button.btn.ambar.grande.btn-espera', { type: 'button', disabled: !cur.lineas.length, onclick: seguro(() => ponerEnEspera(true)) }, 'En espera e imprimir prefactura')) : null),
          h('div.acciones-cuenta', prefBtn, h('button.btn.peligro' + (prefBtn ? '' : '.ancho'), { type: 'button', onclick: anularCuenta }, 'Anular esta cuenta'))));
      const nuevo = asideCuenta.querySelector('.cuenta-lineas');
      nuevo.scrollTop = irAlFinal ? nuevo.scrollHeight : scroll;
    }

    // Barra de abajo en celular. Con el teclado abierto (buscando un producto) se queda solo un botón «Cobrar» pequeño, sobre el teclado:
    // así siempre se puede cobrar sin cerrar el teclado, y la lista de resultados no pierde lugar.
    const sinQuitarFoco = (e) => e.preventDefault(); // tocar un botón de la barra no cierra el teclado ni mueve la barra antes de tiempo
    function pintarMovil() {
      if (!barraMovil) return;
      const total = cur ? money(cur.venta.total) : '';
      const n = cur ? cur.lineas.length : 0;
      const puede = !!cur && n > 0 && sePuedeCobrar(cur) && !cur.lineas.some(sinPrecioLinea);
      barraMovil.classList.toggle('sin-cobro', !puede);
      const cobrar = puede ? h('button.btn.primario.bm-cobrar', { type: 'button', 'aria-label': 'Cobrar ' + total, onmousedown: sinQuitarFoco, onclick: seguro(abrirCobro) }, 'Cobrar', h('span.bm-total', ' ' + total)) : null;
      if (vista === 'productos') {
        barraMovil.replaceChildren(h('button.btn.bm-ver', { type: 'button', onmousedown: sinQuitarFoco, onclick: () => cambiarVista('cuenta') }, cur ? 'Ver cuenta (' + n + ')' : 'Ver cuenta'), ...(cobrar ? [cobrar] : []));
      } else {
        barraMovil.replaceChildren(
          h('button.btn.bm-ver', { type: 'button', onmousedown: sinQuitarFoco, onclick: () => cambiarVista('productos') }, 'Agregar productos'),
          puede ? cobrar : h('button.btn.primario.bm-cobrar', { type: 'button', disabled: true }, 'Cobrar'));
      }
      requestAnimationFrame(midePegajosos); // el alto de la barra cambia con el total (puede partirse en dos líneas)
    }

    /* ---------- Prefactura ---------- */
    async function prefacturar(btn) {
      await cola;
      if (!cur || !cur.lineas.length) return;
      const id = cur.venta.id;
      await conBoton(btn, async () => {
        // Si la cuenta ya tenía prefactura pero cambió después, se pide de nuevo: el servidor conserva el número y sube la revisión
        if (cur.venta.estado !== 'prefacturada' || cur.venta.prefactura_vigente === false) {
          const st = {};
          await accion(async () => { cur = await api.prefacturar(id); repintar(); }, st);
          if (st.error) return; // no se pudo crear: no se imprime nada que parezca prefactura
        }
        try { await (await imp()).imprimirPrefactura(id); prefCambiada.delete(id); pintarCuenta(); toast('Se abrió la impresión de la prefactura. Recuerde: esto no es una factura.'); }
        catch (e) { toast('La prefactura quedó creada pero no se pudo imprimir: ' + textoDeError(e) + ' Toque «Imprimir prefactura otra vez».', 'error', 8000); }
      });
    }

    /* ---------- Cobro ---------- */
    let cobroAbierto = false; // hay una ventana «Cobrar» abierta (o abriéndose): un Enter repetido no abre otra encima
    async function abrirCobro() {
      if (cobroAbierto) return;
      // El campo que se estaba escribiendo se cierra primero: en el celular el botón no le quita el foco y el cambio quedaba sin guardar (total viejo)
      const activo = document.activeElement;
      if (activo && activo.matches && activo.matches('input,textarea') && activo.closest('.linea')) { activo.blur(); await new Promise((r) => setTimeout(r, 0)); }
      if (cur?.lineas.some(sinPrecioLinea)) { toast('Falta escribir el precio de «' + cur.lineas.find(sinPrecioLinea).descripcion + '».', 'error'); document.querySelector('.precio-inp.pendiente')?.focus(); return; }
      cobroAbierto = true;
      let creada = false;
      try { await abrirCobroVentana(() => { creada = true; }); }
      finally { if (!creada) cobroAbierto = false; }
    }
    async function abrirCobroVentana(avisarCreada) {
      await cola;
      if (!sePuedeCobrar(cur)) { toast('La cuenta está vacía. Agregue productos antes de cobrar.', 'error'); return; }
      // Antes de mostrar el total se lee la cuenta del servidor: una lectura vieja del refresco no puede dejar un total distinto del real
      try { cur = await api.venta(cur.venta.id); cambios++; sincronizarBarra(); pintarCuenta(); pintarMovil(); }
      catch (e) { toast(textoDeError(e), 'error', 6000); return; }
      if (!sePuedeCobrar(cur)) { toast('La cuenta está vacía. Agregue productos antes de cobrar.', 'error'); return; }
      let venta = cur.venta;
      const ventaId = venta.id;
      // La bandera se pregunta una vez (queda guardada); si tarda más de 1,5 s o falla, se sigue como siempre (apagada)
      await Promise.race([cargarBanderaSinpe(), new Promise((ok) => setTimeout(ok, 1500))]);
      const sinpeOn = sinpeActivo();
      let listaSinpeCobro = null; // lista de consulta de SINPE Móvil de esta ventana de cobro (solo con la bandera encendida y SINPE Móvil elegido); solo se mira, nunca condiciona el cobro
      if (ventasEnCobro.has(ventaId)) { toast('Esta cuenta tiene un cobro en camino. Espere unos segundos a que termine.', 'error'); return; }
      let totalC = cents(venta.total);
      let cliente = cur.cliente || null;
      let correosOff = new Set(); // correos del cliente que la cajera destildó: la factura no se les envía (solo para esta venta)
      const correosDe = () => String((cliente && cliente.correo) || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
      let actividadFactura = null; // código de actividad pedido por el cliente solo para esta factura (null = la principal del cliente)
      let pagos = [];
      let medio = null; // decisión de Emil (4 nov 2026): nada viene elegido; la cajera debe tocar SINPE Móvil, Tarjeta o Efectivo
      let mixto = false; // pago con dos medios: cada fila también pide elegir medio
      let auto = true;
      let cobrando = false;
      let terminado = false;
      let duda = ventasEnDuda.has(ventaId); // el cobro anterior de esta cuenta no se pudo confirmar
      const abiertaEn = performance.now();

      const raiz = h('div');
      let m;
      const mostrar = (n) => raiz.replaceChildren(n);

      /* Vista principal de pago */
      const docTxt = h('span.doc'), cliTxt = h('span.cli');
      // Elegir o crear cliente: la ventana completa de Clientes (ui_cliente.js). Al crear uno nuevo trae los 4 correos, la dirección y la verificación en Hacienda.
      // El cliente también queda guardado en la cuenta (así se ve igual en cualquier aparato y en la prefactura)
      const elegirCliente = (c) => {
        editEl.hidden = true; editEl.replaceChildren();
        cliente = c; actividadFactura = null; correosOff = new Set(); pantalla?.correos([]); pintarCliente(); actualizar();
        asignarCliente(c).then((ok) => { if (ok && !terminado && cur?.cliente?.id === c.id) { cliente = cur.cliente; pintarCliente(); } });
      };
      const btnElegir = h('button.btn.ambar', { type: 'button', onclick: () => selectorCliente(app, { alElegir: elegirCliente }) }, 'Elegir cliente (factura)');
      const btnQuitarCli = h('button.btn.suave', { type: 'button', onclick: async () => { if (cur && (cur.lineas || []).some((l) => l.exoneracion)) { await quitarExo(true); } cliente = null; actividadFactura = null; pintarCliente(); asignarCliente(null); } }, 'Quitar cliente');
      const actEl = h('div.cobro-act', { hidden: true });
      const corEl = h('div.cobro-act.cobro-correos', { hidden: true }); // a qué correos se envía la factura (y agregar uno nuevo); va junto al cliente
      const tarEl = h('div.cobro-tarifa', { hidden: true });
      const exoEl = h('div.cobro-tarifa.cobro-exo', { hidden: true });
      const editEl = h('div.cobro-editar', { hidden: true }); // corrección rápida de los datos del cliente, sin salir del cobro
      const btnEditar = h('button.btn.suave', { type: 'button', hidden: true, onclick: () => abrirEditor() }, 'Corregir datos');
      const tipoIdEl = h('div.cobro-tipo-id', { hidden: true }); // el cliente elegido no puede llevar factura (o trae una advertencia de la base)
      const montoTotal = h('div.monto', money(venta.total));
      // Solo estos tres medios en la caja y en este orden. «Transferencia» no se ofrece aquí: se registra como SINPE Móvil (el medio sigue existiendo en la base y en las otras pantallas)
      const mediosBtns = MEDIOS_CAJA.map(([k, v]) => h('button.medio-btn', { type: 'button', dataset: { medio: k }, onclick: () => { medio = k; auto = true; sugerir(); actualizar(); if (medio === 'efectivo' || mixto) { inpMonto.focus(); inpMonto.select(); } } }, v));
      const inpMonto = h('input.campo.monto-grande', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': 'Monto' });
      const lblMonto = h('span');
      const inpRef = h('input.campo', { type: 'text', maxlength: 60, autocomplete: 'off' });
      const refTxt = h('span');
      const refEtq = h('label.etq', refTxt, inpRef);
      // Revisión del comprobante del SINPE (27 nov 2026): repetido, fecha y empresa. Solo informa: nunca desactiva «Cobrar» ni detiene nada.
      const refRevision = notasComprobante({ soc: socId, ventaId, total: Number(venta.total) || 0 });
      const refNota = refRevision.el; let refUltima = '';
      const rapidos = h('div.rapidos',
        h('button.btn', { type: 'button', onclick: () => { auto = true; sugerir(); actualizar(); } }, 'Exacto'),
        RAPIDOS.map((n) => h('button.btn', { type: 'button', onclick: () => { inpMonto.value = String(n); auto = false; actualizar(); } }, money0(n))));
      const btnOtro = h('button.btn', { type: 'button', onclick: agregarOtro }, 'Agregar este pago y elegir otro medio');
      const enlaceMixto = h('button.btn-enlace', { type: 'button', onclick: () => { mixto = !mixto; pagos = []; medio = null; auto = true; sugerir(); actualizar(); } });
      const pedirMedio = h('p.cobro-pedir-medio', { hidden: true, role: 'status' }, 'Elija cómo pagó el cliente');
      const listaPagos = h('div.col');
      const resumen = h('div.cobro-resumen');
      const errEl = h('div.error-caja', { hidden: true, role: 'alert' });
      // Si esta cuenta es la copia de un comprobante que se anuló («Anular y hacer de nuevo»), el cobro se hace como reemplazo y queda la referencia al comprobante anterior (código 07).
      // La base dice si lo es (fx_venta_reemplazo_info); si no se puede saber, se cobra como siempre.
      let reemplazo = null; // { original_id, consecutivo, estado_nota_credito }
      const avisoRep = h('div.cobro-reemplazo', { hidden: true, role: 'status' });
      const numeroDe = (c) => String(c || '').slice(-10).replace(/^0+(?=\d)/, '');
      function pintarReemplazo() {
        if (!reemplazo) { avisoRep.hidden = true; avisoRep.replaceChildren(); return; }
        const num0 = numeroDe(reemplazo.consecutivo);
        const est = reemplazo.estado_nota_credito;
        const nota = est === 'aceptado' ? 'La nota de crédito que anuló el comprobante anterior ya fue aceptada por Hacienda.'
          : est === 'error' ? 'La nota de crédito que anuló el comprobante anterior no se pudo enviar a Hacienda. Esta venta se puede cobrar igual; conviene revisar esa nota en «Anular y reimprimir».'
            : est === 'enviado' || est === 'pendiente' ? 'La nota de crédito que anuló el comprobante anterior todavía está en camino a Hacienda. Esta venta se puede cobrar igual.' : '';
        avisoRep.replaceChildren(...[
          h('strong', reemplazo.sustituye_rechazado ? (num0 ? `Esta venta sustituye al comprobante N.° ${num0}, que Hacienda rechazó` : 'Esta venta sustituye a un comprobante que Hacienda rechazó') : num0 ? `Esta venta reemplaza al comprobante N.° ${num0}` : 'Esta venta reemplaza a un comprobante anulado'),
          h('div.tenue-linea', reemplazo.sustituye_rechazado ? 'Al cobrarla, el comprobante nuevo quedará con la referencia al rechazado («Sustituye comprobante electrónico rechazado»).' : 'Al cobrarla, el comprobante nuevo quedará con la referencia al anterior («Sustituye comprobante electrónico»).'),
          nota ? h('div.tenue-linea.rep-nc' + (est === 'error' ? '.mal' : ''), nota) : null].filter(Boolean)); // replaceChildren escribiría «null» como texto
        avisoRep.hidden = false;
      }
      // La base también puede decir que esta cuenta NO se puede cobrar como reemplazo: la anulación del comprobante original se dejó sin efecto (nota de débito), así que ese comprobante vuelve a valer.
      // Su mensaje se muestra tal cual, con el modo de salir («Anular esta cuenta»), y mientras tanto no se cobra.
      let bloqueo = ''; // texto de la base; '' = nada bloquea el cobro
      const cajaBloqueo = h('div.error-caja.cobro-bloqueo', { hidden: true, role: 'alert' });
      const salirAnulando = () => {
        if (cobrando) return;
        if (cur?.venta?.id !== ventaId) { toast('Esta cuenta ya no es la que está abierta. Cierre esta ventana y vuelva a intentarlo.', 'error', 6000); return; }
        m.cerrar(); anularCuenta();
      };
      function bloquear(texto) {
        bloqueo = String(texto || '').trim() || 'Esta cuenta no se puede cobrar.';
        cajaBloqueo.replaceChildren(h('strong', 'Esta cuenta no se puede cobrar'), h('p', bloqueo),
          h('button.btn.peligro', { type: 'button', 'data-anular-cuenta': '1', onclick: salirAnulando }, 'Anular esta cuenta'));
        cajaBloqueo.hidden = false; avisoRep.hidden = true;
        if (m) actualizar();
        irAlBloqueo();
      }
      // El aviso queda arriba y en el celular puede quedar fuera de pantalla: se lleva la vista y el foco hasta él (al aparecer y cada vez que se intenta cobrar)
      function irAlBloqueo() {
        if (cajaBloqueo.hidden) return;
        try { cajaBloqueo.tabIndex = -1; cajaBloqueo.scrollIntoView({ block: 'center' }); cajaBloqueo.focus({ preventScroll: true }); } catch { /* nada */ }
      }
      const reemplazoListo = Promise.race([reemplazoInfo(ventaId), new Promise((ok) => setTimeout(() => ok({ ok: false }), 5000))])
        .then((r) => {
          if (r && r.ok && r.reemplaza) {
            // Copia de un comprobante de otro ambiente (32l): la base no deja reemplazarlo. Se dice antes de cobrar, con su motivo, y solo se ofrece «Anular esta cuenta»
            if (r.otro_ambiente) { if (!terminado) bloquear(r.otro_ambiente_motivo); } else { reemplazo = r; if (!terminado) pintarReemplazo(); }
          }
          return r || { ok: false };
        })
        .catch((e) => { if (esRespuestaDeNegocio(e)) { if (!terminado) bloquear(e.message); return { ok: false, bloqueada: true }; } return { ok: false }; });
      const btnRevisar = h('button.btn', { type: 'button', hidden: true }, 'Revisar si se cobró');
      // Impresión: se usan los ajustes de este aparato (Administración, Configuración); aquí solo se muestran
      const resImp = h('div.cobro-imp');
      let claveImp = '';
      function pintarImp() {
        const a = ajustesImp();
        const clave = JSON.stringify([a.auto, a.formato, a.papel, a.copias]);
        if (clave === claveImp) return;
        claveImp = clave;
        resImp.replaceChildren(
          h('div.cobro-imp-txt', h('strong', 'Impresión al cobrar'),
            h('div.tenue-linea', a.auto ? 'Se imprime sola: ' + textoImpresion(a) + '.' : 'No se imprime sola. Al terminar el cobro aparece el botón «Imprimir en rollo».')));
      }
      const vigilaAjustes = new MutationObserver(() => pintarImp());
      vigilaAjustes.observe(document.body, { childList: true });
      const btnVolver = h('button.btn', { type: 'button', onclick: () => { if (cobrando) { toast('El cobro va en camino. Espere a que termine; la ventana se cierra sola.', 'error', 5000); return; } m.cerrar(); } }, 'Volver');
      // Un Enter que llega solo (tecla sostenida, o el Enter que acaba de abrir esta ventana) no cobra: el cobro necesita un toque o un Enter a propósito
      const btnCobrar = h('button.btn.primario.grande.btn-confirmar-cobro', { type: 'button', onclick: (ev) => { if (bloqueo) { irAlBloqueo(); return; } if (ev.detail === 0 && performance.now() - abiertaEn < 500) return; confirmarCobro(); } }, 'Cobrar');
      const razonCobro = h('p.cobro-razon', { hidden: true, role: 'status' }, 'No se puede cobrar: lea el aviso de arriba.');
      btnCobrar.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.repeat) e.preventDefault(); });
      // Franja fija arriba (no se desplaza con el resto): el total, cuánto falta o el vuelto y qué documento se va a emitir se ven siempre,
      // aunque el cuerpo de la ventana baje hasta el campo del monto (computadora baja y celular).
      const docLinea = h('div.cobro-doc-linea', { role: 'status' });
      // Cuenta donde todas las líneas son cortesía al 100 %: el total es cero, no se pide forma de pago y el botón registra la cortesía
      const cortesia = totalC === 0 && esCortesiaTotal(cur);
      const avisoCortesia = h('div.cobro-cortesia', { hidden: !cortesia, role: 'status' }, h('strong', 'Cuenta de cortesía: no se cobra nada.'), h('span', 'Todas las líneas tienen descuento del 100 %. Toque «Registrar cortesía» para emitir el comprobante en cero.'));
      const formaPago = h('div.col', { hidden: cortesia }, h('strong', 'Forma de pago'), h('div.medios', mediosBtns));
      const sinpeEl = h('div.sinpe-cobro', { hidden: true });
      const bloqueMixto = h('div.cobro-mixto', { hidden: cortesia }, enlaceMixto);
      const etqMonto = h('label.etq', { hidden: cortesia }, lblMonto, inpMonto);
      const vistaPago = h('div.cobro',
        h('div.cobro-fijo',
          h('div.cobro-total', h('div.et', 'Total a cobrar (IVA incluido)'), montoTotal),
          resumen,
          docLinea),
        avisoRep,
        cajaBloqueo,
        // Pantalla completa (4 dic 2026): en computadora el cliente y el correo van a la izquierda y el pago a la derecha, para verlo todo sin bajar; en celular quedan en una sola columna, en el mismo orden de siempre
        h('div.cobro-cols',
          h('div.cobro-col-cli',
            h('div.cobro-doc', h('div', h('div', docTxt), h('div', cliTxt)), h('div.fila', btnElegir, btnEditar, btnQuitarCli)),
            tipoIdEl,
            editEl,
            tarEl,
            exoEl,
            corEl),
          h('div.cobro-col-pago',
            listaPagos,
            avisoCortesia,
            formaPago, sinpeEl, etqMonto,
            refEtq, refNota, btnOtro, bloqueMixto, errEl, btnRevisar,
            actEl)),
        h('div.cobro-pie', pedirMedio, razonCobro, btnVolver, btnCobrar));

      const sinErr = () => { errEl.hidden = true; };
      const conErr = (t) => { errEl.textContent = t; errEl.hidden = false; };
      const borrador = () => {
        const txt = inpMonto.value.trim();
        if (!txt) return { vacio: true };
        const v = leerNumero(txt);
        if (!Number.isFinite(v) || v <= 0) return { malo: true };
        return { v };
      };
      const entradas = () => {
        const b = borrador();
        return b.v && medio ? [...pagos, { medio, recibido: b.v, ref: inpRef.value.trim() }] : pagos; // sin medio elegido, el monto escrito no cuenta
      };
      function sugerir() {
        if (!auto) return;
        const r = calcularPagos(pagos, totalC);
        const rest = r.error ? 0 : r.falta;
        inpMonto.value = rest > 0 ? (rest / 100).toFixed(2).replace(/\.00$/, '') : '';
      }
      // Datos que faltan para facturar (cédula en ceros, correo vacío): no se cobra hasta escribirlos aquí mismo. La base también lo frena (fx_cobrar).
      const sinCedula = () => !!cliente && /^0+$/.test(String(cliente.identificacion || ''));
      const sinCorreo = () => !!cliente && ['01', '02', '03', '04'].includes(String(cliente.tipo_id)) && !String(cliente.correo || '').trim();
      const cedulaPendiente = () => sinCedula() || sinCorreo(); // nombre histórico: «falta un dato obligatorio»
      function bloqueCedulaPendiente() {
        if (!cedulaPendiente()) return null;
        const caja = (aria, ph, accion, etq, ok, modo) => {
          const inp = h('input', { type: 'text', inputmode: modo, autocomplete: 'off', 'aria-label': aria, placeholder: ph, maxlength: 200 });
          const err = h('div.error-caja', { hidden: true });
          const btn = h('button.btn.primario', { type: 'button' }, etq);
          const guardar = async () => {
            err.hidden = true; btn.disabled = true;
            try {
              const nuevo = await accion(inp.value);
              cliente = { ...cliente, ...nuevo };
              if (cur?.cliente?.id === cliente.id) { cur = { ...cur, cliente: { ...cur.cliente, ...nuevo } }; pantalla?.cuenta(cur); } // la pantalla del cliente ve el dato corregido
              toast(ok);
              pintarCliente(); actualizar();
            } catch (e) { err.textContent = textoDeError(e); err.hidden = false; btn.disabled = false; }
          };
          btn.addEventListener('click', guardar);
          inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); guardar(); } });
          return [h('div.cc-ced-fila', inp, btn), err];
        };
        const partes = [];
        if (sinCedula()) partes.push(h('div', 'Falta la cédula correcta de este cliente. No se puede cobrar a su nombre hasta escribirla.'),
          ...caja('Cédula correcta del cliente', 'Escriba la cédula', (v) => api.clienteCedulaCorregir(socId, cliente.id, v), 'Guardar cédula', 'Cédula guardada.', 'numeric'));
        if (sinCorreo()) partes.push(h('div', 'Falta el correo de este cliente: es adonde se envía la factura. No se puede cobrar hasta escribirlo.'),
          ...caja('Correo del cliente', 'correo@ejemplo.com', (v) => api.clienteCorreoCorregir(socId, cliente.id, v), 'Guardar correo', 'Correo guardado.', 'email'));
        return h('div.cc-aviso-tipo.mal.cc-cedula-pendiente', { role: 'alert' }, ...partes);
      }
      // Corrige nombre, cédula y correos del cliente del cobro y lo guarda en la base (el mismo guardado de Clientes); la pantalla del cliente lo ve al instante
      async function abrirEditor() {
        if (!cliente || !editEl.hidden) { editEl.hidden = true; editEl.replaceChildren(); return; }
        let base = null;
        const idAbierto = cliente.id;
        try { const r = await api.clientes(socId, String(cliente.nombre || cliente.identificacion || '')); base = (r || []).find((x) => x.id === idAbierto) || null; } catch { base = null; }
        if (!base) { toast('No se pudieron cargar los datos completos del cliente. Intente de nuevo.'); return; } // sin la fila completa no se guarda: se borrarían dirección, teléfono y demás
        if (!cliente || cliente.id !== idAbierto) return;
        const iNom = h('input', { type: 'text', value: base.nombre || '', maxlength: 100, autocomplete: 'off', 'aria-label': 'Nombre del cliente' });
        const iCed = h('input', { type: 'text', value: base.identificacion || '', maxlength: 20, autocomplete: 'off', inputmode: 'text', 'aria-label': 'Cédula del cliente' });
        const iCor = h('input', { type: 'text', value: base.correo || '', maxlength: 400, autocomplete: 'off', inputmode: 'email', 'aria-label': 'Correos del cliente', placeholder: 'correo@ejemplo.com, otro@ejemplo.com' });
        const err = h('div.error-caja', { hidden: true });
        const btn = h('button.btn.primario', { type: 'button' }, 'Guardar');
        const cerrar = h('button.btn.suave', { type: 'button', onclick: () => { editEl.hidden = true; editEl.replaceChildren(); } }, 'Cancelar');
        let guardando = false;
        const guardar = async () => {
          if (guardando) return;
          if (!cliente || cliente.id !== base.id) { editEl.hidden = true; editEl.replaceChildren(); return; }
          guardando = true; err.hidden = true; btn.disabled = true;
          try {
            const nuevo = await api.clienteGuardar({ ...base, sociedad_id: socId, id: base.id, tipo_id: base.tipo_id, nombre: iNom.value, identificacion: iCed.value, correo: iCor.value });
            cliente = { ...cliente, ...nuevo };
            if (cur?.cliente?.id === cliente.id) { cur = { ...cur, cliente: { ...cur.cliente, ...nuevo } }; pantalla?.cuenta(cur); }
            correosOff = new Set(); pantalla?.correos([]);
            editEl.hidden = true; editEl.replaceChildren();
            toast('Cliente actualizado.');
            pintarCliente(); actualizar();
          } catch (e) { err.textContent = textoDeError(e); err.hidden = false; btn.disabled = false; } finally { guardando = false; }
        };
        btn.addEventListener('click', guardar);
        [iNom, iCed, iCor].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); guardar(); } }));
        editEl.replaceChildren(
          h('label', 'Nombre', iNom), h('label', 'Cédula', iCed), h('label', 'Correos (separados por coma)', iCor),
          h('div.fila', btn, cerrar), err);
        editEl.hidden = false; iNom.focus();
      }
      function pintarCliente() {
        docTxt.textContent = cliente ? TIPOS_DOC['01'] : TIPOS_DOC['04'] + ' (sin cliente)';
        cliTxt.textContent = cliente ? nombrePropio(cliente.nombre) + ' · ' + cliente.identificacion : ''; cliTxt.hidden = !cliente;
        // 13 dic 2026: sin cliente (tiquete, lo normal) la línea fija no se muestra; con cliente sí, para que se vea siempre a nombre de quién sale la factura
        docLinea.hidden = false; docLinea.textContent = cliente ? 'Se emite factura a nombre de ' + nombrePropio(cliente.nombre) : 'Se emite tiquete electrónico (sin cliente)';
        btnElegir.textContent = cliente ? 'Cambiar cliente' : 'Elegir cliente (factura)';
        btnQuitarCli.hidden = !cliente;
        btnEditar.hidden = !cliente; if (!cliente) { editEl.hidden = true; editEl.replaceChildren(); }
        const avTipo = avisoTipoCliente(cliente);
        const pend = bloqueCedulaPendiente();
        tipoIdEl.hidden = !avTipo && !pend; tipoIdEl.replaceChildren(...[avTipo, pend].filter(Boolean));
        pintarTarifa();
        pintarExo();
        pintarActividad();
      }
      // Tarifa de IVA habitual del cliente: avisa con palabras claras y ofrece aplicarla (nunca la aplica sola)
      async function aplicarEnCobro(t) {
        const ok = await aplicarTarifaCliente(t);
        if (!ok || !cur || terminado) return;
        venta = cur.venta; totalC = cents(venta.total); montoTotal.textContent = money(venta.total);
        pintarTarifa(); sugerir(); actualizar();
      }

      /* Exoneración con autorización (documento verificado con Hacienda): el cliente paga la base sin IVA. Nunca se aplica sola. */
      const hoyCR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });
      const fechaCR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
      const exoDocs = (cl) => (cl?.exoneraciones || []).filter((x) => x && x.verificada === true && !['01', '05', '06', '07'].includes(String(x.tipo || '')) && (!x.vence || String(x.vence).slice(0, 10) >= hoyCR()));
      async function sincronizarTotal() {
        cur = await api.venta(cur.venta.id); venta = cur.venta; totalC = cents(venta.total); montoTotal.textContent = money(venta.total);
        repintar(); pintarExo(); sugerir(); actualizar();
      }
      async function aplicarExo(doc) {
        const st = {};
        await accion(async () => {
          const r = await api.ventaExonerar(cur.venta.id, cliente.id, doc.documento, true);
          await sincronizarTotal();
          toast('Exoneración aplicada a ' + r.lineas + (r.lineas === 1 ? ' línea' : ' líneas') + '. El total nuevo es ' + money(cur.venta.total) + '.');
        }, st);
        return !st.error;
      }
      async function quitarExo(silencioso = false) {
        const st = {};
        await accion(async () => {
          await api.ventaExonerar(cur.venta.id, null, '', false);
          await sincronizarTotal();
          if (!silencioso) toast('Exoneración quitada. El total vuelve a llevar el IVA.');
        }, st);
        return !st.error;
      }
      function pintarExo() {
        const nodos = [];
        if (cliente && cur) {
          const lineas = cur.lineas || [];
          const exo = lineas.filter((l) => l.exoneracion);
          const docs = exoDocs(cliente);
          if (exo.length) {
            const num = exo[0].exoneracion.numero;
            const doc = docs.find((d) => d.documento === num);
            const cubre = (l) => !(doc?.cabys || []).length || doc.cabys.includes(String(l.cabys));
            const sinExo = lineas.filter((l) => !l.exoneracion && Number(l.tarifa_iva) > 0);
            const faltan = sinExo.filter(cubre), noCubiertas = sinExo.filter((l) => !cubre(l));
            nodos.push(h('div.aviso-tarifa.lista', { role: 'group', 'aria-label': 'Exoneración aplicada' },
              h('strong', 'Exonerada: ' + exo.length + (exo.length === 1 ? ' línea' : ' líneas') + ' sin IVA según el documento ' + num + '.'),
              h('small', 'El cliente paga el precio sin IVA. En la factura saldrá «Exonerado» con el número del documento.'),
              noCubiertas.length ? h('small', (noCubiertas.length === 1 ? 'Una línea no está' : noCubiertas.length + ' líneas no están') + ' en la lista de productos que cubre el documento y lleva' + (noCubiertas.length === 1 ? '' : 'n') + ' el IVA normal.') : null,
              h('div.fila',
                faltan.length && doc ? h('button.btn.chico', { type: 'button', onclick: () => aplicarExo(doc) }, 'Aplicar a las ' + faltan.length + ' línea(s) que faltan') : null,
                h('button.btn.chico', { type: 'button', onclick: () => quitarExo() }, 'Quitar la exoneración'))));
          } else if (docs.length && lineas.length) {
            docs.forEach((d) => nodos.push(h('div.aviso-tarifa', { role: 'group', 'aria-label': 'Exoneración del cliente' },
              h('strong', 'Este cliente tiene la exoneración ' + d.documento + (d.vence ? ', vigente hasta el ' + fechaCR(d.vence) : '') + '.'),
              h('small', 'Cubre ' + Number(d.porcentaje || 13) + ' % del IVA' + ((d.cabys || []).length ? ' en los productos de su lista de Hacienda (' + d.cabys.length + ' códigos)' : '') + '. No se aplica sola: si la aplica, el cliente paga el precio sin IVA.'),
              h('button.btn.primario', { type: 'button', onclick: () => aplicarExo(d) }, 'Aplicar la exoneración'))));
          } else if ((cliente.exoneraciones || []).length && !docs.length) {
            nodos.push(h('div.act-aviso.info', 'Este cliente tiene exoneración registrada, pero ninguna está verificada con Hacienda y vigente. Verifíquela en Clientes para poder aplicarla.'));
          }
        }
        exoEl.hidden = !nodos.length;
        exoEl.replaceChildren(...nodos);
      }
      function pintarTarifa() {
        const a = cliente && cur ? avisoTarifaCliente(cliente, aplicarEnCobro, pintarTarifa) : null;
        tarEl.hidden = !a;
        tarEl.replaceChildren(...(a ? [a] : []));
      }

      /* Correo nuevo del cliente (4 dic 2026, orden de Emil): los clientes grandes dan varios correos y a veces llega alguien que no está en la lista.
         Se escribe aquí mismo, queda guardado en la ficha del cliente (fx_cliente_correo_corregir, que valida y guarda la lista completa) y se marca para esta factura. */
      const inpCorreoNuevo = h('input', { type: 'text', inputmode: 'email', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 700, 'aria-label': 'Escriba un correo nuevo para este cliente', placeholder: 'correo@ejemplo.com' });
      const errCorreoNuevo = h('div.error-caja', { hidden: true, role: 'alert' });
      const btnCorreoNuevo = h('button.btn.primario', { type: 'button' }, 'Agregar correo');
      let agregandoCorreo = false;
      async function agregarCorreoNuevo() {
        if (agregandoCorreo || !cliente || terminado || cobrando) return;
        errCorreoNuevo.hidden = true;
        const nuevos = [...new Set(inpCorreoNuevo.value.trim().toLowerCase().split(/[,;\s]+/).filter(Boolean))];
        const fallo = (t) => { errCorreoNuevo.textContent = t; errCorreoNuevo.hidden = false; };
        if (!nuevos.length) { fallo('Escriba el correo que quiere agregar.'); return; }
        const malo = nuevos.find((c) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c));
        if (malo) { fallo('El correo «' + malo + '» no parece válido. Revise que tenga @ y un punto después, sin espacios.'); return; }
        const actuales = correosDe().map((c) => c.toLowerCase());
        const todos = [...actuales]; nuevos.forEach((c) => { if (!todos.includes(c)) todos.push(c); });
        if (todos.length === actuales.length) { // ya estaba: solo se marca para esta factura
          nuevos.forEach((c) => correosOff.delete(c)); pantalla?.correos([...correosOff]); inpCorreoNuevo.value = '';
          toast('Ese correo ya estaba en la lista. Quedó marcado para esta factura.'); pintarActividad(); return;
        }
        if (todos.length > 8) { fallo('Cada cliente puede tener hasta 8 correos. Quite alguno con «Corregir datos» antes de agregar otro.'); return; }
        const idCli = cliente.id;
        agregandoCorreo = true; btnCorreoNuevo.disabled = true;
        try {
          const nuevoCli = await api.clienteCorreoCorregir(socId, idCli, todos.join(', '));
          if (!cliente || cliente.id !== idCli || terminado) return;
          cliente = { ...cliente, ...nuevoCli };
          if (cur?.cliente?.id === idCli) { cur = { ...cur, cliente: { ...cur.cliente, ...nuevoCli } }; pantalla?.cuenta(cur); }
          nuevos.forEach((c) => correosOff.delete(c)); // el correo nuevo queda marcado; lo que la cajera ya había quitado sigue quitado
          pantalla?.correos([...correosOff]);
          inpCorreoNuevo.value = '';
          toast('Correo agregado a la ficha del cliente y marcado para esta factura.');
          pintarCliente(); actualizar();
        } catch (e) { fallo(textoDeError(e)); }
        finally { agregandoCorreo = false; btnCorreoNuevo.disabled = false; }
      }
      btnCorreoNuevo.addEventListener('click', agregarCorreoNuevo);
      inpCorreoNuevo.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); agregarCorreoNuevo(); } });
      inpCorreoNuevo.addEventListener('input', () => { errCorreoNuevo.hidden = true; });

      /* Actividad del cliente para esta factura: la principal del cliente, o la que pida para esta factura */
      const codigoActividad = () => actividadFactura || cliente?.actividad_codigo || '';
      const manualActividad = (cod) => !!(cliente?.actividades || []).find((x) => x.codigo === cod && x.manual);
      function pintarActividad() {
        actEl.hidden = !cliente; corEl.hidden = !cliente;
        if (!cliente) { actEl.replaceChildren(); corEl.replaceChildren(); return; }
        const cod = codigoActividad();
        const lista = cliente.actividades || [];
        const fueraDeLista = !!cod && !!cliente.verificado && lista.some((x) => !x.manual) && !lista.some((x) => x.codigo === cod && !x.manual);
        actEl.replaceChildren(...[
          h('div.act-fila',
            h('div.act-txt', h('span.et', 'Actividad del cliente para esta factura: '),
              cod ? h('strong', textoActividad(cod, lista)) : h('strong', 'sin actividad económica'),
              cod && manualActividad(cod) ? h('span.chip', 'Escrita a mano') : null,
              actividadFactura ? h('span.chip.espera', 'Solo para esta factura') : null),
            h('button.btn', { type: 'button', onclick: () => vistaActividad() }, 'Cambiar')),
          cod ? null : h('small.tenue', 'Si el cliente declara IVA y pide que se anote su actividad, toque «Cambiar» y escriba el código.'),
          fueraDeLista ? h('div.act-aviso', 'Este código no está entre las actividades que Hacienda tiene para este cliente. Hacienda podría rechazar la factura.') : null,
          sinDireccion(cliente) ? h('div.act-aviso', 'Este cliente no tiene dirección guardada. La factura se emite igual y sale sin dirección; puede agregarla en Clientes si el cliente la quiere.') : null,
        ].filter(Boolean));
        corEl.replaceChildren(...[
          (!cliente.correo && !sinCorreo()) ? h('div.act-aviso', correoActivo(app)
            ? 'Este cliente no tiene correo. La factura se emite igual, pero la copia impresa no le sirve como gasto o crédito: con el correo recibiría el archivo que sí le sirve. Puede agregarlo aquí abajo, en «Agregar otro correo».'
            : 'Este cliente no tiene correo guardado. La factura se emite igual. Hoy el sistema no envía correos: entregue el comprobante impreso. Puede agregar el correo aquí abajo, en «Agregar otro correo», para cuando se active el envío.') : null,
          !sinCorreo() ? h('div.correos-elegir',
            h('div.et', correosDe().length ? 'Enviar la factura a:' : 'Correo para esta factura:'),
            ...correosDe().map((c) => h('label.correo-op', h('input', { type: 'checkbox', checked: !correosOff.has(c.toLowerCase()), onchange: (ev) => { if (ev.target.checked) correosOff.delete(c.toLowerCase()); else correosOff.add(c.toLowerCase()); pantalla?.correos([...correosOff]); pintarActividad(); } }), ' ' + c)),
            correosDe().length && correosDe().every((c) => correosOff.has(c.toLowerCase())) ? h('small.tenue', 'Sin ninguno marcado, la factura se emite pero no se envía por correo.') : null,
            h('div.correo-nuevo', h('div.et', 'Agregar otro correo (se guarda en el cliente):'), h('div.cc-ced-fila', inpCorreoNuevo, btnCorreoNuevo), errCorreoNuevo)) : null,
        ].filter(Boolean));
        corEl.hidden = !corEl.children.length; // sin nada que mostrar no queda un recuadro vacío
      }
      function actualizar() {
        mediosBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.medio === medio)));
        // Lista de consulta de SINPE Móvil (bandera encendida): se muestra al elegir SINPE Móvil, solo para mirar. No cambia el botón Cobrar ni nada del cobro.
        const sinpeVista = sinpeOn && medio === 'sinpe' && !cortesia;
        if (sinpeVista && !listaSinpeCobro) {
          listaSinpeCobro = escogerSinpe({ soc: socId, empresa: app.empresa?.codigo || 'soda', ventaId, ventaNumero: numCuenta(venta.numero), total: Number(venta.total) || 0,
            alCambiar: (p) => { if (p && p.comprobante) inpRef.value = String(p.comprobante); else if (!p) inpRef.value = ''; try { pantalla?.sinpe(p ? datosParaPantalla(p) : null, ventaId); } catch { /* la pantalla del cliente nunca estorba */ } refRevision.olvidar(); actualizar(); } });
          sinpeEl.replaceChildren(listaSinpeCobro.el);
        } else if (!sinpeVista && listaSinpeCobro) { listaSinpeCobro.destruir(); listaSinpeCobro = null; sinpeEl.replaceChildren(); }
        sinpeEl.hidden = !sinpeVista;
        lblMonto.textContent = medio === 'efectivo' ? 'Recibido: efectivo que entrega el cliente (₡)' : 'Monto a cobrar con ' + (MEDIOS[medio] || '') + ' (₡)';
        // Un solo medio: el monto solo se pide en efectivo (Recibido); con SINPE o tarjeta se cobra el total. En pago mixto el monto se pide en cada fila.
        etqMonto.hidden = cortesia || !medio || !(mixto || medio === 'efectivo');
        refEtq.hidden = !medio || medio === 'efectivo' || cortesia; btnOtro.hidden = cortesia || !mixto || !medio;
        enlaceMixto.textContent = mixto ? 'Volver a pagar con un solo medio' : 'Pagar con dos medios (pago mixto)';
        refTxt.textContent = medio === 'tarjeta' ? 'Número de autorización o voucher (opcional)' : 'Número de comprobante del SINPE Móvil (recomendado: ayuda a cuadrar la caja)';
        const b = borrador();
        const r = calcularPagos(entradas(), totalC);
        sinErr();
        if (b.malo) conErr('No entiendo ese monto. Escriba solo números, por ejemplo 5000.');
        else if (r.error) conErr(r.error);
        listaPagos.replaceChildren(...pagos.map((p, i) => h('div.pago-item',
          h('div', h('div.p-med', MEDIOS[p.medio] + ' · ' + money(p.recibido)), p.ref ? h('div.p-det', 'Referencia: ' + p.ref) : null),
          h('button.btn.chico.peligro', { type: 'button', 'aria-label': 'Quitar el pago de ' + MEDIOS[p.medio], onclick: () => { pagos.splice(i, 1); auto = true; sugerir(); actualizar(); } }, 'Quitar'))));
        resumen.className = 'cobro-resumen';
        resumen.hidden = false;
        if (r.error) { resumen.replaceChildren(h('span', 'Revise los montos')); resumen.classList.add('falta'); }
        else if (r.falta > 0) { resumen.hidden = true; resumen.replaceChildren(); } // orden de Emil (6 nov 2026): sin la tarjeta «Falta por pagar»
        else if (r.vuelto > 0) { resumen.classList.add('vuelto'); resumen.replaceChildren(h('span', 'Pago completo. Entregue de vuelto'), h('span.grande', money(r.vuelto / 100))); }
        else if (cortesia && r.ok) { resumen.classList.add('ok'); resumen.replaceChildren(h('span', 'Cortesía: no hay nada que cobrar'), h('span.grande', '✓')); }
        else if (r.ok) { resumen.classList.add('ok'); resumen.replaceChildren(h('span', 'Pago completo, sin vuelto'), h('span.grande', '✓')); }
        else { resumen.hidden = true; resumen.replaceChildren(); }
        // Con el cobro bloqueado no se habla de vuelto (no se va a cobrar): se dice qué hacer con el dinero
        if (bloqueo) { resumen.hidden = false; resumen.className = 'cobro-resumen falta'; resumen.replaceChildren(h('span', 'No se cobra esta cuenta: no entregue vuelto. Si ya recibió dinero por ella, devuélvalo.')); }
        btnCobrar.textContent = cobrando ? (cortesia ? 'Registrando…' : 'Cobrando…') : cortesia ? 'Registrar cortesía' : 'Cobrar ' + money(venta.total);
        // Con el cobro bloqueado el botón se ve apagado pero sigue recibiendo el toque (aunque falte el monto): el toque lleva la vista al aviso (no cobra) y al lado se dice por qué
        // Sin medio de pago elegido no se cobra (salvo cortesía, que no lleva pago)
        const sinMedio = !cortesia && !entradas().some((p) => MEDIO_CAJA_VALIDO(p.medio));
        pedirMedio.hidden = cortesia || !(sinMedio || (!medio && !r.ok));
        btnCobrar.disabled = cobrando || cedulaPendiente() || sinMedio || (!bloqueo && (duda || !r.ok || !!b.malo));
        btnCobrar.classList.toggle('bloqueado', !!bloqueo); if (bloqueo) btnCobrar.setAttribute('aria-disabled', 'true'); else btnCobrar.removeAttribute('aria-disabled');
        razonCobro.hidden = !bloqueo; razonCobro.parentElement?.classList.toggle('con-razon', !!bloqueo);
        btnOtro.disabled = cobrando || !b.v || !medio || !!r.error;
        btnVolver.disabled = cobrando;
        if (refUltima !== medio + '|' + inpRef.value) { refUltima = medio + '|' + inpRef.value; refRevision.revisar(inpRef.value, sinpeOn && medio === 'sinpe' && !cortesia); }
      }
      function agregarOtro() {
        const b = borrador();
        if (!medio) { conErr('Elija primero el medio de este pago.'); return; }
        if (!b.v) { conErr('Escriba primero el monto de este pago.'); return; }
        const prueba = calcularPagos([...pagos, { medio, recibido: b.v, ref: '' }], totalC);
        if (prueba.error) { conErr(prueba.error); return; }
        pagos.push({ medio, recibido: b.v, ref: inpRef.value.trim() });
        inpRef.value = ''; medio = null; auto = true; sugerir(); actualizar(); // la fila siguiente también pide elegir medio
      }
      inpMonto.addEventListener('input', () => { auto = false; actualizar(); });
      [inpMonto, inpRef].forEach((i) => i.addEventListener('focus', () => llevarALaVista(i)));
      // Enter en el monto solo pasa el foco al botón «Cobrar» de la ventana; el cobro lo confirma otro toque o otro Enter
      inpMonto.addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; e.preventDefault(); if (!e.repeat && !btnCobrar.disabled) btnCobrar.focus(); });
      inpRef.addEventListener('input', actualizar);

      /* Cambiar la actividad que va en ESTA factura (no cambia al cliente salvo que se marque guardarla como principal) */
      function vistaActividad() {
        let lista = (cliente.actividades || []).map((x) => ({ ...x }));
        if (cliente.actividad_codigo && !lista.some((x) => x.codigo === cliente.actividad_codigo)) lista.unshift({ codigo: cliente.actividad_codigo, descripcion: '', manual: true });
        const err = h('div.error-caja', { hidden: true });
        const nota = h('div.act-aviso.info', { hidden: true });
        const cajaLista = h('div.lista-clientes');
        const chk = h('input', { type: 'checkbox' });
        const inp = h('input.campo', { type: 'text', inputmode: 'decimal', maxlength: 6, autocomplete: 'off', placeholder: 'Ej. 5610.0', 'aria-label': 'Otro código de actividad' });
        inp.addEventListener('input', () => { const v = limpiarActividad(inp.value); if (v !== inp.value) inp.value = v; });
        let ocupado = false;
        async function elegir(cod) {
          if (ocupado) return;
          err.hidden = true;
          // Un código que Hacienda no tiene para este cliente puede hacer que rechacen la factura: se pide confirmación antes de seguir
          const deHac = lista.filter((x) => !x.manual);
          if (cliente.verificado && deHac.length && !deHac.some((x) => x.codigo === cod)) {
            const sigue = await confirmar('El código ' + cod + ' (' + infoActividad(cod, lista).nombre + ') no está entre las actividades que Hacienda tiene para este cliente. Hacienda puede rechazar la factura. ¿Quiere usarlo de todos modos?', { si: 'Sí, usarlo de todos modos', no: 'No, volver' });
            if (!sigue) return;
          }
          ocupado = true;
          try {
            if (chk.checked) {
              cliente = await apiM.clienteActividadPrincipal(cliente.id, cod);
              actividadFactura = null;
              toast('Quedó como actividad principal del cliente.');
            } else actividadFactura = cod === (cliente.actividad_codigo || '') ? null : cod;
          } catch (e) { ocupado = false; err.textContent = textoDeError(e); err.hidden = false; return; }
          ocupado = false;
          pintarCliente(); actualizar(); mostrar(vistaPago);
        }
        function pintarLista() {
          const actual = codigoActividad();
          cajaLista.replaceChildren(...(lista.length ? lista.map((x) => h('button.cli-item', { type: 'button', 'aria-pressed': String(x.codigo === actual), onclick: () => elegir(x.codigo) },
            h('b', infoActividad(x.codigo, lista).nombre + (x.codigo === actual ? ' (la que está en esta factura)' : '')),
            h('small', 'Código ' + x.codigo + (x.manual ? ' · escrita a mano' : '') + (x.codigo === cliente.actividad_codigo ? ' · principal del cliente' : '')))) : [h('div.vacio', 'Este cliente no tiene actividades guardadas. Escriba el código abajo o consulte a Hacienda.')]));
        }
        const btnHac = h('button.btn', { type: 'button' }, 'Consultar actividades en Hacienda');
        btnHac.hidden = !/^0[1-4]$/.test(cliente.tipo_id || '');
        btnHac.addEventListener('click', () => conBoton(btnHac, async () => {
          btnHac.textContent = 'Consultando…';
          nota.hidden = true;
          let r = null;
          try { r = await apiM.cedula(cliente.identificacion, { forzar: true }); } catch { r = null; }
          nota.hidden = false;
          if (!r || !r.ok) { nota.textContent = 'Hacienda no respondió o no encontró este número. Puede escribir el código a mano.'; return; }
          const mapa = new Map(lista.map((x) => [x.codigo, x]));
          (r.actividades || []).forEach((a) => mapa.set(a.codigo, { ...(mapa.get(a.codigo) || {}), ...a, manual: false }));
          lista = [...mapa.values()];
          pintarLista();
          nota.textContent = (r.actividades || []).length ? 'Hacienda tiene ' + r.actividades.length + (r.actividades.length === 1 ? ' actividad' : ' actividades') + ' para este cliente. Toque la que va en la factura.' : 'Hacienda no tiene actividades registradas para este cliente. Puede escribir el código a mano.';
        }));
        const btnOtro = h('button.btn.primario', { type: 'button', style: 'flex:1 1 150px' }, 'Usar este código');
        btnOtro.addEventListener('click', () => {
          const v = inp.value.trim();
          if (!v) return falla('Escriba el código de actividad (por ejemplo 5610.0).');
          const e = errorActividad(v);
          if (e) return falla(e);
          elegir(v);
        });
        const falla = (t) => { err.textContent = t; err.hidden = false; inp.focus(); };
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); btnOtro.click(); } });
        pintarLista();
        mostrar(h('div.col',
          h('h3', 'Actividad para esta factura'),
          h('p.tenue-linea', 'Cliente: ' + nombrePropio(cliente.nombre) + '. Si el cliente tiene varias actividades, elija la que pide en esta factura. Esto no cambia los datos del cliente, salvo que marque la casilla de abajo.'),
          cajaLista, btnHac, nota,
          h('label.etq', 'O escriba otro código de actividad', inp, h('small', 'Cuatro números, un punto y un número (por ejemplo 5610.0), o seis números seguidos.')),
          h('label.cobro-chk', chk, h('span', h('b', 'Guardar también como actividad principal del cliente'), h('small', 'Si no la marca, el código vale solo para esta factura y el cliente queda como estaba.'))),
          err,
          h('div.fila', h('button.btn', { type: 'button', style: 'flex:1 1 150px', onclick: () => mostrar(vistaPago) }, 'Volver al cobro'), btnOtro)));
        inp.focus();
      }

      /* Confirmar el cobro: un solo intento a la vez; si falla la red se revisa si igual quedó cobrado */
      // Pregunta al servidor qué pasó con esta cuenta: 'cobrado' (trae el comprobante), 'no' (sigue abierta) o 'desconocido' (sin conexión)
      async function verificarCobro() {
        try {
          const v = await api.venta(ventaId);
          if (v.venta.estado === 'facturada' && v.comprobante) return { estado: 'cobrado', comp: await api.comprobante(v.comprobante.id) };
          return { estado: 'no' };
        } catch { return { estado: 'desconocido' }; }
      }
      async function terminar(comp, aviso, vueltoLocal) {
        terminado = true; listaSinpeCobro?.conservar(); refRevision.destruir();
        pantalla?.pagado(comp, vueltoLocal);
        duda = false; ventasEnDuda.delete(ventaId); ventasEnCobro.delete(ventaId);
        m.cerrar();
        if (!vivo) { avisoCobroSinCaja(comp, app, aviso); return; } // la Caja ya no está en pantalla: se avisa igual
        try { sacarDeLista(ventaId); cur = null; lugarQueQuedo = -1; await abrirCuentaParaElSiguiente(); if (vivo) repintar(); } catch { /* la barra se refresca sola */ }
        if (vivo) zonaEfectivo?.refrescar(); // el cobro en efectivo cambia el «Efectivo esperado en caja»
        if (vivo) exito(comp, vueltoLocal, aviso); else avisoCobroSinCaja(comp, app, aviso);
      }
      async function confirmarCobro() {
        if (cobrando || terminado || duda || bloqueo || ventasEnCobro.has(ventaId)) return;
        // Revisión 4 dic: el correo nuevo debe estar guardado y marcado ANTES de cobrar; si no, la factura saldría sin ir a él y la cajera creería que sí
        if (agregandoCorreo) { conErr('Se está guardando el correo nuevo. Espere un segundo y toque «Cobrar» otra vez.'); return; }
        if (cliente && inpCorreoNuevo.value.trim()) { conErr('Escribió un correo pero todavía no lo agregó. Toque «Agregar correo» para guardarlo, o bórrelo para cobrar sin él.'); try { inpCorreoNuevo.focus(); inpCorreoNuevo.scrollIntoView({ block: 'center' }); } catch { /* nada */ } return; }
        const b = borrador();
        const r = calcularPagos(entradas(), totalC);
        if (b.malo || !r.ok) { conErr(r.error || 'Los pagos todavía no cubren el total.'); return; }
        // Validación propia de la caja antes de llamar a la base: todo pago lleva uno de los tres medios elegidos a propósito
        if (!cortesia && (!r.aplicados.length || r.aplicados.some((p) => !MEDIO_CAJA_VALIDO(p.medio)))) { conErr('Elija cómo pagó el cliente.'); return; }
        cobrando = true; ventasEnCobro.add(ventaId); btnRevisar.hidden = true; actualizar();
        // En efectivo se manda también "recibido" (lo que entregó el cliente): el servidor guarda el vuelto y lo imprime en el tiquete
        const aplicados = r.aplicados.map((p) => (p.medio === 'efectivo' ? { medio: p.medio, monto: p.monto, referencia: p.referencia, recibido: p.recibido } : { medio: p.medio, monto: p.monto, referencia: p.referencia }));
        let comp = null;
        try {
          // Si la base dice que es la copia de un comprobante anulado, se cobra como reemplazo; si dice que no lo es, como siempre.
          // Si no se pudo saber, se pregunta otra vez sin el tope de 5 s y, si tampoco se puede, NO se cobra a ciegas: un reemplazo cobrado como venta normal no se puede corregir después.
          let info = await reemplazoListo;
          const noSeCobra = (texto) => { const x = new Error(texto); x.sinCobrar = true; x.yaMostrado = true; return x; }; // el bloqueo ya está a la vista: no se repite en el cuadro rojo de abajo
          if (bloqueo) throw noSeCobra(bloqueo);
          if (!info || !info.ok) {
            try { info = await reemplazoInfo(ventaId); }
            catch (e2) { if (esRespuestaDeNegocio(e2)) { bloquear(e2.message); throw noSeCobra(e2.message); } throw e2; }
            if (info && info.ok && info.reemplaza) {
              if (info.otro_ambiente) { bloquear(info.otro_ambiente_motivo); throw noSeCobra(bloqueo); } // la copia es de otro ambiente: no se cobra, el aviso ya está a la vista
              reemplazo = info;
            }
          }
          if (!info || !info.ok) {
            const sin = new Error('No se pudo comprobar si esta venta reemplaza a una factura anulada. Revise la conexión y toque «Cobrar» otra vez. No se cobró nada.');
            sin.sinCobrar = true; throw sin;
          }
          // Si la cajera destildó algún correo, se guarda la elección ANTES de cobrar (la base la rechaza si la venta ya está cobrada). Sin cambios no se llama a nada.
          if (cliente && correosDe().some((c) => correosOff.has(c.toLowerCase()))) { // también con un solo correo: ahora se puede destildar
            const elegidos = correosDe().filter((c) => !correosOff.has(c.toLowerCase()));
            try { await api.ventaCorreos(ventaId, elegidos); }
            catch (e3) { const sin = new Error('No se pudo guardar a qué correos enviar la factura. No se cobró nada. ' + (e3 && e3.message ? e3.message : '')); sin.sinCobrar = true; throw sin; }
          }
          const rep = info.reemplaza ? reemplazo : null;
          comp = rep
            ? await cobrarReemplazo(ventaId, rep.original_id, aplicados, cliente ? cliente.id : null, app.terminal, cliente ? actividadFactura : null)
            : await api.cobrar(ventaId, aplicados, cliente ? cliente.id : null, app.terminal, cliente ? actividadFactura : null);
        } catch (e) {
          if (e && e.sinCobrar) { cobrando = false; ventasEnCobro.delete(ventaId); if (!vivo || !m) return; actualizar(); if (!e.yaMostrado) conErr(e.message); return; }
          // fx_cobrar_reemplazo también vuelve a revisar la regla al cobrar: si la anulación del original se dejó sin efecto, la base lanza el mismo mensaje. Un error de negocio no deja nada cobrado,
          // así que no hace falta preguntar si se cobró: se muestra el bloqueo con su salida.
          if (reemplazo && esRespuestaDeNegocio(e) && /sin efecto/i.test(e.message || '') && /reemplazo/i.test(e.message || '')) {
            cobrando = false; ventasEnCobro.delete(ventaId);
            if (!vivo || !m) return;
            bloquear(e.message); return;
          }
          // «Elija su PIN nuevo» (PT409): la base lo contestó antes de hacer nada, no se cobró. Main.js lleva a la persona a elegir su PIN; aquí no se deja la cuenta «en duda»
          // (esa marca se queda guardada mientras la página siga abierta y obligaría a «Revisar si se cobró» al volver).
          if (esPinObligatorio(e)) { cobrando = false; ventasEnCobro.delete(ventaId); if (!vivo || !m) return; actualizar(); return; }
          const v = await verificarCobro();
          if (v.estado === 'cobrado') {
            // Solo se habla de conexión si de verdad fue un problema de conexión; si el servidor dijo que la cuenta ya estaba cobrada, se dice eso
            const msg = esTransitorio(e) ? 'Hubo un problema de conexión, pero el cobro SÍ quedó registrado. No lo repita.' : 'Esta cuenta ya estaba cobrada. El cobro quedó registrado una sola vez; no lo repita.';
            await terminar(v.comp, msg, r.vuelto / 100); return;
          }
          cobrando = false;
          if (v.estado === 'desconocido') { duda = true; ventasEnDuda.add(ventaId); }
          ventasEnCobro.delete(ventaId);
          if (!vivo || !m) return;
          actualizar();
          // Una respuesta del negocio (por ejemplo, el cliente tipo 05 en una factura, sql/30b) ya dice qué hacer: se muestra tal cual, sin agregar «Revise e intente de nuevo»
          // Si fue un problema de conexión y la revisión ya confirmó que no se cobró, se dice solo eso (el texto de conexión pide «revisar si quedó guardado», y ya se revisó)
          if (v.estado === 'no') conErr(esTransitorio(e) && !esRespuestaDeNegocio(e) ? 'No se pudo cobrar. Ya se revisó y no se cobró nada: puede tocar «Cobrar» otra vez.' : 'No se pudo cobrar: ' + textoDeError(e) + ' No se cobró nada.' + (esRespuestaDeNegocio(e) ? '' : ' Revise e intente de nuevo.'));
          else { conErr('No se pudo confirmar si el cobro quedó registrado (' + textoDeError(e) + '). No lo repita todavía: cuando vuelva la conexión toque «Revisar si se cobró».'); btnRevisar.hidden = false; }
          return;
        }
        await terminar(comp, '', r.vuelto / 100);
      }
      btnRevisar.addEventListener('click', () => conBoton(btnRevisar, async () => {
        const v = await verificarCobro();
        if (v.estado === 'cobrado') await terminar(v.comp, 'El cobro SÍ quedó registrado. No lo repita.', 0);
        else if (v.estado === 'no') { duda = false; ventasEnDuda.delete(ventaId); btnRevisar.hidden = true; actualizar(); conErr('Confirmado: no se cobró nada. Puede tocar «Cobrar» de nuevo.'); }
        else conErr('Todavía no hay conexión. Espere unos segundos y toque «Revisar si se cobró» otra vez.');
      }));

      // Con el cobro en camino la ventana no se puede cerrar (ni con Escape, ni tocando fuera, ni con «Volver», ni con el botón Atrás)
      m = modal({ titulo: 'Cobrar', contenido: raiz, ancho: 4000,
        bloqueo: () => (cobrando ? 'El cobro va en camino. Espere a que termine; la ventana se cierra sola.' : ''),
        alCerrar: () => { cobroAbierto = false; refRevision.destruir(); listaSinpeCobro?.destruir(); listaSinpeCobro = null; if (!terminado) pantalla?.cerrarPago(cur); vigilaAjustes.disconnect(); if (vivo && !terminado && buscador && fino()) buscador.inp.focus(); } });
      m.el.parentElement.classList.add('cobro-fondo'); m.el.classList.add('cobro-ventana'); // ocupa toda la pantalla, ya no flota
      avisarCreada();
      pantalla?.pago(cur);
      mostrar(vistaPago);
      pintarCliente(); pintarImp(); sugerir(); actualizar();
      if (duda) { conErr('El cobro anterior de esta cuenta no se pudo confirmar. No lo repita todavía: toque «Revisar si se cobró».'); btnRevisar.hidden = false; }
      inpMonto.focus(); inpMonto.select();
    }

    /* ---------- Pantalla de éxito ---------- */
    // comp = comprobante que devolvió el servidor (con pagos_snapshot: en efectivo trae recibido y vuelto). vueltoLocal solo sirve si el servidor no lo trajo.
    function exito(comp, vueltoLocal, aviso) {
      const aj = ajustesImp();
      imp().then((m) => m.abrirCajaSiEfectivo(comp)).catch(() => {}); // la caja de dinero se abre sola si se cobró en efectivo
      const compId = comp.id;
      let abierto = true;
      const chip = h('span.chip');
      const msgEstado = h('p.tenue-linea');
      const estadoBox = h('div.estado-caja', chip);
      const impEstado = h('p.tenue-linea', { role: 'status', hidden: true });
      // 16 dic 2026 (decisión de Emil): «Enviar por WhatsApp» está SIEMPRE en «Cobro listo», desde el momento uno y con la impresión bien o mal, porque el cliente puede pedir la factura aunque ya tenga el impreso.
      // No espera a Hacienda: el PDF y el XML firmado salen al instante y la respuesta de Hacienda sale sola cuando Hacienda responda (lo explica la ventana de envío). Solo si Hacienda rechaza el documento se apaga, porque ya no es válido.
      // No pregunta si el cliente tiene WhatsApp.
      const waNota = h('p.tenue-linea.msg-mal', { id: 'cobro-wa-nota', role: 'status', hidden: true }, '«Enviar por WhatsApp» no está disponible: Hacienda no aceptó este comprobante.');
      const btnWhats = h('button.btn.wa-caja', { type: 'button', 'aria-describedby': 'cobro-wa-nota', onclick: () => enviarPorWhatsappDeCaja(comp, { titulo: (TIPOS_DOC[comp.tipo_doc] || 'Comprobante') + (numeroDoc(comp.consecutivo) ? ' N.° ' + numeroDoc(comp.consecutivo) : '') }) }, 'Enviar por WhatsApp');
      const pintarWhats = (estado) => { const rechazado = estado === 'rechazado'; btnWhats.disabled = rechazado; waNota.hidden = !rechazado; };
      // Los textos salen de describirCobro (describirEstado de util.js más el caso «aceptado con aviso»): nunca dicen que algo "ya está" si la base no lo sabe
      const pintarEstado = (c) => {
        const d = describirCobro(c.estado, c.mensaje);
        chip.textContent = d.chip;
        chip.className = 'chip ' + (d.clase === 'ok' ? 'ok' : d.clase === 'mal' ? 'mal' : 'espera');
        msgEstado.className = 'tenue-linea' + (d.clase === 'mal' ? ' msg-mal' : '');
        msgEstado.textContent = d.texto;
        // 13 dic 2026: el estado de Hacienda solo se muestra si hay algo que hacer (rechazo, error o aceptado con aviso); si todo va normal no se dice nada
        const importante = d.clase === 'mal' || /con aviso/i.test(d.chip);
        chip.hidden = msgEstado.hidden = estadoBox.hidden = !importante;
        pintarWhats(d.estado);
      };
      pintarEstado(comp);
      // Consulta el estado cada 4 segundos hasta que Hacienda responda o se cierre esta ventana
      let dejarDeVigilar = () => {};
      const vigilar = () => { dejarDeVigilar = api.vigilarComprobante(compId, (e) => { if (abierto && vivo) pintarEstado({ estado: e.estado, mensaje: e.mensaje }); }, { cada: 4000, max: 240000 }); };
      async function imprimir(fmt) {
        impEstado.className = 'tenue-linea';
        // con la impresión automática el tiquete sale solo y no se comenta; si la cajera tocó «Imprimir» a mano, sí se le dice que está en camino
        if (aj.auto) { impEstado.textContent = ''; impEstado.hidden = true; } else { impEstado.textContent = 'Enviando a la impresora…'; impEstado.hidden = false; }
        try {
          await (await imp()).imprimirComprobante(compId, { formato: fmt, copias: aj.copias });
          // La página solo sabe que abrió la impresión: no puede saber si la persona la canceló o si salió el papel
          btnReintento.hidden = true;
          // 13 dic 2026: la impresión normal no se comenta (la cajera ve salir el tiquete); solo se avisa cuando falla o está apagada
          if (aj.auto) { impEstado.textContent = ''; impEstado.hidden = true; } else { impEstado.textContent = 'Se abrió la impresión. Si no salió, toque el botón otra vez.'; }
        } catch (e) {
          impEstado.className = 'tenue-linea msg-mal'; impEstado.hidden = false;
          impEstado.textContent = 'No se pudo imprimir: ' + textoDeError(e) + ' Toque «Imprimir otra vez»; si sigue igual, avise a un administrador (Administración, Configuración).';
          btnReintento.hidden = false; // el único caso en que aparece un botón de imprimir en la pantalla de éxito con impresión automática
        }
      }
      // Pagos, efectivo recibido y vuelto: salen de lo que guardó el servidor
      const pagos = Array.isArray(comp.pagos_snapshot) ? comp.pagos_snapshot : [];
      const recibido = pagos.filter((p) => p.medio === 'efectivo' && p.recibido != null).reduce((t, p) => t + Number(p.recibido), 0);
      const vuelto = comp.vuelto != null && Number.isFinite(Number(comp.vuelto)) ? Number(comp.vuelto) : vueltoLocal;
      const pagosEl = pagos.length ? h('div.exito-pagos', { 'aria-label': 'Cómo pagó el cliente', role: 'group' },
        (() => { const col = alinearColones([...pagos.map((p) => money(p.monto)), ...(recibido > 0 ? [money(recibido)] : [])]); return [
          ...pagos.map((p, i) => h('div.ex-fila', h('span', MEDIOS[p.medio] || p.medio), h('b', col[i]))),
          recibido > 0 ? h('div.ex-fila.recibido', h('span', 'Efectivo que entregó el cliente'), h('b', col[pagos.length])) : null]; })()) : null;
      let cerrarM;
      const fmtPrincipal = aj.formato === 'carta' ? 'carta' : 'tiquete';
      const nombrePrincipal = fmtPrincipal === 'carta' ? 'hoja carta o PDF' : 'en rollo de ' + aj.papel + ' mm';
      // Decisión de Emil (4 dic 2026): la pantalla de éxito queda con un solo botón, «Cerrar» (cierra y deja lista la cuenta siguiente). Ya no están «Imprimir hoja carta o PDF», «Listo, cerrar» ni «Me equivoqué: anular»
      // (anular sigue en su pantalla de Anular). Dos excepciones para no dejar sin salida: con la impresión automática apagada sigue «Imprimir» (si no, el comprobante no se puede entregar) y, si la impresión falla, aparece «Imprimir otra vez».
      const btnNueva = h('button.btn.primario.grande', { type: 'button', onclick: () => { cerrarM(); nuevaCuenta(); } }, 'Cerrar');
      const btnImprimir = h('button.btn.primario.grande', { type: 'button', onclick: () => imprimir(fmtPrincipal) }, 'Imprimir ' + nombrePrincipal);
      const btnReintento = h('button.btn', { type: 'button', hidden: true, onclick: () => imprimir(fmtPrincipal) }, 'Imprimir otra vez');
      const contenido = h('div.exito',
        h('div.gran', '✓ Cobro registrado'),
        aviso ? h('div.error-caja', aviso) : null,
        h('div', h('div', (TIPOS_DOC[comp.tipo_doc] || 'Comprobante') + (numeroDoc(comp.consecutivo) ? ' N.° ' + numeroDoc(comp.consecutivo) : '')), h('div.gran', money(comp.total))),
        pagosEl,
        vuelto > 0 ? h('div.vuelto-caja', h('div', 'Entregue de vuelto'), h('div.monto', money(vuelto))) : h('p.tenue-linea', 'Sin vuelto.'),
        estadoBox, msgEstado, impEstado,
        h('div.botones',
          // Si la impresión automática está apagada (su valor de fábrica en el celular), lo primero es entregar el comprobante: «Imprimir» va primero y destacado, y «Cerrar» pasa a segundo
          ...(aj.auto ? [btnNueva, btnReintento, btnWhats] : [btnImprimir, btnNueva, btnWhats])),
        waNota);
      const mo = modal({ titulo: 'Cobro listo', contenido, ancho: 520, alCerrar: () => { abierto = false; dejarDeVigilar(); if (vivo && buscador && fino()) buscador.inp.focus(); } });
      cerrarM = mo.cerrar;
      if (aj.auto) imprimir(fmtPrincipal);
      else { impEstado.hidden = false; impEstado.textContent = 'No se imprimió sola (la impresión automática está apagada en Administración, Configuración). Toque «Imprimir ' + nombrePrincipal + '» y ' + (fmtPrincipal === 'carta' ? 'entréguela' : 'entréguelo') + ' al cliente.'; }
      vigilar();
    }

    /* ---------- Arranque ---------- */
    // «Hacer la venta de nuevo en Caja» (Anular y reimprimir) deja en sessionStorage['fx.caja.abrir'] el id de la cuenta nueva que se creó con
    // las mismas líneas. Se lee UNA sola vez (y se borra al leerla), se deja como cuenta activa y, si no se pudo abrir, se avisa con palabras.
    const CLAVE_ABRIR = 'fx.caja.abrir';
    let pedida = null; // id pedido, mientras no se abra la caja o no se haya podido leer
    function leerPedida() {
      try {
        const id = sessionStorage.getItem(CLAVE_ABRIR);
        if (id != null) sessionStorage.removeItem(CLAVE_ABRIR);
        if (id && String(id).trim()) pedida = String(id).trim();
      } catch { /* sin almacenamiento: no hay cuenta pedida */ }
    }
    let avisoApertura = null; // { ok, texto } se muestra al terminar de armar la caja
    async function abrirPedida() {
      const id = pedida; pedida = null;
      try {
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error('El número de la cuenta no es válido.');
        const v = await api.venta(id);
        if (!v?.venta) throw new Error('No se encontró esa cuenta.');
        if (v.venta.estado !== 'abierta' && v.venta.estado !== 'prefacturada') {
          throw new Error('Esa cuenta ya no está abierta (ya se cobró o se anuló).');
        }
        cur = v; guardarActiva();
        if (!abiertas.some((x) => x.id === id)) sincronizarBarra();
        const n = v.lineas.length;
        avisoApertura = { ok: true, texto: 'Se abrió la cuenta «' + (v.venta.referencia || numCuenta(v.venta.numero)) + '» con ' + n + (n === 1 ? ' producto' : ' productos') + '. Revísela y cóbrela cuando esté lista.' };
      } catch (e) {
        const crudo = String(e?.message || '');
        const claro = /uuid|invalid input/i.test(crudo) ? 'El número de la cuenta no es válido.' : (crudo || 'No se sabe el motivo.');
        avisoApertura = { ok: false, texto: (/[.!?]$/.test(claro) ? claro : claro + '.') + ' Busque la cuenta nueva entre las cuentas abiertas, o repita la corrección desde «Anular y reimprimir».' };
        await elegirInicial();
      }
    }
    function mostrarAvisoApertura() {
      const a = avisoApertura; avisoApertura = null;
      if (!a || !barraAviso) return;
      if (a.ok) { toast(a.texto, 'ok', 8000); return; }
      const cerrar = h('button.btn', { type: 'button', onclick: () => { n.remove(); requestAnimationFrame(midePegajosos); } }, 'Cerrar');
      const n = h('div.aviso-red', { role: 'alert' }, h('div.aviso-red-txt', h('strong', 'No se pudo abrir la cuenta de la corrección. '), a.texto), h('div.fila', cerrar));
      barraAviso.prepend(n);
      requestAnimationFrame(midePegajosos);
    }
    async function iniciar() {
      zonaEfectivo?.destruir(); zonaEfectivo = null;
      turnoMostrado = app.turno?.id || null;
      leerPedida();
      if (!turnoMostrado) { cur = null; pintarSinTurno(); return; }
      root.replaceChildren(esqueleto(4, 'Cargando la caja…'));
      try {
        await Promise.all([cargarCatalogo(), cargarAbiertas()]);
        if (pedida) await abrirPedida(); else await elegirInicial();
      } catch (e) {
        if (!vivo) return;
        root.replaceChildren(bloqueError({ titulo: 'No se pudo cargar la caja', mensaje: textoDeError(e), alReintentar: () => iniciar() }));
        return;
      }
      armarCaja();
      mostrarAvisoApertura();
    }

    // Escribir con el teclado (o el lector de códigos) en cualquier parte lleva el texto al buscador
    function teclaGlobal(e) {
      if (!buscador || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      if (document.querySelector('.modal-fondo')) return;
      const t = e.target;
      if (t && t.closest && t.closest('.efz-tarjeta')) return; // escribiendo en la tarjeta de efectivo: el texto no se lleva al buscador
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      buscador.inp.focus();
    }
    document.addEventListener('keydown', teclaGlobal);
    // Escape cierra el panel de opciones y devuelve el foco al producto que lo abrió (si el buscador tiene texto, Escape primero lo borra)
    function alEscape(e) {
      if (e.key !== 'Escape' || !grupoSel || document.querySelector('.modal-fondo')) return;
      if (buscador && document.activeElement === buscador.inp && buscador.inp.value) return;
      const b = btnsGrupo.get(grupoSel); cerrarPanel(); b?.focus({ preventScroll: true });
    }
    document.addEventListener('keydown', alEscape);

    const alCambio = () => { if (vivo && (app.turno?.id || null) !== turnoMostrado) iniciar(); };
    document.addEventListener('app:cambio', alCambio);
    window.addEventListener('resize', midePegajosos);
    // La barra de abajo se sube sobre el teclado cuando este tapa la parte de abajo sin achicar la página (iPhone y Android recientes)
    const vvTeclado = window.visualViewport;
    const alTeclado = () => { if (!cajaEl) return; cajaEl.style.setProperty('--teclado', Math.max(0, Math.round(window.innerHeight - vvTeclado.height - vvTeclado.offsetTop)) + 'px'); cajaEl.style.setProperty('--vv-alto', Math.round(vvTeclado.height) + 'px'); };
    if (vvTeclado) { vvTeclado.addEventListener('resize', alTeclado); vvTeclado.addEventListener('scroll', alTeclado); }

    // Refresco silencioso por si otro equipo (tableta, celular) cambia las cuentas
    // Reglas: no se toca la pantalla mientras la cajera escribe en un campo de la cuenta, y una lectura que empezó antes de un cambio
    // hecho aquí (producto agregado, cuenta creada, cobro) se descarta: lo que ella acaba de hacer manda sobre una lectura vieja.
    async function refrescoSilencioso() {
      const escribiendo = () => { const a = document.activeElement; return !!a && !!asideCuenta?.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName); };
      if (!vivo || document.hidden || !cajaEl || ocupadas > 0 || document.querySelector('.modal-fondo') || escribiendo()) return;
      const gen = cambios, previo = { abiertas, cur };
      const vencido = () => ocupadas > 0 || !vivo || gen !== cambios || escribiendo() || !!document.querySelector('.modal-fondo');
      try {
        const huella = (l) => JSON.stringify(l.map((a) => [a.id, a.total, a.estado, a.lineas, a.referencia, a.prefactura_vigente, a.prefactura_revision]));
        const antes = huella(abiertas);
        const nuevas = (await api.ventasAbiertas(socId)) || [];
        if (vencido() || huella(nuevas) === antes) return;
        abiertas = nuevas;
        const mia = cur && abiertas.find((a) => a.id === cur.venta.id);
        let aviso = '';
        if (cur && !mia) {
          aviso = 'La cuenta ' + ((TIPOS_SERVICIO[cur.venta.tipo_servicio] || '') + ' ' + (cur.venta.referencia || numCuenta(cur.venta.numero))).trim() + ' ya no está abierta: se cobró o se anuló en otro aparato.';
          cur = null; await elegirInicial();
          if (vencido()) { abiertas = previo.abiertas; cur = previo.cur; return; }
        } else if (mia && (Number(mia.total) !== Number(cur.venta.total) || Number(mia.lineas) !== cur.lineas.length)) {
          const v = await api.venta(cur.venta.id);
          if (vencido()) { abiertas = previo.abiertas; return; }
          cur = v;
        }
        pintarBarra(); pintarCuenta(); pintarMovil(); actualizarInsignias();
        if (aviso) toast(aviso, 'error', 8000);
      } catch { abiertas = previo.abiertas; cur = previo.cur; /* sin conexión: se intenta de nuevo en el siguiente ciclo */ }
    }
    // Cada 10 s con la pantalla visible: un pedido tomado en otro aparato (celular, otra caja) aparece pronto en la barra de cuentas
    timers.push(setInterval(refrescoSilencioso, 10000));
    timers.push(setInterval(revisarCatalogo, 5 * 60 * 1000));
    imp().catch(() => {}); // deja listo el módulo de impresión para leer sus ajustes al cobrar
    const alVolver = () => { if (!document.hidden) refrescoSilencioso(); };
    document.addEventListener('visibilitychange', alVolver);

    await iniciar();

    return () => {
      vivo = false;
      quitarSinpeFija(); document.removeEventListener('app:sinpe-bandera', alBanderaSinpe);
      pantalla?.detener();
      pedidosWeb?.detener();
      timers.forEach(clearInterval);
      roCajones?.disconnect(); roCajones = null;
      ['--cab-h', '--bus-h', '--cajones-h', '--opc-h', '--barra-h'].forEach((v) => document.documentElement.style.removeProperty(v));
      document.removeEventListener('keydown', alEscape);
      cajaEl = null;
      zonaEfectivo?.destruir(); zonaEfectivo = null;
      document.removeEventListener('keydown', teclaGlobal);
      document.removeEventListener('app:cambio', alCambio);
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener('resize', midePegajosos);
      if (vvTeclado) { vvTeclado.removeEventListener('resize', alTeclado); vvTeclado.removeEventListener('scroll', alTeclado); }
      document.body.classList.remove('fx-caja');
    };
  },
};
