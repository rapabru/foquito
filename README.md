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

## Arranque automático

```
npm run install-autostart                        # el daemon arranca solo al iniciar sesión
npm run install-autostart -- --widget electron   # y también el widget Electron
npm run uninstall-autostart                      # lo quita
```

En macOS usa agentes de `launchd` (`~/Library/LaunchAgents/local.claude-light.*.plist`);
en Windows, una tarea programada al iniciar sesión sin ventana de consola, o con
`--method startup` un lanzador en la carpeta Inicio. Opciones: `--dry-run`
(muestra archivos y comandos sin tocar nada), `--widget electron|none` (por
defecto `none`), `--node <ruta>`. Los logs quedan en `logs/daemon.log` y
`logs/widget.log`. Si mueves el repo o cambias de versión de node, vuelve a
instalarlo. Hammerspoon y AutoHotkey se arrancan con su propio mecanismo.
Detalles, cómo verificar, cómo desinstalar a mano y qué probar en cada sistema:
[docs/autostart.md](docs/autostart.md).

## Widget de escritorio (Electron)

```
npm run widget:install     # una sola vez: instala Electron dentro de widget-electron/
npm run widget             # con el daemon ya levantado
```

Muestra la luz en una esquina de la pantalla: sin bordes, siempre encima (también
sobre apps en pantalla completa), en todos los escritorios y sin ícono en el dock
ni en la barra de tareas. Los clics la atraviesan, así que nunca tapa lo que hay
debajo. Si el daemon está apagado, la luz se ve atenuada y se conecta sola cuando
el daemon vuelve.

Todo se configura desde su ícono en la barra de menú (Mac) o en la bandeja (Windows):

- la línea de arriba dice qué está mirando y en qué estado está;
- **Mostrar la luz**;
- **Mirar**: todas las sesiones o un proyecto activo;
- **Esquina** (4 posiciones) y **Tamaño**;
- **Pantalla**, si hay más de un monitor (si la elegida se desconecta, vuelve a la principal);
- **Salir**.

Las preferencias se guardan en `prefs.json`, dentro de la carpeta de datos de la
app (`~/Library/Application Support/claude-light-widget` en Mac,
`%APPDATA%\claude-light-widget` en Windows). El puerto sale de `config.json` o de
`CLAUDE_LIGHT_PORT`, igual que el del daemon. Instalar Electron pide Node 22.12
o superior; el daemon sigue funcionando con Node 20.

Para probarlo sin tocar las preferencias guardadas ni el widget que ya está
abierto, se lo puede lanzar contra otro daemon y con otra carpeta de datos
(`--user-data-dir` cambia también la carpeta de `prefs.json` y el bloqueo de
instancia única, así que los dos widgets conviven):

```
CLAUDE_LIGHT_PORT=7790 node daemon/index.js          # daemon de prueba
cd widget-electron
CLAUDE_LIGHT_PORT=7790 npx electron . --user-data-dir=/tmp/claude-light-prueba
```

### Qué verificar en Windows

Por ahora solo se probó en macOS. En Windows hay que confirmar:

1. Que la ventana es transparente (sin recuadro negro ni blanco alrededor del círculo).
2. Que no aparece en la barra de tareas ni en Alt+Tab.
3. Que queda encima de otras ventanas y de un video en pantalla completa.
4. Que los clics atraviesan la luz.
5. Que el ícono aparece en la bandeja (puede quedar en los ocultos, debajo de la
   flechita) y que el menú cambia la esquina, el tamaño y lo que mira.
6. Que con dos monitores aparece el submenú Pantalla y la luz se mueve al elegido.
7. Que al apagar el daemon la luz se atenúa y vuelve sola al levantarlo.

## Widgets nativos (Opción B)

Alternativas livianas al widget Electron, que se pueden usar a la vez que él:
un script de [Hammerspoon](https://www.hammerspoon.org) para Mac
(`widget-native/mac/init.lua`) y uno de [AutoHotkey v2](https://www.autohotkey.com)
para Windows (`widget-native/win/claude-light.ahk`). Consultan `GET /state` cada
segundo, pulsan en `working`, se atenúan si el daemon no responde y vuelven
solos. Puerto, proyecto, esquina, tamaño, margen, intervalo y colores se
configuran arriba de cada archivo. Instalación, pruebas y desinstalación en
[widget-native/README.md](widget-native/README.md).

## Configuración

Copia `config.example.json` a `config.json` y ajústalo. `config.json` no se
versiona, porque puede contener IPs o tokens de tu red.

## Hardware

El daemon también puede mostrar el estado en luces físicas: **WLED** (tira LED),
**OpenRGB** (teclado, mouse, RAM…) y **Home Assistant** (por webhook). Hay
plantillas sin activar para Hue, Govee y Luxafor.

Se configuran en la lista `adapters` de `config.json` (en `config.example.json` hay
un ejemplo de cada uno, con `"enabled": false`). Cada adaptador puede seguir a un
solo proyecto (`"project"`) y tener sus propios colores (`"colors"`). Si un
adaptador está mal configurado o el dispositivo no responde, se avisa en el log y
el resto sigue funcionando.

```bash
node daemon/index.js --dry-run                  # anota lo que mandaría, sin tocar la red
node daemon/index.js --config /ruta/config.json # usar otro archivo de configuración
node scripts/fake-hardware.js --config-out /tmp/cl.json   # hardware falso para probar
```

Detalle de cada adaptador, por qué OpenRGB usa el SDK por TCP y qué probar con el
hardware real: [`docs/hardware.md`](docs/hardware.md).
