// PLANTILLA (no se carga por defecto): Philips Hue por la API local del bridge (v1).
//
// Qué falta para usarla:
// 1. Crear un usuario de la API en el bridge: apretar el botón del bridge y, dentro
//    de los 30 s, `curl -X POST http://<bridge>/api -d '{"devicetype":"claude-light#pc"}'`.
//    La respuesta trae "username": va en config.json como "username" (es un secreto).
// 2. Averiguar el id de la luz o del grupo: GET http://<bridge>/api/<username>/lights
//    (o /groups). Ponerlo en "light" (o "group").
// 3. Los bridges actuales también aceptan HTTPS con un certificado propio del
//    bridge; esta plantilla usa HTTP en la red local. Para la API v2 (CLIP v2,
//    /clip/v2/resource/light) habría que cambiar URL, cabecera
//    `hue-application-key` y el formato del cuerpo.
// 4. Registrar el tipo en daemon/adapters/index.js (ADAPTER_TYPES) y probar con el
//    bridge real (no se probó con hardware).
//
// La API v1 recibe el color en el espacio CIE xy; la conversión de abajo es la que
// publica la documentación de Hue (sRGB → XYZ con corrección gamma), sin ajustar
// al gamut de cada lámpara (el bridge recorta al más cercano).
// En working se usa `"alert": "lselect"` (parpadeo suave ~15 s) como aproximación de
// «respirar»; en los demás estados `"alert": "none"`.
//
// Ejemplo en config.json:
//   { "type": "hue", "host": "192.168.1.20", "username": "…", "light": 3, "brightness": 200 }

import { postJson, requireHost, optInt, optString, ConfigError } from '../util.js';

export const TYPE = 'hue';
export const KEYS = ['host', 'username', 'light', 'group', 'brightness'];

export function validate(raw) {
  const light = optInt(raw, 'light', { min: 1, max: 1000, def: null });
  const group = optInt(raw, 'group', { min: 0, max: 1000, def: null });
  if ((light === null) === (group === null)) throw new ConfigError('poné "light" o "group" (uno de los dos)');
  return {
    host: requireHost(raw),
    username: optString(raw, 'username', { required: true }),
    light,
    group,
    brightness: optInt(raw, 'brightness', { min: 1, max: 254, def: 200 }),
  };
}

export function rgbToXy([r, g, b]) {
  const lin = (c) => {
    const v = c / 255;
    return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const X = R * 0.664511 + G * 0.154324 + B * 0.162028;
  const Y = R * 0.283881 + G * 0.668433 + B * 0.047685;
  const Z = R * 0.000088 + G * 0.07231 + B * 0.986039;
  const sum = X + Y + Z;
  if (sum === 0) return [0.3127, 0.329]; // negro: punto blanco, con brillo bajo
  return [Number((X / sum).toFixed(4)), Number((Y / sum).toFixed(4))];
}

export function describe() {
  return 'Philips Hue (plantilla)';
}

export function create(opts, ctx) {
  const path =
    opts.light !== null ? `lights/${opts.light}/state` : `groups/${opts.group}/action`;
  const url = `http://${opts.host}/api/${opts.username}/${path}`;
  const masked = `http://${opts.host}/api/…/${path}`;
  return {
    async init() {},
    async setState(state, { rgb, signal }) {
      const body = { on: true, bri: opts.brightness, xy: rgbToXy(rgb), alert: state === 'working' ? 'lselect' : 'none' };
      if (ctx.dryRun) {
        ctx.log(`(dry-run) PUT ${masked} ${JSON.stringify(body)}`);
        return;
      }
      // Ojo: la API v1 responde 200 aunque el comando falle; el detalle viene en el
      // cuerpo como [{"error": …}]. Habría que revisarlo para dar errores claros.
      await postJson(url, body, { signal, method: 'PUT' });
    },
    async close() {},
  };
}
