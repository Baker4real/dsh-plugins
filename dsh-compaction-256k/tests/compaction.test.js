import test from "node:test";
import assert from "node:assert/strict";
import ConfigurableThresholdCompactionEngine from "../index.js";
import { BasicCompactionEngine } from "@deepseek-ai/dsh-compaction-basic";
import { Context } from "@deepseek-ai/cordis";
import { PersistedSessionDataService } from "@deepseek-ai/dsh-session-data-persisted";
import { SessionStore } from "@deepseek-ai/dsh-session-store";
import ProjectionRegistry from "@deepseek-ai/dsh-session-projection";

const services = new Context();
await services.plugin(PersistedSessionDataService);
await services.plugin(SessionStore);
await services.plugin(ProjectionRegistry);
test.after(() => services.fiber.dispose());

function fixture(contextWindow, totalTokens, config = {}, EngineClass = ConfigurableThresholdCompactionEngine) {
  const measurement = {
    totalTokens,
    nodes: [
      { seq: 0, tokens: 100, heuristicTokens: 100 },
      { seq: 1, tokens: 100, heuristicTokens: 100 },
    ],
  };
  const events = [
    { seq: 0, type: "assistant/message", data: { turn: 1, step: 1, message: { role: "assistant", id: "a0", content: [{ type: "text", text: "ok" }] } } },
    { seq: 1, type: "user/message", data: { role: "user", id: "u1", source: { kind: "user" }, content: [{ type: "text", text: "next" }] } },
  ];
  const session = {
    surface: { nodes: [0, 1], replaceGeneration: 0 },
    eventAt(seq) { return events[seq]; },
    deriveEventMessage(event) { return event.data.message ?? event.data; },
    requestContext() { return { contextWindow }; },
  };
  const ctx = {
    reflect: { provide: () => {} },
    sessionProjections: services.sessionProjections,
    tokenMeter: { measure: () => measurement },
    llm: { resolveModelInfo: async () => ({ context: { contextWindow } }), fileRequestText: () => "" },
    get: () => undefined,
  };
  const engine = new EngineClass(ctx, { auto: false, ...config });
  const ranges = [];
  engine.compactRange = async (start, end) => {
    ranges.push([start, end]);
    measurement.totalTokens = 0;
    return { shadowedSeqs: [0] };
  };
  const agent = { session };
  const header = { config: { provider: "test", model: "test", maxTokens: 0 } };
  session.requestHeader = () => header;
  return {
    engine,
    agent,
    header,
    ctx,
    measurement,
    session,
    ranges,
    compactCalls: () => ranges.length,
  };
}

test("each pressure check resolves its exact route once, including switches and missing capacity", async () => {
  const f = fixture(0, 200);
  const calls = [];
  const controller = new AbortController();
  const windows = new Map([["small", 262_144], ["large", 1_048_576]]);
  f.ctx.llm.resolveModelInfo = async (provider, model, signal) => {
    assert.equal(signal, controller.signal);
    calls.push([provider, model]);
    return windows.has(model) ? { context: { contextWindow: windows.get(model) } } : {};
  };
  const check = (model, switching) => f.engine.compactPressure(f.agent,
    { config: { ...f.header.config, model } }, controller.signal, switching);
  assert.deepEqual(await Promise.all([check("small", false), check("large", true)]), [null, null]);
  assert.equal(await check("large", false), null);
  await assert.rejects(check("unknown", true), /no context capacity/);
  assert.deepEqual(calls, [["test", "small"], ["test", "large"], ["test", "large"], ["test", "unknown"]]);
});

test("cancellation during model lookup prevents pruning or compaction even if the adapter resolves", async () => {
  const f = fixture(0, 300_000);
  const controller = new AbortController();
  f.ctx.llm.resolveModelInfo = async () => {
    controller.abort();
    return { context: { contextWindow: 1_048_576 } };
  };
  f.ctx.get = name => name === "toolResultPruner" ? { pruneSession: () => assert.fail("pruned after abort") } : undefined;
  await assert.rejects(f.engine.compactPressure(f.agent, f.header, controller.signal, false), { name: "AbortError" });
  assert.equal(f.compactCalls(), 0);
});

test("262,143 tokens stays below the default trigger on 500K and 1M windows", async (t) => {
  for (const contextWindow of [500_000, 1_048_576]) {
    await t.test(String(contextWindow), async () => {
      const { engine, agent, header, compactCalls } = fixture(contextWindow, 262_143);
      assert.equal(await engine.compactPressure(agent, header, new AbortController().signal, false), null);
      assert.equal(compactCalls(), 0);
    });
  }
});

test("262,144 tokens enters compaction on 500K and 1M windows", async (t) => {
  for (const contextWindow of [500_000, 1_048_576]) {
    await t.test(String(contextWindow), async () => {
      const { engine, agent, header, compactCalls } = fixture(contextWindow, 262_144);
      const result = await engine.compactPressure(agent, header, new AbortController().signal, false);
      assert.deepEqual(result, { shadowedSeqs: [0] });
      assert.equal(compactCalls(), 1);
    });
  }
});

test("thresholdTokens configures an absolute trigger without replacing the official pressure path", async () => {
  const below = fixture(1_048_576, 131_071, { thresholdTokens: 131_072 });
  assert.equal(await below.engine.compactPressure(below.agent, below.header, new AbortController().signal, false), null);
  assert.equal(below.compactCalls(), 0);

  const reached = fixture(1_048_576, 131_072, { thresholdTokens: 131_072 });
  const result = await reached.engine.compactPressure(reached.agent, reached.header, new AbortController().signal, false);
  assert.deepEqual(result, { shadowedSeqs: [0] });
  assert.equal(reached.compactCalls(), 1);
});

test("a profile edit changes the next pressure check on a running engine and clearing restores 256K", async t => {
  const host = new Context();
  t.after(() => host.fiber.dispose());
  const f = fixture(1_048_576, 131_072, { thresholdTokens: 262_144, retainTokens: undefined });
  f.ctx.get = name => host.get(name);
  const check = () => f.engine.compactPressure(f.agent, f.header, AbortSignal.timeout(1000), false);
  assert.equal(await check(), null);
  const settings = await host.plugin(await import("../settings.js"), {});
  await settings.update({ thresholdK: 128 });
  assert.equal(f.engine.thresholdTokens, 131_072);
  f.measurement.totalTokens = 131_071;
  assert.equal(await check(), null);
  f.measurement.totalTokens = 131_072;
  f.measurement.nodes[0].tokens = 100_000;
  f.measurement.nodes[1].tokens = 31_072;
  await check();
  assert.deepEqual(f.ranges, [[0, 0]]);
  await settings.update({ thresholdK: 456 });
  assert.equal(f.engine.thresholdTokens, 466_944);
  await settings.update({});
  assert.equal(f.engine.thresholdTokens, 262_144);
  await settings.update({ thresholdK: null });
  assert.equal(f.engine.thresholdTokens, 262_144);
  for (const thresholdK of [0, -5, 1.5, "128", Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => settings.resolveConfig({ thresholdK }), /thresholdK/);
  }
});

test("one session can pin a threshold without affecting another session on the same engine", async t => {
  const host = new Context();
  t.after(() => host.fiber.dispose());
  const settings = await host.plugin(await import("../settings.js"), { thresholdK: 256 });
  const f = fixture(1_048_576, 0);
  f.ctx.get = name => host.get(name);
  const check = async (id, totalTokens) => {
    f.measurement.totalTokens = totalTokens;
    const agent = { session: { ...f.session, id } };
    return f.engine.compactPressure(agent, f.header, AbortSignal.timeout(1000), false);
  };
  const key = host.get("compactionThreshold").sessionKey("alpha");
  const sessionThresholds = { [key]: 128 };
  await settings.update({ thresholdK: 256, sessionThresholds });
  assert.equal(await check("alpha", 131_071), null);
  assert.deepEqual(await check("alpha", 131_072), { shadowedSeqs: [0] });
  assert.equal(await check("beta", 131_072), null);
  await settings.update({ thresholdK: 384, sessionThresholds });
  assert.equal(await check("beta", 262_144), null);
  assert.deepEqual(await check("alpha", 131_072), { shadowedSeqs: [0] });
  await settings.update({ thresholdK: 384 });
  assert.equal(await check("alpha", 131_072), null);
  assert.deepEqual(await check("alpha", 393_216), { shadowedSeqs: [0] });
  assert.throws(() => settings.resolveConfig({ sessionThresholds: { [key]: -1 } }), /sessionThresholds/);
});

test("128K on a 1M model adapts only implicit retainTail retention during pressure and model switches", async () => {
  const signal = new AbortController().signal;
  const route = { provider: "test", model: "test" };
  for (const switching of [false, true]) {
    const f = fixture(1_048_576, 131_071, { thresholdTokens: 131_072, retainTail: true });
    f.header.config.maxTokens = 65_536;
    assert.equal(await f.engine.compactPressure(f.agent, f.header, signal, switching), null);
    f.measurement.totalTokens = 131_072;
    f.measurement.nodes[0].tokens = 100_000;
    f.measurement.nodes[1].tokens = 31_072;
    await f.engine.compactPressure(f.agent, f.header, signal, switching);
    assert.deepEqual(f.ranges, [[0, 0]]);
  }
  for (const explicit of [{ retainRatio: 0.16 }, { modelPolicies: [{ ...route, retainRatio: 0.16 }] }]) {
    const f = fixture(1_048_576, 1_000, { thresholdTokens: 131_072, retainTail: true, ...explicit });
    f.header.config.maxTokens = 65_536;
    await assert.rejects(f.engine.compactPressure(f.agent, f.header, signal, true), /retainTokens \(157286\).*131072/);
  }
  for (const config of [{ retainTail: true, retainTokens: 131_072 }, { retainTail: true, modelPolicies: [{ ...route, retainTokens: 131_073 }] }]) {
    assert.throws(() => fixture(1_048_576, 1_000, { thresholdTokens: 131_072, ...config }), /retainTokens.*thresholdTokens/);
  }
});

test("the installed engine admits a model switch using its adapter default output reservation when retainTail is enabled", async () => {
  const signal = new AbortController().signal;
  const target = { provider: "test", model: "large" };
  for (const explicit of [false, true]) {
    const hooks = new Map();
    const { ctx, agent } = fixture(1_048_576, 1_000);
    // The pre-step route inherits an explicit output limit from the last header.
    delete agent.session.requestHeader().config.maxTokens;
    ctx.llm.resolveModelInfo = async () => ({ context: { contextWindow: 1_048_576 }, defaultMaxTokens: 65_536 });
    ctx.on = (key, fn) => hooks.set(key, fn);
    new ConfigurableThresholdCompactionEngine(ctx, { thresholdTokens: 131_072, retainTail: true,
      ...(explicit ? { retainRatio: 0.16 } : {}),
    });
    const switching = hooks.get("agent/pre-step")({ agent, signal, modelSelection: target }, async () => target);
    if (explicit) await assert.rejects(switching, /retainTokens \(157286\).*131072/);
    else assert.equal(await switching, target);
  }
});

test("a route policy cannot overwrite an earlier absolute trigger", async () => {
  const { engine, agent, header, compactCalls } = fixture(1_048_576, 262_144, {
    modelPolicies: [{ provider: "test", model: "test", thresholdRatio: 0.5 }],
  });
  const result = await engine.compactPressure(agent, header, new AbortController().signal, false);
  assert.deepEqual(result, { shadowedSeqs: [0] });
  assert.equal(compactCalls(), 1);
});

test("the official pressure budget still applies when it is earlier than 256K", async () => {
  const below = fixture(262_144, 229_375);
  assert.equal(await below.engine.compactPressure(below.agent, below.header, new AbortController().signal, false), null);
  assert.equal(below.compactCalls(), 0);

  const reached = fixture(262_144, 229_376);
  const result = await reached.engine.compactPressure(reached.agent, reached.header, new AbortController().signal, false);
  assert.deepEqual(result, { shadowedSeqs: [0] });
  assert.equal(reached.compactCalls(), 1);
});

test("a non-binding absolute threshold is behaviorally identical to the official engine", async () => {
  for (const totalTokens of [449_999, 450_000]) {
    const official = fixture(500_000, totalTokens, {}, BasicCompactionEngine);
    const local = fixture(500_000, totalTokens, { thresholdTokens: 900_000 });
    const officialResult = await official.engine.compactPressure(official.agent, official.header, new AbortController().signal, false);
    const localResult = await local.engine.compactPressure(local.agent, local.header, new AbortController().signal, false);
    assert.deepEqual(localResult, officialResult);
    assert.deepEqual(local.ranges, official.ranges);
  }
});

test("an existing official budget conflict is not masked by default retention scaling", async () => {
  for (const Engine of [BasicCompactionEngine, ConfigurableThresholdCompactionEngine]) {
    const f = fixture(131_072, 1000, { retainTail: true, headroomTokens: 122_880, maxTokens: 65_536, minSummaryTokens: 1024 }, Engine);
    f.header.config.maxTokens = 57_344;
    await assert.rejects(f.engine.compactPressure(f.agent, f.header, new AbortController().signal, true),
      /retainTokens \(11796\).*8192/);
  }
  for (const Engine of [BasicCompactionEngine, ConfigurableThresholdCompactionEngine]) {
    const f = fixture(262_144, 1000, { thresholdRatio: 0.99, headroomTokens: 4096 }, Engine);
    await assert.rejects(f.engine.compactPressure(f.agent, f.header, new AbortController().signal, true),
      /minSummaryTokens/);
  }
});

test("official retention selects the same range on the absolute-threshold path", async () => {
  const official = fixture(1_048_576, 131_072, {
    thresholdRatio: 0.125,
    retainTail: true,
    retainTokens: 100,
  }, BasicCompactionEngine);
  const local = fixture(1_048_576, 131_072, {
    thresholdTokens: 131_072,
    retainTail: true,
    retainTokens: 100,
  });
  const officialResult = await official.engine.compactPressure(official.agent, official.header, new AbortController().signal, false);
  const localResult = await local.engine.compactPressure(local.agent, local.header, new AbortController().signal, false);
  assert.deepEqual(localResult, officialResult);
  assert.deepEqual(local.ranges, [[0, 0]]);
  assert.deepEqual(local.ranges, official.ranges);
});

test("overflow recovery prunes while step pressure matches the official engine path", async () => {
  async function run(EngineClass, config, trigger) {
    const value = fixture(1_048_576, 131_072, config, EngineClass);
    let pruneCalls = 0;
    value.ctx.get = (name) => name === "toolResultPruner" ? {
      pruneSession: () => { pruneCalls += 1; },
    } : undefined;
    const result = await value.engine.compactIfNeeded(value.agent, trigger, new AbortController().signal);
    return { result, pruneCalls, ranges: value.ranges };
  }

  const officialPressure = await run(BasicCompactionEngine, { thresholdRatio: 0.125 }, "pressure");
  const localPressure = await run(ConfigurableThresholdCompactionEngine, { thresholdTokens: 131_072 }, "pressure");
  assert.deepEqual(localPressure, officialPressure);
  assert.equal(localPressure.pruneCalls, 0);

  const officialOverflow = await run(BasicCompactionEngine, { thresholdRatio: 0.125 }, "context-overflow");
  const localOverflow = await run(ConfigurableThresholdCompactionEngine, { thresholdTokens: 131_072 }, "context-overflow");
  assert.deepEqual(localOverflow, officialOverflow);
  assert.equal(localOverflow.pruneCalls, 1);
});

test("overflow recovery and manual no-op behavior stay on the official engine path", async (t) => {
  await t.test("context-overflow", async () => {
    const official = fixture(1_048_576, 1_000, {}, BasicCompactionEngine);
    const local = fixture(1_048_576, 1_000, {});
    const signal = new AbortController().signal;
    const officialResult = await official.engine.compactIfNeeded(official.agent, "context-overflow", signal);
    const localResult = await local.engine.compactIfNeeded(local.agent, "context-overflow", signal);
    assert.deepEqual(localResult, officialResult);
    assert.deepEqual(local.ranges, official.ranges);
    assert.equal(local.compactCalls(), 1);
  });

  await t.test("compactNow with no useful range", async () => {
    async function run(EngineClass) {
      const value = fixture(1_048_576, 1_000, {}, EngineClass);
      value.measurement.nodes = value.measurement.nodes.slice(1);
      value.session.surface.nodes = value.session.surface.nodes.slice(1);
      let maintenanceCalls = 0;
      const agent = {
        ...value.agent,
        runMaintenance: async (callback) => {
          maintenanceCalls += 1;
          return callback(new AbortController().signal);
        },
      };
      const result = await value.engine.compactNow(agent, new AbortController().signal);
      return { result, maintenanceCalls };
    }
    const official = await run(BasicCompactionEngine);
    const local = await run(ConfigurableThresholdCompactionEngine);
    assert.deepEqual(local, official);
    assert.deepEqual(local, { result: null, maintenanceCalls: 1 });
  });
});
