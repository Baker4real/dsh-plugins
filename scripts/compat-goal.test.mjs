import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { SessionId } from '@deepseek-ai/dsh-session';
import SessionData from '@deepseek-ai/dsh-session-data-persisted';
import SessionStore from '@deepseek-ai/dsh-session-store';
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native';
import ProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import ToolsService from '@deepseek-ai/dsh-tools';
import { apply } from '../dsh-progress-guard/goal-wait/index-v2.js';
import { SOURCE, waitProjection } from '../dsh-progress-guard/goal-wait/state.js';
import { receiptPath, receiptRoots } from '../dsh-progress-guard/goal-wait/receipt.js';

async function mountProjections(t) {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  await ctx.plugin(SessionData);
  await ctx.plugin(SessionStore);
  await ctx.plugin(ProjectionRegistry);
  return ctx;
}

test('the SDK compiler rejects a malformed wait before any Goal service is consulted', async t => {
  const ctx = await mountProjections(t);
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(ToolsService, {});
  await ctx.plugin(NativeRegistry);
  // Exercise registration and argument validation only. No Goal or AgentLoop is installed here.
  await apply(ctx);
  const schemas = ctx.tools.getAll();
  assert.deepEqual(schemas.map(tool => tool.name).sort(), ['get_goal_wait', 'wait_goal']);
  const wait = schemas.find(tool => tool.name === 'wait_goal');
  assert.deepEqual(wait.parameters.required, ['goal_id', 'revision', 'reason', 'action']);
  await assert.rejects(async () => ctx.tools.get('wait_goal').execute({
    goal_id: 'goal', revision: '1', action: 'Confirm', reason: 'Human only',
  }, {}), { code: 'INVALID_ARGS' });
});

test('goal-wait replays only the completed-turn action; revision changes and forks revoke it', async t => {
  const ctx = await mountProjections(t);
  const registry = ctx.sessionProjections;
  await registry.register(waitProjection);
  const id = SessionId('matrix-goal');
  const goal = { id: 'goal', revision: 4 };
  const record = {
    version: 1, sessionId: id, waitId: '9e64a17a-b38d-4a53-83e7-7c5fb03deb1a', goalRef: goal,
    action: 'Confirm', reason: 'Private reason', replyText: 'done', enteredAt: 1, receipt: null,
    status: 'waiting', resolution: 'none',
  };
  const message = createUserMessage({ source: { kind: SOURCE, record }, content: [{ type: 'text', text: 'Wait' }] });
  const events = [
    { seq: 0, time: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, time: 2, type: 'goal/change', data: { operation: 'create', goal } },
    { seq: 2, time: 3, type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, inserted: [message] } },
    { seq: 3, time: 4, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
  ];
  const replay = async (sessionId, seed) => {
    const data = await ctx.sessionData.create(sessionId, {}, { seed });
    ctx.effect(() => () => data.close());
    return data;
  };
  const notice = data => {
    const snapshot = registry.getProjections(data, ['localGoalWait']);
    assert.equal(snapshot.error, undefined);
    assert.equal(snapshot.meta.localGoalWait.error, false);
    return snapshot.values.localGoalWait;
  };
  assert.equal(notice(await replay(id, events.slice(0, 3))), null);
  const completed = await replay(id, events);
  assert.deepEqual(notice(completed), { turn: 1, action: 'Confirm' });
  assert.equal(notice(await replay(SessionId('fork'), events)), null);
  const restored = ctx.sessions.prepare(completed, { mode: 'restore' });
  await completed.flush();
  ctx.effect(() => ctx.sessions.enter(restored));
  ctx.sessions.announce(restored);
  assert.deepEqual(notice(restored), { turn: 1, action: 'Confirm' });
  restored.append('goal/change', { operation: 'edit', goal: { ...goal, revision: 5 } });
  assert.equal(notice(restored), null);
});

test('goal-wait only accepts receipts inside an explicitly registered directory', () => {
  const roots = receiptRoots(['D:/fixture/receipts']);
  const path = 'D:/fixture/receipts/task.goal-wait.json';
  assert.equal(receiptPath(path, roots), path);
  assert.throws(() => receiptPath(path, []), /outside/);
  assert.throws(() => receiptPath('D:/fixture/receipts/../task.goal-wait.json', roots), /outside/);
});
