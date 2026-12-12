import test from 'node:test';
import assert from 'node:assert/strict';
import { globSync } from 'node:fs';
import manifest from '../package.json' with { type: 'json' };

test('the single bundle ships and checks all runtime modules, including its section reference', () => {
  const cwd = new URL('../', import.meta.url);
  assert.deepEqual(manifest.dsh.bundle, { patch: './cordis.patch.yml' });
  assert.equal(manifest.exports['.'], './index.js');
  const files = new Set(globSync(manifest.files, { cwd }).map(file => file.replaceAll('\\', '/')));
  for (const file of ['cordis.patch.yml', 'genui-core.md', 'README.md', 'locale/en.json', 'locale/zh.json', 'icon.svg']) {
    assert.ok(files.has(file), `missing bundle asset: ${file}`);
  }
  for (const file of globSync('*.js', { cwd })) {
    assert.ok(files.has(file), `missing bundle module: ${file}`);
    assert.ok(manifest.scripts.check.includes(`node --check ${file}`), `missing syntax check: ${file}`);
  }
});
