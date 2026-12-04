// OpenRGB: cliente mínimo del SDK de red (TCP, puerto 6742 por defecto).
// Protocolo: Documentation/OpenRGBSDK.md del repo oficial (gitlab.com/CalcProgrammer1/OpenRGB).
//
// Por qué el SDK y no el CLI: ver docs/hardware.md. En corto: una conexión que se
// reutiliza (no un proceso por cambio), no depende del PATH y es igual en Mac y Windows.
//
// Cada paquete: cabecera de 16 bytes, todo little-endian:
//   "ORGB" | dev_idx u32 | packet_id u32 | tamaño de los datos u32 | datos
//
// Versión del protocolo: se negocia el mínimo entre la del servidor y
// PROTOCOL_VERSION (4, OpenRGB 0.9). Hasta la 4 el dev_idx es el índice del
// dispositivo y el formato de los datos de controlador está documentado sin
// ambigüedad; la 5 solo agrega campos que acá no hacen falta y la 6 cambia el
// dev_idx por un id único. Con un servidor viejo (v0) que no contesta la
// versión se asume 0, como indica la documentación.
//
// Uso: conectar → REQUEST_PROTOCOL_VERSION → SET_CLIENT_NAME →
// REQUEST_CONTROLLER_COUNT → REQUEST_CONTROLLER_DATA por dispositivo (para saber
// cuántos LEDs tiene) → SETCUSTOMMODE (una vez por dispositivo y conexión) →
// UPDATELEDS con el mismo color en todos los LEDs.
//
// Pulso (opcional, `"pulse": true`): el modo directo no tiene «respirar», así que en
// `working` el propio adaptador manda UPDATELEDS periódicos (PULSE_FPS por segundo)
// con el brillo siguiendo una curva coseno entre PULSE_MIN y el máximo. El timer vive
// acá y no en el gestor: el gestor sigue viendo un solo setState por cambio de estado
// (con su coalescencia y su timeout intactos) y el pulso escribe directo al socket ya
// abierto, sin pasar por él. Cualquier setState lo corta antes de escribir nada, y
// si la conexión se cae se apaga; la reconexión reaplica `working` y lo vuelve a armar.

import net from 'node:net';
import { requireHost, optInt, optString, scaleRgb, ConfigError, TransportError, describeNetError, hostPort } from './util.js';

export const TYPE = 'openrgb';
export const KEYS = ['host', 'port', 'devices', 'brightness', 'clientName', 'pulse', 'pulsePeriodMs'];

/** Pulso: el del widget dura 1,6 s (animación `pulse` de daemon/widget.js). */
export const PULSE_PERIOD_MS = 1600;
/** Escrituras por segundo: suave a la vista y poco tráfico para el servidor SDK. */
export const PULSE_FPS = 15;
/** Brillo mínimo del pulso, como fracción del máximo (`brightness`). */
export const PULSE_MIN = 0.3;

export const PROTOCOL_VERSION = 4;
export const MAGIC = 'ORGB';
export const HEADER_SIZE = 16;
export const PKT = Object.freeze({
  REQUEST_CONTROLLER_COUNT: 0,
  REQUEST_CONTROLLER_DATA: 1,
  REQUEST_PROTOCOL_VERSION: 40,
  SET_CLIENT_NAME: 50,
  DEVICE_LIST_UPDATED: 100,
  UPDATELEDS: 1050,
  SETCUSTOMMODE: 1100,
});
const MAX_PACKET = 16 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Codificación

export function encodePacket(devIdx, packetId, data = Buffer.alloc(0)) {
  const header = Buffer.alloc(HEADER_SIZE);
  header.write(MAGIC, 0, 'ascii');
  header.writeUInt32LE(devIdx >>> 0, 4);
  header.writeUInt32LE(packetId >>> 0, 8);
  header.writeUInt32LE(data.length, 12);
  return Buffer.concat([header, data]);
}

export function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0, 0);
  return b;
}

export function encodeClientName(name) {
  return encodePacket(0, PKT.SET_CLIENT_NAME, Buffer.from(`${name}\0`, 'utf8'));
}

/** UPDATELEDS: data_size u32 (incluye sus propios 4 bytes) | num_colors u16 | num_colors × [R, G, B, 0]. */
export function encodeUpdateLeds(devIdx, [r, g, b], count) {
  const size = 4 + 2 + 4 * count;
  const data = Buffer.alloc(size);
  data.writeUInt32LE(size, 0);
  data.writeUInt16LE(count, 4);
  for (let i = 0; i < count; i++) {
    const o = 6 + 4 * i;
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = 0;
  }
  return encodePacket(devIdx, PKT.UPDATELEDS, data);
}

// ---------------------------------------------------------------------------
// Decodificación

/** Junta los trozos que llegan por el socket y devuelve paquetes completos. */
export class PacketReader {
  #buf = Buffer.alloc(0);

  push(chunk) {
    this.#buf = this.#buf.length ? Buffer.concat([this.#buf, chunk]) : chunk;
    const out = [];
    while (this.#buf.length >= HEADER_SIZE) {
      if (this.#buf.toString('ascii', 0, 4) !== MAGIC) throw new Error('cabecera inválida (no empieza con ORGB)');
      const size = this.#buf.readUInt32LE(12);
      if (size > MAX_PACKET) throw new Error(`paquete demasiado grande (${size} bytes)`);
      if (this.#buf.length < HEADER_SIZE + size) break;
      out.push({
        devIdx: this.#buf.readUInt32LE(4),
        id: this.#buf.readUInt32LE(8),
        data: this.#buf.subarray(HEADER_SIZE, HEADER_SIZE + size),
      });
      this.#buf = this.#buf.subarray(HEADER_SIZE + size);
    }
    return out;
  }
}

class Cursor {
  constructor(buf) {
    this.buf = buf;
    this.pos = 0;
  }
  need(n) {
    if (this.pos + n > this.buf.length) throw new RangeError(`datos de controlador truncados (byte ${this.pos})`);
  }
  u16() {
    this.need(2);
    const v = this.buf.readUInt16LE(this.pos);
    this.pos += 2;
    return v;
  }
  u32() {
    this.need(4);
    const v = this.buf.readUInt32LE(this.pos);
    this.pos += 4;
    return v;
  }
  i32() {
    this.need(4);
    const v = this.buf.readInt32LE(this.pos);
    this.pos += 4;
    return v;
  }
  skip(n) {
    this.need(n);
    this.pos += n;
  }
  /** u16 con el largo (incluye el \0 final) y los bytes. */
  str() {
    const len = this.u16();
    this.need(len);
    let end = this.pos + len;
    if (len > 0 && this.buf[end - 1] === 0) end -= 1;
    const s = this.buf.toString('utf8', this.pos, end);
    this.pos += len;
    return s;
  }
}

/**
 * Datos de un controlador (respuesta a REQUEST_CONTROLLER_DATA) en la versión
 * `version` (0 a 4). Devuelve lo necesario: nombre, zonas y cantidad de LEDs/colores.
 */
export function parseControllerData(data, version) {
  if (version > PROTOCOL_VERSION) throw new Error(`versión de protocolo ${version} no soportada`);
  const c = new Cursor(data);
  const size = c.u32();
  if (size > data.length) throw new RangeError(`data_size (${size}) mayor que el paquete (${data.length})`);
  const type = c.i32();
  const name = c.str();
  const vendor = version >= 1 ? c.str() : '';
  c.str(); // description
  c.str(); // version
  c.str(); // serial
  const location = c.str();
  const numModes = c.u16();
  c.i32(); // active_mode
  for (let i = 0; i < numModes; i++) {
    c.str(); // name
    c.i32(); // value
    c.u32(); // flags
    c.skip(8); // speed_min, speed_max
    if (version >= 3) c.skip(8); // brightness_min, brightness_max
    c.skip(8); // colors_min, colors_max
    c.u32(); // speed
    if (version >= 3) c.u32(); // brightness
    c.u32(); // direction
    c.u32(); // color_mode
    c.skip(4 * c.u16()); // colors
  }
  const zones = [];
  const numZones = c.u16();
  for (let i = 0; i < numZones; i++) {
    const zname = c.str();
    c.i32(); // type
    c.skip(8); // leds_min, leds_max
    const ledsCount = c.u32();
    c.skip(c.u16()); // matrix: height u32 + width u32 + datos (el largo incluye todo)
    if (version >= 4) {
      const numSegments = c.u16();
      for (let s = 0; s < numSegments; s++) {
        c.str(); // name
        c.i32(); // type
        c.skip(8); // start_idx, leds_count
      }
    }
    zones.push({ name: zname, ledsCount });
  }
  const numLeds = c.u16();
  for (let i = 0; i < numLeds; i++) {
    c.str(); // name
    c.u32(); // value
  }
  const numColors = c.u16();
  c.skip(4 * numColors);
  return { type, name, vendor, location, zones, numLeds, numColors };
}

// ---------------------------------------------------------------------------
// Conexión

class Connection {
  #socket = null;
  #reader = new PacketReader();
  #waiters = [];
  #closedByUs = false;
  #where;
  alive = false;
  version = 0;

  constructor({ host, port, onLost, onDevicesChanged }) {
    this.host = host;
    this.port = port;
    this.#where = hostPort(host, port);
    this.onLost = onLost;
    this.onDevicesChanged = onDevicesChanged;
  }

  /** Conecta y negocia la versión. Si `signal` aborta, corta la conexión. */
  async open({ signal, clientName, versionTimeoutMs }) {
    await new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new TransportError('cancelado'));
      const socket = net.connect({ host: this.host, port: this.port });
      this.#socket = socket;
      socket.setNoDelay(true);
      const onAbort = () => {
        socket.destroy();
        reject(new TransportError('cancelado'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      socket.once('connect', () => {
        signal?.removeEventListener('abort', onAbort);
        this.alive = true;
        resolve();
      });
      socket.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        this.#fail(new TransportError(describeNetError(err, this.#where)));
        reject(new TransportError(describeNetError(err, this.#where)));
      });
      socket.on('close', () => this.#fail(new TransportError(`OpenRGB (${this.#where}) cerró la conexión`)));
      socket.on('data', (chunk) => this.#onData(chunk));
    });
    const guard = this.#guard(signal);
    try {
      let server = 0;
      try {
        const res = await this.request(0, PKT.REQUEST_PROTOCOL_VERSION, u32(PROTOCOL_VERSION), { timeoutMs: versionTimeoutMs });
        server = res.data.length >= 4 ? res.data.readUInt32LE(0) : 0;
      } catch (err) {
        if (!(err instanceof VersionTimeout)) throw err;
        server = 0; // servidor v0: no contesta este paquete
      }
      this.version = Math.min(server, PROTOCOL_VERSION);
      await this.write(encodeClientName(clientName));
    } finally {
      guard();
    }
  }

  /** Lista de controladores con nombre y cantidad de LEDs. */
  async listControllers(signal) {
    const guard = this.#guard(signal);
    try {
      const countRes = await this.request(0, PKT.REQUEST_CONTROLLER_COUNT);
      const count = countRes.data.readUInt32LE(0);
      const list = [];
      for (let i = 0; i < count; i++) {
        const payload = this.version >= 1 ? u32(this.version) : Buffer.alloc(0);
        const res = await this.request(i, PKT.REQUEST_CONTROLLER_DATA, payload);
        const info = parseControllerData(res.data, this.version);
        list.push({ index: i, name: info.name, leds: info.numColors });
      }
      return list;
    } finally {
      guard();
    }
  }

  /** Manda un paquete y espera la respuesta con el mismo id (y dev_idx). */
  request(devIdx, id, data, { timeoutMs } = {}) {
    if (!this.alive) return Promise.reject(new TransportError('sin conexión con OpenRGB'));
    return new Promise((resolve, reject) => {
      const waiter = { devIdx, id, resolve, reject, timer: null };
      if (timeoutMs) {
        waiter.timer = setTimeout(() => {
          this.#waiters = this.#waiters.filter((w) => w !== waiter);
          reject(new VersionTimeout());
        }, timeoutMs);
      }
      this.#waiters.push(waiter);
      this.#socket.write(encodePacket(devIdx, id, data), (err) => {
        if (err) reject(new TransportError(describeNetError(err, this.#where)));
      });
    });
  }

  /**
   * Escribe sin esperar (para el pulso). Devuelve false si no hay conexión; `done`
   * se llama cuando los bytes salieron o la escritura falló. Los errores del socket
   * ya los atiende el handler de 'error' (→ onLost), así que acá no se lanza nada.
   */
  send(buf, done) {
    if (!this.alive) return false;
    this.#socket.write(buf, () => done?.());
    return true;
  }

  /** Escribe y resuelve cuando el sistema aceptó los bytes. */
  write(buf) {
    if (!this.alive) return Promise.reject(new TransportError('sin conexión con OpenRGB'));
    return new Promise((resolve, reject) => {
      this.#socket.write(buf, (err) => (err ? reject(new TransportError(describeNetError(err, this.#where))) : resolve()));
    });
  }

  destroy() {
    this.#closedByUs = true;
    this.#socket?.destroy();
    this.#fail(new TransportError('conexión cerrada'));
  }

  // Si el gestor aborta (timeout), la conexión queda en un estado desconocido: se corta.
  #guard(signal) {
    if (!signal) return () => {};
    const onAbort = () => this.destroy();
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    return () => signal.removeEventListener('abort', onAbort);
  }

  #onData(chunk) {
    let packets;
    try {
      packets = this.#reader.push(chunk);
    } catch (err) {
      this.#socket.destroy();
      this.#fail(new TransportError(`respuesta inválida de OpenRGB: ${err.message}`));
      return;
    }
    for (const p of packets) {
      if (p.id === PKT.DEVICE_LIST_UPDATED) {
        this.onDevicesChanged?.();
        continue;
      }
      const i = this.#waiters.findIndex((w) => w.id === p.id && (p.id !== PKT.REQUEST_CONTROLLER_DATA || w.devIdx === p.devIdx));
      if (i === -1) continue; // respuesta que nadie espera (p. ej. tardía): se ignora
      const [w] = this.#waiters.splice(i, 1);
      clearTimeout(w.timer);
      w.resolve(p);
    }
  }

  #fail(err) {
    const wasAlive = this.alive;
    this.alive = false;
    const waiters = this.#waiters;
    this.#waiters = [];
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.reject(err);
    }
    if (wasAlive && !this.#closedByUs) this.onLost?.(err);
  }
}

class VersionTimeout extends Error {
  constructor() {
    super('el servidor no contestó la versión del protocolo');
  }
}

// ---------------------------------------------------------------------------
// Adaptador

export function validate(raw) {
  const devices = raw.devices;
  if (devices !== undefined) {
    const ok =
      Array.isArray(devices) &&
      devices.every((d) => (Number.isInteger(d) && d >= 0) || (typeof d === 'string' && d.trim() !== ''));
    if (!ok) throw new ConfigError('"devices" debe ser una lista de índices (0, 1…) o de partes del nombre ("keyboard")');
  }
  return {
    host: requireHost(raw, 'host', '127.0.0.1'),
    port: optInt(raw, 'port', { min: 1, max: 65535, def: 6742 }),
    devices: devices?.length ? devices.map((d) => (typeof d === 'string' ? d.trim() : d)) : null,
    brightness: optInt(raw, 'brightness', { min: 0, max: 255, def: 255 }),
    clientName: optString(raw, 'clientName', { def: 'claude-light' }),
    pulse: optBool(raw, 'pulse', false),
    pulsePeriodMs: optInt(raw, 'pulsePeriodMs', { min: 500, max: 60_000, def: PULSE_PERIOD_MS }),
  };
}

function optBool(raw, key, def) {
  const v = raw[key];
  if (v === undefined) return def;
  if (typeof v !== 'boolean') throw new ConfigError(`"${key}" debe ser true o false`);
  return v;
}

/**
 * Factor de brillo del pulso a los `t` ms: 1 al empezar, PULSE_MIN a la mitad del
 * período y de vuelta a 1, con una curva coseno (suave en los extremos).
 */
export function pulseFactor(t, periodMs, min = PULSE_MIN) {
  const phase = (t % periodMs) / periodMs;
  return min + ((1 - min) * (1 + Math.cos(2 * Math.PI * phase))) / 2;
}

/** ¿El dispositivo entra en la selección? Índice exacto o parte del nombre (sin mayúsculas). */
export function matchesDevice(dev, selection) {
  if (!selection) return true;
  return selection.some((s) => (typeof s === 'number' ? s === dev.index : dev.name.toLowerCase().includes(s.toLowerCase())));
}

export function describe(adapter) {
  return `OpenRGB SDK en ${adapter.where}`;
}

export function create(opts, ctx) {
  const where = hostPort(opts.host, opts.port);
  const versionTimeoutMs = opts.versionTimeoutMs ?? 1000;
  // Intervalo entre escrituras del pulso; `pulseIntervalMs` solo lo usan los tests.
  const pulseIntervalMs = opts.pulseIntervalMs ?? Math.round(1000 / PULSE_FPS);
  let conn = null;
  let devices = null;
  let devicesDirty = true;
  let customMode = new Set();
  let lastDeviceSummary = null;

  // Pulso en curso: { conn, rgb, start, last, inFlight, timer } o null.
  let pulse = null;

  function stopPulse() {
    if (!pulse) return;
    clearInterval(pulse.timer);
    pulse = null;
  }

  function startPulse(c, rgb) {
    stopPulse();
    const p = { conn: c, rgb, start: Date.now(), last: null, inFlight: 0, timer: null };
    p.timer = setInterval(() => pulseTick(p), pulseIntervalMs);
    p.timer.unref?.();
    pulse = p;
  }

  // Todo síncrono: las escrituras de un cuadro entran juntas al socket, así un
  // setState posterior siempre queda detrás y nunca se mezcla con un cuadro viejo.
  function pulseTick(p) {
    if (pulse !== p) return;
    if (conn !== p.conn || !p.conn.alive || devicesDirty) return; // lo retoma el próximo setState
    if (p.inFlight > 0) return; // el cuadro anterior todavía no salió: no se acumula
    const f = pulseFactor(Date.now() - p.start, opts.pulsePeriodMs);
    const color = scaleRgb(p.rgb, Math.round(opts.brightness * f));
    if (p.last && color.every((v, i) => v === p.last[i])) return;
    p.last = color;
    for (const d of devices) {
      if (!customMode.has(d.index)) continue;
      p.inFlight += 1;
      const sent = p.conn.send(encodeUpdateLeds(d.index, color, d.leds), () => {
        p.inFlight -= 1;
      });
      if (!sent) {
        p.inFlight -= 1;
        return;
      }
    }
  }

  const onLost = (err) => {
    stopPulse();
    conn = null;
    ctx.log(`${err.message}; se reconecta en el próximo intento`);
    ctx.invalidate();
  };
  const onDevicesChanged = () => {
    devicesDirty = true;
    ctx.invalidate();
  };

  async function ensureReady(signal) {
    if (!conn || !conn.alive) {
      conn?.destroy();
      const c = new Connection({ host: opts.host, port: opts.port, onLost, onDevicesChanged });
      conn = c;
      try {
        await c.open({ signal, clientName: opts.clientName, versionTimeoutMs });
      } catch (err) {
        c.destroy();
        if (conn === c) conn = null;
        throw err;
      }
      devicesDirty = true;
    }
    if (devicesDirty) {
      const all = await conn.listControllers(signal);
      devicesDirty = false;
      customMode = new Set();
      devices = all.filter((d) => d.leds > 0 && matchesDevice(d, opts.devices));
      const summary = devices.map((d) => `${d.index}: ${d.name} (${d.leds} LEDs)`).join('; ') || 'ninguno';
      if (summary !== lastDeviceSummary) {
        lastDeviceSummary = summary;
        ctx.log(`protocolo v${conn.version}, dispositivos: ${summary}` + (all.length !== devices.length ? ` (de ${all.length})` : ''));
      }
    }
  }

  return {
    where,
    /** ¿Hay un pulso andando? (para tests y diagnóstico) */
    get pulsing() {
      return pulse !== null;
    },
    async init() {},
    async setState(state, { rgb, signal }) {
      stopPulse(); // antes de cualquier await: lo que se escriba después es el estado nuevo
      const color = scaleRgb(rgb, opts.brightness);
      const pulsing = opts.pulse && state === 'working';
      if (ctx.dryRun) {
        const target = opts.devices ? `dispositivos ${JSON.stringify(opts.devices)}` : 'todos los dispositivos';
        const extra = pulsing ? `, con pulso en working cada ${opts.pulsePeriodMs} ms` : '';
        ctx.log(`(dry-run) OpenRGB ${where}: SETCUSTOMMODE + UPDATELEDS rgb(${color.join(', ')}) en ${target}${extra}`);
        return;
      }
      await ensureReady(signal);
      const c = conn;
      for (const d of devices) {
        if (!customMode.has(d.index)) {
          await c.write(encodePacket(d.index, PKT.SETCUSTOMMODE));
          customMode.add(d.index);
        }
        await c.write(encodeUpdateLeds(d.index, color, d.leds));
      }
      if (pulsing && !signal?.aborted && conn === c && c.alive) startPulse(c, rgb);
    },
    async close() {
      stopPulse();
      const c = conn;
      conn = null;
      c?.destroy();
    },
  };
}
