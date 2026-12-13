import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

// Exercise the public Client contribution with React's own static renderer.
// This verifies the slot output contract, not a browser mount or visibility.
const profile = createRequire(join(process.env.DSH_PROFILE_DIR || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles', 'desktop'), 'package.json'));
const { createElement } = profile('react');
const { renderToStaticMarkup } = profile('react-dom/server');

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
    usePresentation: select => select({ foldCompletedTurns: settings.transcriptView !== 'verbose', ...settings }),
  }));
  return html + tail;
}
