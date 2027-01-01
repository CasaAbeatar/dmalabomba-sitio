// Aviso en la pantalla de caja de los pedidos nuevos que llegan por WhatsApp o por la web (tabla public.pedidos).
// Módulo aparte y opcional, igual que pantalla_emisor.js: si algo aquí falla, la caja ni se entera y sigue funcionando normal.
// Reglas de Emil, decididas el 1 ene 2027 y guardadas en el Libro de decisiones
// (clave facturador.pedidos_web_whatsapp.reglas_1ene): texto del aviso, botón único «Atender pedido», se marca atendido
// al abrirlo para verlo, sonido suave al llegar y escalada a los 90 s, contador discreto siempre visible, el caso
// «MENSAJE REPETIDO» en rojo del mismo tamaño que el resto, el caso «se agregó algo» como aviso discreto, la bandera
// de «Incluye producto de precio abierto» (confirmada contra el carrito real: sale cuando algún ítem no trae
// precio_unitario), y que el aviso nunca tape el total ni el buscador (por eso va fijo arriba del todo, en una
// franja de ancho completo, nunca superpuesto al cuerpo de la caja).
import { sb } from './api.js';
import { money, toast } from './util.js';

const ESPERA_ESCALADA_MS = 90000; // 90 s: regla 6
const CADA_ESCALADA_MS = 60000;   // se repite cada 60 s tras escalar

function sonar(tipo) {
  // Sonido por WebAudio, sin archivos de audio que descargar. «simple» = un tono suave (llegada). «doble» = dos tonos (escalada).
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const tono = (freq, inicio, dur) => {
      const osc = ctx.createOscillator(), gan = ctx.createGain();
      osc.frequency.value = freq; osc.type = 'sine';
      osc.connect(gan); gan.connect(ctx.destination);
      const t0 = ctx.currentTime + inicio;
      gan.gain.setValueAtTime(0, t0);
      gan.gain.linearRampToValueAtTime(0.18, t0 + 0.02);
      gan.gain.linearRampToValueAtTime(0, t0 + dur);
      osc.start(t0); osc.stop(t0 + dur + 0.02);
    };
    if (tipo === 'doble') { tono(880, 0, 0.16); tono(660, 0.2, 0.22); }
    else { tono(740, 0, 0.18); }
    setTimeout(() => { try { ctx.close(); } catch { /* no pasa nada */ } }, 1200);
  } catch { /* si el navegador bloquea audio sin gesto del usuario, el aviso igual se ve en pantalla */ }
}

const primerNombre = (s) => String(s || '').trim().split(/\s+/)[0] || 'Cliente';

// Texto corto de lo que se pidió, para el resumen del aviso («2 Coca-Cola 600 mL, 1 Fanta...»)
function resumenItems(items) {
  try {
    const arr = Array.isArray(items) ? items : [];
    const partes = arr.slice(0, 4).map((it) => {
      const cant = Number(it?.cantidad) || 1;
      const nom = it?.prisma_modificador || [it?.producto, it?.opcion].filter(Boolean).join(' ') || 'producto';
      return (cant > 1 ? cant + ' ' : '') + nom;
    });
    let txt = partes.join(', ');
    if (arr.length > 4) txt += ' y ' + (arr.length - 4) + ' más';
    return txt || 'pedido';
  } catch { return 'pedido'; }
}
// Bandera de precio abierto: confirmado contra el carrito real (polloslabomba-sitio/pruebas/index.html, 1 ene 2027).
// El carrito NO manda ningún campo precio_abierto ni grupo; cuando el producto elegido no tiene precio fijo
// (x.P option con pr:null), simplemente manda precio_unitario en null o ausente. Esa es la señal real a usar.
function tienePrecioAbierto(items) {
  try { return (Array.isArray(items) ? items : []).some((it) => it && (it.precio_unitario === null || it.precio_unitario === undefined)); }
  catch { return false; }
}

export function iniciar(app, opciones = {}) {
  let activo = true;
  let canal = null;
  const pendientes = new Map(); // numero -> { fila, escalado, timerEscalada, timerRepite }
  let cont = null;
  const timers = [];

  const sitio = String(app?.soc?.codigo || '').toLowerCase();
  const terminal = app?.terminal || 1;

  function raiz() {
    if (cont) return cont;
    cont = document.createElement('div');
    cont.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:4000;display:flex;flex-direction:column;gap:2px;pointer-events:none;font-family:var(--letra,"Helvetica Neue",Helvetica,Arial,sans-serif)';
    document.body.appendChild(cont);
    return cont;
  }

  function limpiarTimers(p) {
    if (p.timerEscalada) clearTimeout(p.timerEscalada);
    if (p.timerRepite) clearInterval(p.timerRepite);
  }

  async function atender(p) {
    if (p.atendiendo) return;
    p.atendiendo = true;
    pintar();
    try {
      const { data, error } = await sb.rpc('pedido_atender_auto', { p_numero: p.fila.numero, p_terminal: terminal });
      if (error) throw error;
      await sb.rpc('pedido_marcar_atendido', { p_numero: p.fila.numero, p_terminal: String(terminal) });
      const ventaId = data && data.venta_id;
      limpiarTimers(p);
      pendientes.delete(p.fila.numero);
      pintar();
      if (ventaId && typeof opciones.abrirCuenta === 'function') await opciones.abrirCuenta(ventaId);
    } catch (e) {
      p.atendiendo = false;
      pintar();
      toast('No se pudo atender el pedido web: ' + (e?.message || 'intente de nuevo') , 'error', 7000);
    }
  }

  function pintar() {
    if (!activo) return;
    const r = raiz();
    const filas = [...pendientes.values()].sort((a, b) => new Date(a.fila.creado_en) - new Date(b.fila.creado_en));
    r.replaceChildren(...filas.map((p) => {
      const f = p.fila;
      const nombre = primerNombre(f.cliente_nombre);
      const monto = money(Number(f.total) || 0);
      const resumen = resumenItems(f.items);
      const grupoA = tienePrecioAbierto(f.items);
      const banner = document.createElement('div');
      banner.style.cssText = 'pointer-events:auto;display:flex;flex-wrap:wrap;align-items:center;gap:.6rem 1rem;padding:.7rem 1rem;border-bottom:3px solid var(--rojo,#b81622);background:' +
        (p.escalado ? 'var(--rojo-suave,#fbeceb)' : 'var(--ambar-suave,#fdf2dc)') + ';color:var(--tinta,#1d1a17)' +
        (p.escalado ? ';animation:fx-pedido-parpadeo 1s step-start infinite' : '');
      const txt = document.createElement('div');
      txt.style.cssText = 'flex:1 1 320px;min-width:0;font-size:.98rem;line-height:1.35';
      const fuerte = document.createElement('strong');
      fuerte.textContent = 'Pedido nuevo por WhatsApp/Web — ' + nombre + ' — ' + resumen + ' (' + monto + ')';
      txt.appendChild(fuerte);
      if (p.repetidoAlerta) {
        const rep = document.createElement('div');
        rep.style.cssText = 'color:var(--rojo-osc,#8f101a);font-weight:700;font-size:1em;margin-top:.15rem';
        rep.textContent = 'MENSAJE REPETIDO — no es pedido nuevo';
        txt.appendChild(rep);
      }
      if (grupoA) {
        const ga = document.createElement('div');
        ga.style.cssText = 'font-size:.9em;margin-top:.1rem';
        ga.textContent = 'Incluye producto de precio abierto';
        txt.appendChild(ga);
      }
      const contador = document.createElement('span');
      contador.style.cssText = 'font-size:.82rem;color:var(--tinta2,#6b645b);white-space:nowrap';
      const seg = Math.max(0, Math.floor((Date.now() - new Date(f.creado_en).getTime()) / 1000));
      contador.textContent = 'Esperando ' + seg + ' s';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = p.atendiendo ? 'Abriendo…' : 'Atender pedido';
      btn.disabled = !!p.atendiendo;
      btn.style.cssText = 'min-height:44px;padding:.5rem 1.1rem;border-radius:var(--r,10px);border:0;background:var(--rojo,#b81622);color:#fff;font:inherit;font-weight:700;font-size:.95rem;cursor:pointer;white-space:nowrap';
      btn.addEventListener('click', () => atender(p));
      banner.append(txt, contador, btn);
      return banner;
    }));
    if (!document.getElementById('fx-pedido-web-css')) {
      const st = document.createElement('style');
      st.id = 'fx-pedido-web-css';
      st.textContent = '@keyframes fx-pedido-parpadeo{50%{filter:brightness(0.92)}}';
      document.head.appendChild(st);
    }
  }

  // El contador discreto (segundos de espera) se refresca solo, sin esperar a que llegue o cambie algo
  timers.push(setInterval(() => { if (pendientes.size) pintar(); }, 1000));

  function agregarPendiente(fila) {
    if (pendientes.has(fila.numero)) return;
    sonar('simple');
    const p = { fila, escalado: false, timerEscalada: null, timerRepite: null, atendiendo: false };
    p.timerEscalada = setTimeout(() => {
      p.escalado = true;
      sonar('doble');
      p.timerRepite = setInterval(() => sonar('doble'), CADA_ESCALADA_MS);
      pintar();
    }, ESPERA_ESCALADA_MS);
    pendientes.set(fila.numero, p);
    pintar();
  }

  // Contenido adicional para una cuenta que la cajera ya atendió (regla 6.b): se agrega solo, sin banner grande, con un aviso discreto.
  async function procesarAgregado(fila) {
    try {
      await sb.rpc('pedido_atender_auto', { p_numero: fila.numero, p_terminal: terminal });
      await sb.rpc('pedido_marcar_atendido', { p_numero: fila.numero, p_terminal: String(terminal) });
      toast('Se agregó algo al pedido de ' + primerNombre(fila.cliente_nombre) + ' (cuenta ya abierta)', 'ok', 6000);
    } catch { /* si falla, el pedido queda visible en la lista de pedidos para atenderlo a mano */ }
  }

  // Mensaje repetido (regla 6.a): no se duplica el pedido; se marca en rojo sobre el aviso original si sigue pendiente,
  // o se avisa aparte si el original ya se atendió.
  async function procesarRepetido(fila) {
    const original = [...pendientes.values()].find((p) => p.fila.cuenta_id === fila.cuenta_id || p.fila.numero === fila.numero);
    if (original) { original.repetidoAlerta = true; pintar(); }
    else toast('MENSAJE REPETIDO de ' + primerNombre(fila.cliente_nombre) + ' — no es pedido nuevo', 'error', 7000);
    try { await sb.rpc('pedido_marcar_atendido', { p_numero: fila.numero, p_terminal: String(terminal) }); } catch { /* no crítico */ }
  }

  function onFila(fila) {
    if (!activo || !fila || fila.sitio !== sitio) return;
    if (fila.atendido_en) return; // ya se vio en otra caja u otro momento
    if (fila.estado === 'enviado') agregarPendiente(fila);
    else if (fila.estado === 'agregado') procesarAgregado(fila).catch(() => {});
    else if (fila.estado === 'repetido') procesarRepetido(fila).catch(() => {});
  }

  async function cargarPendientes() {
    try {
      const { data, error } = await sb.from('pedidos').select('*').eq('sitio', sitio).is('atendido_en', null)
        .in('estado', ['enviado', 'agregado', 'repetido']).order('creado_en', { ascending: true });
      if (error || !activo) return;
      (data || []).forEach(onFila);
    } catch { /* sin conexión ahora: el realtime lo va a ir llenando cuando vuelva */ }
  }

  try {
    canal = sb.channel('pedidos-web-' + sitio)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pedidos', filter: 'sitio=eq.' + sitio }, (payload) => onFila(payload.new))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pedidos', filter: 'sitio=eq.' + sitio }, (payload) => {
        // Si otra caja (no debería haber más de una) ya lo atendió, se quita de aquí también
        const f = payload.new;
        if (f && f.atendido_en && pendientes.has(f.numero)) { limpiarTimers(pendientes.get(f.numero)); pendientes.delete(f.numero); pintar(); }
      })
      .subscribe();
  } catch { /* sin pedidos en vivo: la caja sigue funcionando igual */ }

  cargarPendientes();

  return {
    detener() {
      activo = false;
      try { canal?.unsubscribe(); } catch { /* ya se había ido */ }
      timers.forEach(clearInterval);
      pendientes.forEach(limpiarTimers);
      pendientes.clear();
      cont?.remove(); cont = null;
    },
  };
}
