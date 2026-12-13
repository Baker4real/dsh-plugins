import test from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline';
import { registerAgentScopes } from '../agent-scopes.js';
import { createReadingTools } from '../reading-tools.js';
import { withInclusions } from './host-services.js';

test('reading alone preserves tool admission and deferred context; plugin unload removes its tools in reverse order', async t => {
  const host = new Context(), scope = new Context();
  t.after(() => scope.fiber.dispose());
  t.after(() => host.fiber.dispose());
  const definitions = new Map(), removed = [], deferred = [];
  const agent = { id: 'reading', ctx: scope };
  const original = name => ({ name, parameters: { properties: {} }, output: { schema: {} } });
  const native = new Map(['web_fetch', 'web_search', 'skill'].map(name => [name, original(name)]));
  const included = withInclusions(name => definitions.get(name) ?? native.get(name));
  scope.provide('tools', {
    get: included.get,
    include(source) {
      const release = included.include(source);
      const names = source.getAll().map(tool => tool.name);
      return () => { removed.push(...names.toReversed()); release(); };
    },
    register(tool) {
      definitions.set(tool.name, tool);
      return () => { removed.push(tool.name); definitions.delete(tool.name); };
    },
  });
  const backend = original('mcp__magpie__call_tool');
  const toolStep = ToolStep.capture({ getAll: () => [backend] }, agent);
  const signal = new AbortController().signal;
  const context = { role: 'user', content: [{ type: 'text', text: 'tool context' }] };
  host.provide('agents', { list: () => [agent] });
  host.provide('tools', {
    get: (name, owner) => name === backend.name && owner === agent ? backend : undefined,
    async execute(input) {
      assert.equal(input.agent, agent);
      assert.equal(input.toolStep, toolStep);
      assert.equal(input.signal, signal);
      assert.equal(input.maxParallelToolCalls, 1);
      return { results: [{ result: { content: [{ type: 'text', text: 'result' }] } }], additionalContexts: [context] };
    },
  });
  const reading = createReadingTools(host);
  const status = registerAgentScopes(host, reading.install);
  const names = ['web_fetch', 'web_search', 'skill_reload', 'genui_reference'];
  assert.deepEqual(status(agent.id).wrappers, names);
  const search = scope.tools.get('web_search', agent);
  assert.equal(search.parameters.properties.queries.maxItems, 4);
  const exec = { agent, toolStep, signal, deferContext: message => deferred.push(message) };
  await search.execute({ queries: ['query', ' query '] }, exec);
  assert.deepEqual(deferred, [context]);
  assert.equal(reading.searchHealth().state, 'ready');
  const otherStep = ToolStep.capture({ getAll: () => [{ ...backend }] }, agent);
  await assert.rejects(search.execute({ queries: ['query'] }, { ...exec, toolStep: otherStep }), /SEARCH_BACKEND_UNAVAILABLE/);
  assert.equal(reading.searchHealth().state, 'unavailable');
  assert.equal(createReadingTools(host).searchHealth().state, 'untested');
  await host.fiber.dispose();
  assert.deepEqual(removed, names.toReversed());
  assert.deepEqual(status(), { wrappers: [], activeAgents: 0 });
  assert.equal(scope.tools.get('web_search'), native.get('web_search'));
  await scope.fiber.dispose();
  assert.deepEqual(removed, names.toReversed());
});
