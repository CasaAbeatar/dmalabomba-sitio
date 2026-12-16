// Llaves de Hacienda (Administración, solo administradores): dónde está cada pieza que el sistema necesita para firmar y enviar comprobantes a Hacienda, de qué empresa es y hasta cuándo vale.
// Lee fx_hacienda_mapa. Muestra los NOMBRES de los secretos del servidor (usuario, clave y PIN de Hacienda), nunca sus valores: esos no se pueden leer desde aquí.
// El código de acceso de cada empresa se puede ver y cambiar con el PIN del panel; al cambiarlo, el anterior deja de servir y no se guarda. Todo queda en la bitácora de abajo.
import { h, esqueleto, bloqueError, textoDeError, toast, fechaHora, fechaCorta, modal, conBoton } from './util.js';
import { hacienda, normalizarMapa } from './api_hacienda.js';
import { haceCuanto } from './api_respaldos.js';
import { cargarHoja } from './ui_hojas.js';

const AMB = { sandbox: 'Pruebas (sandbox)', produccion: 'Producción' };
const ACCION = { ver: 'Se mostró', reemplazar: 'Se reemplazó' };
const PIEZA = { codigo_acceso: 'Código de acceso' };
const DIAS_AVISO = 60;

const diasHasta = (f) => (f ? Math.floor((new Date(f).getTime() - Date.now()) / 86400000) : null);

function estadoLlave(l) {
  if (!l || !l.archivo) return { clase: 'mal', chip: 'Sin llave', texto: 'No hay una llave registrada para este ambiente.' };
  const d = diasHasta(l.hasta);
  if (!l.almacen) return { clase: 'mal', chip: 'Falta el archivo', texto: 'La llave está registrada pero el archivo no está en el almacén privado.' };
  if (d == null) return { clase: 'ok', chip: 'Guardada', texto: 'El archivo está en el almacén privado. No se pudo leer hasta cuándo vale.' };
  if (d < 0) return { clase: 'mal', chip: 'Vencida', texto: 'Venció el ' + fechaCorta(l.hasta) + '. Hay que pedir una nueva en Hacienda.' };
  if (d <= DIAS_AVISO) return { clase: 'aviso', chip: 'Por vencer', texto: 'Vence el ' + fechaCorta(l.hasta) + ' (en ' + d + (d === 1 ? ' día' : ' días') + ').' };
  return { clase: 'ok', chip: 'Vigente', texto: 'Vale hasta el ' + fechaCorta(l.hasta) + '.' };
}

function filaSecreto(rotulo, nombre) {
  return h('div.hac-sec', h('span.hac-sec-r', rotulo), h('code.hac-sec-n', nombre || '—'));
}

export default {
  id: 'hacienda',
  titulo: 'Llaves de Hacienda',
  async mount(root, app) {
    await cargarHoja('hacienda.css');
    if (!app.admin) {
      root.append(h('div.vacio', h('p', 'Esta pantalla es solo para administradores.'), h('button.btn', { type: 'button', onclick: () => app.ir('inicio') }, 'Volver al inicio')));
      return;
    }
    const cuerpo = h('div.hac-cuerpo');
    let nCarga = 0, vivo = true;

    async function cargar() {
      const mi = ++nCarga;
      if (!cuerpo.children.length || cuerpo.querySelector('.bloque-error')) cuerpo.replaceChildren(esqueleto(3, 'Buscando las llaves…'));
      let r;
      try { r = normalizarMapa(await hacienda.mapa()); } catch (e) {
        if (!vivo || mi !== nCarga) return;
        cuerpo.replaceChildren(bloqueError({ titulo: 'No se pudieron leer las llaves', mensaje: textoDeError(e), alReintentar: () => cargar() }));
        return;
      }
      if (!vivo || mi !== nCarga) return;
      if (!r) { cuerpo.replaceChildren(bloqueError({ titulo: 'No hay información de las llaves', mensaje: 'El sistema no devolvió la lista. Intente de nuevo en un momento.', alReintentar: () => cargar() })); return; }
      if (!r.length) { cuerpo.replaceChildren(h('div.vacio', h('p', 'No hay empresas emisoras configuradas.'))); return; }
      cuerpo.replaceChildren(...r.map(tarjetaEmpresa));
    }

    // Pide el PIN del panel en una ventana y devuelve el texto o null
    function pedirPin(titulo, nota) {
      return new Promise((ok) => {
        let hecho = false;
        const pin = h('input.campo', { type: 'password', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'PIN del panel' });
        const fin = (v, c) => { hecho = true; c?.(); ok(v); };
        const m = modal({ titulo, ancho: 420, alCerrar: () => { if (!hecho) ok(null); },
          contenido: h('label.etq', 'PIN del panel', pin, h('small', nota)),
          botones: [{ texto: 'Cancelar', clase: 'suave', onclick: (c) => fin(null, c) }, { texto: 'Continuar', clase: 'primario', onclick: (c) => fin(pin.value.trim() || null, c) }] });
        pin.addEventListener('keydown', (e) => { if (e.key === 'Enter') fin(pin.value.trim() || null, m.cerrar); });
        pin.focus();
      });
    }

    async function verCodigo(e, btn) {
      const pin = await pedirPin('Ver el código de acceso de ' + e.nombre, 'Se anota en la bitácora que usted lo vio.');
      if (!pin || !vivo) return;
      await conBoton(btn, async () => {
        const codigo = await hacienda.verCodigo(e.id, pin);
        modal({ titulo: 'Código de acceso de ' + e.nombre, ancho: 420,
          contenido: h('div', h('p.tenue-linea', 'Así lo escribe la persona en la pantalla de entrada. Ciérrelo cuando termine.'), h('p.hac-codigo', String(codigo || ''))),
          botones: [{ texto: 'Cerrar', clase: 'primario', onclick: (c) => c() }] });
        await cargar();
      });
    }

    function cambiarCodigo(e, btn) {
      const err = h('div.error-caja', { hidden: true, role: 'alert' });
      const nuevo = h('input.campo', { type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, maxlength: 12, 'aria-label': 'código nuevo' });
      const pin = h('input.campo', { type: 'password', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'PIN del panel' });
      const mostrar = (msg, el) => { err.textContent = msg; err.hidden = !msg; el?.focus(); };
      const m = modal({ titulo: 'Cambiar el código de ' + e.nombre, ancho: 440,
        contenido: h('div.hac-form', err,
          h('label.etq', 'Código nuevo', nuevo, h('small', 'De 4 a 12 letras o números, sin espacios ni tildes. El código actual deja de servir en el momento y no se guarda.')),
          h('label.etq', 'PIN del panel', pin)),
        botones: [{ texto: 'Cancelar', clase: 'suave', onclick: (c) => c() }, { texto: 'Cambiar el código', clase: 'peligro', onclick: async (c) => {
          mostrar('');
          const n = nuevo.value.replace(/\s/g, '').toLowerCase();
          if (!/^[a-z0-9]{4,12}$/.test(n)) return mostrar('El código debe tener de 4 a 12 letras o números, sin espacios ni tildes.', nuevo);
          if (!pin.value.trim()) return mostrar('Escriba el PIN del panel.', pin);
          const b = m.el.querySelector('.modal-pie .peligro');
          await conBoton(b, async () => {
            try { await hacienda.cambiarCodigo(e.id, n, pin.value.trim()); } catch (x) { mostrar(textoDeError(x)); return; }
            toast('Código cambiado. Las personas de ' + e.nombre + ' entrarán con el nuevo.');
            c(); await cargar();
          });
        } }] });
      nuevo.focus();
    }

    function bloqueAmbiente(a) {
      const est = estadoLlave(a.llave);
      return h('div.hac-amb',
        h('div.hac-amb-cab', h('strong', AMB[a.ambiente] || a.ambiente), h('span.chip.' + est.clase, est.chip)),
        h('p.hac-amb-t', est.texto),
        a.llave && a.llave.archivo ? h('p.tenue-linea', 'Llave: ' + a.llave.archivo.split('/').pop() + (a.llave.desde ? ' · desde ' + fechaCorta(a.llave.desde) : '') + (a.llave.revisada ? ' · revisada ' + haceCuanto(a.llave.revisada) : '')) : null,
        h('div.hac-secs', filaSecreto('Usuario de Hacienda', a.usuario), filaSecreto('Clave de Hacienda', a.clave), filaSecreto('PIN de la llave', a.pin)));
    }

    function tarjetaEmpresa(e) {
      const bVer = h('button.btn', { type: 'button', onclick: (ev) => verCodigo(e, ev.currentTarget) }, 'Ver el código');
      const bCambiar = h('button.btn', { type: 'button', onclick: (ev) => cambiarCodigo(e, ev.currentTarget) }, 'Cambiar el código');
      return h('section.panel.hac-emp',
        h('div.hac-emp-cab',
          h('h2', e.nombre || e.codigo),
          h('span.chip.' + (e.emision ? 'ok' : 'espera'), (AMB[e.ambiente] || e.ambiente || 'Sin ambiente') + (e.emision ? ' · emitiendo' : ' · emisión apagada'))),
        h('p.tenue-linea', 'Cédula ' + (e.cedula || '—')),
        h('div.hac-ambs', ...e.ambientes.map(bloqueAmbiente)),
        h('div.hac-acc',
          h('div', h('strong', 'Código de acceso'),
            h('p.tenue-linea', e.acceso ? 'Puesto (' + e.acceso.largo + ' caracteres)' + (e.acceso.desde ? ' desde ' + fechaCorta(e.acceso.desde) : '') + '. Lo escriben las personas para entrar a esta empresa.' : 'Esta empresa no tiene código de acceso.')),
          e.acceso ? h('div.hac-btns', bVer, bCambiar) : null),
        e.eventos.length ? h('details.hac-bit', h('summary', 'Bitácora de cambios (' + e.eventos.length + ')'),
          h('ul', ...e.eventos.map((v) => h('li', h('span.hac-bit-f', fechaHora(v.cuando)), ' ', (ACCION[v.accion] || v.accion) + ' · ' + (PIEZA[v.pieza] || v.pieza) + ' · ' + v.quien + (v.huella ? ' · huella ' + v.huella : ''))))) : null);
    }

    root.append(h('div.hac',
      h('div.hac-cab', h('p', 'Aquí se ve si la llave de cada empresa está guardada y hasta cuándo vale. Los valores secretos (usuario, clave y PIN de Hacienda) viven en el servidor y no se muestran; abajo aparece solo cómo se llaman.'),
        h('button.btn', { type: 'button', onclick: () => cargar() }, 'Actualizar')),
      cuerpo));
    await cargar();
    return () => { vivo = false; };
  },
};
