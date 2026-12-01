// Datos INVENTADOS para el arnés de administración (nada real: ni cédulas, ni proveedores, ni montos de negocio).
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
const ahora = new Date().toISOString();
const soc = (id, codigo, nombre) => ({ id, codigo, codigo_acceso: codigo, nombre, nombre_comercial: nombre, cedula: '3102000000', ambiente: 'sandbox', correo: 'prueba@ejemplo.invalid', telefono: '22220000', provincia: 'Heredia', canton: 'Sarapiquí', distrito: 'Horquetas', otras_senas: 'Dato de prueba', puede_emitir: codigo === 'pollos', terminales: [{ sucursal: '001', terminal: '00001', nombre: 'Caja 1' }], turno: null });
export const contexto = { usuario: 'prueba', nombre: 'Administrador de prueba', admin: true, debe_cambiar_pin: false, empresa_sesion: 'soc-pollos', sociedades: [soc('soc-pollos', 'pollos', 'Pollos La Bomba'), soc('soc-soda', 'soda', 'Soda La Bomba')] };

const cats = ['Gaseosas', 'Carnes y aves frescas', 'Lácteos y quesos', 'Abarrotes', 'Aceites y grasas', 'Frutas y verduras'];
const lotes = Array.from({ length: 18 }, (_, i) => ({ id: 'lote-' + i, articulo: ['Coca-Cola 600 mL', 'Pechuga de pollo', 'Queso crema', 'Arroz 1 kg', 'Aceite 3 L', 'Tomate'][i % 6] + ' ' + (i + 1), categoria: cats[i % 6], ubicacion: i % 3 ? 'LOCAL_SODA' : 'BODEGA_CENTRAL', cantidad: 10 + i * 3, cantidad_inicial: 40, vence_en: i % 4 ? null : hoy, unidad: 'unidad', costo_unitario: 450 + i * 37 }));
const porRecibir = Array.from({ length: 9 }, (_, i) => ({ clave: String(i + 1).repeat(50).slice(0, 50), emisor_nombre: 'Proveedor de prueba ' + (i % 3 + 1), fecha: hoy, total: 25000 + i * 4100, lineas: 3 + (i % 4), pendientes: 2 + (i % 3), nota: i === 2 ? 'Nota del proveedor por revisar' : null }));
const usuarios = [{ id: 'u1', usuario: 'prueba', nombre: 'Administrador de prueba', admin: true, activo: true, ultimo_ingreso: ahora }, { id: 'u2', usuario: 'cajera', nombre: 'Cajera de prueba', admin: false, activo: true, ultimo_ingreso: ahora }, { id: 'u3', usuario: 'zzantiguo', nombre: 'Usuario suspendido', admin: false, activo: false, ultimo_ingreso: null }];
const respaldos = { ok: true, problemas: 0, items: [{ nombre: 'Base de datos diaria', estado: 'ok', ultima: ahora, detalle: 'Copia completa' }, { nombre: 'Copia a OneDrive', estado: 'ok', ultima: ahora, detalle: 'Archivos y Libro' }, { nombre: 'Copia secundaria', estado: 'atencion', ultima: ahora, detalle: 'Probar restauración' }] };

export function responder(nombre, args) {
  const ok = (cuerpo) => ({ estado: 200, cuerpo });
  switch (nombre) {
    case 'fx_contexto': return ok(contexto);
    case 'fx_usuarios': return ok(usuarios);
    case 'fx_alertas': return ok({ pendientes: [], total: 0 });
    case 'fx_inv_alertas_resumen': return ok({ vencidos: 2, por_recibir: 9, vencen_pronto: 3, bajo_minimo: 4, urgente: true });
    case 'fx_catalogo': return ok({ cajones: [{ id: 'c1', codigo: '01', nombre: 'Pollo', orden: 1, activo: true }, { id: 'c2', codigo: '02', nombre: 'Bebidas', orden: 2, activo: true }], productos: [{ id: 'p1', codigo: '010100', nombre: 'Pollo frito 2 piezas', precio_final: 3200, tarifa_iva: 13, cajon_id: 'c1', activo: true, cabys: '2111100000000' }, { id: 'p2', codigo: '020100', nombre: 'Gaseosa 600 mL', precio_final: 1200, tarifa_iva: 13, cajon_id: 'c2', activo: true, cabys: '2202100000000' }] });
    case 'fx_inv_lotes': case 'fx_inv_existencias': return ok(lotes);
    case 'fx_inv_por_recibir': case 'fx_inv_recibir_lista': return ok(porRecibir);
    case 'fx_respaldos_estado': case 'fx_respaldo_estado': return ok(respaldos);
    default: return { estado: 200, cuerpo: [] };
  }
}
