import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('the installed bundle leaves all assistant steps with the official renderer', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.dsh.client, undefined);
  assert.equal(manifest.exports['./client'], undefined);
  assert.equal(manifest.exports['.'], './index.js');
});

// Capture registration and element delegation, without mounting React or the DOM.
async function harness(react = {}) {
  let declaration;
  const pending = [];
  const script = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  vm.runInNewContext(script, { window: { __ModuleLoader__: { load(value) { declaration = value; } } }, queueMicrotask: callback => pending.push(callback) });
  const entries = [];
  const listeners = new Set();
  const notify = () => { for (const listener of listeners) listener(); };
  let slotEffect;
  const cleanups = [];
  const localeDisposers = [];
  const ctx = {
    locale: { register: () => () => localeDisposers.push('disposed'), bind: () => key => key },
    effect(callback) { const dispose = callback(); if (typeof dispose === 'function') cleanups.push(dispose); return dispose; },
    inject() {},
    slots: {
      onEntryError: () => () => {},
      inject(_name, callback) { slotEffect = callback(); },
      subscribe(_name, callback) { listeners.add(callback); return () => listeners.delete(callback); },
      entriesOfSlot() { return entries.length ? [entries.toSorted((a, b) => (a.options.priority ?? 0) - (b.options.priority ?? 0))[0]] : []; },
      register(options, component) {
        const entry = { options, component, registrant: options.registrant };
        entries.push(entry); notify();
        return () => { entries.splice(entries.indexOf(entry), 1); notify(); };
      },
    },
  };
  const flush = () => {
    let count = 0;
    while (pending.length) {
      assert.ok(count++ < 10, 'slot changes must not form an endless microtask loop');
      pending.shift()();
    }
  };
  declaration.factory(() => react).apply(ctx);
  return { entries, listeners, notify, flush, ctx, slotEffect: () => slotEffect(), cleanups, pending, localeDisposers };
}

function officialEntry() {
  return { component() {}, registrant: 'official', options: { key: 'assistant-step', priority: 0 }, children: {} };
}

async function renderer() {
  const hooks = [];
  const { entries, flush, ctx } = await harness({
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
    useCallback(callback) { hooks.push('useCallback'); return callback; },
  });
  const original = { ...officialEntry(), inject: { useProjection: true }, locale: 'chat', children: { images: {} } };
  entries.push(original);
  flush();
  const wrapper = ctx.slots.entriesOfSlot()[0];
  assert.equal(wrapper.options.inject, original.inject);
  assert.equal(wrapper.options.locale, original.locale);
  function render(node, groupPart) {
    hooks.length = 0;
    const element = wrapper.component({ node, groupPart, useProjection(name) {
      hooks.push(name);
      return { duplicates: { repeated: true } };
    } });
    assert.deepEqual(hooks, ['useCallback', 'progressGuard']);
    return element;
  }
  return { original, render };
}

test('ordinary, unsettled and reasoning steps delegate without reading blocks', async () => {
  const { original, render } = await renderer();
  for (const [messageId, status, groupPart] of [
    ['ordinary', 'settled'], ['repeated', 'streaming'], ['repeated', 'settled', 'reasoning'],
  ]) {
    const node = { data: { finalNode: { messageId }, status, get blocks() { assert.fail(`read blocks: ${messageId}/${status}/${groupPart}`); } } };
    const delegated = render(node, groupPart);
    assert.equal(delegated.type, original.component);
    assert.equal(delegated.props.node, node);
    assert.equal(delegated.props.groupPart, groupPart);
    assert.equal(delegated.props.renderSlot('images', {}).props.standard.node, node);
  }
});

test('settled duplicates classify each block once and fold only text in original order', async () => {
  const { original, render } = await renderer();
  let classifications = 0;
  const blocks = ['text', 'tool', 'text', 'reasoning'].map((kind, index) => ({
    index, get kind() { classifications++; return kind; },
  }));
  const data = { status: 'settled', finalNode: { messageId: 'repeated' }, blocks };
  const [visible, details] = render({ data }).children;
  assert.equal(classifications, blocks.length);
  assert.equal(visible.type, original.component);
  assert.deepEqual([...visible.props.node.data.blocks], [blocks[1], blocks[3]]);
  assert.equal(details.type, 'details');
  assert.equal(details.props['data-progress-guard'], 'repeated');
  const [summary, folded] = details.children;
  assert.equal(summary.type, 'summary');
  assert.equal(folded.type, original.component);
  assert.deepEqual([...folded.props.node.data.blocks], [blocks[0], blocks[2]]);
  const noText = { data: { ...data, blocks: [blocks[1]] } };
  assert.equal(render(noText).props.node, noText);
  const onlyText = { data: { ...data, blocks: [blocks[0]] } };
  assert.equal(render(onlyText).children[0], null);
});

test('Client waits for the official keyed occupant and stops observing its own winning entry', async () => {
  const { entries, listeners, notify, flush, ctx, slotEffect, cleanups } = await harness();
  flush();
  assert.equal(entries.length, 0);
  const official = officialEntry();
  entries.push(official); notify(); flush();
  assert.equal(entries.length, 2, 'one official entry and one wrapper');
  assert.equal(ctx.slots.entriesOfSlot()[0].registrant, '@local/dsh-progress-guard');
  notify(); flush();
  assert.equal(entries.length, 2, 'the wrapper does not remove itself when the winner list hides the original');
  slotEffect(); flush();
  for (const dispose of cleanups.reverse()) dispose();
  assert.equal(entries.length, 1);
  assert.equal(entries[0], official);
  assert.equal(listeners.size, 0);
});

test('Client handles declaration reentry without piling up subscriptions or microtasks', async () => {
  const { entries, listeners, notify, flush, slotEffect, pending } = await harness();
  const official = officialEntry();
  entries.push(official); notify(); flush();
  const first = entries.find(entry => entry.registrant === '@local/dsh-progress-guard');
  notify(); flush();
  assert.equal(entries.at(-1), first);
  assert.equal(pending.length, 0);
  slotEffect(); flush();
  assert.equal(listeners.size, 0);
  assert.deepEqual(entries, [official]);
});

test('Client waits without an original entry and unregisters its locale on teardown', async () => {
  const { entries, listeners, notify, flush, slotEffect, cleanups, localeDisposers } = await harness();
  flush();
  assert.equal(entries.length, 0);
  notify(); flush();
  assert.equal(listeners.size, 1);
  const official = officialEntry();
  entries.push(official); notify(); flush();
  assert.equal(entries.length, 2);
  slotEffect();
  for (const dispose of cleanups.reverse()) dispose();
  assert.deepEqual(localeDisposers, ['disposed']);
  assert.deepEqual(entries, [official]);
  assert.equal(listeners.size, 0);
});
