import test from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import { markAgentLoopRequest } from '@deepseek-ai/dsh-llm';
import { registerSources } from '../stream-guards.js';

test('streams alone suppress pending repairs once per agent and defer to committed source state on resume', async t => {
  const host = new Context();
  t.after(() => host.fiber.dispose());
  const repairs = [];
  const makeAgent = () => ({ id: 'same-id', session: {}, steer: message => repairs.push(message) });
  let agent = makeAgent(), state;
  host.provide('agents', { get: () => agent });
  host.provide('sessionProjections', { register: async definition => {
    state = definition.init();
    return { stateOf: () => state };
  } });
  const sources = await registerSources(host);
  sources.registerStream();
  const text = 'Claim\uE200cite\uE202unknown\uE201';
  const request = markAgentLoopRequest({ sessionId: agent.id, provider: 'fixture', model: 'fixture', messages: [] });
  async function* response() {
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text };
    yield { type: 'block-end', index: 0, block: { type: 'text', text } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
  const run = () => Array.fromAsync(host.waterfall('llm/stream', request, response));
  await Promise.all([run(), run()]);
  assert.equal(repairs.length, 1);
  agent = makeAgent();
  await run();
  assert.equal(repairs.length, 2);
  agent = makeAgent();
  state = { ...state, repairRequested: true };
  await run();
  assert.equal(repairs.length, 2);
  assert.equal(sources.metrics().checkedStreams, 4);
  assert.equal(sources.metrics().repairRequests, 2);
  assert.equal(sources.metrics().reclassifiedSseErrors, 0);
  assert.ok(sources.metrics().blockedCitations >= 4);
  await host.fiber.dispose();
  assert.equal((await run())[1].text, text);
  assert.equal(sources.metrics().checkedStreams, 4);
});
