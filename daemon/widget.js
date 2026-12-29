// HTML autocontenido del círculo luminoso (GET /widget).

export const DEFAULT_WIDGET_SIZE = 64;
const MIN_SIZE = 8;
const MAX_SIZE = 1024;

export function parseWidgetSize(raw) {
  const n = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(n)) return DEFAULT_WIDGET_SIZE;
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, n));
}

// JSON seguro para incrustar dentro de <script>.
const scriptJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** `project`: si viene, el círculo solo mira las sesiones de ese proyecto. */
export function renderWidget({ size = DEFAULT_WIDGET_SIZE, colors, project = null }) {
  const colorsJson = scriptJson(colors);
  const projectJson = scriptJson(project);
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Claude Light</title>
<style>
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
  body { display: flex; align-items: center; justify-content: center; }
  #light {
    --size: ${size}px;
    --c: ${colors.idle};
    box-sizing: border-box;
    width: var(--size);
    height: var(--size);
    border-radius: 50%;
    background: var(--c);
    box-shadow: 0 0 calc(var(--size) * 0.35) calc(var(--size) * 0.08) var(--c);
    transition: background-color .4s ease, box-shadow .4s ease, opacity .4s ease;
  }
  /* #8a8a8a llega a 3:1 contra un fondo oscuro y también contra uno claro. El relleno va al 70 %
     con color-mix porque opacity apagaría también el borde. */
  #light.idle {
    --fill: color-mix(in srgb, var(--c) 70%, transparent);
    background: var(--fill);
    box-shadow: 0 0 calc(var(--size) * 0.12) 0 var(--fill);
    border: max(1.5px, calc(var(--size) * 0.05)) solid #8a8a8a;
    opacity: 1;
  }
  #light.working { animation: pulse 1.6s ease-in-out infinite; }
  /* Igual que offline.html de la app: se ve lo mismo al arrancar que al caerse el daemon. */
  #light.offline {
    background: transparent;
    border: max(2px, calc(var(--size) * 0.08)) dashed #8a8a8a;
    box-shadow: none;
    animation: none;
  }
  /* Hasta que llega el primer estado, con la misma demora que offline.html: sin ella el aro
     se vería un instante en cada carga. */
  #light.connecting { animation: aparecer 200ms ease-out 400ms backwards; }
  @keyframes aparecer { from { opacity: 0; } to { opacity: 1; } }
  @keyframes pulse {
    0%, 100% { transform: scale(.86); opacity: .6; }
    50%      { transform: scale(1);   opacity: 1; }
  }
  @media (prefers-reduced-motion: reduce) {
    #light.working { animation-duration: 4s; }
  }
</style>
</head>
<body>
<div id="light" class="offline connecting" role="img" aria-label="Claude Light" title="Claude Light: conectando…"></div>
<script>
(() => {
  const COLORS = ${colorsJson};
  const PROJECT = ${projectJson};
  const NAME = PROJECT ? 'Claude Light · ' + PROJECT : 'Claude Light (todas las sesiones)';
  const EVENTS_URL = PROJECT ? '/events?project=' + encodeURIComponent(PROJECT) : '/events';
  const LABELS = { idle: 'en reposo', working: 'trabajando', waiting: 'esperando', done: 'terminó' };
  const el = document.getElementById('light');
  let current = 'idle';
  document.title = NAME;

  function render(snap) {
    current = snap.state in COLORS ? snap.state : 'idle';
    el.className = current;
    el.style.setProperty('--c', COLORS[current]);
    const sessions = snap.sessions || [];
    const lines = [NAME + ': ' + LABELS[current]];
    if (!sessions.length) lines.push(PROJECT ? 'sin sesiones activas de este proyecto' : 'sin sesiones activas');
    for (const s of sessions) {
      lines.push((s.project || s.id) + ': ' + (LABELS[s.state] || s.state));
    }
    el.title = lines.join('\\n');
    el.setAttribute('aria-label', lines[0]);
  }

  function offline() {
    el.className = 'offline';
    el.title = NAME + ': sin conexión con el daemon';
    el.setAttribute('aria-label', el.title);
  }

  let es;
  function connect() {
    es = new EventSource(EVENTS_URL);
    es.addEventListener('state', (e) => {
      try { render(JSON.parse(e.data)); } catch {}
    });
    es.onerror = () => {
      offline();
      // EventSource reintenta solo; si se cerró del todo, se vuelve a abrir.
      if (es.readyState === EventSource.CLOSED) setTimeout(connect, 3000);
    };
  }
  connect();
})();
</script>
</body>
</html>
`;
}
