[English](en/http-contract.md) · Español

# Contrato HTTP del daemon (aprobado 2026-11-29)

- Escucha **solo** en `127.0.0.1`, puerto `7777` por defecto (`port` en `config.json`
  o variable de entorno `CLAUDE_LIGHT_PORT`).
- Todas las respuestas JSON llevan `Content-Type: application/json; charset=utf-8`.
- Sin autenticación: al escuchar solo en loopback, únicamente procesos locales llegan.
  Para frenar peticiones desde páginas web (CSRF a localhost), los `POST` exigen
  `Content-Type: application/json` o ningún cuerpo, y se rechaza cualquier petición
  con cabecera `Origin` que no sea `http://127.0.0.1:<port>` o `http://localhost:<port>`.
  Con el puerto `80`, que clientes y navegadores omiten, `Host` y `Origin` también
  valen sin él.
- Además (agregado el 2026-11-29, en la Fase 1) se responde `403`:
  - si la cabecera `Host` no es `127.0.0.1:<port>` ni `localhost:<port>`, contra
    DNS rebinding (`{ "error": "forbidden_host" }`);
  - si llega `Sec-Fetch-Site` con un valor distinto de `same-origin` o `none`
    (`{ "error": "forbidden_origin" }`). Cubre las peticiones `no-cors` de otras
    webs, como un `<img>`, que no mandan `Origin` pero sí esta cabecera.
  curl, los hooks y los widgets no mandan `Origin` ni `Sec-Fetch-Site`.

## Estados

| Estado    | Significado                          | Prioridad |
|-----------|--------------------------------------|-----------|
| `waiting` | necesita permiso o input             | 4 (máx.)  |
| `working` | trabajando                           | 3         |
| `done`    | terminó; pasa a `idle` tras `doneToIdleMs` (10 s) | 2 |
| `idle`    | reposo                               | 1         |

El **estado global** es el de mayor prioridad entre las sesiones vivas
(`idle` si no hay ninguna).

## Filtro por proyecto (agregado el 2026-12-01)

`GET /state`, `GET /events` y `GET /widget` aceptan `?project=<nombre>`: la
respuesta mira solo las sesiones cuyo `project` coincide (sin distinguir
mayúsculas). Un valor vacío equivale a no filtrar.

Con filtro, el JSON cambia así:
- `state`: el de mayor prioridad entre las sesiones del proyecto (`idle` si no hay).
- `since`: cuándo entró en ese estado la primera de esas sesiones; `null` si no hay
  ninguna.
- `seq`: el mismo contador global (puede saltar números).
- `project`: el filtro pedido. Sin filtro, esta clave no aparece.
- `/events` solo envía un evento cuando cambia la vista filtrada.

## Endpoints

### `POST /hook` (lo usan los hooks de Claude Code)

Cuerpo: el JSON del evento **tal cual** lo entrega Claude Code
(`session_id`, `cwd`, `hook_event_name`, `notification_type`, …).
El daemon traduce el evento a estado (tabla de abajo).

Respuesta: `204 No Content` **sin cuerpo**, siempre que el JSON sea válido
(incluso para eventos que ignora). Un 2xx vacío es "éxito sin decisión" para
Claude Code, así que el daemon nunca puede alterar el comportamiento de la sesión.
JSON inválido → `400`.

### `POST /state/:estado` y `GET /state/:estado`

Cambio manual (curl, CLI, pruebas). `:estado` ∈ `idle|working|waiting|done`.

Parámetros opcionales (query string, o cuerpo JSON en el POST):
- `session_id`: por defecto `"manual"`.
- `cwd`: ruta del proyecto; el nombre mostrado es la última carpeta.

Respuesta `200` con el mismo JSON que `GET /state`. Estado desconocido → `400`.

El `GET` existe para poder probar desde el navegador o desde widgets que solo
saben hacer GET. Es un GET con efectos, por eso aplica la misma regla de `Origin`.

### `GET /state`

```json
{
  "state": "working",
  "since": "2026-11-20T18:30:12.345Z",
  "seq": 42,
  "sessions": [
    {
      "id": "abc123",
      "project": "mi-proyecto",
      "cwd": "/Users/yo/dev/mi-proyecto",
      "state": "working",
      "since": "2026-11-20T18:30:12.345Z",
      "lastEvent": "UserPromptSubmit",
      "lastSeen": "2026-11-20T18:31:02.000Z"
    }
  ]
}
```

- `since`: cuándo cambió el estado **global** por última vez.
- `seq`: contador que sube con cada cambio; los widgets que hacen polling lo
  comparan para saber si hay algo nuevo.
- `sessions`: ordenadas por prioridad y luego por `lastSeen` descendente.

### `GET /events` (Server-Sent Events)

- Al conectar envía de inmediato un evento con el snapshot actual.
- Cada cambio de estado global **o** de cualquier sesión envía:
  ```
  event: state
  id: 42
  data: {…mismo JSON que GET /state…}
  ```
- Comentario `: ping` cada 15 s para mantener viva la conexión.
- `retry: 2000` para que `EventSource` reconecte solo si el daemon se reinicia.
- Si al escribirle (un estado o un ping) un cliente tiene más de 1 MB pendiente,
  se lo corta. Al reconectar recibe el estado actual.

### `GET /widget`

HTML autocontenido con el círculo luminoso (pulso en `working`), fondo
transparente, conectado a `/events`. Parámetros opcionales: `?size=<px>` y
`?project=<nombre>`. Muestra un tooltip (atributo `title`) con lo que está
mirando (un proyecto o todas las sesiones) y las sesiones activas.

### `GET /health`

```json
{ "ok": true, "name": "claude-light", "version": "0.1.0", "pid": 1234, "uptimeSec": 3600 }
```

El hook de eventos lo pide antes de cada `POST /hook` y solo manda el evento si
la respuesta tiene estado `200`, `name: "claude-light"` y `Content-Length` (hasta
16 KB). Cambiar cualquiera de esas tres cosas deja sin eventos a los hooks ya
instalados.

Cualquier otra ruta → `404` JSON `{ "error": "not_found" }`.

## Traducción evento → estado (`POST /hook`)

| Evento de Claude Code                        | Efecto en la sesión |
|----------------------------------------------|---------------------|
| `SessionStart`                               | registra la sesión en `idle` |
| `UserPromptSubmit`                           | `working` |
| `PermissionRequest`                          | `waiting` (salta justo cuando aparece el diálogo de permiso) |
| `Notification` `permission_prompt`, `elicitation_dialog`, `elicitation_url_dialog`, `agent_needs_input` | `waiting` |
| `Notification` `idle_prompt`                 | `waiting` solo si `idlePromptIsWaiting: true` (por defecto se ignora) |
| `PostToolUse` / `PostToolUseFailure`         | `working` (vuelve de `waiting` tras aprobar un permiso, y sirve de latido) |
| `Stop`                                       | `done` → `idle` tras `doneToIdleMs` |
| `StopFailure` (error de API, rate limit…)    | `waiting` (requiere tu atención) |
| `SubagentStop`                               | se ignora (el agente principal sigue trabajando) |
| `SessionEnd`                                 | elimina la sesión |
| `Interrupt` (se canceló el turno)            | `idle` (desde Claude Code 2.1.335) |
| cualquier otro                               | solo actualiza `lastSeen` |

Después de un `Interrupt`, los `PostToolUse` y `PostToolUseFailure` del turno
cancelado (mismo `prompt_id`; por ejemplo, de un subagente en segundo plano) solo
cuentan como actividad y no vuelven a poner la sesión en `working`. Si ese turno
vuelve a pedir algo (un permiso, por ejemplo), sus herramientas cuentan otra vez.

## Limpieza de sesiones

- Una sesión sin eventos durante `sessionTimeoutMs` (30 min) se elimina.
- Una sesión en `working` sin eventos durante `staleWorkingMs` (10 min) pasa a
  `idle`. Hace falta porque **`Stop` no se dispara si interrumpís con Esc**, y
  sin `Interrupt` (versiones de Claude Code anteriores a 2.1.335) la luz se quedaría azul para siempre. Los `PostToolUse` hacen de latido
  mientras la sesión trabaja de verdad.
