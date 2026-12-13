import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import Engine from "../index.js";
import { exercisePressure } from "../scripts/check-pressure.mjs";

// The session-store and data provider are now peer services of the engine.
const sdk = createRequire(import.meta.url);

test("official pressure event and public Cordis service both use the guarded transaction", async () => {
  const { preStep, service } = await exercisePressure(Engine, sdk);
  assert.deepEqual(preStep, service);
  assert.equal(preStep.summaries, 1);
  assert.equal(preStep.checkpointOnlyCalls, 0);
});

test("the service check detects a regression even when pre-step succeeds", async () => {
  class Broken extends Engine {
    async compactIfNeeded(agent, trigger, signal) {
      if (agent.id.startsWith("pressure-service-")) return null;
      return super.compactIfNeeded(agent, trigger, signal);
    }
  }
  await assert.rejects(exercisePressure(Broken, sdk), /service expected one summary/);
});
