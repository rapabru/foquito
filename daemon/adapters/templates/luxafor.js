// PLANTILLA (no se carga por defecto): Luxafor (Flag, Orb, Bluetooth…).
//
// El Luxafor Flag es un dispositivo USB HID y Node no trae HID entre sus módulos
// nativos; agregar una dependencia (node-hid) va contra la regla del daemon. Por eso
// la plantilla usa el **webhook de Luxafor**: la app oficial de Luxafor, abierta en
// la misma computadora, recibe la orden desde la nube y cambia el color.
//
// Qué falta para usarla:
// 1. Instalar la app de Luxafor y copiar el «Webhook ID» (en la app: Webhook).
//    Va en config.json como "userId" (es un secreto).
// 2. Confirmar la URL y el formato en la documentación actual de Luxafor
//    (https://luxafor.com/webhook-api/); al escribir esto eran
//    POST https://api.luxafor.com/webhook/v1/actions/solid_color con
//    { "userId": "…", "actionFields": { "color": "custom", "custom_color": "rrggbb" } }
//    y …/actions/blink para parpadear.
// 3. Registrar el tipo en daemon/adapters/index.js (ADAPTER_TYPES) y probar con el
//    dispositivo real (no se probó con hardware).
// Alternativa sin nube: HID directo (reporte de 8 bytes [1, 0xFF, r, g, b, 0, 0, 0]
// en el Flag), pero exige un módulo nativo de HID.
//
// Ejemplo en config.json:
//   { "type": "luxafor", "userId": "…" }

import { postJson, optString, ConfigError } from '../util.js';

export const TYPE = 'luxafor';
export const KEYS = ['userId', 'apiUrl'];

export function validate(raw) {
  const userId = optString(raw, 'userId', { required: true });
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new ConfigError('"userId" tiene caracteres inválidos');
  return {
    userId,
    apiUrl: optString(raw, 'apiUrl', { def: 'https://api.luxafor.com/webhook/v1/actions' }),
  };
}

export function buildRequest(state, color, opts) {
  const hex = color.slice(1);
  // En working parpadea (lo más parecido a «respirar» que ofrece el webhook).
  const action = state === 'working' ? 'blink' : 'solid_color';
  return { url: `${opts.apiUrl}/${action}`, body: { userId: opts.userId, actionFields: { color: 'custom', custom_color: hex } } };
}

export function describe() {
  return 'Luxafor webhook (plantilla)';
}

export function create(opts, ctx) {
  return {
    async init() {},
    async setState(state, { color, signal }) {
      const { url, body } = buildRequest(state, color, opts);
      if (ctx.dryRun) {
        ctx.log(`(dry-run) POST ${url} ${JSON.stringify({ ...body, userId: '…' })}`);
        return;
      }
      await postJson(url, body, { signal });
    },
    async close() {},
  };
}
