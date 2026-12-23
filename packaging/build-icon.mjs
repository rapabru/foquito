// Dibuja el ícono de la app en dist/icon.png: el círculo de la bandeja, en grande.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { DEFAULTS } from '../daemon/config.js';
import { circleBitmap, hexToRgb } from '../widget-electron/lib/tray-icon.js';

const PX = 1024;
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'icon.png');

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

const color = Buffer.from(hexToRgb(DEFAULTS.colors.working));
const bitmap = circleBitmap(PX, DEFAULTS.colors.working);
const row = PX * 4 + 1; // cada fila lleva adelante el byte de filtro
const pixels = Buffer.alloc(PX * row);
for (let y = 0; y < PX; y++) {
  for (let x = 0; x < PX; x++) {
    const to = y * row + 1 + x * 4;
    color.copy(pixels, to);
    pixels[to + 3] = bitmap[(y * PX + x) * 4 + 3];
  }
}

const header = Buffer.alloc(13);
header.writeUInt32BE(PX, 0);
header.writeUInt32BE(PX, 4);
header.set([8, 6], 8); // 8 bits por canal, RGBA

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(
  OUT,
  Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]),
);
