import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import AgentLoop from '@deepseek-ai/dsh-agent-loop';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import LlmRuntime from '@deepseek-ai/dsh-llm';
import * as ManagerTools from '@deepseek-ai/dsh-plugin-manager/tools';
import NodePtcRuntime from '@deepseek-ai/dsh-ptc-runtime-node';
import LocalSandbox from '@deepseek-ai/dsh-sandbox-local';
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy';
import { SessionId } from '@deepseek-ai/dsh-session';
import SessionData from '@deepseek-ai/dsh-session-data-persisted';
import ProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SessionStore from '@deepseek-ai/dsh-session-store';
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native';
import * as PtcRegistry from '@deepseek-ai/dsh-tool-registry-ptc';
import ToolsService from '@deepseek-ai/dsh-tools';
import WorkingDirectory from '@deepseek-ai/dsh-working-directory';
import * as LocalTools from '../plugin-manager-tools.js';

const target = '@local/dsh-compaction-context-meter';
const list = { action: 'list_bundles', limit: 1 };
const compact = { ...list, name: target, summary: true };

async function fixture(t, ptc) {
  assert.ok(process.versions.electron);
  assert.match(import.meta.resolve('@deepseek-ai/dsh-plugin-manager/tools'), /app\.asar\//);
  const ctx = new Context();
  let handle;
  t.after(async () => {
    try { await handle?.dispose(); } finally { await ctx.fiber.dispose(); }
  });
  for (const plugin of [SessionData, SessionStore, ProjectionRegistry, AgentRegistry,
    SystemPrompt, LlmRuntime, ToolsService, LocalFileSystem, WorkingDirectory,
    LocalSubprocess, LocalSandbox, SandboxPolicy]) await ctx.plugin(plugin, {});
  if (ptc) await ctx.plugin(NodePtcRuntime, { executionMode: 'per-call' });
  await ctx.plugin(ptc ? PtcRegistry : NativeRegistry, {});
  await ctx.plugin(AgentLoop, {});
  // Approvals and management are in-memory. No profile, storage or model provider.
  const requests = [];
  ctx.provide('approval', { async request(request) {
    requests.push(request.toolName);
    return 'allowed-once';
  } });
  const writes = [];
  ctx.provide('pluginManager', {
    listBundles: async () => [
      { name: 'other', rows: [{ entryId: 'one', meta: {} }], meta: {}, listedByDefault: true },
      { name: target, version: '1.4.0', enabled: true, rows: [{ entryId: 'two' }, { entryId: 'three' }] },
    ],
    async setBundleEnabled(name, enabled) {
      writes.push([name, enabled]);
      return { application: 'applied' };
    },
  });
  await ctx.plugin(ManagerTools);
  handle = await ctx.agents.create({ sessionId: SessionId(`list-${ptc ? 'ptc' : 'native'}`),
    agentOptions: { provider: 'fixture', model: 'fixture' } });
  const { agent } = handle;
  let sequence = 0;
  async function call(name, args) {
    const code = `
      const emit = value => inspect('fixture=' + JSON.stringify(value));
      try { emit({ value: await tools.${name}(${JSON.stringify(args)}) }); }
      catch (error) { emit({ error: error.message }); }
    `;
    const { results } = await ctx.tools.execute({
      agent, signal: AbortSignal.timeout(15_000),
      calls: [{ type: 'tool-call', id: `call-${++sequence}`, name: ptc ? 'run_code' : name,
        arguments: JSON.stringify(ptc ? { code, description: 'Test the local listing via PTC' } : args) }],
    });
    const { result } = results[0];
    if (!ptc) return result.isError ? { error: result.error.message } : { value: result.value };
    assert.equal(result.isError, false, JSON.stringify(result));
    // run_code appends its own diagnostics after the program's output.
    const output = result.content.map(block => block.text).join('\n');
    const matches = [...output.matchAll(/^fixture=(.+)$/gm)];
    assert.equal(matches.length, 1, output);
    return JSON.parse(matches[0][1]);
  }
  return { ctx, agent, call, writes, requests };
}

for (const ptc of [false, true]) {
  const root = ptc ? 'PTC' : 'Native';
  test(`${root} dispatch filters before paging and preserves the built-in manager`, async t => {
    const { ctx, agent, call, writes, requests } = await fixture(t, ptc);
    const original = await call('plugin_manager', list);
    assert.ifError(original.error);
    assert.deepEqual(JSON.parse(original.value), {
      entries: [{ name: 'other', rows: [{ entryId: 'one' }] }], total: 2, nextOffset: 1,
    });
    const local = ctx.plugin(LocalTools);
    await local;
    assert.deepEqual(ctx.tools.getAll(agent).map(tool => tool.name).sort(),
      ptc ? ['run_code'] : ['plugin_list_compact', 'plugin_manager']);
    const filtered = await call('plugin_list_compact', compact);
    assert.ifError(filtered.error);
    assert.deepEqual(JSON.parse(filtered.value), {
      entries: [{ name: target, version: '1.4.0', enabled: true, rowCount: 2 }], total: 1, nextOffset: null,
    });
    assert.deepEqual(await call('plugin_manager', list), original);
    await local.dispose();
    assert.deepEqual(await call('plugin_manager', list), original);
    assert.deepEqual(writes, []);
    assert.deepEqual(requests, ['plugin_manager', 'plugin_list_compact', 'plugin_manager', 'plugin_manager']);
  });

  test(`${root} refuses local activation when the check fails and still permits recovery`, async t => {
    const { ctx, call, writes } = await fixture(t, ptc);
    let attempts = 0;
    ctx.on('tools/execute', LocalTools.createCheckMiddleware(ctx, async () => {
      attempts++;
      throw new Error('fixture rejected local activation');
    }));
    const rejected = await call('plugin_manager', { action: 'set_bundle', target, enabled: true });
    assert.equal(attempts, 1);
    assert.match(rejected.error, /fixture rejected local activation/);
    assert.deepEqual(writes, []);
    const recovery = await call('plugin_manager', { action: 'set_bundle', target, enabled: false });
    assert.deepEqual(JSON.parse(recovery.value), { application: 'applied' });
    assert.equal(attempts, 1);
    assert.deepEqual(writes, [[target, false]]);
  });
}
