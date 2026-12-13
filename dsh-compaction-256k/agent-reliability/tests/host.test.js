import test from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import { markAgentLoopRequest, BlockAssembler } from '@deepseek-ai/dsh-llm';
import { apply } from '../index.js';
import { initialSources, foldSources } from '../citations.js';
import manifest from '../package.json' with { type: 'json' };
import { withInclusions } from './host-services.js';

function fixture() {
  const hooks = new Map(), scoped = new Map(), effects = [], injections = [], batches = [];
  let state = initialSources(), provider;
  const basic = name => ({ name, description: name, parameters: { type: 'object', properties: {} }, output: { schema: { type: 'object' }, render: (_, value) => [{ type: 'text', text: value.content ?? 'page' }] }, execute: async () => ({ content: '## Core\ntext' }) });
  const originals = new Map(['web_fetch', 'web_search', 'skill', 'mcp__magpie__call_tool'].map(name => [name, basic(name)]));
  const tools = {
    ...withInclusions(name => scoped.get(name) ?? originals.get(name)),
    register: tool => { assert.ok(!scoped.has(tool.name)); scoped.set(tool.name, tool); return () => scoped.delete(tool.name); },
    guard: () => () => {},
    execute: async input => { batches.push(input); return { results: [{ callId: input.calls[0].id, result: { isError: false, value: {}, content: [{ type: 'text', text: 'Title: Example\nURL: https://example.org\nHighlights: observed' }] } }], additionalContexts: [], concluded: false }; },
  };
  const effect = callback => { const cleanup = callback(); const dispose = () => cleanup?.(); effects.push(dispose); return dispose; };
  const agent = { id: 'fixture-agent', session: { id: 'fixture-agent' }, ctx: { tools, effect }, steer: message => { injections.push(message); state = foldSources(state, { type: 'user/message', data: message }); } };
  const ctx = { tools, effect, on: (name, callback) => { hooks.set(name, callback); effects.push(() => hooks.delete(name)); }, agents: { list: () => [agent], get: id => id === agent.id ? agent : undefined }, sessionData: { register: async definition => { definition.stateSchema.parse(state); return { stateOf: () => state }; } }, cordisInspect: { register: value => { provider = value; return () => { provider = undefined; }; } } };
  return { ctx, agent, hooks, tools, originals, injections, batches, dispose: () => effects.reverse().forEach(dispose => dispose()), status: (input = { sessionId: agent.id }) => provider.query('status', input) };
}
async function* response(text, kind = 'stop') { yield { type: 'block-start', index: 0, blockType: 'text' }; yield { type: 'text-delta', index: 0, text }; yield { type: 'block-end', index: 0, block: { type: 'text', text } }; yield { type: 'finish', reason: { kind } }; }

test('a failed second agent registration rolls back both scopes without disposing either agent', async t => {
  const first = fixture(), second = fixture();
  const host = new Context();
  const firstScope = new Context(), secondScope = new Context();
  t.after(async () => {
    await host.fiber.dispose();
    await firstScope.fiber.dispose();
    await secondScope.fiber.dispose();
  });
  first.agent.ctx.effect = firstScope.effect.bind(firstScope);
  second.agent.ctx.effect = secondScope.effect.bind(secondScope);
  second.agent.id = 'second';
  const register = second.tools.register;
  second.tools.register = tool => {
    if (tool.name === 'genui_reference') throw new Error('duplicate reference');
    return register(tool);
  };
  const ctx = { ...first.ctx, effect: host.effect.bind(host), on: host.on.bind(host), agents: { list: () => [first.agent, second.agent] } };
  await assert.rejects(apply(ctx), /duplicate reference/);
  await host.fiber.dispose();
  for (const f of [second, first]) {
    assert.equal(f.tools.get('skill_reload'), undefined);
    assert.equal(f.tools.get('web_search'), f.originals.get('web_search'));
    assert.equal(f.tools.get('web_fetch'), f.originals.get('web_fetch'));
  }
});

test('existing and new agents share ordered registration, not mutable Inspect snapshots or lifetimes', async () => {
  const f = fixture(), fresh = fixture();
  const agents = new Map([[f.agent.id, f.agent]]);
  f.ctx.agents.get = id => agents.get(id);
  f.originals.set('glob', { name: 'glob' });
  const order = [];
  const { on, sessionData, cordisInspect } = f.ctx;
  const projection = sessionData.register, inspect = cordisInspect.register;
  sessionData.register = async definition => {
    assert.equal(definition.stateVersion, 1);
    const handle = await projection(definition);
    order.push(definition.key);
    return handle;
  };
  f.tools.guard = guard => { order.push('guard'); return () => {}; };
  f.ctx.on = (name, callback) => { order.push(name); on(name, callback); };
  const register = f.tools.register;
  f.tools.register = tool => { order.push(tool.name); return register(tool); };
  const include = f.tools.include;
  f.tools.include = registry => { order.push(...registry.getAll().map(tool => tool.name)); return include(registry); };
  cordisInspect.register = provider => { order.push(provider.manifest.id); return inspect(provider); };
  await apply(f.ctx);
  const names = ['web_fetch', 'web_search', 'skill_reload', 'genui_reference'];
  assert.deepEqual(order, ['agentReliabilitySources', 'guard', 'agent/created', ...names,
    'web/providers-changed', 'credentials/reference-updated', 'credentials/record-updated', 'session/event', 'tools/change',
    'tools/execute', 'tools/post-execute', 'llm/stream', 'AgentReliability']);
  const status = await f.status();
  assert.equal(status.version, manifest.version);
  assert.deepEqual(status.wrappers, [...names, 'glob']);
  assert.deepEqual(status.toolGuards, { glob: true, validate_dsh_ui: false });
  assert.equal(status.sourceCount, 0);
  assert.deepEqual(status.metrics, { checkedStreams: 0, blockedCitations: 0, repairRequests: 0, reclassifiedSseErrors: 0, questionRejections: 0 });
  status.wrappers.length = 0;
  status.metrics.questionRejections++;
  status.search.state = 'ready';
  assert.deepEqual((await f.status()).wrappers, [...names, 'glob']);
  assert.equal((await f.status()).metrics.questionRejections, 0);
  assert.equal((await f.status()).search.state, 'untested');
  f.originals.set('glob', { name: 'glob', replacement: true });
  assert.equal((await f.status()).toolGuards.glob, false);

  fresh.agent.id = 'fresh';
  agents.set('fresh', fresh.agent);
  fresh.originals.delete('web_fetch');
  for (const agent of [f.agent, fresh.agent, fresh.agent]) f.hooks.get('agent/created')({ agent });
  assert.deepEqual((await f.status({ sessionId: 'fresh' })).wrappers, names.slice(1));
  assert.equal((await f.status({})).activeAgents, 2);
  assert.deepEqual((await f.status({})).wrappers, [...names, 'glob']);
  fresh.dispose();
  agents.delete('fresh');
  const disposed = await f.status({ sessionId: 'fresh' });
  assert.equal(disposed.activeAgents, 1);
  assert.deepEqual(disposed.wrappers, []);
  assert.equal(disposed.toolGuards, null);
  assert.equal(disposed.sourceCount, null);
  assert.equal(fresh.tools.get('web_search'), fresh.originals.get('web_search'));
  assert.notEqual(f.tools.get('web_search'), f.originals.get('web_search'));
  f.dispose();
  assert.equal(f.tools.get('web_search'), f.originals.get('web_search'));
  assert.equal(f.hooks.size, 0);
});

test('host hooks intercept actual loop-request identity and request one logged repair per turn', async () => {
  const f = fixture(); await apply(f.ctx);
  const text = 'Claim\uE200cite\uE202turnInvented\uE201';
  const request = markAgentLoopRequest({ provider: 'fixture', model: 'fixture', messages: [], sessionId: f.agent.id, signal: new AbortController().signal });
  const assembler = new BlockAssembler();
  for await (const chunk of f.hooks.get('llm/stream')(request, () => response(text))) assembler.push(chunk);
  assert.ok(JSON.stringify(assembler.blocks()).includes('引用未验证'));
  assert.ok(!JSON.stringify(assembler.blocks()).includes('turnInvented'));
  assert.equal(f.injections.length, 1);
  assert.equal(f.injections[0].source.kind, 'citation-source-guard');
  for await (const _chunk of f.hooks.get('llm/stream')(request, () => response(text))) { /* drain */ }
  assert.equal(f.injections.length, 1);
  const status = await f.status();
  assert.equal(status.metrics.checkedStreams, 2);
  assert.deepEqual(new Set(status.wrappers), new Set(['web_fetch', 'genui_reference', 'skill_reload', 'web_search']));
  f.dispose();
  assert.equal(f.tools.get('skill'), f.originals.get('skill'));
  assert.equal(f.tools.get('skill_reload'), undefined);
  assert.equal(f.tools.get('genui_reference'), undefined);
});

test('native skill loading stays intact, including GenUI, with a separate section reader', async () => {
  const f = fixture(); await apply(f.ctx);
  assert.equal(f.tools.get('skill'), f.originals.get('skill'));
  const raw = { name: 'genui', provider: 'fixture', content: 'original full document' };
  const other = { name: 'tdd', provider: 'fixture', content: 'untouched' };
  const decision = { kind: 'accept' };
  assert.equal(await f.hooks.get('tools/post-execute')({ name: 'skill', arguments: { name: 'genui' } }, { isError: false, value: raw }, async () => decision), decision);
  assert.equal(await f.hooks.get('tools/post-execute')({ name: 'skill', arguments: { name: 'tdd' } }, { isError: false, value: other }, async () => decision), decision);
  assert.equal(f.tools.get('genui_reference').parameters.properties.section.type, 'string');
  f.dispose();
});

test('failed attempts do not request repairs or consume a successful retry repair', async () => {
  const f = fixture(); await apply(f.ctx);
  const bad = 'Claim\uE200cite\uE202turnInvented\uE201';
  const request = markAgentLoopRequest({ provider: 'fixture', model: 'fixture', messages: [], sessionId: f.agent.id, signal: new AbortController().signal });
  for (const kind of ['error', 'aborted']) {
    for await (const _chunk of f.hooks.get('llm/stream')(request, () => response(bad, kind))) { /* drain failed attempt */ }
    assert.equal(f.injections.length, 0);
  }
  for await (const _chunk of f.hooks.get('llm/stream')(request, () => response('clean retry'))) { /* drain */ }
  assert.equal(f.injections.length, 0);
  for await (const _chunk of f.hooks.get('llm/stream')(request, () => response(bad))) { /* drain */ }
  assert.equal(f.injections.length, 1);
  f.dispose();
});

test('auxiliary LLM calls pass through and Exa uses the authorized tool executor with cancellation', async () => {
  const f = fixture(); await apply(f.ctx);
  const text = 'literal\uE200cite\uE202turnOutsideLoop\uE201';
  const chunks = [];
  for await (const chunk of f.hooks.get('llm/stream')({ sessionId: f.agent.id }, () => response(text))) chunks.push(chunk);
  assert.equal(chunks.find(c => c.type === 'block-end').block.text, text);
  assert.equal(f.injections.length, 0);
  const signal = new AbortController().signal;
  const result = await f.tools.get('web_search').execute({ queries: ['example'] }, { agent: f.agent, signal, deferContext: () => {} });
  assert.equal(result.backend, 'existing-magpie-exa');
  assert.equal(f.batches.length, 1);
  assert.equal(f.batches[0].signal, signal);
  assert.equal(f.batches[0].calls[0].name, 'mcp__magpie__call_tool');
  assert.equal(JSON.parse(f.batches[0].calls[0].arguments).name, 'exa__web_search_exa');
  assert.equal((await f.status()).search.state, 'ready');
  f.dispose();
});
