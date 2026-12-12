import test from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import ToolsService from '@deepseek-ai/dsh-tools';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import { registerToolGuards } from '../tool-guards.js';
import { registerAgentScopes } from '../agent-scopes.js';

test('tool guards alone count only denials and stop enriching glob after a definition change or unload', async t => {
  const host = new Context();
  t.after(() => host.fiber.dispose());
  await host.plugin(SystemPrompt, {});
  await host.plugin(ToolsService, {});
  const scope = new Context();
  t.after(() => scope.fiber.dispose());
  const agent = { id: 'tools', ctx: scope };
  host.provide('agents', { list: () => [agent] });
  let glob = { name: 'glob' };
  scope.provide('tools', { get: name => name === 'glob' ? glob : undefined });
  let guards;
  const plugin = await host.plugin({
    inject: ['tools', 'agents'],
    apply(ctx) {
      guards = registerToolGuards(ctx);
      registerAgentScopes(ctx, guards.install);
      guards.registerHooks();
    },
  });
  const malformed = { name: 'ask_user_question', arguments: { questions: [] } };
  assert.ok(host.tools.checkGuards(malformed));
  assert.equal(host.tools.checkGuards({ name: 'read', arguments: {} }), undefined);
  assert.deepEqual(guards.metrics(), { questionRejections: 1 });
  const exec = { name: 'glob', arguments: { pattern: '.git/config' }, agent };
  const result = { value: { paths: [] }, content: [] };
  const accept = { kind: 'accept' };
  const project = () => host.waterfall('tools/post-execute', exec, result, () => accept);
  assert.match((await project()).content[0].text, /worktree/);
  const original = glob;
  glob = { ...original };
  assert.equal(await project(), accept);
  glob = original;
  await plugin.dispose();
  assert.equal(host.tools.checkGuards(malformed), undefined);
  assert.equal(await project(), accept);
  assert.equal(guards.status(agent).glob, false);
});
