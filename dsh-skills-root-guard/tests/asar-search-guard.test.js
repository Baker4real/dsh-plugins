import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../index.js';

function preExecuteHandler(cwd = 'D:/agents/projects/misc', config, providers) {
  let handler;
  const ctx = {
    workingDirectory: { get: () => cwd },
    get: name => name === 'cordisInspect' && providers ? { list: () => providers } : undefined,
    on(event, callback) {
      assert.equal(event, 'tools/pre-execute');
      handler = callback;
    },
  };
  apply(ctx, config);
  return handler;
}

test('denies ASAR searches and suggests only available Host providers plus the official read route', async () => {
  const providers = [{ platform: 'client', id: 'SourceNav' }];
  const handler = preExecuteHandler(undefined, undefined, providers);
  const search = () => handler({ name: 'glob', arguments: { path: 'D:/tmp/app.asar/dsh' } }, async () => ({ kind: 'allow' }));
  const fallback = await search();
  assert.equal(fallback.kind, 'deny');
  assert.match(fallback.reason, /read/);
  assert.match(fallback.reason, /DSH_NODE_EXECUTABLE/);
  assert.doesNotMatch(fallback.reason, /SourceNav|Source\.searchFile/);
  providers.push({ platform: 'host', id: 'SourceNav' });
  assert.match((await search()).reason, /SourceNav/);
  assert.doesNotMatch((await search()).reason, /Source\.searchFile/);
});

test('denies native grep below app.asar and names the supported source readers', async () => {
  const handler = preExecuteHandler(undefined, undefined, [{ platform: 'host', id: 'SourceNav' }, { platform: 'host', id: 'Source' }]);
  const decision = await handler({
    name: 'grep',
    arguments: {
      path: 'D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness/resources/app.asar/dsh',
      pattern: 'data-row-key',
    },
  }, async () => ({ kind: 'allow' }));

  assert.equal(decision.kind, 'deny');
  assert.match(decision.reason, /SourceNav/);
  assert.match(decision.reason, /Source\.searchFile/);
});

test('denies relative glob paths when the session cwd is inside app.asar', async () => {
  const handler = preExecuteHandler('D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness/resources/app.asar/dsh');
  const decision = await handler({
    name: 'glob',
    agent: { session: 'session-test' },
    arguments: { path: '.', pattern: 'packages/*.js' },
  }, async () => ({ kind: 'allow' }));

  assert.equal(decision.kind, 'deny');
});

test('denies an omitted search path when the session cwd is inside app.asar', async () => {
  const handler = preExecuteHandler('D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness/resources/app.asar/dsh');
  const decision = await handler({
    name: 'grep',
    agent: { session: 'session-test' },
    arguments: { pattern: 'SourceNav' },
  }, async () => ({ kind: 'allow' }));

  assert.equal(decision.kind, 'deny');
});

test('allows native search in ordinary source directories', async () => {
  const handler = preExecuteHandler();
  const decision = await handler({
    name: 'grep',
    arguments: { path: 'D:/agents/projects/dsh-plugins', pattern: 'SourceNav' },
  }, async () => ({ kind: 'allow' }));

  assert.equal(decision.kind, 'allow');
});

test('denies direct skills-root writes and points to the PowerShell guarded entry', async () => {
  const handler = preExecuteHandler();
  const decision = await handler({
    name: 'write',
    arguments: {
      file_path: 'D:/agents/skills-manager/skills/example/SKILL.md',
      content: 'candidate',
    },
  }, async () => ({ kind: 'allow' }));

  assert.equal(decision.kind, 'deny');
  assert.match(decision.reason, /D:\\Codex\\\.codex\\scripts\\install-skill-guarded\.ps1/);
  assert.doesNotMatch(decision.reason, /install-skill-guarded\.cmd/);
});

test('does not replace a downstream denial', async () => {
  const handler = preExecuteHandler();
  const downstream = { kind: 'deny', reason: 'existing policy' };
  const decision = await handler({
    name: 'grep',
    arguments: { path: 'D:/tmp/app.asar/dsh', pattern: 'token' },
  }, async () => downstream);

  assert.equal(decision, downstream);
});

test('uses the configured root and guarded entry for relative edits on this instance only', async () => {
  const config = { skillsRoot: 'D:/fixture/Skills/', guardedEntry: 'D:/fixture/tools/install.ps1' };
  const cwd = 'D:/fixture/work';
  const handler = preExecuteHandler(cwd, config);
  const edit = {
    name: 'edit', agent: { session: 'fixture' },
    arguments: { file_path: '../skills/demo/SKILL.md' },
  };
  const allow = async () => ({ kind: 'allow' });
  const decision = await handler(edit, allow);
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.reason.includes(config.skillsRoot));
  assert.ok(decision.reason.includes(config.guardedEntry));
  assert.equal((await preExecuteHandler(cwd)(edit, allow)).kind, 'allow');
  assert.equal((await handler({ name: 'write', arguments: { file_path: 'D:/fixture/skills-next/new.md' } }, allow)).kind, 'allow');
});

test('each path defaults independently, including empty and relative settings', async () => {
  const defaultRoot = 'D:\\agents\\skills-manager\\skills';
  const defaultEntry = 'D:\\Codex\\.codex\\scripts\\install-skill-guarded.ps1';
  const skillsRoot = 'D:/fixture/active';
  const guardedEntry = 'D:/fixture/tools/install.ps1';
  for (const [config, root, entry] of [
    [{ skillsRoot }, skillsRoot, defaultEntry],
    [{ guardedEntry }, defaultRoot, guardedEntry],
    [{ skillsRoot: 'relative', guardedEntry: '  ' }, defaultRoot, defaultEntry],
  ]) {
    const handler = preExecuteHandler(undefined, config);
    const decision = await handler({ name: 'write', arguments: { file_path: root } }, async () => ({ kind: 'allow' }));
    assert.equal(decision.kind, 'deny');
    assert.ok(decision.reason.includes(root));
    assert.ok(decision.reason.includes(entry));
  }
});

test('preserves downstream approval, denial and cancellation for configured skills writes', async () => {
  const skillsRoot = 'D:/fixture/active';
  const handler = preExecuteHandler(undefined, { skillsRoot });
  const write = { name: 'write', arguments: { file_path: `${skillsRoot}/demo/SKILL.md` } };
  for (const decision of [{ kind: 'ask', reason: 'review' }, { kind: 'deny', reason: 'existing policy' }, { kind: 'cancel' }]) {
    assert.equal(await handler(write, async () => decision), decision);
  }
});
