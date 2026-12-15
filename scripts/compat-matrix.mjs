import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, matchesGlob, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const target = '0.3.0-rc.2';

// Only maintained Desktop bundles: no smoke fixtures or upstream workspace UI.
export const bundles = [
  { dir: 'dsh-compaction-256k', name: '@local/dsh-compaction-256k', helpers: ['./inspect-core.js'] },
  { dir: 'dsh-compaction-256k/context-meter', name: '@local/dsh-compaction-context-meter', client: true },
  { dir: 'dsh-compaction-256k/daily-update-guards', name: '@local/daily-update-guards' },
  { dir: 'dsh-compaction-256k/agent-reliability', name: '@local/dsh-agent-reliability' },
  { dir: 'dsh-progress-guard', name: '@local/dsh-progress-guard' },
  { dir: 'dsh-progress-guard/devtools', name: '@local/dsh-devtools', client: true, helpers: ['./inspect-core.js'] },
  { dir: 'dsh-progress-guard/goal-wait', name: '@local/dsh-goal-wait', client: true },
  { dir: 'dsh-skills-root-guard', name: '@local/dsh-skills-root-guard' },
  { dir: 'dsh-genui-choices', name: '@local/dsh-genui-choices', client: true },
  { dir: 'dsh-gpt-image-playground-magpie', name: 'dsh-gpt-image-playground-magpie' },
];

export function readManifest(dir) {
  return JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
}

export function dshPins(manifest) {
  return Object.fromEntries(Object.entries(manifest.devDependencies ?? {}).filter(([name]) => name.startsWith('@deepseek-ai/dsh-')));
}

export function checkPins(dir, pins, expected) {
  const local = createRequire(join(root, dir, 'package.json'));
  for (const [name, pin] of Object.entries(pins)) {
    const installed = local(`${name}/package.json`);
    assert.equal(installed.name, name);
    assert.equal(installed.version, pin, `${dir}: ${name} resolves to ${installed.version}, pinned ${pin}`);
    if (expected) assert.equal(pin, expected, `${dir}: ${name}@${pin}, expected ${expected}`);
  }
}

export function checkBundle(row, manifest, boot) {
  const { dir, name, client = false } = row;
  assert.equal(manifest.name, name, dir);
  assert.ok(manifest.version?.trim(), `${name}: version`);
  assert.equal(boot.getDshRuntimeVersion(), target, 'Wrong compatibility evaluator');
  // DSH engines override peers. Also check peers independently so drift cannot hide behind engines.
  const { engines, ...withoutEngines } = manifest;
  for (const fields of engines?.dsh ? [manifest, withoutEngines] : [manifest]) {
    const issue = boot.evaluatePluginCompatibility(fields, {}, target);
    assert.equal(issue, undefined, `${name}: incompatible with ${target}: ${JSON.stringify(issue?.requirements)}`);
  }
  assert.equal(Boolean(manifest.dsh?.client), client, `${name}: Client manifest`);
  assert.equal(Boolean(manifest.exports?.['./client']), client, `${name}: Client export`);
  if (client) assert.equal(manifest.dsh.client.platform, 'web');
  const patch = manifest.dsh?.bundle?.patch;
  assert.equal(patch, './cordis.patch.yml', `${name}: patch`);
  const directory = join(root, dir);
  function distributed(file) {
    assert.match(file, /^\.\/(?!.*\.\.)[^\\:]+$/, `${name}: invalid target ${file}`);
    assert.ok(statSync(resolve(directory, file)).isFile(), `${name}: ${file}`);
    assert.ok(manifest.files.some(pattern => matchesGlob(file.slice(2), pattern)), `${name}: ${file} missing from files`);
  }
  distributed(patch);
  distributed(manifest.exports['.']);
  for (const helper of row.helpers ?? []) distributed(helper);
  if (client) {
    const entry = manifest.exports['./client'];
    distributed(entry);
    // The Host peer check excludes ./client. The renderer resolves this import
    // from its module table, including the package-root alias used by older builds.
    const source = readFileSync(join(directory, entry), 'utf8');
    if (/\brequire\s*\(\s*['"]@deepseek-ai\/dsh-client-ui-primitives(?:\/client)?['"]\s*\)/u.test(source)) {
      const shared = '@deepseek-ai/dsh-client-ui-primitives';
      const injected = manifest.dsh.client.inject;
      assert.ok(Array.isArray(injected) && injected.includes(shared), `${name}: dsh.client.inject must include ${shared}`);
    }
  }
  const inserted = boot.loadOverlayPatches('dsh', join(directory, patch)).flatMap(p => p.insert ?? []);
  assert.ok(inserted.length, `${name}: no inserted plugins`);
  for (const entry of inserted) {
    assert.ok(entry.name === name || entry.name.startsWith(`${name}/`), `${name}: foreign insert ${entry.name}`);
    distributed(manifest.exports[`.${entry.name.slice(name.length)}`]);
  }
}
