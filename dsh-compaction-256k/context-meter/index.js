import { z } from "zod";
import { DEFAULT_THRESHOLD_TOKENS, pressureBudget } from "./budget.js";

const ENGINE_PACKAGE = "@local/dsh-compaction-256k";

const stateSchema = z.object({
  sessionId: z.string(),
  preset: z.string(),
  provider: z.string().optional(),
  model: z.string().optional(),
  maxTokens: z.number().int().min(0).optional(),
  contextWindow: z.number().int().min(1).optional(),
});

const viewSchema = z.object({
  auto: z.boolean(),
  sessionKey: z.string().optional(),
  thresholdTokens: z.number().int().min(1).optional(),
  thresholdRatio: z.number().optional(),
  headroomTokens: z.number().int().min(0).optional(),
  effectiveThresholdTokens: z.number().int().min(1).nullable().optional(),
  officialThresholdTokens: z.number().int().min(1).optional(),
  presetThresholdTokens: z.number().int().min(1).optional(),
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
  const record = ctx.agentPresets.definitions.get(preset);
  if (record === undefined) return undefined;
  const row = flattenRows(record.config.plugins)
    .find((item) => item.name === ENGINE_PACKAGE);
  return row === undefined ? undefined : row.config ?? {};
}

export function createCompactionSettingsProjection(ctx) {
  return {
    key: "compactionSettings",
    // v3 used only the creation-time preset. Replay to include later selections.
    stateVersion: 4,
    stateSchema,
    init(header) {
      return { sessionId: header.id, preset: header.agentPreset ?? "standard" };
    },
    apply(state, event) {
      if (event.type === "agent-preset/selected") {
        const preset = event.data.agentPreset;
        return preset === state.preset ? state : { ...state, preset };
      }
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
      const next = { sessionId: state.sessionId, preset: state.preset, provider, model };
      if (maxTokens !== undefined) next.maxTokens = maxTokens;
      if (sameRoute && state.contextWindow !== undefined) next.contextWindow = state.contextWindow;
      return next;
    },
    wire: {
      viewSchema,
      view(state) {
        const config = engineConfig(ctx, state.preset);
        if (config === undefined || config.auto === false) return { auto: false };
        const presetThresholdTokens = config.thresholdTokens ?? DEFAULT_THRESHOLD_TOKENS;
        const service = ctx.get("compactionThreshold");
        const sessionKey = service?.sessionKey?.(state.sessionId);
        const thresholdTokens = service?.tokens(state.sessionId) ?? presetThresholdTokens;
        const { settings, official, effective, valid } = pressureBudget(
          { ...config, thresholdTokens }, state, state.contextWindow, state.maxTokens,
        );
        const view = { auto: true, ...settings, presetThresholdTokens, ...(sessionKey ? { sessionKey } : {}) };
        if (!valid) return { ...view, effectiveThresholdTokens: null };
        // A settings edit does not append a Session event. Supply the unchanged
        // model ceiling so the dock can reprice even an idle session immediately.
        return { ...view, effectiveThresholdTokens: effective, officialThresholdTokens: official };
      },
      summary: false,
    },
  };
}

export const inject = ["agentPresets", "sessionProjections"];

export async function apply(ctx) {
  await ctx.sessionProjections.register(createCompactionSettingsProjection(ctx));
}
