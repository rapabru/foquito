<h1 align="center">Claude Light</h1>

<p align="center">
  Una luz chica en tu pantalla que te dice en qué anda Claude Code,<br>
  para que puedas mirar otra cosa mientras trabaja.
</p>

<p align="center"><a href="README.md">English</a> · <b>Español</b></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/img/states-light.png">
    <img src="docs/img/states-dark.png" alt="La luz en sus cuatro estados: idle (gris con borde claro), working (azul), waiting (ámbar) y done (verde)" width="538">
  </picture>
</p>

| Luz | Estado | Qué significa |
|-----|--------|---------------|
| Azul, pulsando | `working` | Claude Code está trabajando |
| **Ámbar** | `waiting` | **te necesita**: un permiso o una respuesta |
| Verde | `done` | terminó; vuelve a gris a los 10 s |
| Gris, borde claro | `idle` | no pasa nada |

- **Siempre a la vista, nunca en el medio.** Queda encima de todo, también de las
  apps en pantalla completa, y los clics la atraviesan.
- **Todas tus sesiones en una sola luz.** Muestra la más urgente, o solo el proyecto
  que elijas.
- **Tus colores, tu esquina y tu tamaño**, desde el ícono de la barra de menú o la
  bandeja.
- **También luces de verdad.** Tiras LED con WLED, teclados con OpenRGB o lo que
  tengas en Home Assistant.
- **Local y cuidadosa.** Solo escucha en tu máquina y nunca frena una sesión.

Funciona en macOS y Windows. Es un proyecto comunitario no oficial, sin afiliación
ni aval de Anthropic.

## Descargar

Solo necesitás Claude Code. Bajá el archivo para tu sistema del
[último release](https://github.com/rapabru/claude-light/releases/latest):

| Sistema | Archivo |
|---------|---------|
| Windows | `claude-light-<versión>-win-x64-setup.exe` |
| Windows, sin instalar | `claude-light-<versión>-win-x64-portable.exe` (tarda varios segundos en abrir) |
| Mac con Apple Silicon (M1 o posterior) | `claude-light-<versión>-mac-arm64.dmg` |
| Mac con procesador Intel | `claude-light-<versión>-mac-x64.dmg` |

1. **Abrila.** En la Mac, primero arrastrá la app a Aplicaciones. Los ejecutables no
   están firmados con un certificado de desarrollador, así que el sistema avisa la
   primera vez:
   - Windows, «Windows protegió su PC»: **Más información → Ejecutar de todas
     formas**.
   - macOS 15 o posterior: intentá abrirla una vez y después andá a **Configuración
     del Sistema → Privacidad y seguridad → Abrir igualmente**.
   - macOS 14 o anterior: clic derecho sobre la app → **Abrir** → **Abrir**.
2. **Conectala.** La app pregunta **¿Conectar con Claude Code?**: elegí **Conectar**.
   Suma sus hooks a `settings.json`, con una copia de respaldo y sin tocar los
   demás. Nunca lo hace sin preguntar.
3. **Mandá un mensaje** en una sesión nueva de Claude Code. La luz se pone azul.

No hay ventana principal: todo está en el ícono de la barra de menú (macOS) o de la
bandeja (Windows). Qué hace cada opción, en [el menú de la app](docs/uso.md#el-menú-de-la-app).
Para actualizarla o desinstalarla, mirá [la app empaquetada](docs/empaquetado.md).

## Desde el repo

Con Node.js 22.12 o posterior (alcanza con la 20 si no usás el widget de escritorio):

```bash
git clone https://github.com/rapabru/claude-light.git
cd claude-light
npm run widget:install     # una sola vez: instala Electron
npm run install-hooks      # la conecta con Claude Code, con respaldo de settings.json
npm start                  # levanta el daemon; dejalo corriendo
```

Y en otra terminal, desde la misma carpeta:

```bash
npm run widget             # muestra la luz
```

Para ver los cuatro colores sin esperar a una sesión: `npm run cli -- test`.
Para desconectarla: `npm run uninstall-hooks`.

## Qué más puede hacer

| Función | Qué es |
|---------|--------|
| [Abrir al iniciar sesión](docs/uso.md#arranque-automático) | desde el menú de la app, o con un comando desde el repo |
| [Luces de hardware](docs/hardware.md) | WLED, OpenRGB y Home Assistant; plantillas para Hue, Govee y Luxafor. Por ahora, probadas solo con equipos simulados |
| [Notificaciones](docs/uso.md#notificaciones) | un aviso del sistema y un sonido cuando una sesión te necesita o termina |
| [Comandos de terminal](docs/uso.md#cli) | ver el estado de cada sesión, fijarlo a mano o probar los colores |
| [Widgets livianos](widget-native/README.md) | con Hammerspoon (macOS) o AutoHotkey (Windows), sin Electron |
| [API HTTP](docs/uso.md#api-http) | para armar tu propia luz: `GET /state`, un flujo en vivo y una página web |
| [Configuración](docs/uso.md#configuración) | puerto, colores, tiempos y log |

## Cómo funciona

```
Claude Code ──hooks──▶ daemon local (127.0.0.1:7777) ──▶ luz en la pantalla
                                                    ├──▶ tiras LED, teclados…
                                                    └──▶ lo que armes vos
```

Claude Code ejecuta un programa chico en cada evento de la sesión: un mensaje, un
permiso, el final. Ese programa le avisa al **daemon**, que lleva el estado de todas
las sesiones y se lo pasa a las luces. En la app para descargar viene todo junto.

## Privacidad y seguridad

- El daemon escucha solo en `127.0.0.1` y rechaza los pedidos que vienen de páginas
  web.
- Los eventos llevan el texto de tus mensajes. Van de Claude Code al daemon, adentro
  de tu máquina, y el daemon no guarda ese texto. De ahí no sale nada, salvo el
  estado, con el nombre del proyecto, si configurás luces propias.
- Antes de mandar un evento, el hook confirma que quien escucha es claude-light.
  Protege si otro programa ocupa el puerto por error, no de uno que se haga pasar por
  claude-light.
- Si el daemon está apagado, tus sesiones siguen como siempre: los hooks tienen un
  tiempo máximo corto y nunca devuelven un error.
- Para avisar un problema de seguridad en privado: [SECURITY.md](SECURITY.md).

## Si algo falla

- **La luz queda gris.** Reiniciá las sesiones de Claude Code que estaban abiertas
  cuando la conectaste, y fijate que el menú diga **Claude Code: conectado**.
- **La luz es un aro punteado.** No llega al daemon: volvé a abrir la app o, desde el
  repo, corré `npm start`.
- **Queda azul después de apretar Esc.** Actualizá Claude Code a la 2.1.335 o más
  nueva.

Más casos en [problemas frecuentes](docs/problemas-frecuentes.md).

## Documentación

| Tema | Dónde |
|------|-------|
| Uso: menú, CLI, notificaciones, configuración, API | [uso.md](docs/uso.md) |
| La app empaquetada: datos, actualizar, desinstalar, armarla | [empaquetado.md](docs/empaquetado.md) |
| Luces de hardware | [hardware.md](docs/hardware.md) |
| Arranque automático desde el repo | [autostart.md](docs/autostart.md) |
| Hammerspoon y AutoHotkey | [widget-native/README.md](widget-native/README.md) |
| Problemas frecuentes | [problemas-frecuentes.md](docs/problemas-frecuentes.md) |
| Contrato HTTP y hooks | [http-contract.md](docs/http-contract.md), [hooks-reference.md](docs/hooks-reference.md) |

## Desarrollo

```bash
npm test     # node:test, sin dependencias que instalar
```

El daemon usa solo módulos nativos de Node. Las carpetas están explicadas en
[uso.md](docs/uso.md#las-carpetas-del-repo), la hoja de ruta está en
[PLAN.md](PLAN.md) y los cambios, en [CHANGELOG.md](CHANGELOG.md).

## Licencia

[MIT](LICENSE)
