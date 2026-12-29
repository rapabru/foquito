# PLAN: Claude Light

Hoja de ruta por fases. Los cambios de cada versión están en
[CHANGELOG.md](CHANGELOG.md).

## Fase 0: Preparación
- [x] Detectar SO, versión de Node y herramientas disponibles
- [x] Leer la documentación actual de hooks y resumirla (`docs/hooks-reference.md`)
- [x] Estructura de carpetas, `git init`, `.gitignore`, `PLAN.md`, README inicial
- [x] `config.example.json` inicial (`config.json` queda ignorado)
- [x] Propuesta de contrato HTTP (`docs/http-contract.md`)
- [x] Contrato aprobado (2026-11-29): `idle_prompt` ignorado por defecto, `StopFailure` → `waiting`

## Fase 1: Daemon núcleo
- [x] Máquina de estados (4 estados, `done → idle` configurable)
- [x] Multi-sesión con prioridad `waiting > working > done > idle`
- [x] Limpieza de sesiones inactivas y de `working` colgado
- [x] Endpoints: `/hook`, `/state`, `/state/:estado`, `/events` (SSE), `/widget`, `/health`
- [x] Escucha solo en 127.0.0.1, con chequeo de `Origin` (y además de `Host` y `Sec-Fetch-Site`)
- [x] Tests con `node:test` (42, `npm test`)
- [x] En el puerto 80 valen `Host` y `Origin` sin puerto, y `/events` corta al cliente que junta más de 1 MB sin leer

## Fase 2: Hooks e instalador
- [x] `installer/install-hooks.js`: fusiona en `~/.claude/settings.json`, hace backup, es idempotente
- [x] `installer/uninstall-hooks.js`: revierte solo lo propio
- [x] Hooks que fallan en silencio con timeout corto (`command` + `node`, siempre sale con 0)
- [x] Prueba real con una sesión de Claude Code (`claude -p`; falta la prueba interactiva con permisos)
- [x] Tests con `node:test` (60 en total con los del daemon)
- [x] Extra: filtro `?project=` en `/state`, `/events` y `/widget` (65 tests)
- [x] Una opción sin valor no escribe nada, el temporal de `settings.json` no queda más abierto que el archivo y la app no pisa un cambio ajeno

## Fase 3: Widget Electron (Opción A)
- [x] Ventana transparente, siempre encima, click-through, en todos los escritorios, sin ícono en el dock
- [x] Reconexión automática (también si el widget arranca con el daemon apagado)
- [x] Bandeja: esquina, tamaño, mostrar/ocultar, salir; preferencias persistentes
- [x] Multi-monitor básico (submenú Pantalla; si se desconecta, vuelve a la principal)
- [x] Elegir «Todas las sesiones» o un proyecto activo, desde el menú de la bandeja (usa `?project=`)
- [x] Tests con `node:test` (77 en total); probado en macOS (Windows: ver la línea siguiente)
- [x] Verificado también en Windows 11 (2026-12-04), con el autoarranque `--widget electron`: anduvo bien. Siguen a mano el menú de la bandeja, un clic real y un inicio de sesión real
- [x] Verificado en pantalla en macOS con capturas (2026-12-02): 4 esquinas, transparencia, 5 tamaños, filtro por proyecto, atenuado y reconexión, colores y pulso
- [x] Colores por estado desde el menú (solo el widget), 2026-12-06
- [ ] Probar a mano el menú Colores en macOS y Windows
- [x] La luz se ve sobre fondos oscuros: borde claro en reposo y aro punteado sin conexión (los widgets nativos siguen atenuándose)
- [x] El ícono de la barra y el de la app son un foquito violeta; el de la barra toma el color del estado
- [ ] Probar a mano en macOS y Windows las dos líneas anteriores

## Fase 4: Widgets nativos (Opción B)
- [x] Hammerspoon `init.lua` (Mac): lienzo circular, `hs.http.asyncGet`, pulso, atenuado y reconexión, click-through, todos los escritorios
- [x] AutoHotkey v2 (Windows): ventana circular click-through, petición asíncrona con timeouts cortos, estado en la bandeja
- [x] Configuración arriba de cada archivo (puerto, proyecto, esquina, tamaño, margen, intervalo, colores)
- [x] README de instalación, prueba con curl y desinstalación (`widget-native/README.md`)
- [x] Tests con `node:test` (82 + 1 omitido si no hay `lua`): configuración, regex del estado global del AHK y URL con `?project=`
- [ ] Probar a mano con Hammerspoon instalado (la lógica se probó con una imitación de `hs`)
- [x] Probado en Windows 11 con AutoHotkey v2 (2026-12-04): corriendo de verdad, los 4 colores, el atenuado, la reconexión y que los clics atraviesan el widget
- [ ] Probar a mano en Windows con AutoHotkey v2 lo que falta: el menú de la bandeja, un clic real y un inicio de sesión real (lista en `widget-native/README.md`)

## Fase 5: Adaptadores de hardware
- [x] Interfaz `init` / `setState` / `close`; gestor con timeout por llamada, reintentos con backoff, coalescencia, aislamiento de fallos, log sin repetir y cierre ordenado
- [x] WLED (Breathe en `working`), OpenRGB (SDK por TCP, protocolo hasta v4, reconexión), Home Assistant (webhook)
- [x] Plantillas sin activar: Hue, Govee (LAN UDP), Luxafor (`daemon/adapters/templates/`)
- [x] `--dry-run` global y `dryRun` por adaptador; colores globales con override por adaptador; `--config` / `CLAUDE_LIGHT_CONFIG`
- [x] Validación: un adaptador mal configurado se avisa y se saltea
- [x] Tests con servidores falsos y prueba de punta a punta (123 en total); doc en `docs/hardware.md`
- [ ] Probar con el hardware real (lista en `docs/hardware.md`)

## Fase 6: Autoarranque
- [x] launchd (Mac): agentes `local.claude-light.daemon` y `.widget`, reinicio solo si falla, con `ThrottleInterval`
- [x] Tarea programada (XML con disparador del usuario actual, sin admin) o lanzador en la carpeta Inicio (Windows), sin consola
- [x] `install-autostart` / `uninstall-autostart` con `--widget`, `--method`, `--dry-run`; idempotentes (`docs/autostart.md`)
- [x] Tests con `node:test` (105 en total; plist validado con `plutil -lint`)
- [ ] Prueba real en macOS (instalar, reiniciar sesión, desinstalar) y en Windows: lista en `docs/autostart.md`
- [x] En Windows, reinstalar sin el widget también lo cierra, y el resumen no dice que lanzó una tarea que ya corría
- [x] Probar en Windows lo de la línea anterior (2026-12-23)
- [x] En Windows, desinstalar cierra también el lanzador de la carpeta Inicio, y el resumen dice si no se pudo lanzar
- [x] Probar en Windows lo de la línea anterior (2026-12-25)
- [x] En Windows, avisar de los procesos que no se pueden ver y decir cuando reinstalar quita el widget
- [ ] Probar en Windows la línea anterior

## Fase 7: Pulido y documentación
- [x] Sonido o notificación nativa opcional
- [x] CLI `claude-light` (`status`, `set`, `test`)
- [x] Logs rotativos y manejo de errores
- [x] README en inglés y en español, con imágenes (v0.2.0)
- [x] Guía de problemas frecuentes ampliada y documentación en inglés

## Fase 8: Ejecutables
- [x] Daemon embebible: `startDaemon` en `daemon/run.js` y `loadConfig({ dataDir })`; `node daemon/index.js` se comporta igual
- [x] Hook como ejecutable en Go (`hook/`), solo biblioteca estándar, con una prueba de paridad contra `claude-light-hook.mjs`
- [x] App empaquetada, un solo proceso con el daemon adentro: conectar y desconectar desde la bandeja, primer arranque, «Abrir al iniciar sesión»
- [x] `packaging/` con electron-builder: dmg y zip (arm64 y x64) en macOS, instalador NSIS y portable (x64) en Windows, sin certificado
- [x] Probada en macOS arm64 la app empaquetada: `/health`, conectar, eventos por el ejecutable, puerto ocupado y cierre
- [x] Workflow Release con los ejecutables: corrió con la etiqueta v0.5.0
- [x] Prueba en Windows 11 (2026-12-22): `dist:win`, instalador, portable, puerto ocupado, desinstalar y Defender, sin fallas de la app
- [x] Una sesión real en Windows con la app conectada (2026-12-23): anda bien y no se abre una ventana de consola por evento
- [x] El hook confirma con `/health` que escucha claude-light antes de mandar un evento
- [x] Un `settings.json` que es un enlace simbólico se conserva
- [x] El daemon apaga la luz al cancelar un pedido (evento `Interrupt`), probado con una sesión real
- [x] El hook `Interrupt` se instala solo si se detecta Claude Code 2.1.335 o más nuevo; la app lo suma a quien ya estaba conectado
- [x] La bandeja avisa cuando cancelar no apaga la luz enseguida, porque falta ese hook
- [x] El hook en Node no usa el proxy de `NODE_USE_ENV_PROXY`; el CLI, el widget y la app, tampoco
- [x] El aviso de la bandeja dice la causa y vuelve a consultar la versión sin reabrir la app
- [x] Probar en Windows las dos líneas anteriores (2026-12-28)
- [x] Un `claude` roto o colgado no corta la consulta de la versión ni deja procesos
- [x] Probar en Windows la línea anterior (2026-12-28)
- [x] La CLI encuentra el daemon de la app empaquetada cuando nadie eligió puerto
- [x] Los mensajes de consola que seguían en tuteo, en voseo
- [x] El instalador y el portable de Windows ya no llevan `elevate.exe`
- [ ] Probar en Windows la CLI con la app abierta, y el instalador y el portable sin `elevate.exe`
- [ ] Probar en macOS la CLI con la app abierta
- [x] CI con Node 20, 22, 24 y 26
- [x] Para publicar el repo: `THIRD_PARTY_NOTICES` en los ejecutables, `SECURITY.md` y acciones fijadas por SHA
- [x] Un test avisa si `THIRD_PARTY_NOTICES` nombra otra versión de Go o de electron-builder
- [x] Workflow manual `Package`: arma los ejecutables sin publicar nada
- [ ] Correr el workflow `Package`: GitHub solo deja lanzarlo cuando el archivo esté en `main`
- [ ] Al publicar el repo: activar el reporte privado de vulnerabilidades, que es adonde manda `SECURITY.md`
- [ ] Probar a mano en Windows: SmartScreen, el menú de la bandeja y «Abrir al iniciar sesión»
- [ ] Probar a mano en macOS: abrir el dmg bajado (Gatekeeper), «Abrir al iniciar sesión», cerrar sesión con la app abierta, y la app x64 en una Intel
