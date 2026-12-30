<p align="center">
  <img src="docs/img/logo.png" alt="Logo de Foquito: una lamparita violeta" width="72">
</p>

<h1 align="center">Foquito</h1>

<p align="center">
  Una luz chica en tu pantalla que te dice en qué anda Claude Code,<br>
  para que puedas mirar otra cosa mientras trabaja.
</p>

<p align="center"><a href="README.md">English</a> · <b>Español</b></p>

<p align="center">
  <a href="https://github.com/rapabru/foquito/releases/latest"><img src="docs/img/download-es.png" alt="Descargar para macOS y Windows" width="295"></a>
</p>

<p align="center">¿Venías de Claude Light? Foquito es una app nueva: <a href="docs/empaquetado.md#si-venías-de-claude-light">desconectá y desinstalá la anterior primero</a>.</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/img/hero-es-light.png">
    <img src="docs/img/hero-es-dark.png" alt="Dibujo de una pantalla: una terminal pregunta «¿Corro los tests?» mientras, arriba a la derecha, la luz brilla en ámbar con el cartel «Te necesita»; el foquito de la barra de menú también está ámbar" width="760">
  </picture>
</p>

## Qué te dice la luz

<table>
<tr>
<td width="88" align="center"><img src="docs/img/light-working.png" alt="Luz azul que pulsa" width="64"></td>
<td><b>Trabajando</b><br>Azul, pulsando: Claude Code está en eso.</td>
</tr>
<tr>
<td width="88" align="center"><img src="docs/img/light-waiting.png" alt="Luz ámbar" width="64"></td>
<td><b>Te necesita</b><br>Ámbar: un permiso o una respuesta.</td>
</tr>
<tr>
<td width="88" align="center"><img src="docs/img/light-done.png" alt="Luz verde" width="64"></td>
<td><b>Terminó</b><br>Verde: ya está. Vuelve a gris a los 10 s.</td>
</tr>
<tr>
<td width="88" align="center"><img src="docs/img/light-idle.png" alt="Luz gris con borde claro" width="64"></td>
<td><b>En reposo</b><br>Gris con borde claro: no pasa nada.</td>
</tr>
<tr>
<td width="88" align="center"><img src="docs/img/light-offline.png" alt="Aro punteado vacío" width="64"></td>
<td><b>Sin conexión</b><br>Aro punteado: mirá <a href="#si-algo-falla">si algo falla</a>.</td>
</tr>
</table>

- **Siempre a la vista, nunca en el medio.** Queda encima de todo, también de las
  apps en pantalla completa, y los clics la atraviesan.
- **Todas tus sesiones en una sola luz:** la más urgente, o solo el proyecto que
  elijas.
- **Tus colores, tu esquina y tu tamaño,** desde el foquito de la barra de menú o de
  la bandeja. En reposo es violeta y después toma el color del estado.
- **También luces de verdad:** tiras WLED, teclados con OpenRGB o Home Assistant
  ([hardware](docs/hardware.md), por ahora probado solo con equipos simulados).

Es un proyecto comunitario no oficial, sin afiliación ni aval de Anthropic.

## Descargar

Solo necesitás Claude Code. Bajá tu archivo del
[último release](https://github.com/rapabru/foquito/releases/latest):

| Sistema | El archivo termina en |
|---------|-----------------------|
| Windows | `win-x64-setup.exe` |
| Windows, sin instalar (tarda más en abrir) | `win-x64-portable.exe` |
| Mac con Apple Silicon (M1 o posterior) | `mac-arm64.dmg` |
| Mac con procesador Intel | `mac-x64.dmg` |

1. **Abrila.** En la Mac, primero arrastrá la app a Aplicaciones. Los ejecutables no
   están firmados con un certificado de desarrollador, así que el sistema avisa la
   primera vez.

   <details>
   <summary>Cómo abrirla igual</summary>

   - Windows, «Windows protegió su PC»: **Más información → Ejecutar de todas
     formas**.
   - macOS 15 o posterior: intentá abrirla una vez y después andá a **Configuración
     del Sistema → Privacidad y seguridad → Abrir igualmente**.
   - macOS 14 o anterior: clic derecho sobre la app → **Abrir** → **Abrir**.

   </details>

2. **Conectala.** La app pregunta **¿Conectar con Claude Code?**: elegí **Conectar**.
   Suma sus hooks al `settings.json` de Claude Code, con una copia de respaldo y sin
   tocar los demás. Nunca lo hace sin preguntar.
3. **Mandá un mensaje** en una sesión nueva de Claude Code. La luz se pone azul.

No hay ventana principal: todo está en el ícono del foquito, en la
barra de menú (macOS) o en la bandeja (Windows). Qué hace cada opción, en
[el menú de la app](docs/uso.md#el-menú-de-la-app). Para actualizarla o
desinstalarla, mirá [la app empaquetada](docs/empaquetado.md).

<details>
<summary>O correrla desde el repo</summary>

Con Node.js 22.12 o posterior (alcanza con la 20 si no usás el widget de escritorio):

```bash
git clone https://github.com/rapabru/foquito.git
cd foquito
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

</details>

## Qué más puede hacer

| Función | Qué es |
|---------|--------|
| [Abrir al iniciar sesión](docs/uso.md#arranque-automático) | desde el menú de la app, o un comando desde el repo |
| [Notificaciones](docs/uso.md#notificaciones) | aviso del sistema y sonido cuando te necesita o termina |
| [Comandos de terminal](docs/uso.md#cli) | ver cada sesión, fijar el estado o probar los colores |
| [Widgets livianos](widget-native/README.md) | Hammerspoon (macOS) o AutoHotkey (Windows), sin Electron |
| [API HTTP](docs/uso.md#api-http) | para armar tu propia luz |
| [Configuración](docs/uso.md#configuración) | puerto, colores, tiempos y log |

Más documentación: [uso](docs/uso.md) ·
[arranque automático desde el repo](docs/autostart.md) ·
[contrato HTTP](docs/http-contract.md) · [hooks](docs/hooks-reference.md)

## Si algo falla

- **La luz queda gris.** Reiniciá las sesiones de Claude Code que estaban abiertas
  cuando la conectaste, y fijate que el menú diga **Claude Code: conectado**.
- **La luz es un aro punteado.** No llega al daemon, el programita que está detrás de
  la luz: volvé a abrir la app o, desde el repo, corré `npm start`.
- **Queda azul después de apretar Esc.** Actualizá Claude Code a la 2.1.335 o más
  nueva.

Más casos en [problemas frecuentes](docs/problemas-frecuentes.md).

## Privacidad y seguridad

- El daemon escucha solo en `127.0.0.1` y rechaza los
  pedidos que vienen de páginas web.
- Los eventos llevan el texto de tus mensajes. El daemon no lo guarda, y de tu máquina
  no sale nada, salvo el estado, con el nombre del proyecto, si configurás luces
  propias.
- Para avisar un problema de seguridad en privado: [SECURITY.md](SECURITY.md).

<details>
<summary>Cómo funciona</summary>

```
Claude Code ──hooks──▶ daemon local (127.0.0.1:7777) ──▶ luz en la pantalla
                                                    ├──▶ tiras LED, teclados…
                                                    └──▶ lo que armes vos
```

Claude Code ejecuta un programa chico (un hook) en cada evento de la sesión: un
mensaje, un permiso, el final. Ese programa le avisa al **daemon**, que lleva el estado
de todas las sesiones y se lo pasa a las luces. La app para descargar trae todo junto.

Antes de mandar un evento, el hook confirma que quien escucha es Foquito. Protege
si otro programa ocupa el puerto por error, no de uno que se haga pasar por
Foquito. Si el daemon está apagado, tus sesiones siguen como siempre: los hooks
tienen un tiempo máximo corto y nunca devuelven un error.

</details>

## Desarrollo

```bash
npm test
```

Los tests usan `node:test`, sin dependencias que instalar, y el daemon usa solo módulos
nativos de Node. Mirá
[las carpetas](docs/uso.md#las-carpetas-del-repo), la [hoja de ruta](PLAN.md) y los
[cambios](CHANGELOG.md).

## Licencia

[MIT](LICENSE)
