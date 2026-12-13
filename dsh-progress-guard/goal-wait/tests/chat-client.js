import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';

// Exercise the public Client contribution with React's own static renderer.
// This verifies the slot output contract, not a browser mount or visibility.
const profile = createRequire(join(process.env.DSH_PROFILE_DIR || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles', 'desktop'), 'package.json'));
const { createElement } = profile('react');
const { renderToStaticMarkup } = profile('react-dom/server');

// Load the installed Chat and Markdown bundles in the existing SSR fixture.
// Only the shell services outside the assistant's text path are fixtures.
function assistantEntry() {
  const root = process.env.DSH_GOAL_WAIT_DSH_ROOT || 'D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness/resources/app.asar/dsh';
  const chat = process.env.DSH_GOAL_WAIT_CHAT_PACKAGE || join(root, 'node_modules/@deepseek-ai/dsh-client-ui-chat');
  const snapshot = value => ({ getSnapshot: () => value, subscribe: () => () => {} });
  const modules = new Map([
    ['react', profile('react')], ['react/jsx-runtime', profile('react/jsx-runtime')], ['react-dom', profile('react-dom')],
    ['@deepseek-ai/dsh-client-store', { createSnapshotStore: snapshot, defineStore: spec => spec }],
    ['@tanstack/react-virtual', {}],
  ]);
  function load(directory) {
    const entries = [];
    const window = new EventTarget();
    window.__ModuleLoader__ = { load: entry => entries.push(entry) };
    runInNewContext(readFileSync(join(directory, 'lib/client.js'), 'utf8'), {
      window, URL, TextDecoder, TextEncoder, setTimeout, clearTimeout, queueMicrotask,
      // Markdown allocates an entity decoder on load. Disallow DOM writes in SSR.
      document: { createElement(tag) { assert.equal(tag, 'i'); return Object.freeze({}); } },
    }, { filename: directory, timeout: 5000 });
    for (const { id, chunk, factory } of entries) {
      modules.set(chunk ? `./${chunk}` : id, factory(name => {
        const dependency = name.replace(/\/client$/, '');
        assert.ok(modules.has(dependency), `Missing Client module ${name}`);
        return modules.get(dependency);
      }));
    }
  }
  load(join(dirname(chat), 'dsh-client-ui-primitives'));
  load(chat);
  let entry;
  const sink = { register() {}, registerFallback() {} };
  modules.get('@deepseek-ai/dsh-client-ui-chat').apply({
    effect() {}, inject() {}, get: name => name === 'connection' ? { state: snapshot({}) } : undefined,
    uiConversation: { events: sink, groups: sink, views: sink }, uiSession: { provide() {} },
    locale: { bind: () => key => key }, configForms: { get: () => snapshot({}) },
    slots: {
      inject(name, register) { if (name === 'conversation.chat.node') register(); },
      register(options, component) {
        if (options.key === 'assistant-step') entry = { options, component, locale: options.locale, inject: options.inject };
      },
      registerFactory() {},
    },
  });
  assert.ok(entry, 'Chat must supply the assistant renderer');
  return entry;
}

let assistant;
export function renderTail(turn, notice, settings = { foldedReplies: 'final' }, open = false) {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  let module;
  runInNewContext(source, { window: { __ModuleLoader__: { load(entry) { module = entry; } } } });
  assert.equal(module.id, '@local/dsh-goal-wait');
  const plugin = module.factory(name => { assert.equal(name, 'react'); return profile(name); });
  const entries = [];
  const slot = 'conversation.chat.turnTail';
  const nodeSlot = 'conversation.chat.node';
  let definition;
  const ctx = {
    slots: {
      inject(key, bind) { assert.ok([slot, nodeSlot].includes(key)); bind(); },
      register(options, component) { entries.push({ options, component }); },
      entriesOfSlot(name) { assert.equal(name, nodeSlot); return [assistant ??= assistantEntry()]; },
    },
    effect(start) { start(); },
    uiConversation: { events: { register(entry) { assert.equal(definition, undefined); definition = entry; } } },
    locale: { register() {}, bind: () => key => key, getSnapshot: () => 'zh', subscribe() {} },
  };
  plugin.apply(ctx);
  assert.equal(entries.length, 2);
  const { options, component } = entries.find(entry => entry.options.name === slot);
  assert.equal(options.id, module.id);
  const tail = renderToStaticMarkup(createElement(component, {
    turn,
    useProjection(key) { assert.equal(key, 'localGoalWait'); return notice; },
  }));
  const reply = entries.find(entry => entry.options.name === nodeSlot);
  assert.equal(reply.options.key, 'local-goal-wait-reply');
  assert.equal(definition.kind, reply.options.key);
  const match = definition.match['turn/end'](turn.end);
  if (!match) return tail;
  assert.equal(match.role, 'start');
  const start = { event: turn.end, location: { kind: 'turn', turn } };
  const node = definition.buildViewNode({ id: match.id, key: `${definition.kind}:${match.id}`, start, state: definition.start({}, start) });
  if (!node) return tail;
  assert.equal(node.kind, reply.options.key);
  assert.equal(node.groupTree, 'turn');
  assert.equal(node.anchorSeq, turn.end.seq);
  const spec = turn.data?.get('turn-process');
  const html = renderToStaticMarkup(createElement(reply.component, {
    node, turnProcess: spec && { open, spec, foldable: false },
    sessionId: 'fixture', useContextMenu: () => ({}), useTurnData: key => turn.data.get(key),
    usePresentation: select => select({ foldCompletedTurns: settings.transcriptView !== 'verbose', ...settings }),
  }));
  return html + tail;
}
