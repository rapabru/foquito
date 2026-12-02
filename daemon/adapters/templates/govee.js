// PLANTILLA (no se carga por defecto): Govee por la API LAN (UDP).
//
// Qué falta para usarla:
// 1. En la app Govee Home, activar «LAN Control» en el dispositivo (solo algunos
//    modelos lo tienen; ver la lista oficial «Govee LAN API»).
// 2. Darle IP fija al dispositivo en el router y ponerla en "host".
// 3. Registrar el tipo: en daemon/adapters/index.js importar este archivo y
//    agregarlo a ADAPTER_TYPES (`import * as govee from './templates/govee.js'`).
// 4. Probarlo con el dispositivo real (no se probó con hardware) y escribir tests
//    con un servidor UDP falso, como los de daemon/test/adapters-*.test.js.
//
// Protocolo (documentación pública de Govee, «LAN API»): JSON por UDP al puerto
// 4003 del dispositivo, sin respuesta (UDP: no hay confirmación de entrega).
//   {"msg":{"cmd":"turn","data":{"value":1}}}
//   {"msg":{"cmd":"brightness","data":{"value":1-100}}}
//   {"msg":{"cmd":"colorwc","data":{"color":{"r":0,"g":0,"b":0},"colorTemInKelvin":0}}}
// El descubrimiento (multicast 239.255.255.250:4001, "scan") no hace falta si la IP es fija.
//
// Ejemplo en config.json:
//   { "type": "govee", "name": "lampara", "host": "192.168.1.60", "brightness": 60 }

import dgram from 'node:dgram';
import { requireHost, optInt } from '../util.js';

export const TYPE = 'govee';
export const KEYS = ['host', 'port', 'brightness'];

export function validate(raw) {
  return {
    host: requireHost(raw),
    port: optInt(raw, 'port', { min: 1, max: 65535, def: 4003 }),
    brightness: optInt(raw, 'brightness', { min: 1, max: 100, def: 100 }),
  };
}

export function buildMessages(rgb, opts) {
  const [r, g, b] = rgb;
  return [
    { msg: { cmd: 'turn', data: { value: 1 } } },
    { msg: { cmd: 'brightness', data: { value: opts.brightness } } },
    { msg: { cmd: 'colorwc', data: { color: { r, g, b }, colorTemInKelvin: 0 } } },
  ];
}

export function describe() {
  return 'Govee LAN (plantilla)';
}

export function create(opts, ctx) {
  let socket = null;
  const send = (msg) =>
    new Promise((resolve, reject) => {
      socket.send(Buffer.from(JSON.stringify(msg)), opts.port, opts.host, (err) => (err ? reject(err) : resolve()));
    });
  return {
    async init() {
      if (ctx.dryRun || socket) return;
      socket = dgram.createSocket('udp4');
      socket.on('error', (err) => ctx.log(`UDP: ${err.message}`)); // sin esto un error tumbaría el proceso
      socket.unref();
    },
    async setState(state, { rgb }) {
      const msgs = buildMessages(rgb, opts);
      if (ctx.dryRun) {
        for (const m of msgs) ctx.log(`(dry-run) UDP ${opts.host}:${opts.port} ${JSON.stringify(m)}`);
        return;
      }
      // Govee no tiene un efecto «respirar» por la API LAN: working queda en color fijo.
      for (const m of msgs) await send(m);
    },
    async close() {
      socket?.close();
      socket = null;
    },
  };
}
