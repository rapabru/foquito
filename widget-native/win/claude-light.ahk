; claude-light: widget nativo para AutoHotkey v2 (Windows), Opción B.
;
; Dibuja un círculo de color en una esquina de la pantalla principal con el
; estado de las sesiones de Claude Code, con el mismo lenguaje visual que el
; widget HTML del daemon (GET /widget): un color por estado, pulso en
; `working`, `idle` tenue y la luz atenuada cuando el daemon no responde.
; Consulta GET /state cada `pollIntervalMs` con una petición asíncrona y
; timeouts cortos, así que el script nunca se cuelga si el daemon está apagado,
; y vuelve solo cuando el daemon se levanta de nuevo.
;
; La ventana no tiene bordes, queda siempre encima, deja pasar los clics, no
; toma el foco y no aparece en la barra de tareas ni en Alt+Tab. El ícono de la
; bandeja muestra el estado al pasar el ratón y su menú permite recargar o salir.
;
; Uso: instalar AutoHotkey v2 y hacer doble clic en este archivo.
; Ver widget-native/README.md.

#Requires AutoHotkey v2.0
#SingleInstance Force
Persistent

; ============================ CONFIGURACIÓN ============================
CONFIG := {}
; Puerto del daemon (el mismo que `port` en config.json).
CONFIG.port := 7777
; Proyecto a mirar: el nombre de la carpeta donde se abrió la sesión.
; Vacío = todas las sesiones. Se manda como ?project=<nombre> codificado.
CONFIG.project := ""
; Esquina: "top-left", "top-right", "bottom-left" o "bottom-right".
; Por defecto abajo a la derecha, para no chocar con el widget Electron
; (que arranca arriba a la derecha) si usás los dos.
CONFIG.corner := "bottom-right"
; Diámetro del círculo en px (a 100 % de escala; se ajusta al DPI de Windows).
CONFIG.size := 32
; Distancia entre el borde del círculo y el borde del área útil
; (la pantalla sin la barra de tareas), en px.
CONFIG.margin := 12
; Cada cuánto se consulta GET /state, en milisegundos.
CONFIG.pollIntervalMs := 1000
; Colores por estado (por defecto, los de config.example.json).
CONFIG.colors := {}
CONFIG.colors.idle := "#3a3a3a"
CONFIG.colors.working := "#2f7bff"
CONFIG.colors.waiting := "#ffb000"
CONFIG.colors.done := "#22c55e"
; ========================== FIN CONFIGURACIÓN ==========================

; ---------------------------------------------------------------------------
; Ajustes internos (no hace falta tocarlos)
; ---------------------------------------------------------------------------
HOST := "127.0.0.1"
REQUEST_TIMEOUT_MS := 2000   ; sin respuesta en este tiempo = daemon caído
PULSE_PERIOD_MS := 1600      ; igual que la animación `pulse` del widget HTML
FRAME_MS := 33               ; ~30 cuadros por segundo para el pulso
OFFLINE_ALPHA := 64          ; 25 % de opacidad sin daemon (0-255)
IDLE_ALPHA := 179            ; 70 % en `idle`
; Caracteres que van tal cual en la URL (los "no reservados" de RFC 3986).
; Todo lo demás, incluidos los bytes UTF-8 de acentos y espacios, va como %XX.
URL_SAFE := "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~"
; Estado global en la respuesta de GET /state.
; AutoHotkey v2 no trae un parser de JSON, así que se usa una expresión
; regular. El JSON tiene un "state" global y otro dentro de cada entrada de
; "sessions"; el daemon siempre escribe el global como PRIMERA clave del objeto
; (también con ?project=), así que la expresión se ancla al comienzo del texto
; (^ y la llave de apertura) y nunca puede tomar el "state" de una sesión.
STATE_REGEX := '^\s*\{\s*"state"\s*:\s*"(idle|working|waiting|done)"'
; `seq` sube con cada cambio: si no cambió, no hace falta redibujar. Solo
; aparece en el nivel de arriba (las sesiones no lo tienen).
SEQ_REGEX := '"seq"\s*:\s*(\d+)'
LABELS := Map("idle", "en reposo", "working", "trabajando", "waiting", "esperando", "done", "terminó")

; ---------------------------------------------------------------------------
; Estado del script
; ---------------------------------------------------------------------------
current := "idle"     ; último estado recibido
online := false       ; ¿respondió el daemon la última vez?
lastSeq := ""         ; `seq` de la última respuesta
req := ""             ; petición en curso (objeto COM) o ""
reqStart := 0         ; A_TickCount al mandarla
pulsing := false
tipReady := false     ; ¿ya se mostró en la bandeja si hay conexión o no?
scale := A_ScreenDPI / 96
sizePx := Round(CONFIG.size * scale)
marginPx := Round(CONFIG.margin * scale)
url := StateUrl()

; ---------------------------------------------------------------------------
; Ventana
; ---------------------------------------------------------------------------
; -Caption: sin bordes ni título. +ToolWindow: fuera de la barra de tareas y de
; Alt+Tab. +AlwaysOnTop: siempre encima. +E0x20 (WS_EX_TRANSPARENT): los clics
; la atraviesan; funciona junto con WS_EX_LAYERED, que agrega WinSetTransparent
; más abajo. -DPIScale: posiciones y tamaños en px reales.
light := Gui("+AlwaysOnTop -Caption +ToolWindow -DPIScale +E0x20", "claude-light")
light.MarginX := 0
light.MarginY := 0
light.BackColor := ColorOf("idle")
Place(true)
; WS_EX_LAYERED (0x80000) por las dudas: WinSetTransparent ya lo agrega.
WinSetExStyle("+0x80020", light)
Render()

A_IconTip := "claude-light: conectando…"
OnMessage(0x7E, OnDisplayChange)    ; WM_DISPLAYCHANGE: cambió la resolución o los monitores
OnMessage(0x1A, OnDisplayChange)    ; WM_SETTINGCHANGE: por ejemplo, se movió la barra de tareas
SetTimer(Poll, Max(200, CONFIG.pollIntervalMs))
Poll()
return

; ---------------------------------------------------------------------------
; Funciones
; ---------------------------------------------------------------------------

; Codifica un texto para usarlo como valor en la query string (UTF-8 → %XX).
UrlEncode(text) {
    buf := Buffer(StrPut(text, "UTF-8"))
    StrPut(text, buf, "UTF-8")
    out := ""
    Loop buf.Size - 1 {   ; sin el 0 final
        b := NumGet(buf, A_Index - 1, "UChar")
        if (b < 128 && InStr(URL_SAFE, Chr(b), true))
            out .= Chr(b)
        else
            out .= Format("%{:02X}", b)
    }
    return out
}

; URL de GET /state: con ?project= solo si hay proyecto (sin espacios a los
; costados, como hace el daemon).
StateUrl() {
    u := "http://" HOST ":" CONFIG.port "/state"
    project := Trim(CONFIG.project)
    if (project != "")
        u .= "?project=" UrlEncode(project)
    return u
}

; "#2f7bff" → "2f7bff" (el formato que espera Gui.BackColor).
ColorOf(state) {
    c := CONFIG.colors.HasOwnProp(state) ? CONFIG.colors.%state% : CONFIG.colors.idle
    return LTrim(c, "#")
}

; Ubica la ventana en la esquina elegida del área útil del monitor principal
; (MonitorGetWorkArea ya descuenta la barra de tareas).
Place(firstTime := false) {
    MonitorGetWorkArea(MonitorGetPrimary(), &left, &top, &right, &bottom)
    corner := CONFIG.corner
    x := InStr(corner, "left") ? left + marginPx : right - marginPx - sizePx
    y := InStr(corner, "top") ? top + marginPx : bottom - marginPx - sizePx
    opts := "NoActivate x" x " y" y " w" sizePx " h" sizePx
    if firstTime
        light.Show(opts)
    else
        light.Move(x, y, sizePx, sizePx)
}

OnDisplayChange(*) {
    ; Se espera un poco: Windows avisa antes de terminar de reacomodar todo.
    SetTimer(() => Place(), -500)
}

; Recorta la ventana a un círculo de diámetro sizePx * k, centrado.
SetCircle(k) {
    d := Max(2, Round(sizePx * k))
    off := (sizePx - d) // 2
    WinSetRegion(off "-" off " w" d " h" d " E", light)
}

; Pinta según `current` y `online`.
Render() {
    global pulsing
    light.BackColor := ColorOf(current)
    if (online && current = "working") {
        if !pulsing {
            pulsing := true
            SetTimer(PulseFrame, FRAME_MS)
        }
        PulseFrame()
        return
    }
    if pulsing {
        pulsing := false
        SetTimer(PulseFrame, 0)
    }
    SetCircle(1)
    if !online
        WinSetTransparent(OFFLINE_ALPHA, light)
    else if (current = "idle")
        WinSetTransparent(IDLE_ALPHA, light)
    else
        WinSetTransparent(255, light)
}

; Un cuadro del pulso: tamaño 86 % → 100 % y opacidad 60 % → 100 %, ida y
; vuelta en 1,6 s (la misma curva que @keyframes pulse del widget HTML).
PulseFrame() {
    k := (1 - Cos(2 * 3.14159265 * Mod(A_TickCount, PULSE_PERIOD_MS) / PULSE_PERIOD_MS)) / 2
    SetCircle(0.86 + 0.14 * k)
    WinSetTransparent(Round(255 * (0.6 + 0.4 * k)), light)
}

UpdateTip() {
    global tipReady
    tipReady := true
    who := Trim(CONFIG.project) != "" ? "claude-light · " Trim(CONFIG.project) : "claude-light (todas las sesiones)"
    A_IconTip := online ? who ": " LABELS[current] : who ": sin conexión con el daemon"
}

SetOffline() {
    global online, lastSeq
    if (online || !tipReady) {
        online := false
        lastSeq := ""
        Render()
        UpdateTip()
    }
}

; Aplica el texto de una respuesta 200 de GET /state.
Apply(body) {
    global online, lastSeq, current
    if !RegExMatch(body, STATE_REGEX, &m) {
        SetOffline()   ; respuesta inesperada: se trata como sin daemon
        return
    }
    state := m[1]
    seq := RegExMatch(body, SEQ_REGEX, &s) ? s[1] : ""
    if (online && seq = lastSeq && state = current)
        return
    online := true
    lastSeq := seq
    current := state
    Render()
    UpdateTip()
}

; Manda GET /state de forma asíncrona (WinHttpRequest con Open(..., true)):
; Send() vuelve enseguida y CheckRequest mira cada 50 ms si llegó la respuesta.
; Así el script (y el pulso) nunca se frenan esperando al daemon.
Poll() {
    global req, reqStart
    if IsObject(req)
        return   ; todavía hay una en curso; CheckRequest se ocupa del timeout
    try {
        r := ComObject("WinHttp.WinHttpRequest.5.1")
        ; Timeouts en ms: resolver nombre, conectar, enviar, recibir.
        r.SetTimeouts(500, 500, 1000, REQUEST_TIMEOUT_MS)
        r.Open("GET", url, true)
        r.SetRequestHeader("Cache-Control", "no-cache")
        r.Send()
        req := r
        reqStart := A_TickCount
        SetTimer(CheckRequest, 50)
    } catch {
        SetOffline()
    }
}

CheckRequest() {
    global req
    if !IsObject(req) {
        SetTimer(CheckRequest, 0)
        return
    }
    r := req
    try {
        ready := r.WaitForResponse(0)   ; 0 = no esperar: solo pregunta
    } catch {
        ; Error de conexión (daemon apagado, conexión rechazada, timeout).
        req := ""
        SetTimer(CheckRequest, 0)
        SetOffline()
        return
    }
    if !ready {
        if (A_TickCount - reqStart > REQUEST_TIMEOUT_MS + 500) {
            try r.Abort()
            req := ""
            SetTimer(CheckRequest, 0)
            SetOffline()
        }
        return
    }
    req := ""
    SetTimer(CheckRequest, 0)
    try {
        status := r.Status
        body := r.ResponseText
    } catch {
        SetOffline()
        return
    }
    if (status = 200)
        Apply(body)
    else
        SetOffline()
}
