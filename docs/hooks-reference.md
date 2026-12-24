[English](en/hooks-reference.md) · Español

# Hooks de Claude Code: lo que usa este proyecto

Consultado en <https://code.claude.com/docs/en/hooks> el 2026-11-20 (versión
2.1.329) y de nuevo el 2026-11-30 (versión 2.1.332), antes de escribir los hooks.
Releer esa página si cambia la versión.

## Lo que usa el instalador (Fase 2)

Un hook `command` sin shell, **síncrono**, en un grupo propio por evento:

```json
{ "type": "command", "command": "node",
  "args": ["<repo>/installer/claude-light-hook.mjs", "--port", "7777"],
  "timeout": 3 }
```

El script reenvía el JSON del evento a `POST /hook` y **siempre** sale con 0 sin
escribir nada (corta solo a los 2 s).

Antes de mandar el evento pide `GET /health`, y solo lo manda si contesta
claude-light: el evento lleva el texto de los pedidos y, si otro programa ocupa
el puerto, no tiene que llegarle. Esto cubre un puerto equivocado, no a un
programa que se haga pasar por claude-light. Los dos pedidos comparten un límite
de 1 s (ver el [contrato HTTP](http-contract.md#get-health)).

Por qué no el hook `http`:

- `SessionStart` solo acepta hooks `command` y `mcp_tool`.
- Un hook `http` que falla (daemon apagado) deja un aviso «hook error» en la
  conversación. Un `command` que sale con 0 sin salida es un éxito silencioso:
  verificado con una sesión real y el daemon apagado (14 ejecuciones,
  `exit_code 0`, `outcome: success`).

Por qué síncrono y no `async: true`: los procesos en segundo plano pueden llegar
desordenados (un `PostToolUse` tardío pisaría el `Stop` y la luz quedaría
azul). Síncrono conserva el orden y cuesta, por evento y con el daemon andando,
unos 40 ms en una Mac con Apple Silicon (5 ms con el ejecutable de la app) y unos
62 ms en Windows 11 (29 ms con el ejecutable). Los de Windows se midieron el
2026-12-23, ya con la comprobación de `/health`. Los de la Mac son de antes de
sumarla; allí agrega menos de 3 ms.

Eventos instalados: `SessionStart`, `UserPromptSubmit`, `PermissionRequest`,
`Notification` (matcher `permission_prompt|idle_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input`),
`PostToolUse`, `PostToolUseFailure`, `Stop`, `StopFailure` y `SessionEnd`.
`SubagentStop` no se instala porque el daemon lo ignora. 
`Interrupt` se instala solo si todos los `claude` que se encuentran (en el `PATH`
y en las carpetas de instalación habituales) son la versión 2.1.335 o una más
nueva. Las anteriores a 2.1.101 ignoran el `settings.json` entero si tiene un
evento que no conocen, y las que siguen avisan en cada sesión interactiva. Si no
se encuentra ninguno, o uno no contesta, no se agrega; si la app queda conectada
sin él, lo avisa en el menú de la bandeja, con un texto distinto si hay una
versión vieja o si no pudo saberlo. La app lo comprueba en cada arranque y al
conectar y, mientras se ve el aviso, también al pasar el mouse por el ícono, como
mucho una vez por minuto; cuando se puede, lo suma sola a quien ya estaba
conectado. Con el repo, hay que volver a correr `npm run install-hooks`. No se revisan otras instalaciones, como la que trae
la extensión de VS Code: si usas una vieja, actualízala.

La [app empaquetada](empaquetado.md) no usa Node: ejecuta el mismo hook escrito
en Go (`hook/`), con la ruta del ejecutable en `command`:

```json
{ "type": "command", "command": "<carpeta de datos>/bin/claude-light-hook",
  "args": ["--port", "7777"],
  "timeout": 3 }
```

En Windows el ejecutable es `claude-light-hook.exe`.

El instalador reconoce lo suyo por el nombre del script (`claude-light-hook.mjs`)
en `args[0]` o por el nombre base de `command` (`claude-light-hook` o
`claude-light-hook.exe`), así que funciona aunque cambie de carpeta. Por eso
instalar uno de los dos hooks reemplaza al otro.

## Formato en `~/.claude/settings.json`

```json
{
  "hooks": {
    "NombreDelEvento": [
      {
        "matcher": "opcional",
        "hooks": [ { "type": "...", "timeout": 2 } ]
      }
    ]
  }
}
```

- `timeout` va en **segundos**.
- Tipos de handler: `command`, `http`, `mcp_tool`, `prompt`, `agent`.
- Si el mismo handler aparece en varios archivos de settings, se ejecuta una vez.

### Hook `http` (descartado en la Fase 2, ver arriba)

```json
{ "type": "http", "url": "http://127.0.0.1:7777/hook", "timeout": 2 }
```

Claude Code hace `POST` del JSON del evento con `Content-Type: application/json`.

- 2xx sin cuerpo: éxito.
- Conexión rechazada, error HTTP o timeout: **error no bloqueante**, la sesión sigue.
- Solo bloquea si se añade `"onFailure": "block"` (no lo usaremos).

Ventaja: no lanza procesos. Desventajas: no sirve en `SessionStart` y, si falla,
muestra un aviso en la conversación.

### Hook `command` asíncrono (descartado: puede desordenar eventos)

```json
{ "type": "command", "command": "node", "args": ["/ruta/installer/hook.mjs"], "async": true }
```

Con `args` se ejecuta sin shell. Con `async: true` corre en segundo plano y nunca
bloquea, pero los eventos pueden llegar fuera de orden.

## JSON común por stdin / cuerpo

`session_id`, `prompt_id`, `transcript_path`, `cwd`, `permission_mode`,
`hook_event_name`, `effort`. En subagentes también `agent_id` y `agent_type`.

## Eventos relevantes

| Evento | Campos extra | Matcher |
|--------|--------------|---------|
| `SessionStart` | `source` (`startup`, `resume`, `clear`, `compact`, `fork`) | `source` |
| `UserPromptSubmit` | `prompt` | no |
| `PermissionRequest` | `tool_name`, `tool_input` | nombre de herramienta |
| `Notification` | `message`, `title`, `notification_type` | `notification_type`: `permission_prompt`, `idle_prompt`, `elicitation_dialog`, `agent_needs_input`, … |
| `PostToolUse` | `tool_name`, `tool_input`, `tool_response` | nombre de herramienta |
| `Stop` | `stop_hook_active`, `last_assistant_message` | no. **No se dispara si el usuario interrumpe** |
| `StopFailure` | `error` (`rate_limit`, `server_error`, …) | `error` |
| `SubagentStop` | `agent_id`, `agent_type` | tipo de agente |
| `SessionEnd` | `reason` | `reason`. Presupuesto de tiempo muy corto (~1,5 s) |
| `Interrupt` | `source` (`user`, `session`, `system`), `reason` (`stop`, `permission_denied`, `rewind`, `other`), `via` | `source` |

`Interrupt` existe desde Claude Code 2.1.335 (fila consultada el 2026-12-23). Se
dispara cuando una interrupción termina el turno del agente principal. No corre
mientras Claude Code se está cerrando, ni cuando interrumpes mandando los
mensajes en cola con Ctrl+Enter.

## Códigos de salida (hooks `command`)

- `0`: éxito.
- `2`: bloquea, en los eventos que pueden bloquear.
- Cualquier otro código: error no bloqueante.

Por defecto un hook que falla o se pasa del timeout **no bloquea** nada.

## Convivencia con hooks de otras herramientas

Es común que `~/.claude/settings.json` ya tenga hooks de otras herramientas en
los mismos eventos. El instalador **añade** un grupo propio en cada evento sin
tocar los existentes, y el desinstalador quita solo ese grupo: después de
instalar y desinstalar, el archivo queda idéntico al original (lo cubren los
tests de `installer/test/settings-hooks.test.js`).
