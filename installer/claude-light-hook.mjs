#!/usr/bin/env node
// Hook de eventos: lee el JSON del evento por stdin y lo reenvía al daemon
// (POST /hook). Pase lo que pase, sale con 0 y no escribe nada: si el daemon
// está apagado o tarda, la sesión sigue como si el hook no existiera.
//
// Antes pregunta GET /health: el evento lleva el texto de los pedidos y, si otro
// programa ocupa el puerto, no tiene que llegarle. Cubre un puerto equivocado, no
// a un programa que se haga pasar por claude-light.
//
// Uso: node claude-light-hook.mjs [--port 7777]

import http from 'node:http';

const REQUEST_TIMEOUT_MS = 1000;
const HARD_LIMIT_MS = 2000;
const MAX_HEALTH_BYTES = 16 * 1024;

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
  // Un solo reloj para los dos pedidos: con uno para cada uno, un servidor lento
  // frenaría la sesión el doble.
  setTimeout(quit, REQUEST_TIMEOUT_MS);
  ifClaudeLight(() => sendEvent(body));
});

function ifClaudeLight(next) {
  // Sin agente, la conexión no se reusa: el POST no depende de que el servidor
  // la haya dejado abierta.
  const req = http.get({ host: '127.0.0.1', port, path: '/health', agent: false }, (res) => {
    // El daemon siempre manda Content-Length: exigirlo acota lo que se lee.
    const length = Number(res.headers['content-length'] ?? NaN);
    if (res.statusCode !== 200 || !(length <= MAX_HEALTH_BYTES)) quit();
    const parts = [];
    res.on('data', (c) => parts.push(c));
    res.on('error', quit);
    res.on('end', () => {
      // Si no es JSON, JSON.parse lanza y uncaughtException termina el proceso.
      if (JSON.parse(Buffer.concat(parts))?.name !== 'claude-light') quit();
      next();
    });
  });
  req.on('error', quit);
}

function sendEvent(body) {
  const req = http.request(
    {
      host: '127.0.0.1',
      port,
      path: '/hook',
      method: 'POST',
      // Con NODE_USE_ENV_PROXY, el agente global manda por HTTP_PROXY también lo que va
      // a 127.0.0.1; uno propio no.
      agent: false,
      headers: { 'Content-Type': 'application/json', 'Content-Length': body.length },
    },
    (res) => {
      res.resume();
      res.on('end', quit);
      res.on('error', quit);
    },
  );
  req.on('error', quit);
  req.end(body);
}
