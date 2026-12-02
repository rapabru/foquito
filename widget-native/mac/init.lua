-- claude-light: widget nativo para Hammerspoon (macOS), Opción B.
--
-- Dibuja un círculo luminoso en una esquina de la pantalla principal con el
-- estado de las sesiones de Claude Code, igual que el widget HTML del daemon
-- (GET /widget): mismo color por estado, pulso en `working`, `idle` tenue y la
-- luz atenuada cuando el daemon no responde. Consulta GET /state cada
-- `pollIntervalMs` (sin bloquear Hammerspoon) y vuelve sola cuando el daemon
-- se levanta de nuevo.
--
-- La luz deja pasar los clics, está en todos los escritorios (también sobre
-- apps en pantalla completa), queda encima de todo y nunca toma el foco.
--
-- Cómo cargarlo, sin pisar tu ~/.hammerspoon/init.lua (ver widget-native/README.md):
--   dofile("/ruta/al/repo/widget-native/mac/init.lua")
-- o, enlazado o copiado como ~/.hammerspoon/claude_light.lua:
--   require("claude_light")
--
-- Para cambiar la configuración sin editar este archivo, definí antes de
-- cargarlo una tabla global con solo las claves que quieras cambiar:
--   claudeLightConfig = { project = "mi-proyecto", corner = "top-left" }
--
-- Desde la consola de Hammerspoon:
--   claudeLight.status()              estado actual (tabla)
--   claudeLight.stop()                quita la luz y frena los timers
--   claudeLight.start({ size = 48 })  la vuelve a mostrar, con cambios opcionales
--
-- El código es compatible con Lua 5.1 a 5.4 (Hammerspoon usa 5.4).

-- ============================ CONFIGURACIÓN ============================
local CONFIG = {
  -- Puerto del daemon (el mismo que `port` en config.json).
  port = 7777,
  -- Proyecto a mirar: el nombre de la carpeta donde se abrió la sesión.
  -- Vacío = todas las sesiones. Se manda como ?project=<nombre> codificado.
  project = "",
  -- Esquina: "top-left", "top-right", "bottom-left" o "bottom-right".
  -- Por defecto abajo a la derecha, para no chocar con el widget Electron
  -- (que arranca arriba a la derecha) si usás los dos.
  corner = "bottom-right",
  -- Diámetro del círculo, en puntos de pantalla.
  size = 32,
  -- Distancia entre el borde del círculo y el borde del área útil
  -- (la pantalla sin la barra de menú ni el Dock).
  margin = 12,
  -- Cada cuánto se consulta GET /state, en milisegundos.
  pollIntervalMs = 1000,
  -- Colores por estado (por defecto, los de config.example.json).
  colors = {
    idle    = "#3a3a3a",
    working = "#2f7bff",
    waiting = "#ffb000",
    done    = "#22c55e",
  },
}
-- ========================== FIN CONFIGURACIÓN ==========================

-- Ajustes internos (no hace falta tocarlos).
local HOST = "127.0.0.1"
local REQUEST_TIMEOUT_S = 3     -- sin respuesta en este tiempo = daemon caído
local PULSE_PERIOD_S = 1.6      -- igual que la animación `pulse` del widget HTML
local FRAME_S = 1 / 30          -- cuadros por segundo del pulso
local OFFLINE_ALPHA = 0.25      -- luz atenuada sin daemon
local IDLE_ALPHA = 0.7          -- `idle` se ve tenue
-- Caracteres que van tal cual en la URL (los "no reservados" de RFC 3986).
-- Todo lo demás, incluidos los bytes UTF-8 de acentos y espacios, va como %XX.
local URL_SAFE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~"
local STATES = { idle = true, working = true, waiting = true, done = true }
local LABELS = { idle = "en reposo", working = "trabajando", waiting = "esperando", done = "terminó" }

local M = { VERSION = "0.1.0" }

-- ----------------------------------------------------------------------
-- Funciones puras (no usan Hammerspoon; se pueden probar con cualquier Lua)
-- ----------------------------------------------------------------------

--- Codifica un texto para usarlo como valor en la query string (UTF-8 → %XX).
function M.urlEncode(s)
  return (string.gsub(tostring(s), ".", function(ch)
    if string.find(URL_SAFE, ch, 1, true) then return ch end
    return string.format("%%%02X", string.byte(ch))
  end))
end

--- Quita espacios al principio y al final (el daemon hace lo mismo con ?project=).
local function trim(s)
  return (string.gsub(tostring(s or ""), "^%s*(.-)%s*$", "%1"))
end

--- URL de GET /state para una configuración: con ?project= solo si hay proyecto.
function M.stateUrl(cfg)
  local url = "http://" .. HOST .. ":" .. tostring(cfg.port) .. "/state"
  local project = trim(cfg.project)
  if project ~= "" then
    url = url .. "?project=" .. M.urlEncode(project)
  end
  return url
end

--- Copia `base` y le aplica `over` encima (`colors` se mezcla color por color).
function M.mergeConfig(base, over)
  local out = {}
  for k, v in pairs(base) do out[k] = v end
  out.colors = {}
  for k, v in pairs(base.colors or {}) do out.colors[k] = v end
  if type(over) == "table" then
    for k, v in pairs(over) do
      if k == "colors" and type(v) == "table" then
        for state, color in pairs(v) do out.colors[state] = color end
      else
        out[k] = v
      end
    end
  end
  return out
end

--- "#2f7bff" → { red, green, blue } entre 0 y 1 (gris si el texto no es válido).
function M.hexToRgb(hex)
  local r, g, b = string.match(tostring(hex), "^#?(%x%x)(%x%x)(%x%x)$")
  if not r then return { red = 0.5, green = 0.5, blue = 0.5 } end
  return { red = tonumber(r, 16) / 255, green = tonumber(g, 16) / 255, blue = tonumber(b, 16) / 255 }
end

--- Marco del lienzo para un área útil {x, y, w, h}. El lienzo mide el doble del
--- círculo para que entre el halo; `margin` se cuenta desde el borde del círculo.
function M.canvasFrame(area, cfg)
  local size = cfg.size
  local side = size * 2
  local pad = (side - size) / 2
  local corner = tostring(cfg.corner)
  local left = string.find(corner, "left", 1, true) ~= nil
  local top = string.find(corner, "top", 1, true) ~= nil
  local x, y
  if left then x = area.x + cfg.margin - pad else x = area.x + area.w - cfg.margin - size - pad end
  if top then y = area.y + cfg.margin - pad else y = area.y + area.h - cfg.margin - size - pad end
  return { x = x, y = y, w = side, h = side }
end

-- Sin Hammerspoon (por ejemplo, al probar las funciones de arriba con `lua`)
-- se devuelve el módulo sin dibujar nada.
if type(hs) ~= "table" then
  return M
end

-- ----------------------------------------------------------------------
-- Parte de Hammerspoon
-- ----------------------------------------------------------------------

-- Si el archivo ya se había cargado (por ejemplo, al recargar la config de
-- Hammerspoon o al hacer dofile dos veces), se apaga la instancia anterior para
-- no dejar dos luces ni timers huérfanos.
if type(claudeLight) == "table" and type(claudeLight.stop) == "function" then
  pcall(claudeLight.stop)
end

-- Estado de la instancia en marcha.
local cfg            -- configuración efectiva
local url            -- URL de GET /state
local canvas         -- el lienzo con el círculo
local pollTimer      -- consulta /state cada pollIntervalMs
local pulseTimer     -- anima el pulso (solo en `working` con conexión)
local screenWatcher  -- reubica la luz si cambian las pantallas o el Dock
local running = false
local current = "idle"   -- último estado recibido
local online = false     -- ¿respondió el daemon la última vez?
local lastSeq = nil      -- `seq` de la última respuesta (para no redibujar de más)
local generation = 0     -- identifica la petición en curso; descarta respuestas viejas
local pendingSince = nil -- cuándo salió la petición que todavía no volvió

local function now() return hs.timer.secondsSinceEpoch() end

local function colorFor(state, alpha)
  local c = M.hexToRgb(cfg.colors[state] or cfg.colors.idle)
  c.alpha = alpha or 1
  return c
end

-- Dibuja el círculo con escala `scale` (1 = tamaño completo) y halo `glow`
-- (fracción del tamaño; 0 = sin halo), como el box-shadow del widget HTML.
local function drawCircle(state, scale, glow)
  if not canvas then return end
  local size = cfg.size
  canvas:elementAttribute(1, "fillColor", colorFor(state))
  canvas:elementAttribute(1, "radius", size * scale / 2)
  if glow > 0 then
    canvas:elementAttribute(1, "withShadow", true)
    canvas:elementAttribute(1, "shadow", {
      blurRadius = size * glow,
      color = colorFor(state),
      offset = { h = 0, w = 0 },
    })
  else
    canvas:elementAttribute(1, "withShadow", false)
  end
end

-- Un cuadro del pulso: escala .86 → 1 y opacidad .6 → 1, ida y vuelta en 1,6 s
-- (la misma curva que @keyframes pulse del widget HTML).
local function pulseFrame()
  if not canvas then return end
  local k = (1 - math.cos(2 * math.pi * (now() % PULSE_PERIOD_S) / PULSE_PERIOD_S)) / 2
  drawCircle("working", 0.86 + 0.14 * k, 0.35)
  canvas:alpha(0.6 + 0.4 * k)
end

local function stopPulse()
  if pulseTimer then pulseTimer:stop() end
end

local function startPulse()
  if not pulseTimer then pulseTimer = hs.timer.new(FRAME_S, pulseFrame) end
  if not pulseTimer:running() then pulseTimer:start() end
end

-- Pinta según `current` y `online`.
local function render()
  if not canvas then return end
  if not online then
    stopPulse()
    drawCircle(current, 1, 0)
    canvas:alpha(OFFLINE_ALPHA)
  elseif current == "working" then
    startPulse()
    pulseFrame()
  elseif current == "idle" then
    stopPulse()
    drawCircle("idle", 1, 0.12)
    canvas:alpha(IDLE_ALPHA)
  else
    stopPulse()
    drawCircle(current, 1, 0.35)
    canvas:alpha(1)
  end
end

local function setOffline()
  if online then
    online = false
    lastSeq = nil
    render()
  end
end

-- Aplica una respuesta de GET /state (ya decodificada).
local function apply(data)
  local state = STATES[data.state] and data.state or "idle"
  if online and data.seq == lastSeq and state == current then return end
  online = true
  lastSeq = data.seq
  current = state
  render()
end

-- Pide GET /state sin bloquear. hs.http.asyncGet no tiene timeout propio (el
-- del sistema es de un minuto), así que si una petición tarda más de
-- REQUEST_TIMEOUT_S se da el daemon por caído, se manda otra y la respuesta
-- vieja se descarta cuando llegue (por `generation`).
local function poll()
  if not running then return end
  if pendingSince then
    if now() - pendingSince < REQUEST_TIMEOUT_S then return end
    setOffline()
  end
  generation = generation + 1
  local mine = generation
  pendingSince = now()
  hs.http.asyncGet(url, { ["Cache-Control"] = "no-cache" }, function(status, body)
    if mine ~= generation or not running then return end
    pendingSince = nil
    if status == 200 and type(body) == "string" then
      -- hs.json decodifica el JSON completo, así que `data.state` es el estado
      -- global (o el del proyecto filtrado), no el de alguna sesión.
      local ok, data = pcall(hs.json.decode, body)
      if ok and type(data) == "table" then
        apply(data)
        return
      end
    end
    -- status < 0: no hubo conexión (daemon apagado); otro código: respuesta rara.
    setOffline()
  end)
end

-- Ubica el lienzo en la esquina elegida del área útil de la pantalla principal
-- (frame() ya descuenta la barra de menú y el Dock).
local function place()
  if not canvas then return end
  local screen = hs.screen.primaryScreen()
  if not screen then return end
  local f = screen:frame()
  canvas:frame(M.canvasFrame({ x = f.x, y = f.y, w = f.w, h = f.h }, cfg))
end

--- Muestra la luz. `overrides`: claves de CONFIG a cambiar (opcional).
function M.start(overrides)
  M.stop()
  cfg = M.mergeConfig(M.mergeConfig(CONFIG, claudeLightConfig), overrides)
  url = M.stateUrl(cfg)
  current, online, lastSeq, pendingSince = "idle", false, nil, nil

  canvas = hs.canvas.new({ x = 0, y = 0, w = cfg.size * 2, h = cfg.size * 2 })
  canvas[1] = {
    type = "circle",
    action = "fill",
    center = { x = cfg.size, y = cfg.size },
    radius = cfg.size / 2,
    fillColor = colorFor("idle"),
  }
  -- Encima de todo, como el widget Electron (nivel screen-saver).
  canvas:level(hs.canvas.windowLevels.screenSaver)
  -- En todos los escritorios, quieta al cambiar de escritorio, fuera de
  -- Cmd-Tab y Mission Control, y también sobre apps en pantalla completa.
  local wb = hs.canvas.windowBehaviors
  canvas:behavior((wb.canJoinAllSpaces or 0) + (wb.stationary or 0)
    + (wb.ignoresCycle or 0) + (wb.fullScreenAuxiliary or 0))
  -- Clics que atraviesan: un lienzo sin mouseCallback ignora el ratón, y con
  -- clickActivating(false) tampoco trae Hammerspoon al frente.
  canvas:clickActivating(false)
  place()
  render()
  canvas:show()

  running = true
  pollTimer = hs.timer.doEvery(math.max(0.2, cfg.pollIntervalMs / 1000), poll)
  screenWatcher = hs.screen.watcher.new(place)
  screenWatcher:start()
  poll()
  return M
end

--- Quita la luz y frena timers y watchers.
function M.stop()
  running = false
  generation = generation + 1
  if pollTimer then pollTimer:stop(); pollTimer = nil end
  if pulseTimer then pulseTimer:stop(); pulseTimer = nil end
  if screenWatcher then screenWatcher:stop(); screenWatcher = nil end
  if canvas then canvas:delete(); canvas = nil end
end

--- Estado actual, para mirar desde la consola de Hammerspoon.
function M.status()
  return {
    running = running,
    online = online,
    state = current,
    label = LABELS[current],
    seq = lastSeq,
    url = url,
  }
end

-- Referencia global: Hammerspoon libera los objetos sin referencias vivas, y
-- con ellos el lienzo y los timers (la luz desaparecería sola al rato). Guardar
-- el módulo en una global los mantiene vivos y deja usarlo desde la consola.
claudeLight = M

M.start()
return M
