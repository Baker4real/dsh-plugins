import assert from "node:assert/strict";
import test from "node:test";
import { Context } from "@deepseek-ai/cordis";
import { SessionId } from "@deepseek-ai/dsh-session";
import { PersistedSessionDataService } from "@deepseek-ai/dsh-session-data-persisted";
import { SessionStore } from "@deepseek-ai/dsh-session-store";
import ProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import { compactCheckpointSource } from "@deepseek-ai/dsh-compaction";
import Engine from "../index.js";
import { createCompactionSettingsProjection } from "../context-meter/index.js";

const K = 1024;
const text = tokens => [{ type: "text", text: "x".repeat(tokens * 4) }];

// Keep the actual Session, selection, commit and replacement. Only model output
// and the meter's provider overhead are deterministic for these fixtures.
async function conversation({ fixed = 24 * K, output = 8 * K, config = {} } = {}) {
  const services = new Context();
  test.after(() => services.fiber.dispose());
  await services.plugin(PersistedSessionDataService);
  await services.plugin(SessionStore);
  await services.plugin(ProjectionRegistry);
  const data = await services.sessionData.create(SessionId("history"));
  services.effect(() => () => data.close());
  const session = services.sessions.prepare(data, { mode: "create" });
  await data.flush();
  services.effect(() => services.sessions.enter(session));
  services.sessions.announce(session);
  session.append("turn/start", { turn: 1 });
  session.append("request/header", { header: { config: { provider: "test", model: "large", maxTokens: 65536 } } });
  const add = (tokens, source = { kind: "user" }) => session.append("user/message", {
    id: String(session.seq), role: "user", source, content: text(tokens),
  }, { surfaceOp: "append" }).seq;
  const addReply = (tokens) => session.append("assistant/message", {
    turn: 1, step: 1, message: { role: "assistant", id: String(session.seq), content: text(tokens) },
  }, { surfaceOp: "append" }).seq;
  const estimateMessage = message => Math.ceil(message.content.reduce((n, part) =>
    n + (part.type === "tool-call" ? part.arguments.length : part.text.length), 0) / 4);
  const measure = (current = session) => {
    const nodes = current.surface.nodes.map(seq => {
      const tokens = estimateMessage(current.deriveEventMessage(current.eventAt(seq)));
      return { seq, tokens, heuristicTokens: tokens };
    });
    const surfaceTokens = nodes.reduce((sum, node) => sum + node.tokens, 0);
    return { totalTokens: fixed + surfaceTokens, surfaceTokens, nodes };
  };
  const ctx = {
    reflect: { provide() {} }, get: () => undefined, waterfall: (_name, _event, next) => next(),
    sessionProjections: services.sessionProjections,
    llm: { resolveModelInfo: async () => ({ context: { contextWindow: 922_000 } }), fileRequestText: () => "" },
    tokenMeter: { measure, estimateMessage },
  };
  const engine = new Engine(ctx, { auto: false, ...config });
  const requests = [];
  engine.summarize = async input => {
    requests.push(input.messages.length);
    return { provider: "test", model: "large", summary: text(typeof output === "function" ? output(requests.length) : output) };
  };
  const agent = { session, options: {} };
  const check = () => engine.compactIfNeeded(agent, "pressure", AbortSignal.timeout(2000));
  return { add, addReply, session, agent, requests, check, measure, engine, ctx };
}

test("the Cordis compaction service guards the framed summary through the caller's service proxy", async t => {
  const f = await conversation({ output: n => n === 1 ? 149 * K : 8 * K });
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  ctx.provide("sessions", {});
  ctx.provide("sessionProjections", f.ctx.sessionProjections);
  ctx.provide("tokenMeter", f.ctx.tokenMeter);
  ctx.provide("llm", f.ctx.llm);
  class LocalEngine extends Engine {
    async summarize(input) { return f.engine.summarize(input); }
  }
  await ctx.plugin(LocalEngine, { auto: false });
  f.addReply(150 * K);
  f.add(100 * K);
  const run = () => ctx.compaction.compactIfNeeded(f.agent, "pressure", AbortSignal.timeout(2000));
  const before = [...f.session.surface.nodes];
  await assert.rejects(run(), /insufficient savings/);
  assert.deepEqual(f.session.surface.nodes, before);
  assert.ok((await run()) === null, "unexpected service compaction");
  assert.equal(f.requests.length, 1);
  const newest = f.add(16 * K);
  assert.ok(await run());
  assert.equal(f.session.surface.nodes.at(-1), newest);
  assert.ok((await run()) === null, "unexpected service compaction");
  assert.equal(f.requests.length, 2);
});

test("below threshold a pressure check only prices the session once", async () => {
  const f = await conversation();
  f.add(8192);
  let reads = 0;
  f.ctx.tokenMeter.measure = session => {
    reads++;
    return f.measure(session);
  };
  assert.ok((await f.check()) === null, "unexpected pressure compaction");
  assert.equal(reads, 1);
  assert.equal(f.requests.length, 0);
});

test("256K pressure compacts answered history into a checkpoint with recent-messages quote by default", async () => {
  const f = await conversation({ fixed: 24 * K });
  f.add(8098, compactCheckpointSource("earlier"));
  for (let i = 0; i < 30; i++) { f.add(4 * K); f.addReply(4 * K); }
  const latest = f.add(3 * K);
  const result = await f.check();
  assert.ok(result.shadowedSeqs.length > 1);
  assert.equal(f.session.surface.nodes.at(-1), latest);
  const after = f.measure().totalTokens;
  assert.ok(after < 256 * K, `pressure after compaction: ${after}`);
  const checkpointEvent = f.session.eventAt(f.session.surface.nodes[0]);
  assert.match(checkpointEvent.data.content.at(-1).text, /<recent-messages>/);
  assert.ok((await f.check()) === null, "unexpected pressure compaction");
  assert.equal(f.requests.length, 1);
});

test("retainTail: true keeps 128–160K including fixed costs, with the newest user input intact", async () => {
  // Large discrepancy between route usage and the priced history, as on a long session.
  const f = await conversation({ fixed: 124 * K, config: { retainTail: true } });
  f.add(8098, compactCheckpointSource("earlier"));
  for (let i = 0; i < 18; i++) { f.add(4 * K); f.addReply(4 * K); }
  const latest = f.add(3 * K);
  const result = await f.check();
  assert.ok(result.shadowedSeqs.length > 1);
  assert.equal(f.session.surface.nodes.at(-1), latest);
  const after = f.measure().totalTokens;
  assert.ok(after >= 128 * K && after <= 160 * K, `pressure after compaction: ${after}`);
  assert.ok((await f.check()) === null, "unexpected pressure compaction");
  assert.equal(f.requests.length, 1);
});

test("a checkpoint alone is never re-summarized while a large recent message occupies the budget", async () => {
  const f = await conversation({ fixed: 124 * K, output: 2 * K });
  f.add(8098, compactCheckpointSource("previous"));
  f.add(145 * K);
  for (let n = 0; n < 3; n++) {
    assert.ok((await f.check()) === null, "unexpected pressure compaction");
    f.add(256);
  }
  assert.deepEqual(f.requests, []);
  f.addReply(20 * K);
  await f.check();
  assert.equal(f.requests.length, 1);
});

test("a near-copy cannot replace history and repeated automatic checks wait for new input", async () => {
  const f = await conversation({ fixed: 24 * K, output: attempt => attempt === 1 ? 133 * K : 8 * K });
  f.addReply(134 * K);
  f.add(104 * K);
  const before = [...f.session.surface.nodes];
  await assert.rejects(f.check(), /insufficient savings/);
  assert.deepEqual(f.session.surface.nodes, before);
  assert.equal(f.session.eventAt(f.session.seq - 1).type, "compaction/end");
  f.add(200);
  assert.ok((await f.check()) === null, "unexpected pressure compaction");
  assert.equal(f.requests.length, 1);
  f.add(20 * K);
  await f.check();
  assert.equal(f.requests.length, 2);
});

test("retry guidance follows the live engine's cooldown, never a replayed failure alone", async () => {
  const f = await conversation({ output: attempt => attempt === 1 ? 133 * K : 8 * K });
  let live = f.agent;
  const definitions = new Map([["standard", { config: { plugins: [{ name: "@local/dsh-compaction-256k" }] } }]]);
  const def = createCompactionSettingsProjection({
    get: key => key === "agents" ? { get: id => id === f.session.id ? live : undefined } : undefined,
    agentPresets: { definitions, serviceFor: agent => agent === f.agent ? f.engine : undefined },
  });
  const handle = await f.ctx.sessionProjections.register(def);
  const view = () => def.wire.viewSchema.parse(def.wire.view(handle.stateOf(f.session)));
  f.session.append("request/context", { provider: "test", model: "large", contextWindow: 922000 });
  f.addReply(134 * K);
  f.add(104 * K);
  await assert.rejects(f.check(), /insufficient savings/);
  assert.equal(view().failure, "savings");
  assert.equal(view().retryAt, 278 * K);
  live = undefined;
  assert.equal(view().retryAt, undefined);
  live = f.agent;
  f.add(20 * K);
  await f.check();
  assert.equal(view().failure, undefined);
  assert.equal(view().retryAt, undefined);
});

test("a few small records after a checkpoint do not restart the summary loop", async () => {
  const f = await conversation({ fixed: 124 * K, output: 3 * K });
  f.add(8098, compactCheckpointSource("previous"));
  f.addReply(300);
  f.add(145 * K);
  assert.ok((await f.check()) === null, "unexpected pressure compaction");
  assert.deepEqual(f.requests, []);
  f.addReply(24 * K);
  await f.check();
  assert.equal(f.requests.length, 1);
});

test("cancellation after generation preserves the original surface and permits another attempt", async () => {
  const f = await conversation();
  f.addReply(150 * K);
  f.add(100 * K);
  const before = [...f.session.surface.nodes];
  const controller = new AbortController();
  const summarize = f.engine.summarize;
  f.engine.summarize = async input => {
    const result = await summarize(input);
    controller.abort();
    return result;
  };
  await assert.rejects(f.engine.compactIfNeeded(f.agent, "pressure", controller.signal), { name: "AbortError" });
  assert.deepEqual(f.session.surface.nodes, before);
  f.engine.summarize = summarize;
  assert.ok(await f.check());
  assert.equal(f.requests.length, 2);
});

test("dropping below the trigger clears a failure even if growth has not reached the retry budget", async () => {
  const f = await conversation({ output: n => {
    if (n === 1) throw new Error("provider offline");
    return 8 * K;
  } });
  f.addReply(140 * K);
  f.add(96 * K);
  await assert.rejects(f.check(), /provider offline/);
  assert.ok((await f.check()) === null, "unexpected pressure compaction");
  const key = { value: 384 * K };
  f.ctx.get = name => name === "compactionThreshold" ? { tokens: () => key.value } : undefined;
  assert.ok((await f.check()) === null, "unexpected pressure compaction");
  key.value = 256 * K;
  assert.ok(await f.check());
  assert.equal(f.requests.length, 2);
});

test("a failed summary does not block a different session or provider-confirmed overflow recovery", async () => {
  const f = await conversation({ output: n => n === 1 ? 151 * K : 8 * K });
  const second = await conversation();
  for (const item of [f, second]) {
    item.addReply(150 * K);
    item.add(100 * K);
  }
  await assert.rejects(f.check(), /summary is not smaller/);
  assert.ok((await f.check()) === null, "unexpected pressure compaction");
  assert.ok(await f.engine.compactIfNeeded(second.agent, "pressure", AbortSignal.timeout(2000)));
  assert.ok(await f.engine.compactIfNeeded(f.agent, "context-overflow", AbortSignal.timeout(2000)));
  assert.equal(f.requests.length, 3);
});

test("a valid official budget allows a retry before the local cooldown expires", async () => {
  const f = await conversation({ output: n => n === 1 ? 150 * K : 8 * K });
  f.addReply(150 * K);
  f.add(100 * K);
  await assert.rejects(f.check(), /summary is not smaller/);
  assert.ok((await f.check()) === null, "unexpected pressure compaction");
  // 304K window minus 32K headroom gives a 272K official pressure boundary (<= 274K current total).
  f.ctx.llm.resolveModelInfo = async () => ({ context: { contextWindow: 304 * K } });
  assert.ok(await f.check());
  assert.equal(f.requests.length, 2);
});

test("a tool call and all its results stay together across the retained-tail boundary", async () => {
  const f = await conversation({ config: { retainTail: true } });
  f.addReply(139 * K);
  const call = f.session.append("assistant/message", {
    turn: 1, step: 1, message: { role: "assistant", id: "call", content: [
      ...text(4 * K), { type: "tool-call", name: "read", id: "one", arguments: "{}" },
    ] },
  }, { surfaceOp: "append" });
  const reply = f.session.append("tool/result", { turn: 1, step: 1, message: {
    role: "tool", id: "reply", source: { kind: "tool", callId: "one", name: "read" },
    toolCallId: "one", toolName: "read", content: text(4 * K), isError: false,
  } }, { surfaceOp: "append" });
  const latest = f.add(100 * K);
  assert.ok(await f.check());
  assert.deepEqual(f.session.surface.nodes.slice(-3), [call.seq, reply.seq, latest]);
});
