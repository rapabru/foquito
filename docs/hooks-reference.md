# Hooks de Claude Code: lo que usa este proyecto

Consultado en <https://code.claude.com/docs/en/hooks> el 2026-11-20,
con Claude Code 2.1.329 instalado. Releer esa página si cambia la versión.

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

### Hook `http` (el que propone usar este proyecto)

```json
{ "type": "http", "url": "http://127.0.0.1:7777/hook", "timeout": 2 }
```

Claude Code hace `POST` del JSON del evento con `Content-Type: application/json`.

- 2xx sin cuerpo: éxito.
- Conexión rechazada, error HTTP o timeout: **error no bloqueante**, la sesión sigue.
- Solo bloquea si se añade `"onFailure": "block"` (no lo usaremos).

Ventaja: no lanza procesos ni depende de la shell, así que funciona igual en
macOS y en Windows (Git Bash o PowerShell da igual).

### Alternativa: hook `command` asíncrono

```json
{ "type": "command", "command": "node", "args": ["/ruta/installer/hook.mjs"], "async": true }
```

Con `args` se ejecuta sin shell. Con `async: true` corre en segundo plano y nunca
bloquea. Queda como plan B si el hook `http` mostrara avisos molestos con el
daemon apagado.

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

## Códigos de salida (hooks `command`)

- `0`: éxito.
- `2`: bloquea, en los eventos que pueden bloquear.
- Cualquier otro código: error no bloqueante.

Por defecto un hook que falla o se pasa del timeout **no bloquea** nada.

## Convivencia con hooks de otras herramientas

Es común que `~/.claude/settings.json` ya tenga hooks de otras herramientas en
los mismos eventos. El instalador de hooks **añade** un grupo propio en cada
evento sin tocar los existentes, y el desinstalador quita solo ese grupo.
