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

function project(toolName, text = 'Final reply that must stay visible.') {
  const turnStart = { seq: 1, time: 1000, type: 'turn/start', data: { turn: 1 } };
  const content = [
    ...(text ? [{ type: 'text', text }] : []),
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

test('a folded wait renders assistant Markdown including links, code and lists', () => {
  const { turn } = project('wait_goal', '**检查完成**\n\n- [记录](https://example.org/results)\n- `demo`');
  const html = renderTail(turn, null);
  assert.match(html, /<strong\b[^>]*>检查完成<\/strong>/);
  assert.match(html, /<a\b[^>]*href="https:\/\/example\.org\/results"/);
  assert.match(html, /<code\b[^>]*>demo<\/code>/);
  assert.equal(html.match(/<li\b/g)?.length, 2);
  assert.doesNotMatch(html, /\*\*检查完成\*\*|\[记录\]\(|`demo`/);
});

test('a linked report followed by a separate request and extra scope shows the phrase once', () => {
  const { turn } = project('wait_goal', '**[进度](https://example.org/report) 已完成 2 项。** 还需复核。\n\n**需要授权。** 请确认范围。\n回复“允许预览”即可。仅预览当前项目。');
  const html = renderTail(turn, { turn: 1, action: '请在这里回复“允许预览”，授权仅在当前测试窗口预览，不修改数据。' });
  assert.equal(html.split('允许预览').length - 1, 1);
  assert.match(html, /<strong\b[^>]*><a\b[^>]*href="https:\/\/example\.org\/report"/);
  assert.match(html, /<strong\b[^>]*>需要授权。<\/strong>/);
  assert.match(html, /不修改数据。/);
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

function assertWaitingStatus(html) {
  assert.equal(html.match(/role="status"/g)?.length, 1);
  assert.equal(html.match(/>waiting</g)?.length, 1);
  assert.match(html, /role="status"[^>]*>.*?data-tone="warning".*?<\w+\b(?=[^>]*data-state="warning")(?=[^>]*aria-hidden="true")[^>]*>.*?>waiting</s);
}

test('repeated instructions use a focusable collapsed disclosure while keeping one visible prompt', () => {
  const { turn } = project('wait_goal', '**进度** 已完成校验。\n\n请回复“允许测试窗口”即可继续。只操作测试数据。');
  const notice = { turn: 1, action: '请在这里回复“允许测试窗口”，只操作测试数据。' };
  for (const open of [true, false]) {
    const html = renderTail(turn, notice, { foldedReplies: 'final' }, open);
    assert.match(html, /data-dsh-goal-wait-action="1"/);
    assertWaitingStatus(html);
    assert.match(html, /<div\b(?=[^>]*data-disclosure-row)(?=[^>]*role="button")(?=[^>]*tabindex="0")(?=[^>]*aria-expanded="false")[^>]*>.*?>details</is);
    assert.equal(html.split('允许测试窗口').length - 1, open ? 0 : 1);
    assert.equal(html.split('只操作测试数据。').length - 1, open ? 0 : 1);
  }
});

test('a complete instruction already on its own line needs just the waiting label', () => {
  const action = '请确认测试窗口已经打开。';
  const { turn } = project('wait_goal', `检查通过。\n\n${action}`);
  const html = renderTail(turn, { turn: 1, action });
  assert.equal(html.split(action).length - 1, 1);
  assert.match(html, /data-dsh-goal-wait-action="1"/);
  assertWaitingStatus(html);
  assert.doesNotMatch(html, /data-disclosure-row|<details/);
});

test('a different required phrase or an incidental quote keeps the instruction visible', () => {
  const notice = { turn: 1, action: '请回复“允许测试窗口”。' };
  for (const text of ['请回复“允许另一个窗口”。', '文档中写了“允许测试窗口”。', '请回复“允许测试窗口 ”。', '请不要回复“允许测试窗口”。']) {
    const html = renderTail(project('wait_goal', text).turn, notice);
    assert.doesNotMatch(html, /data-disclosure-row|<details/);
    assert.ok(html.includes(notice.action));
  }
});

test('when the reply just asks for confirmation the action scope stays visible', () => {
  const { turn } = project('wait_goal', '检查通过。\n\n请回复“允许测试窗口”即可继续。');
  const notice = { turn: 1, action: '请在这里回复“允许测试窗口”，只操作测试数据。' };
  const html = renderTail(turn, notice);
  assert.doesNotMatch(html, /data-disclosure-row|<details/);
  assert.equal(html.split('允许测试窗口').length - 1, 1);
  assert.match(html, /只操作测试数据。/);
});

test('deduplication never leaves a dangling sentence or removes the object of a prerequisite', () => {
  const { turn } = project('wait_goal', '已就绪。\n回复“继续”。');
  const html = renderTail(turn, { turn: 1, action: '请回复“继续”即可。' });
  assert.doesNotMatch(html, /即可/);
  const action = '回复“继续”前请先核对窗口。';
  assert.ok(renderTail(turn, { turn: 1, action }).includes(action));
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
  const { turn, answerAnchorSeq } = project('wait_goal', '');
  assert.equal(answerAnchorSeq, null);
  const rendered = renderTail(turn, { turn: 1, action: 'Click confirm' });
  assert.doesNotMatch(rendered, /data-chat-final-response/);
  assert.match(rendered, /Click confirm/);
});
