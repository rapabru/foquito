import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Con autocrlf, el checkout de Windows trae los archivos con CRLF.
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

const notices = read('THIRD_PARTY_NOTICES');

/** Every version the notice names through `pattern` (global, one capture group). */
const named = (pattern) => [...new Set([...notices.matchAll(pattern)].map((m) => m[1]))];

test('el aviso de licencias nombra la versión de Go de hook/go.mod', () => {
  const goMod = read('hook/go.mod');
  // Con una línea `toolchain`, esa es la versión con la que se compila.
  const version = (goMod.match(/^toolchain go(\S+)/m) ?? goMod.match(/^go (\S+)/m))[1];
  assert.deepEqual(
    named(/(?:standard library, version |\/blob\/go)(\d+(?:\.\d+)*(?:rc\d+)?)/g),
    [version],
    `hook/go.mod pide Go ${version} y THIRD_PARTY_NOTICES nombra otra versión. ` +
      `Volvé a copiar LICENSE, PATENTS y los demás avisos de la etiqueta go${version} ` +
      'y actualizá el título y las URL de la sección de Go.',
  );
});

test('el aviso de licencias nombra la versión de electron-builder de packaging/', () => {
  const version = JSON.parse(read('packaging/package.json')).devDependencies['electron-builder'];
  assert.deepEqual(
    named(/electron-builder(?:, version | |\/blob\/electron-builder%40)(\d+\.\d+\.\d+[\w.-]*)/g),
    [version],
    `packaging/package.json usa electron-builder ${version} y THIRD_PARTY_NOTICES nombra otra versión. ` +
      'Revisá qué piezas de terceros quedan dentro del instalador y el portable con esa versión ' +
      '(NSIS, plug-ins, LICENSE) y actualizá el índice, el título y la URL.',
  );
});
