// Envío de la factura por WhatsApp (PDF, XML firmado y respuesta de Hacienda). Todo lo hace la función de borde «facturador-whatsapp»;
// aquí solo se llama y se devuelve lo que ella contesta. La función decide el número desde el que sale y los frenos (duplicado, tope por hora, ambiente de pruebas).
import { funcion } from './api.js';

const llamar = (accion, cuerpo) => funcion('facturador-whatsapp', { accion, ...cuerpo });
// { enviable, motivo, modo, estado_hacienda, xml_listo, respuesta_lista, telefono_cliente, nombre_cliente, desde:{numero,es_respaldo}, ultimo:{telefono,fecha}|null, opciones:{pdf:[...],completo:[...]} }
export const prepararWhatsapp = (comprobanteId) => llamar('preparar', { comprobante_id: comprobanteId });
// confirmar:true solo después de que la persona vio el aviso de «ya se envió hace poco» y eligió enviar de todos modos.
// contenido: 'pdf' (solo el PDF, sale de inmediato) o 'completo' (PDF y los dos XML: el XML firmado sale ya y la respuesta de Hacienda sale sola cuando Hacienda responda).
export const enviarWhatsapp = (comprobanteId, telefono, confirmar = false, contenido = 'pdf') => llamar('enviar', { comprobante_id: comprobanteId, telefono, confirmar: confirmar === true, contenido: contenido === 'completo' ? 'completo' : 'pdf' });
export const reintentarWhatsapp = (grupoId) => llamar('reintentar', { grupo_id: grupoId });
// { envios:[{grupo_id, telefono, desde, envios:[{orden, documento, estado, texto, entrega_texto, error}]}] }
export const estadoWhatsapp = (comprobanteId) => llamar('estado', { comprobante_id: comprobanteId });
