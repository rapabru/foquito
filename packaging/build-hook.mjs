// Compila hook/ (Go) para cada plataforma en dist/hook/<plataforma>-<arch>/.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOK_DIR = path.join(ROOT, 'hook');

const TARGETS = [
  { platform: 'darwin', arch: 'arm64', GOOS: 'darwin', GOARCH: 'arm64' },
  { platform: 'darwin', arch: 'x64', GOOS: 'darwin', GOARCH: 'amd64' },
  { platform: 'win32', arch: 'x64', GOOS: 'windows', GOARCH: 'amd64' },
];

for (const { platform, arch, GOOS, GOARCH } of TARGETS) {
  const name = platform === 'win32' ? 'claude-light-hook.exe' : 'claude-light-hook';
  const out = path.join(ROOT, 'dist', 'hook', `${platform}-${arch}`, name);
  const { status, error } = spawnSync('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', out, '.'], {
    cwd: HOOK_DIR,
    env: { ...process.env, CGO_ENABLED: '0', GOOS, GOARCH },
    stdio: 'inherit',
  });
  if (error?.code === 'ENOENT') {
    const version = readFileSync(path.join(HOOK_DIR, 'go.mod'), 'utf8').match(/^go (\S+)/m)[1];
    console.error(`claude-light: no se encontró "go". Instalá Go ${version} o más nuevo (https://go.dev/dl/) y volvé a correr build-hook.`);
    process.exit(1);
  }
  if (error || status !== 0) {
    console.error(`claude-light: falló la compilación del hook para ${platform}-${arch}${error ? `: ${error.message}` : ''}`);
    process.exit(1);
  }
  console.log(path.relative(ROOT, out));
}
