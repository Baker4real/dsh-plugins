import { createPwshGuardTool, createPwshPreflight } from "./pwsh-guard.js";
import {
  PROMPT_FILE_SCHEDULE_ID, DailyUpdatePromptFileError, createScheduleEditTool, createScheduleViewTool,
  projectScheduleResult, readCanonical,
} from "./schedule-tools.js";

export const inject = ["tools", "agents"];

function compactJobs(jobs) {
  const active = [];
  const finished = [];
  for (const { id, status } of jobs) {
    const group = status === "running" || status === "stopping" ? active : finished;
    group.push({ id, status });
  }
  return active.concat(finished);
}

function renderJobs(jobs) {
  return [{
    type: "text",
    text: jobs.length === 0 ? "(no background jobs)" : jobs.map(({ id, status }) => `${id} ${status}`).join("\n"),
  }];
}

function createJobListTool(original) {
  return {
    ...original,
    description: "List your background job IDs and statuses, with running and stopping jobs first.",
    output: {
      ...original.output,
      schema: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: { id: { type: "string" }, status: { type: "string" } },
          required: ["id", "status"],
        },
      },
      render: (_args, jobs) => renderJobs(jobs),
    },
    async execute(args, exec) {
      return compactJobs(await original.execute(args, exec));
    },
  };
}

/** Capture the originals before scoped same-name registration; wrappers never resolve themselves at execution time. */
export function registerDailyUpdateGuards(ctx, agent, options = {}) {
  const disposers = [];
  try {
    for (const [name, wrap] of [
      ["schedule_view", createScheduleViewTool],
      ["schedule_edit", createScheduleEditTool],
      ["pwsh", createPwshGuardTool],
      ["job_list", createJobListTool],
    ]) {
      const original = ctx.tools.get(name, agent);
      if (original === undefined) continue;
      disposers.push(ctx.tools.register(wrap(original, options)));
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) dispose();
    throw error;
  }
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    for (const dispose of disposers.reverse()) dispose();
  };
}

export function apply(ctx) {
  mountDailyUpdateGuards(ctx);
}

export function mountDailyUpdateGuards(ctx, { launcherIdSha256, readPromptFile } = {}) {
  const agentDisposers = new Set();
  // PTC exposes only run_code. Its admitted bindings use the same dispatch pipeline.
  const preflights = new WeakMap();
  const canonicalEdits = new WeakMap();
  ctx.on("tools/execute", async (exec, next) => {
    if (!exec.parent) return next();
    const args = exec.arguments;
    if (exec.definition?.name === "pwsh") {
      const owner = exec.agent ?? ctx;
      if (!preflights.has(owner)) preflights.set(owner, createPwshPreflight());
      await preflights.get(owner)(args?.command, exec.signal);
    } else if (exec.definition?.name === "schedule_edit") {
      if (args?.promptFile !== undefined) {
        throw new DailyUpdatePromptFileError("promptFile requires native schedule_edit. Under run_code use an explicit prompt.");
      }
      if (args?.id === PROMPT_FILE_SCHEDULE_ID && args.action === "update" && args.full !== true) {
        canonicalEdits.set(exec, await readCanonical(readPromptFile));
        exec.signal.throwIfAborted();
      }
    }
    return next();
  });
  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    if (!exec.parent || result.isError || decision.kind !== "accept" ||
        Object.hasOwn(decision, "value") || Object.hasOwn(decision, "content")) return decision;
    if (exec.definition?.name === "job_list" && Array.isArray(result.value)) {
      return { ...decision, content: renderJobs(compactJobs(result.value)) };
    }
    if (exec.definition?.name !== "schedule_view" && exec.definition?.name !== "schedule_edit") return decision;
    // The binding schema requires prompt. Only project inspect(task), never mutate the program's value.
    const canonical = canonicalEdits.get(exec);
    const projected = await projectScheduleResult(result.value, {
      full: exec.arguments?.full === true, edit: exec.definition.name === "schedule_edit",
      launcherIdSha256, loadCanonical: () => canonical ?? readCanonical(readPromptFile),
    });
    if (projected === result.value) return decision;
    return { ...decision, content: [{ type: "text", text: JSON.stringify(projected) }] };
  });
  const installAgent = (agent) => {
    let effectDisposer;
    effectDisposer = agent.ctx.effect(() => {
      const disposeGuards = registerDailyUpdateGuards(agent.ctx, agent, { launcherIdSha256, readPromptFile });
      return () => {
        disposeGuards();
        agentDisposers.delete(effectDisposer);
      };
    }, "daily-update-guards: agent tools");
    agentDisposers.add(effectDisposer);
  };
  const disposeAgents = () => {
    for (const dispose of [...agentDisposers].reverse()) dispose();
    agentDisposers.clear();
  };
  ctx.on("agent/created", ({ agent }) => installAgent(agent));
  try {
    for (const agent of ctx.agents.list()) installAgent(agent);
    ctx.effect(() => disposeAgents, "daily-update-guards: remaining agent tools");
  } catch (error) {
    disposeAgents();
    throw error;
  }
}

export { createPwshGuardTool, hasUnsafeCheckedPowerShellCommand, UnsafeCheckedPowerShellError } from "./pwsh-guard.js";
export {
  CANONICAL_PROMPT_FILE,
  PROMPT_FILE_SCHEDULE_ID,
  DailyUpdatePromptFileError,
  createScheduleEditTool,
  createScheduleViewTool,
  promptPreview,
} from "./schedule-tools.js";
