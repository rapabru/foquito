import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createDaemon } from '../server.js';
import { normalizeConfig } from '../config.js';

let daemon;
let port;
let realAddress;

// Escuchar en el 80 pide permisos y puede estar ocupado: se le dice al daemon que está ahí.
const pretendPort80 = () => {
  daemon.server.address = () => ({ ...realAddress(), port: 80 });
};

function get(headers) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', headers, agent: false }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
    });
    req.on('error', reject);
  });
}

before(async () => {
  daemon = createDaemon({ config: normalizeConfig({ port: 0 }) });
  port = await daemon.listen(0);
  realAddress = daemon.server.address.bind(daemon.server);
});

after(() => {
  daemon.server.address = realAddress;
  return daemon.close();
});

test('puerto 80: Host y Origin sin puerto se aceptan', async () => {
  pretendPort80();
  for (const name of ['127.0.0.1', 'localhost', 'LocalHost']) {
    for (const suffix of ['', ':80']) {
      assert.equal((await get({ Host: name + suffix })).status, 200, `Host ${name}${suffix}`);
      const r = await get({ Host: '127.0.0.1', Origin: `http://${name}${suffix}` });
      assert.equal(r.status, 200, `Origin ${name}${suffix}`);
    }
  }
});

test('puerto 80: lo ajeno sigue en 403', async () => {
  pretendPort80();
  for (const host of ['evil.example', 'evil.example:80', '127.0.0.1:81']) {
    assert.deepEqual((await get({ Host: host })).json, { error: 'forbidden_host' }, host);
  }
  for (const origin of ['http://evil.example', 'https://127.0.0.1', 'http://localhost:81', 'null']) {
    const r = await get({ Host: 'localhost', Origin: origin });
    assert.deepEqual(r.json, { error: 'forbidden_origin' }, origin);
  }
});

test('con otro puerto, Host y Origin sin puerto se rechazan', async () => {
  daemon.server.address = realAddress;
  for (const name of ['127.0.0.1', 'localhost']) {
    assert.deepEqual((await get({ Host: name })).json, { error: 'forbidden_host' }, name);
    const r = await get({ Host: `${name}:${port}`, Origin: `http://${name}` });
    assert.deepEqual(r.json, { error: 'forbidden_origin' }, name);
  }
});
