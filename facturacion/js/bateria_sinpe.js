// Aviso de batería baja del teléfono de SINPE en la caja (pedido de Emil, 30 nov 2026): cuando el teléfono que recibe los SINPE de la empresa llega al umbral
// (20 %) y no está cargando, sale una ventana grande al centro de la pantalla que dice que hay que cargarlo. La cajera la cierra con «Entendido» y, si el
// teléfono sigue sin cargar, vuelve a salir pasados 10 minutos. Se quita sola cuando el teléfono pasa a cargar. Solo lee: no bloquea el cobro ni el cierre.
// El servidor (fx_sinpe_bateria) decide qué es «bajo»; la bandera fact.config «sinpe_bateria_aviso» lo apaga sin publicar nada.
import { h } from './util.js';
import { sinpe as apiSinpe } from './api_sinpe.js';

const CSS = new URL('../css/bateria_sinpe.css', import.meta.url).href;
export function cargarCssBateria() {
  return new Promise((ok) => {
    if (document.getElementById('css-bateria-sinpe')) return ok();
    const l = h('link', { id: 'css-bateria-sinpe', rel: 'stylesheet', href: CSS });
    l.onload = l.onerror = () => ok();
    document.head.append(l);
    setTimeout(ok, 1500);
  });
}

const ssGet = (k) => { try { const v = sessionStorage.getItem(k); return v === null ? null : Number(v); } catch { return null; } };
const ssSet = (k, v) => { try { sessionStorage.setItem(k, String(v)); } catch { /* sin almacenamiento: la pausa vale mientras la pantalla está abierta */ } };

// Teléfonos que hay que cargar según la respuesta del servidor (solo los que el servidor marcó «bajo»)
export const bajosDe = (r) => (r && r.activa === true && Array.isArray(r.telefonos) ? r.telefonos.filter((t) => t && t.bajo === true && Number.isFinite(Number(t.bateria))) : []);
export const nombreDeEmpresa = (e) => (e === 'pollos' ? 'Pollos La Bomba' : 'la Soda');

export function avisoBateria({ soc, empresa = 'soda', api = apiSinpe, intervaloMs = 60000, ahora = () => Date.now() } = {}) {
  cargarCssBateria();
  const clave = 'fx_bateria_pausa_' + (soc || '');
  let pausaHasta = ssGet(clave) || 0, repetirMs = 10 * 60 * 1000;
  let muerto = false, sondeando = false, ventana = null, hayBajo = false, retorno = null;

  const pct = h('strong.bat-pct', '');
  const relleno = h('span.bat-relleno');
  const bateria = h('div.bat-icono', { 'aria-hidden': 'true' }, h('span.bat-cuerpo', relleno), h('span.bat-punta'));
  const texto = h('p.bat-texto#bat-desc', '');
  const ok = h('button.btn.primario.bat-ok', { type: 'button', onclick: () => cerrar(true) }, 'Entendido, lo voy a cargar');

  function pintar(bajos) {
    const peor = bajos.reduce((a, b) => (Number(b.bateria) < Number(a.bateria) ? b : a), bajos[0]);
    const n = Math.max(0, Math.min(100, Math.round(Number(peor.bateria))));
    pct.textContent = n + ' %';
    relleno.style.width = Math.max(6, n) + '%';
    texto.textContent = 'Conecte al cargador el teléfono de SINPE de ' + nombreDeEmpresa(empresa) + ' para que no se apague y sigan llegando los avisos.';
  }
  function abrir(bajos) {
    pintar(bajos);
    if (ventana) return;
    retorno = document.activeElement;
    ventana = h('div.bat-fondo', { role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'bat-titulo', 'aria-describedby': 'bat-desc', dataset: { emp: empresa } },
      h('div.bat-caja',
        h('div.bat-banda', 'Aviso de SINPE'),
        h('div.bat-cuerpo-aviso', bateria, h('h2#bat-titulo', 'Hay que cargar el teléfono de SINPE'), pct, texto, ok)));
    document.body.append(ventana);
    try { ok.focus({ preventScroll: true }); } catch { /* nada */ }
  }
  function quitar() {
    if (!ventana) return;
    ventana.remove(); ventana = null;
    try { if (retorno && retorno.isConnected) retorno.focus({ preventScroll: true }); } catch { /* nada */ }
    retorno = null;
  }
  function cerrar(pausar) {
    if (pausar) { pausaHasta = ahora() + repetirMs; ssSet(clave, pausaHasta); }
    quitar();
  }
  const alTeclado = (e) => { if (ventana && e.key === 'Escape') { e.preventDefault(); cerrar(true); } };

  async function sondear() {
    if (muerto || sondeando || document.hidden) return;
    sondeando = true;
    try {
      const r = await api.bateria(soc);
      if (muerto) return;
      if (r && Number(r.repetir_min) > 0) repetirMs = Number(r.repetir_min) * 60 * 1000;
      const bajos = bajosDe(r);
      hayBajo = bajos.length > 0;
      if (!hayBajo) { pausaHasta = 0; ssSet(clave, 0); quitar(); return; } // cargando, recargado o sin aviso: la ventana se quita sola
      if (ventana) pintar(bajos); else if (ahora() >= pausaHasta) abrir(bajos);
    } catch { /* sin respuesta: la caja sigue igual; el cobro no depende de este aviso */ }
    finally { sondeando = false; }
  }
  const alVolver = () => { if (!document.hidden) sondear(); };
  document.addEventListener('keydown', alTeclado);
  document.addEventListener('visibilitychange', alVolver);
  const timer = setInterval(sondear, intervaloMs);
  sondear();
  return {
    sondear, estaAbierta: () => !!ventana, hayBajo: () => hayBajo, cerrar: () => cerrar(true),
    destruir() { muerto = true; clearInterval(timer); document.removeEventListener('keydown', alTeclado); document.removeEventListener('visibilitychange', alVolver); quitar(); },
  };
}
