import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkChatSlot } from '../scripts/chat-slot-gate.mjs';

const name = '@deepseek-ai/dsh-client-ui-chat';
const release = '0.0.0-fixture';
const slot = 'conversation.chat.turnTail';
const source = `renderSlot('${slot}', owner)`;
const bundle = `renderSlot('${slot}', owner); {"${slot}":{kind:'list',scope:'session'}}; "data-turn-tail":data.turn`;

function fixture(t, bytes = bundle, overrides = {}) {
  const root = mkdtempSync(fileURLToPath(new URL('../.chat-slot-test-', import.meta.url)));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src/client/chat'), { recursive: true });
  mkdirSync(join(root, 'lib'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name, version: release, ...overrides }));
  writeFileSync(join(root, 'src/client/chat/TurnTailNodeView.tsx'), source);
  writeFileSync(join(root, 'lib/client.js'), bytes);
  return { packageRoot: root, hostVersion: release };
}

test('the official session tail is accepted for the exact Host release', t => {
  assert.deepEqual(checkChatSlot(fixture(t)), { name, version: release, slot });
});

test('a missing dispatch, wrong scope, or missing production marker blocks the check', t => {
  for (const field of ['renderSlot', 'session', 'data-turn-tail']) {
    assert.throws(() => checkChatSlot(fixture(t, bundle.replace(field, 'drift'))), /turnTail/);
  }
});

test('the wrong Chat release or package is refused', t => {
  assert.throws(() => checkChatSlot(fixture(t, bundle, { version: '0.0.0-other' })), /release mismatch/);
  assert.throws(() => checkChatSlot(fixture(t, bundle, { name: 'other' })), /package mismatch/);
});

test('missing Chat metadata, source or bundle each names the missing input', t => {
  for (const file of ['package.json', 'src/client/chat/TurnTailNodeView.tsx', 'lib/client.js']) {
    const args = fixture(t);
    const path = join(args.packageRoot, file);
    rmSync(path);
    assert.throws(() => checkChatSlot(args), error => error.code === 'ENOENT' && error.message.includes(path));
  }
});

test('a Chat marker regression reports test, file, line and a short message without dumping the bundle', t => {
  const sentinel = 'CHAT_BUNDLE_BODY_MUST_NOT_BE_REPORTED';
  const { packageRoot: root } = fixture(t, `${bundle.replace('data-turn-tail', 'wrong')}${sentinel.repeat(1000)}`, { version: '0.4.1-alpha.1' });

  const env = { ...process.env, DSH_GOAL_WAIT_CHAT_PACKAGE: root, ELECTRON_RUN_AS_NODE: '1' };
  delete env.NODE_TEST_CONTEXT;
  const child = spawnSync(process.execPath, [
    '--test', `--test-reporter=${new URL('../scripts/test-diagnostics.mjs', import.meta.url).href}`,
    '--test-reporter-destination=stdout', fileURLToPath(new URL('./chat-final-response-marker.test.js', import.meta.url)),
  ], { env, cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', timeout: 10000, windowsHide: true });
  if (child.error) throw child.error;
  assert.equal(child.status, 1);
  assert.ok(child.stdout.length < 700 && !child.stdout.includes(sentinel));
  assert.equal(child.stderr, '');
  const result = JSON.parse(child.stdout);
  assert.equal(result.failed, 1);
  assert.equal(result.failures.length, 1);
  const [failure] = result.failures;
  assert.deepEqual(Object.keys(failure).sort(), ['file', 'line', 'message', 'test']);
  assert.equal(failure.file, 'tests/chat-final-response-marker.test.js');
  assert.ok(failure.test.includes('final-response inspection marker') && Number.isInteger(failure.line));
  assert.match(failure.message, /data-turn-tail/);
  assert.ok(failure.message.length <= 190);
});
