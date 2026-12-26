[English](en/autostart.md) · Español

# Arranque automático

`npm run install-autostart` deja el daemon (y, si se pide, el widget Electron)
arrancando solo cada vez que iniciás sesión. `npm run uninstall-autostart` lo
quita. Los dos comandos escriben solo archivos propios de claude-light y no
tocan nada más.

```
npm run install-autostart                          # solo el daemon
npm run install-autostart -- --widget electron     # daemon + widget Electron
npm run install-autostart -- --dry-run             # muestra qué haría, sin hacer nada
npm run uninstall-autostart                        # quita todo lo instalado
```

| Opción | Qué hace |
|--------|----------|
| `--widget electron\|none` | Arranca también el widget Electron. Por defecto `none`: qué widget usa cada uno lo decide el usuario. |
| `--method task\|startup` | Solo Windows: tarea programada (por defecto) o lanzador en la carpeta Inicio. |
| `--node <ruta>` | El `node` que se usa para el daemon. Por defecto, el que corre el comando. |
| `--restart` | Solo Windows: cierra lo que está corriendo de cada componente pedido (primero el lanzador, después el daemon o el widget) y lanza lo nuevo, sin cerrar sesión. Mirá [Aplicar un cambio sin cerrar sesión](#aplicar-un-cambio-sin-cerrar-sesión). En macOS no hace falta. |
| `--dry-run` | Muestra cada archivo con su contenido y cada comando, sin escribir ni ejecutar nada. |
| `--platform darwin\|win32` | Junto con `--dry-run`: vista previa para el otro sistema (con rutas de ejemplo). |
| `-h`, `--help` | Ayuda. |

Reglas comunes:

- **Instalar deja exactamente lo pedido.** Correrlo dos veces deja lo mismo. Si
  antes instalaste con `--widget electron` y ahora sin esa opción, quita el
  arranque del widget y lo cierra, en Windows igual que en macOS (en Windows,
  primero su lanzador). En Windows, además, la salida dice que se quitó y da el
  comando para conservarlo. Si nunca instalaste su arranque automático, un widget que
  hayas abierto a mano queda como está. En Windows, cambiar de `--method` quita el del otro método
  y, antes de lanzar el nuevo, cierra lo que corría con él.
- **Desinstalar quita todo lo propio** (daemon y widget, y en Windows los dos
  métodos) y cierra el daemon y el widget que estén corriendo: en macOS lo hace
  `launchctl bootout`, y en Windows el propio comando (mirá
  [Al desinstalar](#al-desinstalar)). Si no había nada, lo dice y sale con 0.
- **Rutas fijas.** Se guarda la ruta absoluta del repo y la de `node` al momento
  de instalar. Si movés el repo o cambiás de versión de node, y la ruta de node
  cambia (nvm, Homebrew Cellar), volvé a correr `install-autostart`. Instalá
  desde la copia del repo que vas a usar siempre. Si el node que lo corre depende
  de la versión (nvm, fnm, Volta, asdf, mise, nodenv, n o Homebrew Cellar), el
  instalador lo avisa, también con `--dry-run`, y sugiere un node que no cambie si
  encuentra uno (`/opt/homebrew/bin/node`, `/usr/local/bin/node` o el del
  instalador oficial de Windows). Se elige con `--node <ruta>`.
- **`--widget electron` necesita Electron instalado** en `widget-electron/node_modules`.
  Si falta, el comando corta antes de tocar nada y pide correr `npm run widget:install`.
- **Logs** en la carpeta `logs/` del repo (no se versiona):
  - `daemon.log`: el log del daemon. Se lanza con `--log-file <repo>/logs/daemon.log`
    y el propio daemon lo rota por tamaño: al pasar 1 MB pasa a `daemon.log.1`, y
    guarda hasta `daemon.log.5`. Se cambia con `logMaxBytes` y `logFiles` en
    `config.json`. Un error no atrapado queda ahí con su stack y el daemon sale
    con código 1, así launchd o la tarea programada lo vuelven a lanzar.
  - `daemon-salida.log`: la salida estándar del daemon. Solo recibe lo que pase
    antes de que arranque su log (un error de node, una opción mal escrita) o si
    no puede escribir `daemon.log`. Normalmente queda vacío.
  - `widget.log`: la salida del widget Electron. No rota; escribe poco.
- Códigos de salida: 0 bien, 1 error (no se pudo instalar), 2 opciones inválidas.

## macOS: launchd

Se escriben agentes de usuario en `~/Library/LaunchAgents`:

| Archivo | Programa |
|---------|----------|
| `local.claude-light.daemon.plist` | `<node> <repo>/daemon/index.js --log-file <repo>/logs/daemon.log`, con el repo como carpeta de trabajo; `StandardOutPath` y `StandardErrorPath` en `logs/daemon-salida.log` |
| `local.claude-light.widget.plist` | `<repo>/widget-electron/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron <repo>/widget-electron` |

Cómo está configurado y por qué:

- `RunAtLoad`: arranca al iniciar sesión y en el momento de instalarlo.
- `KeepAlive` con `SuccessfulExit = false`: launchd lo relanza solo si el proceso
  muere con error o por una señal. Si sale con código 0 no lo relanza, así que
  **Salir** en el menú del widget lo cierra de verdad hasta el próximo inicio de sesión.
  Lo mismo pasa con una segunda instancia del widget, que cede y sale con 0.
  Un `KeepAlive = true` lo relanzaría siempre y no habría forma de cerrarlo desde el menú.
- `ThrottleInterval = 30`: como mucho un arranque cada 30 s. Un error que se
  repite, como el puerto ocupado o un `config.json` roto, queda en `logs/daemon.log` cada
  30 s y no se convierte en un bucle que gasta CPU.
- El widget lleva `LimitLoadToSessionType = Aqua` (solo en la sesión gráfica) y
  `ProcessType = Interactive` (sin los límites de CPU que launchd aplica a los
  procesos de fondo).
- Se lanza el binario de Electron directamente, sin `npm`, para que launchd vigile
  el proceso real y no un intermediario.

Carga y descarga: `launchctl bootstrap gui/<uid> <plist>` y
`launchctl bootout gui/<uid>/<label>`, que es la interfaz actual (desde macOS
10.10). Al reinstalar, primero hace `bootout` y después `bootstrap`, con hasta 3
intentos, porque `bootout` termina de descargar el agente un instante después de
volver. Si `bootstrap` sigue fallando, prueba con `launchctl load -w`, la interfaz
anterior, que todavía funciona y resuelve el caso de un agente cargado a mano con
`load`. Al desinstalar pasa lo mismo con `bootout` y `unload`. Como reinstalar ya
detiene y vuelve a arrancar el agente, el cambio vale en el momento: `--restart`
se acepta, pero en macOS no cambia nada (la salida lo dice).

Desde macOS 13 aparece la notificación «Se añadió un ítem en segundo plano» y el
ítem queda en **Ajustes del Sistema → General → Ítems de inicio** (puede figurar
como `node` o `Electron`). Si lo desactivás ahí, launchd no lo arranca.

### Verificar

```
launchctl print gui/$(id -u)/local.claude-light.daemon | grep -E 'state|pid|last exit'
launchctl list | grep claude-light          # PID y último código de salida
curl http://127.0.0.1:7777/health
```

`state = running` y un `pid` indican que está corriendo. Si `last exit code` es
distinto de 0, el motivo está en `logs/daemon.log` (o, si el daemon ni llegó a
arrancar su log, en `logs/daemon-salida.log`).

### Logs

```
tail -f logs/daemon.log
cat logs/daemon-salida.log      # errores de antes de que arranque el log
tail -f logs/widget.log
```

### Desinstalar a mano (si el comando falla)

```
launchctl bootout gui/$(id -u)/local.claude-light.daemon
launchctl bootout gui/$(id -u)/local.claude-light.widget
rm -f ~/Library/LaunchAgents/local.claude-light.daemon.plist ~/Library/LaunchAgents/local.claude-light.widget.plist
```

## Windows: tarea programada o carpeta Inicio

> **En PowerShell**, `npm` es el script `npm.ps1`, y PowerShell se come el `--` de
> `npm run install-autostart -- --dry-run`: npm se queda con las opciones. Los
> instaladores y la CLI lo detectan. Las opciones sin valor (`--dry-run`, `--json`,
> `--all`) se aplican igual, con una nota. Si se pierde una con valor (`--widget`,
> `--method`, `--port`…), el comando corta sin tocar nada y dice qué correr. Para
> evitarlo, usá `npm.cmd run …` o `node installer/install-autostart.js --dry-run`.

### Método `task` (por defecto)

Por cada componente se escriben dos archivos en `%LOCALAPPDATA%\claude-light\autostart\`
y se registra una tarea:

| Archivo | Para qué |
|---------|----------|
| `daemon.vbs`, `widget.vbs` | Lanzador: corre el programa sin ventana y suma su salida a `logs\daemon-salida.log` o `logs\widget.log` |
| `daemon-task.xml`, `widget-task.xml` | Definición de la tarea, registrada con `schtasks /Create /TN <nombre> /XML <archivo> /F` |

Las tareas se llaman `claude-light-daemon` y `claude-light-widget`, y quedan en
la raíz de la Biblioteca del Programador de tareas.

Por qué así:

- **Sin administrador.** `schtasks /Create /SC ONLOGON` crea un disparador para
  *cualquier* usuario, y eso pide una consola elevada («Acceso denegado» si no).
  El XML usa un `LogonTrigger` con el `UserId` del usuario actual y un principal
  `InteractiveToken` con `LeastPrivilege`, que es lo mismo que crea el asistente
  gráfico para tu propio usuario y no pide elevar. Esto no se pudo probar todavía
  en Windows. Si `schtasks` igual lo rechaza, el comando lo dice y sugiere
  `--method startup`.
- **Sin el límite de `/TR`.** `/TR` admite 261 caracteres, y con rutas largas o
  con espacios (como `C:\Users\…\mis proyectos\…`) se pasa enseguida. En
  el XML el programa y sus argumentos van en campos separados, sin límite práctico
  y sin el problema de anidar comillas.
- **Sin ventana de consola.** `node.exe` es una app de consola: lanzado directo
  abre una ventana negra. El lanzador `.vbs` corre con `wscript.exe //B`, que no
  tiene ventana, y lanza `cmd.exe /d /s /c ""node.exe" "daemon\index.js" --log-file "logs\daemon.log" >> "logs\daemon-salida.log" 2>&1"`
  con la ventana oculta (`Run …, 0, True`). Es el mecanismo más simple que no
  necesita instalar nada. PowerShell con `-WindowStyle Hidden` deja ver un
  parpadeo, y `conhost --headless` no está documentado.
- **Lo vuelve a lanzar si muere con error.** El `.vbs` espera a que el programa
  termine. Si sale con 0 (Ctrl+C, **Salir** en el widget), termina y no vuelve. Con
  otro código lo vuelve a lanzar a los 30 s, como `KeepAlive` en launchd. Tras 5
  fallos seguidos de menos de 1 minuto (puerto ocupado, `config.json` roto) se
  rinde, para no reintentar para siempre, y si el `.vbs` ya no existe porque se
  desinstaló, no vuelve a lanzar nada. El reintento lo hace el lanzador porque el
  `RestartOnFailure` de la tarea solo actúa si la tarea no logra arrancar, no
  cuando el proceso termina con error.
- `ExecutionTimeLimit = PT0S`: sin límite. Por defecto Windows detiene las tareas
  a las 72 horas.
- `MultipleInstancesPolicy = IgnoreNew`: si ya está corriendo, no arranca otra.
  Por eso, para aplicar un cambio ya, se reinstala con `--restart` (mirá
  [Aplicar un cambio sin cerrar sesión](#aplicar-un-cambio-sin-cerrar-sesión)).
- No se detiene con la batería ni al salir de inactividad.
- El `.vbs` y el `.xml` se escriben en UTF-16 con BOM, así funcionan rutas con
  acentos (`C:\Users\José\…`). Es además el formato en que el Programador de
  tareas exporta sus XML.
- Al instalar, la tarea se lanza enseguida con `schtasks /Run`, salvo que su
  lanzador ya esté corriendo: se revisa igual que con el método `startup` (abajo),
  porque con `IgnoreNew` `/Run` sale bien aunque no lance nada.
- Si `/Run` falla, la salida lo marca con «sin efecto», no dice que lo lanzó y
  agrega: «No se pudo lanzar ahora el daemon (arriba, «sin efecto»): arranca en el
  próximo inicio de sesión. Para reintentarlo sin cerrar sesión: schtasks /Run /TN
  claude-light-daemon». Si el otro componente sí se lanzó, también lo dice.

### Método `startup`

`npm run install-autostart -- --method startup` copia el mismo lanzador `.vbs`
a la carpeta Inicio del usuario
(`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`, la que abre
`Win+R → shell:startup`), como `claude-light-daemon.vbs` y `claude-light-widget.vbs`.
Windows los ejecuta con `wscript` al iniciar sesión. No usa el Programador de
tareas, así que no necesita permisos de ningún tipo. Si el proceso muere con
error, lo vuelve a lanzar el mismo `.vbs`, igual que con la tarea. Al instalar, el lanzador se ejecuta enseguida.

La carpeta Inicio no tiene el `IgnoreNew` de la tarea, así que el instalador lo
imita: antes de lanzar el `.vbs` se fija con PowerShell si ya hay un
`wscript.exe` (o `cscript.exe`) corriendo ese mismo archivo, con su ruta completa.
Si lo hay, escribe el `.vbs` nuevo pero no lanza otro, y la salida dice «ya
estaba corriendo; lo nuevo vale desde el próximo inicio de sesión. Usá --restart
para relanzarlo ahora». El que corre sigue con la línea de comandos que leyó al
arrancar: para usar ya lo nuevo (otro `--node`, por ejemplo), volvé a instalar
con `--restart` (mirá [Aplicar un cambio sin cerrar sesión](#aplicar-un-cambio-sin-cerrar-sesión)),
o cerrá sesión y volvé a entrar. Si PowerShell falla, avisa y lo lanza igual. Sin
este chequeo, instalar dos veces seguidas dejaba dos lanzadores: el segundo no
arrancaba nada útil y se rendía solo a los dos minutos y medio. El método `task`
hace el mismo chequeo antes de `schtasks /Run`, con el mismo mensaje, así la salida
no dice que lanzó algo que ya estaba corriendo.

### Aplicar un cambio sin cerrar sesión

Con los dos métodos, un lanzador que ya corre sigue con lo que leyó al arrancar:
la tarea tiene `IgnoreNew` y el método `startup` lo imita. Para que un cambio
(otro `--node`, `--widget electron`, una versión nueva del repo) valga ya, sin
cerrar sesión, agregá `--restart`:

```
npm run install-autostart -- --restart
npm run install-autostart -- --method startup --widget electron --restart
```

Para cada componente pedido, después de escribir los archivos nuevos y antes de
lanzarlo:

- **Método `startup`**: busca con PowerShell el `wscript.exe` (o `cscript.exe`)
  que corre su `.vbs` y lo cierra; **después** cierra el `node.exe` del daemon (o
  el `electron.exe` del widget) de este repo, y recién ahí lanza el `.vbs` nuevo.
  El orden importa: si se cerrara primero el programa, el lanzador lo vería morir
  con error y lo volvería a lanzar a los 30 s, con la línea de comandos vieja.
- **Método `task`**: se fija si el lanzador de la tarea está corriendo y hace
  `schtasks /End`, que corta ese `wscript.exe`. Si un segundo después sigue vivo,
  lo cierra con `Stop-Process`. Después cierra el programa de ese componente, que
  `/End` deja corriendo, y recién ahí hace `schtasks /Run`.

Si cerró algo, espera un segundo antes de lanzar: `Stop-Process` vuelve antes de
que el proceso termine de morir, y un widget nuevo que todavía encuentra al viejo
cede y sale sin que su lanzador lo reintente.

La salida dice qué cerró y que lanzó lo nuevo. Con el método `startup`:

```
  cerrado   lanzador del daemon (wscript.exe, PID 3816)
  cerrado   daemon (node.exe, PID 4120)
  lanzado   wscript.exe //B //Nologo "C:\Users\ana\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\claude-light-daemon.vbs"
Autoarranque instalado (lanzador en la carpeta Inicio): daemon. Se lanzó ahora y arranca solo en cada inicio de sesión.
Con --restart: se cerró lo que corría (arriba, «cerrado») y se lanzó lo nuevo.
```

Con el método `task`:

```
  ok        schtasks /End /TN claude-light-daemon
  cerrado   lanzador del daemon (wscript.exe, PID 3816)
  cerrado   daemon (node.exe, PID 4120)
  ok        schtasks /Run /TN claude-light-daemon
```

Si no hay nada corriendo, dice `no queda corriendo el daemon de este repo ni su
lanzador` y lanza igual. Si PowerShell no puede listar los procesos o no puede
cerrar el daemon o el widget, lo avisa y lanza igual. Con los dos métodos, si no
puede cerrar el lanzador, no cierra el programa (el lanzador lo volvería a lanzar)
ni lanza otro: queda lo de antes y la salida termina con «No se pudo cerrar: ver
el aviso de arriba». Como al desinstalar, se cierra el daemon o el widget de este
repo aunque se haya abierto a mano.

Sin `--restart` no se cierra lo que corre de los componentes pedidos con el mismo
método: si el lanzador ya
corría, la salida termina con «Usá --restart para relanzarlo ahora». Con
`--dry-run --restart`, el plan muestra los pasos de cierre antes de «lanzar» (o
de `schtasks /Run`). En macOS `--restart` se acepta pero no cambia nada:
reinstalar ya reinicia siempre (`bootout` + `bootstrap`), y la salida lo dice.

**Cambiar de método** (`--method task` a `startup`, o al revés) hace lo mismo
con el método que dejás, con o sin `--restart`: primero corta su lanzador y
cierra su daemon o widget, después borra la tarea o el `.vbs` de Inicio, y recién
entonces lanza el nuevo, así no conviven dos lanzadores.

### Procesos que Windows no deja ver

Windows no muestra qué ejecuta un proceso que corre como administrador o que es de
otro usuario. Si hay un `node.exe`, un `electron.exe` o un lanzador así, al
reinstalar con `--restart`, al cambiar de método o de componentes y al
desinstalar, la salida avisa que puede ser de este repo, con su PID, y no lo
cierra. Si es tuyo, cerralo desde el Administrador de tareas.

### Limitaciones conocidas

- Una ruta del repo o de node con `%` o comillas no se admite. `cmd.exe` no
  deja escapar `%` en una línea `/c`, y el comando corta con un mensaje claro.
- VBScript: Windows 11 24H2 lo trae como «característica a petición», activada
  por defecto, y Microsoft anunció que la va a desactivar más adelante. Si
  `wscript.exe` no está, ninguno de los dos métodos arranca. Habría que cambiar
  el lanzador por otro.
- Al desinstalar se cierran el daemon y el widget de este repo aunque los hayas
  abierto a mano (mirá [Al desinstalar](#al-desinstalar)). Lo mismo al instalar
  con `--restart` o al cambiar de método, con los componentes que se lanzan, y al
  reinstalar sin un componente que estaba instalado (por ejemplo, sin
  `--widget electron`).

### Al desinstalar

`npm run uninstall-autostart` cierra el daemon y el widget que estén corriendo,
como `launchctl bootout` en macOS. Solo lo hace si hay algún lanzador `.vbs`
instalado, en este orden:

1. `schtasks /End` de cada tarea, que corta el `wscript.exe` del lanzador.
2. Para cada componente, busca con PowerShell (`Get-CimInstance Win32_Process`) el
   `wscript.exe` (o `cscript.exe`) que corre su `.vbs` de la carpeta Inicio y lo
   cierra con `Stop-Process`. Después cierra el programa: los `node.exe` que tienen
   `<repo>\daemon\index.js` en su línea de comandos o los `electron.exe` que tienen
   `<repo>\widget-electron`. La ruta se compara entera, sin distinguir mayúsculas
   ni el tipo de barra, así que no toca el daemon de otra copia del repo
   (`…\claude-light-otro`) ni otros programas de node.
3. Borra los `.vbs`, y después las tareas.

El orden importa con el método `startup`, donde `/End` no corta nada. Si solo se
cerrara el programa, el lanzador quedaría dormido hasta 30 s, y una reinstalación
enseguida lo vería corriendo y no lanzaría otro. Por eso se cierra primero el
lanzador. Si no se puede cerrar, el programa se cierra igual: el `.vbs` se borra
a continuación y, sin él, el lanzador no lo vuelve a lanzar.

Desde la lista de procesos no se distingue con seguridad cuáles lanzó el
autoarranque, así que también se cierran un daemon o un widget de este repo que
hayas abierto a mano (un `npm start` no, porque usa una ruta relativa). La salida
dice qué cerró (`cerrado   daemon (node.exe, PID …)`) o que no queda nada
corriendo (salvo [lo que Windows no deja ver](#procesos-que-windows-no-deja-ver)). Si
PowerShell falla, lo avisa y la desinstalación sigue; en ese caso, cerralos como
se explica abajo.

### Verificar

```
schtasks /Query /TN claude-light-daemon /V /FO LIST
curl http://127.0.0.1:7777/health
```

En el Programador de tareas (`taskschd.msc`), la tarea aparece en la Biblioteca.
«Resultado de la última ejecución» `0x41301` significa que está corriendo. Con el
método `startup`, mirá `shell:startup` y **Administrador de tareas → Inicio**.

### Logs

```
type logs\daemon.log
powershell Get-Content logs\daemon.log -Wait
type logs\daemon-salida.log
```

El daemon rota `daemon.log` solo (ver arriba). `cmd.exe` suma la salida estándar
a `daemon-salida.log`, que solo recibe errores de antes de que arranque el log.

### Cerrar el daemon que quedó corriendo

`npm run uninstall-autostart` ya lo cierra. Esto sirve para cerrarlo sin
desinstalar, o si el comando avisó que no pudo. Si avisó que puede estar abierto
como administrador o por otro usuario, usá una consola de administrador o el
Administrador de tareas.

Con el autoarranque instalado, el lanzador vuelve a lanzar el daemon a los 30 s si
lo matás. Primero cortá el lanzador: con la tarea, `schtasks /End /TN claude-light-daemon`;
con el método `startup`, el `wscript.exe` que corre `claude-light-daemon.vbs`:

```
powershell "Get-CimInstance Win32_Process | ? { $_.Name -eq 'wscript.exe' -and $_.CommandLine -like '*claude-light*' } | % { Stop-Process -Id $_.ProcessId }"
```

Después cerrá el daemon:

```
powershell "Get-NetTCPConnection -LocalPort 7777 -State Listen | % { Stop-Process -Id $_.OwningProcess }"
```

### Desinstalar a mano (si el comando falla)

Primero cerrá el daemon y el widget como en la sección anterior. Estos comandos
son para `cmd.exe`: en PowerShell o en Git Bash, `%LOCALAPPDATA%` y `%APPDATA%` no
se expanden.

```
schtasks /Delete /TN claude-light-daemon /F
schtasks /Delete /TN claude-light-widget /F
rmdir /s /q "%LOCALAPPDATA%\claude-light\autostart"
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\claude-light-*.vbs"
```

## Widgets nativos (Hammerspoon, AutoHotkey)

`install-autostart` no los arranca: cada uno tiene su propio mecanismo y basta
con el daemon instalado.

- **Hammerspoon (Mac):** en las Preferencias de Hammerspoon, marcá **Launch
  Hammerspoon at login**. Hammerspoon carga `~/.hammerspoon/init.lua` al
  arrancar, y con eso arranca la luz.
- **AutoHotkey (Windows):** creá un acceso directo al script `.ahk` de
  `widget-native/win/` dentro de `shell:startup` (`Win+R → shell:startup`, clic
  derecho → Nuevo → Acceso directo).

## Prueba a mano

Lo que no se puede probar con los tests porque necesita el sistema real.

### macOS

1. Detené el daemon que tengas corriendo a mano (Ctrl+C en su terminal), si hay
   uno: si no, el de launchd encuentra el puerto ocupado y reintenta cada 30 s.
2. `npm run install-autostart -- --dry-run --widget electron` y revisá rutas y comandos.
3. `npm run install-autostart -- --widget electron`. Debería decir `ok` en los dos
   `bootstrap` y la luz debería aparecer en unos segundos.
4. `launchctl list | grep claude-light` muestra los dos con PID, y
   `curl http://127.0.0.1:7777/health` responde.
5. Correrlo de nuevo: sale bien y queda igual.
6. Matar el daemon con `kill -9 <pid>`: launchd lo relanza (puede tardar hasta 30 s).
7. **Salir** en el menú del widget: no vuelve hasta el próximo inicio de sesión.
8. Cerrar sesión y volver a entrar (o reiniciar): el daemon y la luz arrancan
   solos. Abrir una sesión de programación con los hooks instalados y ver que la luz cambia de color.
9. Revisar `logs/daemon.log` y `logs/widget.log`. `logs/daemon-salida.log` está vacío.
10. `npm run uninstall-autostart`: la luz se apaga, el daemon se detiene y no
    quedan `.plist` de claude-light en `~/Library/LaunchAgents`. Correrlo de nuevo
    dice «Nada que hacer».

### Windows

1. Cerrar cualquier daemon que esté corriendo a mano.
2. `npm run install-autostart -- --dry-run --widget electron` y revisar rutas y comandos.
3. `npm run install-autostart -- --widget electron` desde una consola **sin**
   administrador. Confirmar que `schtasks /Create` no da «Acceso denegado». Si lo
   da, anotarlo y seguir con `--method startup`.
4. No aparece ninguna ventana de consola. La luz aparece y `curl http://127.0.0.1:7777/health` responde.
5. En `taskschd.msc`, las dos tareas están en la Biblioteca, con el disparador
   «Al iniciar sesión» de tu usuario.
6. Correrlo de nuevo: sale bien y queda igual. Matar el daemon
   (`Stop-Process` al node que escucha en el 7777): vuelve a responder en unos 30 s.
7. Cerrar sesión y volver a entrar: el daemon y la luz arrancan solos y sin
   ventanas. Abrir una sesión de programación con los hooks instalados y ver que la luz cambia de color.
8. Revisar `logs\daemon.log` y `logs\widget.log` (`logs\daemon-salida.log`, vacío). Confirmar que una ruta del
   repo con espacios y acentos funciona.
9. Probar `--method startup`: las tareas desaparecen, los `.vbs` aparecen en
   `shell:startup` y al volver a iniciar sesión arranca igual.
10. `npm run uninstall-autostart`: dice `cerrado` para el daemon y el widget, la
    luz se apaga, `curl http://127.0.0.1:7777/health` ya no responde y no quedan
    tareas ni `.vbs`. Pasado un minuto siguen cerrados. Correrlo de nuevo dice
    «Nada que hacer». Repetirlo instalado con `--method startup`.
11. Reinstalar enseguida: con `--method startup --widget electron` instalado,
    correr `npm run uninstall-autostart` y, sin esperar, `npm run
    install-autostart -- --method startup --widget electron`. La salida no dice
    «ya estaba corriendo» y `curl http://127.0.0.1:7777/health` responde en unos
    segundos.
