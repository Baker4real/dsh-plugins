import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { loadOverlayPatches } from "@deepseek-ai/dsh-app-boot";
import Engine from "../index.js";
import { Context } from "@deepseek-ai/cordis";
import { SessionId } from "@deepseek-ai/dsh-session";
import { PersistedSessionDataService } from "@deepseek-ai/dsh-session-data-persisted";
import { SessionStore } from "@deepseek-ai/dsh-session-store";
import ProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import { createCompactionSettingsProjection } from "../context-meter/index.js";

// Opaque component identities at the portable slot boundary. The desktop
// check resolves these against the installed client bundle with React.
const controls = ["Button", "Input", "Modal", "Tooltip", "StateDot", "Pill", "SegmentedControl",
  "SettingsForm", "SettingsValueField", "IconEditOutlineRegular"];
const desktop = process.versions.electron && process.env.DSH_CHECK_RESOURCES
  ? await import('../../dsh-progress-guard/goal-wait/tests/chat-client.js') : null;
const ui = desktop ? desktop.loadPrimitives()
  : Object.fromEntries(controls.map(name => [name, Symbol(name)]));
for (const name of controls) assert.ok(ui[name], `Shared Client control missing: ${name}`);
function clientRequire(react) {
  return name => {
    if (name === 'react') return react;
    assert.equal(name, '@deepseek-ai/dsh-client-ui-primitives/client');
    return ui;
  };
}

function fixture(config = { thresholdTokens: 262_144 }) {
  const ctx = {
    get: () => undefined,
    agentPresets: {
      definitions: new Map([
        ["standard", {
          config: {
            plugins: [{
              id: "compaction-basic",
              name: "@local/dsh-compaction-256k",
              config,
            }],
          },
        }],
      ]),
    },
  };
  return createCompactionSettingsProjection(ctx);
}

function requestHeader(provider = "deepseek", model = "k3") {
  return {
    type: "request/header",
    data: { header: { config: { provider, model } } },
  };
}

test("the projection exposes the active preset's current absolute threshold and official defaults", () => {
  const definition = fixture();
  const state = definition.init({ agentPreset: "standard" });
  const view = definition.wire.view(state);
  assert.deepEqual(view, {
    auto: true,
    thresholdTokens: 262_144,
    presetThresholdTokens: 262_144,
    effectiveThresholdTokens: null,
    thresholdRatio: 0.9,
    headroomTokens: 32_768,
  });
  assert.deepEqual(definition.wire.viewSchema.parse(view), view);
});

test("a request header selects only its exact model policy", () => {
  const definition = fixture({
    thresholdTokens: 131_072,
    thresholdRatio: 0.75,
    headroomTokens: 4096,
    modelPolicies: [
      { provider: "deepseek", model: "other", thresholdRatio: 0.5, headroomTokens: 2048 },
      { provider: "deepseek", model: "k3", thresholdRatio: 0.7, headroomTokens: 1024 },
    ],
  });
  let state = definition.init({ agentPreset: "standard" });
  state = definition.apply(state, requestHeader());
  assert.deepEqual(definition.wire.view(state), {
    auto: true,
    thresholdTokens: 131_072,
    presetThresholdTokens: 131_072,
    effectiveThresholdTokens: null,
    thresholdRatio: 0.7,
    headroomTokens: 1024,
  });
});

test("unrelated events and repeated routes preserve projection state identity", () => {
  const definition = fixture();
  const initial = definition.init({ agentPreset: "standard" });
  assert.equal(definition.apply(initial, { type: "user/message", data: {} }), initial);
  const routed = definition.apply(initial, requestHeader());
  assert.equal(definition.apply(routed, requestHeader()), routed);
});

test("the meter tracks one compaction at a time and checkpoints only safe failure details", () => {
  const def = fixture();
  let state = def.init({ id: "one", agentPreset: "standard" });
  const event = (type, id, error) => {
    state = def.apply(state, { type, data: { turn: 1, compactionId: id, error } });
    return def.wire.viewSchema.parse(def.wire.view(state));
  };
  assert.equal(event("compaction/start", "a").compacting, true);
  assert.equal(event("compaction/end", "stale").compacting, true);
  const failed = event("compaction/end", "a", "502 Bad Gateway: private detail https://example.invalid");
  assert.equal(failed.compacting, undefined);
  assert.equal(failed.failure, "502");
  assert.equal(failed.retryAt, undefined);
  assert.doesNotMatch(JSON.stringify([state, failed]), /private detail|example.invalid/);
  assert.equal(event("compaction/start", "b").failure, undefined);
  assert.equal(event("compaction/end", "b").failure, undefined);
  assert.equal(event("compaction/start", "c").compacting, true);
  assert.equal(event("compaction/end", "c", "no details").failure, "unknown");
  event("compaction/start", "d");
  assert.equal(event("compaction/end", "d", "compaction: insufficient savings (502 tokens, need 16384)").failure, "savings");
  event("compaction/start", "e");
  assert.equal(event("compaction/end", "e", "request rejected (503 tokens)").failure, "unknown");
  event("compaction/start", "f");
  assert.equal(event("compaction/end", "f", "Upstream HTTP status 502, retry").failure, "502");
  assert.equal(def.wire.view(def.apply(state, requestHeader("different"))).failure, undefined);
});

test("Host prices each request and the dock displays it without any timeline dependency", async () => {
  let component;
  let snapshot = { status: "ready", value: {} };
  let editor;
  let labels;
  let opened;
  const sessionKey = "a".repeat(64);
  const source = await readFile(new URL("../context-meter/client.js", import.meta.url), "utf8");
  const loader = { load(entry) {
    entry.factory(clientRequire({
      createElement: (tag, props, ...children) => typeof tag === "function" && !controls.some(key => tag === ui[key])
        ? tag({ ...props, children }) : { tag, ...props, children },
      useSyncExternalStore: (_, read) => read(),
      useState: initial => [initial === false ? opened ?? false : initial, value => { if (initial === false) opened = value; }],
      useId: () => "dock-id",
      useRef: current => ({ current }),
    })).apply({
      configForms: { get(id) {
        assert.equal(id, "compaction-threshold");
        return { getSnapshot: () => snapshot };
      } },
      effect: fn => fn(), locale: { register(_, locales) { labels = locales.zh; } },
      slots: { inject: (_, fn) => fn(), register: (entry, render) => {
        if (entry.name === "conversation.composer.dock") component = render;
        if (entry.name === "plugins.bundle.config" && entry.key === "@local/dsh-compaction-256k") editor = render;
      } },
    });
  } };
  vm.runInNewContext(source, { window: { __ModuleLoader__: loader } });
  assert.equal(typeof editor, "function");
  const def = fixture({ thresholdTokens: 466_944 });
  let state = def.init({ agentPreset: "standard" });
  const header = requestHeader();
  header.data.header.config.maxTokens = 65_536;
  state = def.apply(state, header);
  const context = { type: "request/context", data: { provider: "deepseek", model: "k3", contextWindow: 262_144 } };
  state = def.apply(state, context);
  const dockProps = { useMobile: () => false };
  const dock = (definition = def, patch = {}, projectedTokens = 229_376) => {
    const settings = definition.wire.viewSchema.parse(definition.wire.view(state));
    return component({ ...dockProps, t: (key, args) => labels[key].replace(/\{(\w+)\}/g, (_, name) => args[name]), useProjection(key) {
      assert.ok(["compactionSettings", "contextPressure"].includes(key));
      return key === "compactionSettings" ? { ...settings, sessionKey, ...patch } : { projectedTokens, contextWindow: 262_144 };
    } });
  };
  const button = view => view.children.find(child => child?.tag === ui.Tooltip).children[0];
  const render = (...args) => button(dock(...args));
  assert.equal(def.wire.view(state).effectiveThresholdTokens, 229_376);
  assert.equal(render()["data-compaction-remaining"], 0);
  assert.equal(render()["data-compaction-state"], "reached");
  assert.match(render().children.at(-1), /已达阈值/);
  assert.match(render(def, {}, 229_375).children.at(-1), /<1%/);
  assert.match(render(def, { compacting: true }, 90_000).children.at(-1), /正在压缩/);
  assert.ok(render(def, { compacting: true }, 90_000).children.some(child => child?.tag === ui.StateDot && child.state === 'ongoing'));
  assert.match(render(def, { failure: "502" }).children.at(-1), /压缩失败.*502/);
  const waiting = render(def, { failure: "502", retryAt: 245_000 });
  assert.match(waiting.children.at(-1), /等待重试.*502/);
  assert.match(waiting['aria-description'], /15,624/);
  assert.equal(render(def, { failure: "502", retryAt: 245_000 }, 245_000)["data-compaction-state"], "retry-ready");
  assert.equal(render(def, { failure: "502", retryAt: 245_000 }, 99_000)["data-compaction-state"], "normal");
  assert.match(render(def, { failure: "502" }, 99_000)['aria-description'], /上次压缩失败.*502/);
  assert.equal(render()["data-compaction-budget"], "host");
  assert.equal(def.apply(state, context), state);
  state = def.apply(state, requestHeader());
  assert.equal(render(def, {}, 131_072)["data-compaction-threshold"], 229_376);
  assert.equal(render(def, {}, 131_072)["data-compaction-remaining"], 43);
  assert.equal(render(def, {}, 131_072)["data-compaction-configured"], 466_944);
  assert.equal(render(def, {}, 131_072).children.at(-1), "压缩剩余 43% · 阈值 456K");
  assert.equal(render(def, {}, 131_072).tag, ui.Button);
  assert.equal(render(def, {}, 131_072)['aria-expanded'], false);
  render(def, {}, 131_072).onClick();
  assert.equal(opened, true);
  assert.equal(render(def, {}, 131_072)["aria-haspopup"], "dialog");
  assert.match(render(def, {}, 131_072)['aria-description'], /456K.*224K/);
  assert.equal(render(def, {}, 131_072)['aria-expanded'], true);
  const dialog = dock().children.find(child => child?.tag === ui.Modal);
  assert.equal(dialog.open, true);
  assert.equal(dialog.title, '本会话压缩阈值');
  assert.equal(dialog.closeLabel, '关闭');
  assert.equal(dialog.footer.children.at(-1).form, dialog.children[0].id);
  dialog.onClose();
  assert.equal(render(def, {}, 131_072)['aria-expanded'], false);
  snapshot = { status: "ready", value: { thresholdK: 160 } };
  assert.equal(render(def, {}, 131_072).children.at(-1), "压缩剩余 20% · 阈值 160K");
  snapshot = { status: "ready", value: { thresholdK: 160, sessionThresholds: { [sessionKey]: 128 } } };
  assert.equal(render(def, {}, 131_072).children.at(-1), "已达阈值 · 本会话 128K");
  snapshot = { status: "ready", value: { thresholdK: 160, sessionThresholds: { other: 128 } } };
  assert.equal(render(def, {}, 131_072).children.at(-1), "压缩剩余 20% · 阈值 160K");
  snapshot = { status: "ready", value: {} };
  assert.equal(render(def, {}, 131_072)["data-compaction-remaining"], 43);
  const invalid = render(fixture({ thresholdTokens: 131_072, retainTail: true, retainRatio: 0.6 }));
  assert.equal(invalid.children.at(-1), "阈值 128K");
  assert.equal(invalid["data-compaction-remaining"], undefined);
  const invalidSummaryRoom = render(fixture({ thresholdTokens: 466_944, thresholdRatio: 0.99, headroomTokens: 4096 }));
  assert.equal(invalidSummaryRoom.children.at(-1), "阈值 456K");
  assert.equal(invalidSummaryRoom["data-compaction-remaining"], undefined);
  state = def.apply(state, requestHeader("other"));
  assert.equal(render().children.at(-1), "阈值 456K");
  assert.equal(render()["data-compaction-remaining"], undefined);
  state = def.apply(state, context);
  assert.equal(render()["data-compaction-threshold"], undefined);
  assert.equal(render()["data-compaction-remaining"], undefined);
  // An older Host may still be serving v1 while the new Client has already loaded.
  const trigger = props => button(component({ ...dockProps, ...props }));
  const legacy = trigger({ t: key => key, useProjection: key => ({
    contextPressure: { projectedTokens: 131_072, contextWindow: 262_144 },
    compactionSettings: { auto: true, thresholdTokens: 466_944, thresholdRatio: 0.8, headroomTokens: 65_536 },
    contextTimeline: { maxOutputTokens: 65_536 },
  })[key] });
  assert.equal(legacy?.["data-compaction-remaining"], 0);
  assert.equal(legacy["data-compaction-budget"], "legacy");
  const withoutTimeline = trigger({ t: key => key, useProjection: key => ({
    contextPressure: { pressureTokens: 100_000, contextWindow: 1_048_576 },
    compactionSettings: { auto: true, thresholdTokens: 466_944, thresholdRatio: 0.8, headroomTokens: 65_536 },
  })[key] });
  assert.equal(withoutTimeline?.["data-compaction-threshold"], 466_944);
  const meter = trigger({ t: (key, args) => key === "threshold" ? args.threshold : key, useProjection: key =>
    key === "compactionSettings" ? { auto: true, effectiveThresholdTokens: 262_144 } : { projectedTokens: 1 } });
  assert.equal(meter['aria-description'], "256K");
  const unknown = trigger({ t: (key, args) => labels[key].replace(/\{(\w+)\}/g, (_, name) => args[name]),
    useProjection: key => key === "compactionSettings" ? { auto: true, thresholdTokens: 262_144,
      effectiveThresholdTokens: null, presetThresholdTokens: 262_144 } : undefined });
  assert.equal(unknown.children.at(-1), "阈值 256K");
  assert.equal(unknown["data-compaction-remaining"], undefined);
});

if (desktop) test('installed SettingsForm renders the global threshold, reset and read-only guards', async () => {
  const source = await readFile(new URL('../context-meter/client.js', import.meta.url), 'utf8');
  let editor;
  let snapshot = { status: 'ready', value: { thresholdK: 256 }, user: { thresholdK: 256 }, writable: true };
  const form = { getSnapshot: () => snapshot, subscribe: () => () => {} };
  const plugin = desktop.loadSlotPlugin(source, '@local/dsh-compaction-context-meter');
  plugin.apply({
    configForms: { get: () => form }, effect: start => start(), locale: { register() {} },
    slots: { inject: (_, bind) => bind(), register: ({ name }, component) => {
      if (name === 'plugins.bundle.config') editor = component;
    } },
  });
  const render = () => desktop.renderSlot(editor, { t: key => key });
  const pristine = render();
  assert.match(pristine, /<input\b(?=[^>]*inputmode="numeric")(?=[^>]*value="256")/i);
  assert.match(pristine, />reset<\/button>/);
  assert.match(pristine, /<button\b[^>]*disabled=""[^>]*>save<\/button>/);
  snapshot = { ...snapshot, writable: false };
  const locked = render();
  assert.match(locked, /<input\b[^>]*disabled=""/);
  assert.match(locked, /role="status">readonly</);
  assert.match(locked, /<button\b[^>]*disabled=""[^>]*>reset<\/button>/);
});

test("the session editor stages custom and follow choices, then saves only the selected path", async () => {
  const key = "b".repeat(64);
  const saved = { status: "ready", writable: true, revision: 3, value: { thresholdK: 256 } };
  const writes = [];
  const form = { getSnapshot: () => saved, async mutate(ops, rev) {
    writes.push([structuredClone(ops), rev]);
    return true;
  } };
  let dock;
  let globalEditor;
  const source = await readFile(new URL("../context-meter/client.js", import.meta.url), "utf8");
  const loader = { load(entry) {
    entry.factory(clientRequire({
      createElement: (tag, props, ...children) => ({ tag, ...props, children }),
      useSyncExternalStore: (_, read) => read(),
      useId: () => "threshold",
      useRef(initial) { return state[index++] ??= { current: initial }; },
      useState(initial) {
        const slot = index++;
        if (!(slot in state)) state[slot] = initial;
        return [state[slot], value => { state[slot] = value; }];
      },
    })).apply({
      configForms: { get: () => form }, effect: fn => fn(), locale: { register() {} },
      slots: { inject: (_, fn) => fn(), register: (entry, render) => {
        if (entry.name === "conversation.composer.dock") dock = render;
        if (entry.name === "plugins.bundle.config") globalEditor = render;
      } },
    });
  } };
  vm.runInNewContext(source, { window: { __ModuleLoader__: loader } });
  assert.equal(typeof dock, "function");
  const props = globalEditor({ t: (key, args) => key === "tokens" ? args.tokens : key });
  let closed = 0;
  const settings = { ...props, sessionKey: key, close() { closed++; },
    usage: { usedTokens: 98_304, effective: 262_144, official: 393_216, status: { state: "normal" } } };
  const state = [];
  let index;
  const render = () => { index = 0; return props.tag(settings); };
  const fields = tree => [tree, ...[tree?.footer ?? [], tree?.children ?? []].flat(Infinity).flatMap(fields)];
  const find = predicate => fields(render()).find(predicate);
  const submit = () => find(node => node?.tag === 'form').onSubmit({ preventDefault() {}, stopPropagation() {} });
  const mode = () => find(node => node?.tag === ui.SegmentedControl);
  assert.equal(mode().value, 'global');
  const modeId = mode().id;
  assert.ok(find(node => node?.role === 'tabpanel' && node.id === `${modeId}-global-panel` && !node.hidden));
  const gauge = () => find(node => node?.role === "meter");
  assert.equal(gauge()?.["aria-valuenow"], 98_304);
  assert.equal(gauge()["aria-valuemax"], 262_144);
  find(node => node?.tag === ui.Pill && node.children.includes("512K")).onClick();
  assert.equal(mode().value, 'custom');
  assert.equal(gauge()["aria-valuemax"], 393_216, "preview respects the lower model ceiling");
  assert.equal(writes.length, 0);
  settings.usage.status = { state: "waiting", label: "waiting", detail: "retryDetail" };
  assert.ok(fields(render()).includes("retryDetail"));
  saved.value.thresholdK = 192;
  assert.equal(find(node => node?.["data-compaction-input"] !== undefined).disabled, true);
  assert.equal(mode().disabled, true);
  assert.equal(find(node => node?.tag === ui.Pill && node.children.includes("128K")).disabled, true);
  find(node => node?.tag === ui.Button && node.children.includes("reload")).onClick();
  assert.equal(find(node => node?.["data-compaction-input"] !== undefined).value, "192");
  saved.value.thresholdK = 256;
  mode().onChange('global');
  assert.equal(gauge()["aria-valuemax"], 262_144);
  find(node => node?.tag === ui.Pill && node.children.includes("256K")).onClick();
  mode().onChange('custom');
  assert.equal(mode().value, 'custom');
  const input = () => find(node => node?.["data-compaction-input"] !== undefined);
  assert.equal(input().tag, ui.Input);
  assert.equal(input().icon.tag, ui.IconEditOutlineRegular);
  assert.equal(input()['data-modal-autofocus'], '');
  assert.equal(find(node => node?.type === 'submit').tag, ui.Button);
  assert.equal(find(node => node?.type === "submit").disabled, false);
  assert.equal(fields(render()).includes("globalLimit"), false);
  input().onChange({ target: { value: "0" } });
  assert.equal(gauge(), undefined);
  assert.equal(find(node => node?.type === "submit").disabled, true);
  await submit();
  assert.equal(writes.length, 0);
  mode().onChange('global');
  input().onChange({ target: { value: "128" } });
  assert.equal(mode().value, 'custom');
  assert.equal(fields(render()).includes("globalLimit"), true);
  assert.equal(input().value, "128");
  assert.ok(fields(render()).includes((131_072).toLocaleString()));
  assert.equal(writes.length, 0);
  await submit();
  assert.equal(closed, 1);
  assert.deepEqual(writes, [[[{ op: "set", path: ["sessionThresholds", key], value: 128 }], 3]]);
  saved.value.sessionThresholds = { [key]: 128 };
  saved.revision++;
  mode().onChange('global');
  assert.equal(input().value, "256");
  assert.equal(writes.length, 1);
  await submit();
  assert.deepEqual(writes[1], [[{ op: "unset", path: ["sessionThresholds", key] }], 4]);
  input().onChange({ target: { value: "512" } });
  find(node => node?.tag === ui.Button && node.children.includes("cancel")).onClick();
  assert.equal(closed, 3);
  assert.equal(writes.length, 2);
  const pending = Promise.withResolvers();
  form.mutate = ops => { writes.push(ops); return pending.promise; };
  const active = render();
  const saving = submit();
  active.onClose();
  render().onClose();
  await submit();
  assert.equal(writes.length, 3);
  assert.equal(closed, 3, 'dismissal and repeat submits are blocked during a write');
  pending.resolve(false);
  await saving;
  assert.equal(closed, 3);
  assert.equal(input().value, '512');
  assert.ok(find(node => node?.role === 'alert' && node.children.includes('failed')));
  assert.equal(find(node => node?.type === 'submit').disabled, false);

  state.length = 0;
  saved.user = { thresholdK: 256 };
  const global = () => { index = 0; return props.tag(props).children[0]; };
  const field = () => global().children[0];
  assert.equal(global().tag, ui.SettingsForm);
  assert.equal(field().tag, ui.SettingsValueField);
  field().onEdit('');
  assert.equal(global().state.invalid, true);
  await global().onSave();
  assert.equal(writes.length, 3, 'empty text cannot clear a threshold');
  field().onEdit('320');
  await global().onSave();
  assert.deepEqual(structuredClone(writes[3]), [{ op: 'set', path: ['thresholdK'], value: 320 }]);
  assert.equal(global().state.failed, true);
  assert.equal(field().text, '320');
  form.mutate = async ops => { writes.push(ops); return true; };
  await field().onReset();
  assert.deepEqual(structuredClone(writes[4]), [{ op: 'unset', path: ['thresholdK'] }]);
  saved.writable = false;
  assert.equal(field().disabled, true);
  await field().onReset();
  assert.equal(writes.length, 5);
});

test("sessions without the local engine hide the meter", async (t) => {
  await t.test("preset is absent", () => {
    const definition = createCompactionSettingsProjection({ agentPresets: { definitions: new Map() } });
    const state = definition.init({ agentPreset: "standard" });
    const view = definition.wire.view(state);
    assert.deepEqual(view, { auto: false });
    assert.deepEqual(definition.wire.viewSchema.parse(view), view);
  });

  await t.test("preset uses another compaction engine", () => {
    const definition = createCompactionSettingsProjection({
      agentPresets: {
        definitions: new Map([["standard", {
          config: { plugins: [{ name: "@deepseek-ai/dsh-compaction-basic" }] },
        }]]),
      },
    });
    const state = definition.init({ agentPreset: "standard" });
    assert.deepEqual(definition.wire.view(state), { auto: false });
  });
});

// Feed only storage rows at the cache boundary. The SDK owns validation, replay and views.
async function projectionHost(ctx) {
  const rows = new Map();
  ctx.provide("sessionProjectionCache", { checkpointRowsForHeader: header => rows.get(header.id) });
  await ctx.plugin(PersistedSessionDataService);
  await ctx.plugin(SessionStore);
  await ctx.plugin(ProjectionRegistry);
  return async (id, events, checkpoint, agentPreset = "standard") => {
    const data = await ctx.sessionData.create(SessionId(id), { agentPreset });
    try {
      if (checkpoint) {
        rows.set(id, checkpoint);
        const snapshot = ctx.sessionProjections.getProjectionsFromCache(data.header);
        if (snapshot?.values.compactionSettings) return { snapshot, checkpoint, cached: true };
      }
      const session = ctx.sessions.prepare(data, { mode: "create" });
      await data.flush();
      const detach = ctx.sessions.enter(session);
      try {
        ctx.sessions.announce(session);
        for (const event of events) session.append(event.type, event.data);
        const snapshot = ctx.sessionProjections.getProjections(session);
        const state = data.getState("compactionSettings");
        assert.equal(state.meta.error, false);
        const row = { ver: state.meta.stateVersion, seq: state.meta.seq, val: state.value };
        return { snapshot, checkpoint: { compactionSettings: row }, cached: false };
      } finally { detach(); }
    } finally { await data.close(); }
  };
}

test("a v4 row replays the failure once and restores only safe v5 facts without a live cooldown", async t => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const project = await projectionHost(ctx);
  await ctx.sessionProjections.register(fixture());
  const previous = { compactionSettings: { ver: 4, seq: 4, val: { sessionId: "retry", preset: "standard" } } };
  const events = [requestHeader(),
    { type: "request/context", data: { provider: "deepseek", model: "k3", contextWindow: 524_288 } },
    { type: "compaction/start", data: { compactionId: "attempt", turn: 1 } },
    { type: "compaction/end", data: { compactionId: "attempt", turn: 1, error: "HTTP 502 PRIVATE" } }];
  const replay = await project("retry", events, previous);
  assert.equal(replay.cached, false);
  assert.equal(replay.checkpoint.compactionSettings.ver, 5);
  assert.doesNotMatch(JSON.stringify(replay.checkpoint), /PRIVATE/);
  const restored = await project("retry", [], replay.checkpoint);
  assert.equal(restored.cached, true);
  assert.equal(restored.snapshot.values.compactionSettings.failure, "502");
  assert.equal(restored.snapshot.values.compactionSettings.retryAt, undefined);
});

test("a preset selected after creation supersedes the header and cached pre-selection settings", async t => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const project = await projectionHost(ctx);
  const definitions = new Map(["standard", "chat"].map((name, index) => [name, { config: { plugins: [
    { name: "@local/dsh-compaction-256k", config: { thresholdTokens: index ? 131_072 : 262_144 } },
  ] } }]));
  await ctx.sessionProjections.register(createCompactionSettingsProjection({ agentPresets: { definitions }, get: name => ctx.get(name) }));
  const previous = { compactionSettings: { ver: 3, seq: 0, val: { sessionId: "selected", preset: "standard" } } };
  const result = await project("selected", [{ type: "agent-preset/selected", data: { agentPreset: "chat" } }], previous);
  assert.equal(result.snapshot.values.compactionSettings.thresholdTokens, 131_072);
  assert.equal(result.cached, false);
  assert.equal((await project("selected", [], result.checkpoint)).snapshot.values.compactionSettings.thresholdTokens, 131_072);
  const unconfigured = await project("unknown", [{ type: "agent-preset/selected", data: { agentPreset: "unknown" } }]);
  assert.deepEqual(unconfigured.snapshot.values.compactionSettings, { auto: false });
});

test("a restored checkpoint uses the newly installed preset even without a new request", async () => {
  async function restore(config, checkpoint) {
    const ctx = new Context();
    try {
      const project = await projectionHost(ctx);
      await ctx.sessionProjections.register(fixture(config));
      const result = await project("meter-resume", checkpoint ? [] : [requestHeader()], checkpoint);
      assert.equal(result.cached, !!checkpoint);
      return result;
    } finally { await ctx.fiber.dispose(); }
  }
  const old = await restore({ thresholdTokens: 262_144 });
  assert.equal(old.snapshot.values.compactionSettings.thresholdTokens, 262_144);
  const resumed = await restore({ thresholdTokens: 466_944, modelPolicies: [
    { provider: "deepseek", model: "k3", thresholdRatio: 0.6 },
  ] }, old.checkpoint);
  assert.equal(resumed.snapshot.values.compactionSettings.thresholdTokens, 466_944);
  assert.equal(resumed.snapshot.values.compactionSettings.thresholdRatio, 0.6);
  const disabled = await restore({ auto: false }, resumed.checkpoint);
  assert.equal(disabled.snapshot.values.compactionSettings.auto, false);
});

test("restoration selects the right session override after switching models or editing the global limit", async t => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const project = await projectionHost(ctx);
  const fiber = await ctx.plugin(await import("../settings.js"), { thresholdK: 256 });
  const definitions = new Map([["standard", { config: { plugins: [{ name: "@local/dsh-compaction-256k" }] } }]]);
  await ctx.sessionProjections.register(createCompactionSettingsProjection({ agentPresets: { definitions }, get: name => ctx.get(name) }));
  const restore = (id, checkpoint) => {
    const events = checkpoint ? [] : [{ ...requestHeader(), seq: 0 }, { ...requestHeader("other"), seq: 1 },
      { type: "request/context", data: { provider: "other", model: "k3", contextWindow: 1_048_576 }, seq: 2 }];
    return project(id, events, checkpoint);
  };
  const a = await restore("first");
  const b = await restore("second");
  const key = a.snapshot.values.compactionSettings.sessionKey;
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.notEqual(key, b.snapshot.values.compactionSettings.sessionKey);
  await fiber.update({ thresholdK: 384, sessionThresholds: { [key]: 128 } });
  assert.equal((await restore("first", a.checkpoint)).snapshot.values.compactionSettings.effectiveThresholdTokens, 131_072);
  assert.equal((await restore("second", b.checkpoint)).snapshot.values.compactionSettings.effectiveThresholdTokens, 393_216);
  await fiber.update({ thresholdK: 384 });
  assert.equal((await restore("first", a.checkpoint)).snapshot.values.compactionSettings.effectiveThresholdTokens, 393_216);
});

test("each delivered preset prices the same route in the engine and a fresh projection", async t => {
  const patch = fileURLToPath(new URL("../cordis.patch.yml", import.meta.url));
  const definitions = new Map(loadOverlayPatches("dsh", patch).filter(row => row.id?.startsWith("preset-"))
    .map(row => [row.config.id, row]));
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const project = await projectionHost(ctx);
  const form = loadOverlayPatches("dsh", patch)[0].insert.find(row => row.id === "compaction-threshold");
  assert.ok(form, "a single profile setting drives all presets");
  const fiber = await ctx.plugin(await import(form.name), form.config ?? {});
  const get = name => ctx.get(name);
  await ctx.sessionProjections.register(createCompactionSettingsProjection({ agentPresets: { definitions }, get }));
  for (const preset of ["standard", "chat", "ptc", "minimal", "cordis"]) {
    const group = definitions.get(preset).config.plugins.find(p => p.id === "compaction");
    const config = group.config.find(row => row.id === "compaction-basic").config;
    const engine = new Engine({ reflect: { provide() {} }, on() {}, get, sessionProjections: ctx.sessionProjections }, config);
    await fiber.update({ thresholdK: 128 });
    assert.equal(engine.thresholdTokens, 131_072);
    const { snapshot } = await project(`fresh-${preset}`, [
      { seq: 0, type: "request/header", data: { header: { config: { provider: "local", model: "fixture", maxTokens: 65_536 } } } },
      { seq: 1, type: "request/context", data: { provider: "local", model: "fixture", contextWindow: 922_000 } },
    ], undefined, preset);
    const settings = snapshot.values.compactionSettings;
    assert.equal(settings.thresholdTokens, engine.thresholdTokens);
    assert.equal(settings.effectiveThresholdTokens, Math.min(engine.thresholdTokens, 829_800));
    await fiber.update({});
    assert.equal(engine.thresholdTokens, 262_144);
  }
});

test("the host registry can load history and restore saved compaction state", async () => {
  const ctx = new Context();
  try {
    const project = await projectionHost(ctx);
    const id = "context-meter-history";
    const data = await ctx.sessionData.create(SessionId(id));
    assert.deepEqual(ctx.sessionProjections.getProjections(data).values, {});
    const definition = fixture({
      thresholdTokens: 131_072,
      modelPolicies: [{ provider: "deepseek", model: "k3", thresholdRatio: 0.7 }],
    });
    await ctx.sessionProjections.register(definition);
    const legacy = { compactionSettings: { ver: 1, seq: 1, val: { available: true, thresholdTokens: 262_144 } } };
    const replay = await project(id, [
      { ...requestHeader(), seq: 0 },
      { type: "request/context", data: { provider: "deepseek", model: "k3", contextWindow: 1_048_576 }, seq: 1 },
    ], legacy);
    assert.equal(replay.cached, false);
    assert.equal(replay.snapshot.values.compactionSettings.effectiveThresholdTokens, 131_072);
    assert.equal(replay.checkpoint.compactionSettings.ver, 5);
    const v2 = await project(id, [requestHeader()], { compactionSettings: { ver: 2, seq: 1, val: { preset: "standard" } } });
    assert.equal(v2.cached, false);
    const initial = ctx.sessionProjections.getProjections(data);
    assert.equal(initial.values.compactionSettings.thresholdTokens, 131_072);
    const replayed = await project(id, [requestHeader()]);
    assert.equal(replayed.snapshot.values.compactionSettings.thresholdRatio, 0.7);
    const resumed = await project(id, [], replayed.checkpoint);
    assert.equal(resumed.cached, true);
    assert.deepEqual(resumed.snapshot.values, replayed.snapshot.values);
    assert.deepEqual(ctx.sessionProjections.getProjectionsFromCache(data.header).values, replayed.snapshot.values);
    await data.close();
  } finally {
    await ctx.fiber.dispose();
  }
});
