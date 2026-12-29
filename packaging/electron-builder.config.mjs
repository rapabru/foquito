// Arma la app de Electron con el daemon adentro. La raíz del repo es la carpeta de la
// app: widget-electron/main.js importa daemon/ e installer/ por ruta relativa y la
// versión sale del package.json de la raíz, así que las tres tienen que quedar igual.

import { readFileSync } from 'node:fs';

const lock = JSON.parse(readFileSync(new URL('../widget-electron/package-lock.json', import.meta.url), 'utf8'));

export default {
  appId: 'io.github.rapabru.claude-light',
  productName: 'Claude Light',
  electronVersion: lock.packages['node_modules/electron'].version,
  directories: { app: '..', output: '../dist' },
  extraMetadata: { main: 'widget-electron/main.js' },
  // Solo lo que se lista: en la raíz puede haber un config.json con datos privados.
  files: [
    'package.json',
    'LICENSE',
    'daemon/**/*.js',
    'installer/settings-*.js',
    'installer/claude-version.js',
    'widget-electron/*.{js,cjs,html}',
    'widget-electron/lib/*.js',
    '!**/test/**',
    '!**/node_modules/**',
  ],
  icon: '../dist/icon.png',
  npmRebuild: false,
  publish: null,
  // Lo que va dentro de los ejecutables y no trae su aviso: el runtime de Go y piezas de NSIS.
  extraResources: [{ from: '../THIRD_PARTY_NOTICES', to: 'THIRD_PARTY_NOTICES' }],
  // El portable no hereda las opciones de `nsis` y el esquema no le deja declarar
  // packElevateHelper: sin esto seguiría llevando elevate.exe.
  beforePack: ({ targets }) => {
    for (const target of targets) {
      if (target.name === 'portable') target.options.packElevateHelper = false;
    }
  },

  // El macro ${platform} de electron-builder es el sistema donde se compila, no el de destino.
  mac: {
    extraResources: [{ from: '../dist/hook/darwin-${arch}', to: 'hook' }],
    target: [
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] },
    ],
    artifactName: 'claude-light-${version}-mac-${arch}.${ext}',
    category: 'public.app-category.developer-tools',
    extendInfo: { LSUIElement: true }, // vive en la bandeja, sin ícono en el dock
    identity: '-',
    hardenedRuntime: false,
    gatekeeperAssess: false,
  },
  dmg: { writeUpdateInfo: false },

  win: {
    extraResources: [{ from: '../dist/hook/win32-${arch}', to: 'hook' }],
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'portable', arch: ['x64'] },
    ],
  },
  nsis: {
    artifactName: 'claude-light-${version}-win-${arch}-setup.${ext}',
    createDesktopShortcut: false,
    include: 'installer.nsh',
    differentialPackage: false,
    packElevateHelper: false,
  },
  portable: { artifactName: 'claude-light-${version}-win-${arch}-portable.${ext}' },
};
