// Tests de los widgets nativos (Opción B) que se pueden correr sin Hammerspoon
// ni AutoHotkey: leen los scripts tal como están en el repo y los contrastan con
// un daemon real escuchando en un puerto libre.

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDaemon } from '../../daemon/server.js';
import { normalizeConfig, DEFAULTS } from '../../daemon/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LUA_FILE = path.join(ROOT, 'widget-native/mac/init.lua');
const AHK_FILE = path.join(ROOT, 'widget-native/win/claude-light.ahk');
// Sin \r: en un checkout de Windows con autocrlf los archivos pueden llegar con CRLF.
const readText = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const LUA = readText(LUA_FILE);
const AHK = readText(AHK_FILE);
const SCRIPTS = { 'mac/init.lua': LUA, 'win/claude-light.ahk': AHK };

const CONFIG_KEYS = ['port', 'project', 'corner', 'size', 'margin', 'pollIntervalMs', 'colors'];
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const STATES = ['idle', 'working', 'waiting', 'done'];
const UNRESERVED = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~';

/** Texto entre las marcas CONFIGURACIÓN y FIN CONFIGURACIÓN. */
function configBlock(text) {
  const m = /=+ CONFIGURACIÓN =+\n([\s\S]*?)\n[^\n]*=+ FIN CONFIGURACIÓN =+/.exec(text);
  assert.ok(m, 'falta el bloque de configuración');
  return m[1];
}

/** Valor por defecto de una clave del bloque: `clave = valor` (Lua) o `CONFIG.clave := valor` (AHK). */
function configValue(block, key) {
  const m = new RegExp(`(?:^|[\\s.])${key}\\s*:?=\\s*([^,\\n;]+?)\\s*,?\\s*(?:--.*|;.*)?$`, 'm').exec(block);
  assert.ok(m, `falta la clave ${key}`);
  return m[1].trim();
}

/** Una constante de texto del script (`NOMBRE := '...'` o `local NOMBRE = "..."`). */
function stringConst(text, name) {
  const m = new RegExp(`^(?:local\\s+)?${name}\\s*:?=\\s*(?:'([^']*)'|"([^"]*)")`, 'm').exec(text);
  assert.ok(m, `falta la constante ${name}`);
  return m[1] ?? m[2];
}

/** Codifica como lo hacen los widgets: bytes UTF-8 fuera de `safe` → %XX. */
function encodeWith(safe, value) {
  let out = '';
  for (const b of Buffer.from(value, 'utf8')) {
    const ch = String.fromCharCode(b);
    out += b < 128 && safe.includes(ch) ? ch : '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

// La expresión regular del script AHK, leída del archivo (no copiada a mano).
// Solo usa sintaxis común a PCRE (AutoHotkey) y JavaScript.
const STATE_REGEX = new RegExp(stringConst(AHK, 'STATE_REGEX'));
const SEQ_REGEX = new RegExp(stringConst(AHK, 'SEQ_REGEX'));

let daemon;
let port;

function get(pathAndQuery) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: pathAndQuery }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      })
      .on('error', reject);
  });
}

/** Pone una sesión en un estado con el cambio manual del contrato (GET /state/:estado). */
async function setSession(id, state, cwd) {
  const r = await get(`/state/${state}?session_id=${encodeURIComponent(id)}&cwd=${encodeURIComponent(cwd)}`);
  assert.equal(r.status, 200);
}

before(async () => {
  daemon = createDaemon({ config: normalizeConfig({ port: 0 }), version: '0.0.0', pingIntervalMs: 60_000 });
  port = await daemon.listen(0);
});

after(() => daemon.close());

beforeEach(() => {
  for (const s of daemon.store.snapshot().sessions) daemon.store.removeSession(s.id);
});

test('los dos scripts tienen el bloque de configuración con las claves acordadas', () => {
  for (const [name, text] of Object.entries(SCRIPTS)) {
    const block = configBlock(text);
    for (const key of CONFIG_KEYS) configValue(block, key);
    assert.equal(configValue(block, 'port'), '7777', `${name}: port`);
    assert.equal(configValue(block, 'project'), '""', `${name}: project vacío por defecto`);
    assert.ok(CORNERS.includes(JSON.parse(configValue(block, 'corner'))), `${name}: corner`);
    for (const key of ['size', 'margin', 'pollIntervalMs']) {
      assert.match(configValue(block, key), /^\d+$/, `${name}: ${key} numérico`);
    }
  }
});

test('los colores por defecto de los scripts son los del daemon y config.example.json', () => {
  const example = JSON.parse(readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
  assert.deepEqual(example.colors, { ...DEFAULTS.colors });
  for (const [name, text] of Object.entries(SCRIPTS)) {
    const block = configBlock(text);
    for (const state of STATES) {
      assert.equal(JSON.parse(configValue(block, state)), DEFAULTS.colors[state], `${name}: color de ${state}`);
    }
  }
});

test('la expresión regular del AHK toma el estado global, no el de una sesión', async () => {
  // Tres proyectos en estados distintos: el global es el más urgente (waiting).
  await setSession('a', 'working', '/dev/mi proyecto');
  await setSession('b', 'waiting', 'C:\\dev\\otro');
  await setSession('c', 'done', '/dev/tercero');

  const views = ['/state', `/state?project=${encodeURIComponent('mi proyecto')}`, '/state?project=tercero', '/state?project=nadie'];
  const expected = ['waiting', 'working', 'done', 'idle'];
  for (const [i, view] of views.entries()) {
    const r = await get(view);
    const m = STATE_REGEX.exec(r.text);
    assert.ok(m, `${view}: la expresión no encontró el estado`);
    assert.equal(m[1], expected[i], view);
    assert.equal(m[1], JSON.parse(r.text).state, `${view}: coincide con el JSON`);
    assert.equal(Number(SEQ_REGEX.exec(r.text)[1]), JSON.parse(r.text).seq, `${view}: seq`);
  }

  // Recorre los cuatro estados en una sesión mientras otra queda fija en idle.
  await setSession('b', 'idle', '/dev/otro');
  await setSession('c', 'idle', '/dev/tercero');
  for (const state of STATES) {
    await setSession('a', state, '/dev/mi proyecto');
    const r = await get('/state');
    assert.equal(STATE_REGEX.exec(r.text)[1], state);
  }

  // Sin sesiones también responde.
  for (const s of daemon.store.snapshot().sessions) daemon.store.removeSession(s.id);
  assert.equal(STATE_REGEX.exec((await get('/state')).text)[1], 'idle');
});

test('la expresión regular del AHK no se deja engañar por el "state" de las sesiones', () => {
  // Si el "state" global no viniera primero, no debe tomar el de una sesión:
  // no coincide y el widget lo trata como respuesta inválida (atenuado).
  assert.equal(STATE_REGEX.exec('{"sessions":[{"state":"working"}],"state":"idle"}'), null);
  assert.equal(STATE_REGEX.exec('{"seq":1,"state":"idle","sessions":[]}'), null);
  // Un nombre de proyecto con comillas llega escapado y no confunde a la expresión.
  const text = JSON.stringify({ state: 'idle', since: null, seq: 3, sessions: [{ project: '"state":"waiting"', state: 'waiting' }] });
  assert.equal(STATE_REGEX.exec(text)[1], 'idle');
  assert.equal(STATE_REGEX.exec(JSON.stringify({ state: 'bogus', sessions: [] })), null);
});

test('los dos scripts arman la URL de /state con ?project= codificado', async () => {
  for (const [name, text] of Object.entries(SCRIPTS)) {
    assert.equal(stringConst(text, 'URL_SAFE'), UNRESERVED, `${name}: caracteres que no se codifican`);
    assert.equal(stringConst(text, 'HOST'), '127.0.0.1', `${name}: solo loopback`);
    for (const piece of ['"http://"', '"/state"', '"?project="']) {
      assert.ok(text.includes(piece), `${name}: arma la URL con ${piece}`);
    }
  }

  await setSession('a', 'working', '/Users/yo/proyectos/mi proyecto');
  await setSession('b', 'waiting', 'C:\\dev\\Fábrica ñandú');
  await setSession('c', 'done', '/dev/a&b=c#d');

  const cases = [
    ['mi proyecto', 'mi%20proyecto', 'working', ['a']],
    ['MI PROYECTO', 'MI%20PROYECTO', 'working', ['a']], // sin distinguir mayúsculas
    ['Fábrica ñandú', 'F%C3%A1brica%20%C3%B1and%C3%BA', 'waiting', ['b']],
    ['a&b=c#d', 'a%26b%3Dc%23d', 'done', ['c']],
  ];
  for (const name of Object.keys(SCRIPTS)) {
    const safe = stringConst(SCRIPTS[name], 'URL_SAFE');
    for (const [project, encoded, state, ids] of cases) {
      const query = encodeWith(safe, project);
      assert.equal(query, encoded, `${name}: ${project}`);
      const r = await get(`/state?project=${query}`);
      const json = JSON.parse(r.text);
      assert.equal(json.project, project);
      assert.equal(json.state, state, `${name}: estado de ${project}`);
      assert.deepEqual(json.sessions.map((s) => s.id), ids);
    }
  }
});

// Si hay un intérprete de Lua en el PATH, corre init.lua con una imitación de
// Hammerspoon (widget-native/test/mac-widget-check.lua). Si no hay, se omite.
function findLua() {
  for (const bin of ['lua', 'lua5.4', 'lua54', 'lua5.3', 'luajit', 'lua5.1']) {
    try {
      execFileSync(bin, ['-v'], { stdio: 'ignore' });
      return bin;
    } catch {}
  }
  return null;
}
const LUA_BIN = findLua();

test('init.lua con una imitación de Hammerspoon', { skip: LUA_BIN ? false : 'no hay lua en el PATH' }, () => {
  const out = execFileSync(LUA_BIN, [path.join(ROOT, 'widget-native/test/mac-widget-check.lua'), LUA_FILE], {
    encoding: 'utf8',
  });
  assert.match(out, /^OK \d+/m);
});
