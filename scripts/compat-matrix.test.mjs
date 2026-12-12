import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { checkStableInputs } from './compat-inputs.mjs';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { bundles, checkBundle, checkPins, dshPins, readManifest, root, target } from './compat-matrix.mjs';
import { preCommitPlan } from './pre-commit.mjs';

const sdk = createRequire(join(root, 'dsh-compaction-256k/package.json'));
const boot = await import(pathToFileURL(sdk.resolve('@deepseek-ai/dsh-app-boot')));

test('all ten distinct desktop bundles load their declared patches under the target SDK', () => {
  assert.equal(boot.getDshRuntimeVersion(), target);
  assert.equal(new Set(bundles.map(row => row.dir)).size, 10);
  assert.equal(new Set(bundles.map(row => row.name)).size, 10);
  assert.equal(bundles.length, 10);
  for (const row of bundles) {
    const manifest = readManifest(row.dir);
    checkBundle(row, manifest, boot);
    console.log(`${manifest.name}@${manifest.version}: ${manifest.engines?.dsh ?? 'peer policy'}; SDK pins: ${[...new Set(Object.values(dshPins(manifest)))].join(', ') || 'none'}`);
  }
});

test('rejected engines, masked stale peers and absent distribution entries fail closed', () => {
  const row = bundles.find(row => row.dir === 'dsh-progress-guard/goal-wait');
  const manifest = readManifest(row.dir);
  const incompatible = { ...manifest, engines: { dsh: '0.0.0' } };
  assert.throws(() => checkBundle(row, incompatible, boot), /engines.dsh/);
  const peerDependencies = { ...manifest.peerDependencies, '@deepseek-ai/dsh-tools': '0.0.0' };
  assert.throws(() => checkBundle(row, { ...manifest, peerDependencies }, boot), /dsh-tools/);
  assert.throws(() => checkBundle(row, { ...manifest, files: [] }, boot), /files/);
  assert.throws(() => checkBundle(row, { ...manifest, exports: { ...manifest.exports, './client': './missing.js' } }, boot), /missing.js/);
});

test('actual SDK packages must match the pins, not just the target printed by the job', () => {
  const dir = 'dsh-compaction-256k';
  const pins = dshPins(readManifest(dir));
  assert.equal(pins['@deepseek-ai/dsh-app-boot'], target);
  checkPins(dir, pins, target);
  assert.throws(() => checkPins(dir, { ...pins, '@deepseek-ai/dsh-tools': '0.0.0' }), /dsh-tools/);
});

test('the hook routes deleted files and both sides of a move without probing the working tree', () => {
  const commands = paths => preCommitPlan(paths).map(step => step.args.join(' '));
  for (const { dir } of bundles) assert.ok(commands([`${dir}/deleted.js`]).includes('scripts/check-compat.mjs'), dir);
  const moved = commands(['dsh-compaction-256k/agent-reliability/旧 文件.js', 'dsh-compaction-256k/scripts/preset-sync.mjs']);
  assert.ok(moved.includes('scripts/check-compat.mjs --reliability-pins'));
  assert.ok(moved.includes('scripts/preset-sync.mjs check'));
  assert.ok(commands(['scripts/pre-commit.mjs']).includes('--test scripts/workbench-release.test.mjs'));
  assert.ok(commands(['.github/workflows/check.yml']).includes('scripts/check-compat.mjs'));
  assert.deepEqual(commands([]), []);
});

test('do not certify a moving set of inputs; keep the original error on failure', t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'compat-inputs-'));
  t.after(() => dir.remove());
  const a = join(dir.path, 'entry.js');
  const b = join(dir.path, 'other.js');
  writeFileSync(a, 'first');
  let files = ['entry.js'];
  const check = run => checkStableInputs(dir.path, () => files, run);
  assert.equal(check(() => 42), 42);
  assert.throws(() => check(() => writeFileSync(a, 'other')), /inputs changed.*entry.js/);
  writeFileSync(b, 'new');
  assert.throws(() => check(() => { files = ['entry.js', 'other.js']; }), /inputs changed.*other.js/);
  assert.throws(() => check(() => { files = ['entry.js']; }), /inputs changed.*other.js/);
  assert.throws(() => check(() => { writeFileSync(a, 'third'); throw new Error('test failed'); }), /test failed/);
});
