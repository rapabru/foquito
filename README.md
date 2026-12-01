# Claude Light

Una luz de estado que muestra qué está haciendo Claude Code. Aparece en pantalla
y, si quieres, en hardware RGB. Funciona en macOS y Windows.

| Estado    | Color           | Cuándo |
|-----------|-----------------|--------|
| `working` | azul, pulsando  | Claude está trabajando |
| `waiting` | ámbar           | necesita un permiso o tu respuesta |
| `done`    | verde           | terminó; vuelve a `idle` a los 10 s |
| `idle`    | gris tenue      | reposo |

## Cómo funciona

```
Hooks de Claude Code ──HTTP──▶ daemon local (127.0.0.1:7777)
                                 ├─ SSE  /events ──▶ widget Electron (Opción A)
                                 ├─ GET  /state  ──▶ widgets nativos (Opción B)
                                 └─ adaptadores de hardware (WLED, OpenRGB, Home Assistant…)
```

## Estructura

```
daemon/              servidor, máquina de estados y adaptadores
widget-electron/     Opción A: widget multiplataforma
widget-native/mac/   Opción B: Hammerspoon
widget-native/win/   Opción B: AutoHotkey v2
installer/           instalación de hooks y autoarranque
docs/                contrato HTTP y referencia de hooks
```

## Estado

En desarrollo. El avance está en [PLAN.md](PLAN.md) y el contrato del daemon en
[docs/http-contract.md](docs/http-contract.md).

Requisitos: Node.js 20 o superior.

## Arrancar el daemon

```
npm start          # o: node daemon/index.js
npm test
```

Escucha en `http://127.0.0.1:7777`. Para probarlo sin hooks:

```
curl http://127.0.0.1:7777/state/working
curl http://127.0.0.1:7777/state
```

El widget se ve abriendo `http://127.0.0.1:7777/widget` en el navegador. Por
defecto muestra el estado más urgente entre todas las sesiones; para mirar un solo
proyecto (el nombre de la carpeta donde se abrió la sesión), agregá `?project=`:

```
http://127.0.0.1:7777/widget?project=mi-proyecto
curl 'http://127.0.0.1:7777/state?project=mi-proyecto'
```

## Instalar los hooks

```
npm run install-hooks      # suma los hooks a ~/.claude/settings.json (con backup)
npm run uninstall-hooks    # los quita, sin tocar los demás
```

Opciones: `--dry-run` (muestra qué cambiaría), `--settings <ruta>` y `--port <n>`.
El backup queda junto al archivo, como `settings.json.claude-light-<fecha>.bak`.
Los hooks ejecutan `node installer/claude-light-hook.mjs`: si mueves el repo,
vuelve a correr `npm run install-hooks`. Si el daemon está apagado, el hook no
hace nada y la sesión sigue igual.

## Configuración

Copia `config.example.json` a `config.json` y ajústalo. `config.json` no se
versiona, porque puede contener IPs o tokens de tu red.
