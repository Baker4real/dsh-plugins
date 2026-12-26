export const DEFAULT_THRESHOLD_TOKENS = 256 * 1024;
const DEFAULT_THRESHOLD_RATIO = 0.9;
const DEFAULT_HEADROOM_TOKENS = 32_768;
const DEFAULT_SUMMARY_TOKENS = 65_536;
const DEFAULT_RETAIN_RATIO = 0.16;
const DEFAULT_MIN_SUMMARY_TOKENS = 16_384;
const SUMMARY_MARGIN_TOKENS = 32_768;

function fittedOutputCap(maxTokens, contextWindow, inputTokens) {
  const room = contextWindow - inputTokens;
  return Math.min(maxTokens, Math.floor(room - Math.min(SUMMARY_MARGIN_TOKENS, room / 4)));
}

// Match the official engine's exact-route precedence. Retention applies only with retainTail.
export function pressureBudget(config, target, contextWindow, output = 0) {
  const override = config.modelPolicies?.find(p => p.provider === target.provider && p.model === target.model);
  const thresholdRatio = override?.thresholdRatio ?? config.thresholdRatio ?? DEFAULT_THRESHOLD_RATIO;
  const headroomTokens = override?.headroomTokens ?? config.headroomTokens ?? DEFAULT_HEADROOM_TOKENS;
  const thresholdTokens = config.thresholdTokens ?? DEFAULT_THRESHOLD_TOKENS;
  const retainTail = override?.retainTail ?? config.retainTail ?? false;
  const summarizationProvider = override?.summarizationProvider ?? config.summarizationProvider ?? "";
  const maxTokens = override?.maxTokens
    ?? (config.maxTokens === undefined && override?.headroomTokens !== undefined ? override.headroomTokens : undefined)
    ?? config.maxTokens
    ?? config.headroomTokens
    ?? DEFAULT_SUMMARY_TOKENS;
  const minSummaryTokens = override?.minSummaryTokens
    ?? (config.minSummaryTokens !== undefined ? config.minSummaryTokens : Math.min(DEFAULT_MIN_SUMMARY_TOKENS, maxTokens));
  const settings = { thresholdTokens, thresholdRatio, headroomTokens };
  if (!Number.isSafeInteger(contextWindow) || contextWindow <= 0) return { settings };
  const pressureBudgetTokens = contextWindow - headroomTokens;
  if (pressureBudgetTokens <= 0) return { settings, official: 0, effective: 0, retainTail, valid: false };
  const official = Math.floor(Math.min(contextWindow * thresholdRatio, pressureBudgetTokens));
  const effective = Math.min(thresholdTokens, official);
  const summaryOk = summarizationProvider.length > 0 || fittedOutputCap(maxTokens, contextWindow, effective) >= minSummaryTokens;
  if (!retainTail) {
    return { settings, official, effective, retainTail: false, valid: effective > 0 && summaryOk };
  }
  const messages = contextWindow - output;
  const retention = override?.retainTokens !== undefined || override?.retainRatio !== undefined ? override : config;
  const implicit = retention.retainTokens === undefined && retention.retainRatio === undefined;
  const ratio = retention.retainRatio ?? DEFAULT_RETAIN_RATIO;
  if (retention.retainTokens === undefined && messages <= 0) {
    return { settings, official, effective, retainTail: true, valid: false };
  }
  const requested = retention.retainTokens ?? Math.floor(messages * ratio);
  // Only repair a conflict introduced by the local cap, never a pre-existing official error.
  const scaled = implicit && requested < official && requested >= effective ? Math.floor(effective * ratio) : undefined;
  return {
    settings, official, effective, retainTail: true, scaled,
    valid: effective > 0 && summaryOk && (scaled ?? requested) < effective,
  };
}
