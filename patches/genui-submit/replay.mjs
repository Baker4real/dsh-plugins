import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import vm from 'node:vm';

const { values: { desktop } } = parseArgs({ options: { desktop: { type: 'boolean' } } });
const here = import.meta.dirname;
const root = resolve(here, '../..');
const source = realpathSync(join(here, 'node_modules/@changfenhuang/dsh-genui'));
const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
assert.equal(manifest.name, '@changfenhuang/dsh-genui');
assert.equal(manifest.version, '0.19.0');
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
assert.equal(digest(join(source, 'lib/client.js')), 'ac0ad25b8d3e1bbc149d2235e880dd801141b6ebeee4f78f4d9ef3dc56c37487');
assert.equal(digest(join(source, 'lib/index.js')), '36dfc8a17d44b9e5a9e66123976d1e677496d2b5ef5b036d9a2cc700f4b08900');
assert.equal(digest(join(source, 'package.json')), '20cc879f72f6eca43b48badce440cb7dda37f38dcab62f959a7658fc9082b97e');

// Always work on a fresh copy: package managers can hard-link the installed files.
const cache = join(here, '.cache');
mkdirSync(cache, { recursive: true });
const work = mkdtempSync(join(cache, 'replay-'));
const pkg = join(work, 'package');
console.log('Isolated GenUI build:', work);
cpSync(source, pkg, { recursive: true, filter: file => basename(file) !== 'node_modules' });
const files = () => readdirSync(pkg, { recursive: true, withFileTypes: true }).filter(entry => {
  assert.ok(!entry.isSymbolicLink(), 'Unexpected link in release');
  return entry.isFile();
}).map(entry => relative(pkg, join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
const original = files();
const target = relative(root, pkg).replaceAll('\\', '/');
const run = (cwd, command, args) => execFileSync(command, args, { cwd, windowsHide: true, stdio: 'inherit' });
const tsdown = join(here, 'node_modules/tsdown/dist/run.mjs');
function build(config) {
  run(pkg, process.execPath, [tsdown, '--config', join(work, config), '--no-clean', '--log-level', 'warn']);
}
// Upstream 0.19.0 ships native DSH 0.3 / dsh-session-store host support and peer ranges.
// Keep lib/index.js, engines, and all peerDependencies verbatim; only rebuild the client.
manifest.version = '0.19.0-submit.1';
writeFileSync(join(pkg, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');

const apply = patch => {
  assert.ok(!readFileSync(join(root, patch)).includes(13), `${patch}: contains CR/CRLF; regenerate with git -c core.autocrlf=false`);
  run(root, 'git', ['-c', 'core.autocrlf=false', 'apply', '--no-index', '-p2', '--directory=' + target, patch]);
};
apply('patches/genui-submit-0.19.0-react19.diff');
apply('patches/genui-submit-0.19.0.diff');
for (const name of ['client-only.ts', 'submit-test.config.ts', 'submit-test.ts']) {
  copyFileSync(join(here, name), join(work, name));
}
build('submit-test.config.ts');
run(here, process.execPath, ['verify.cjs', join(work, 'test-build/probe.cjs'), ...(desktop ? ['--desktop'] : [])]);
build('client-only.ts');

assert.deepEqual(files(), original, 'Only upstream files may ship');
const changed = original.filter(file => digest(join(pkg, file)) !== digest(join(source, file)));
assert.deepEqual(changed, [
  'lib/client.js', 'package.json', 'src/client/GenuiBlock.module.css', 'src/client/action-context.ts',
  'src/client/blocks/charts.tsx', 'src/client/blocks/forms.tsx', 'src/client/blocks/map.tsx',
  'src/client/blocks/render-node.tsx', 'src/client/dom-fence.tsx', 'src/client/i18n/en.ts', 'src/client/i18n/zh.ts',
]);
for (const file of changed) {
  if (!readFileSync(join(source, file)).includes(13)) {
    assert.ok(!readFileSync(join(pkg, file)).includes(13), `${file}: introduced CR/CRLF during patch/build`);
  }
}
if (desktop) run(here, process.execPath, ['desktop.mjs', pkg]);
const client = join(pkg, 'lib/client.js');
const script = readFileSync(client, 'utf8');
let registration;
vm.runInNewContext(script, { window: { __ModuleLoader__: { load(entry) { registration = entry; } } } });
assert.equal(registration.id, manifest.name);
assert.equal(typeof registration.factory, 'function');
assert.match(script, /data-submit-status/);
const archive = join(work, `dsh-genui-${manifest.version}.tgz`);
run(work, 'tar', ['-czf', archive, 'package']);
console.log('Verified files:', original.length, 'client SHA-256:', digest(client));
console.log('Release:', archive);
