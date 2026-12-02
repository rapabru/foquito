-- Prueba de widget-native/mac/init.lua fuera de Hammerspoon, con una imitación
-- mínima de la API `hs` (lienzo, timers, pantalla, http y json).
-- Uso: lua widget-native/test/mac-widget-check.lua widget-native/mac/init.lua
-- Imprime "OK <n>" si todo pasa; si algo falla, termina con error.
-- Funciona con Lua 5.1 a 5.4. native-widgets.test.js la corre si hay `lua` en el PATH.

local WIDGET = (arg and arg[1]) or WIDGET_PATH or "widget-native/mac/init.lua"
local passed = 0
local function check(cond, msg)
  if not cond then error("FALLA: " .. msg, 2) end
  passed = passed + 1
end

-- 1. Funciones puras, sin `hs`.
hs = nil
claudeLight = nil
local M = dofile(WIDGET)
check(type(M) == "table" and claudeLight == nil, "sin hs devuelve el módulo y no arranca")
check(M.stateUrl({ port = 7777, project = "" }) == "http://127.0.0.1:7777/state", "url sin proyecto")
check(M.stateUrl({ port = 7777, project = "  mi proyecto " })
  == "http://127.0.0.1:7777/state?project=mi%20proyecto", "url con espacios")
check(M.stateUrl({ port = 1234, project = "Fábrica&x=1#" })
  == "http://127.0.0.1:1234/state?project=F%C3%A1brica%26x%3D1%23", "url con acentos y reservados")
local merged = M.mergeConfig({ port = 1, colors = { idle = "#000000", done = "#111111" } },
  { port = 2, colors = { done = "#ffffff" } })
check(merged.port == 2 and merged.colors.idle == "#000000" and merged.colors.done == "#ffffff", "mergeConfig")
local f = M.canvasFrame({ x = 0, y = 25, w = 1440, h = 850 }, { size = 32, margin = 12, corner = "top-left" })
check(f.x + 16 == 12 and f.y + 16 == 37 and f.w == 64, "esquina arriba a la izquierda")
f = M.canvasFrame({ x = 0, y = 25, w = 1440, h = 850 }, { size = 32, margin = 12, corner = "bottom-right" })
check(f.x + 48 == 1440 - 12 and f.y + 48 == 875 - 12, "esquina abajo a la derecha")

-- 2. Con una imitación de Hammerspoon.
local clock = 1000
local timers, requests, canvases = {}, {}, {}
local function newTimer(interval, fn)
  local t = { interval = interval, fn = fn, on = false }
  function t:start() self.on = true; return self end
  function t:stop() self.on = false; return self end
  function t:running() return self.on end
  timers[#timers + 1] = t
  return t
end
local bodies = {}
local canvasMethods = {
  elementAttribute = function(self, _, k, v) self.attrs[k] = v; return self end,
  alpha = function(self, v) self.a = v; return self end,
  level = function(self, v) self.lvl = v; return self end,
  behavior = function(self, v) self.beh = v; return self end,
  clickActivating = function(self, v) self.clickAct = v; return self end,
  frame = function(self, v) self.fr = v; return self end,
  show = function(self) self.shown = true; return self end,
  delete = function(self) self.deleted = true end,
}
hs = {
  timer = {
    secondsSinceEpoch = function() return clock end,
    new = newTimer,
    doEvery = function(interval, fn) return newTimer(interval, fn):start() end,
  },
  canvas = {
    windowLevels = { screenSaver = 1000 },
    windowBehaviors = { canJoinAllSpaces = 1, stationary = 16, ignoresCycle = 64, fullScreenAuxiliary = 256 },
    new = function()
      local c = setmetatable({ attrs = {}, a = 1 }, { __index = canvasMethods })
      canvases[#canvases + 1] = c
      return c
    end,
  },
  screen = {
    primaryScreen = function()
      return { frame = function() return { x = 0, y = 25, w = 1440, h = 850 } end }
    end,
    watcher = { new = function(fn) return newTimer(0, fn) end },
  },
  http = {
    asyncGet = function(url, _, cb) requests[#requests + 1] = { url = url, cb = cb } end,
  },
  json = {
    decode = function(body)
      if bodies[body] then return bodies[body] end
      error("json inválido")
    end,
  },
}
local function lastRequest() return requests[#requests] end
local function canvas() return canvases[#canvases] end

claudeLightConfig = { project = "mi proyecto" }
dofile(WIDGET)
check(type(claudeLight) == "table", "deja la referencia global claudeLight")
check(#requests == 1 and lastRequest().url == "http://127.0.0.1:7777/state?project=mi%20proyecto",
  "primera petición con ?project= codificado")
check(canvas().shown and canvas().lvl == 1000 and canvas().clickAct == false, "lienzo visible, nivel alto, sin activar")
check(canvas().beh == 1 + 16 + 64 + 256, "todos los escritorios y pantalla completa")
check(canvas().a == 0.25 and not claudeLight.status().online, "arranca atenuado hasta que responde el daemon")

local pollTimer, pulseTimer = timers[1], nil
bodies.W = { state = "working", seq = 5, sessions = { { state = "waiting" } } }
lastRequest().cb(200, "W", {})
for _, t in ipairs(timers) do if t.interval > 0 and t.interval < 0.1 then pulseTimer = t end end
check(claudeLight.status().state == "working" and pulseTimer and pulseTimer:running(), "working pulsa")
check(math.abs(canvas().attrs.radius - 16 * 0.86) < 1e-6 and math.abs(canvas().a - 0.6) < 1e-6, "pulso al mínimo")
clock = clock + 0.8
pulseTimer.fn()
check(math.abs(canvas().attrs.radius - 16) < 1e-6 and math.abs(canvas().a - 1) < 1e-6, "pulso al máximo a los 0,8 s")

pollTimer.fn()
local n = #requests
pollTimer.fn()
check(#requests == n, "no manda otra petición mientras una está en curso")
clock = clock + 4
pollTimer.fn()
check(#requests == n + 1 and not claudeLight.status().online and canvas().a == 0.25,
  "si no responde a tiempo: atenuado y nueva petición")
requests[n].cb(200, "W", {})
check(not claudeLight.status().online, "la respuesta vieja se descarta")
lastRequest().cb(-1, nil, {})
check(not pulseTimer:running() and canvas().attrs.withShadow == false, "daemon caído: sin pulso ni halo")

clock = clock + 2
pollTimer.fn()
bodies.D = { state = "done", seq = 7 }
lastRequest().cb(200, "D", {})
check(claudeLight.status().online and claudeLight.status().state == "done" and canvas().a == 1, "vuelve solo: done")
clock = clock + 2
pollTimer.fn()
bodies.I = { state = "idle", seq = 8 }
lastRequest().cb(200, "I", {})
check(canvas().a == 0.7, "idle tenue")
clock = clock + 2
pollTimer.fn()
lastRequest().cb(200, "no es json", {})
check(not claudeLight.status().online, "respuesta inválida: atenuado")

local old = canvas()
dofile(WIDGET)
check(old.deleted and canvas() ~= old, "cargarlo de nuevo reemplaza la luz anterior")
claudeLight.stop()
check(canvas().deleted and not claudeLight.status().running, "stop quita la luz")
claudeLight.start({ corner = "top-left", size = 48 })
check(canvas().fr.x + 24 == 12 and canvas().fr.w == 96, "start con cambios")
claudeLight.stop()

print("OK " .. passed)
