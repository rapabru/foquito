#!/usr/bin/env node
// Hook de eventos: lee el JSON del evento por stdin y lo reenvía al daemon
// (POST /hook). Pase lo que pase, sale con 0 y no escribe nada: si el daemon
// está apagado o tarda, la sesión sigue como si el hook no existiera.
//
// Uso: node claude-light-hook.mjs [--port 7777]

import http from 'node:http';

const REQUEST_TIMEOUT_MS = 1000;
const HARD_LIMIT_MS = 2000;

const quit = () => process.exit(0);
process.on('uncaughtException', quit);
process.on('unhandledRejection', quit);
setTimeout(quit, HARD_LIMIT_MS);

function portFromArgs(argv) {
  const i = argv.indexOf('--port');
  const raw = i !== -1 ? argv[i + 1] : process.env.CLAUDE_LIGHT_PORT;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : 7777;
}

const port = portFromArgs(process.argv.slice(2));
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('error', quit);
process.stdin.on('end', () => {
  const body = Buffer.concat(chunks);
  if (body.length === 0) quit();
  const req = http.request(
    {
      host: '127.0.0.1',
      port,
      path: '/hook',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': body.length },
      timeout: REQUEST_TIMEOUT_MS,
    },
    (res) => {
      res.resume();
      res.on('end', quit);
      res.on('error', quit);
    },
  );
  req.on('timeout', () => req.destroy());
  req.on('error', quit);
  req.end(body);
});
