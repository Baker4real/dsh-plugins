import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkChatSlot } from './chat-slot-gate.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const managedRoot = 'D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness/resources/app.asar/dsh';
const installed = process.env.DSH_GOAL_WAIT_DSH_ROOT || managedRoot;
// Host releases this package was verified against; engines.dsh must list exactly these.
const verifiedHostVersions = ['0.4.1-alpha.1'];
const chatTests = ['chat-slot-gate.test.js', 'chat-fold.test.js', 'chat-final-response-marker.test.js'];
const chatPackage = process.env.DSH_GOAL_WAIT_CHAT_PACKAGE || join(installed, 'node_modules', '@deepseek-ai', 'dsh-client-ui-chat');
const checks = [];
const report = { schemaVersion: 1, status: 'failed', packageName: '@local/dsh-goal-wait', checks };
const verbose = process.argv.includes('--full-diagnostics');
const bound = value => String(value?.message ?? value).split(/\r?\n/, 1)[0].slice(0, 320);
function stage(name, action, passes = () => true) {
  const start = Date.now();
  try {
    const details = action();
    const ok = passes(details);
    checks.push({ name, status: ok ? 'passed' : 'failed', durationMs: Date.now() - start, details });
    return ok;
  } catch (error) {
    checks.push({ name, status: 'failed', durationMs: Date.now() - start, error: bound(error),
      ...(verbose ? { details: { output: String(error?.stack ?? error) } } : {}) });
    return false;
  }
}
function contained(file) {
  const absolute = resolve(root, file);
  assert.ok(!isAbsolute(file) && !relative(root, absolute).startsWith('..'), 'Distribution resource escapes the package.');
  assert.ok(!relative(realpathSync(root), realpathSync(absolute)).startsWith('..'), 'Distribution symlink escapes the package.');
  return absolute;
}
function text(file) { return readFileSync(contained(file), 'utf8'); }
function expand(pattern) {
  assert.ok(!pattern.includes('**') && !/[?\[\]{}!]/.test(pattern), 'Use single-directory distribution patterns.');
  if (!pattern.includes('*')) { assert.ok(statSync(contained(pattern)).isFile()); return [pattern.replace(/^\.\//, '')]; }
  const directory = dirname(pattern);
  const leaf = pattern.slice(directory === '.' ? 0 : directory.length + 1);
  assert.equal(leaf.split('*').length, 2);
  const [prefix, suffix] = leaf.split('*');
  const names = readdirSync(contained(directory)).filter(n => n.startsWith(prefix) && n.endsWith(suffix));
  assert.ok(names.length > 0, `Distribution pattern has no matches: ${pattern}`);
  return names.map(n => join(directory, n).replaceAll('\\', '/'));
}
function runTests(tests) {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete env.NODE_TEST_CONTEXT;
  const reporter = pathToFileURL(contained('scripts/test-diagnostics.mjs')).href;
  const reporters = [`--test-reporter=${reporter}`, '--test-reporter-destination=stdout'];
  if (verbose) reporters.push('--test-reporter=spec', '--test-reporter-destination=stderr');
  const child = spawnSync(process.execPath, [
    '--import', pathToFileURL(contained('scripts/runtime-loader.mjs')).href,
    '--test', ...reporters, '--test-timeout=30000', ...tests.map(file => contained(`tests/${file}`)),
  ], { env, cwd: root, encoding: 'utf8', timeout: 60000, maxBuffer: 128 * 1024, windowsHide: true });
  if (child.error) throw child.error;
  let summary;
  try { summary = JSON.parse(child.stdout); }
  catch { throw new Error(bound(child.stderr || 'Test runner returned no diagnostic report.')); }
  assert.ok(Number.isInteger(summary.passed) && Number.isInteger(summary.failed), 'Test runner returned no summary.');
  const details = { tests, ...summary, ...(verbose ? { output: child.stderr } : {}) };
  if (child.status !== 0 || summary.failed !== 0) return { ...details, failedRun: true };
  return details;
}
function checkChat() {
  if (stage('official-chat-slot-tests', () => runTests(chatTests),
    details => !details.failedRun && details.passed > 0 && details.skipped === 0 && details.todo === 0)) report.status = 'passed';
}
function main() {
  if (process.argv.includes('--chat-only')) {
    report.scope = 'chat-only';
    if (stage('official-chat-slot', () => checkChatSlot({ packageRoot: chatPackage, hostVersion: verifiedHostVersions[0] }))) checkChat();
    return;
  }
  let hostVersion;
  if (!stage('installed-runtime', () => {
    assert.ok(process.versions.electron, 'Checks must run in installed Electron Node mode.');
    if (!existsSync(installed)) {
      throw new Error(`Managed DSH root is unavailable: ${installed}. Check the Desktop installation path; use --dsh-root only for another Host or fixture.`);
    }
    const require = createRequire(pathToFileURL(`${installed}/package.json`));
    const versions = {};
    for (const name of ['@deepseek-ai/dsh-goal', '@deepseek-ai/dsh-goal-round-driver', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-tool-registry-native', '@deepseek-ai/dsh-session', '@deepseek-ai/dsh-session-data-persisted', '@deepseek-ai/dsh-session-store', '@deepseek-ai/dsh-session-projection', '@deepseek-ai/dsh-agent-loop']) {
      require.resolve(name);
      versions[name] = require(`${name}/package.json`).version;
      assert.ok(verifiedHostVersions.includes(versions[name]), `${name}@${versions[name]} is not a verified Host version.`);
    }
    assert.equal(new Set(Object.values(versions)).size, 1, 'Host packages must come from one DSH release.');
    hostVersion = versions['@deepseek-ai/dsh-goal'];
    return { electron: process.versions.electron, node: process.versions.node, versions };
  })) return;
  if (!stage('official-chat-slot', () => checkChatSlot({ packageRoot: chatPackage, hostVersion }))) return;
  let files, version;
  if (!stage('manifest-and-resources', () => {
    const manifest = JSON.parse(text('package.json'));
    version = manifest.version;
    assert.equal(manifest.name, '@local/dsh-goal-wait');
    assert.equal(manifest.type, 'module');
    assert.equal(manifest.engines.dsh, verifiedHostVersions.join(' || '));
    assert.equal(manifest.scripts.check, 'node scripts/check.mjs');
    assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
    assert.equal(manifest.dsh.client.platform, 'web');
    assert.equal(manifest.dsh.client.immediately, true);
    assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-chat'));
    assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-primitives'));
    assert.equal(manifest.dependencies, undefined, 'Reuse Host packages; no package installation is needed.');
    files = new Set(manifest.files.flatMap(expand));
    for (const required of ['index.js', 'state.js', 'receipt.js', 'cordis.patch.yml', 'README.md', 'icon.svg', 'locale/en.json', 'locale/zh.json', 'scripts/check.mjs', 'scripts/check-runtime.mjs', 'scripts/chat-slot-gate.mjs', 'scripts/runtime-loader.mjs', 'tests/host.js', 'tests/chat-client.js', ...chatTests.map(file => `tests/${file}`)]) assert.ok(files.has(required), `Missing resource: ${required}`);
    for (const [key, target] of Object.entries(manifest.exports)) for (const file of expand(target)) assert.ok(files.has(file), `Export missing from files: ${key}`);
    assert.equal(manifest.exports['.'], './index-v2.js');
    assert.equal(manifest.exports['./icon'], './icon.svg');
    assert.equal(manifest.exports['./locale/*.json'], './locale/*.json');
    assert.match(text('cordis.patch.yml').trim(), /^- insert:\s+- id: goal-wait\s+name: '@local\/dsh-goal-wait'\s+config:\s+receiptRoots:\s+- 'D:\/agents\/run-evidence\/dsh-goal-wait-receipts'$/);
    for (const file of files) {
      if (!/\.[cm]?js$/.test(file)) continue;
      for (const match of text(file).matchAll(/\b(?:from\s*|import\s*\(\s*|import\s*)['"](\.[^'"]+)['"]/g)) {
        const dependency = relative(root, contained(join(dirname(file), match[1].split(/[?#]/, 1)[0]))).replaceAll('\\', '/');
        assert.ok(files.has(dependency), `Dependency missing from distribution: ${file} -> ${dependency}`);
      }
    }
    // DSH gives a linked bundle a shipped Host package only when a package.json at or above the importing file lists it
    // in peerDependencies (probed on 0.2.2-rc.1 on 2026-11-09, hit again on 0.2.2-rc.3); any other bare import falls back
    // to plain Node resolution, which finds nothing because this package installs no dependencies.
    // scripts/runtime-loader.mjs applies the same rule to the runtime modules the tests load.
    const hostImports = new Set();
    for (const file of files) {
      if (!/\.[cm]?js$/.test(file) || /^(?:scripts|tests)\//.test(file)) continue;
      for (const match of text(file).matchAll(/\b(?:from\s*|import\s*\(\s*|import\s*)['"]((?:@[^/'"]+\/)?[^./'"][^/'"]*)/g)) if (!match[1].startsWith('node:')) hostImports.add(match[1]);
    }
    assert.deepEqual(Object.keys(manifest.peerDependencies ?? {}).sort(), [...hostImports].sort(), 'peerDependencies must list exactly the Host packages the runtime imports.');
    for (const name of hostImports) if (name.startsWith('@deepseek-ai/')) assert.equal(manifest.peerDependencies[name], verifiedHostVersions.join(' || '), `${name} must list exactly the verified Host versions.`);
    for (const language of ['en', 'zh']) {
      const locale = JSON.parse(text(`locale/${language}.json`));
      assert.ok(locale.meta.title.trim() && locale.meta.description.trim());
      assert.deepEqual(Object.keys(locale.meta).sort(), ['description', 'title']);
    }
    const icon = text('icon.svg');
    assert.match(icon, /^<svg\s[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"[\s\S]*<\/svg>\s*$/);
    assert.ok(Buffer.byteLength(icon) <= 256 * 1024);
    assert.doesNotMatch(icon, /<script\b|\bon\w+\s*=|(?:href|src)\s*=/i);
    return { distributionFiles: files.size, hostPeers: [...hostImports].sort(), locales: ['zh', 'en'], icon:'original inline SVG; installed rendering requires main-agent verification' };
  })) return;
  if (!stage('syntax', () => {
    const sources = [...files].filter(file => /\.[cm]?js$/.test(file));
    for (const file of sources) {
      const child = spawnSync(process.execPath, ['--check', contained(file)], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 10000, windowsHide: true });
      assert.equal(child.status, 0, bound(child.error || child.stderr));
    }
    return { sources: sources.length };
  })) return;
  if (!stage('native-cold-public-entry', () => {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }; delete env.NODE_TEST_CONTEXT;
    const child = spawnSync(process.execPath, [contained('scripts/check-cold-entry.mjs')], { env, cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024, windowsHide: true });
    assert.equal(child.status, 0, bound(child.error || `${child.stdout}\n${child.stderr}`));
    const result = JSON.parse(child.stdout);
    assert.equal(result.status, 'passed');
    assert.equal(result.version, version, 'The package version changed during cold-entry verification.');
    assert.equal(result.noRegisterHooks, true);
    return result;
  })) return;
  if (!stage('public-lifecycle-and-tool-tests', () => {
    const tests = readdirSync(contained('tests'))
      .filter(file => file.endsWith('.test.js') && !chatTests.includes(file))
      .sort();
    assert.ok(tests.length >= 5);
    return { ...runTests(tests), coverage: ['official AgentLoop/native registry', 'official Goal/Session/round driver', 'official JSONL reopen', 'direct-human authority and one-shot resume', 'revision/unload/reload fences', 'bounded receipt expiry and deduplication'] };
  }, details => !details.failedRun && details.passed > 0 && details.skipped === 0 && details.todo === 0)) return;
  checkChat();
}
main();
process.stdout.write(`${JSON.stringify(report)}\n`);
process.exitCode = report.status === 'passed' ? 0 : 1;
