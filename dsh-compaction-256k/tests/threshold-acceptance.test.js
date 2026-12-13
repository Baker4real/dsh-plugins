import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

test("the smoke bundle creates a fresh Cordis session through the current registry without sending input", async () => {
  const { apply } = await import("../smoke/index.js");
  const stop = new Error("verified create request");
  const agents = { async create(options) {
    assert.equal(options.meta.agentPreset, "cordis");
    assert.match(options.sessionId, /^[a-f\d-]{36}$/);
    assert.equal(options.seed, undefined);
    throw stop;
  } };
  await assert.rejects(apply({ agents }), error => error === stop);
});

test("both linked entry points load with the previous budget export surface", async t => {
  const budget = new URL("../context-meter/budget.js", import.meta.url).href;
  const previous = `export { DEFAULT_THRESHOLD_TOKENS, pressureBudget } from ${JSON.stringify(budget)};`;
  const facade = `data:text/javascript,${encodeURIComponent(previous)}`;
  const observed = new Set();
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const result = next(specifier, context);
      if (result.url !== budget || context.parentURL === facade) return result;
      observed.add(context.parentURL);
      return { shortCircuit: true, url: facade };
    },
  });
  t.after(() => hooks.deregister());
  for (const path of ["../index.js", "../context-meter/index.js"]) {
    const entry = new URL(path, import.meta.url).href;
    await import(entry);
    assert.ok(observed.has(entry), `${path} loaded against the old interface`);
  }
  await assert.rejects(import(`data:text/javascript,${encodeURIComponent(`import { currentThreshold } from "${facade}";`)}`),
    /does not provide an export named.*currentThreshold/);
});

test("a visible meter is not proof that the session editor is ready", async () => {
  const { verifyObservation } = await import("../smoke/ui-observation.mjs");
  const expected = { scope: "session", thresholdK: 256 };
  const meter = { visible: true, budget: "host", scope: "session", configured: "262144", threshold: "131072",
    state: "normal", remaining: "25", text: "压缩剩余 25% · 本会话 256K", title: "设定阈值：256K，当前模型预计触发点：128K" };
  const dialog = { visible: true, mode: "custom", value: "256", sameRow: true };
  assert.equal(verifyObservation({ meter }, expected), true);
  assert.equal(verifyObservation({ meter }, { ...expected, typography: true }), false);
  const waiting = { ...meter, state: "waiting", remaining: "0", text: "等待重试 · 502 · 本会话 256K" };
  assert.equal(verifyObservation({ meter: waiting }, expected), true);
  assert.equal(verifyObservation({ meter: { ...waiting, state: "running" } }, expected), false);
  assert.equal(verifyObservation({ meter: { ...waiting, remaining: "12" } }, expected), false);
  assert.equal(verifyObservation({ meter: { ...meter, state: "normal", remaining: "0", text: "压缩剩余 <1% · 本会话 256K" } }, expected), true);
  for (const bad of [{ visible: false }, { state: undefined }, { remaining: "0", text: "压缩剩余 0% · 本会话 256K" },
    { budget: "legacy" }, { scope: "global" }, { configured: "131072" },
    { threshold: "300000" }, { remaining: null }, { text: "压缩剩余 25%" }, { text: "压缩剩余 25% · 本会话 1256K" }]) {
    assert.equal(verifyObservation({ meter: { ...meter, ...bad } }, expected), false);
  }
  const editor = { ...expected, dialog: true };
  assert.equal(verifyObservation({ meter, dialog }, editor), true);
  for (const bad of [null, { visible: false }, { mode: "global" }, { value: "128" }, { sameRow: false }]) {
    assert.equal(verifyObservation({ meter, dialog: bad && { ...dialog, ...bad } }, editor), false);
  }
});

test("dock typography matches the native context control, with separate semantic colors", async () => {
  const { matchesDock } = await import("../smoke/ui-observation.mjs");
  const native = { fontFamily: "system-ui", fontSize: "12px", fontWeight: "400", lineHeight: "20px", color: "gray" };
  assert.equal(matchesDock(native, native, "normal"), true);
  assert.equal(matchesDock(native, null, "normal"), false);
  for (const changed of [{ fontSize: "13px" }, { fontWeight: "500" }, { lineHeight: "18px" }, { color: "black" }]) {
    assert.equal(matchesDock({ ...native, ...changed }, native, "normal"), false);
  }
  assert.equal(matchesDock({ ...native, color: "red" }, native, "waiting"), true);
  assert.equal(matchesDock({ ...native, fontSize: "13px" }, native, "running"), false);
});
