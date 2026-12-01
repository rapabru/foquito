import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDaemon } from '../server.js';
import { normalizeConfig } from '../config.js';

let daemon;
let port;

function request(method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          ...(data !== undefined ? { 'Content-Length': Buffer.byteLength(data) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json;
          try {
            json = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const hook = (payload) => request('POST', '/hook', { headers: JSON_HEADERS, body: payload });

/** Abre /events y devuelve un lector de eventos SSE. */
function openEvents() {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/events' }, (res) => {
      res.setEncoding('utf8');
      let buf = '';
      const queue = [];
      const waiters = [];
      res.on('data', (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const w = waiters.shift();
          if (w) w(block);
          else queue.push(block);
        }
      });
      resolve({
        res,
        next: () =>
          queue.length
            ? Promise.resolve(queue.shift())
            : new Promise((r, j) => {
                const t = setTimeout(() => j(new Error('sin eventos SSE')), 2000);
                waiters.push((b) => {
                  clearTimeout(t);
                  r(b);
                });
              }),
        close: () => req.destroy(),
      });
    });
    req.on('error', reject);
  });
}

function parseEvent(block) {
  const out = {};
  for (const line of block.split('\n')) {
    const m = /^([a-z]+): ?(.*)$/.exec(line);
    if (m) out[m[1]] = m[2];
    else if (line.startsWith(':')) out.comment = line.slice(1).trim();
  }
  if (out.data) out.json = JSON.parse(out.data);
  return out;
}

before(async () => {
  daemon = createDaemon({
    config: normalizeConfig({ port: 0, doneToIdleMs: 60 }),
    version: '9.9.9',
    pingIntervalMs: 50,
  });
  port = await daemon.listen(0);
});

after(() => daemon.close());

beforeEach(async () => {
  for (const s of daemon.store.snapshot().sessions) daemon.store.removeSession(s.id);
});

test('escucha solo en 127.0.0.1', () => {
  assert.equal(daemon.server.address().address, '127.0.0.1');
});

test('GET /health', async () => {
  const r = await request('GET', '/health');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(r.json.ok, true);
  assert.equal(r.json.name, 'claude-light');
  assert.equal(r.json.version, '9.9.9');
  assert.equal(r.json.pid, process.pid);
  assert.equal(typeof r.json.uptimeSec, 'number');
});

test('rutas desconocidas → 404 JSON', async () => {
  for (const [m, p] of [['GET', '/nada'], ['DELETE', '/state'], ['GET', '/hook'], ['GET', '/state/']]) {
    const r = await request(m, p);
    assert.equal(r.status, 404, `${m} ${p}`);
    assert.deepEqual(r.json, { error: 'not_found' });
  }
});

test('GET /state sin sesiones', async () => {
  const r = await request('GET', '/state');
  assert.equal(r.status, 200);
  assert.equal(r.json.state, 'idle');
  assert.equal(typeof r.json.seq, 'number');
  assert.ok(!Number.isNaN(Date.parse(r.json.since)));
  assert.deepEqual(r.json.sessions, []);
});

test('GET /state/:estado con query y sesión "manual" por defecto', async () => {
  let r = await request('GET', '/state/working');
  assert.equal(r.status, 200);
  assert.equal(r.json.state, 'working');
  assert.equal(r.json.sessions[0].id, 'manual');
  assert.equal(r.json.sessions[0].lastEvent, 'manual');

  r = await request('GET', '/state/waiting?session_id=s2&cwd=%2FUsers%2Fyo%2Fdev%2Fweb');
  assert.equal(r.json.state, 'waiting');
  const s2 = r.json.sessions.find((s) => s.id === 's2');
  assert.equal(s2.project, 'web');
  assert.equal(s2.cwd, '/Users/yo/dev/web');
});

test('POST /state/:estado con cuerpo JSON, sin cuerpo, y estado desconocido', async () => {
  let r = await request('POST', '/state/done', {
    headers: JSON_HEADERS,
    body: { session_id: 'p1', cwd: 'C:\\dev\\api' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.sessions[0].project, 'api');
  assert.equal(r.json.state, 'done');

  r = await request('POST', '/state/working');
  assert.equal(r.status, 200);
  assert.ok(r.json.sessions.some((s) => s.id === 'manual' && s.state === 'working'));

  r = await request('POST', '/state/ocupado');
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'unknown_state');
  assert.deepEqual(r.json.allowed, ['idle', 'working', 'waiting', 'done']);

  r = await request('POST', '/state/idle', { headers: JSON_HEADERS, body: '{ roto' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'invalid_json');

  r = await request('POST', '/state/idle', { headers: JSON_HEADERS, body: [1] });
  assert.equal(r.status, 400);
});

test('done vuelve a idle solo', async () => {
  await request('GET', '/state/done');
  await new Promise((r) => setTimeout(r, 120));
  const r = await request('GET', '/state');
  assert.equal(r.json.state, 'idle');
});

test('POST /hook responde 204 sin cuerpo y aplica el evento', async () => {
  let r = await hook({ session_id: 'h1', cwd: '/dev/app', hook_event_name: 'UserPromptSubmit', prompt: 'hola' });
  assert.equal(r.status, 204);
  assert.equal(r.text, '');
  r = await request('GET', '/state');
  assert.equal(r.json.state, 'working');
  assert.equal(r.json.sessions[0].lastEvent, 'UserPromptSubmit');

  r = await hook({ session_id: 'h1', hook_event_name: 'EventoQueNoExiste' });
  assert.equal(r.status, 204);
  r = await hook({ hook_event_name: 'Stop' });
  assert.equal(r.status, 204);
  r = await hook({ session_id: 'h1', hook_event_name: 'SessionEnd' });
  assert.equal(r.status, 204);
  r = await request('GET', '/state');
  assert.deepEqual(r.json.sessions, []);
});

test('POST /hook: JSON inválido o vacío → 400; otro Content-Type → 415', async () => {
  let r = await request('POST', '/hook', { headers: JSON_HEADERS, body: '{ roto' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'invalid_json');

  r = await request('POST', '/hook');
  assert.equal(r.status, 400);

  r = await request('POST', '/hook', {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'a=1',
  });
  assert.equal(r.status, 415);

  r = await request('POST', '/hook', { headers: { 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);

  r = await request('POST', '/hook', {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: { session_id: 'x', hook_event_name: 'SessionStart' },
  });
  assert.equal(r.status, 204);
});

test('Origin ajeno → 403; Origin propio se acepta', async () => {
  let r = await request('GET', '/state', { headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
  assert.equal(r.json.error, 'forbidden_origin');

  r = await request('POST', '/state/working', { headers: { Origin: 'null' } });
  assert.equal(r.status, 403);

  r = await request('GET', '/state', { headers: { Origin: `http://127.0.0.1:${port}` } });
  assert.equal(r.status, 200);
  r = await request('GET', '/state', { headers: { Origin: `http://localhost:${port}` } });
  assert.equal(r.status, 200);
  r = await request('GET', '/state', { headers: { Origin: `http://localhost:${port + 1}` } });
  assert.equal(r.status, 403);
});

test('Host que no es loopback (DNS rebinding) → 403', async () => {
  let r = await request('GET', '/state', { headers: { Host: `evil.example:${port}` } });
  assert.equal(r.status, 403);
  assert.equal(r.json.error, 'forbidden_host');
  r = await request('GET', '/health', { headers: { Host: `localhost:${port}` } });
  assert.equal(r.status, 200);
});

test('Sec-Fetch-Site de otro sitio (p. ej. un <img>) → 403', async () => {
  let r = await request('GET', '/state/working', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(r.status, 403);
  r = await request('GET', '/state/working', { headers: { 'Sec-Fetch-Site': 'same-site' } });
  assert.equal(r.status, 403);
  r = await request('GET', '/state', { headers: { 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(r.status, 200);
  r = await request('GET', '/widget', { headers: { 'Sec-Fetch-Site': 'none' } });
  assert.equal(r.status, 200);
});

test('GET /events: retry, snapshot inmediato, cambios y ping', async () => {
  const sse = await openEvents();
  try {
    assert.equal(sse.res.statusCode, 200);
    assert.match(sse.res.headers['content-type'], /^text\/event-stream/);
    assert.equal(parseEvent(await sse.next()).retry, '2000');

    const first = parseEvent(await sse.next());
    assert.equal(first.event, 'state');
    assert.equal(first.json.state, 'idle');
    assert.equal(first.id, String(first.json.seq));

    await hook({ session_id: 'e1', cwd: '/dev/app', hook_event_name: 'UserPromptSubmit' });
    let ev;
    do ev = parseEvent(await sse.next());
    while (ev.comment === 'ping');
    assert.equal(ev.event, 'state');
    assert.equal(ev.json.state, 'working');
    assert.equal(Number(ev.id), first.json.seq + 1);

    do ev = parseEvent(await sse.next());
    while (ev.comment !== 'ping');
    assert.equal(ev.comment, 'ping');
  } finally {
    sse.close();
  }
});

test('GET /widget: HTML con tamaño y colores', async () => {
  let r = await request('GET', '/widget?size=120');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'text/html; charset=utf-8');
  assert.match(r.text, /--size: 120px/);
  assert.match(r.text, /new EventSource\(EVENTS_URL\)/);
  assert.match(r.text, /const PROJECT = null;/);
  assert.match(r.text, /#2f7bff/);

  r = await request('GET', '/widget?size=999999');
  assert.match(r.text, /--size: 1024px/);
  r = await request('GET', '/widget?size=abc');
  assert.match(r.text, /--size: 64px/);
});

test('?project= filtra /state sin distinguir mayúsculas', async () => {
  await hook({ session_id: 'p1', cwd: '/dev/app', hook_event_name: 'UserPromptSubmit' });
  await hook({ session_id: 'p2', cwd: '/dev/web', hook_event_name: 'PermissionRequest' });

  let r = await request('GET', '/state');
  assert.equal(r.json.state, 'waiting');
  assert.equal(r.json.project, undefined);

  r = await request('GET', '/state?project=APP');
  assert.equal(r.json.state, 'working');
  assert.equal(r.json.project, 'APP');
  assert.deepEqual(r.json.sessions.map((s) => s.id), ['p1']);

  r = await request('GET', '/state?project=otro');
  assert.deepEqual([r.json.state, r.json.since, r.json.sessions], ['idle', null, []]);

  r = await request('GET', '/state?project=');
  assert.equal(r.json.state, 'waiting');
});

test('GET /events?project= solo avisa cambios de ese proyecto', async () => {
  const sse = await openEvents();
  const filtered = await new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/events?project=app' }, (res) => {
      res.setEncoding('utf8');
      let buf = '';
      const blocks = [];
      res.on('data', (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n\n')) !== -1) {
          blocks.push(buf.slice(0, i));
          buf = buf.slice(i + 2);
        }
      });
      resolve({ states: () => blocks.map(parseEvent).filter((e) => e.event === 'state'), close: () => req.destroy() });
    });
    req.on('error', reject);
  });
  try {
    const next = async () => {
      let ev;
      do ev = parseEvent(await sse.next());
      while (ev.event !== 'state');
      return ev;
    };
    await next(); // snapshot inicial del stream sin filtro
    await hook({ session_id: 'f1', cwd: '/dev/web', hook_event_name: 'UserPromptSubmit' });
    await next();
    await hook({ session_id: 'f2', cwd: '/dev/app', hook_event_name: 'PermissionRequest' });
    await next();
    await hook({ session_id: 'f1', cwd: '/dev/web', hook_event_name: 'Stop' });
    await next();
    await new Promise((r) => setTimeout(r, 50)); // que el stream filtrado termine de llegar

    const states = filtered.states();
    assert.deepEqual(states.map((e) => e.json.state), ['idle', 'waiting']);
    assert.ok(states.every((e) => e.json.sessions.every((s) => s.project === 'app')));
  } finally {
    sse.close();
    filtered.close();
  }
});

test('GET /widget?project= incrusta el proyecto escapado', async () => {
  const r = await request('GET', `/widget?project=${encodeURIComponent('a</script><b>')}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /const PROJECT = "a\\u003c\/script>\\u003cb>";/);
  assert.equal(r.text.split('</script>').length, 2);
});

test('cuerpos demasiado grandes → 413', async () => {
  const big = JSON.stringify({ session_id: 'b', hook_event_name: 'PostToolUse', x: 'a'.repeat(11 * 1024 * 1024) });
  const r = await request('POST', '/hook', { headers: JSON_HEADERS, body: big });
  assert.equal(r.status, 413);
});
