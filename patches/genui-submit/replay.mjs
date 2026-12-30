import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import vm from 'node:vm';

// Upstream 0.22.0 ships native DSH 0.4 / dsh-session-store host support, but caps engines.dsh
// and @deepseek-ai/dsh-* peers at <0.4.1-0. Keep lib/index.js verbatim, extend those verified
// ranges to verifiedDsh, and rebuild only the client.
export const verifiedDsh = '0.4.1-alpha.1';
export const releaseVersion = '0.22.0-submit.2';

export function patchManifest(upstreamManifest, dshVersion = verifiedDsh) {
  const next = structuredClone(upstreamManifest);
  const extendDshRange = range => range.includes(dshVersion) ? range : `${range} || ${dshVersion}`;
  next.version = releaseVersion;
  if (next.engines?.dsh) next.engines.dsh = extendDshRange(next.engines.dsh);
  for (const name of Object.keys(next.peerDependencies ?? {})) {
    if (name.startsWith('@deepseek-ai/dsh-')) {
      next.peerDependencies[name] = extendDshRange(next.peerDependencies[name]);
    }
  }
  return next;
}

function main() {
  const { values: { desktop } } = parseArgs({ options: { desktop: { type: 'boolean' } } });
  const here = import.meta.dirname;
  const root = resolve(here, '../..');
  const source = realpathSync(join(here, 'node_modules/@changfenhuang/dsh-genui'));
  const upstreamManifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
  assert.equal(upstreamManifest.name, '@changfenhuang/dsh-genui');
  assert.equal(upstreamManifest.version, '0.22.0');
  const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
  assert.equal(digest(join(source, 'lib/client.js')), 'f83ae21b991368afee055565eb10acc67f541fd66a9a7018b1dd2621bf110d62');
  assert.equal(digest(join(source, 'lib/index.js')), '2aea49e0c73f2fce7669fad8f68c8105f1e18f557c6762448f8cb9515632cfc7');
  assert.equal(digest(join(source, 'package.json')), 'f1ef96a13413f79e6c2b1ea16b3e2ccd5a1e48982ecb953bd032f5e81edecd2c');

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
  const manifest = patchManifest(upstreamManifest);
  writeFileSync(join(pkg, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');

  const apply = patch => {
    assert.ok(!readFileSync(join(root, patch)).includes(13), `${patch}: contains CR/CRLF; regenerate with git -c core.autocrlf=false`);
    run(root, 'git', ['-c', 'core.autocrlf=false', 'apply', '--no-index', '-p2', '--directory=' + target, patch]);
  };
  apply('patches/genui-submit-0.22.0-react19.diff');
  apply('patches/genui-submit-0.22.0.diff');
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
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
