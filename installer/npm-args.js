// Opciones que npm se queda cuando PowerShell pierde el `--`.
//
// En PowerShell, `npm` es el shim npm.ps1, y PowerShell se come el `--` de
// `npm run <script> -- --opción`. Entonces npm toma las opciones como configuración
// propia: no llegan al script en argv, sino en el entorno, como npm_config_<opción>.
// Lo peligroso es perder --dry-run, porque el comando haría el cambio de verdad. Por
// eso las opciones sin valor se recuperan. Las que llevan valor no se pueden
// reconstruir con certeza, así que cortan con un mensaje claro.

const envName = (option) => `npm_config_${option.replaceAll('-', '_')}`;

/**
 * Devuelve { argv, notes }: argv con las opciones sin valor (`flags`) que npm se
 * quedó, y una nota por cada una. Lanza un Error si npm se quedó con alguna de las
 * opciones con valor (`values`). Fuera de `npm run` devuelve argv tal cual.
 */
export function recoverNpmArgs(argv, env = process.env, { flags = [], values = [] } = {}) {
  if (!env?.npm_lifecycle_event) return { argv, notes: [] };
  const missing = (option) => !argv.some((a) => a === `--${option}` || a.startsWith(`--${option}=`));

  const lostValues = values.filter((o) => missing(o) && env[envName(o)] !== undefined && env[envName(o)] !== '');
  if (lostValues.length) {
    const shown = lostValues.map((o) => `--${o}`).join(', ');
    const script = env.npm_lifecycle_script ? `\`${env.npm_lifecycle_script} …\`` : 'el script con node';
    throw new Error(
      `npm se quedó con ${shown}: en PowerShell, \`npm run … -- …\` pierde el \`--\`. ` +
        `Corré ${script} directamente, o usá npm.cmd en lugar de npm.`,
    );
  }

  const out = [...argv];
  const notes = [];
  for (const o of flags) {
    if (missing(o) && env[envName(o)] === 'true') {
      out.push(`--${o}`);
      notes.push(`Nota: npm se quedó con --${o} (en PowerShell, \`npm run … -- …\` pierde el \`--\`); se aplica igual.`);
    }
  }
  return { argv: out, notes };
}
