// Run in Electron Node mode via the existing progress-guard loader.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as boot from '@deepseek-ai/dsh-app-boot';
import { inspectManifest } from '../dsh-compaction-256k/scripts/dsh-inspect.mjs';
import { bundles, checkBundle, dshPins, hostDevPins, readManifest, root, sharedHostPackages, target } from './compat-matrix.mjs';
import { checkSmoke, smokeFixtures } from './compat-smoke.mjs';

assert.ok(process.versions.electron, 'Desktop checks require Electron');
const resources = process.env.DSH_CHECK_RESOURCES;
const packages = new Set(['@deepseek-ai/dsh-agent', '@deepseek-ai/dsh-goal', '@deepseek-ai/dsh-goal-round-driver', '@deepseek-ai/dsh-agent-loop']);
for (const { dir } of [...bundles, ...smokeFixtures]) {
  const manifest = readManifest(dir);
  for (const name of [...Object.keys(dshPins(manifest)), ...Object.keys(manifest.peerDependencies ?? {}), ...manifest.dsh.client?.inject ?? []]) {
    if (name.startsWith('@deepseek-ai/dsh-')) packages.add(name);
  }
}
const installed = await inspectManifest(resources, [...packages]);
assert.equal(installed.dshVersion, target);
for (const [name, { version }] of Object.entries(installed.packages)) assert.equal(version, target, `${name}@${version}, expected ${target}`);
const sharedInstalled = await inspectManifest(resources, [...sharedHostPackages]);
const sharedVersions = Object.fromEntries(Object.entries(sharedInstalled.packages).map(([name, info]) => [name, info.version]));
for (const row of bundles) {
  const manifest = readManifest(row.dir);
  for (const [name, pin] of Object.entries(hostDevPins(manifest))) {
    assert.equal(pin, sharedVersions[name], `${row.dir}: devDependency ${name}@${pin}, Desktop ASAR ships ${sharedVersions[name]}`);
  }
  checkBundle(row, manifest, boot);
  const entry = await import(pathToFileURL(join(root, row.dir, manifest.exports['.'])));
  assert.equal(typeof (entry.apply ?? entry.default), 'function', `${row.name}: missing Host plugin`);
}
for (const row of smokeFixtures) await checkSmoke(row, readManifest(row.dir), boot);
console.log(`[compat] ASAR ${target}: ${packages.size} SDK and ${sharedHostPackages.length} shared Host versions verified; ${bundles.length} Host entries and ${smokeFixtures.length} smoke fixtures imported without activation`);
