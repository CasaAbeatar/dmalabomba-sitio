// «Enviar por WhatsApp»: una ventana para mandar al cliente la factura desde que se emite (sin esperar a Hacienda). La puede usar cualquier persona de la empresa (también caja).
// Se elige qué mandar con DOS botones, sin pasos extra: «Enviar solo el PDF» (lo más común, va primero y destacado) y «Enviar PDF y los dos XML». El PDF sale de inmediato; con los XML, el XML firmado sale ya
// y la respuesta de Hacienda sale sola, al mismo número, cuando Hacienda responda (la ventana muestra qué salió y qué falta, y se actualiza sola mientras algo espera).
// Se ve el número que recibe y el número de la empresa desde el que sale (con el de gerencia solo si está activado como respaldo).
// No muestra totales ni montos. La función de borde decide los frenos (un solo envío por factura, topes, ambiente de pruebas); aquí solo se explican en palabras.
import { h, modal, toast } from './util.js';
import { mensajeAmable } from './api_documentos.js';
import { prepararWhatsapp, enviarWhatsapp, reintentarWhatsapp, estadoWhatsapp } from './api_whatsapp.js';

if (!document.querySelector('link[data-fx-whatsapp]')) document.head.append(h('link', { rel: 'stylesheet', href: new URL('../css/whatsapp_factura.css', import.meta.url).href, 'data-fx-whatsapp': '1' }));

const NOMBRE_DOC = { pdf: 'Factura en PDF', xml: 'XML firmado', respuesta: 'Respuesta de Hacienda (XML)' };
const MALO = new Set(['error', 'sin_confirmar', 'cancelado']);

export async function enviarPorWhatsapp(c, { titulo = '', repintar } = {}) {
  let prep;
  try { prep = await prepararWhatsapp(c.id); } catch (e) { toast(mensajeAmable(e), 'error', 6000); return; }
  if (!prep?.enviable) { toast(prep?.motivo || 'Este documento no se puede enviar por WhatsApp todavía.', 'error', 6000); return; }

  let enVuelo = false, grupo = null, incompleto = false, esperando = false, reloj = null, cerrado = false, consultando = false;
  // Si la factura ya se mandó alguna vez, se dice cuándo y a quién, y el botón pasa a «Enviar de todos modos»
  let confirmar = !!prep.ultimo;
  const campo = h('input.wa-tel', { type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '8888-8888', value: prep.telefono_cliente || '', 'aria-label': 'Número de WhatsApp del cliente' });
  const error = h('div.error-caja', { hidden: true, role: 'alert' });
  const aviso = h('p.tenue.wa-aviso', { hidden: true });
  const previo = prep.ultimo ? h('p.wa-previo', prep.ultimo.solo_pdf ? `El PDF de esta factura ya se mandó el ${prep.ultimo.fecha} al ${prep.ultimo.telefono}. Si el cliente ahora quiere los XML, toque «Enviar PDF y los dos XML»: se mandan solo los XML, sin repetir el PDF.` : `Esta factura ya se mandó el ${prep.ultimo.fecha} al ${prep.ultimo.telefono}.`) : null;
  const lista = h('ul.wa-lista');
  const desde = prep.desde ? h('p.wa-desde', `Sale desde el WhatsApp ${prep.desde.es_respaldo ? 'de gerencia' : 'de la empresa'}: ${prep.desde.numero}.`) : null;
  const respaldo = prep.desde?.es_respaldo ? h('div.error-caja.wa-respaldo', 'Se está usando el número de gerencia como respaldo: el cliente verá el mensaje llegar desde ese número.') : null;
  const modoTxt = prep.modo === 'simulado' ? h('p.tenue.wa-aviso', 'Modo de prueba: se arman los archivos y se guarda el registro, pero no se envía nada al cliente.') : prep.modo === 'prueba' ? h('p.tenue.wa-aviso', 'Modo de prueba: solo se envía a los números de prueba.') : null;
  const btnPdf = h('button.btn.primario', { type: 'button', onclick: () => enviar('pdf') }, 'Enviar solo el PDF');
  const btnCompleto = h('button.btn', { type: 'button', onclick: () => enviar('completo') }, 'Enviar PDF y los dos XML');
  const sinXml = prep.xml_listo === false ? h('p.tenue.wa-aviso', 'Los XML todavía no están listos (el comprobante se está firmando). Por ahora se puede mandar el PDF.') : null;
  const btnReintentar = h('button.btn', { type: 'button', hidden: true, onclick: () => reintentar() }, 'Reintentar lo que falta');

  function pintarLista(r) {
    lista.replaceChildren();
    for (const e of r?.envios || []) {
      const txt = e.entrega_texto && !MALO.has(e.estado) ? e.entrega_texto : e.texto;
      lista.append(h('li' + (MALO.has(e.estado) || e.entrega === 'failed' ? '.wa-mal' : ''), h('span', NOMBRE_DOC[e.documento] || e.documento || 'Archivo'), h('span.wa-est', txt), e.error ? h('small', e.error) : null));
    }
    incompleto = (r?.envios || []).some((e) => e.estado === 'error' || e.estado === 'pendiente');
    esperando = (r?.envios || []).some((e) => e.estado === 'espera_hacienda');
    btnReintentar.hidden = !incompleto;
    // Mientras la respuesta de Hacienda espera, la ventana se actualiza sola cada 8 segundos (y se detiene al cerrarla o al salir todo)
    if (esperando && !reloj && !cerrado) reloj = setInterval(() => { if (!enVuelo && !consultando && !cerrado) verEstado(); }, 8000);
    if ((!esperando || cerrado) && reloj) { clearInterval(reloj); reloj = null; }
  }
  function pintar() {
    btnPdf.disabled = enVuelo; btnCompleto.disabled = enVuelo || prep.xml_listo === false; btnReintentar.disabled = enVuelo; campo.disabled = enVuelo;
    const todos = confirmar ? ' de todos modos' : '';
    const completa = confirmar && !prep.ultimo?.solo_pdf; // si antes solo se mandó el PDF, completar con los XML no es un reenvío
    btnPdf.textContent = enVuelo ? 'Enviando…' : 'Enviar solo el PDF' + todos;
    btnCompleto.textContent = enVuelo ? 'Enviando…' : 'Enviar PDF y los dos XML' + (completa ? ' de todos modos' : '');
  }
  // Junta lo que ya salió a ESTE número en todos los envíos de la factura (por ejemplo, el PDF de un envío y los XML de otro): de cada archivo se muestra el estado más reciente.
  const juntar = (envios) => {
    const g0 = envios[0]; const por = new Map();
    for (const g of envios) { if (g.telefono !== g0.telefono) continue; for (const e of g.envios || []) if (!por.has(e.documento)) por.set(e.documento, e); }
    return { ...g0, envios: [...por.values()].sort((a, b) => (a.orden || 0) - (b.orden || 0)) };
  };
  async function verEstado() {
    if (consultando || cerrado) return;
    consultando = true;
    try { const e = await estadoWhatsapp(c.id); if (cerrado) return; const l = e?.envios || []; if (l[0]) { grupo = l[0].grupo_id; pintarLista(juntar(l)); } } catch { /* sin estado previo no pasa nada */ } finally { consultando = false; }
  }
  async function enviar(contenido) {
    if (enVuelo) return;
    if (!campo.value.trim()) { error.textContent = 'Escriba el número de WhatsApp del cliente.'; error.hidden = false; campo.focus(); return; }
    let dig = campo.value.replace(/\D/g, ''); if (dig.startsWith('00')) dig = dig.slice(2); if (dig.length === 11 && dig.startsWith('506')) dig = dig.slice(3);
    if (!/^\d{8}$/.test(dig)) { error.textContent = 'Revise el número: debe tener 8 dígitos, por ejemplo 8888-8888.'; error.hidden = false; campo.focus(); return; }
    enVuelo = true; error.hidden = true; aviso.hidden = true; pintar();
    try {
      const r = await enviarWhatsapp(c.id, campo.value.trim(), confirmar, contenido);
      confirmar = false; grupo = r.grupo_id; pintarLista(r);
      if (cerrado) return;
      if (r.complemento) await verEstado(); // muestra junto el PDF de antes y los XML de ahora
      if (previo) previo.hidden = true;
      aviso.textContent = r.complemento && !r.simulado ? 'Ya se había mandado el PDF a este número. Ahora se mandaron los XML que faltaban (el PDF no se repite).' + (r.en_espera ? ' La respuesta de Hacienda saldrá sola cuando Hacienda responda.' : '')
        : r.simulado ? 'Simulación lista: no se mandó nada al cliente.' + (r.en_espera ? ' La respuesta de Hacienda saldría sola cuando Hacienda responda.' : '')
        : r.hay_error || r.hay_dudoso ? 'Algo no salió como se esperaba. Revise abajo qué archivo falló.'
        : contenido === 'pdf' ? 'Se envió el PDF a WhatsApp. Abajo se ve si el cliente lo recibe.'
        : r.en_espera ? 'Se enviaron el PDF y el XML firmado. La respuesta de Hacienda saldrá sola, a este mismo número, cuando Hacienda responda: no hace falta hacer nada más.'
        : 'Se enviaron los tres mensajes a WhatsApp. Abajo se ve si el cliente los recibe.';
      aviso.hidden = false;
      if (repintar) await repintar();
    } catch (e) {
      if (e?.hint === 'confirmar') { confirmar = true; aviso.textContent = mensajeAmable(e); aviso.hidden = false; }
      else if (e?.hint === 'reintentar') { error.textContent = mensajeAmable(e); error.hidden = false; await verEstado(); }
      else { error.textContent = mensajeAmable(e); error.hidden = false; }
    } finally { enVuelo = false; pintar(); }
  }
  async function reintentar() {
    if (enVuelo || !grupo) return;
    enVuelo = true; error.hidden = true; pintar();
    try { pintarLista(await reintentarWhatsapp(grupo)); } catch (e) { error.textContent = mensajeAmable(e); error.hidden = false; }
    finally { enVuelo = false; pintar(); }
  }
  campo.addEventListener('input', () => { if (!prep.ultimo) confirmar = false; pintar(); });

  const nombre = prep.nombre_cliente || c.cliente_snapshot?.nombre || '';
  const m = modal({ titulo: 'Enviar por WhatsApp', ancho: 520, alCerrar: () => { cerrado = true; if (reloj) { clearInterval(reloj); reloj = null; } }, bloqueo: () => (enVuelo ? 'Espere un momento: se está enviando.' : ''),
    contenido: h('div.wa-factura',
      h('p', [titulo, nombre].filter(Boolean).join(' · ') || 'Documento'),
      h('label.etq', '¿A qué número de WhatsApp se envía?', campo),
      h('p.tenue', 'Elija qué mandar. El PDF sale en el momento. Con los dos XML, el XML firmado también sale ya y la respuesta de Hacienda sale sola cuando Hacienda responda.'),
      desde, respaldo, modoTxt, sinXml, previo, aviso, error, lista) });
  m.el.append(h('div.modal-pie.wa-pie', btnReintentar, btnCompleto, btnPdf)); // «Cerrar» ya está arriba: una sola
  pintar();
  campo.focus();
  await verEstado();
}

// La caja no tiene el comprobante completo: arma lo mínimo que necesita la ventana.
export const enviarPorWhatsappDeCaja = (comp, opciones = {}) => enviarPorWhatsapp({ id: comp.id, cliente_snapshot: comp.cliente_snapshot || null }, opciones);
