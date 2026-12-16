// Envío de la factura por WhatsApp (PDF, XML firmado y respuesta de Hacienda). Todo lo hace la función de borde «facturador-whatsapp»;
// aquí solo se llama y se devuelve lo que ella contesta. La función decide el número desde el que sale y los frenos (duplicado, tope por hora, ambiente de pruebas).
import { funcion } from './api.js';

const llamar = (accion, cuerpo) => funcion('facturador-whatsapp', { accion, ...cuerpo });
// { enviable, motivo, modo, telefono_cliente, nombre_cliente, desde:{numero,es_respaldo}, ultimo:{telefono,hace_min}|null, archivos:[...] }
export const prepararWhatsapp = (comprobanteId) => llamar('preparar', { comprobante_id: comprobanteId });
// confirmar:true solo después de que la persona vio el aviso de «ya se envió hace poco» y eligió enviar de todos modos.
export const enviarWhatsapp = (comprobanteId, telefono, confirmar = false) => llamar('enviar', { comprobante_id: comprobanteId, telefono, confirmar: confirmar === true });
export const reintentarWhatsapp = (grupoId) => llamar('reintentar', { grupo_id: grupoId });
// { envios:[{grupo_id, telefono, desde, envios:[{orden, documento, estado, texto, entrega_texto, error}]}] }
export const estadoWhatsapp = (comprobanteId) => llamar('estado', { comprobante_id: comprobanteId });
