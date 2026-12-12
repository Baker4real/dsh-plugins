import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const slot = 'sidebar.session.row.trailing';
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

// Exercise the distributed module through the row hooks, without a browser or a retained Session.
function mountRow() {
  let definition, render, memo;
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load(value) { definition = value; } } } });
  assert.equal(definition.id, '@local/dsh-failure-status-dot');
  const plugin = definition.factory(name => {
    assert.equal(name, 'react');
    return {
      createElement: (type, props, children) => ({ type, props, children }),
      useMemo(create, deps) {
        if (!memo || deps.some((value, index) => !Object.is(value, memo.deps[index]))) {
          memo = { deps, value: create() };
        }
        return memo.value;
      },
    };
  });
  plugin.apply({ slots: {
    inject(owner, install) { assert.equal(owner, slot); install(); },
    register(options, component) {
      assert.equal(options.name, slot);
      assert.equal(options.id, 'failure-status-dot');
      render = component;
    },
  } });
  return ({ sessionId = 'demo', failed = true, running = false, status = {}, other = false } = {}) => {
    const list = {
      projectionsBySession: { [sessionId]: { values: { failureStatusDot: failed } } },
      byId: { [sessionId]: { running }, other: { running: other } },
    };
    const statuses = new Map([
      [sessionId, { completionUnread: true, running: false, ...status }],
      ['other', { completionUnread: other }],
    ]);
    const selections = [];
    const hook = snapshot => select => {
      const value = select(snapshot);
      selections.push(value);
      return value;
    };
    const element = render({ sessionId, useSessions: hook(list), useSessionStatus: hook(statuses) });
    return { selections, element };
  };
}

test('unrelated row changes keep both selected primitives and the active style stable', () => {
  const row = mountRow();
  const initial = row();
  assert.deepEqual(initial.selections, [true, true]);
  assert.equal(initial.element.type, 'style');
  assert.equal(initial.element.props['data-dsh-failure-dot'], 'demo');
  assert.match(initial.element.children, /\[data-row-key="session:demo"\] > span:first-child/u);
  const updated = row({ other: true });
  assert.deepEqual(updated.selections, initial.selections);
  assert.equal(updated.element, initial.element);
  const next = row({ sessionId: 'next' });
  assert.match(next.element.children, /session:next/u);
  assert.doesNotMatch(next.element.children, /session:demo/u);
});

test('acknowledgement, activity, pending input and success remove the style without skipping a hook', () => {
  const row = mountRow();
  for (const state of [
    { status: { completionUnread: false } }, { status: { running: true } },
    { status: { pendingInteraction: { kind: 'question' } } }, { running: true }, { failed: false },
  ]) {
    assert.ok(row().element);
    const hidden = row(state);
    assert.equal(hidden.element, null);
    assert.equal(hidden.selections.length, 2);
    assert.ok(hidden.selections.every(value => typeof value === 'boolean'));
  }
});
