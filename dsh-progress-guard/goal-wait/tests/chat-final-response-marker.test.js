import assert from 'node:assert/strict';
import { checkChatSlot } from '../scripts/chat-slot-gate.mjs';
import { renderTail } from './chat-client.js';
import { join } from 'node:path';
import { test } from 'node:test';

const installed = process.env.DSH_GOAL_WAIT_DSH_ROOT || 'D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness/resources/app.asar/dsh';
const packageRoot = process.env.DSH_GOAL_WAIT_CHAT_PACKAGE || join(installed, 'node_modules', '@deepseek-ai', 'dsh-client-ui-chat');

test('the official tail and the plugin publish a stable final-response inspection marker', () => {
  checkChatSlot({ packageRoot, hostVersion: '0.4.1-alpha.1' });
  const assistant = { status: 'settled', finalNode: { seq: 3 }, blocks: [
    { kind: 'reasoning', text: 'PRIVATE' }, { kind: 'text', text: 'Confirm <now>' },
    { kind: 'tool-call', name: 'wait_goal', argsRaw: 'HIDDEN' },
  ] };
  const turn = { turn: 1, status: 'closed', end: { type: 'turn/end', seq: 5, data: { turn: 1, reason: { kind: 'completed' } } },
    data: new Map([['turn-process', { answerAnchorSeq: null }]]), steps: [{ data: new Map([['assistant-step', assistant]]) }] };
  const html = renderTail(turn, null);
  assert.equal(html.split('data-chat-final-response="true"').length - 1, 1);
  assert.match(html, /Confirm &lt;now&gt;/);
  assert.doesNotMatch(html, /PRIVATE|HIDDEN|data-dsh-goal-wait-action/);
  assistant.blocks.push({ kind: 'tool-call', name: 'read' });
  assert.equal(renderTail(turn, null), '');
});
