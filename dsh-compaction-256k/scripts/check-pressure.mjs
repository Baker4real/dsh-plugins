import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Run the same checks with the pinned SDK and with the installed Desktop SDK.
// Only the model is local. No live profile, stored session or provider is used.
export async function exercisePressure(Engine, sdk) {
  const { Context } = sdk("@deepseek-ai/cordis");
  const { SessionId } = sdk("@deepseek-ai/dsh-session");
  const { SessionStore } = sdk("@deepseek-ai/dsh-session-store");
  const { compactCheckpointSource } = sdk("@deepseek-ai/dsh-compaction");
  const ctx = new Context();
  let calls = 0;
  try {
    await ctx.plugin(sdk("@deepseek-ai/dsh-session-data-persisted").PersistedSessionDataService);
    await ctx.plugin(SessionStore);
    await ctx.plugin(sdk("@deepseek-ai/dsh-session-projection").default);
    await ctx.plugin(sdk("@deepseek-ai/dsh-token-meter").TokenMeter);
    ctx.provide("llm", {
      imageRequestPricing: () => undefined,
      fileRequestText: () => "",
      resolveModelInfo: async () => ({ context: { contextWindow: 922_000 } }),
      async *stream(request) {
        calls++;
        assert.equal(request.purpose, "compaction");
        const block = { type: "text", text: "x".repeat(32768) };
        yield { type: "block-start", index: 0, blockType: "text" };
        yield { type: "text-delta", index: 0, textDelta: block.text };
        yield { type: "block-end", index: 0, block };
        yield { type: "finish", reason: { kind: "stop" } };
      },
    });
    await ctx.plugin(Engine, { thresholdTokens: 262144 });
    const config = { provider: "fixture", model: "local", maxTokens: 65536 };
    async function check(route, checkpointOnly) {
      const data = await ctx.sessionData.create(SessionId(`pressure-${route}-${checkpointOnly}`));
      ctx.effect(() => () => data.close());
      const session = ctx.sessions.prepare(data, { mode: "create" });
      await data.flush();
      ctx.effect(() => ctx.sessions.enter(session));
      ctx.sessions.announce(session);
      const agent = { session, id: session.id, options: {} };
      session.append("turn/start", { turn: 1 });
      session.append("request/header", { header: { config } });
      const addUser = (tokens, source = { kind: "user" }) => session.append("user/message", {
        role: "user", source, id: String(session.seq), content: [{ type: "text", text: "x".repeat(tokens * 4) }],
      }, { surfaceOp: "append" }).seq;
      let stepCounter = 0;
      const addAssistant = (tokens) => {
        const step = ++stepCounter;
        session.append("step/start", { turn: 1, step });
        const seq = session.append("assistant/message", {
          turn: 1, step, message: {
            role: "assistant", id: String(session.seq),
            source: { kind: "model", provider: config.provider, model: config.model },
            content: [{ type: "text", text: "x".repeat(tokens * 4) }],
          },
        }, { surfaceOp: "append" }).seq;
        session.append("step/end", { turn: 1, step });
        return seq;
      };
      addUser(8098, compactCheckpointSource("previous"));
      if (!checkpointOnly) for (let n = 0; n < 32; n++) { addUser(4096); addAssistant(4096); }
      const latest = addUser(checkpointOnly ? 270 * 1024 : 2048);
      const before = ctx.tokenMeter.measure(session).totalTokens;
      assert.ok(before >= 262144, `${route} fixture did not reach the trigger`);
      const initialCalls = calls;
      for (const step of [1, 2]) {
        const signal = AbortSignal.timeout(5000);
        if (route === "preStep") {
          const decision = await ctx.waterfall("agent/pre-step", {
            agent, turn: 1, step, messages: [], signal, modelSelection: config,
          }, async () => ({ kind: "enter", messages: [] }));
          assert.equal(decision.kind, "enter");
        } else {
          await ctx.compaction.compactIfNeeded(agent, "pressure", signal);
        }
        assert.equal(session.surface.nodes.at(-1), latest, `${route} lost the latest input`);
        assert.equal(calls - initialCalls, checkpointOnly ? 0 : 1,
          checkpointOnly ? `${route} rewrote a checkpoint` : `${route} expected one summary by step ${step}`);
      }
      const after = ctx.tokenMeter.measure(session).totalTokens;
      if (checkpointOnly) assert.equal(after, before);
      else assert.ok(after < 262144 && after > 0, `${route} pressure after compaction: ${after}`);
      return { before, after, summaries: calls - initialCalls };
    }
    const result = {};
    for (const route of ["preStep", "service"]) {
      const normal = await check(route, false);
      const checkpoint = await check(route, true);
      result[route] = { ...normal, checkpointOnlyCalls: checkpoint.summaries };
    }
    return result;
  } finally {
    await ctx.fiber.dispose();
  }
}

// Only loaded in the isolated Electron check process, never in the live Host.
export async function checkDesktopPressure(resources, project) {
  const sdk = createRequire(join(resources, "app.asar", "dsh", "package.json"));
  const entry = pathToFileURL(join(project, "index.js")).href;
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL !== entry || !name.startsWith("@deepseek-ai/")) return next(name, context);
      return { url: pathToFileURL(sdk.resolve(name)).href, shortCircuit: true };
    },
  });
  try {
    const { default: Engine } = await import(entry);
    assert.ok(Engine.prototype instanceof sdk("@deepseek-ai/dsh-compaction-basic").BasicCompactionEngine,
      "engine did not inherit the Desktop SDK");
    return await exercisePressure(Engine, sdk);
  } finally {
    hooks.deregister();
  }
}
