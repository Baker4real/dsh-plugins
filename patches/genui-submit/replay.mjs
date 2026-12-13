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
assert.equal(manifest.version, '0.18.0');
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
assert.equal(digest(join(source, 'lib/client.js')), '35ed1766783032d5955c78d6a92404478b5d49f385520713cc41b7757111361c');
assert.equal(digest(join(source, 'lib/index.js')), '5caffffc2c75c16ad7f45034db11efd482de2414e5061448617b91454c59d76f');
assert.equal(digest(join(source, 'package.json')), '1a3c767634de87e18b598acead25076b1721f5db1109e1701425d28b97a98e5d');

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
// Compare like-for-like builds, then carry only the verified import change to published bytes.
copyFileSync(join(here, 'host-only.ts'), join(work, 'host-only.ts'));
const host = join(pkg, 'lib/index.js');
const migrateStore = text => text.replace('import("@deepseek-ai/dsh-session")', 'import("@deepseek-ai/dsh-session-store")');
build('host-only.ts');
const control = readFileSync(host, 'utf8');
const apply = patch => run(root, 'git', ['apply', '--no-index', '-p2', '--directory=' + target, patch]);
apply('patches/genui-submit-0.18.0-dsh-0.3.diff');
// This local build uses the split session-store API. Keep the older release as the rollback source.
manifest.version = '0.18.0-submit.2';
manifest.engines.dsh = '0.3.0-rc.1';
for (const name of Object.keys(manifest.peerDependencies)) {
  if (name.startsWith('@deepseek-ai/dsh-')) manifest.peerDependencies[name] = manifest.engines.dsh;
}
manifest.peerDependencies['@deepseek-ai/dsh-session-store'] = manifest.engines.dsh;
manifest.peerDependenciesMeta['@deepseek-ai/dsh-session-store'] = { optional: true };
writeFileSync(join(pkg, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
build('host-only.ts');
assert.ok(control !== migrateStore(control) && readFileSync(host, 'utf8') === migrateStore(control),
  'Rebuilding the patched source changed more than the native session-store import');
writeFileSync(host, migrateStore(readFileSync(join(source, 'lib/index.js'), 'utf8')));

// The client patch adds UI strings to dictionaries also imported by the host.
apply('patches/genui-submit-0.18.0.diff');
for (const name of ['client-only.ts', 'submit-test.config.ts', 'submit-test.ts']) {
  copyFileSync(join(here, name), join(work, name));
}
build('submit-test.config.ts');
run(here, process.execPath, ['verify.cjs', join(work, 'test-build/probe.cjs'), ...(desktop ? ['--desktop'] : [])]);
build('client-only.ts');

assert.deepEqual(files(), original, 'Only upstream files may ship');
const changed = original.filter(file => digest(join(pkg, file)) !== digest(join(source, file)));
assert.deepEqual(changed, [
  'lib/client.js', 'lib/index.js', 'package.json', 'src/client/GenuiBlock.module.css', 'src/client/action-context.ts',
  'src/client/blocks/charts.tsx', 'src/client/blocks/forms.tsx', 'src/client/blocks/map.tsx',
  'src/client/blocks/render-node.tsx', 'src/client/dom-fence.tsx', 'src/client/i18n/en.ts', 'src/client/i18n/zh.ts',
  'src/plugin/dsh-go-native.ts',
]);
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
