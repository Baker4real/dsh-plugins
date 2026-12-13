import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { renderTail } from './chat-client.js';

const root = resolveRoot();
const installed = process.env.DSH_GOAL_WAIT_DSH_ROOT || 'D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness/resources/app.asar/dsh';
const packageRoot = process.env.DSH_GOAL_WAIT_CHAT_PACKAGE || join(installed, 'node_modules', '@deepseek-ai', 'dsh-client-ui-chat');
const sourceFiles = [
  'src/client/conversation-nodes/turn-process.ts',
  'src/client/conversation-nodes/turn-tail.ts',
  'src/client/contract/group-tree.ts',
  'src/client/conversation-nodes/event-projection.ts',
  'src/client/conversation-nodes/common.ts',
  'src/client/contract/assistant-content.ts',
  'src/client/contract/turn-process.ts',
];
// Electron cannot strip TypeScript types below node_modules. Copy the exported
// source closure into this test's owned D-drive directory, then import it there.
const work = mkdtempSync(join(root, 'tests', '.chat-fold-test-'));
assert.ok(work.startsWith(`${root}${sep}`));
// An import failure can occur before node:test runs any suite-level hooks.
process.once('exit', () => rmSync(work, { recursive: true, force: true }));
for (const file of sourceFiles) {
  const target = join(work, file);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(packageRoot, file), target);
}
const { turnProcessDefinition } = await import(pathToFileURL(join(work, 'src/client/conversation-nodes/turn-process.ts')).href);
const { turnTailDefinition } = await import(pathToFileURL(join(work, 'src/client/conversation-nodes/turn-tail.ts')).href);
const { isAtOrOutside } = await import(pathToFileURL(join(work, 'src/client/contract/group-tree.ts')).href);
const { toAssistantBlocks } = await import(pathToFileURL(join(work, 'src/client/conversation-nodes/event-projection.ts')).href);

function resolveRoot() {
  return fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
}

function project(toolName, withText = true) {
  const turnStart = { seq: 1, time: 1000, type: 'turn/start', data: { turn: 1 } };
  const content = [
    ...(withText ? [{ type: 'text', text: 'Final reply that must stay visible.' }] : []),
    ...(toolName ? [{ type: 'tool-call', id: 'call-1', name: toolName, arguments: '{}' }] : []),
  ];
  const message = {
    seq: 3,
    time: 3000,
    type: 'assistant/message',
    surfaceOp: 'append',
    data: { turn: 1, step: 1, message: { id: 'message-1', content } },
  };
  const turnEnd = { seq: 5, time: 5000, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } };
  let state = turnProcessDefinition.start({}, { event: turnStart });
  state = turnProcessDefinition.update({ state }, { event: message });
  const blocks = toAssistantBlocks(content);
  const finalNode = {
    kind: 'assistant', seq: message.seq, messageId: 'message-1', time: message.time,
    turn: 1, step: 1, blocks,
    timing: { stepStartTime: null, firstTokenTime: null, completedTime: message.time },
  };
  const assistant = { status: 'settled', turn: 1, step: 1, blocks, time: message.time, finalNode };
  const step = { step: 1, status: 'closed', data: new Map([['assistant-step', assistant]]) };
  const turn = { turn: 1, status: 'closed', start: turnStart, end: turnEnd, steps: [step] };
  const location = { kind: 'turn', turn };
  const context = {
    state,
    current: new Map(),
    matches: [{ event: message, location }],
    start: { event: turnStart, location },
  };
  const process = turnProcessDefinition.buildLocationData(context, 'turn', undefined)?.value;
  const end = { event: turnEnd, location };
  const tailContext = { ...context, matches: [...context.matches, end], state: { turn: 1, end } };
  const tail = turnTailDefinition.buildLocationData(tailContext, 'turn');
  turn.data = new Map([['turn-process', process], ['turn-tail', tail.value]]);
  const footer = turnTailDefinition.buildViewNode(tailContext);
  assert.equal(footer.visibility, 'visible');
  assert.ok(isAtOrOutside(footer, 'turn'), 'the official turn tail must remain outside the process');
  return { turn, answerAnchorSeq: process.answerAnchorSeq };
}

test('a plain final reply is outside process folding', () => {
  assert.equal(project(null)?.answerAnchorSeq, 3);
});

test('a final reply ending in wait_goal is outside process folding', () => {
  const { turn, answerAnchorSeq } = project('wait_goal');
  const rendered = renderTail(turn, { turn: 1, action: 'Click confirm' });
  assert.equal(answerAnchorSeq, null, 'the unpatched host classifies a tool-calling step as process');
  assert.match(rendered, /Final reply that must stay visible\./);
  assert.match(rendered, /Click confirm/);
  assert.match(rendered, /data-chat-final-response="true"/);
});

test('the official all-replies and verbose modes retain their own reply without a second copy', () => {
  const { turn } = project('wait_goal');
  for (const settings of [{}, { foldedReplies: 'all' }, { foldedReplies: 'final', transcriptView: 'verbose' }]) {
    const rendered = renderTail(turn, { turn: 1, action: 'Click confirm' }, settings);
    assert.doesNotMatch(rendered, /Final reply|data-chat-final-response/);
    assert.match(rendered, /Click confirm/);
  }
});

test('next-input keeps only the action until Chat folds this exchange, then shows the historical reply', () => {
  const { turn } = project('wait_goal');
  const settings = { foldedReplies: 'final', collapseTiming: 'next-input' };
  const latest = renderTail(turn, { turn: 1, action: 'Click confirm' }, settings, true);
  assert.doesNotMatch(latest, /Final reply|data-chat-final-response/);
  assert.match(latest, /Click confirm/);
  const history = renderTail(turn, { turn: 2, action: 'Different wait' }, settings, false);
  assert.match(history, /Final reply that must stay visible/);
  assert.doesNotMatch(history, /Different wait/);
});

test('a manual disclosure wins over automatic folding in both directions', () => {
  const { turn } = project('wait_goal');
  const notice = { turn: 1, action: 'Click confirm' };
  for (const collapsed of [false, true]) {
    const settings = { foldedReplies: 'final', collapseTiming: collapsed ? 'next-input' : 'completion' };
    const html = renderTail(turn, notice, settings, !collapsed);
    assert.equal(html.includes('Final reply'), collapsed);
    assert.match(html, /Click confirm/);
  }
});

test('a notice matching the original reply keeps its waiting label and only one visible instruction', () => {
  const { turn } = project('wait_goal');
  const notice = { turn: 1, action: 'Final reply that must stay visible.' };
  for (const open of [true, false]) {
    const html = renderTail(turn, notice, { foldedReplies: 'final' }, open);
    assert.equal(html.split(notice.action).length - 1, open ? 0 : 1);
    assert.match(html, /data-dsh-goal-wait-action="1"/);
  }
});

test('no duplicate is added when Chat already owns the answer or lacks a process boundary', () => {
  const { turn } = project('wait_goal');
  for (const spec of [undefined, { answerAnchorSeq: 3 }]) {
    turn.data.set('turn-process', spec);
    const html = renderTail(turn, { turn: 1, action: 'Click confirm' });
    assert.doesNotMatch(html, /Final reply|data-chat-final-response/);
    assert.match(html, /Click confirm/);
  }
});

test('ordinary tool progress is not promoted to a final answer', () => {
  const { turn, answerAnchorSeq } = project('read');
  assert.equal(answerAnchorSeq, null);
  assert.equal(renderTail(turn, null), '');
});

test('wait_goal without visible reply content is not a final answer', () => {
  const { turn, answerAnchorSeq } = project('wait_goal', false);
  assert.equal(answerAnchorSeq, null);
  const rendered = renderTail(turn, { turn: 1, action: 'Click confirm' });
  assert.doesNotMatch(rendered, /data-chat-final-response/);
  assert.match(rendered, /Click confirm/);
});
