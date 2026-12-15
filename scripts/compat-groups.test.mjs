import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runGroups } from './compat-groups.mjs';
import { checkStableInputs } from './compat-inputs.mjs';
import { root } from './compat-matrix.mjs';

const command = (name, source) => ({ name, args: ['-e', source] });

test('Desktop keeps independent results and the failure when a version gate fails first', () => {
  const report = runGroups([
    command('version', 'console.error("wrong SDK version"); process.exitCode = 2'),
    command('presets', 'console.log("preset drift"); process.exitCode = 1'),
    command('behavior', 'process.exitCode = 0'),
  ], () => {});
  assert.equal(report.status, 'failed');
  assert.deepEqual(report.groups.map(g => [g.name, g.status, g.exitCode]), [
    ['version', 'failed', 2], ['presets', 'failed', 1], ['behavior', 'passed', 0],
  ]);
  assert.match(report.groups[0].reason, /wrong SDK version/);
  assert.match(report.groups[1].reason, /preset drift/);
});

test('bounded diagnostics retain the failed test even in the middle of a long run', () => {
  const report = runGroups([
    command('tests', 'console.log("ok 1\\n".repeat(500), "\\nnot ok 3 - actual failure\\n", "ok 4\\n".repeat(500)); process.exitCode = 1'),
    { name: 'missing', executable: 'missing-compat-desktop-test-runtime', args: [] },
  ], () => {});
  assert.equal(report.failed, 2);
  assert.match(report.groups[0].reason, /actual failure/);
  assert.ok(report.groups[0].reason.length <= 480);
  assert.match(report.groups[1].reason, /ENOENT/);
});

test('a workspace change aborts before the next group and preserves the earlier diagnosis', () => {
  const observed = [];
  const groups = [command('version', 'console.error("SDK drift"); process.exitCode = 1'), command('next', '')];
  const files = () => observed.length ? [] : ['scripts/check-compat.mjs'];
  assert.throws(() => checkStableInputs(root, files, checkpoint => runGroups(groups, checkpoint, group => observed.push(group))),
    /inputs changed.*before next/);
  assert.deepEqual(observed.map(g => g.reason), ['SDK drift']);
});

test('the final snapshot is still required and only clean runs pass', () => {
  const groups = [command('last', 'if (process.env.NODE_TEST_CONTEXT) process.exitCode = 1')];
  const report = checkStableInputs(root, () => [], checkpoint => runGroups(groups, checkpoint));
  assert.equal(report.status, 'passed');
  assert.equal(report.passed, 1);
  assert.equal(report.failed, 0);
  let files = [];
  assert.throws(() => checkStableInputs(root, () => files, checkpoint => runGroups(groups, checkpoint, () => {
    files = ['scripts/check-compat.mjs'];
  })), /inputs changed.*final/);
});
