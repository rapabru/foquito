// Formato de salida de la CLI (lógica pura).

/** "hace 5 s", "hace 3 min", "hace 2 h 5 min", "hace 1 d". */
export function formatAgo(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `hace ${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `hace ${h} h ${min % 60} min` : `hace ${h} h`;
  return `hace ${Math.floor(h / 24)} d`;
}

function ago(iso, now) {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? formatAgo(now - t) : '';
}

/** Nombre que se muestra de una sesión: su proyecto o, si no tiene, su id. */
export function sessionLabel(s) {
  return s.project || `(sin proyecto: ${s.id})`;
}

/** Texto legible de un snapshot de `GET /state` (con o sin filtro por proyecto). */
export function formatStatus(snap, now = Date.now()) {
  const lines = [];
  const since = snap.since ? ` (${ago(snap.since, now)})` : '';
  if (snap.project) lines.push(`Proyecto ${snap.project}: ${snap.state}${since}`);
  else lines.push(`Estado global: ${snap.state}${since}`);

  const sessions = Array.isArray(snap.sessions) ? snap.sessions : [];
  if (sessions.length === 0) {
    lines.push(snap.project ? 'No hay sesiones de ese proyecto.' : 'No hay sesiones activas.');
    return lines.join('\n');
  }
  lines.push(sessions.length === 1 ? '1 sesión:' : `${sessions.length} sesiones:`);
  const labels = sessions.map(sessionLabel);
  const width = Math.max(...labels.map((l) => l.length));
  sessions.forEach((s, i) => {
    lines.push(`  ${String(s.state).padEnd(8)} ${labels[i].padEnd(width)}  ${ago(s.since, now)}`.trimEnd());
  });
  return lines.join('\n');
}
