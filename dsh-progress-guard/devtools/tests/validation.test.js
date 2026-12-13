import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ProjectValidationGate, checkProgressRuntime, deliveryOwner } from '../validation.js';
import { apply } from '../index.js';

// Registries expose only list(): DSH 0.2.2-rc.2 has no roots() or isOwnedBy(), so calling either would throw here.
const liveAgent = (id, header = {}) => ({ id, session: { id, header } });

test('whole-bundle enable follows the same validation path as progress plugin enable', async t => {
  if (!process.resourcesPath) {
    process.resourcesPath = process.cwd();
    t.after(() => { delete process.resourcesPath; });
  }
  const target = '@local/dsh-progress-guard';
  const handlers = new Map();
  apply({
    on: (name, handler) => handlers.set(name, handler),
    effect: start => { const dispose = start(); if (dispose) t.after(dispose); },
    inject() {},
    cordisInspect: { register() {} },
    pluginManager: { listPlugins: async () => [{ moduleName: target, entryId: 'include:progress-guard' }] },
  });
  // Stop at validation admission, before the checker could run a process or write a report.
  const signal = AbortSignal.abort();
  const allow = { kind: 'allow' }, deny = { kind: 'deny', reason: 'another guard' };
  const check = (args, decision = allow) => handlers.get('tools/pre-execute')({
    name: 'plugin_manager', arguments: { action: 'set_bundle', target, ...args }, signal,
  }, async () => decision);
  await assert.rejects(check({ action: 'set_plugin', target: 'include:progress-guard', enabled: true }), { name: 'AbortError' });
  await assert.rejects(check({ enabled: true }), { name: 'AbortError' });
  await assert.rejects(check({}), { name: 'AbortError' });
  assert.equal(await check({ enabled: false }), allow);
  assert.equal(await check({ target: `${target}-other`, enabled: true }), allow);
  assert.equal(await check({ enabled: true }, deny), deny);
  const project = fileURLToPath(new URL('../../', import.meta.url));
  for (const spec of [project, `link:${project}`, ` file:${project} `, ` ${project} `, ` ${target} `]) {
    await assert.rejects(check({ action: 'install_bundle', target: spec }), { name: 'AbortError' });
  }
  for (const spec of ['file:..', 'link:../', `link:${project}devtools`, `file:${project}../dsh-progress-guard-other`]) {
    assert.equal(await check({ action: 'install_bundle', target: spec }), allow);
  }
});

test('a nested subagent attributes delivery to its live top-level creator, while a reviewer incurs no separate gate', () => {
  const root = liveAgent('root');
  const child = liveAgent('child', { origin: 'subagent', parentSession: 'root' });
  const nested = liveAgent('nested', { origin: 'subagent', parentSession: 'child' });
  const registry = { list: () => [root, child, nested] };
  assert.equal(deliveryOwner(registry, nested), root);
  assert.equal(deliveryOwner(registry, root), root);
});

test('an ordinary fork owns its delivery, and a subagent whose creator is gone keeps it', () => {
  const root = liveAgent('root');
  const fork = liveAgent('fork', { parentSession: 'root' });
  const orphan = liveAgent('orphan', { origin: 'subagent', parentSession: 'gone' });
  const registry = { list: () => [root, fork, orphan] };
  assert.equal(deliveryOwner(registry, fork), fork);
  assert.equal(deliveryOwner(registry, orphan), orphan);
});

test('unchanged sources reuse a passed CLI result but still recheck the live Client', async () => {
  let source = 'a', runs = 0, clients = 0;
  const gate = new ProjectValidationGate({ fingerprint: async () => source, run: async () => { runs++; return { status: 'passed', checks: [{ name: 'host-tests', status: 'passed' }] }; }, client: async () => { clients++; return { status: 'passed' }; } });
  const agent = {};
  assert.equal((await gate.verify({ agent, reason: 'turn-stopping' })).status, 'passed');
  await gate.verify({ agent, reason: 'turn-stopping' });
  assert.equal(runs, 1);
  assert.equal(clients, 2);
  source = 'b';
  await gate.verify({ agent, reason: 'install' });
  assert.equal(runs, 2);
});

test('failed checks and sources changed during a check cannot be cached as delivery success', async () => {
  let source = 'a';
  const failed = new ProjectValidationGate({ fingerprint: async () => source, run: async () => ({ status: 'failed', checks: [] }), client: async () => ({ status: 'passed' }) });
  assert.equal((await failed.verify({ agent: {}, reason: 'install' })).status, 'failed');
  const raced = new ProjectValidationGate({ fingerprint: async () => source, run: async () => { source = 'b'; return { status: 'passed', checks: [] }; }, client: async () => ({ status: 'passed' }) });
  assert.equal((await raced.verify({ agent: {}, reason: 'install' })).failure, 'SOURCE_CHANGED');
});

test('a broken Client blocks a new delivery even when the CLI result is cached', async () => {
  let broken = false;
  const gate = new ProjectValidationGate({ fingerprint: async () => 'a', run: async () => ({ status: 'passed', checks: [] }), client: async () => ({ status: broken ? 'failed' : 'passed', code: 'CLIENT_NOT_ACTIVE' }) });
  await gate.verify({ agent: {}, reason: 'install' });
  broken = true;
  assert.equal((await gate.verify({ agent: {}, reason: 'turn-stopping' })).failure, 'CLIENT_NOT_ACTIVE');
});

test('delivery rechecks the Host-only progress guard and official chat even with a cached CLI result', async () => {
  const agent = liveAgent('main');
  const chat = '@deepseek-ai/dsh-client-ui-chat';
  const progress = { entryId: 'include:progress-guard', moduleName: '@local/dsh-progress-guard', enabled: true, fiberPhase: 'active' };
  const actual = { moduleSystem: 'available', syncing: false, failures: [], slotErrors: [], registrations: [{ active: true }], entries: [{ id: chat, rev: 'current' }] };
  const rendered = { renderErrors: [] };
  const ctx = {
    pluginManager: { listPlugins: async () => [progress] },
    clientModules: { graph: () => ({ entries: [{ id: chat, rev: 'current' }] }) },
    cordisInspect: {
      list: () => [{ platform: 'client', id: 'Runtime' }],
      async query(platform, provider, method, input) {
        assert.deepEqual([platform, provider, method], ['client', 'Runtime', 'status']);
        if (input.packageName === chat) return actual;
        assert.deepEqual(input, { sessionId: agent.id });
        return rendered;
      },
    },
  };
  const gate = new ProjectValidationGate({
    fingerprint: async () => 'stable', run: async () => ({ status: 'passed', checks: [] }),
    client: input => checkProgressRuntime(ctx, input),
  });
  const verify = () => gate.verify({ agent, reason: 'turn-stopping' });
  const first = await verify();
  assert.equal(first.status, 'passed', first.failure);
  assert.equal(first.client.registrant, chat);
  assert.equal(first.client.hostEntry, progress.entryId);
  progress.fiberPhase = 'failed';
  assert.equal((await verify()).failure, 'HOST_NOT_ACTIVE');
  progress.fiberPhase = 'active';
  actual.entries[0].rev = 'stale';
  assert.equal((await verify()).failure, 'CLIENT_GENERATION_MISMATCH');
  actual.entries[0].rev = 'current';
  actual.slotErrors.push({});
  assert.equal((await verify()).failure, 'CLIENT_MODULE_FAILURE');
  actual.slotErrors.length = 0;
  rendered.renderErrors.push({});
  assert.equal((await verify()).failure, 'CLIENT_RENDER_FAILURE');
  rendered.renderErrors.length = 0;
  actual.registrations.length = 0;
  assert.equal((await verify()).failure, 'CLIENT_NOT_ACTIVE');
});
