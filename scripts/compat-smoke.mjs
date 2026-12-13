import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkBundle, root, target } from './compat-matrix.mjs';

export const smokeFixtures = [
  { dir: 'dsh-compaction-256k/smoke', name: '@local/dsh-compaction-smoke' },
  { dir: 'dsh-compaction-256k/smoke/retro', name: '@local/dsh-retro-smoke' },
  { dir: 'dsh-progress-guard/smoke', name: '@local/dsh-progress-guard-smoke', helpers: ['./verify.js'] },
];

// Imports cannot exercise these calls inside apply. Check the fixture's own
// source, including the helper behind the progress entry's query re-export.
export function checkSmokeSource(name, source) {
  const code = source.replace(/(?:\?\.)?\[\s*['"](\w+)['"]\s*\]/g, '.$1').replace(/\s*\??\.\s*/g, '.');
  const removed = /\b(?:tools\.schemas|agentLoop\.(?:createAgent|resume|createFromData)|sessionProjections\.snapshot)\b/.exec(code);
  if (removed) throw new Error(`${name}: obsolete Host API ${removed[0]}`);

  const lookup = /\b(?:agents\.(?:get|resume|createFromData|list)|sessions\.get)\b/.test(code);
  const fixedId = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i.test(code);
  const generated = /\bconst\s+sessionId\s*=\s*randomUUID\s*\(\s*\)\s*(?:;|$)/m.test(code);
  const creates = code.split(/\bagents\.create\s*\(/).slice(1);
  const fresh = creates.length && creates.every(args => {
    const id = /[{,]\s*sessionId\s*(?::\s*([^,}]*))?[,}]/.exec(args);
    return id && (id[1] === undefined ? generated : /^randomUUID\s*\(\s*\)\s*$/.test(id[1]));
  });
  assert.ok(fresh && !lookup && !fixedId, `${name}: smoke must create a fresh session with randomUUID()`);
}

export async function checkSmoke(row, manifest, boot) {
  checkBundle(row, manifest, boot);
  assert.equal(manifest.engines?.dsh, target, `${row.name}: smoke engines.dsh must match ${target}`);
  const files = [manifest.exports['.'], ...row.helpers ?? []].map(file => join(root, row.dir, file));
  checkSmokeSource(row.name, files.map(file => readFileSync(file, 'utf8')).join('\n'));
  const entry = await import(pathToFileURL(files[0]));
  assert.equal(typeof entry.apply, 'function', `${row.name}: missing Host apply`);
  assert.ok(entry.inject?.includes('agents'), `${row.name}: missing agents injection`);
}
