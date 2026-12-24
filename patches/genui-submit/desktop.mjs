import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (!process.versions.electron) {
  const { DSH_DESKTOP_EXE, DSH_NODE_EXECUTABLE, ...env } = process.env;
  const exe = DSH_DESKTOP_EXE || DSH_NODE_EXECUTABLE;
  assert.ok(exe, 'Set DSH_DESKTOP_EXE to the installed DeepSeek Harness executable');
  const run = spawnSync(exe, ['--expose-internals', fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', timeout: 60000, windowsHide: true,
  });
  if (run.error) throw run.error;
  process.exit(run.status ?? 1);
}

const resources = process.env.DSH_DESKTOP_RESOURCES || join(dirname(process.execPath), 'resources');
const sdk = createRequire(join(resources, 'app.asar/dsh/package.json'));
const { Context } = sdk('@deepseek-ai/cordis');
const load = name => sdk(`@deepseek-ai/dsh-${name}`);
const upstream = realpathSync(resolve(import.meta.dirname, 'node_modules/@changfenhuang/dsh-genui'));
const candidate = realpathSync(resolve(process.argv[2]));
const entry = dir => pathToFileURL(join(dir, 'lib/index.js')).href;
const plugins = new Set([entry(candidate), entry(upstream)]);
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('@deepseek-ai/') && plugins.has(context.parentURL)) {
      return { url: pathToFileURL(sdk.resolve(name)).href, shortCircuit: true };
    }
    return next(name, context);
  },
});

// Capture only the optional native bridge. Session storage, records and plugin lifecycle are Desktop's.
async function checkNativePanel() {
  const ctx = new Context();
  let panel, actions;
  try {
    for (const service of ['session-data-persisted', 'session-store', 'session-projection', 'system-prompt']) {
      await ctx.plugin(load(service).default, {});
    }
    ctx.provide('dshGo', {
      panel(id, value) { assert.equal(id, 'genui'); panel = value; return () => { panel = undefined; }; },
      on(id, value) { assert.equal(id, 'genui'); actions = value; return () => { actions = undefined; }; },
    });
    await ctx.plugin(await import(entry(candidate)), {});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(panel?.view({}, { locale: 'en' }).text, 'Open GenUI from a loaded conversation.');
    assert.equal(typeof actions, 'function');
  } finally {
    await ctx.fiber.dispose();
  }
  assert.equal(panel, undefined);
  assert.equal(actions, undefined);
  console.log('PASS: native GenUI panel and actions register and dispose with the Desktop session store');
}

const hash = data => createHash('sha256').update(data).digest('hex');
const raw = readFileSync(join(upstream, 'SKILL.md'), 'utf8');
const instructions = raw.slice(raw.indexOf('\n---\n', 4) + 5);
const spec = { items: [{ type: 'text', content: 'GenUI test' }] };

async function exercise(dir, config) {
  const ctx = new Context();
  let handle;
  try {
    // No persistence backend or filesystem skill provider: only the in-memory test Agent and GenUI.
    for (const service of ['session-data-persisted', 'session-store', 'session-projection', 'agent',
      'system-prompt', 'llm', 'tools', 'tool-registry-native', 'fs-local', 'working-directory', 'skill', 'tool-skill', 'agent-loop']) {
      const module = load(service);
      await ctx.plugin(module.default ?? module, {});
    }
    await ctx.plugin(await import(entry(dir)), config);
    const { LlmAdapter, createUserMessage } = load('llm');
    const calls = [
      ['skill', { name: 'genui' }],
      ['validate_dsh_ui', { spec: JSON.stringify(spec) }],
      ['validate_dsh_ui', { spec: 'malformed' }],
    ];
    if (config.renderUiTool) calls.push(['render_ui', { spec }]);
    let requests = 0;
    class LocalModel extends LlmAdapter {
      async *stream() {
        if (requests++ > 0) {
          yield { type: 'block-start', index: 0, blockType: 'text' };
          yield { type: 'text-delta', index: 0, text: 'Done' };
          yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Done' } };
          yield { type: 'finish', reason: { kind: 'stop' } };
          return;
        }
        for (const [index, [name, args]] of calls.entries()) {
          const block = { type: 'tool-call', id: `local-${index}`, name, arguments: JSON.stringify(args) };
          yield { type: 'block-start', index, blockType: 'tool-call' };
          yield { type: 'tool-call-delta', index, id: block.id, name, argumentsDelta: block.arguments };
          yield { type: 'block-end', index, block };
        }
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
      }
    }
    ctx.llm.registerAdapter(['genui-local-model'], new LocalModel());
    handle = await ctx.agents.create({ sessionId: load('session').SessionId('genui-probe'),
      agentOptions: { provider: 'genui-local-model', model: 'local' } });
    const { agent } = handle;
    const names = ctx.tools.getAll(agent).map(tool => tool.name);
    assert.ok(names.includes('validate_dsh_ui') && names.includes('skill'));
    assert.equal(names.includes('render_ui'), config.renderUiTool);
    agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'GenUI test' }] }));
    await agent.whenIdle();
    const events = await agent.session.readEvents();
    const messages = events.filter(event => event.type === 'tool/result').map(event => event.data.message);
    const trace = JSON.stringify({ requests, events: events.map(e => e.type),
      end: events.find(e => e.type === 'turn/end')?.data });
    assert.equal(messages.length, calls.length, trace);
    assert.equal(requests, 2, trace);
    assert.notEqual(events.find(e => e.type === 'turn/end')?.data.reason.kind, 'error', trace);
    const texts = messages.map(message => {
      assert.equal(message.isError, false);
      return message.content.map(block => block.text).join('');
    });
    assert.ok(texts[0].includes(instructions.trim()), 'First skill call must include the complete bundled instructions');
    assert.match(texts[1], /next=emit_fence/);
    assert.match(texts[2], /status=invalid/);
    if (config.renderUiTool) assert.match(texts[3], /status=rendered/);
    const sections = events.filter(event => event.type === 'system/message').flatMap(({ data: { message } }) =>
      message.source.sections.filter(section => section.name.startsWith('genui:'))
        .map(section => [section.name, hash(message.content[section.contentIndex].text)]));
    assert.equal(sections.some(([name]) => name === 'genui:fence'), config.fenceSection !== false);
    return { sections, results: texts.slice(1).map(hash) };
  } finally {
    await handle?.dispose();
    await ctx.fiber.dispose();
  }
}

try {
  await checkNativePanel();
  for (const fenceSection of ['full', 'minimal', 'strict', false]) {
    for (const renderUiTool of [true, false]) {
      for (const fenceFeedback of [true, false]) {
        const config = { fenceSection, renderUiTool, fenceFeedback };
        const reference = await exercise(upstream, config);
        assert.deepEqual(await exercise(candidate, config), reference);
      }
      console.log('PASS: Desktop AgentLoop, upstream skill, prompts and tools; feedback on/off', { fenceSection, renderUiTool });
    }
  }
} finally {
  hooks.deregister();
}
