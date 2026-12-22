// «Abrir al iniciar sesión».

// packaging/installer.nsh borra esta entrada del registro al desinstalar: es el mismo nombre.
export const LOGIN_ITEM_NAME = 'Claude Light';

/** Opciones de `app.setLoginItemSettings` y `app.getLoginItemSettings`. */
export function loginItemOptions({ platform, env, execPath }) {
  if (platform !== 'win32') return {};
  // El portable corre desde una carpeta temporal que cambia en cada arranque.
  return { name: LOGIN_ITEM_NAME, path: env.PORTABLE_EXECUTABLE_FILE || execPath };
}

export function opensAtLogin(settings, platform) {
  // En Windows `openAtLogin` ignora `name` y daría siempre false.
  return platform === 'win32' ? settings.executableWillLaunchAtLogin : settings.openAtLogin;
}
