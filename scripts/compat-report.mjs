import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const pageSize = 25;
const hasText = value => typeof value === 'string' && value.trim().length > 0;

// Consume an existing Invoke-DshHostUpgradePreflight report. Do not load any
// plugin or print paths, manifests, diagnostic text or the profile's settings.
export function summarize(report, offset = 0) {
  const { candidateVersion, expectedVersion, status, plugins, patches, errors } = report;
  assert.ok(Number.isSafeInteger(offset) && offset >= 0, 'Invalid offset');
  assert.ok([plugins, patches, errors].every(Array.isArray), 'Invalid report');
  assert.ok(['ready', 'blocked', 'error'].includes(status), 'Unknown preflight status');
  assert.equal(new Set(plugins.map(item => item.name)).size, plugins.length, 'Duplicate package');
  const issues = [];
  for (const { name, version, verdict, unmet } of plugins) {
    assert.ok(hasText(name) && hasText(version), 'Missing package identity');
    assert.ok(['compatible', 'BLOCKED'].includes(verdict), 'Unknown package verdict');
    if (verdict === 'BLOCKED') issues.push({ name, version, unmet: Object.keys(unmet ?? {}) });
  }
  const drift = patches.filter(item => item.status !== 'applied');
  if (status !== 'error') {
    assert.ok(plugins.length && !errors.length && hasText(candidateVersion) && candidateVersion === expectedVersion,
      'Incomplete preflight or inconsistent version');
    assert.equal(status, issues.length || drift.length ? 'blocked' : 'ready', 'Inconsistent preflight verdict');
  }
  return { status, version: candidateVersion, activation: 'not-checked', selected: plugins.length,
    compatible: plugins.length - issues.length, errors: errors.length,
    patches: drift.map(({ id, status }) => ({ id, status })), issues: issues.slice(offset, offset + pageSize),
    nextOffset: offset + pageSize < issues.length ? offset + pageSize : null };
}

// Only compare observations the preflight actually made. Never print local paths.
export function compare(before, after, offset = 0) {
  const first = summarize(before);
  const last = summarize(after, offset);
  for (const report of [before, after]) {
    assert.notEqual(report.status, 'error');
    assert.ok(hasText(report.candidateAsar) && hasText(report.profileDir) && report.plugins.every(row => hasText(row.manifestPath)));
  }
  const previous = new Map(before.plugins.map(row => [row.name, row]));
  const current = new Map(after.plugins.map(row => [row.name, row]));
  const names = new Set([...previous.keys(), ...current.keys()]);
  const changed = [...names].filter(name => !isDeepStrictEqual(previous.get(name), current.get(name)));
  const selectionChanged = !isDeepStrictEqual([...previous.keys()], [...current.keys()]);
  const hostChanged = first.version !== last.version || before.candidateAsar !== after.candidateAsar;
  const profileChanged = before.profileDir !== after.profileDir;
  const patchesChanged = !isDeepStrictEqual(before.patches, after.patches);
  const drift = Boolean(changed.length || selectionChanged || hostChanged || profileChanged || patchesChanged);
  return { ...last, status: drift ? 'changed' : last.status, before: first.status, after: last.status,
    hostChanged, profileChanged, selectionChanged, patchesChanged, changedCount: changed.length,
    changed: changed.slice(offset, offset + pageSize),
    nextOffset: offset + pageSize < changed.length ? offset + pageSize : last.nextOffset };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    const args = process.argv.slice(2);
    const comparing = args[0] === '--compare';
    assert.ok(comparing ? args.length === 3 || args.length === 4 : args.length <= 2);
    const summary = comparing ? compare(read(args[1]), read(args[2]), Number(args[3] ?? 0))
      : summarize(read(args[0] ?? 0), Number(args[1] ?? 0));
    console.log(JSON.stringify(summary));
    process.exitCode = { ready: 0, blocked: 1, changed: 1, error: 2 }[summary.status];
  } catch {
    console.error('Invalid preflight input. Use REPORT [OFFSET] or --compare BEFORE AFTER [OFFSET] with original reports.');
    process.exitCode = 2;
  }
}
