// Menú de la bandeja como plantilla pura (se prueba sin Electron).

import { CORNERS, SIZES } from './prefs.js';
import { PALETTE, STATES } from './colors.js';

export const STATE_LABELS = { idle: 'en reposo', working: 'trabajando', waiting: 'esperando', done: 'terminó' };
const CORNER_LABELS = {
  'top-left': 'Arriba a la izquierda',
  'top-right': 'Arriba a la derecha',
  'bottom-left': 'Abajo a la izquierda',
  'bottom-right': 'Abajo a la derecha',
};
const SIZE_LABELS = { 24: 'Muy chica', 32: 'Chica', 48: 'Mediana', 64: 'Grande', 96: 'Muy grande' };

/** Proyectos activos (sin repetir, en orden alfabético), más el elegido aunque no tenga sesiones. */
export function projectChoices(snapshot, selected) {
  const names = new Map();
  for (const s of snapshot?.sessions ?? []) {
    if (typeof s.project === 'string' && s.project) names.set(s.project.toLowerCase(), s.project);
  }
  if (selected && !names.has(selected.toLowerCase())) names.set(selected.toLowerCase(), selected);
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

/** Línea de estado de arriba del menú: qué se mira y en qué estado está. `view` es el snapshot ya filtrado. */
export function statusLine({ online, view, prefs }) {
  if (!online || !view) return 'Sin conexión con el daemon';
  const n = view.sessions?.length ?? 0;
  const label = STATE_LABELS[view.state] ?? view.state;
  const who = prefs?.project ?? 'Todas las sesiones';
  return `${who}: ${label} · ${n === 1 ? '1 sesión' : `${n} sesiones`}`;
}

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Submenú «Colores»: por estado, el de config.json, la paleta u «Otro…».
 * `configColors`: los de config.json; `swatch(hex)`: ícono opcional de muestra.
 */
export function colorsSubmenu({ prefs, configColors = {}, swatch }, act) {
  const overrides = prefs.colors ?? {};
  const icon = (hex) => (swatch && hex ? { icon: swatch(hex) } : {});
  const setState = (state, hex) => {
    const next = { ...overrides };
    if (hex) next[state] = hex;
    else delete next[state];
    act.set({ colors: next });
  };
  const items = STATES.map((state) => {
    const current = overrides[state] ?? null;
    const custom = current !== null && !PALETTE.some((p) => p.hex === current);
    const base = configColors[state];
    return {
      label: capitalize(STATE_LABELS[state]),
      ...icon(current ?? base),
      submenu: [
        {
          label: base ? `Como en config.json (${base})` : 'Como en config.json',
          type: 'radio',
          checked: current === null,
          ...icon(base),
          click: () => setState(state, null),
        },
        { type: 'separator' },
        ...PALETTE.map((p) => ({
          label: p.name,
          type: 'radio',
          checked: current === p.hex,
          ...icon(p.hex),
          click: () => setState(state, p.hex),
        })),
        { type: 'separator' },
        {
          label: custom ? `Otro… (${current})` : 'Otro…',
          type: 'radio',
          checked: custom,
          ...(custom ? icon(current) : {}),
          click: () => act.pickColor?.(state),
        },
      ],
    };
  });
  items.push(
    { type: 'separator' },
    {
      label: 'Volver a los de config.json',
      enabled: Object.keys(overrides).length > 0,
      click: () => act.set({ colors: {} }),
    },
  );
  return items;
}

/**
 * `ctx`: { online, snapshot (sin filtrar), view (filtrado), prefs, displays: [{id, label}], version,
 *          configColors, swatch? }.
 * `act`: { set(patch), quit(), pickColor?(state) }.
 */
export function buildMenuTemplate(ctx, act) {
  const { prefs, displays = [] } = ctx;
  const sameProject = (p) => (prefs.project ?? '').toLowerCase() === p.toLowerCase();
  const choices = projectChoices(ctx.snapshot, prefs.project);
  const template = [
    { label: statusLine(ctx), enabled: false },
    { type: 'separator' },
    {
      label: 'Mostrar la luz',
      type: 'checkbox',
      checked: prefs.visible,
      click: () => act.set({ visible: !prefs.visible }),
    },
    {
      label: 'Mirar',
      submenu: [
        {
          label: 'Todas las sesiones',
          type: 'radio',
          checked: prefs.project === null,
          click: () => act.set({ project: null }),
        },
        ...(choices.length ? [{ type: 'separator' }] : []),
        ...choices.map((p) => ({
          label: p,
          type: 'radio',
          checked: prefs.project !== null && sameProject(p),
          click: () => act.set({ project: p }),
        })),
      ],
    },
    {
      label: 'Esquina',
      submenu: CORNERS.map((c) => ({
        label: CORNER_LABELS[c],
        type: 'radio',
        checked: prefs.corner === c,
        click: () => act.set({ corner: c }),
      })),
    },
    {
      label: 'Tamaño',
      submenu: SIZES.map((s) => ({
        label: `${SIZE_LABELS[s]} (${s} px)`,
        type: 'radio',
        checked: prefs.size === s,
        click: () => act.set({ size: s }),
      })),
    },
    { label: 'Colores', submenu: colorsSubmenu(ctx, act) },
  ];
  if (displays.length > 1) {
    template.push({
      label: 'Pantalla',
      submenu: [
        {
          label: 'La principal',
          type: 'radio',
          checked: prefs.displayId === null || !displays.some((d) => d.id === prefs.displayId),
          click: () => act.set({ displayId: null }),
        },
        { type: 'separator' },
        ...displays.map((d) => ({
          label: d.label,
          type: 'radio',
          checked: prefs.displayId === d.id,
          click: () => act.set({ displayId: d.id }),
        })),
      ],
    });
  }
  template.push(
    { type: 'separator' },
    { label: `Claude Light ${ctx.version ?? ''}`.trim(), enabled: false },
    { label: 'Salir', click: () => act.quit() },
  );
  return template;
}
