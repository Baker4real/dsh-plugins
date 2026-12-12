import { z } from "zod";
import { pressureBudget } from "./budget.js";

const ENGINE_PACKAGE = "@local/dsh-compaction-256k";

const stateSchema = z.object({
  preset: z.string(),
  provider: z.string().optional(),
  model: z.string().optional(),
  maxTokens: z.number().int().min(0).optional(),
  contextWindow: z.number().int().min(1).optional(),
});

const viewSchema = z.object({
  auto: z.boolean(),
  thresholdTokens: z.number().int().min(1).optional(),
  thresholdRatio: z.number().optional(),
  headroomTokens: z.number().int().min(0).optional(),
  effectiveThresholdTokens: z.number().int().min(1).nullable().optional(),
});

function flattenRows(rows, found = []) {
  for (const row of rows) {
    if (row.disabled === true) continue;
    if (row.group === true) flattenRows(row.config, found);
    else found.push(row);
  }
  return found;
}

function engineConfig(ctx, preset = "standard") {
  const record = ctx.agentPresets.definitions.get(preset)
    ?? ctx.agentPresets.definitions.get("standard");
  if (record === undefined) return undefined;
  const row = flattenRows(record.config.plugins)
    .find((item) => item.name === ENGINE_PACKAGE);
  return row === undefined ? undefined : row.config ?? {};
}

export function createCompactionSettingsProjection(ctx) {
  return {
    key: "compactionSettings",
    // v1 persisted installation settings. Replay the log once to recover only session facts.
    stateVersion: 2,
    stateSchema,
    init(header) {
      return { preset: header.agentPreset ?? "standard" };
    },
    apply(state, event) {
      if (event.type === "request/context") {
        const { provider, model, contextWindow } = event.data;
        if (provider !== state.provider || model !== state.model || state.contextWindow === contextWindow) return state;
        const next = { ...state };
        if (contextWindow === undefined) delete next.contextWindow;
        else next.contextWindow = contextWindow;
        return next;
      }
      if (event.type !== "request/header") return state;
      const { provider, model, maxTokens } = event.data.header.config;
      const sameRoute = provider === state.provider && model === state.model;
      if (sameRoute && maxTokens === state.maxTokens) return state;
      const next = { preset: state.preset, provider, model };
      if (maxTokens !== undefined) next.maxTokens = maxTokens;
      if (sameRoute && state.contextWindow !== undefined) next.contextWindow = state.contextWindow;
      return next;
    },
    wire: {
      viewSchema,
      view(state) {
        const config = engineConfig(ctx, state.preset);
        if (config === undefined || config.auto === false) return { auto: false };
        const { settings, effective, valid } = pressureBudget(config, state, state.contextWindow, state.maxTokens);
        return { auto: true, ...settings, effectiveThresholdTokens: valid ? effective : null };
      },
      summary: false,
    },
  };
}

export const inject = ["agentPresets", "sessionProjections"];

export async function apply(ctx) {
  await ctx.sessionProjections.register(createCompactionSettingsProjection(ctx));
}
