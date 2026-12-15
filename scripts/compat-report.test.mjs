import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare, summarize } from './compat-report.mjs';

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

test('two passing preflights cannot certify a plugin replaced during the audit', t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'compat-reports-'));
  t.after(() => temp.remove());
  const inputs = ['before.json', 'after.json'].map(file => join(temp.path, file));
  const before = { ...ready, candidateAsar: 'private-host', profileDir: 'private-profile' };
  const invoke = after => {
    for (const [index, report] of [before, after].entries()) writeFileSync(inputs[index], JSON.stringify(report));
    const cli = fileURLToPath(new URL('compat-report.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [cli, '--compare', ...inputs], { encoding: 'utf8' });
    assert.doesNotMatch(result.stdout + result.stderr, /private/);
    return result;
  };
  const changed = invoke({ ...before, plugins: [{ ...before.plugins[0], version: '1.0.1' }] });
  assert.equal(changed.status, 1);
  assert.deepEqual(JSON.parse(changed.stdout).changed, ['demo']);
  const stable = invoke(before);
  assert.equal(stable.status, 0);
  assert.equal(JSON.parse(stable.stdout).activation, 'not-checked');
  assert.equal(invoke({ ...before, profileDir: 42 }).status, 2);
  assert.equal(invoke({ ...before, status: 'error', errors: [{ message: 'private' }] }).status, 2);
});

test('compare checks the full ordered selection, even beyond the first page of issues', () => {
  const plugins = Array.from({ length: 27 }, (_, n) => ({ ...ready.plugins[0], name: `pkg-${n}`, verdict: 'BLOCKED' }));
  const start = { ...ready, plugins, status: 'blocked', candidateAsar: 'private-host', profileDir: 'private-profile' };
  assert.equal(compare(start, start).status, 'blocked');
  const last = { ...plugins.at(-1), manifestPath: 'private-new', enginesDsh: '1.2.3' };
  const replaced = compare(start, { ...start, plugins: plugins.with(-1, last) });
  assert.equal(replaced.status, 'changed');
  assert.equal(replaced.after, 'blocked');
  assert.deepEqual(replaced.changed, ['pkg-26']);
  assert.doesNotMatch(JSON.stringify(replaced), /private/);
  const end = { ...start, plugins: [{ ...last, name: 'new' }] };
  const first = compare(start, end);
  assert.equal(first.changedCount, 28);
  assert.equal(first.nextOffset, 25);
  assert.deepEqual(compare(start, end, first.nextOffset).changed, ['pkg-25', 'pkg-26', 'new']);
  for (const [field, change] of Object.entries({
    selectionChanged: { plugins: plugins.toReversed() }, profileChanged: { profileDir: 'other' },
    hostChanged: { expectedVersion: '1.0.0', candidateVersion: '1.0.0' },
    patchesChanged: { patches: [{ id: 'other', status: 'applied' }] },
  })) {
    const result = compare(start, { ...start, ...change });
    assert.equal(result.status, 'changed');
    assert.equal(result[field], true);
    assert.equal(result.changedCount, 0);
  }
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
