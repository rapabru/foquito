import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../electron-builder.config.mjs';

// THIRD_PARTY_NOTICES no tiene la licencia de elevate.exe: ningún destino de Windows lo puede llevar.
test('ni el instalador ni el portable llevan elevate.exe', () => {
  const targets = [{ name: 'nsis', options: { ...config.nsis } }, { name: 'portable', options: { ...config.portable } }];
  config.beforePack({ targets });
  for (const { name, options } of targets) assert.equal(options.packElevateHelper, false, name);
});
