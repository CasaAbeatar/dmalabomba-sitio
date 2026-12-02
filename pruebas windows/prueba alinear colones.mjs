// Prueba de la columna de montos alineada de la caja (alinearColones de facturacion/js/util.js): el ₡ cae siempre en la misma columna y las cifras quedan por posición.
// util.js toca el navegador al cargarse, así que aquí se extrae solo esa función del archivo y se prueba tal cual está escrita. Uso: node --test "pruebas windows/prueba alinear colones.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const raiz = fs.existsSync(path.resolve('facturacion/js/util.js')) ? path.resolve('.') : path.resolve('..');
const fuente = fs.readFileSync(path.join(raiz, 'facturacion/js/util.js'), 'utf8');
const i = fuente.indexOf('export function alinearColones');
const j = fuente.indexOf('\n}\n', i) + 3;
assert.ok(i > 0 && j > i, 'no se encontró alinearColones en util.js');
const alinearColones = new Function(fuente.slice(i, j).replace('export ', '') + '\nreturn alinearColones;')();
const NB = ' ', FIG = ' ';
const ver = (a) => alinearColones(a).map((x) => x.replaceAll(FIG, '·').replaceAll(NB, '_'));

test('montos de distinto largo quedan del mismo ancho y con el ₡ en la misma columna', () => {
  assert.deepEqual(ver([`₡36${NB}000`, `₡1${NB}500`, '₡250']), ['₡36_000', '₡·1_500', '₡··_250']);
  const largos = alinearColones([`₡36${NB}000`, `₡1${NB}500`, '₡250']).map((x) => x.length);
  assert.equal(new Set(largos).size, 1);
});
test('con céntimos: las cifras y la coma quedan por posición', () => {
  assert.deepEqual(ver([`₡33${NB}185,84`, '₡314,16']), ['₡33_185,84', '₡··_314,16']);
});
test('el signo menos delante del ₡ no mueve la columna de los demás', () => {
  assert.deepEqual(ver([`−₡1${NB}200,00`, `₡33${NB}185,84`]), ['−₡·1_200,00', '·₡33_185,84']);
});
test('un solo monto, lista vacía o texto sin ₡ se devuelven iguales', () => {
  assert.deepEqual(alinearColones(['₡5']), ['₡5']);
  assert.deepEqual(alinearColones([]), []);
  assert.deepEqual(alinearColones(['₡5', 'x']), ['₡5', 'x']);
});
test('no cambia el valor: quitando los espacios de relleno queda el monto original', () => {
  const orig = [`₡36${NB}000`, `₡1${NB}500`, '₡250'];
  const sinRelleno = alinearColones(orig).map((x) => x.replaceAll(FIG, '').replace(/₡(?: )*/, '₡'));
  // el separador de relleno (NBSP) solo aparece antes de la primera cifra; el valor numérico es el mismo
  assert.deepEqual(sinRelleno.map((x) => x.replace(/[^\d,]/g, '')), orig.map((x) => x.replace(/[^\d,]/g, '')));
});
