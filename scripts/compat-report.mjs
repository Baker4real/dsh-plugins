import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
    assert.ok(typeof name === 'string' && name && typeof version === 'string' && version, 'Missing package identity');
    assert.ok(['compatible', 'BLOCKED'].includes(verdict), 'Unknown package verdict');
    if (verdict === 'BLOCKED') issues.push({ name, version, unmet: Object.keys(unmet ?? {}) });
  }
  const drift = patches.filter(item => item.status !== 'applied');
  if (status !== 'error') {
    assert.ok(plugins.length && !errors.length && candidateVersion && candidateVersion === expectedVersion,
      'Incomplete preflight or inconsistent version');
    assert.equal(status, issues.length || drift.length ? 'blocked' : 'ready', 'Inconsistent preflight verdict');
  }
  const limit = 25;
  return { status, version: candidateVersion, activation: 'not-checked', selected: plugins.length,
    compatible: plugins.length - issues.length, errors: errors.length,
    patches: drift.map(({ id, status }) => ({ id, status })), issues: issues.slice(offset, offset + limit),
    nextOffset: offset + limit < issues.length ? offset + limit : null };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = JSON.parse(readFileSync(process.argv[2] ?? 0, 'utf8').replace(/^\uFEFF/, ''));
    const summary = summarize(report, Number(process.argv[3] ?? 0));
    console.log(JSON.stringify(summary));
    process.exitCode = { ready: 0, blocked: 1, error: 2 }[summary.status];
  } catch {
    console.error('Invalid preflight report or offset. Supply the original JSON and an optional non-negative offset.');
    process.exitCode = 2;
  }
}
