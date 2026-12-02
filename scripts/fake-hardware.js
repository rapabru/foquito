#!/usr/bin/env node
// Hardware falso para probar los adaptadores sin dispositivos: un WLED y un
// Home Assistant por HTTP y un servidor del SDK de OpenRGB por TCP. Escuchan solo
// en 127.0.0.1 y muestran lo que reciben.
//
// Como módulo lo usan los tests (daemon/test/adapters-*.test.js). Está fuera de
// daemon/test/ para que `node --test` no lo cuente como un archivo de tests.
//
// Como script:
//   node scripts/fake-hardware.js [--config-out <archivo>] [--wled <puerto>] [--openrgb <puerto>] [--ha <puerto>]
// Con --config-out escribe un config.json que apunta a estos servidores, para
// usarlo con `node daemon/index.js --config <archivo>`. Ctrl+C para salir.

import http from 'node:http';
import net from 'node:net';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const HOST = '127.0.0.1';

/** Espera a que `fn()` sea verdadero (o devuelva algo) o falla a los `ms`. */
export async function waitUntil(fn, ms = 3000, what = 'condición') {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout esperando ${what}`);
    await sleep(10);
  }
}

/** Un puerto libre ahora (para levantar el servidor más tarde en el mismo puerto). */
export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, HOST, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      server.off('error', reject);
      resolve(server.address().port);
    });
  });
}

/**
 * HTTP falso. `behavior` (modificable en vivo con `fake.behavior = …`):
 * `{ status = 200, body = '{"success":true}', delayMs = 0, hang = false }`.
 */
export async function startFakeHttp({ port = 0, onRequest, ...behavior } = {}) {
  const fake = {
    requests: [],
    connections: 0,
    behavior: { status: 200, body: '{"success":true}', delayMs: 0, hang: false, ...behavior },
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let json;
      try {
        json = JSON.parse(text);
      } catch {}
      const entry = { method: req.method, url: req.url, headers: req.headers, text, json, at: Date.now() };
      fake.requests.push(entry);
      onRequest?.(entry);
      const b = fake.behavior;
      if (b.hang) return; // nunca contesta
      if (b.delayMs) await sleep(b.delayMs);
      res.writeHead(b.status, { 'Content-Type': 'application/json' });
      res.end(b.body);
    });
  });
  server.on('connection', () => fake.connections++);
  fake.port = await listen(server, port);
  fake.url = `http://${HOST}:${fake.port}`;
  fake.waitForRequests = (n, ms) => waitUntil(() => fake.requests.length >= n, ms, `${n} petición(es) HTTP`);
  fake.close = () =>
    new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  return fake;
}

// ---------------------------------------------------------------------------
// OpenRGB falso. Serializa los datos de controlador siguiendo la documentación del
// protocolo (independiente del parser del adaptador, para que el test valga).

function str(s) {
  const bytes = Buffer.from(`${s}\0`, 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16LE(bytes.length);
  return Buffer.concat([len, bytes]);
}
const u16 = (n) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const i32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeInt32LE(n);
  return b;
};

/**
 * `ctrl`: `{ name, leds, modes = 2, matrix = false, segments = 0 }`. Una zona con
 * todos los LEDs (con mapa de matriz 2×N si `matrix`) y `segments` segmentos (v4).
 */
export function serializeController(ctrl, version) {
  const leds = ctrl.leds;
  const parts = [i32(1), str(ctrl.name)];
  if (version >= 1) parts.push(str('Vendor falso'));
  parts.push(str('descripción'), str('1.0'), str('SN123'), str('HID: /dev/falso'));
  const modes = ctrl.modes ?? 2;
  parts.push(u16(modes), i32(0));
  for (let m = 0; m < modes; m++) {
    parts.push(str(m === 0 ? 'Direct' : `Modo ${m}`), i32(m), u32(0x21), u32(0), u32(100));
    if (version >= 3) parts.push(u32(0), u32(100));
    parts.push(u32(1), u32(3), u32(50));
    if (version >= 3) parts.push(u32(100));
    parts.push(u32(0), u32(1), u16(2), u32(0x0000ff), u32(0x00ff00));
  }
  parts.push(u16(1)); // una zona
  parts.push(str('Zona 1'), i32(1), u32(0), u32(leds), u32(leds));
  if (ctrl.matrix) {
    const h = 2;
    const w = Math.ceil(leds / 2);
    const map = [u32(h), u32(w)];
    for (let i = 0; i < h * w; i++) map.push(u32(i < leds ? i : 0xffffffff));
    const body = Buffer.concat(map);
    parts.push(u16(body.length), body);
  } else {
    parts.push(u16(0));
  }
  if (version >= 4) {
    const segs = ctrl.segments ?? 0;
    parts.push(u16(segs));
    for (let s = 0; s < segs; s++) parts.push(str(`Seg ${s}`), i32(0), u32(0), u32(1));
  }
  parts.push(u16(leds));
  for (let i = 0; i < leds; i++) parts.push(str(`LED ${i}`), u32(i));
  parts.push(u16(leds));
  for (let i = 0; i < leds; i++) parts.push(u32(0));
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 4), body]);
}

function packet(devIdx, id, data = Buffer.alloc(0)) {
  const h = Buffer.alloc(16);
  h.write('ORGB', 0, 'ascii');
  h.writeUInt32LE(devIdx, 4);
  h.writeUInt32LE(id, 8);
  h.writeUInt32LE(data.length, 12);
  return Buffer.concat([h, data]);
}

/**
 * Servidor del SDK de OpenRGB falso.
 * Opciones: `controllers` (ver serializeController), `protocol` (versión máxima del
 * servidor; con 0 no contesta REQUEST_PROTOCOL_VERSION, como OpenRGB 0.3) y `port`.
 * `fake.packets` guarda todo lo recibido: `{ conn, devIdx, id, data }`.
 */
export async function startFakeOpenRGB({ controllers = [{ name: 'Teclado', leds: 3 }], protocol = 4, port = 0 } = {}) {
  const fake = { packets: [], connections: 0, controllers, protocol, sockets: new Set(), clientVersion: new Map() };
  let connId = 0;
  const server = net.createServer((socket) => {
    const conn = ++connId;
    fake.connections++;
    fake.sockets.add(socket);
    socket.on('close', () => fake.sockets.delete(socket));
    socket.on('error', () => {});
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 16) {
        if (buf.toString('ascii', 0, 4) !== 'ORGB') {
          socket.destroy();
          return;
        }
        const size = buf.readUInt32LE(12);
        if (buf.length < 16 + size) break;
        const p = { conn, devIdx: buf.readUInt32LE(4), id: buf.readUInt32LE(8), data: Buffer.from(buf.subarray(16, 16 + size)) };
        buf = buf.subarray(16 + size);
        fake.packets.push(p);
        reply(socket, p);
      }
    });
  });

  function reply(socket, p) {
    switch (p.id) {
      case 40: {
        if (fake.protocol === 0) return; // servidor v0: no contesta
        const v = Math.min(fake.protocol, p.data.readUInt32LE(0));
        fake.clientVersion.set(p.conn, v);
        socket.write(packet(0, 40, u32(fake.protocol)));
        return;
      }
      case 0:
        socket.write(packet(0, 0, u32(fake.controllers.length)));
        return;
      case 1: {
        const ctrl = fake.controllers[p.devIdx];
        if (!ctrl) return;
        const v = p.data.length >= 4 ? p.data.readUInt32LE(0) : 0;
        socket.write(packet(p.devIdx, 1, serializeController(ctrl, v)));
        return;
      }
      default:
        // 50 (nombre), 1050 (UPDATELEDS) y 1100 (SETCUSTOMMODE) no tienen respuesta
        return;
    }
  }

  fake.port = await listen(server, port);
  fake.byId = (id) => fake.packets.filter((p) => p.id === id);
  fake.waitFor = (fn, ms, what) => waitUntil(() => fn(fake.packets), ms, what);
  /** Avisa a los clientes que cambió la lista de dispositivos (paquete 100). */
  fake.deviceListUpdated = () => {
    for (const s of fake.sockets) s.write(packet(0, 100));
  };
  /** Corta las conexiones abiertas (como si OpenRGB se cerrara). */
  fake.dropClients = () => {
    for (const s of fake.sockets) s.destroy();
  };
  fake.close = () =>
    new Promise((resolve) => {
      for (const s of fake.sockets) s.destroy();
      server.close(() => resolve());
    });
  return fake;
}

/** Decodifica un UPDATELEDS recibido: `{ count, colors: [[r,g,b,x], …] }`. */
export function decodeUpdateLeds(data) {
  const size = data.readUInt32LE(0);
  const count = data.readUInt16LE(4);
  const colors = [];
  for (let i = 0; i < count; i++) colors.push([...data.subarray(6 + 4 * i, 10 + 4 * i)]);
  return { size, count, colors };
}

// ---------------------------------------------------------------------------
// Script

function parseCli(argv) {
  const opts = { configOut: null, wled: 0, openrgb: 0, ha: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === '--config-out') opts.configOut = v;
    else if (a === '--wled' || a === '--openrgb' || a === '--ha') opts[a.slice(2)] = Number(v);
    else throw new Error(`opción desconocida: ${a}`);
    i++;
  }
  return opts;
}

const rgbOf = (c) => (Array.isArray(c) ? `rgb(${c.slice(0, 3).join(', ')})` : String(c));

async function main() {
  const opts = parseCli(process.argv.slice(2));
  const t = () => new Date().toLocaleTimeString('es', { hour12: false });
  const show = (who, msg) => console.log(`[${t()}] ${who.padEnd(8)} ${msg}`);
  const WEBHOOK_ID = 'demo-webhook-id';

  const wledFake = await startFakeHttp({
    port: opts.wled,
    onRequest: (r) => {
      const seg = Array.isArray(r.json?.seg) ? r.json.seg[0] : r.json?.seg;
      const fx = seg?.fx === 2 ? 'Breathe' : seg?.fx === 0 ? 'Solid' : `fx ${seg?.fx}`;
      show('wled', `${r.method} ${r.url} → ${fx} ${rgbOf(seg?.col?.[0])} bri ${r.json?.bri}  ${r.text}`);
    },
  });
  const haFake = await startFakeHttp({
    port: opts.ha,
    body: '',
    onRequest: (r) => show('ha', `${r.method} ${r.url} ${r.text}`),
  });
  const orgbFake = await startFakeOpenRGB({
    port: opts.openrgb,
    controllers: [
      { name: 'Teclado falso', leds: 4 },
      { name: 'RAM falsa', leds: 2 },
    ],
  });
  const names = { 40: 'REQUEST_PROTOCOL_VERSION', 50: 'SET_CLIENT_NAME', 0: 'REQUEST_CONTROLLER_COUNT', 1: 'REQUEST_CONTROLLER_DATA', 1100: 'SETCUSTOMMODE' };
  let seen = 0;
  setInterval(() => {
    for (; seen < orgbFake.packets.length; seen++) {
      const p = orgbFake.packets[seen];
      if (p.id === 1050) {
        const u = decodeUpdateLeds(p.data);
        show('openrgb', `UPDATELEDS dev ${p.devIdx}: ${u.count} LEDs ${rgbOf(u.colors[0])}`);
      } else {
        show('openrgb', `${names[p.id] ?? `paquete ${p.id}`} dev ${p.devIdx}${p.id === 50 ? ` "${p.data.toString().replace(/\0$/, '')}"` : ''}`);
      }
    }
  }, 50).unref();

  console.log(`WLED falso:           http://127.0.0.1:${wledFake.port}/json/state`);
  console.log(`OpenRGB SDK falso:    127.0.0.1:${orgbFake.port} (2 dispositivos)`);
  console.log(`Home Assistant falso: http://127.0.0.1:${haFake.port}/api/webhook/${WEBHOOK_ID}`);
  if (opts.configOut) {
    const cfg = {
      adapters: [
        { type: 'wled', name: 'wled-falso', host: '127.0.0.1', port: wledFake.port, brightness: 150 },
        { type: 'openrgb', name: 'openrgb-falso', host: '127.0.0.1', port: orgbFake.port },
        { type: 'homeassistant', name: 'ha-falso', url: `http://127.0.0.1:${haFake.port}`, webhookId: WEBHOOK_ID },
      ],
    };
    writeFileSync(opts.configOut, JSON.stringify(cfg, null, 2) + '\n');
    console.log(`config escrito en ${path.resolve(opts.configOut)}`);
  }
  const stop = async () => {
    await Promise.all([wledFake.close(), haFake.close(), orgbFake.close()]);
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`fake-hardware: ${err.message}`);
    process.exit(1);
  });
}
