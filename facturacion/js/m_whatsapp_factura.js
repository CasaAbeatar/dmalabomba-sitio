// «Enviar por WhatsApp»: una ventana para mandar al cliente el PDF y los dos XML de un documento aceptado por Hacienda.
// Se ve el número que recibe y el número de la empresa desde el que sale; con el respaldo (gerencia) se avisa. Tres mensajes seguidos, cada uno con un archivo.
import { h, modal, toast } from './util.js';
import { mensajeAmable } from './api_documentos.js';
import { prepararWhatsapp, enviarWhatsapp, reintentarWhatsapp, estadoWhatsapp } from './api_whatsapp.js';

if (!document.querySelector('link[data-fx-whatsapp]')) document.head.append(h('link', { rel: 'stylesheet', href: new URL('../css/whatsapp_factura.css', import.meta.url).href, 'data-fx-whatsapp': '1' }));

const NOMBRE_DOC = { pdf: 'Factura en PDF', xml: 'XML firmado', respuesta: 'Respuesta de Hacienda (XML)' };
const MALO = new Set(['error', 'sin_confirmar']);

export async function enviarPorWhatsapp(c, { titulo = '', repintar } = {}) {
  let prep;
  try { prep = await prepararWhatsapp(c.id); } catch (e) { toast(mensajeAmable(e), 'error', 6000); return; }
  if (!prep?.enviable) { toast(prep?.motivo || 'Este documento no se puede enviar por WhatsApp todavía.', 'error', 6000); return; }

  let enVuelo = false, grupo = null, confirmar = false;
  const campo = h('input.wa-tel', { type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '8888-8888', value: prep.telefono_cliente || '', 'aria-label': 'Número de WhatsApp del cliente' });
  const error = h('div.error-caja', { hidden: true, role: 'alert' });
  const aviso = h('p.tenue.wa-aviso', { hidden: true });
  const lista = h('ul.wa-lista');
  const desde = prep.desde ? h('p.wa-desde', `Sale desde el WhatsApp de ${prep.desde.es_respaldo ? 'gerencia' : 'la empresa'}: ${prep.desde.numero}.`) : null;
  const respaldo = prep.desde?.es_respaldo ? h('div.error-caja.wa-respaldo', 'Este negocio todavía no tiene su línea de WhatsApp activa: el cliente verá el mensaje llegar desde el número de gerencia.') : null;
  const simulado = prep.modo === 'simulado' ? h('p.tenue.wa-aviso', 'Modo de prueba: se arman los archivos y se guarda el registro, pero no se envía nada al cliente.') : prep.modo === 'prueba' ? h('p.tenue.wa-aviso', 'Modo de prueba: solo se envía a los números de prueba.') : null;
  const btnEnviar = h('button.btn.primario', { type: 'button', onclick: () => enviar() }, 'Enviar por WhatsApp');
  const btnReintentar = h('button.btn', { type: 'button', hidden: true, onclick: () => reintentar() }, 'Reintentar lo que falta');
  const btnCerrar = h('button.btn', { type: 'button', onclick: () => m.cerrar() }, 'Cerrar');

  function pintarLista(r) {
    lista.replaceChildren();
    for (const e of r?.envios || []) {
      const txt = e.entrega_texto && !MALO.has(e.estado) ? e.entrega_texto : e.texto;
      lista.append(h('li' + (MALO.has(e.estado) ? '.wa-mal' : ''), h('span', NOMBRE_DOC[e.documento] || e.documento || 'Archivo'), h('span.wa-est', txt), e.error ? h('small', e.error) : null));
    }
    btnReintentar.hidden = !(r?.envios || []).some((e) => e.estado === 'error' || e.estado === 'pendiente');
  }
  function pintar() {
    btnEnviar.disabled = enVuelo; btnReintentar.disabled = enVuelo; campo.disabled = enVuelo;
    btnEnviar.textContent = enVuelo ? 'Enviando…' : confirmar ? 'Enviar de todos modos' : grupo ? 'Enviar otra vez' : 'Enviar por WhatsApp';
  }
  async function enviar() {
    if (enVuelo) return;
    if (!campo.value.trim()) { error.textContent = 'Escriba el número de WhatsApp del cliente.'; error.hidden = false; campo.focus(); return; }
    enVuelo = true; error.hidden = true; aviso.hidden = true; pintar();
    try {
      const r = await enviarWhatsapp(c.id, campo.value.trim(), confirmar);
      confirmar = false; grupo = r.grupo_id; pintarLista(r);
      const malo = (r.envios || []).some((e) => MALO.has(e.estado));
      aviso.textContent = r.simulado ? 'Simulación lista: no se mandó nada al cliente.' : malo ? 'Algo no salió bien. Revise abajo qué archivo falló.' : 'Listo: se mandaron los tres archivos a ' + (r.telefono ? campo.value.trim() : '') + '. Abajo se ve cuándo los recibe.';
      aviso.hidden = false;
      if (repintar) await repintar();
    } catch (e) {
      if (e?.hint === 'confirmar') { confirmar = true; aviso.textContent = mensajeAmable(e) + ' Si quiere enviarlo otra vez, toque «Enviar de todos modos».'; aviso.hidden = false; }
      else { error.textContent = mensajeAmable(e); error.hidden = false; }
    } finally { enVuelo = false; pintar(); }
  }
  async function reintentar() {
    if (enVuelo || !grupo) return;
    enVuelo = true; error.hidden = true; pintar();
    try { pintarLista(await reintentarWhatsapp(grupo)); } catch (e) { error.textContent = mensajeAmable(e); error.hidden = false; }
    finally { enVuelo = false; pintar(); }
  }
  campo.addEventListener('input', () => { confirmar = false; pintar(); });

  const m = modal({ titulo: 'Enviar por WhatsApp', ancho: 520, bloqueo: () => (enVuelo ? 'Espere un momento: se está enviando.' : ''),
    contenido: h('div.wa-factura',
      h('p', titulo || `${c.cliente_snapshot?.nombre ? c.cliente_snapshot.nombre : 'Documento'}`),
      h('label.etq', '¿A qué número de WhatsApp se envía?', campo),
      h('p.tenue', 'Se mandan tres mensajes seguidos: la factura en PDF, el XML firmado y la respuesta de Hacienda.'),
      desde, respaldo, simulado,
      prep.ultimo ? h('p.tenue.wa-aviso', `Se envió a ${prep.ultimo.telefono.replace(/^506/, '')} hace ${prep.ultimo.hace_min} min.`) : null,
      aviso, error, lista) });
  m.el.append(h('div.modal-pie.wa-pie', btnCerrar, btnReintentar, btnEnviar));
  pintar();
  campo.focus();
  // Si ya hubo envíos de este documento, se muestra el último estado
  try { const e = await estadoWhatsapp(c.id); const g = (e?.envios || [])[0]; if (g) { grupo = g.grupo_id; pintarLista(g); } } catch { /* sin estado previo no pasa nada */ }
}

// La caja no tiene el comprobante completo: arma lo mínimo que necesita la ventana.
export const enviarPorWhatsappDeCaja = (comp, opciones = {}) => enviarPorWhatsapp({ id: comp.id, cliente_snapshot: comp.cliente_snapshot || null }, opciones);
