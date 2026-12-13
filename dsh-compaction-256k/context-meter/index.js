import { z } from "zod";
import { DEFAULT_THRESHOLD_TOKENS, pressureBudget } from "./budget.js";

const ENGINE_PACKAGE = "@local/dsh-compaction-256k";
const failureSchema = z.union([z.string().regex(/^[45]\d\d$/), z.enum(["timeout", "savings", "network", "unknown"])]);

// Provider errors can contain URLs, response bodies or account details. Never
// persist or display their text, even in a tooltip or a restored checkpoint.
function failureKind(error) {
  if (/insufficient savings|did not shrink/i.test(error)) return "savings";
  const code = error.match(/(?:^\s*|\b(?:http(?:\/\d(?:\.\d)?)?|status|error)[\s:_=-]*(?:status\s*)?)([45]\d\d)\b(?!\s*tokens?)/i)?.[1]
    ?? error.match(/\b([45]\d\d)\b(?=\s*(?:bad gateway|internal server error|service unavailable|too many requests|retry|https?:\/\/))/i)?.[1];
  if (code) return code;
  if (/timeout|timed out|超时/i.test(error)) return "timeout";
  if (/fetch failed|ECONNRESET|network|connection/i.test(error)) return "network";
  return "unknown";
}

const stateSchema = z.object({
  sessionId: z.string(),
  preset: z.string(),
  provider: z.string().optional(),
  model: z.string().optional(),
  maxTokens: z.number().int().min(0).optional(),
  contextWindow: z.number().int().min(1).optional(),
  activeId: z.string().optional(),
  failure: failureSchema.optional(),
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
  compacting: z.literal(true).optional(),
  failure: failureSchema.optional(),
  retryAt: z.number().int().positive().optional(),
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
    // Older checkpoints have no transaction markers. Replay with the new fold.
    stateVersion: 5,
    stateSchema,
    init(header) {
      return { sessionId: header.id, preset: header.agentPreset ?? "standard" };
    },
    apply(state, event) {
      if (event.type === "compaction/start") {
        const { failure, ...rest } = state;
        return { ...rest, activeId: event.data.compactionId };
      }
      if (event.type === "compaction/end") {
        if (!state.activeId || event.data.compactionId !== state.activeId) return state;
        const { activeId, ...rest } = state;
        const { error } = event.data;
        if (typeof error === "string" && !/\babort(?:ed|error)?\b|cancell?ed/i.test(error)) rest.failure = failureKind(error);
        return rest;
      }
      // The engine records backoff *after* the end event. Reprice at the
      // following admission, including when the provider route didn't change.
      if (event.type === "step/start" && state.failure) return { ...state };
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
      const next = { ...state, provider, model };
      if (!sameRoute) {
        delete next.contextWindow;
        delete next.failure;
      }
      if (maxTokens === undefined) delete next.maxTokens;
      else next.maxTokens = maxTokens;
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
        if (state.activeId) view.compacting = true;
        if (state.failure) view.failure = state.failure;
        if (!valid) return { ...view, effectiveThresholdTokens: null };
        // An idle historical session can have a failed attempt but no live
        // cooldown. Read the exact session's engine, never infer one from age.
        if (state.failure && state.sessionId) {
          const agent = ctx.get("agents")?.get(state.sessionId);
          const engine = agent && ctx.agentPresets.serviceFor(agent, "compaction");
          const retry = engine?.deferred?.get(agent.session);
          if (retry && retry.provider === state.provider && retry.model === state.model && retry.threshold === effective) {
            view.retryAt = Math.min(retry.retryAt, official);
          }
        }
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
