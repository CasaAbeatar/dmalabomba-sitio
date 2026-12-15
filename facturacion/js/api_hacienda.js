// Acceso a datos de las llaves de Hacienda (solo administradores). Todo pasa por funciones fx_* con el rpc() de api.js, que no se toca.
// fx_hacienda_mapa(): por empresa emisora, la llave .p12 de cada ambiente (archivo, vigencia, si está en el almacén), los NOMBRES de los secretos del servidor
// (usuario, clave y PIN de Hacienda; sus valores no se pueden leer desde la base) y el código de acceso (solo si existe y su largo, nunca el texto).
// fx_codigo_empresa_ver y fx_codigo_empresa_cambiar piden el PIN del panel y dejan huella en la bitácora; no se guarda ningún valor anterior.
import { rpc } from './api.js';

export const hacienda = {
  mapa: () => rpc('fx_hacienda_mapa'),
  verCodigo: (sociedad, pin) => rpc('fx_codigo_empresa_ver', { p_sociedad: sociedad, p_pin: pin }),
  cambiarCodigo: (sociedad, nuevo, pin) => rpc('fx_codigo_empresa_cambiar', { p_sociedad: sociedad, p_nuevo: nuevo, p_pin: pin }),
};

const t = (x) => (x == null ? '' : String(x));
const f = (x) => { if (!x) return null; const d = new Date(x); return Number.isNaN(d.getTime()) ? null : x; };

// Deja la respuesta en una forma segura para pintar. null si no viene lo esperado.
export function normalizarMapa(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r) || !Array.isArray(r.empresas)) return null;
  return r.empresas.filter((e) => e && typeof e === 'object' && e.id).map((e) => ({
    id: t(e.id), codigo: t(e.codigo), nombre: t(e.nombre), cedula: t(e.cedula), ambiente: t(e.ambiente), emision: e.emision_habilitada === true,
    acceso: e.codigo_acceso && typeof e.codigo_acceso === 'object' ? { largo: Math.max(0, Math.floor(Number(e.codigo_acceso.largo)) || 0), desde: f(e.codigo_acceso.desde) } : null,
    ambientes: (Array.isArray(e.ambientes) ? e.ambientes : []).filter((a) => a && typeof a === 'object').map((a) => ({
      ambiente: t(a.ambiente), pin: t(a.pin_secreto), usuario: t(a.usuario_secreto), clave: t(a.clave_secreto),
      llave: a.llave && typeof a.llave === 'object' ? { archivo: t(a.llave.archivo), desde: f(a.llave.desde), hasta: f(a.llave.hasta), revisada: f(a.llave.revisada_en), almacen: a.llave.en_almacen === true } : null,
    })),
    eventos: (Array.isArray(e.eventos) ? e.eventos : []).filter((v) => v && typeof v === 'object').map((v) => ({
      cuando: f(v.cuando), quien: t(v.quien), pieza: t(v.pieza), accion: t(v.accion), huella: t(v.huella), detalle: t(v.detalle),
    })),
  }));
}
