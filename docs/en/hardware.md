English · [Español](../hardware.md)

# Hardware adapters (Phase 5)

The daemon can show the state on physical lights as well as on the widgets.
Adapters are set up in `config.json` (ignored by git, because it holds IPs and
secret ids), in the `adapters` list. `config.example.json` has one example of
each, with `"enabled": false`.

Implemented: **WLED**, **OpenRGB** and **Home Assistant**. Templates that are not
enabled: **Hue**, **Govee** and **Luxafor** (`daemon/adapters/templates/`).

## How it works

```
StateStore ──change──▶ gestor (daemon/adapters/manager.js)
                          ├─ slot WLED      ─ init / setState / close
                          ├─ slot OpenRGB   ─ …
                          └─ slot Home Assistant
```

Each adapter has three methods:

| Method | What it does |
|---|---|
| `init({ signal })` | prepares whatever is needed (the three current adapters do nothing here) |
| `setState(state, info)` | applies the state; `info = { color, rgb, project, signal }` |
| `close()` | releases connections and timers |

When it is created, the adapter also receives `ctx.invalidate()`. It calls this
when the device has lost what was sent to it (OpenRGB closed and came back, or
the device list changed), so the manager applies the state again without waiting
for a state change.

What the manager guarantees:

- **Isolation.** Each adapter has its own "slot". An exception (sync or async), a
  rejection or a call that never ends only affects that adapter. The others and
  the HTTP server carry on as before.
- **Timeout per call** (`timeoutMs`, 5 s by default). When it expires, the
  `signal` the adapter received is aborted, which cuts the HTTP request or the
  TCP connection.
- **Retries with backoff**: 1 s, 2 s, 4 s… up to 30 s, with no limit on attempts.
  A new state does not cut the wait. It changes what is sent on the next attempt.
- **Coalescing.** One call at a time per adapter. If several changes arrive while
  a call is in progress, only the last one is sent when it ends. An old state is
  never applied after a newer one. Also, if the state and the project have not
  changed, nothing is sent again.
- **A log that does not flood.** An error is logged the first time and when the
  message changes (not on every retry). When the adapter recovers, it says so once:
  "funcionando de nuevo tras N intento(s) fallido(s)" (working again after N failed
  attempt(s)).
- **Orderly shutdown.** On SIGINT/SIGTERM the daemon cancels retries, aborts
  whatever is in progress and calls `close()` on each adapter, with a limit of 1 s
  each.

A misconfigured adapter (unknown type, missing `host`, invalid colour, misspelled
option…) is reported in the log at start-up and skipped. The daemon starts anyway.
A `config.json` with broken JSON still stops the daemon from starting, as before.

## Common options

| Option | Default | What it does |
|---|---|---|
| `type` | (required) | `wled`, `openrgb` or `homeassistant` |
| `name` | `<type>#<n>` | name used in the log |
| `enabled` | `true` | `false` leaves it configured but off |
| `project` | all | follows only that project (same as `?project=` in `/state`) |
| `dryRun` | `false` | only logs what it would send |
| `colors` | `config.colors` | its own colours per state, e.g. `{ "idle": "#000000" }` |
| `timeoutMs` | `5000` | maximum time per call (100 to 120000) |
| `_something` | | fields that start with `_` are ignored: use them as comments |

Colours are resolved like this: those in `config.colors` (global), overridden by
the adapter's own `colors`. `#rgb` and `#rrggbb` are accepted (and with alpha,
which is ignored). The Electron widget can override these colours from its
**Colores** (Colours) menu, but only in that widget and its icon: the hardware keeps the
ones in `config.json`.

### `--dry-run` and `--config`

```bash
node daemon/index.js --dry-run                 # ningún adaptador toca la red
node daemon/index.js --config /ruta/otro.json  # otro archivo de configuración
CLAUDE_LIGHT_CONFIG=/ruta/otro.json node daemon/index.js
```

(The comments in the block above mean: "no adapter touches the network" and
"another configuration file".)

`--dry-run` forces simulated mode on all adapters. `"dryRun": true` does it on a
single one. In this mode the log shows the JSON or packets that would be sent. The
Home Assistant webhook id is shown shortened.

## WLED

HTTP JSON API: `POST http://<host>/json/state`.

```json
{ "type": "wled", "name": "tira", "host": "192.168.1.50", "brightness": 128 }
```

| Option | Default | |
|---|---|---|
| `host` | (required) | IP or name (`wled.local`), without `http://` |
| `port` | `80` | |
| `brightness` | `128` | overall brightness `bri`, 1 to 255 |
| `speed` / `intensity` | `128` | `sx` / `ix` of the Breathe effect in `working` |
| `segment` | all selected | id of one specific segment |
| `transitionMs` | `700` | transition between colours (WLED uses steps of 100 ms) |

What it sends: in `working`, the **Breathe** effect (id 2) with the state colour
on a black background. In the other states, **Solid** (id 0) with a fixed colour.
Example:

```json
{"on":true,"bri":128,"transition":7,"seg":{"on":true,"col":[[47,123,255],[0,0,0]],"fx":2,"sx":128,"ix":128}}
```

`seg` is sent as an object, so it applies to the segments selected in WLED. With
`segment` it is sent as a list with that `id`.

## OpenRGB

```json
{ "type": "openrgb", "name": "pc", "host": "127.0.0.1", "devices": ["keyboard", 2] }
```

| Option | Default | |
|---|---|---|
| `host` | `127.0.0.1` | |
| `port` | `6742` | port of the SDK server |
| `devices` | all | indexes (`0`, `1`…) or parts of the name (`"k70"`, case-insensitive) |
| `brightness` | `255` | scales the colours (0 to 255); OpenRGB has no brightness of its own in direct mode |
| `clientName` | `claude-light` | name shown in OpenRGB's SDK Server tab |
| `pulse` | `false` | in `working`, the colour "breathes" (see below); otherwise it stays solid |
| `pulsePeriodMs` | `1600` | length of one full pulse with `pulse` (500 to 60000 ms); 1600 matches the widget's pulse |

You must turn the server on in OpenRGB: **SDK Server → Start Server** tab (or
start it with `--server`). Devices with 0 LEDs (for example, ARGB headers that
are not set up) are skipped.

**Pulse in `working`.** The SDK's direct mode has no "breathe" effect like WLED's
Breathe. With `"pulse": true`, while the state is `working`, the daemon itself
sends about 15 `UPDATELEDS` per second with the state colour and the brightness
following a smooth (cosine) curve between 30 % and the maximum (`brightness`), over
the period set by `pulsePeriodMs`. When the state changes, the pulse stops at once
and the new colour stays. If a frame has not left the socket yet, the next one is
skipped, so writes never pile up; if OpenRGB closes, the pulse stops and comes back
by itself when the adapter reconnects. With `--dry-run` it logs a single line per
change ("con pulso en working cada 1600 ms", meaning with a pulse in working every
1600 ms), not one per frame.

```json
{ "type": "openrgb", "name": "pc", "pulse": true, "pulsePeriodMs": 2000 }
```

### Why the SDK over TCP and not the CLI

| | SDK (TCP 6742) | CLI (`OpenRGB --client … --color …`) |
|---|---|---|
| Cost per change | a few bytes over a connection that is already open | a new process for each change (slow, and on Windows it opens a window unless you take care) |
| Dependencies | `node:net` | the executable on the PATH, with a different name and path on Mac and Windows |
| Errors | seen on the socket (refusal, close) and retried | you must interpret the exit code and the text output |
| Reconnection | the close is detected and it reconnects by itself | each call connects again from scratch |
| Mac and Windows | identical | differs in paths, quotes and binary name |

The CLI also ends up using the same SDK server (`--client`), or it opens the
devices itself and competes with the app. That is why the SDK was chosen.

### Protocol implemented

Reference: `Documentation/OpenRGBSDK.md` in the official repository
(gitlab.com/CalcProgrammer1/OpenRGB), read on 2026-12-02.

- 16-byte header, little-endian: `"ORGB"` | `dev_idx` u32 | `packet_id` u32 | data size u32.
- Sequence: `REQUEST_PROTOCOL_VERSION` (40, sends the client version) →
  `SET_CLIENT_NAME` (50, `\0`-terminated text) → `REQUEST_CONTROLLER_COUNT` (0) →
  `REQUEST_CONTROLLER_DATA` (1, sends the negotiated version) for each device →
  `SETCUSTOMMODE` (1100, once per device and connection) → `UPDATELEDS` (1050:
  `data_size` u32, which includes its own 4 bytes, `num_colors` u16 and a 4-byte
  colour R, G, B, 0 for each LED).
- It also listens for `DEVICE_LIST_UPDATED` (100): it asks for the list again and
  re-applies the colour.

**Protocol version: up to 4** (OpenRGB 0.9). The minimum of the server's version
and 4 is negotiated. Reasons:

- Version 4 covers the most installed OpenRGB versions (0.9) and the older ones.
  Newer servers (1.0, version 5) accept clients of lower versions and answer them
  in that format.
- Up to version 4, `dev_idx` is the device index. Version 6 changes it to a unique
  id and changes the reply to `REQUEST_CONTROLLER_COUNT`. Also, at the time of
  writing, the documentation marks it as not released.
- Version 5 only adds fields (zone and controller flags, alternative LED names)
  that are not needed to set a colour.
- Controller data is read only as far as the colours, to know how many LEDs the
  device has. The parser checks the lengths and fails with a clear error if the
  data is truncated.
- If the server does not answer the version within 1 s (OpenRGB 0.3, version 0),
  0 is assumed, as the documentation says.

The documentation does not detail the byte order of the colour. R, G, B, 0 is used
(OpenRGB's `RGBColor` is `0x00BBGGRR` in little-endian). This is the first thing
to confirm with real hardware (see below).

Reconnection: if OpenRGB closes, the adapter logs it once and the manager retries
with backoff. When OpenRGB is back, the adapter reconnects, asks for the devices
again and applies the current state without waiting for it to change.

## Home Assistant

Generic webhook: `POST <url>/api/webhook/<webhookId>` with

```json
{ "state": "working", "color": "#2f7bff", "rgb": [47, 123, 255], "project": "mi-proyecto" }
```

`project` is the adapter's project if it has a filter. If not, it is the project of
the session that sets the global state (`null` if there are no sessions).

```json
{ "type": "homeassistant", "url": "http://homeassistant.local:8123", "webhookId": "un-id-largo-y-dificil" }
```

| Option | |
|---|---|
| `url` | address of Home Assistant (`http://` or `https://`; it can include a path if it is behind a proxy), without `/api/webhook` |
| `webhookId` | the trigger id; it is a secret: keep it only in `config.json` |

Example automation in Home Assistant:

```yaml
alias: claude-light
triggers:
  - trigger: webhook
    webhook_id: un-id-largo-y-dificil
    allowed_methods: [POST]
    local_only: true
actions:
  - action: light.turn_on
    target:
      entity_id: light.escritorio
    data:
      rgb_color: "{{ trigger.json.rgb }}"
```

(In versions before 2024.10 the keys are `trigger:`/`platform:` and
`action:`/`service:`.)

## Templates: Hue, Govee and Luxafor

They are in `daemon/adapters/templates/` with the same interface, but they are
**not loaded**: they were not tested with hardware. Each file explains at the top
what is missing. To enable one:

1. Read the steps in the file header (create the Hue bridge user, turn on "LAN
   Control" in Govee, copy the Luxafor Webhook ID…).
2. In `daemon/adapters/index.js`, import it and add it to `ADAPTER_TYPES`.
3. Add the entry to `config.json` and try it first with `"dryRun": true`.

- **Hue**: the bridge's local API v1 (`PUT /api/<username>/lights/<id>/state`),
  colour in CIE xy. In `working` it uses `alert: "lselect"` as an approximation of
  "breathing".
- **Govee**: LAN API over UDP to port 4003 (`turn`, `brightness`, `colorwc`).
- **Luxafor**: the Flag is USB HID, and Node has no HID among its built-in
  modules. The template uses Luxafor's webhook (the official app must be open).

## Testing without hardware

`scripts/fake-hardware.js` starts a fake WLED, OpenRGB and Home Assistant on
127.0.0.1 and shows what they receive. The tests use the same servers.

```bash
node scripts/fake-hardware.js --config-out /tmp/cl-config.json   # terminal 1
CLAUDE_LIGHT_PORT=7791 node daemon/index.js --config /tmp/cl-config.json   # terminal 2
curl -X POST "http://127.0.0.1:7791/state/working?session_id=demo"         # terminal 3
```

## What to check with real hardware

**WLED**
1. Put the IP in `config.json`, start the daemon and check that the log shows no
   adapter errors.
2. `curl -X POST http://127.0.0.1:7777/state/working`: the strip must breathe in
   blue. Try `waiting` (solid amber), `done` (green; after 10 s it turns grey) and
   `idle`.
3. Adjust `brightness` and `speed` to taste. If the strip has several segments and
   only one changes, check which ones are selected in WLED, or use `segment`.
4. Turn WLED off, change the state and turn it on again: within 30 s at most it
   must take the current state, and the log must show only one error notice and
   one recovery notice.

**OpenRGB**
1. Turn on the SDK server and start the daemon: the log lists the protocol and
   the devices ("protocolo v4, dispositivos: 0: … (N LEDs)", meaning protocol v4,
   devices: 0: … (N LEDs)).
2. Change states: the devices must take the colour. **Confirm the colour order**:
   with `waiting` (#ffb000) it must look amber, not light blue.
3. Try `devices` with a name and with an index.
4. Close OpenRGB and open it again with the server on: it must reconnect by
   itself.
5. If you use OpenRGB 1.0 or later, confirm that it accepts the v4 client.
6. See whether any device flickers when it receives `SETCUSTOMMODE` (it is sent
   only once per connection).
7. With `"pulse": true`, set `working`: the colour must breathe without jumps or
   flicker. If any device looks choppy or the SDK server slows down, report it:
   the rate of 15 frames per second is an estimate made without hardware. Switching
   to `waiting` must leave solid amber straight away.

**Home Assistant**
1. Create the automation above with a long id and put the id in `config.json`.
2. Change states and look at the automation trace: `trigger.json` must contain
   `state`, `color`, `rgb` and `project`.
3. If HA is on another machine, remove `local_only` only if needed (the daemon
   sends from the local network).

## Pending / ideas

- OpenRGB has no "breathe" in direct mode: in `working` the colour stays fixed,
  unless you turn on `"pulse": true`, which animates it from the daemon with
  periodic `UPDATELEDS` (see [OpenRGB](#openrgb)).
- WLED and Home Assistant open one connection per change (no keep-alive), on
  purpose: changes are few, and this way nothing stays open between them.
