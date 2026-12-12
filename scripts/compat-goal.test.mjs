import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import SessionStore, { Session, SessionId } from '@deepseek-ai/dsh-session';
import ProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import ToolsService from '@deepseek-ai/dsh-tools';
import { apply } from '../dsh-progress-guard/goal-wait/index-v2.js';
import { SOURCE, waitProjection } from '../dsh-progress-guard/goal-wait/state.js';
import { receiptPath, receiptRoots } from '../dsh-progress-guard/goal-wait/receipt.js';

test('the SDK compiler rejects a malformed wait before any Goal service is consulted', async t => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  await ctx.plugin(SessionStore);
  await ctx.plugin(ProjectionRegistry);
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(ToolsService, {});
  // Exercise registration and argument validation only. No Goal or AgentLoop is installed here.
  await apply(ctx);
  const schemas = ctx.tools.schemas();
  assert.deepEqual(schemas.map(tool => tool.name).sort(), ['get_goal_wait', 'wait_goal']);
  const wait = schemas.find(tool => tool.name === 'wait_goal');
  assert.deepEqual(wait.parameters.required, ['goal_id', 'revision', 'reason', 'action']);
  await assert.rejects(async () => ctx.tools.get('wait_goal').execute({
    goal_id: 'goal', revision: '1', action: 'Confirm', reason: 'Human only',
  }, {}), { code: 'INVALID_ARGS' });
});

test('goal-wait replays only the completed-turn action; revision changes and forks revoke it', async t => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  await ctx.plugin(SessionStore);
  await ctx.plugin(ProjectionRegistry);
  const registry = ctx.sessionProjections;
  await registry.register(waitProjection);
  const session = new Session(SessionId('matrix-goal'));
  const goal = { id: 'goal', revision: 4 };
  const record = {
    version: 1, sessionId: session.id, waitId: '9e64a17a-b38d-4a53-83e7-7c5fb03deb1a', goalRef: goal,
    action: 'Confirm', reason: 'Private reason', replyText: 'done', enteredAt: 1, receipt: null,
    status: 'waiting', resolution: 'none',
  };
  const message = createUserMessage({ source: { kind: SOURCE, record }, content: [{ type: 'text', text: 'Wait' }] });
  const events = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'goal/change', data: { operation: 'create', goal } },
    { seq: 2, type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, inserted: [message] } },
    { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ];
  const replay = (header, log) => registry.restore({}, log, 0, header, 0);
  const notice = replayed => replayed.snapshot.values.localGoalWait;
  assert.equal(notice(replay(session.header, events.slice(0, 3))), null);
  const completed = replay(session.header, events);
  assert.deepEqual(notice(completed), { turn: 1, action: 'Confirm' });
  assert.equal(notice(replay(new Session(SessionId('fork')).header, events)), null);
  const changed = { seq: 4, type: 'goal/change', data: { operation: 'edit', goal: { ...goal, revision: 5 } } };
  assert.equal(notice(registry.restore(completed.checkpoint, [changed], 4, session.header, 0)), null);
});

test('goal-wait only accepts receipts inside an explicitly registered directory', () => {
  const roots = receiptRoots(['D:/fixture/receipts']);
  const path = 'D:/fixture/receipts/task.goal-wait.json';
  assert.equal(receiptPath(path, roots), path);
  assert.throws(() => receiptPath(path, []), /outside/);
  assert.throws(() => receiptPath('D:/fixture/receipts/../task.goal-wait.json', roots), /outside/);
});
