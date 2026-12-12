import test from 'node:test';
import assert from 'node:assert/strict';
import { projectToolSchema } from '@deepseek-ai/dsh-tools';
import { createExaSearchTool, initialSearchHealth, classifySearchError } from '../search.js';
const original = {
  name: 'web_search', description: 'search',
  parameters: {
    type: 'object', required: ['queries'],
    properties: { queries: { type: 'array', items: { type: 'string' }, description: '1–10 search queries; their results are merged.' } },
  },
  output: { schema: { type: 'object' } },
};
const exec = { signal: new AbortController().signal };
test('model-facing search parameters match the batch limits and separate results per distinct query', async () => {
  const calls = [];
  const tool = createExaSearchTool(original, async ({ arguments: { query } }) => {
    calls.push(query);
    return [{ type: 'text', text: `result ${calls.length}` }];
  }, initialSearchHealth());
  const { parameters } = projectToolSchema(tool, true);
  const { queries } = parameters.properties;
  assert.deepEqual(parameters.required, ['queries']);
  assert.match(queries.description, /1–4 nonempty queries.*2000 characters/i);
  assert.match(queries.description, /per distinct query/i);
  assert.doesNotMatch(queries.description, /1–10|merged/i);
  assert.deepEqual([queries.type, queries.minItems, queries.maxItems], ['array', 1, 4]);
  assert.deepEqual([queries.items.type, queries.items.minLength, queries.items.maxLength], ['string', 1, 2000]);
  assert.match(' a ', new RegExp(queries.items.pattern));
  assert.doesNotMatch(' \t', new RegExp(queries.items.pattern));
  assert.match(original.parameters.properties.queries.description, /1–10/);

  const limit = 'x'.repeat(2000);
  const { searches } = await tool.execute({ queries: [' b ', limit, 'b', ' a'] }, exec);
  assert.deepEqual(calls, ['b', limit, 'a']);
  assert.deepEqual(searches.map(({ query, content }) => [query, content]), [['b', 'result 1'], [limit, 'result 2'], ['a', 'result 3']]);
});
test('configured Exa search is executed once, bounded, and reports real readiness', async () => {
  const health = initialSearchHealth();
  const calls = [];
  const tool = createExaSearchTool(original, async (args) => { calls.push(args); return [{ type: 'text', text: 'Title: Example\nURL: https://example.org/\nHighlights:\n' + '字'.repeat(9000) }]; }, health);
  assert.equal(health.state, 'untested');
  const result = await tool.execute({ queries: ['example', 'example'] }, exec);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'exa__web_search_exa');
  assert.ok(result.searches[0].content.length <= 6000);
  assert.equal(result.searches[0].truncated, true);
  assert.equal(health.state, 'ready');
  assert.ok(tool.output.render({}, result)[0].text.includes('external'));
});
test('protocol/auth failure is explicit and never calls another backend', async () => {
  const health = initialSearchHealth();
  let calls = 0;
  const tool = createExaSearchTool(original, async () => { calls++; throw new Error('HTTP 403: This group does not allow /v1/messages dispatch'); }, health);
  await assert.rejects(tool.execute({ queries: ['test'] }, exec), /SEARCH_PROTOCOL_NOT_ALLOWED/);
  assert.equal(calls, 1);
  assert.equal(health.state, 'unavailable');
  assert.equal(health.code, 'SEARCH_PROTOCOL_NOT_ALLOWED');
  assert.ok(!JSON.stringify(health).includes('/v1/messages'));
});
test('invalid query batches fail before network and abort is preserved', async () => {
  let calls = 0;
  const tool = createExaSearchTool(original, async () => { calls++; return []; }, initialSearchHealth());
  for (const queries of [[], [''], [' \t'], ['x', 'x', 'x', 'x', 'x'], ['x', 1], ['x', ' ' + 'y'.repeat(2000)]]) {
    await assert.rejects(tool.execute({ queries }, exec), /1–4 nonempty queries, each at most 2000 characters/);
  }
  const controller = new AbortController(); controller.abort();
  await assert.rejects(tool.execute({ queries: ['x'] }, { signal: controller.signal }));
  assert.equal(calls, 0);
  assert.equal(classifySearchError(new Error('HTTP 401')), 'SEARCH_AUTH_FAILED');
});
