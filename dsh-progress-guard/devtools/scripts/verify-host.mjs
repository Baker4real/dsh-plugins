import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { Context } from '@deepseek-ai/cordis';
import { Loader } from '@deepseek-ai/cordis-plugin-loader';
import Timer from '@deepseek-ai/cordis-plugin-timer';
import Hmr from '@deepseek-ai/dsh-hmr';
import { SessionDataService } from '@deepseek-ai/dsh-session-data';
import Projections from '@deepseek-ai/dsh-session-projection';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import Tools from '@deepseek-ai/dsh-tools';
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native';
import HostRunner from '@deepseek-ai/dsh-cordis-host-runner';
import * as Devtools from '@local/dsh-devtools';
import { checkProgressRuntime } from '../validation.js';

const agent = { id: 'devtools-test' };
const entry = { id: '@local/dsh-devtools', rev: 'fixture' };
const chat = { id: '@deepseek-ai/dsh-client-ui-chat', rev: 'chat-revision' };
const location = { origin: 'dsh-app://app', pathname: '/' };
let definition;
const registrations = [];
vm.runInNewContext(await readFile(new URL('../client.js', import.meta.url), 'utf8'), {
  window: { location, __ModuleLoader__: { load(value) { definition = value; } } },
  document: { readyState: 'complete' },
});
const client = {
  modules: { manifest: { modules: [entry, chat] }, entries: { state: { getSnapshot: () => ({ syncing: false }) } }, loadCache: new Set([entry.id, chat.id]) },
  layout: { panelInfo: { getSnapshot: () => ({ activePanelId: null }) } },
  sessions: { binding: () => ({}), list: { getSnapshot: () => ({ byId: { [agent.id]: { id: agent.id, retainedBy: { mainView: 1 } } } }) } },
};
const context = {
  get: key => client[key], effect: fn => fn(),
  slots: {
    onEntryError: () => () => {},
    snapshot: () => [{ type: 'slot', name: 'conversation.chat.markdown.fence', occupants: [{ id: `${chat.id}/fence/math`, active: true }] }],
  },
  inject: (_keys, callback) => callback({ effect: fn => fn(), cordisInspect: { register(value) { registrations.push(value); return () => {}; } } }),
};
definition.factory().apply(context);

// Exercise the installed Host registry with the bundle's actual package entry.
const ctx = new Context();
try {
  const directory = new URL('../', import.meta.url);
  new Loader(ctx);
  await ctx.plugin(Timer);
  await ctx.plugin(Hmr, { root: [], base: directory.href });
  for (const plugin of [SessionDataService, Projections, SystemPrompt, Tools, NativeRegistry, HostRunner]) await ctx.plugin(plugin, {});
  const signal = new AbortController().signal;
  const query = (provider, method, input = {}) => ctx.cordisInspect.query('host', provider, method, input, agent, signal);
  const version = await query('Runtime', 'getVersion');
  assert.equal(version.version, '0.4.1-alpha.1');
  ctx.provide('clientModules', { graph: () => ({ rev: 'fixture', entries: [entry, chat] }) });
  const readOnlyRow = { entryId: 'include:fixture', moduleName: 'fixture', enabled: true, fiberPhase: 'active', readOnlyReason: 'unaddressable' };
  const writableRow = { entryId: 'include:local', moduleName: entry.id, enabled: true, fiberPhase: 'active', patchId: 'local' };
  const progress = { entryId: 'include:progress-guard', moduleName: '@local/dsh-progress-guard', enabled: true, fiberPhase: 'active', patchId: 'progress-guard' };
  ctx.provide('pluginManager', { listPlugins: async () => [readOnlyRow, writableRow, progress], listBundles: async () => [] });
  ctx.provide('workingDirectory', { get: () => fileURLToPath(new URL('../../', import.meta.url)) });
  ctx.provide('agents', { list: () => [] });
  await ctx.plugin(Devtools);
  assert.deepEqual(await query('Runtime', 'getVersion'), version);
  assert.equal((await query('LocalRuntime', 'checks')).status, 'not-run');
  const status = await query('LocalRuntime', 'status');
  assert.equal(status.pageTool.available, true);
  assert.equal(status.rows[0].entryId, readOnlyRow.entryId);
  assert.equal(Object.hasOwn(status.rows[0], 'patchId'), false);
  assert.equal(status.rows[1].patchId, writableRow.patchId);
  const inspect = ctx.tools.get('dsh_inspect', agent);
  const page = ctx.tools.get('dsh_page', agent);
  // Simulate the transport, retaining the actual Client handlers and Host validation.
  ctx.cordisInspect.syncClientManifest(structuredClone(registrations.map(row => row.manifest)));
  ctx.on('cordis/inspect-query', async ({ requestId, agentId, provider, method, input }) => {
    const data = await registrations.find(row => row.manifest.id === provider).query(method, input);
    ctx.cordisInspect.resolveClientQuery(agentId, requestId, { ok: true, data: structuredClone(data) });
  });
  const snapshot = await page.execute({ action: 'inspect', url: 'dsh-app://app/', active: true, packageName: entry.id }, { agent, signal });
  assert.equal(snapshot.verification?.passed, true);
  assert.equal(snapshot.verification.moduleLoaded, true);
  const delivery = await checkProgressRuntime(ctx, { agent, signal });
  assert.deepEqual(delivery, { status: 'passed', hostEntry: progress.entryId, registrant: chat.id, revision: chat.rev });
  const catalog = await inspect.execute({}, { agent, signal });
  assert.ok(catalog.providers.some(row => row.platform === 'client' && row.id === 'Runtime' && row.methods.includes('status')));
  const source = await inspect.execute({ action: 'query', provider: 'SourceNav', method: 'resolve', input: { packageName: '@deepseek-ai/dsh-hmr' } }, { agent, signal });
  assert.equal(source.data.version, version.version);
  assert.ok(source.data.targets.some(target => target.path === './lib/index.js' && target.exists));
  const sourceDirectory = fileURLToPath(directory);
  const { data: plan } = await inspect.execute({
    action: 'query', provider: 'Deployment', method: 'preflight',
    input: { packageName: '@local/dsh-devtools', sourceDirectory, installedDirectory: sourceDirectory, summary: true },
  }, { agent, signal });
  assert.equal(plan.files.sameBytes, true);
  assert.equal(plan.management.version, version.version);
  // This fixture statically imports the bundle from the process entry point.
  assert.equal(plan.management.reason, 'host-module');
  assert.equal(plan.requirements.host, 'restart-required');
  assert.equal(plan.requirements.application, 'not-attempted');

  // Abort at the gate boundary. No file is changed and no recursive project check starts.
  async function checkAdmission(name, args, expected, decision = { kind: 'allow' }, host) {
    const caller = { id: 'edit-fixture', session: { header: {} } };
    const exec = { agent: caller, name, arguments: args, signal, host };
    assert.equal(await ctx.waterfall('tools/pre-execute', exec, async () => decision), decision);
    const stop = ctx.serial('agent/turn-stopping', { agent: caller, turn: 1, signal: AbortSignal.abort() });
    if (expected) await assert.rejects(stop, { name: 'AbortError' }, JSON.stringify(args));
    else await stop;
  }
  await checkAdmission('edit', { file_path: 'policy.js' }, true);
  const patch = body => ({ input: `*** Begin Patch\n${body}\n*** End Patch`.replaceAll('\n', '\r\n') });
  for (const body of [
    '*** Add File: tests/new.test.js\n+new',
    '*** Delete File: ./policy.js',
    '*** Update File: policy.js\n@@\n-old\n+new',
    '*** Update File: policy.js\n*** Move to: ../away.txt\n@@\n-old\n+new',
    '*** Update File: ../away.txt\n*** Move to: policy.js\n@@\n-old\n+new',
  ]) await checkAdmission('apply_patch', patch(`*** Add File: ../outside.js\n+first\n${body}`), true);
  await checkAdmission('apply_patch', patch('*** Add File: ../dsh-progress-guard-other/file.js\n+*** Delete File: policy.js'), false);
  await checkAdmission('apply_patch', patch('*** Add File: goal-wait/index.js\n+new'), false);
  await checkAdmission('apply_patch', patch('*** Add File: devtools/tests/new.test.js\n+new'), true);
  await checkAdmission('apply_patch', patch('*** Delete File: policy.js'), false, { kind: 'allow' }, { id: 'remote' });
  await checkAdmission('apply_patch', patch('*** Delete File: policy.js'), false, { kind: 'deny', reason: 'other guard' });
  await checkAdmission('apply_patch', { input: '*** Delete File: policy.js' }, false);
} finally {
  await ctx.fiber.dispose();
}
console.log(JSON.stringify({ status: 'passed', capability: 'Host registration, page inspection, source navigation and read-only HMR planning' }));
