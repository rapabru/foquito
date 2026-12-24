English · [Español](../hooks-reference.md)

# Claude Code hooks: what this project uses

Read at <https://code.claude.com/docs/en/hooks> on 2026-11-20 (version
2.1.329) and again on 2026-11-30 (version 2.1.332), before writing the hooks.
Read that page again if the version changes.

## What the installer uses (Phase 2)

A `command` hook with no shell, **synchronous**, in its own group for each event:

```json
{ "type": "command", "command": "node",
  "args": ["<repo>/installer/claude-light-hook.mjs", "--port", "7777"],
  "timeout": 3 }
```

The script forwards the event JSON to `POST /hook` and **always** exits with 0
without writing anything (it cuts itself off after 2 s).

Before sending the event it requests `GET /health`, and sends it only if
claude-light answers: the event carries the text of the prompts and, if another
program holds the port, it must not get it. This covers a wrong port, not a
program that pretends to be claude-light. Both requests share a 1-second limit
(see the [HTTP contract](http-contract.md#get-health)).

Why not the `http` hook:

- `SessionStart` only accepts `command` and `mcp_tool` hooks.
- An `http` hook that fails (daemon off) leaves a "hook error" notice in the
  conversation. A `command` that exits with 0 and no output is a silent success:
  checked with a real session and the daemon off (14 runs, `exit_code 0`,
  `outcome: success`).

Why synchronous and not `async: true`: background processes can arrive out of
order (a late `PostToolUse` would overwrite the `Stop` and the light would stay
blue). Synchronous keeps the order and costs, per event and with the daemon
running, about 40 ms on an Apple Silicon Mac (5 ms with the app's executable) and
about 62 ms on Windows 11 (29 ms with the executable). The Windows times were
measured on 2026-12-23, with the `/health` check already in place. The Mac times
are from before it was added; there it adds less than 3 ms.

Events installed: `SessionStart`, `UserPromptSubmit`, `PermissionRequest`,
`Notification` (matcher `permission_prompt|idle_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input`),
`PostToolUse`, `PostToolUseFailure`, `Stop`, `StopFailure` and `SessionEnd`.
`SubagentStop` is not installed because the daemon ignores it. 
`Interrupt` is installed only if every `claude` that is found (in the `PATH` and
in the usual install folders) is version 2.1.335 or later. Versions before 2.1.101
ignore the whole `settings.json` if it has an event they do not know, and the ones
after that warn in every interactive session. If none is found, or one does not
answer, it is not added; if the app ends up connected without it, the tray menu
says so, with a different note for an old version and for one it could not tell.
The app checks on every start and when it connects and, while the note shows, also
when you hover the icon, at most once a minute; once it can, it adds the hook on
its own for people who were already connected. With the repo, run
`npm run install-hooks` again.
Other installs, such as the one bundled with the VS Code extension, are not
checked: if you use an old one, update it.

The [packaged app](packaging.md) does not use Node: it runs the same hook written
in Go (`hook/`), with the path of the executable in `command`:

```json
{ "type": "command", "command": "<data folder>/bin/claude-light-hook",
  "args": ["--port", "7777"],
  "timeout": 3 }
```

On Windows the executable is `claude-light-hook.exe`.

The installer recognises its own hooks by the script name (`claude-light-hook.mjs`)
in `args[0]` or by the base name of `command` (`claude-light-hook` or
`claude-light-hook.exe`), so it works even if they move to another folder. That is
why installing one of the two hooks replaces the other.

## Format in `~/.claude/settings.json`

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

(`NombreDelEvento` means "EventName" and `opcional` means "optional".)

- `timeout` is in **seconds**.
- Handler types: `command`, `http`, `mcp_tool`, `prompt`, `agent`.
- If the same handler appears in several settings files, it runs once.

### `http` hook (dropped in Phase 2, see above)

```json
{ "type": "http", "url": "http://127.0.0.1:7777/hook", "timeout": 2 }
```

Claude Code sends a `POST` of the event JSON with `Content-Type: application/json`.

- 2xx with no body: success.
- Connection refused, HTTP error or timeout: **non-blocking error**, the session
  carries on.
- It only blocks if you add `"onFailure": "block"` (we will not use it).

Advantage: it does not start processes. Disadvantages: it does not work in
`SessionStart` and, if it fails, it shows a notice in the conversation.

### Async `command` hook (dropped: it can reorder events)

```json
{ "type": "command", "command": "node", "args": ["/ruta/installer/hook.mjs"], "async": true }
```

With `args` it runs without a shell. With `async: true` it runs in the background
and never blocks, but events can arrive out of order.

## Common JSON on stdin / body

`session_id`, `prompt_id`, `transcript_path`, `cwd`, `permission_mode`,
`hook_event_name`, `effort`. In subagents also `agent_id` and `agent_type`.

## Relevant events

| Event | Extra fields | Matcher |
|--------|--------------|---------|
| `SessionStart` | `source` (`startup`, `resume`, `clear`, `compact`, `fork`) | `source` |
| `UserPromptSubmit` | `prompt` | no |
| `PermissionRequest` | `tool_name`, `tool_input` | tool name |
| `Notification` | `message`, `title`, `notification_type` | `notification_type`: `permission_prompt`, `idle_prompt`, `elicitation_dialog`, `agent_needs_input`, … |
| `PostToolUse` | `tool_name`, `tool_input`, `tool_response` | tool name |
| `Stop` | `stop_hook_active`, `last_assistant_message` | no. **It does not fire if the user interrupts** |
| `StopFailure` | `error` (`rate_limit`, `server_error`, …) | `error` |
| `SubagentStop` | `agent_id`, `agent_type` | agent type |
| `SessionEnd` | `reason` | `reason`. Very short time budget (~1.5 s) |
| `Interrupt` | `source` (`user`, `session`, `system`), `reason` (`stop`, `permission_denied`, `rewind`, `other`), `via` | `source` |

`Interrupt` exists since Claude Code 2.1.335 (row checked on 2026-12-23). It
fires when an interrupt ends the main agent's turn. It does not run while Claude
Code is exiting, or when you interrupt by sending the queued messages with
Ctrl+Enter.

## Exit codes (`command` hooks)

- `0`: success.
- `2`: blocks, in the events that can block.
- Any other code: non-blocking error.

By default a hook that fails or exceeds its timeout does **not** block anything.

## Living with hooks from other tools

It is common for `~/.claude/settings.json` to already have hooks from other tools
on the same events. The installer **adds** its own group on each event without
touching the existing ones, and the uninstaller removes only that group: after
installing and uninstalling, the file is identical to the original (the tests in
`installer/test/settings-hooks.test.js` cover this).
