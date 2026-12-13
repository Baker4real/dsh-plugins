import test from "node:test";
import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import AgentRegistry from "@deepseek-ai/dsh-agent";
import AgentLoop from "@deepseek-ai/dsh-agent-loop";
import LocalJobRegistry from "@deepseek-ai/dsh-jobs-local";
import LlmRuntime from "@deepseek-ai/dsh-llm";
import { SessionId } from "@deepseek-ai/dsh-session";
import SessionStore from "@deepseek-ai/dsh-session-store";
import SessionData from "@deepseek-ai/dsh-session-data-persisted";
import ProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import * as NativeRegistry from "@deepseek-ai/dsh-tool-registry-native";
import * as NativeJobs from "@deepseek-ai/dsh-tool-jobs";
import * as ScheduleTools from "@deepseek-ai/dsh-tool-schedule";
import ToolsService from "@deepseek-ai/dsh-tools";
import * as DailyUpdateGuards from "../index.js";
import { launcherIdSha256, TARGET_ID } from "./fixtures.js";

test("desktop native jobs stay owner-scoped and schedule extensions work for existing and new agents", async () => {
  assert.ok(process.versions.electron, "Use the installed Electron runtime and Host resolution loader.");
  const ctx = new Context();
  const handles = [];
  const outcomes = [];
  try {
    await ctx.plugin(SessionStore);
    await ctx.plugin(SessionData);
    await ctx.plugin(ProjectionRegistry);
    await ctx.plugin(AgentRegistry);
    await ctx.plugin(SystemPrompt, {});
    await ctx.plugin(LlmRuntime);
    await ctx.plugin(ToolsService, {});
    await ctx.plugin(NativeRegistry);
    await ctx.plugin(LocalJobRegistry, {});
    await ctx.plugin(NativeJobs, { completionDelivery: "quiet", inlineOutputBytes: 0 });
    await ctx.plugin(AgentLoop, {});
    const id = TARGET_ID;
    const prompt = "daily schedule fixture";
    const launcher = `请先读取 ${DailyUpdateGuards.CANONICAL_PROMPT_FILE} 全文`;
    const task = { id, kind: "at", title: "fixture", prompt: launcher,
      status: "active", scheduledAt: "2030-02-03T11:00:00Z", target: { kind: "session", sessionId: "fixture" } };
    const edits = [];
    ctx.provide("schedule", {
      deliveryLimits: () => ({ newSessionIntervalSeconds: 60 }),
      view: async request => ({ ...task, id: request.id }),
      edit: async request => { edits.push(request); return { ...task, id: request.id, prompt }; },
    });
    await ctx.plugin(ScheduleTools);
    let reads = 0;
    const readPromptFile = async file => {
      assert.equal(file, DailyUpdateGuards.CANONICAL_PROMPT_FILE);
      reads++;
      return Buffer.from(`${prompt}\n`);
    };

    async function createAgent(id) {
      const handle = await ctx.agents.create({ sessionId: SessionId(id), agentOptions: { provider: "fixture", model: "fixture" } });
      handles.push(handle);
      return handle.agent;
    }
    function startJob(agent, label, done) {
      const pending = Promise.withResolvers();
      outcomes.push(pending.resolve);
      return ctx.jobs.start({
        kind: "bash", label, owner: agent.id,
        run: () => ({ cancel() {}, done: done ?? pending.promise }),
      });
    }
    const results = new Map();
    ctx.on("tools/result", (exec, result) => results.set(exec.callId, result));
    async function execute(agent, id, name, args) {
      await ctx.tools.execute({ calls: [{ type: "tool-call", id, name, arguments: JSON.stringify(args) }], agent, signal: new AbortController().signal });
      const result = results.get(id);
      assert.ok(result, `${name} did not emit a result`);
      assert.equal(result.isError, false, JSON.stringify(result));
      return result;
    }

    const first = await createAgent("job-list-existing-agent");
    const doneId = startJob(first, "NATIVE LABEL " + "long command ".repeat(100), Promise.resolve({ status: "completed", result: "fixture output" }));
    await new Promise(resolve => setImmediate(resolve));
    const runningId = startJob(first, "running test label");
    const native = await execute(first, "jobs-before", "job_list", {});
    assert.deepEqual(native.value.map(job => job.id), [doneId, runningId]);
    assert.match(native.content[0].text, /NATIVE LABEL /);

    const guard = ctx.plugin({ inject: DailyUpdateGuards.inject,
      apply: scope => DailyUpdateGuards.mountDailyUpdateGuards(scope, { launcherIdSha256, readPromptFile }),
    });
    await guard;
    const second = await createAgent("job-list-new-agent");
    const empty = await execute(second, "jobs-empty", "job_list", {});
    assert.deepEqual(empty.value, []);
    assert.deepEqual(empty.content, [{ type: "text", text: "(no background jobs)" }]);
    const otherId = startJob(second, "separate owner's job");
    const firstList = await execute(first, "jobs-first", "job_list", {});
    assert.deepEqual(firstList.value, [{ id: runningId, status: "running" }, { id: doneId, status: "completed" }]);
    assert.deepEqual(firstList.content, [{ type: "text", text: `${runningId} running\n${doneId} completed` }]);
    const secondList = await execute(second, "jobs-second", "job_list", {});
    assert.deepEqual(secondList.value, [{ id: otherId, status: "running" }]);
    const output = await execute(first, "jobs-output", "job_output", { job_id: doneId });
    assert.match(output.content[0].text, /fixture output/);

    const view = await execute(first, "task-view", "schedule_view", { id });
    assert.equal(view.value.promptMatchesCanonical, false);
    assert.equal(view.value.promptReferencesCanonical, true);
    assert.equal(Object.hasOwn(view.value, "prompt"), false);
    const other = await execute(first, "task-copy", "schedule_view", { id: `${id}-copy` });
    assert.equal(Object.hasOwn(other.value, "canonicalPromptSha256"), false);
    assert.equal(reads, 1);
    const full = await execute(first, "task-full", "schedule_view", { id, full: true });
    assert.equal(full.value.prompt, launcher);
    const update = { id: DailyUpdateGuards.PROMPT_FILE_SCHEDULE_ID, action: "update", promptFile: DailyUpdateGuards.CANONICAL_PROMPT_FILE };
    const denied = ctx.tools.guard(exec => exec.name === "schedule_edit" ? "existing guard" : undefined);
    const { results: blocked } = await ctx.tools.execute({ agent: second, signal: new AbortController().signal,
      calls: [{ id: "denied-edit", type: "tool-call", name: "schedule_edit", arguments: JSON.stringify(update) }] });
    assert.equal(blocked[0].result.isError, true);
    assert.equal(edits.length, 0);
    denied();
    const edited = await execute(second, "task-update", "schedule_edit", update);
    assert.equal(edited.value.promptMatchesCanonical, true);
    assert.deepEqual(edits, [{ id: update.id, action: "update", patch: { prompt: `${prompt}\n` } }]);

    await guard.dispose();
    const restored = await execute(first, "jobs-restored", "job_list", {});
    assert.deepEqual(restored.value, native.value);
    assert.deepEqual(restored.content, native.content);
  } finally {
    for (const finish of outcomes) finish({ status: "completed" });
    for (const handle of handles) await handle.dispose();
    await ctx.fiber.dispose();
  }
});
