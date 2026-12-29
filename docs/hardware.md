[English](en/hardware.md) · Español

# Adaptadores de hardware (Fase 5)

El daemon puede reflejar el estado en luces físicas además de en los widgets.
Los adaptadores se configuran en `config.json` (ignorado por git, porque lleva IPs
e ids secretos) dentro de la lista `adapters`. `config.example.json` trae un
ejemplo de cada uno con `"enabled": false`.

Implementados: **WLED**, **OpenRGB** y **Home Assistant**. Plantillas sin activar:
**Hue**, **Govee** y **Luxafor** (`daemon/adapters/templates/`).

## Cómo funciona

```
StateStore ──change──▶ gestor (daemon/adapters/manager.js)
                          ├─ slot WLED      ─ init / setState / close
                          ├─ slot OpenRGB   ─ …
                          └─ slot Home Assistant
```

Cada adaptador expone tres métodos:

| Método | Qué hace |
|---|---|
| `init({ signal })` | prepara lo que haga falta (los tres actuales no hacen nada acá) |
| `setState(state, info)` | aplica el estado; `info = { color, rgb, project, signal }` |
| `close()` | libera conexiones y temporizadores |

Al crearlo recibe además `ctx.invalidate()`, que llama cuando el dispositivo perdió
lo que se le mandó (OpenRGB se cerró y volvió, cambió la lista de dispositivos) para
que el gestor lo vuelva a aplicar sin esperar a un cambio de estado.

Lo que garantiza el gestor:

- **Aislamiento.** Cada adaptador tiene su propio «slot». Una excepción (síncrona o
  no), un rechazo o una llamada que no termina solo afectan a ese adaptador: los
  demás y el servidor HTTP siguen igual.
- **Timeout por llamada** (`timeoutMs`, 5 s por defecto). Al vencer se aborta la
  `signal` que recibe el adaptador: se corta la petición HTTP o la conexión TCP.
- **Reintentos con backoff**: 1 s, 2 s, 4 s… hasta 30 s, sin límite de intentos.
  Un estado nuevo no corta la espera; cambia qué se manda en el próximo intento.
- **Coalescencia.** Una llamada a la vez por adaptador. Si llegan varios cambios
  mientras hay una en curso, al terminar se manda solo el último. Nunca se aplica
  un estado viejo después de uno nuevo. Además, si el estado y el proyecto no
  cambiaron, no se reenvía nada.
- **Log sin inundar.** Un error se anota la primera vez y cuando cambia el mensaje
  (no en cada reintento). Al recuperarse se avisa una vez: «funcionando de nuevo
  tras N intento(s) fallido(s)».
- **Cierre ordenado.** Con SIGINT/SIGTERM el daemon cancela reintentos, aborta lo que
  esté en curso y llama a `close()` de cada adaptador, con un tope de 1 s cada uno.

Un adaptador mal configurado (tipo desconocido, falta `host`, color inválido,
opción mal escrita…) se avisa en el log al arrancar y se saltea; el daemon arranca
igual. Un `config.json` con JSON roto sigue impidiendo el arranque, como antes.

## Opciones comunes

| Opción | Por defecto | Qué hace |
|---|---|---|
| `type` | (obligatoria) | `wled`, `openrgb` o `homeassistant` |
| `name` | `<tipo>#<n>` | nombre para el log |
| `enabled` | `true` | `false` lo deja configurado pero apagado |
| `project` | todos | sigue solo a ese proyecto (igual que `?project=` en `/state`) |
| `dryRun` | `false` | solo anota en el log lo que mandaría |
| `colors` | `config.colors` | colores propios por estado, p. ej. `{ "idle": "#000000" }` |
| `timeoutMs` | `5000` | tiempo máximo por llamada (100 a 120000) |
| `_algo` | | los campos que empiezan con `_` se ignoran: sirven de comentario |

Los colores se resuelven así: los de `config.colors` (globales), pisados por los
`colors` del adaptador. Se aceptan `#rgb`, `#rrggbb` (y con alfa, que se ignora).
El widget Electron puede pisar estos colores desde su menú **Colores**, pero solo
en ese widget y en su ícono: el hardware sigue con los de `config.json`.

### `--dry-run` y `--config`

```bash
node daemon/index.js --dry-run                 # ningún adaptador toca la red
node daemon/index.js --config /ruta/otro.json  # otro archivo de configuración
CLAUDE_LIGHT_CONFIG=/ruta/otro.json node daemon/index.js
```

`--dry-run` fuerza el modo simulado en todos los adaptadores; `"dryRun": true` lo
hace en uno solo. En ese modo el log muestra el JSON o los paquetes que se
mandarían; el id del webhook de Home Assistant se muestra recortado.

## WLED

HTTP JSON API: `POST http://<host>/json/state`.

```json
{ "type": "wled", "name": "tira", "host": "192.168.1.50", "brightness": 128 }
```

| Opción | Por defecto | |
|---|---|---|
| `host` | (obligatoria) | IP o nombre (`wled.local`), sin `http://` |
| `port` | `80` | |
| `brightness` | `128` | brillo general `bri`, 1 a 255 |
| `speed` / `intensity` | `128` | `sx` / `ix` del efecto Breathe en `working` |
| `segment` | todos los seleccionados | id de un segmento concreto |
| `transitionMs` | `700` | transición entre colores (WLED la usa en pasos de 100 ms) |

Qué manda: en `working`, el efecto **Breathe** (id 2) con el color del estado sobre
fondo negro; en los demás estados, **Solid** (id 0) con color fijo. Ejemplo:

```json
{"on":true,"bri":128,"transition":7,"seg":{"on":true,"col":[[47,123,255],[0,0,0]],"fx":2,"sx":128,"ix":128}}
```

`seg` va como objeto, así se aplica a los segmentos seleccionados en WLED; con
`segment` va como lista con ese `id`.

## OpenRGB

```json
{ "type": "openrgb", "name": "pc", "host": "127.0.0.1", "devices": ["keyboard", 2] }
```

| Opción | Por defecto | |
|---|---|---|
| `host` | `127.0.0.1` | |
| `port` | `6742` | puerto del servidor SDK |
| `devices` | todos | índices (`0`, `1`…) o partes del nombre (`"k70"`, sin distinguir mayúsculas) |
| `brightness` | `255` | escala los colores (0 a 255); OpenRGB no tiene brillo propio en modo directo |
| `clientName` | `claude-light` | nombre que aparece en la pestaña SDK Server de OpenRGB |
| `pulse` | `false` | en `working`, el color «respira» (ver abajo); si no, queda fijo |
| `pulsePeriodMs` | `1600` | duración de un pulso completo con `pulse` (500 a 60000 ms); 1600 es lo que dura el del widget |

En OpenRGB hay que activar el servidor: pestaña **SDK Server → Start Server** (o
arrancarlo con `--server`). Los dispositivos con 0 LEDs (p. ej. cabezales ARGB sin
configurar) se saltean.

**Pulso en `working`.** El modo directo del SDK no tiene un efecto «respirar» como el
Breathe de WLED. Con `"pulse": true`, mientras el estado sea `working`, el daemon
manda él mismo unos 15 `UPDATELEDS` por segundo con el color del estado y el brillo
siguiendo una curva suave (coseno) entre el 30 % y el máximo (`brightness`), con el
período de `pulsePeriodMs`. Al pasar a otro estado el pulso se corta en el acto y
queda el color nuevo. Si un cuadro todavía no salió por el socket, el siguiente se
saltea, así no se acumulan escrituras; si OpenRGB se cierra, el pulso se detiene y
vuelve solo cuando el adaptador reconecta. Con `--dry-run` se anota una sola línea
por cambio («con pulso en working cada 1600 ms»), no una por cuadro.

```json
{ "type": "openrgb", "name": "pc", "pulse": true, "pulsePeriodMs": 2000 }
```

### Por qué el SDK por TCP y no el CLI

| | SDK (TCP 6742) | CLI (`OpenRGB --client … --color …`) |
|---|---|---|
| Costo por cambio | unos bytes por una conexión ya abierta | un proceso nuevo por cambio (lento, y en Windows abre ventana si no se cuida) |
| Dependencias | `node:net` | el ejecutable en el PATH, con nombre y ruta distintos en Mac y Windows |
| Errores | se ven en el socket (rechazo, cierre) y se reintenta | hay que interpretar el código de salida y la salida de texto |
| Reconexión | se detecta el cierre y se reconecta sola | cada llamada vuelve a conectar desde cero |
| Mac y Windows | idéntico | difiere en rutas, comillas y nombre del binario |

El CLI, además, termina usando el mismo servidor SDK (`--client`) o abre los
dispositivos él mismo y compite con la app. Por eso se eligió el SDK.

### Protocolo implementado

Referencia: `Documentation/OpenRGBSDK.md` del repositorio oficial
(gitlab.com/CalcProgrammer1/OpenRGB), consultada el 2026-12-02.

- Cabecera de 16 bytes, little-endian: `"ORGB"` | `dev_idx` u32 | `packet_id` u32 | tamaño de los datos u32.
- Secuencia: `REQUEST_PROTOCOL_VERSION` (40, manda la versión del cliente) →
  `SET_CLIENT_NAME` (50, texto terminado en `\0`) → `REQUEST_CONTROLLER_COUNT` (0) →
  `REQUEST_CONTROLLER_DATA` (1, manda la versión negociada) por dispositivo →
  `SETCUSTOMMODE` (1100, una vez por dispositivo y conexión) → `UPDATELEDS` (1050:
  `data_size` u32, que incluye sus propios 4 bytes, `num_colors` u16 y un color de 4
  bytes R, G, B, 0 por LED).
- También se escucha `DEVICE_LIST_UPDATED` (100): se vuelve a pedir la lista y se
  reaplica el color.

**Versión del protocolo: hasta la 4** (OpenRGB 0.9). Se negocia el mínimo entre la
del servidor y 4. Motivos:

- La 4 cubre las versiones de OpenRGB más instaladas (0.9) y las anteriores; los
  servidores más nuevos (1.0, versión 5) aceptan clientes de versiones menores y les
  contestan en ese formato.
- Hasta la 4, `dev_idx` es el índice del dispositivo. La 6 lo cambia por un id único
  y cambia la respuesta de `REQUEST_CONTROLLER_COUNT`; además, al escribir esto la
  documentación la marca como no publicada.
- La 5 solo agrega campos (flags de zona y de controlador, nombres alternativos de
  LEDs) que no hacen falta para poner un color.
- Los datos de controlador se leen solo hasta los colores, para saber cuántos
  LEDs tiene el dispositivo; el parser valida los largos y falla con un error claro
  si los datos vienen truncados.
- Si el servidor no contesta la versión en 1 s (OpenRGB 0.3, versión 0), se asume 0
  como indica la documentación.

La documentación no detalla el orden de bytes del color; se usa R, G, B, 0 (el
`RGBColor` de OpenRGB es `0x00BBGGRR` en little-endian). Es lo primero a confirmar
con el hardware real (ver abajo).

Reconexión: si OpenRGB se cierra, el adaptador lo anota una vez, y el gestor
reintenta con backoff. Cuando OpenRGB vuelve, reconecta, vuelve a pedir los
dispositivos y aplica el estado actual sin esperar a que cambie.

## Home Assistant

Webhook genérico: `POST <url>/api/webhook/<webhookId>` con

```json
{ "state": "working", "color": "#2f7bff", "rgb": [47, 123, 255], "project": "mi-proyecto" }
```

`project` es el del adaptador si tiene filtro, y si no el proyecto de la sesión
que define el estado global (`null` si no hay sesiones).

```json
{ "type": "homeassistant", "url": "http://homeassistant.local:8123", "webhookId": "un-id-largo-y-dificil" }
```

| Opción | |
|---|---|
| `url` | dirección de Home Assistant (`http://` o `https://`, puede llevar una ruta si está detrás de un proxy), sin `/api/webhook` |
| `webhookId` | el id del disparador; es un secreto: va solo en `config.json` |

Automatización de ejemplo en Home Assistant:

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

(En versiones anteriores a 2024.10 las claves son `trigger:`/`platform:` y
`action:`/`service:`.)

## Plantillas: Hue, Govee y Luxafor

Están en `daemon/adapters/templates/` con la misma interfaz, pero **no se cargan**:
no se probaron con hardware. Cada archivo explica arriba qué falta. Para activar una:

1. Leer los pasos del encabezado del archivo (crear el usuario del bridge de Hue,
   activar «LAN Control» en Govee, copiar el Webhook ID de Luxafor…).
2. En `daemon/adapters/index.js`, importarla y agregarla a `ADAPTER_TYPES`.
3. Agregar la entrada en `config.json` y probar primero con `"dryRun": true`.

- **Hue**: API local v1 del bridge (`PUT /api/<username>/lights/<id>/state`), color
  en CIE xy; en `working` usa `alert: "lselect"` como aproximación de «respirar».
- **Govee**: API LAN por UDP al puerto 4003 (`turn`, `brightness`, `colorwc`).
- **Luxafor**: el Flag es USB HID y Node no trae HID entre sus módulos nativos; la
  plantilla usa el webhook de Luxafor (la app oficial tiene que estar abierta).

## Probar sin hardware

`scripts/fake-hardware.js` levanta un WLED, un OpenRGB y un Home Assistant falsos
en 127.0.0.1 y muestra lo que reciben. Los mismos servidores los usan los tests.

```bash
node scripts/fake-hardware.js --config-out /tmp/cl-config.json   # terminal 1
CLAUDE_LIGHT_PORT=7791 node daemon/index.js --config /tmp/cl-config.json   # terminal 2
curl -X POST "http://127.0.0.1:7791/state/working?session_id=demo"         # terminal 3
```

## Qué probar con el hardware real

**WLED**
1. Poner la IP en `config.json`, arrancar el daemon y mirar que el log no muestre
   errores del adaptador.
2. `curl -X POST http://127.0.0.1:7777/state/working`: la tira tiene que respirar en
   azul. Probar `waiting` (ámbar fijo), `done` (verde, a los 10 s pasa a gris) e `idle`.
3. Ajustar `brightness` y `speed` a gusto. Si la tira tiene varios segmentos y solo
   cambia uno, revisar cuáles están seleccionados en WLED o usar `segment`.
4. Apagar WLED, cambiar el estado y volver a encenderlo: en 30 s como máximo tiene
   que tomar el estado actual, y el log solo un aviso de error y uno de recuperación.

**OpenRGB**
1. Activar el servidor SDK y arrancar el daemon: el log lista protocolo y
   dispositivos («protocolo v4, dispositivos: 0: … (N LEDs)»).
2. Cambiar estados: los dispositivos tienen que tomar el color. **Confirmar el orden
   de colores**: con `waiting` (#ffb000) tiene que verse ámbar, no celeste.
3. Probar `devices` con un nombre y con un índice.
4. Cerrar OpenRGB y volver a abrirlo con el servidor: tiene que reconectar solo.
5. Si se usa OpenRGB 1.0 o posterior, confirmar que acepta el cliente v4.
6. Ver si algún dispositivo parpadea al recibir `SETCUSTOMMODE` (se manda solo una
   vez por conexión).
7. Con `"pulse": true`, poné `working`: el color tiene que respirar sin saltos ni
   parpadeos. Si algún dispositivo se ve entrecortado o el servidor SDK se pone
   lento, avisá: el ritmo de 15 cuadros por segundo es una estimación sin hardware.
   Al pasar a `waiting` tiene que quedar ámbar fijo de inmediato.

**Home Assistant**
1. Crear la automatización de arriba con un id largo y ponerlo en `config.json`.
2. Cambiar estados y mirar la traza de la automatización: `trigger.json` tiene que
   traer `state`, `color`, `rgb` y `project`.
3. Si HA está en otra máquina, sacar `local_only` solo si hace falta (el daemon
   manda desde la red local).

## Pendiente / ideas

- OpenRGB no tiene «respirar» en modo directo: en `working` queda en color fijo,
  salvo que actives `"pulse": true`, que lo anima desde el daemon con `UPDATELEDS`
  periódicos (ver [OpenRGB](#openrgb)).
- WLED y Home Assistant abren una conexión por cambio (sin keep-alive), a propósito:
  los cambios son pocos y así no queda nada abierto entre uno y otro.
