import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, posix } from 'node:path';
import { readFileSync, mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { checkStableInputs } from './compat-inputs.mjs';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { bundles, checkBundle, checkCleanLfDiff, checkPins, dshPins, hostDevPins, readManifest, root, target } from './compat-matrix.mjs';
import { patchManifest, verifiedDsh } from '../patches/genui-submit/replay.mjs';
import { preCommitPlan } from './pre-commit.mjs';

const sdk = createRequire(join(root, 'dsh-compaction-256k/package.json'));
const boot = await import(pathToFileURL(sdk.resolve('@deepseek-ai/dsh-app-boot')));

test('the matrix covers every owned bundle manifest, including untracked packages', () => {
  // Exempt only reviewed fixture and upstream paths, not arbitrary smoke-like names.
  const excluded = new Set([
    'dsh-compaction-256k/agent-reliability/smoke',
    'dsh-compaction-256k/agent-reliability/smoke-question',
    'dsh-compaction-256k/smoke',
    'dsh-compaction-256k/smoke/opener',
    'dsh-compaction-256k/smoke/retro',
    'dsh-progress-guard/smoke',
    'dsh-progress-guard/ui-smoke',
  ]);
  // Exact-file commits set GIT_LITERAL_PATHSPECS, so filter Git's list here.
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'utf8', windowsHide: true });
  const owned = files.split('\0').filter(file => posix.basename(file) === 'package.json').map(posix.dirname)
    .filter(dir => !excluded.has(dir) && readManifest(dir).dsh?.bundle);
  assert.deepEqual(bundles.map(row => row.dir).sort(), owned.sort());
});

test('distinct desktop bundles load their declared patches under the target SDK', () => {
  assert.equal(boot.getDshRuntimeVersion(), target);
  assert.equal(new Set(bundles.map(row => row.name)).size, bundles.length);
  for (const row of bundles) {
    const manifest = readManifest(row.dir);
    checkBundle(row, manifest, boot);
    console.log(`${manifest.name}@${manifest.version}: ${manifest.engines?.dsh ?? 'peer policy'}; SDK pins: ${[...new Set(Object.values(dshPins(manifest)))].join(', ') || 'none'}`);
  }
});

test('a Client using shared controls must declare its renderer dependency', () => {
  const shared = '@deepseek-ai/dsh-client-ui-primitives';
  for (const dir of ['dsh-compaction-256k/context-meter', 'dsh-progress-guard/goal-wait']) {
    const row = bundles.find(row => row.dir === dir);
    const manifest = readManifest(row.dir);
    const client = manifest.dsh.client;
    assert.ok(client.inject.includes(shared), row.name);
    client.inject = client.inject.filter(name => name !== shared);
    assert.throws(() => checkBundle(row, manifest, boot), /dsh\.client\.inject.*ui-primitives/, row.name);
  }
});

test('both Inspect bundles must ship their own projection helper, even when linked locally', () => {
  for (const dir of ['dsh-compaction-256k', 'dsh-progress-guard/devtools']) {
    const row = bundles.find(entry => entry.dir === dir);
    const manifest = readManifest(dir);
    const files = manifest.files.flatMap(pattern => pattern === '*.js'
      ? [manifest.exports['.'].slice(2), 'index.js', 'client.js'] : [pattern]).filter(pattern => pattern !== 'inspect-core.js');
    assert.throws(() => checkBundle(row, { ...manifest, files }, boot), /inspect-core\.js missing from files/);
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
  const manifest = readManifest(dir);
  const pins = dshPins(manifest);
  assert.equal(pins['@deepseek-ai/dsh-app-boot'], target);
  checkPins(dir, pins, target);
  assert.throws(() => checkPins(dir, { ...pins, '@deepseek-ai/dsh-tools': '0.0.0' }), /dsh-tools/);
  const shared = hostDevPins(manifest);
  assert.ok(shared['@deepseek-ai/cordis'] && shared['@deepseek-ai/schemastery'] && shared.zod);
  checkPins(dir, shared, shared);
  assert.throws(() => checkPins(dir, shared, { ...shared, '@deepseek-ai/cordis': '0.0.0' }), /cordis/);
});

test('the hook routes deleted files and both sides of a move without probing the working tree', () => {
  const commands = paths => preCommitPlan(paths).map(step => step.args.join(' '));
  assert.ok(commands(['dsh-genui-choices/client.js']).includes('scripts/check-compat.mjs'));
  for (const file of ['patches/genui-submit-0.22.0.diff', 'patches/genui-submit-0.22.0-react19.diff', 'patches/genui-submit/verify.cjs']) {
    assert.ok(commands([file]).includes('scripts/check-compat.mjs'), file);
  }
  assert.ok(commands(['new-unlisted-bundle/package.json']).includes('scripts/check-compat.mjs'));
  for (const { dir } of bundles) assert.ok(commands([`${dir}/deleted.js`]).includes('scripts/check-compat.mjs'), dir);
  const moved = commands(['dsh-compaction-256k/agent-reliability/旧 文件.js', 'dsh-compaction-256k/scripts/preset-sync.mjs']);
  assert.ok(moved.includes('scripts/check-compat.mjs --reliability-pins'));
  assert.ok(moved.includes('scripts/preset-sync.mjs check'));
  assert.ok(commands(['dsh-compaction-256k/daily-update-guards/index.js']).includes('--import ../scripts/compat-sdk.mjs --test daily-update-guards/tests/*.test.js'));
  assert.ok(commands(['scripts/pre-commit.mjs']).includes('--test scripts/workbench-release.test.mjs'));
  assert.ok(commands(['scripts/workbench-fixture.mjs']).includes('--test scripts/workbench-release.test.mjs'));
  assert.ok(commands(['scripts/dsh-upgrade-probe.mjs']).includes('scripts/check-compat.mjs'));
  assert.ok(commands(['scripts/Invoke-DshSkillPointerCheck.ps1']).includes('scripts/check-compat.mjs'));
  assert.ok(commands(['.github/workflows/check.yml']).includes('scripts/check-compat.mjs'));
  assert.deepEqual(commands([]), []);
});

test('the hook adds installed Chat coverage only for goal-wait on Desktop', () => {
  const hasChat = (path, desktop) => preCommitPlan([path], false, desktop)
    .some(step => step.cwd === join(root, 'dsh-progress-guard', 'goal-wait') && step.args.join(' ') === 'scripts/check.mjs --chat-only');
  for (const path of ['client.js', 'tests/chat-fold.test.js', 'scripts/check-runtime.mjs', 'package.json']) {
    assert.ok(hasChat(`dsh-progress-guard/goal-wait/${path}`, true));
  }
  assert.ok(!hasChat('dsh-progress-guard/goal-wait/client.js', false));
  assert.ok(!hasChat('dsh-progress-guard/devtools/client.js', true));
});

test('reject a Node compile cache before starting checks but allow its removal', t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'compat-cache-'));
  t.after(() => dir.remove());
  const file = 'package/node-compile-cache/v24/cache';
  const check = run => checkStableInputs(dir.path, () => [file], run);
  assert.equal(check(() => 'deleted'), 'deleted');
  mkdirSync(join(dir.path, 'package/node-compile-cache/v24'), { recursive: true });
  writeFileSync(join(dir.path, file), 'not source');
  assert.throws(() => check(() => assert.fail('ran with a cache')), /node-compile-cache.*NODE_DISABLE_COMPILE_CACHE/);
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
  assert.throws(() => check(checkpoint => {
    writeFileSync(a, 'temporary edit');
    try { checkpoint('before desktop tests'); }
    finally { writeFileSync(a, 'first'); }
    assert.fail('the next stage must not run');
  }), /inputs changed.*before desktop tests.*entry.js/);
  assert.throws(() => check(() => writeFileSync(a, 'other')), /inputs changed.*entry.js/);
  writeFileSync(b, 'new');
  assert.throws(() => check(() => { files = ['entry.js', 'other.js']; }), /inputs changed.*other.js/);
  assert.throws(() => check(() => { files = ['entry.js']; }), /inputs changed.*other.js/);
  assert.throws(() => check(() => { writeFileSync(a, 'third'); throw new Error('test failed'); }), /test failed/);
});

test('tracked patches stay LF-only and reject whole-file line-ending rewrites', () => {
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'patches/*.diff'],
    { cwd: root, encoding: 'utf8', windowsHide: true }).split('\0').filter(Boolean);
  assert.ok(tracked.includes('patches/genui-submit-0.22.0.diff'));
  assert.ok(tracked.includes('patches/genui-submit-0.22.0-react19.diff'));
  for (const file of tracked) {
    checkCleanLfDiff(readFileSync(join(root, file), 'utf8'), file);
  }
  assert.throws(
    () => checkCleanLfDiff('diff --git a/x.css b/x.css\r\n--- a/x.css\r\n+++ b/x.css\r\n@@ -1 +1 @@\r\n-a\r\n+b\r\n', 'crlf.diff'),
    /CR\/CRLF/,
  );
  const oldLines = Array.from({ length: 12 }, (_, i) => `-line ${i}`).join('\n');
  const newLines = Array.from({ length: 12 }, (_, i) => `+line ${i}`).join('\n');
  const wholeFileRewrite = [
    'diff --git a/src/a.css b/src/a.css',
    '--- a/src/a.css',
    '+++ b/src/a.css',
    '@@ -1,12 +1,12 @@',
    oldLines,
    newLines,
    '',
  ].join('\n');
  assert.throws(() => checkCleanLfDiff(wholeFileRewrite, 'rewrite.diff'), /full-file rewrite/);
  const newFileDiff = [
    'diff --git a/src/new.ts b/src/new.ts',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/src/new.ts',
    '@@ -0,0 +1,12 @@',
    newLines,
    '',
  ].join('\n');
  checkCleanLfDiff(newFileDiff, 'new-file.diff');
});

test('CI workflow protects main runs from concurrency cancellation and bounds every job with timeout-minutes', () => {
  const workflow = readFileSync(join(root, '.github/workflows/check.yml'), 'utf8');
  const concurrencyBlock = workflow.match(/^concurrency:\r?\n((?:[ \t]+.*\r?\n)+)/m)?.[1] ?? '';
  assert.match(concurrencyBlock, /github\.run_id/, 'concurrency.group must isolate non-PR runs with github.run_id');
  const jobsSection = workflow.split(/^jobs:\r?\n/m)[1] ?? '';
  const jobHeaders = [...jobsSection.matchAll(/^  ([a-z0-9_-]+):\r?\n/gm)];
  assert.ok(jobHeaders.length >= 5, 'Expected at least 5 CI jobs');
  for (let i = 0; i < jobHeaders.length; i++) {
    const start = jobHeaders[i].index;
    const end = i + 1 < jobHeaders.length ? jobHeaders[i + 1].index : jobsSection.length;
    const body = jobsSection.slice(start, end);
    assert.match(body, /^    timeout-minutes:\s*\d+/m, `CI job '${jobHeaders[i][1]}' is missing timeout-minutes`);
  }
});

test('genui-submit replay manifest matches compat matrix target and passes dsh-app-boot', () => {
  assert.equal(verifiedDsh, target, `patches/genui-submit/replay.mjs verifiedDsh (${verifiedDsh}) drifted from compat-matrix target (${target})`);
  const upstreamSample = {
    name: '@changfenhuang/dsh-genui',
    version: '0.22.0',
    engines: { dsh: '>=0.4.0-rc.1 <0.4.1-0' },
    peerDependencies: { '@deepseek-ai/dsh-agent': '>=0.4.0-rc.1 <0.4.1-0', '@deepseek-ai/dsh-session-store': '>=0.4.0-rc.1 <0.4.1-0' },
  };
  const patched = patchManifest(upstreamSample);
  const { engines, ...withoutEngines } = patched;
  assert.equal(boot.evaluatePluginCompatibility(patched, {}, target), undefined);
  assert.equal(boot.evaluatePluginCompatibility(withoutEngines, {}, target), undefined);
  // Negative control: stale verifiedDsh must be rejected by dsh-app-boot against target.
  const stale = patchManifest(upstreamSample, '0.4.0-rc.1');
  assert.notEqual(boot.evaluatePluginCompatibility(stale, {}, target), undefined);
});
