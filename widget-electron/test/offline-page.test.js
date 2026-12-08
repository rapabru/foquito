import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const html = readFileSync(fileURLToPath(new URL('../offline.html', import.meta.url)), 'utf8');
const toMs = (n, unit) => Number(n) * (unit === 's' ? 1000 : 1);

test('offline.html: el círculo aparece tras una demora y termina en su opacidad de siempre', () => {
  const rule = html.match(/#light\s*\{[^}]*\}/)[0];
  assert.match(rule, /opacity:\s*\.25/);
  const anim = rule.match(/animation:\s*(\w+)\s+([\d.]+)(ms|s)\s+[\w-]+\s+([\d.]+)(ms|s)\s+both/);
  assert.ok(anim, 'animation: <nombre> <duración> <curva> <demora> both');
  assert.ok(toMs(anim[4], anim[5]) >= 300, 'la demora tiene que tapar el arranque en frío');
  assert.ok(toMs(anim[2], anim[3]) <= 400, 'el fundido es corto');
  const kf = html.match(new RegExp(`@keyframes\\s+${anim[1]}\\s*\\{([^@]*?\\})\\s*\\}`))[1];
  assert.match(kf, /from\s*\{\s*opacity:\s*0/);
  assert.match(kf, /to\s*\{\s*opacity:\s*\.25/);
});

test('offline.html: con prefers-reduced-motion no hay fundido pero la demora sigue', () => {
  const media = html.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*\{[^}]*\}\s*\}/)?.[0];
  assert.ok(media, 'falta la regla para prefers-reduced-motion');
  assert.match(media, /animation-duration:\s*(0|1)m?s/);
  assert.doesNotMatch(media, /animation-delay/);
});

test('offline.html: sigue sin scripts y con la CSP original', () => {
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"/);
});
