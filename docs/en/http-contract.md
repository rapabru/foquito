English · [Español](../http-contract.md)

# Daemon HTTP contract (approved 2026-11-29)

- It listens **only** on `127.0.0.1`, port `7777` by default (`port` in `config.json`
  or the `CLAUDE_LIGHT_PORT` environment variable).
- All JSON responses carry `Content-Type: application/json; charset=utf-8`.
- No authentication: because it listens only on loopback, only local processes can
  reach it. To stop requests from web pages (CSRF to localhost), `POST` requests
  must use `Content-Type: application/json` or have no body, and any request with
  an `Origin` header other than `http://127.0.0.1:<port>` or
  `http://localhost:<port>` is rejected. On port `80`, which clients and browsers
  leave out, `Host` and `Origin` are also valid without it.
- Also (added on 2026-11-29, in Phase 1), it answers `403`:
  - if the `Host` header is neither `127.0.0.1:<port>` nor `localhost:<port>`,
    against DNS rebinding (`{ "error": "forbidden_host" }`);
  - if `Sec-Fetch-Site` arrives with a value other than `same-origin` or `none`
    (`{ "error": "forbidden_origin" }`). This covers `no-cors` requests from other
    websites, such as an `<img>`, which send no `Origin` but do send this header.
  curl, the hooks and the widgets send neither `Origin` nor `Sec-Fetch-Site`.

## States

| State     | Meaning                              | Priority  |
|-----------|--------------------------------------|-----------|
| `waiting` | needs permission or input            | 4 (max.)  |
| `working` | working                              | 3         |
| `done`    | finished; goes to `idle` after `doneToIdleMs` (10 s) | 2 |
| `idle`    | at rest                              | 1         |

The **global state** is the one with the highest priority among the live sessions
(`idle` if there are none).

## Project filter (added on 2026-12-01)

`GET /state`, `GET /events` and `GET /widget` accept `?project=<name>`: the
response looks only at the sessions whose `project` matches (case-insensitive). An
empty value is the same as no filter.

With a filter, the JSON changes like this:
- `state`: the one with the highest priority among the project's sessions (`idle`
  if there are none).
- `since`: when the first of those sessions entered that state; `null` if there
  are none.
- `seq`: the same global counter (numbers may be skipped).
- `project`: the filter that was asked for. Without a filter, this key does not
  appear.
- `/events` only sends an event when the filtered view changes.

## Endpoints

### `POST /hook` (used by the Claude Code hooks)

Body: the event JSON **exactly as** Claude Code delivers it
(`session_id`, `cwd`, `hook_event_name`, `notification_type`, …).
The daemon translates the event into a state (table below).

Response: `204 No Content` **with no body**, whenever the JSON is valid (even for
events it ignores). An empty 2xx is "success, no decision" for Claude Code, so the
daemon can never change the behaviour of the session. Invalid JSON → `400`.

### `POST /state/:state` and `GET /state/:state`

Manual change (curl, CLI, tests). `:state` ∈ `idle|working|waiting|done`.

Optional parameters (query string, or JSON body in the POST):
- `session_id`: `"manual"` by default.
- `cwd`: path of the project; the name shown is the last folder.

Response `200` with the same JSON as `GET /state`. Unknown state → `400`.

The `GET` exists so you can test from the browser or from widgets that only know
how to GET. It is a GET with side effects, so the same `Origin` rule applies.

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

- `since`: when the **global** state last changed.
- `seq`: a counter that goes up with each change; widgets that poll compare it to
  know whether there is anything new.
- `sessions`: sorted by priority and then by `lastSeen`, newest first.

### `GET /events` (Server-Sent Events)

- On connect, it immediately sends an event with the current snapshot.
- Each change of the global state **or** of any session sends:
  ```
  event: state
  id: 42
  data: {…mismo JSON que GET /state…}
  ```
  (`data` carries the same JSON as `GET /state`.)
- A `: ping` comment every 15 s keeps the connection alive.
- `retry: 2000` so that `EventSource` reconnects by itself if the daemon restarts.
- If a client has more than 1 MB pending when it is about to be written to (a
  state or a ping), it is cut off. When it reconnects it gets the current state.

### `GET /widget`

Self-contained HTML with the glowing circle (pulse in `working`), transparent
background, connected to `/events`. Optional parameters: `?size=<px>` and
`?project=<name>`. It shows a tooltip (`title` attribute) with what it is
watching (one project or all sessions) and the active sessions.

### `GET /health`

```json
{ "ok": true, "name": "claude-light", "version": "0.1.0", "pid": 1234, "uptimeSec": 3600 }
```

The event hook requests it before every `POST /hook` and sends the event only if
the response has status `200`, `name: "claude-light"` and `Content-Length` (up to
16 KB). Changing any of those three leaves the hooks already installed without
events.

Any other path → `404` JSON `{ "error": "not_found" }`.

## Event → state translation (`POST /hook`)

| Claude Code event                            | Effect on the session |
|----------------------------------------------|---------------------|
| `SessionStart`                               | registers the session as `idle` |
| `UserPromptSubmit`                           | `working` |
| `PermissionRequest`                          | `waiting` (fires just when the permission dialog appears) |
| `Notification` `permission_prompt`, `elicitation_dialog`, `elicitation_url_dialog`, `agent_needs_input` | `waiting` |
| `Notification` `idle_prompt`                 | `waiting` only if `idlePromptIsWaiting: true` (ignored by default) |
| `PostToolUse` / `PostToolUseFailure`         | `working` (goes back from `waiting` after you approve a permission, and works as a heartbeat) |
| `Stop`                                       | `done` → `idle` after `doneToIdleMs` |
| `StopFailure` (API error, rate limit…)       | `waiting` (needs your attention) |
| `SubagentStop`                               | ignored (the main agent is still working) |
| `SessionEnd`                                 | removes the session |
| `Interrupt` (the turn was cancelled)         | `idle` (since Claude Code 2.1.335) |
| any other                                    | only updates `lastSeen` |

After an `Interrupt`, the `PostToolUse` and `PostToolUseFailure` events of the
cancelled turn (same `prompt_id`; from a background subagent, for example) only
count as activity and do not put the session back in `working`. If that turn asks
for something again (a permission, for example), its tools count again.

## Session clean-up

- A session with no events for `sessionTimeoutMs` (30 min) is removed.
- A session in `working` with no events for `staleWorkingMs` (10 min) goes to
  `idle`. This is needed because **`Stop` does not fire if you interrupt with
  Esc**, and without `Interrupt` (Claude Code before 2.1.335)
  the light would stay blue forever. `PostToolUse` events
  act as a heartbeat while Claude Code is really working.
