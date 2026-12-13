import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from './compat-report.mjs';

const ready = { status: 'ready', candidateVersion: '0.3.0-rc.1', expectedVersion: '0.3.0-rc.1',
  plugins: [{ name: 'demo', version: '1.0.0', verdict: 'compatible', manifestPath: 'private' }], patches: [], errors: [] };

test('summarize selected packages without treating manifest checks as activation', () => {
  const summary = summarize(ready);
  assert.equal(summary.status, 'ready');
  assert.equal(summary.activation, 'not-checked');
  assert.equal(summary.selected, 1);
  assert.equal(summary.compatible, 1);
  assert.doesNotMatch(JSON.stringify(summary), /private/);
});

test('retain blocked packages and patch drift, page long lists without dropping totals', () => {
  const plugins = Array.from({ length: 26 }, (_, n) => ({ name: `pkg-${n}`, version: '1', verdict: 'BLOCKED', unmet: { 'engines.dsh': '^0.2' } }));
  const blocked = { ...ready, status: 'blocked', plugins, patches: [{ id: 'old', status: 'unknown-drift' }] };
  const first = summarize(blocked);
  assert.equal(first.status, 'blocked');
  assert.equal(first.selected, 26);
  assert.equal(first.nextOffset, 25);
  assert.equal(first.issues[0].name, 'pkg-0');
  assert.deepEqual(first.issues[0].unmet, ['engines.dsh']);
  assert.deepEqual(first.patches, [{ id: 'old', status: 'unknown-drift' }]);
  const last = summarize(blocked, first.nextOffset);
  assert.equal(last.nextOffset, null);
  assert.deepEqual(last.issues.map(x => x.name), ['pkg-25']);
});

test('a malformed report, mismatched version or unexpected failure cannot be reported as ready', () => {
  for (const change of [{ plugins: [] }, { plugins: [...ready.plugins, ...ready.plugins] },
    { errors: [{ code: 'test', message: 'private' }] }, { expectedVersion: '0.1.0' },
    { patches: [{ id: 'old', status: 'replay-required' }] }, { plugins: [{ name: 'a', version: '1', verdict: 'unknown' }] }]) {
    assert.throws(() => summarize({ ...ready, ...change }));
  }
  const failed = summarize({ ...ready, status: 'error', plugins: [], errors: [{ code: 'read-failed', message: 'private' }] });
  assert.equal(failed.status, 'error');
  assert.equal(failed.errors, 1);
  assert.doesNotMatch(JSON.stringify(failed), /private/);
});
