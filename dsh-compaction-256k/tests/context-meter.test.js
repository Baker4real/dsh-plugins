import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { loadOverlayPatches } from "@deepseek-ai/dsh-app-boot";
import Engine from "../index.js";
import { Context } from "@deepseek-ai/cordis";
import SessionStore, { Session, SessionId } from "@deepseek-ai/dsh-session";
import ProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import { createCompactionSettingsProjection } from "../context-meter/index.js";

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
    thresholdRatio: 0.8,
    headroomTokens: 65_536,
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

test("Host prices each request and the dock displays it without any timeline dependency", async () => {
  let component;
  let snapshot = { status: "ready", value: {} };
  let editor;
  let labels;
  let opened;
  const sessionKey = "a".repeat(64);
  const source = await readFile(new URL("../context-meter/client.js", import.meta.url), "utf8");
  const loader = { load(entry) {
    entry.factory(() => ({
      createElement: (tag, props, ...children) => typeof tag === "function" ? tag(props) : { ...props, children },
      useSyncExternalStore: (_, read) => read(),
      useState: initial => [initial, value => { opened = value; }],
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
  const render = (definition = def) => {
    const settings = definition.wire.viewSchema.parse(definition.wire.view(state));
    return component({ t: (key, args) => labels[key].replace(/\{(\w+)\}/g, (_, name) => args[name]), useProjection(key) {
      assert.ok(["compactionSettings", "contextPressure"].includes(key));
      return key === "compactionSettings" ? { ...settings, sessionKey } : { projectedTokens: 131_072, contextWindow: 262_144 };
    } });
  };
  assert.equal(def.wire.view(state).effectiveThresholdTokens, 131_072);
  assert.equal(render()["data-compaction-remaining"], 0);
  assert.equal(render()["data-compaction-budget"], "host");
  assert.equal(def.apply(state, context), state);
  state = def.apply(state, requestHeader());
  assert.equal(render()["data-compaction-threshold"], 196_608);
  assert.equal(render()["data-compaction-remaining"], 33);
  assert.equal(render()["data-compaction-configured"], 466_944);
  assert.equal(render().children.at(-1), "压缩剩余 33% · 阈值 456K");
  render().onClick();
  assert.equal(opened, true);
  assert.equal(render()["aria-haspopup"], "dialog");
  assert.match(render().title, /456K.*192K/);
  snapshot = { status: "ready", value: { thresholdK: 160 } };
  assert.equal(render().children.at(-1), "压缩剩余 20% · 阈值 160K");
  snapshot = { status: "ready", value: { thresholdK: 160, sessionThresholds: { [sessionKey]: 128 } } };
  assert.equal(render().children.at(-1), "压缩剩余 0% · 本会话 128K");
  snapshot = { status: "ready", value: { thresholdK: 160, sessionThresholds: { other: 128 } } };
  assert.equal(render().children.at(-1), "压缩剩余 20% · 阈值 160K");
  snapshot = { status: "ready", value: {} };
  assert.equal(render()["data-compaction-remaining"], 33);
  const invalid = render(fixture({ thresholdTokens: 131_072, retainRatio: 0.6 }));
  assert.equal(invalid.children.at(-1), "阈值 128K");
  assert.equal(invalid["data-compaction-remaining"], undefined);
  state = def.apply(state, requestHeader("other"));
  assert.equal(render().children.at(-1), "阈值 456K");
  assert.equal(render()["data-compaction-remaining"], undefined);
  state = def.apply(state, context);
  assert.equal(render()["data-compaction-threshold"], undefined);
  assert.equal(render()["data-compaction-remaining"], undefined);
  // An older Host may still be serving v1 while the new Client has already loaded.
  const legacy = component({ t: key => key, useProjection: key => ({
    contextPressure: { projectedTokens: 131_072, contextWindow: 262_144 },
    compactionSettings: { auto: true, thresholdTokens: 466_944, thresholdRatio: 0.8, headroomTokens: 65_536 },
    contextTimeline: { maxOutputTokens: 65_536 },
  })[key] });
  assert.equal(legacy?.["data-compaction-remaining"], 0);
  assert.equal(legacy["data-compaction-budget"], "legacy");
  const withoutTimeline = component({ t: key => key, useProjection: key => ({
    contextPressure: { pressureTokens: 100_000, contextWindow: 1_048_576 },
    compactionSettings: { auto: true, thresholdTokens: 466_944, thresholdRatio: 0.8, headroomTokens: 65_536 },
  })[key] });
  assert.equal(withoutTimeline?.["data-compaction-threshold"], 466_944);
  const meter = component({ t: (key, args) => key === "threshold" ? args.threshold : key, useProjection: key =>
    key === "compactionSettings" ? { auto: true, effectiveThresholdTokens: 262_144 } : { projectedTokens: 1 } });
  assert.equal(meter.title, "256K");
  const unknown = component({ t: (key, args) => labels[key].replace(/\{(\w+)\}/g, (_, name) => args[name]),
    useProjection: key => key === "compactionSettings" ? { auto: true, thresholdTokens: 262_144,
      effectiveThresholdTokens: null, presetThresholdTokens: 262_144 } : undefined });
  assert.equal(unknown.children.at(-1), "阈值 256K");
  assert.equal(unknown["data-compaction-remaining"], undefined);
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
    entry.factory(() => ({
      createElement: (tag, props, ...children) => ({ tag, ...props, children }),
      useSyncExternalStore: (_, read) => read(),
      useId: () => "threshold",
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
  const settings = { ...props, sessionKey: key, close() { closed++; } };
  const state = [];
  let index;
  const render = () => { index = 0; return props.tag(settings); };
  const fields = tree => [tree, ...(tree?.children ?? []).flat(Infinity).flatMap(fields)];
  const find = predicate => fields(render()).find(predicate);
  const submit = () => render().onSubmit({ preventDefault() {}, stopPropagation() {} });
  const mode = value => find(node => node?.type === "radio" && node.value === value);
  assert.equal(mode("global")?.checked, true);
  mode("custom").onChange();
  assert.equal(mode("custom").checked, true);
  const input = () => find(node => node?.["data-compaction-input"] !== undefined);
  assert.equal(find(node => node?.type === "submit").disabled, false);
  assert.equal(fields(render()).includes("globalLimit"), false);
  input().onChange({ target: { value: "0" } });
  assert.equal(find(node => node?.type === "submit").disabled, true);
  await submit();
  assert.equal(writes.length, 0);
  mode("global").onChange();
  input().onChange({ target: { value: "128" } });
  assert.equal(mode("custom").checked, true);
  assert.equal(fields(render()).includes("globalLimit"), true);
  assert.equal(input().value, "128");
  assert.ok(fields(render()).includes((131_072).toLocaleString()));
  assert.equal(writes.length, 0);
  await submit();
  assert.equal(closed, 1);
  assert.deepEqual(writes, [[[{ op: "set", path: ["sessionThresholds", key], value: 128 }], 3]]);
  saved.value.sessionThresholds = { [key]: 128 };
  saved.revision++;
  mode("global").onChange();
  assert.equal(input().value, "256");
  assert.equal(writes.length, 1);
  await submit();
  assert.deepEqual(writes[1], [[{ op: "unset", path: ["sessionThresholds", key] }], 4]);
  input().onChange({ target: { value: "512" } });
  find(node => node?.tag === "button" && node.children.includes("cancel")).onClick();
  assert.equal(closed, 3);
  assert.equal(writes.length, 2);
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

test("a restored checkpoint uses the newly installed preset even without a new request", async () => {
  async function restore(config, checkpoint) {
    const ctx = new Context();
    try {
      await ctx.plugin(SessionStore);
      await ctx.plugin(ProjectionRegistry);
      await ctx.sessionProjections.register(fixture(config));
      const session = new Session(SessionId("meter-resume"));
      const events = checkpoint ? [] : [{ ...requestHeader(), seq: 0 }];
      return ctx.sessionProjections.restore(checkpoint ?? {}, events, checkpoint ? 1 : 0, session.header, 0);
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
  await ctx.plugin(SessionStore);
  await ctx.plugin(ProjectionRegistry);
  const fiber = await ctx.plugin(await import("../settings.js"), { thresholdK: 256 });
  const definitions = new Map([["standard", { config: { plugins: [{ name: "@local/dsh-compaction-256k" }] } }]]);
  await ctx.sessionProjections.register(createCompactionSettingsProjection({ agentPresets: { definitions }, get: name => ctx.get(name) }));
  const restore = (id, checkpoint) => {
    const session = new Session(SessionId(id));
    const events = checkpoint ? [] : [{ ...requestHeader(), seq: 0 }, { ...requestHeader("other"), seq: 1 },
      { type: "request/context", data: { provider: "other", model: "k3", contextWindow: 1_048_576 }, seq: 2 }];
    return ctx.sessionProjections.restore(checkpoint ?? {}, events, checkpoint ? 3 : 0, session.header, 0);
  };
  const a = restore("first");
  const b = restore("second");
  const key = a.snapshot.values.compactionSettings.sessionKey;
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.notEqual(key, b.snapshot.values.compactionSettings.sessionKey);
  await fiber.update({ thresholdK: 384, sessionThresholds: { [key]: 128 } });
  assert.equal(restore("first", a.checkpoint).snapshot.values.compactionSettings.effectiveThresholdTokens, 131_072);
  assert.equal(restore("second", b.checkpoint).snapshot.values.compactionSettings.effectiveThresholdTokens, 393_216);
  await fiber.update({ thresholdK: 384 });
  assert.equal(restore("first", a.checkpoint).snapshot.values.compactionSettings.effectiveThresholdTokens, 393_216);
});

test("each delivered preset prices the same route in the engine and a fresh projection", async t => {
  const patch = fileURLToPath(new URL("../cordis.patch.yml", import.meta.url));
  const definitions = new Map(loadOverlayPatches("dsh", patch).filter(row => row.id?.startsWith("preset-"))
    .map(row => [row.config.id, row]));
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  await ctx.plugin(SessionStore);
  await ctx.plugin(ProjectionRegistry);
  const form = loadOverlayPatches("dsh", patch)[0].insert.find(row => row.id === "compaction-threshold");
  assert.ok(form, "a single profile setting drives all presets");
  const fiber = await ctx.plugin(await import(form.name), form.config ?? {});
  const get = name => ctx.get(name);
  await ctx.sessionProjections.register(createCompactionSettingsProjection({ agentPresets: { definitions }, get }));
  for (const preset of ["standard", "ptc", "minimal", "cordis"]) {
    const group = definitions.get(preset).config.plugins.find(p => p.id === "compaction");
    const config = group.config.find(row => row.id === "compaction-basic").config;
    const engine = new Engine({ reflect: { provide() {} }, on() {}, get }, config);
    await fiber.update({ thresholdK: 128 });
    assert.equal(engine.thresholdTokens, 131_072);
    const session = new Session(SessionId(`fresh-${preset}`));
    const { snapshot } = ctx.sessionProjections.restore({}, [
      { seq: 0, type: "request/header", data: { header: { config: { provider: "local", model: "fixture", maxTokens: 65_536 } } } },
      { seq: 1, type: "request/context", data: { provider: "local", model: "fixture", contextWindow: 922_000 } },
    ], 0, { ...session.header, agentPreset: preset }, 0);
    const settings = snapshot.values.compactionSettings;
    assert.equal(settings.thresholdTokens, engine.thresholdTokens);
    assert.equal(settings.effectiveThresholdTokens, Math.min(engine.thresholdTokens, 737_600));
    await fiber.update({});
    assert.equal(engine.thresholdTokens, 262_144);
  }
});

test("the host registry can load history and restore saved compaction state", async () => {
  const ctx = new Context();
  try {
    await ctx.plugin(SessionStore);
    await ctx.plugin(ProjectionRegistry);
    const session = new Session(SessionId("context-meter-history"));
    assert.deepEqual(ctx.sessionProjections.snapshot(session).values, {});
    const definition = fixture({
      thresholdTokens: 131_072,
      modelPolicies: [{ provider: "deepseek", model: "k3", thresholdRatio: 0.7 }],
    });
    await ctx.sessionProjections.register(definition);
    const legacy = { compactionSettings: { ver: 1, seq: 1, val: { available: true, thresholdTokens: 262_144 } } };
    assert.equal(ctx.sessionProjections.restoreFloor(legacy), 0);
    const replay = ctx.sessionProjections.restore(legacy, [
      { ...requestHeader(), seq: 0 },
      { type: "request/context", data: { provider: "deepseek", model: "k3", contextWindow: 1_048_576 }, seq: 1 },
    ], 0, session.header, 0);
    assert.equal(replay.snapshot.values.compactionSettings.effectiveThresholdTokens, 131_072);
    assert.equal(replay.checkpoint.compactionSettings.ver, 3);
    assert.equal(ctx.sessionProjections.restoreFloor({ compactionSettings: { ver: 2, seq: 1, val: { preset: "standard" } } }), 0);
    const initial = ctx.sessionProjections.snapshot(session);
    assert.equal(initial.values.compactionSettings.thresholdTokens, 131_072);
    const replayed = ctx.sessionProjections.restore({}, [{ ...requestHeader(), seq: 0 }], 0, session.header, 0);
    assert.equal(replayed.snapshot.values.compactionSettings.thresholdRatio, 0.7);
    const resumed = ctx.sessionProjections.restore(replayed.checkpoint, [], 1, session.header, 0);
    assert.deepEqual(resumed.snapshot.values, replayed.snapshot.values);
    assert.deepEqual(ctx.sessionProjections.viewCheckpoint(replayed.checkpoint), replayed.snapshot.values);
  } finally {
    await ctx.fiber.dispose();
  }
});
