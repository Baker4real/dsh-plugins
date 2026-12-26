import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

export const inject = ["agents", "agentPresets", "sessionProjections", "tools"];

const ENGINE_PACKAGE = "@local/dsh-compaction-256k";

function flattenRows(rows, found = []) {
  for (const row of rows ?? []) {
    if (row.group === true) flattenRows(row.config, found);
    else found.push(row);
  }
  return found;
}

// Compare the running engine and projection against the profile or preset fallback.
function declaredThresholdTokens(ctx, sessionId) {
  const plugins = ctx.agentPresets.definitions.get("cordis")?.config.plugins;
  return ctx.get("compactionThreshold")?.tokens(sessionId)
    ?? flattenRows(plugins).find((row) => row.name === ENGINE_PACKAGE)?.config?.thresholdTokens ?? null;
}

async function verifyCompactInspect(ctx, agent) {
  const fullTool = ctx.tools.get("cordis_inspect", agent);
  const compactTool = ctx.tools.get("cordis_inspect_compact", agent);
  if (fullTool === undefined || compactTool === undefined) {
    return { status: "fail", error: "full or compact Inspect tool is unavailable" };
  }
  const exec = { agent, signal: AbortSignal.timeout(20_000) };
  const comparisons = [];
  for (const query of [
    { platform: "host", provider: "Service", method: "listService", input: {} },
    { platform: "client", provider: "Slots", method: "listSubTree", input: {} },
  ]) {
    const full = await fullTool.execute({ query }, exec);
    const compact = await compactTool.execute(query, exec);
    const fullChars = JSON.stringify(full).length;
    const compactChars = JSON.stringify(compact).length;
    comparisons.push({
      provider: query.provider,
      fullChars,
      compactChars,
      reductionPercent: Math.round((1 - compactChars / fullChars) * 100),
      compact: compact.data.compact !== undefined,
      hasReferencedTypes: Object.hasOwn(compact.data, "referencedTypes"),
    });
  }
  return {
    status: comparisons.every((item) => item.compact && !item.hasReferencedTypes && item.compactChars < item.fullChars)
      ? "pass"
      : "fail",
    comparisons,
  };
}

export async function apply(ctx) {
  const sessionId = randomUUID();
  const resultPath = "D:/agents/run-evidence/dsh-compaction-256k/smoke-result.json";
  let result;
  const handle = await ctx.agents.create({
    sessionId,
    meta: { cwd: "D:/agents/projects/misc", agentPreset: "cordis" },
    setup: async (agentCtx) => {
      await ctx.agentPresets.mount(agentCtx, "cordis");
    },
  });
  try {
    const engine = ctx.agentPresets.serviceFor(handle.agent, "compaction");
    const engineClass = engine?.constructor.name ?? null;
    const preset = ctx.agentPresets.composedPreset(handle.agent.ctx) ?? null;
    const tool = ctx.tools.get("plugin_list_compact", handle.agent);
    const officialManager = ctx.tools.get("plugin_manager", handle.agent);
    const parameters = tool?.parameters?.properties ?? tool?.parameters ?? {};
    const pluginManagerFiltered = !!officialManager && Object.hasOwn(parameters, "name") && Object.hasOwn(parameters, "summary");
    const projection = ctx.sessionProjections.getProjections(handle.agent.session, ["compactionSettings"]);
    if (projection.meta.compactionSettings?.error) throw new Error("compactionSettings stopped");
    const compactionSettings = projection.values.compactionSettings ?? null;
    const compactInspect = await verifyCompactInspect(ctx, handle.agent);
    const declaredThreshold = declaredThresholdTokens(ctx, sessionId);
    const currentEngine = engine?.thresholdFor?.(sessionId) === declaredThreshold;
    const currentMeter = typeof compactionSettings?.sessionKey === "string";
    result = {
      status: engineClass === "ConfigurableThresholdCompactionEngine"
        && preset === "cordis"
        && Number.isInteger(declaredThreshold)
        && currentEngine && currentMeter
        && engine?.thresholdFor(sessionId) === declaredThreshold
        && engine?.config.thresholdRatio === 0.9
        && engine?.config.headroomTokens === 32768
        && engine?.config.retainTail === false
        && engine?.config.quoteRatio === 0.16
        && engine?.config.quoteTokens === 32768
        && compactionSettings?.thresholdTokens === declaredThreshold
        && compactionSettings?.auto === true
        && compactInspect.status === "pass"
        && pluginManagerFiltered ? "pass" : "fail",
      sessionId,
      preset,
      engineClass,
      currentEngine,
      currentMeter,
      automaticCompaction: engine?.config.auto ?? null,
      declaredThresholdTokens: declaredThreshold,
      thresholdTokens: engine?.thresholdFor?.(sessionId) ?? null,
      compactionSettings,
      compactInspect,
      officialPolicy: {
        thresholdRatio: engine?.config.thresholdRatio ?? null,
        headroomTokens: engine?.config.headroomTokens ?? null,
        retainTail: engine?.config.retainTail ?? null,
        quoteRatio: engine?.config.quoteRatio ?? null,
        quoteTokens: engine?.config.quoteTokens ?? null,
      },
      pluginManagerFiltered,
      scope: "host+projection+tools",
      uiVerified: false,
      modelRequestMade: false,
    };
  } catch (error) {
    result = { status: "fail", sessionId, error: error instanceof Error ? error.message : String(error), modelRequestMade: false };
  } finally {
    await handle.dispose();
  }
  await mkdir("D:/agents/run-evidence/dsh-compaction-256k", { recursive: true });
  await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
  if (result.status !== "pass") throw new Error(`compaction smoke test failed: ${JSON.stringify(result)}`);
}
