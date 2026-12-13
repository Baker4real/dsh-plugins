import test from 'node:test';
import assert from 'node:assert/strict';
import Agents from '@deepseek-ai/dsh-agent';
import AgentLoop from '@deepseek-ai/dsh-agent-loop';
import LlmRuntime, { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm';
import * as Retry from '@deepseek-ai/dsh-llm-retry';
import { PtcToolRegistry } from '@deepseek-ai/dsh-tool-registry-ptc';
import * as WebTools from '@deepseek-ai/dsh-tool-web';
import { AgentToolRegistry, ToolStep } from '@deepseek-ai/dsh-tools/pipeline';
import * as plugin from '../index.js';
import { hostServices } from './host-services.js';

async function fixture(t, runtime) {
  const ctx = await hostServices(t, { native: !runtime });
  if (runtime) ctx.tools.setRoot(new PtcToolRegistry(ctx, { name: 'run_code', runtime }));
  ctx.provide('workingDirectory', { ensure: async () => process.cwd() });
  ctx.provide('subprocess', { spawn: () => assert.fail('unexpected subprocess') });
  await ctx.plugin(Agents);
  await ctx.plugin(LlmRuntime);
  await ctx.plugin(AgentLoop, {});
  const handle = await ctx.agents.create({ sessionId: 'roots', agentOptions: { provider: 'fixture', model: 'offline' } });
  const { agent } = handle;
  const { session } = agent;
  let inspect;
  ctx.provide('cordisInspect', { register(provider) { inspect = provider; return () => { inspect = undefined; }; } });
  const status = () => inspect.query('status', { sessionId: agent.id });
  let id = 0;
  async function call(name, args, toolStep = ToolStep.capture(ctx.tools, agent)) {
    const calls = [{ type: 'tool-call', id: `call-${++id}`, name, arguments: JSON.stringify(args) }];
    const batch = await ctx.tools.execute({ calls, agent, toolStep, signal: AbortSignal.timeout(5000), log: { turn: 1, step: 1 } });
    return batch.results[0].result;
  }
  return { ctx, agent, session, status, call };
}

test('the official retry plugin alone schedules each eligible failed attempt', async t => {
  const { ctx, agent, session, status } = await fixture(t);
  await ctx.plugin(Retry, {});
  await ctx.plugin(plugin);
  let attempts = 0;
  class Offline extends LlmAdapter {
    async *stream() {
      const code = ['PI_AI_ERROR', 'INVALID_TOOL_ARGUMENTS'][attempts++];
      if (code) {
        yield { type: 'finish', reason: { kind: 'error', failure: { code, message: 'Error reading response: malformed server-sent event JSON.' } } };
        return;
      }
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'text-delta', index: 0, text: 'ok' };
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }
  ctx.llm.registerAdapter(['fixture'], new Offline());
  agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'check' }] }));
  await agent.whenIdle();
  const events = await session.readonlyView().readEvents();
  assert.equal(attempts, 3, JSON.stringify(events.filter(e => e.type === 'turn/end')));
  assert.deepEqual(events.filter(e => e.type === 'llm/retry').map(e => e.data.failure.code), ['TRANSPORT', 'INVALID_TOOL_ARGUMENTS']);
  assert.equal((await status()).metrics.reclassifiedSseErrors, 1);
});

const parameters = { type: 'object', properties: {}, additionalProperties: true };
const output = { schema: { type: 'object', additionalProperties: true }, render: () => [{ type: 'text', text: 'ok' }] };

test('native root routes admitted Exa calls, records paginated sources and releases agent wrappers', async t => {
  const { ctx, agent, session, call, status } = await fixture(t);
  const queries = [];
  ctx.provide('web', {
    fetchReady: async () => true, searchReady: async () => true,
    search: () => assert.fail('unexpected search provider'),
    fetch: async ({ url }) => ({ url, statusCode: 200, truncated: false, body: { kind: 'text', content: '# Intro\n## Result\n' + 'x'.repeat(2500) } }),
  });
  await ctx.plugin(WebTools, {});
  const withdraw = ctx.tools.register({ name: 'mcp__magpie__call_tool', description: 'backend', parameters, output,
    execute: async args => { queries.push(args.arguments.query); return {}; } });
  const mounted = await ctx.plugin(plugin);
  assert.deepEqual((await status()).wrappers, ['web_fetch', 'web_search']);
  session.append('turn/start', { turn: 1 });
  session.append('step/start', { turn: 1, step: 1 });
  const step = ToolStep.capture(ctx.tools, agent);
  const search = await call('web_search', { queries: ['a', 'a ', 'b'] }, step);
  assert.equal(search.isError, false, search.error?.message);
  assert.deepEqual(queries, ['a', 'b']);
  const fetch = await call('web_fetch', { url: 'https://example.org/', section: 'Result', maxCharacters: 1024 });
  assert.equal(fetch.isError, false, fetch.error?.message);
  assert.match(fetch.value.projection, /nextOffset/);
  assert.ok(fetch.value.projection.length <= 1024);
  assert.equal((await status()).sourceCount, 1);
  withdraw();
  const unavailable = await call('web_search', { queries: ['c'] }, step);
  assert.match(unavailable.error.message, /SEARCH_BACKEND_UNAVAILABLE/);
  assert.deepEqual(queries, ['a', 'b']);
  const fresh = await ctx.agents.create({ sessionId: 'fresh', agentOptions: { provider: 'fixture', model: 'offline' } });
  assert.ok(ctx.tools.get('web_fetch', fresh.agent).parameters.properties.section);
  await fresh.dispose();
  assert.equal((await status()).activeAgents, 1);
  await mounted.dispose();
  assert.equal(ctx.tools.get('web_fetch', agent).parameters.properties.section, undefined);
});

for (const initial of [true, false]) {
  test(`official Web tool visibility and execution follow ${initial} → ${!initial} → ${initial}`, async t => {
    const { ctx, agent, session, call, status } = await fixture(t);
    let ready = initial, searches = 0, fetches = 0;
    ctx.provide('web', {
      fetchReady: async () => ready, searchReady: async () => ready,
      search: () => assert.fail('unconfigured search'),
      fetch: async ({ url }) => {
        fetches++;
        return { url, statusCode: 200, truncated: false, body: { kind: 'text', content: 'fixture' } };
      },
    });
    await ctx.plugin(WebTools, {});
    ctx.tools.register({ name: 'mcp__magpie__call_tool', description: 'backend', parameters, output,
      execute: async () => { searches++; return {}; } });
    const mounted = await ctx.plugin(plugin);
    session.append('turn/start', { turn: 1 });
    session.append('step/start', { turn: 1, step: 1 });
    const before = ToolStep.capture(ctx.tools, agent);
    for (const next of [!initial, initial]) {
      ready = next;
      ctx.emit('web/providers-changed');
      await new Promise(resolve => setImmediate(resolve));
      const names = ctx.tools.getAll(agent).map(tool => tool.name);
      for (const name of ['web_search', 'web_fetch']) {
        assert.equal(names.includes(name), ready, name);
        assert.equal((await status()).wrappers.includes(name), ready, name);
      }
      if (ready) {
        assert.ok(ctx.tools.get('web_fetch', agent).parameters.properties.section);
        assert.equal((await call('web_search', { queries: ['ok'] })).value.backend, 'existing-magpie-exa');
        assert.match((await call('web_fetch', { url: 'https://example.org/' })).value.projection, /fixture/);
      } else {
        assert.equal((await call('web_search', { queries: ['blocked'] }, before)).isError, true);
        assert.equal((await call('web_fetch', { url: 'https://example.org/' }, before)).isError, true);
      }
    }
    assert.deepEqual([searches, fetches], [1, 1]);
    await mounted.dispose();
    ready = true;
    ctx.emit('web/providers-changed');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(ctx.tools.get('web_fetch', agent).parameters.properties.section, undefined);
  });
}

test('a search restriction during a batch prevents later queries from being sent', async t => {
  const { ctx, agent, session, call } = await fixture(t);
  ctx.provide('web', { fetchReady: async () => false, searchReady: async () => true });
  await ctx.plugin(WebTools, {});
  const queries = [];
  ctx.tools.register({ name: 'mcp__magpie__call_tool', description: 'backend', parameters, output,
    execute: async args => {
      queries.push(args.arguments.query);
      agent.ctx.tools.restrict({ deny: ['web_search'] });
      return {};
    } });
  await ctx.plugin(plugin);
  session.append('turn/start', { turn: 1 });
  session.append('step/start', { turn: 1, step: 1 });
  const result = await call('web_search', { queries: ['first', 'second'] });
  assert.deepEqual(queries, ['first']);
  assert.equal(result.isError, true);
});

test('latest Web route wins per Agent and a pending check cannot restore an unloaded wrapper', async t => {
  const { ctx, agent } = await fixture(t);
  const waiting = Promise.withResolvers();
  ctx.provide('web', {
    fetchReady: async route => route === 'slow' ? waiting.promise : route === 'fixture',
    searchReady: async route => route === 'search',
  });
  const web = await ctx.plugin(WebTools, {});
  const mounted = await ctx.plugin(plugin);
  const fresh = await ctx.agents.create({ sessionId: 'alternate', agentOptions: { provider: 'search', model: 'offline' } });
  const fetch = owner => ctx.tools.get('web_fetch', owner)?.parameters.properties.section;
  const search = owner => ctx.tools.get('web_search', owner)?.parameters.properties.queries.maxItems;
  assert.ok(fetch(agent));
  assert.equal(search(agent), undefined);
  assert.equal(fetch(fresh.agent), undefined);
  assert.equal(search(fresh.agent), 4);
  agent.model.select({ provider: 'slow', model: 'offline' });
  agent.model.select({ provider: 'search', model: 'offline' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fetch(agent), undefined);
  assert.equal(search(agent), 4);
  agent.model.select({ provider: 'slow', model: 'offline' });
  await mounted.dispose();
  waiting.resolve(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(ctx.tools.get('web_fetch', agent));
  assert.equal(fetch(agent), undefined);
  assert.notEqual(search(fresh.agent), 4);
  await web.dispose();
  assert.equal(ctx.tools.get('web_fetch', agent), undefined);
});

test('a silent registry change is enforced at dispatch and the next real model step captures the current wrapper', async t => {
  const { ctx, agent, status } = await fixture(t);
  const current = new AgentToolRegistry();
  let bodies = 0;
  current.register({ name: 'web_fetch', description: 'fetch', parameters, output, execute: async () => { bodies++; return {}; } });
  current.set(agent, ['web_fetch']);
  ctx.tools.include(current);
  await ctx.plugin(plugin);
  const seen = [];
  class Offline extends LlmAdapter {
    async *stream(request) {
      seen.push(request.tools?.find(t => t.name === 'web_fetch')?.parameters.properties.section?.type);
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'text-delta', index: 0, text: 'ok' };
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }
  ctx.llm.registerAdapter(['fixture'], new Offline());
  const step = ToolStep.capture(ctx.tools, agent);
  current.set(agent, []);
  const batch = await ctx.tools.execute({ agent, signal: AbortSignal.timeout(5000), toolStep: step,
    calls: [{ id: 'stale', type: 'tool-call', name: 'web_fetch', arguments: '{"url":"https://example.org/"}' }] });
  assert.equal(batch.results[0].result.isError, true);
  assert.equal(bodies, 0);
  for (const ready of [false, true, false]) {
    current.set(agent, ready ? ['web_fetch'] : []);
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'check' }] }));
    await agent.whenIdle();
    assert.deepEqual((await status()).wrappers, ready ? ['web_fetch'] : []);
  }
  assert.deepEqual(seen, [undefined, 'string', undefined]);
  current.set(agent, ['web_fetch']);
  const restore = agent.ctx.tools.restrict({ deny: ['web_fetch'] });
  assert.equal(ctx.tools.get('web_fetch', agent), undefined);
  restore();
  assert.ok(ctx.tools.get('web_fetch', agent).parameters.properties.section);
});

test('PTC keeps only run_code direct, guards nested questions and recognizes complete injected skill text', async t => {
  // Replace only the program evaluator. The registry owns the SDK, both dispatches and their log entries.
  const runtime = {
    language: 'typescript', resolve: input => ({ ...input, timeoutMs: 60_000 }), release() {},
    async run({ bindings }) {
      const tools = bindings[0].functions;
      await assert.rejects(tools.ask_user_question({ questions: [] }), /Invalid ask_user_question input/);
      await tools.skill({ name: 'tdd' });
      return { output: [{ type: 'text', text: 'done' }] };
    },
  };
  const { ctx, agent, session, call, status } = await fixture(t, runtime);
  const full = '<skill_content name="tdd">\n<skill_resources>\nBase directory: fixture\n</skill_resources>\n\n<skill_instructions>\nRead it\n</skill_instructions>\n</skill_content>';
  ctx.tools.register({ name: 'skill', description: 'load', parameters,
    output: { ...output, render: () => [{ type: 'text', text: full }] },
    execute: async () => ({ name: 'tdd', provider: 'fixture', content: 'Read it' }) });
  ctx.tools.register({ name: 'ask_user_question', description: 'ask', parameters, output,
    execute: () => assert.fail('invalid question reached the body') });
  await ctx.plugin(plugin);
  assert.deepEqual(ctx.tools.getAll(agent).map(tool => tool.name), ['run_code']);
  session.append('turn/start', { turn: 1 });
  session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: full }] }), { surfaceOp: 'append' });
  session.append('step/start', { turn: 1, step: 1 });
  const result = await call('run_code', { code: 'fixture', description: 'exercise bindings' });
  assert.equal(result.isError, false, result.error?.message);
  const dispatches = (await session.readonlyView().readEvents()).filter(e => e.type === 'tool/ptc-dispatch');
  assert.equal(dispatches.length, 2);
  assert.equal((await status()).metrics.questionRejections, 1);
  assert.match(dispatches[1].data.content[0].text, /already loaded/);
  assert.doesNotMatch(dispatches[1].data.content[0].text, /skill_reload/);
});
