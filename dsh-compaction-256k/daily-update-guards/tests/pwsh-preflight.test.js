import test from 'node:test';
import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import { createPwshGuardTool } from '../pwsh-guard.js';
import { pwshOriginal } from './fixtures.js';

const windows = { skip: process.platform !== 'win32' };
const args = (command, extra = {}) => ({ description: 'Check native arguments', command, ...extra });
const execution = () => ({ signal: new AbortController().signal });

for (const [name, command, reason] of [
  ['label fields', "Write-Output 'PRIVATE-COMMAND-SENTINEL'; gh label list --json name,description", 'bare-comma-array'],
  ['issue fields', 'gh issue list --json number,title,labels,url', 'bare-comma-array'],
  ['comments mode', "gh issue view 186 --comments --json 'body,comments'", 'comments-json-mutually-exclusive'],
  ['single-quoted escaped quote python -c', `python -c 'print(\\"PRIVATE-COMMAND-SENTINEL\\")'`, 'single-quoted-backslash-quote'],
  ['multiline python -c', "python -c 'import sys\nprint(\"PRIVATE-COMMAND-SENTINEL\")'", 'multiline-inline-python'],
  ['unguarded gh api pipe write', `gh api 'repos/a/b/contents/x.go' --jq '.content' | python -c "import sys; open('PRIVATE-COMMAND-SENTINEL','wb').write(sys.stdin.read().encode())"`, 'unguarded-pipe-write'],
]) {
  test(`native PowerShell preflight rejects invalid ${name} before the original tool`, windows, async () => {
    const calls = [];
    const guarded = createPwshGuardTool(pwshOriginal(calls));
    await assert.rejects(guarded.execute(args(command), execution()), error => {
      assert.equal(error.code, 'PWSH_PREFLIGHT_REJECTED');
      assert.match(error.message, new RegExp(reason));
      assert.doesNotMatch(error.message, /PRIVATE-COMMAND-SENTINEL/);
      return true;
    });
    assert.equal(calls.length, 0);
  });
}

test('native preflight accepts quoted fields and preserves the original argument object and result', windows, async () => {
  const calls = [];
  const result = { kind: 'background', jobId: 'original-job' };
  const guarded = createPwshGuardTool(pwshOriginal(calls, result));
  const input = args("gh issue view 186 --json 'body,comments'", {
    workdir: 'D:/fixture', timeoutMs: 4500, run_in_background: true,
    sandbox_permissions: 'workspace-write', justification: 'Preserve the original sandbox choice.',
  });
  const exec = execution();
  assert.equal(await guarded.execute(input, exec), result);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args, input);
  assert.equal(calls[0].exec, exec);
});

test('a cancelled preflight never invokes the original command', windows, async () => {
  const controller = new AbortController();
  controller.abort();
  const calls = [];
  const guarded = createPwshGuardTool(pwshOriginal(calls));
  await assert.rejects(guarded.execute(args("gh issue list --json 'number,title'"), { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls.length, 0);
});

test('identical commands share one real CheckOnly parse but not execution or cancellation', windows, async t => {
  const starts = t.mock.method(ChildProcess.prototype, 'spawn');
  const calls = [];
  const guarded = createPwshGuardTool(pwshOriginal(calls));
  const command = "gh issue list --json 'number,title'";
  await guarded.execute(args(command), execution());
  const second = args(command, { timeoutMs: 4200, run_in_background: true });
  const exec = execution();
  await guarded.execute(second, exec);
  assert.equal(starts.mock.callCount(), 1);
  assert.ok(starts.mock.calls[0].arguments[0].args.includes('-CheckOnly'));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].args, second);
  assert.equal(calls[1].exec, exec);
  await assert.rejects(guarded.execute(second, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(calls.length, 2);
});

test('a hit does not extend the ten-second lifetime or cover a different command', windows, async t => {
  const starts = t.mock.method(ChildProcess.prototype, 'spawn');
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const guarded = createPwshGuardTool(pwshOriginal([]));
  const input = args("gh issue list --json 'number,title'");
  await guarded.execute(input, execution());
  await guarded.execute(args(input.command + ' '), execution());
  assert.equal(starts.mock.callCount(), 2);
  now = 9_999;
  await guarded.execute(input, execution());
  assert.equal(starts.mock.callCount(), 2);
  now = 10_000;
  await guarded.execute(input, execution());
  assert.equal(starts.mock.callCount(), 3);
});

test('changed or unreadable checker bytes require a fresh CheckOnly process', windows, async t => {
  const starts = t.mock.method(ChildProcess.prototype, 'spawn');
  const guarded = createPwshGuardTool(pwshOriginal([]));
  const input = args("gh issue list --json 'number,title'");
  await guarded.execute(input, execution());
  // Vary only the bytes seen by the cache, not the on-disk checker used by PowerShell.
  const read = t.mock.method(fs, 'readFile', async () => Buffer.from('# updated checker'));
  await guarded.execute(input, execution());
  assert.equal(starts.mock.callCount(), 2);
  await guarded.execute(input, execution());
  assert.equal(starts.mock.callCount(), 2);
  read.mock.mockImplementation(async () => { throw new Error('read unavailable'); });
  await guarded.execute(input, execution());
  assert.equal(starts.mock.callCount(), 3);
});

test('repeated rejections are parsed each time and keep the same diagnostic', windows, async t => {
  const starts = t.mock.method(ChildProcess.prototype, 'spawn');
  const calls = [];
  const guarded = createPwshGuardTool(pwshOriginal(calls));
  const input = args('gh issue list --json number,title');
  let message;
  for (let i = 0; i < 2; i++) {
    await assert.rejects(guarded.execute(input, execution()), error => {
      assert.equal(error.code, 'PWSH_PREFLIGHT_REJECTED');
      assert.match(error.message, /reason=bare-comma-array/);
      message ??= error.message;
      assert.equal(error.message, message);
      return true;
    });
  }
  assert.equal(starts.mock.callCount(), 2);
  assert.equal(calls.length, 0);
});
