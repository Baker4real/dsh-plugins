import test from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import { registerAgentScopes } from '../agent-scopes.js';
import { createReadingTools } from '../reading-tools.js';

test('reading alone preserves tool admission and deferred context; plugin unload removes its tools in reverse order', async t => {
  const host = new Context(), scope = new Context();
  t.after(() => scope.fiber.dispose());
  t.after(() => host.fiber.dispose());
  const definitions = new Map(), removed = [], deferred = [];
  const agent = { id: 'reading', ctx: scope };
  const original = name => ({ name, parameters: { properties: {} }, output: { schema: {} } });
  const native = new Map(['web_fetch', 'web_search', 'skill'].map(name => [name, original(name)]));
  scope.provide('tools', {
    get: name => definitions.get(name) ?? native.get(name),
    register(tool) {
      definitions.set(tool.name, tool);
      return () => { removed.push(tool.name); definitions.delete(tool.name); };
    },
  });
  const toolSet = {}, signal = new AbortController().signal;
  const context = { role: 'user', content: [{ type: 'text', text: 'tool context' }] };
  host.provide('agents', { list: () => [agent] });
  host.provide('tools', {
    get: (name, owner, set) => name === 'mcp__magpie__call_tool' && owner === agent && set === toolSet,
    async execute(input) {
      assert.equal(input.agent, agent);
      assert.equal(input.toolSet, toolSet);
      assert.equal(input.signal, signal);
      assert.equal(input.maxParallelToolCalls, 1);
      return { results: [{ result: { content: [{ type: 'text', text: 'result' }] } }], additionalContexts: [context] };
    },
  });
  const reading = createReadingTools(host);
  const status = registerAgentScopes(host, reading.install);
  const names = ['web_fetch', 'web_search', 'skill_reload', 'genui_reference'];
  assert.deepEqual(status(agent.id).wrappers, names);
  const search = definitions.get('web_search');
  assert.equal(search.parameters.properties.queries.maxItems, 4);
  const exec = { agent, toolSet, signal, deferContext: message => deferred.push(message) };
  await search.execute({ queries: ['query', ' query '] }, exec);
  assert.deepEqual(deferred, [context]);
  assert.equal(reading.searchHealth().state, 'ready');
  await assert.rejects(search.execute({ queries: ['query'] }, { ...exec, toolSet: {} }), /SEARCH_BACKEND_UNAVAILABLE/);
  assert.equal(reading.searchHealth().state, 'unavailable');
  assert.equal(createReadingTools(host).searchHealth().state, 'untested');
  await host.fiber.dispose();
  assert.deepEqual(removed, names.toReversed());
  assert.deepEqual(status(), { wrappers: [], activeAgents: 0 });
  assert.equal(scope.tools.get('web_search'), native.get('web_search'));
  await scope.fiber.dispose();
  assert.deepEqual(removed, names.toReversed());
});
