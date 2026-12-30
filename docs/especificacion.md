# Especificación original del proyecto

> El proyecto se llamaba claude-light y hoy es Foquito. El texto queda como se escribió.

El encargo tal como se definió al empezar (2026-11-20). Las decisiones que se
tomaron después (contrato HTTP, eventos, nombres) están en `http-contract.md`; si
algo choca, gana lo decidido después.

## Objetivo

Una luz de estado en pantalla (y opcionalmente en hardware RGB) según lo que
haga Claude Code:

- `working`: trabajando (azul, pulsando)
- `waiting`: necesita permiso o input (ámbar)
- `done`: terminó (verde, vuelve a `idle` tras 10 s)
- `idle`: reposo (gris tenue)

Debe funcionar en **macOS y Windows**, con dos opciones de widget usables en paralelo:

- **Opción A:** widget Electron multiplataforma.
- **Opción B:** widgets nativos livianos (Hammerspoon en Mac, AutoHotkey v2 en Windows).

Hardware: WLED (tira LED), OpenRGB (teclado/mouse/RAM), y la puerta abierta para
Hue, Govee, Luxafor y Home Assistant.

## Arquitectura

```
Hooks ──HTTP──▶ daemon local (127.0.0.1:7777)
  ├─ SSE /events ──▶ widget Electron
  ├─ GET /state  ──▶ widgets nativos (polling)
  └─ adaptadores de hardware (plugins)
```

## Principios

1. Node.js 20+, **sin dependencias innecesarias** (el daemon solo usa módulos
   nativos). Código en ESM.
2. Todo debe andar en Mac y Windows: `node:path`, `node:os`; nada específico de
   un sistema salvo en los componentes nativos.
3. El daemon escucha **solo en 127.0.0.1**. Ningún secreto en el repo: la
   configuración de hardware va en `config.json` (ignorado) y se entrega
   `config.example.json`.
4. Los hooks siguen la documentación oficial vigente, sin asumir el formato.
5. Lo que no se pueda probar sin el hardware tiene modo `--dry-run` o
   simulación, y una lista de qué probar a mano.
6. Desarrollo por fases, con `PLAN.md` como checklist.

## Estructura objetivo

```
daemon/              servidor + máquina de estados + adaptadores
widget-electron/
widget-native/mac/   Hammerspoon
widget-native/win/   AutoHotkey v2
installer/           hooks + autoarranque
docs/
PLAN.md  README.md  config.example.json
```

## Fases

### Fase 0: Preparación
- Detectar SO, versión de Node y herramientas.
- Leer la doc de hooks y confirmar el formato.
- Estructura, `git init`, `.gitignore`, `PLAN.md`, README inicial.
- Proponer el contrato HTTP del daemon y esperar el OK.

### Fase 1: Daemon núcleo
- Máquina de estados con los 4 estados y temporizador `done → idle` configurable.
- Endpoints: `POST|GET /state/:estado`, `GET /state` (JSON con estado actual y
  sesiones), `GET /events` (SSE), `GET /widget` (HTML del círculo luminoso con
  pulso en `working`) y `GET /health`.
- **Multi-sesión:** los hooks mandan `session_id` y `cwd` (nombre del proyecto).
  El estado global es el de mayor prioridad: `waiting > working > done > idle`.
  Limpiar sesiones inactivas tras un timeout.
- Tests con `node:test`.
- Prueba: levantar el daemon y cambiar estados con `curl`.

### Fase 2: Hooks e instalador
- `installer/install-hooks` (Node, multiplataforma) que **fusiona** los hooks en
  `~/.claude/settings.json` sin pisar los existentes, hace backup antes y es
  idempotente.
- `uninstall` que revierte solo lo que instaló.
- Eventos: UserPromptSubmit → working, Notification → waiting, Stop → done (y
  evaluar SessionEnd/SubagentStop).
- Los hooks envían el JSON al daemon y **fallan en silencio** (nunca bloquean ni
  rompen la sesión si el daemon está caído, con timeout corto).
- Prueba: abrir una sesión, mandar un prompt y ver cambiar `GET /state`.

### Fase 3: Widget Electron (Opción A)
- Ventana sin bordes, transparente, siempre encima (nivel `screen-saver`),
  visible en todos los escritorios, click-through, sin ícono en taskbar/dock.
- Carga `/widget` del daemon; reconexión automática si el daemon cae.
- Ícono en bandeja/barra de menú: mover de esquina (4 posiciones), tamaño,
  mostrar/ocultar, salir. Persiste preferencias.
- Multi-monitor básico.
- Probar en el SO actual y decir qué verificar en el otro.

### Fase 4: Widgets nativos (Opción B)
- **Mac:** `init.lua` de Hammerspoon con canvas circular, polling a `/state`,
  pulso en `working`.
- **Windows:** AutoHotkey v2 con ventana click-through y polling a `/state`.
- Ambos con posición y tamaño configurables arriba del archivo, y README de
  instalación.

### Fase 5: Adaptadores de hardware
- Interfaz común (`init`, `setState`, `close`) cargada desde `config.json`, con
  reintentos y sin tumbar el daemon si uno falla.
- Implementar **WLED** (HTTP JSON, efecto `breathe` en working), **OpenRGB**
  (cliente SDK TCP 6742 o CLI: elegir la opción más robusta y justificarla) y
  **Home Assistant** (webhook genérico).
- Plantillas comentadas para Hue, Govee (LAN UDP) y Luxafor.
- Cada adaptador con `--dry-run` y colores configurables por estado.
- Probar con mocks y decir qué probar con el hardware real.

### Fase 6: Autoarranque
- **Mac:** plist de `launchd` (daemon + widget elegido).
- **Windows:** tarea programada o acceso directo en Inicio (daemon sin consola + widget).
- Comandos `install-autostart` / `uninstall-autostart`.

### Fase 7: Pulido y documentación
- Sonido/notificación nativa opcional en `waiting` y `done`.
- CLI `claude-light` (`status`, `set <estado>`, `test` que recorre los colores en
  todos los adaptadores).
- Manejo de errores y logs rotativos.
- README completo en castellano: instalación en Mac y Windows, cómo elegir
  Opción A/B/ambas, configuración de hardware, solución de problemas.
