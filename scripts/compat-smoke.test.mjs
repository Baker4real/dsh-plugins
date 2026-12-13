import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { readManifest, root } from './compat-matrix.mjs';
import { checkSmoke, checkSmokeSource, smokeFixtures } from './compat-smoke.mjs';

const sdk = createRequire(join(root, 'dsh-compaction-256k/package.json'));
const boot = await import(pathToFileURL(sdk.resolve('@deepseek-ai/dsh-app-boot')));

test('compaction, retro and progress smoke exports load with the target SDK without activation', async () => {
  assert.deepEqual(smokeFixtures.map(row => row.dir).sort(), [
    'dsh-compaction-256k/smoke', 'dsh-compaction-256k/smoke/retro', 'dsh-progress-guard/smoke',
  ]);
  for (const row of smokeFixtures) await checkSmoke(row, readManifest(row.dir), boot);
});

test('a smoke manifest cannot silently drop its tested DSH version', async () => {
  const row = smokeFixtures[0];
  const { engines, ...unpinned } = readManifest(row.dir);
  await assert.rejects(checkSmoke(row, unpinned, boot), /engines\.dsh/);
});

const fresh = 'ctx.agents.create({ sessionId: randomUUID() });';

test('a fresh session remains valid when create options are reordered', () => {
  checkSmokeSource('fixture', 'ctx.agents.create({ meta: { cwd }, sessionId: randomUUID() });');
});

test('removed Host calls fail even alongside a valid fresh Agent', () => {
  for (const [call, problem] of [
    ['ctx.tools.schemas(agent)', /tools\.schemas/],
    ["ctx.tools['schemas'](agent)", /tools\.schemas/],
    ['ctx.agentLoop?.createAgent(ctx, {})', /agentLoop\.createAgent/],
    ['ctx.sessionProjections.snapshot(session)', /sessionProjections\.snapshot/],
  ]) assert.throws(() => checkSmokeSource('fixture', `${fresh} ${call}`), problem);
});

test('smoke checks cannot attach to history or keep a fixed session identifier', () => {
  const syntheticId = [8, 4, 4, 4, 12].map(length => '0'.repeat(length)).join('-');
  for (const source of [
    `${fresh} ctx.agents.get(previous);`,
    `${fresh} ctx.agents['get'](previous);`,
    `${fresh} ctx.agents.resume({ sessionId: previous });`,
    `${fresh} const previous = '${syntheticId}';`,
    "ctx.agents.create({ sessionId: 'saved-session' });",
    'ctx.agents.create({ sessionId: process.env.PREVIOUS });',
  ]) assert.throws(() => checkSmokeSource('fixture', source), /fresh session/);
});
