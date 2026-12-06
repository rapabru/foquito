[English](../docs/en/native-widgets.md) · Español

# Widgets nativos (Opción B)

Dos scripts livianos que muestran la misma luz que el widget Electron, sin
instalar Node ni Electron del lado del widget:

| Sistema | Archivo                                  | Necesita |
|---------|------------------------------------------|----------|
| macOS   | [`mac/init.lua`](mac/init.lua)           | [Hammerspoon](https://www.hammerspoon.org) |
| Windows | [`win/claude-light.ahk`](win/claude-light.ahk) | [AutoHotkey v2](https://www.autohotkey.com) |

Los dos consultan `GET /state` del daemon cada segundo (el daemon tiene que estar
corriendo: `npm start`). Usan los mismos colores que el widget HTML, pulsan en
`working`, muestran `idle` tenue y se atenúan si el daemon no responde; cuando el
daemon vuelve, la luz se recupera sola. Dejan pasar los clics, quedan siempre
encima y no toman el foco.

Se pueden usar a la vez que el widget Electron. Por defecto van abajo a la
derecha (el Electron arranca arriba a la derecha) para no superponerse.

## Configuración

Arriba de cada archivo hay un bloque `CONFIGURACIÓN` con las mismas claves:

| Clave            | Por defecto      | Qué hace |
|------------------|------------------|----------|
| `port`           | `7777`           | Puerto del daemon (el de `config.json`). |
| `project`        | `""`             | Proyecto a mirar: el nombre de la carpeta donde se abrió la sesión. Vacío = todas las sesiones. Se manda como `?project=` codificado (espacios y acentos incluidos). |
| `corner`         | `"bottom-right"` | `top-left`, `top-right`, `bottom-left` o `bottom-right` de la pantalla principal. |
| `size`           | `32`             | Diámetro del círculo (puntos en Mac; px a 100 % de escala en Windows, se ajusta al DPI). |
| `margin`         | `12`             | Distancia del círculo al borde del área útil (sin la barra de menú y el Dock, ni la barra de tareas). |
| `pollIntervalMs` | `1000`           | Cada cuánto se consulta `/state`. |
| `colors`         | los de `config.example.json` | `idle` `#3a3a3a`, `working` `#2f7bff`, `waiting` `#ffb000`, `done` `#22c55e`. |

Si cambiás los colores en `config.json`, el daemon y el widget Electron los toman
solos, pero en estos scripts hay que cambiarlos a mano.

---

## macOS: Hammerspoon

### Instalar

1. Instalá Hammerspoon: bajalo de <https://www.hammerspoon.org> o con
   `brew install --cask hammerspoon`. Abrilo una vez. Este widget no necesita el
   permiso de Accesibilidad que Hammerspoon pide al arrancar (podés darlo o no).
   En sus Preferencias, activá «Launch Hammerspoon at login» si querés la luz
   al iniciar sesión.
2. Cargá el widget desde tu `~/.hammerspoon/init.lua`. **No reemplaces ese
   archivo si ya tenés uno**: agregale una línea. Hay dos formas:

   **a) Con `dofile` (recomendada):** el archivo queda en el repo y se actualiza
   con `git pull`. Agregá al final de `~/.hammerspoon/init.lua` (crealo si no
   existe), con la ruta real del repo:

   ```lua
   dofile(os.getenv("HOME") .. "/ruta/al/repo/widget-native/mac/init.lua")
   ```

   **b) Como módulo:** enlazalo (o copialo, pero entonces no se actualiza) dentro
   de `~/.hammerspoon` y cargalo con `require`:

   ```
   ln -s "/ruta/al/repo/widget-native/mac/init.lua" ~/.hammerspoon/claude_light.lua
   ```

   ```lua
   require("claude_light")
   ```

3. Recargá la configuración: menú de Hammerspoon → **Reload Config** (o
   `hs.reload()` en la consola).

La luz aparece abajo a la derecha de la pantalla principal.

### Configurar

Podés editar el bloque `CONFIGURACIÓN` del archivo, pero así un `git pull`
puede chocar con tus cambios. Mejor definí, **antes** del `dofile` o el
`require`, una tabla con solo lo que quieras cambiar:

```lua
claudeLightConfig = { project = "mi proyecto", corner = "top-left", size = 48 }
dofile(os.getenv("HOME") .. "/ruta/al/repo/widget-native/mac/init.lua")
```

Después, Reload Config. Desde la consola de Hammerspoon también se puede:

```lua
claudeLight.status()                       -- estado, conexión, seq y URL que consulta
claudeLight.stop()                         -- quita la luz
claudeLight.start({ project = "otro" })    -- la vuelve a mostrar, con cambios
```

El módulo queda guardado en la global `claudeLight`. Hace falta: sin una
referencia viva, Hammerspoon libera el lienzo y los timers y la luz desaparece
sola al rato. No uses ese nombre para otra cosa en tu `init.lua`.

### Probar

Con el daemon apagado y el widget cargado:

1. La luz se ve gris y atenuada (sin daemon). `claudeLight.status().online` es `false`.
2. Levantá el daemon (`npm start`). En un segundo la luz pasa a gris tenue (`idle`).
3. Recorré los estados con una sesión de prueba (si tenés sesiones reales
   abiertas, el estado global las incluye: el más urgente gana):

   ```
   curl 'http://127.0.0.1:7777/state/working?session_id=prueba&cwd=/tmp/mi%20proyecto'   # azul, pulsando
   curl 'http://127.0.0.1:7777/state/waiting?session_id=prueba'   # ámbar
   curl 'http://127.0.0.1:7777/state/done?session_id=prueba'      # verde; a los 10 s vuelve a gris
   curl 'http://127.0.0.1:7777/state/idle?session_id=prueba'      # gris tenue
   ```

4. Filtro por proyecto: cargá el widget con
   `claudeLightConfig = { project = "mi proyecto" }` y recargá.

   ```
   curl 'http://127.0.0.1:7777/state/waiting?session_id=otra&cwd=/tmp/otro'   # la luz NO cambia
   curl 'http://127.0.0.1:7777/state/working?session_id=prueba&cwd=/tmp/mi%20proyecto'   # azul
   curl 'http://127.0.0.1:7777/state?project=mi%20proyecto'   # lo mismo que mira la luz
   ```

5. Verificá a mano:
   - los clics atraviesan la luz (hacé clic sobre ella en una ventana de abajo);
   - mientras cambia de estado no te saca el foco (seguí escribiendo en otra app);
   - aparece en todos los escritorios (cambiá con Ctrl+flechas) y encima de una
     app en pantalla completa;
   - no aparece en Cmd+Tab ni en Mission Control;
   - no tapa la barra de menú ni el Dock, en las cuatro esquinas;
   - al detener el daemon (Ctrl+C) se atenúa, y al levantarlo vuelve sola;
   - al conectar o desconectar un monitor, o mover el Dock, se reubica.
6. Limpiá las sesiones de prueba:

   ```
   curl -X POST -H 'Content-Type: application/json' -d '{"session_id":"prueba","hook_event_name":"SessionEnd"}' http://127.0.0.1:7777/hook
   curl -X POST -H 'Content-Type: application/json' -d '{"session_id":"otra","hook_event_name":"SessionEnd"}' http://127.0.0.1:7777/hook
   ```

### Desinstalar

Borrá la línea del `dofile` o el `require` (y `claudeLightConfig`, si la
agregaste) de `~/.hammerspoon/init.lua` y recargá. Si hiciste el enlace,
borralo: `rm ~/.hammerspoon/claude_light.lua`. Para sacar la luz solo por un
rato: `claudeLight.stop()` en la consola.

---

## Windows: AutoHotkey v2

### Instalar

1. Instalá AutoHotkey **v2** (no la v1) desde <https://www.autohotkey.com>, o con
   `winget install AutoHotkey.AutoHotkey`.
2. Doble clic en `widget-native\win\claude-light.ahk`. La luz aparece abajo a la
   derecha de la pantalla principal y el ícono verde de AutoHotkey en la bandeja
   (puede quedar en los ocultos, debajo de la flechita). Al pasar el ratón por el
   ícono dice qué mira y en qué estado está; su menú tiene **Reload Script** y
   **Exit**.
3. Para que arranque con Windows sin el instalador (`npm run install-autostart`
   solo arranca el daemon y el widget Electron): Win+R →
   `shell:startup` y creá ahí un acceso directo al `.ahk`.

### Configurar

Editá el bloque `CONFIGURACIÓN` al principio del archivo y elegí **Reload
Script** en el menú de la bandeja. Para mirar dos proyectos a la vez, copiá el
archivo con otro nombre (cada copia es una instancia aparte) y cambiá `project`
y `corner` en cada una.

### Probar

En PowerShell usá `curl.exe` (en Windows PowerShell 5, `curl` a secas es otro
comando):

1. Con el daemon apagado, la luz se ve gris y atenuada, y el script sigue
   respondiendo (el menú de la bandeja abre enseguida).
2. Levantá el daemon (`npm start`): en un segundo pasa a gris tenue.
3. Recorré los estados:

   ```
   curl.exe "http://127.0.0.1:7777/state/working?session_id=prueba&cwd=C:/tmp/mi%20proyecto"   # azul, pulsando
   curl.exe "http://127.0.0.1:7777/state/waiting?session_id=prueba"   # ámbar
   curl.exe "http://127.0.0.1:7777/state/done?session_id=prueba"      # verde; a los 10 s vuelve a gris
   curl.exe "http://127.0.0.1:7777/state/idle?session_id=prueba"      # gris tenue
   ```

4. Filtro por proyecto: poné `CONFIG.project := "mi proyecto"`, Reload Script, y:

   ```
   curl.exe "http://127.0.0.1:7777/state/waiting?session_id=otra&cwd=C:/tmp/otro"   # la luz NO cambia
   curl.exe "http://127.0.0.1:7777/state/working?session_id=prueba&cwd=C:/tmp/mi%20proyecto"   # azul
   curl.exe "http://127.0.0.1:7777/state?project=mi%20proyecto"   # lo mismo que mira la luz
   ```

5. Verificá a mano (en Windows 11, 2026-12-04, ya se comprobó que el script corre
   de verdad, los cuatro colores, el atenuado, la reconexión y que los clics
   atraviesan la ventana; siguen pendientes el menú de la bandeja, un clic real y
   un inicio de sesión real):
   - la ventana es un círculo (sin recuadro alrededor) y los clics la atraviesan;
   - no aparece en la barra de tareas ni en Alt+Tab, y no toma el foco;
   - queda encima de las demás ventanas;
   - no tapa la barra de tareas, en las cuatro esquinas (y con la barra de tareas
     arriba o a un costado);
   - con escala de pantalla de 125 % o 150 % el tamaño se ve proporcionado;
   - al detener el daemon se atenúa sin trabar el script, y al levantarlo vuelve sola.
6. Limpiá las sesiones de prueba:

   ```
   Invoke-RestMethod -Method Post -Uri http://127.0.0.1:7777/hook -ContentType 'application/json' -Body '{"session_id":"prueba","hook_event_name":"SessionEnd"}'
   Invoke-RestMethod -Method Post -Uri http://127.0.0.1:7777/hook -ContentType 'application/json' -Body '{"session_id":"otra","hook_event_name":"SessionEnd"}'
   ```

### Desinstalar

Menú de la bandeja → **Exit**, y borrá el acceso directo de `shell:startup` si
lo creaste. AutoHotkey se desinstala desde Configuración → Aplicaciones.

---

## Diferencias con el widget Electron

- Se configuran en el archivo, no desde un menú.
- Consultan `/state` cada segundo en vez de escuchar `/events`: un cambio puede
  tardar hasta `pollIntervalMs` en verse.
- En Mac no hay tooltip (la luz no recibe el ratón); `claudeLight.status()` da
  la misma información. En Windows está en el ícono de la bandeja.
- En Windows el círculo es un recorte de la ventana: no tiene halo y el borde no
  tiene suavizado. Sobre fondos claros el borde del círculo se ve escalonado,
  porque `WinSetRegion` recorta sin antialiasing.
- Solo la pantalla principal.

## Tests

`npm test` incluye `widget-native/test/native-widgets.test.js`, que levanta un
daemon propio en un puerto libre y comprueba, leyendo los scripts tal como están:
que el bloque de configuración tiene las claves y los colores del daemon, que la
expresión regular del script de AutoHotkey toma el estado global (y no el de una
sesión) y que la URL con `?project=` que arman los dos widgets devuelve lo
esperado. Si hay un intérprete `lua` en el PATH, además corre `init.lua` con una
imitación de la API de Hammerspoon (`widget-native/test/mac-widget-check.lua`);
si no, ese test se omite.
