// Impresión directa ESC/POS para la impresora térmica de la caja (AON PR-255, papel de 80 mm con 72 mm útiles).
//
// POR QUÉ EXISTE: la impresión del navegador (Chrome + controlador de Windows) centra el tiquete dentro de una hoja de 297 mm y deja
// unos 40 mm en blanco arriba y abajo (medido el 4 dic 2026). Mandando los bytes ESC/POS directo a la cola de Windows, la impresora imprime desde
// la primera línea y corta justo después de la última (GS V 66: avanza el papel hasta la cuchilla y hace el corte parcial). El largo es el del contenido.
//
// CÓMO FUNCIONA: no redibuja los tiquetes. Recorre el MISMO documento que se iba a imprimir (los nodos de imprimir.js e imprimir_caja.js, ya con su CSS en el
// marco oculto), lee el estilo calculado de cada línea (alineación, negrita, tamaño, filas con importe a la derecha, rayas, logo) y lo convierte a
// ESC/POS. Así un cambio en el diseño del tiquete se imprime igual por las dos vías.
//
// AGENTE LOCAL: los bytes se envían por HTTP a 127.0.0.1:8766 (servidor del kit en la PC de caja, solo esa computadora). El agente los escribe en la cola de
// Windows en modo RAW y, si se pide, manda el pulso que abre la caja de dinero. Si el agente no responde, el llamador cae a la impresión del navegador.
//
// Texto: página de códigos CP858 (tildes, ñ, ¡ ¿). El colón (₡) no existe en CP858: se omite en las líneas (el tiquete ya dice «Moneda: Colón (CRC)»).

export const AGENTE_URL = 'http://127.0.0.1:8766';

const ESC = 0x1b, GS = 0x1d, LF = 0x0a;

/* ------------------------------------------------------------------ codificación CP858 */

const CP858_ALTA = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈ€ÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';
const MAPA = new Map();
for (let i = 0; i < CP858_ALTA.length; i++) if (!MAPA.has(CP858_ALTA[i])) MAPA.set(CP858_ALTA[i], 0x80 + i);

const REEMPLAZOS = {
  '₡': '', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ',
  '–': '-', '—': '-', '“': '"', '”': '"', '‘': "'", '’': "'", '…': '...', '№': 'N.', '•': '*', '×': 'x',
};

/**
 * Deja el texto como lo imprimirá la impresora: acentos compuestos juntos (NFC: «José» pegado desde un iPhone o un Mac trae la tilde suelta), sin caracteres de ancho cero,
 * con los reemplazos de arriba y cada carácter fuera del plano básico (emoji) reducido a un solo «?». Se usa para IMPRIMIR y para MEDIR el ancho, así lo medido es lo impreso.
 */
export function sanear(texto) {
  let t = String(texto ?? '').normalize('NFC').replace(/[\u200B-\u200D\u2060\uFEFF\uFE0F]/g, '');
  t = Array.from(t, (ch) => (ch in REEMPLAZOS ? REEMPLAZOS[ch] : ch)).join('');
  return t.replace(/[\u{10000}-\u{10FFFF}]/gu, '?');
}

/** Texto → bytes CP858. Lo que no existe en la página de códigos pierde su tilde o pasa a «?». */
export function aBytes(texto) {
  const sal = [];
  for (const c of sanear(texto)) {
    const cp = c.codePointAt(0);
    if (cp >= 0x20 && cp < 0x7f) { sal.push(cp); continue; }
    if (MAPA.has(c)) { sal.push(MAPA.get(c)); continue; }
    const base = c.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (base !== c && base.length && base.charCodeAt(0) < 0x7f) { sal.push(base.charCodeAt(0)); continue; }
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d) { sal.push(0x20); continue; }
    sal.push(0x3f);
  }
  return sal;
}

/* ------------------------------------------------------------------ constructor de bytes */

class Cinta {
  constructor() { this.b = []; }
  crudo(...x) { for (const v of x) { if (Array.isArray(v) || v instanceof Uint8Array) { for (let i = 0; i < v.length; i++) this.b.push(v[i]); } else this.b.push(v); } return this; }
  texto(t) { const a = aBytes(t); for (let i = 0; i < a.length; i++) this.b.push(a[i]); return this; }
  salto() { this.b.push(LF); return this; }
  bytes() { return Uint8Array.from(this.b); }
}

/* ------------------------------------------------------------------ formato de líneas */

// Columnas por tamaño: Fuente A = 12 puntos de ancho, Fuente B = 9 puntos; doble ancho = la mitad de columnas.
const colsDe = (puntos, modo) => (modo === 'doble' ? Math.floor(puntos / 24) : modo === 'chica' ? Math.floor(puntos / 9) : Math.floor(puntos / 12));

function envolver(texto, cols) {
  const salida = [];
  for (const parrafo of String(texto).split('\n')) {
    let linea = '';
    for (let palabra of parrafo.split(' ')) {
      if (palabra === '' && !linea) continue;
      while (palabra.length > cols) { // palabra más larga que la línea (clave numérica, correos): se parte
        if (linea) { salida.push(linea); linea = ''; }
        salida.push(palabra.slice(0, cols)); palabra = palabra.slice(cols);
      }
      if (!linea) linea = palabra;
      else if ((linea + ' ' + palabra).length <= cols) linea += ' ' + palabra;
      else { salida.push(linea); linea = palabra; }
    }
    salida.push(linea);
  }
  return salida;
}

// El texto ya viene normalizado (sin ₡) para medir el ancho real que va a ocupar.
const limpio = (t) => sanear(t);

function lineaIzqDer(izq, der, cols) {
  izq = limpio(izq).trim(); der = limpio(der).trim();
  const res = [];
  if (!der) return envolver(izq, cols);
  const libre = cols - der.length - 1, espacio = Math.max(1, libre);
  // Valor largo (p. ej. «Referencia» con el nombre de un cliente): si no cabe junto al rótulo, el rótulo va solo en su línea y el valor
  // debajo, alineado a la derecha (antes el rótulo quedaba sin ancho y salía letra por letra). 4 dic 2026.
  if (izq.length + 1 + der.length > cols && libre < Math.min(izq.length, 14)) {
    return [...envolver(izq, cols), ...envolver(der, cols).map((x) => ' '.repeat(Math.max(0, cols - x.length)) + x)];
  }
  const partes = envolver(izq, espacio);
  for (let i = 0; i < partes.length; i++) {
    if (i === partes.length - 1) res.push(partes[i] + ' '.repeat(Math.max(1, cols - partes[i].length - der.length)) + der);
    else res.push(partes[i]);
  }
  return res;
}

function alinear(linea, cols, alin) {
  const n = Math.max(0, cols - linea.length);
  if (alin === 'center') return ' '.repeat(Math.floor(n / 2)) + linea;
  if (alin === 'right' || alin === 'end') return ' '.repeat(n) + linea;
  return linea;
}

/* ------------------------------------------------------------------ imágenes (logo, regla de prueba) */

// Mapa de bits en blanco y negro con difuminado Floyd-Steinberg. gris: Float32Array w*h (0 negro, 255 blanco).
function difuminar(gris, w, h) {
  const g = gris;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, v = g[i], n = v < 128 ? 0 : 255, e = v - n;
    g[i] = n;
    if (x + 1 < w) g[i + 1] += e * 7 / 16;
    if (y + 1 < h) {
      if (x > 0) g[i + w - 1] += e * 3 / 16;
      g[i + w] += e * 5 / 16;
      if (x + 1 < w) g[i + w + 1] += e / 16;
    }
  }
  return g;
}

// GS v 0: imagen de w×h puntos (w múltiplo de 8). negro[i] = 1 si el punto va impreso.
function rasterGsV0(negro, w, h) {
  const ancho = Math.ceil(w / 8), out = [GS, 0x76, 0x30, 0x00, ancho & 255, ancho >> 8, h & 255, h >> 8];
  for (let y = 0; y < h; y++) for (let bx = 0; bx < ancho; bx++) {
    let v = 0;
    for (let k = 0; k < 8; k++) { const x = bx * 8 + k; if (x < w && negro[y * w + x]) v |= 0x80 >> k; }
    out.push(v);
  }
  return out;
}

const AVANCE_EXTRA_LOGO = 36; // puntos de papel (8 por mm) que se avanzan tras el logo; antes salía pegado al nombre de la razón social
function rasterDeImagen(img, puntos, altoMm) {
  const doc = img.ownerDocument;
  const rel = (img.naturalWidth && img.naturalHeight) ? img.naturalWidth / img.naturalHeight : (img.getBoundingClientRect().width / Math.max(1, img.getBoundingClientRect().height)) || 1;
  const h = Math.max(8, Math.round((altoMm || 18) * 8)); // 8 puntos por mm (203 ppp)
  let w = Math.round(h * rel);
  if (w > puntos) w = puntos;
  const hh = Math.round(w / rel);
  const ancho = Math.ceil(w / 8) * 8; // múltiplo de 8
  const lienzo = doc.createElement('canvas'); lienzo.width = ancho; lienzo.height = hh;
  const c = lienzo.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#fff'; c.fillRect(0, 0, ancho, hh); c.imageSmoothingQuality = 'high';
  c.drawImage(img, Math.floor((ancho - w) / 2), 0, w, hh);
  const d = c.getImageData(0, 0, ancho, hh).data;
  const gris = new Float32Array(ancho * hh);
  for (let i = 0; i < gris.length; i++) {
    const a = d[i * 4 + 3] / 255, lum = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    const mezcla = lum * a + 255 * (1 - a); // transparente = blanco
    gris[i] = Math.max(0, Math.min(255, (mezcla - 128) * 1.8 + 128)); // mismo contraste que el CSS del tiquete
  }
  difuminar(gris, ancho, hh);
  const negro = new Uint8Array(ancho * hh);
  for (let i = 0; i < negro.length; i++) negro[i] = gris[i] < 128 ? 1 : 0;
  return { bytes: rasterGsV0(negro, ancho, hh), alto: hh };
}

// Regla de calibración: marcas cada milímetro (8 puntos), más largas cada 5 mm y cada 10 mm. Debe medir exactamente 72 mm de borde a borde.
function rasterRegla(puntos) {
  const h = 36, w = Math.ceil(puntos / 8) * 8, negro = new Uint8Array(w * h);
  const poner = (x, y) => { if (x >= 0 && x < puntos && y >= 0 && y < h) negro[y * w + x] = 1; };
  for (let x = 0; x < puntos; x++) { poner(x, h - 1); poner(x, h - 2); }                    // línea base
  for (let mm = 0; mm * 8 <= puntos - 1; mm++) {
    const x = mm * 8, alto = mm % 10 === 0 ? 30 : mm % 5 === 0 ? 20 : 10;
    for (let y = h - alto; y < h; y++) { poner(x, y); if (mm % 10 === 0) poner(x + 1, y); }
  }
  for (let y = 0; y < h; y++) { poner(puntos - 1, y); poner(puntos - 2, y); }               // borde derecho
  return { bytes: rasterGsV0(negro, w, h), alto: h };
}

function rasterBordeABorde(puntos) {
  const h = 24, w = Math.ceil(puntos / 8) * 8, negro = new Uint8Array(w * h);
  for (let x = 0; x < puntos; x++) { negro[11 * w + x] = 1; negro[12 * w + x] = 1; }
  for (let y = 0; y < h; y++) { for (const x of [0, 1, puntos - 2, puntos - 1]) negro[y * w + x] = 1; }
  return { bytes: rasterGsV0(negro, w, h), alto: h };
}

/* ------------------------------------------------------------------ recorrido del documento */

const BLOQUE = new Set(['block', 'flex', 'grid', 'list-item', 'table', 'flow-root']);
// Un píxel CSS (1/96") = 25,4/96 mm = 2,117 puntos de la impresora. Los márgenes del diseño están pensados para la hoja del navegador; en rollo se usa poco más de la mitad
// (decisión de Emil: «nunca más papel de más»). Las líneas de texto y el logo no se tocan.
const PX_A_PUNTOS = 8 * 25.4 / 96 * 0.55;

function estiloDe(el) {
  const v = el.ownerDocument.defaultView, cs = v.getComputedStyle(el);
  const fs = parseFloat(cs.fontSize) || 12;
  const fondo = (cs.backgroundColor.match(/\d+(\.\d+)?/g) || []).map(Number);
  const oscuro = fondo.length >= 3 && (fondo[3] === undefined || fondo[3] > 0.5) && (0.299 * fondo[0] + 0.587 * fondo[1] + 0.114 * fondo[2]) < 90;
  return {
    cs, fs,
    modo: fs >= 16 ? 'doble' : fs <= 10.2 ? 'chica' : 'normal',
    negrita: parseInt(cs.fontWeight, 10) >= 600 || cs.fontWeight === 'bold',
    mayus: cs.textTransform === 'uppercase',
    alin: cs.textAlign === 'center' ? 'center' : (cs.textAlign === 'right' || cs.textAlign === 'end') ? 'right' : 'left',
    oscuro,
    margenSup: (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.paddingTop) || 0),
    margenInf: (parseFloat(cs.marginBottom) || 0) + (parseFloat(cs.paddingBottom) || 0),
    bordeSup: parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' ? cs.borderTopStyle : null,
    bordeInf: parseFloat(cs.borderBottomWidth) > 0 && cs.borderBottomStyle !== 'none' ? cs.borderBottomStyle : null,
  };
}

function textoDe(el, mayus) {
  let t = '';
  const rec = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) t += c.nodeValue.replace(/[ \t\r\n]+/g, ' ');
      else if (c.nodeType === 1) { if (c.tagName === 'BR') t += '\n'; else rec(c); }
    }
  };
  rec(el);
  t = t.split('\n').map((s) => s.trim()).join('\n').replace(/^\n+|\n+$/g, '');
  return mayus ? t.toUpperCase() : t;
}

class Ticket {
  constructor(opc) {
    this.opc = opc; this.c = new Cinta(); this.puntos = opc.puntos;
    this.margenPend = 0; this.huboContenido = false; this.ultimaRaya = false;
  }
  avanzar(px) { // margen entre bloques: se toma el mayor (como los márgenes de CSS) y se avanza el papel en puntos
    this.margenPend = Math.max(this.margenPend, px);
  }
  vaciarMargen() {
    if (!this.huboContenido) { this.margenPend = 0; return; } // nada de papel en blanco arriba de la primera línea
    let p = Math.round(this.margenPend * PX_A_PUNTOS);
    this.margenPend = 0;
    while (p > 0) { const n = Math.min(255, p); this.c.crudo(ESC, 0x4a, n); p -= n; }
  }
  modo(st) {
    const f = st.modo === 'chica' ? 1 : 0;
    this.c.crudo(ESC, 0x4d, f);                                  // fuente A o B
    this.c.crudo(ESC, 0x45, st.negrita ? 1 : 0);                 // negrita
    this.c.crudo(GS, 0x21, st.modo === 'doble' ? 0x11 : 0x00);   // tamaño
    this.c.crudo(GS, 0x42, st.oscuro ? 1 : 0);                   // fondo negro, letra blanca
  }
  restablecer() { this.c.crudo(ESC, 0x4d, 0, ESC, 0x45, 0, GS, 0x21, 0, GS, 0x42, 0); }
  raya(estilo) {
    const cols = colsDe(this.puntos, 'normal');
    if (this.ultimaRaya) { this.margenPend = 0; return; } // dos rayas seguidas (borde de un recuadro y raya siguiente): solo la primera
    this.vaciarMargen();
    this.c.crudo(ESC, 0x4d, 0, ESC, 0x45, 0, GS, 0x21, 0);
    this.c.texto((estilo === 'dashed' || estilo === 'dotted' ? '-' : '=').repeat(cols)).salto();
    this.huboContenido = true; this.ultimaRaya = true;
  }
  lineas(lista, st) {
    if (!lista.length) return;
    this.ultimaRaya = false;
    this.vaciarMargen();
    this.modo(st);
    for (const l of lista) this.c.texto(l).salto();
    this.restablecer();
    this.huboContenido = true;
  }
  hoja(el) {
    if (el.nodeType !== 1) return;
    if (el.hidden) return;
    const v = el.ownerDocument.defaultView, cs = v.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const cl = el.classList;

    if (el.tagName === 'IMG' || cl.contains('regla') || cl.contains('regla-nums') || cl.contains('borde-borde')) this.ultimaRaya = false;

    if (el.tagName === 'IMG') {
      const mmAlto = el.getBoundingClientRect().height * 25.4 / 96 || 18;
      if (!el.complete || !el.naturalWidth) return; // sin cargar o rota: el tiquete sale sin logo, no se cae
      const st = estiloDe(el);
      this.avanzar(st.margenSup);
      this.vaciarMargen();
      this.c.crudo(ESC, 0x61, 1);                                // centrado
      let r = null;
      try { r = rasterDeImagen(el, this.puntos, mmAlto); } catch (e) { console.warn('[escpos] no se pudo convertir el logo:', e && e.message); }
      if (r) this.c.crudo(r.bytes);
      if (r) this.c.crudo(ESC, 0x4a, AVANCE_EXTRA_LOGO);          // la impresora real se queda corta tras el raster: 36 puntos (4,5 mm) elegidos con las pruebas de Emil, 4 dic 2026
      this.c.crudo(ESC, 0x61, 0);
      this.huboContenido = true;
      this.avanzar(parseFloat(cs.marginBottom) || 0);
      return;
    }
    if (cl.contains('regla')) { this.vaciarMargen(); this.c.crudo(rasterRegla(this.puntos).bytes); this.huboContenido = true; return; }
    if (cl.contains('regla-nums')) {
      this.vaciarMargen();
      this.c.crudo(ESC, 0x4d, 1);
      [...el.children].forEach((s, i) => { const x = i * 80 + 3; this.c.crudo(ESC, 0x24, x & 255, x >> 8).texto(textoDe(s)); });
      this.c.salto().crudo(ESC, 0x4d, 0);
      this.huboContenido = true; return;
    }
    if (cl.contains('borde-borde')) { this.vaciarMargen(); this.c.crudo(rasterBordeABorde(this.puntos).bytes); this.huboContenido = true; return; }
    if (cl.contains('avance')) return;                           // el avance lo hace el corte

    const hijosBloque = [...el.children].filter((x) => x.tagName === 'IMG' || BLOQUE.has(x.ownerDocument.defaultView.getComputedStyle(x).display));
    const st = estiloDe(el);
    const flex = cs.display.includes('flex') && el.children.length >= 2 && !hijosBloque.some((x) => x.tagName === 'IMG');
    const esHoja = flex ? !hijosBloque.some((x) => x.children.length && [...x.children].some((y) => BLOQUE.has(y.ownerDocument.defaultView.getComputedStyle(y).display))) : hijosBloque.length === 0;

    if (!esHoja) {
      this.avanzar(st.margenSup);
      if (st.bordeSup) this.raya(st.bordeSup);
      for (const n of el.childNodes) {
        if (n.nodeType === 3 && n.nodeValue.trim()) this.lineas(envolver(limpio(n.nodeValue.trim()), colsDe(this.puntos, st.modo)).map((x) => alinear(x, colsDe(this.puntos, st.modo), st.alin)), st);
        else this.hoja(n);
      }
      if (st.bordeInf) this.raya(st.bordeInf);
      this.avanzar(st.margenInf);
      return;
    }

    this.avanzar(st.margenSup);
    const cols = colsDe(this.puntos, st.modo);
    let lista;
    if (flex) {
      const hijos = [...el.children];
      const izq = textoDe(hijos[0], st.mayus), der = textoDe(hijos[hijos.length - 1], st.mayus);
      const medio = hijos.slice(1, -1).map((x) => textoDe(x, st.mayus)).filter(Boolean).join(' ');
      lista = lineaIzqDer(medio ? izq + ' ' + medio : izq, der, cols);
    } else {
      const t = limpio(textoDe(el, st.mayus));
      lista = t ? envolver(t, cols).map((x) => alinear(x, cols, st.alin)) : [];
    }
    if (!lista.length && !st.bordeSup && !st.bordeInf) { this.avanzar(st.margenInf); return; }
    if (st.bordeSup) this.raya(st.bordeSup);
    if (lista.length) { if (st.oscuro) lista = lista.map((x) => x.padEnd(cols, ' ')); this.lineas(lista, st); }
    if (st.bordeInf && (lista.length || !st.bordeSup)) this.raya(st.bordeInf);
    this.avanzar(st.margenInf);
  }
}

/* ------------------------------------------------------------------ API */

/**
 * Convierte documentos (nodos DOM ya cargados con su CSS) a un trabajo ESC/POS: un tiquete por nodo, cada uno con su corte.
 * opc: { puntos: 576 (papel de 80 mm) o 384 (58 mm), pagina: 19 (CP858 en la AON), corte: 'B' | 'A', caja: false }
 */
export function nodosAEscPos(nodos, opc = {}) {
  const o = { puntos: 576, pagina: 19, corte: 'B', caja: false, ...opc };
  const total = new Cinta();
  for (const n of nodos) {
    const t = new Ticket(o);
    t.c.crudo(ESC, 0x40);                                        // inicializar
    t.c.crudo(ESC, 0x74, o.pagina);                              // página de códigos
    t.c.crudo(ESC, 0x32);                                        // interlineado normal
    t.hoja(n);
    // Corte: B = avanza hasta la cuchilla y corta (sin papel de más); A = avance fijo de 4 líneas y corte parcial
    if (o.corte === 'A') t.c.crudo(ESC, 0x64, 4, GS, 0x56, 0x01);
    else t.c.crudo(GS, 0x56, 0x42, 0x00);
    total.crudo(t.c.bytes());
  }
  if (o.caja) total.crudo(ESC, 0x70, 0x00, 25, 250);              // pulso para abrir la caja de dinero (pin 2, 50 ms)
  return total.bytes();
}

const aBase64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };

let _estado = { cuando: 0, ok: false };
const esMovil = () => { try { return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (/Macintosh/i.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1); } catch { return true; } };

async function pedir(ruta, opciones = {}, espera = 2500) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), espera);
  try { return await fetch(AGENTE_URL + ruta, { ...opciones, signal: ctl.signal, cache: 'no-store' }); } finally { clearTimeout(t); }
}

/** ¿Hay un agente de impresión en esta computadora? (se recuerda 20 s para no demorar cada tiquete) */
export async function agenteDisponible(forzar = false) {
  if (esMovil()) return false;
  if (!forzar && Date.now() - _estado.cuando < (_estado.ok ? 20000 : 5000)) return _estado.ok;
  let ok = false;
  try { const r = await pedir('/impresora', {}, 3000); if (r.ok) { const j = await r.json(); ok = !!j.lista; } } catch { ok = false; }
  _estado = { cuando: Date.now(), ok };
  return ok;
}

/**
 * Envía el trabajo al agente. Devuelve true si la cola de Windows lo recibió, false si es seguro que NO salió (sin conexión, o el agente lo rechazó),
 * y 'dudoso' si se envió pero no hubo respuesta a tiempo (el agente atiende de a una petición y pudo estar ocupado: el tiquete probablemente sale igual).
 * En el caso dudoso NO se debe imprimir por el navegador, o saldría doble.
 */
export async function enviarAlAgente(bytes, { caja = false, titulo = '' } = {}) {
  try {
    const r = await pedir('/imprimir', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ datos: aBase64(bytes), caja: !!caja, titulo }) }, 15000);
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) return true;
    _estado = { cuando: 0, ok: false };
    return false;
  } catch (e) { _estado = { cuando: 0, ok: false }; return (e && e.name === 'AbortError') ? 'dudoso' : false; }
}

/** Abre la caja de dinero sin imprimir nada. */
export async function abrirCaja() {
  try { const r = await pedir('/caja', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: '{}' }, 4000); const j = await r.json().catch(() => ({})); return !!(r.ok && j.ok); }
  catch { return false; }
}

/**
 * Intenta imprimir los nodos por el agente. Devuelve true si salieron, 'dudoso' si se enviaron sin respuesta a tiempo (no reimprimir), y false si hay que usar la impresión del navegador.
 * Nunca lanza: cualquier problema es «false» y el tiquete sale por el navegador como siempre.
 */
export async function imprimirNodosDirecto(nodos, { papel = 80, caja = false, titulo = '' } = {}) {
  try {
    if (!(await agenteDisponible())) return false;
    const bytes = nodosAEscPos(nodos, { puntos: papel === 58 ? 384 : 576, caja });
    return await enviarAlAgente(bytes, { caja, titulo });
  } catch (e) { console.warn('[escpos] impresión directa falló, sale por el navegador:', e && e.message); return false; }
}
