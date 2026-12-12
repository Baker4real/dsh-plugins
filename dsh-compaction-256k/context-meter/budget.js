export const DEFAULT_THRESHOLD_TOKENS = 256 * 1024;

// Match rc.5's exact-route precedence. Retention is a choice of forms, not two independent fields.
export function pressureBudget(config, target, contextWindow, output = 0) {
  const override = config.modelPolicies?.find(p => p.provider === target.provider && p.model === target.model);
  const thresholdRatio = override?.thresholdRatio ?? config.thresholdRatio ?? 0.8;
  const headroomTokens = override?.headroomTokens ?? config.headroomTokens ?? 65_536;
  const thresholdTokens = config.thresholdTokens ?? DEFAULT_THRESHOLD_TOKENS;
  const settings = { thresholdTokens, thresholdRatio, headroomTokens };
  if (!Number.isSafeInteger(contextWindow) || contextWindow <= 0) return { settings };
  const messages = contextWindow - output;
  const official = Math.floor(Math.min(contextWindow * thresholdRatio, messages - headroomTokens));
  const effective = Math.min(thresholdTokens, official);
  const retention = override?.retainTokens !== undefined || override?.retainRatio !== undefined ? override : config;
  const implicit = retention.retainTokens === undefined && retention.retainRatio === undefined;
  const ratio = retention.retainRatio ?? 0.16;
  const requested = retention.retainTokens ?? Math.floor(messages * ratio);
  // Only repair a conflict introduced by the local cap, never a pre-existing official error.
  const scaled = implicit && requested < official && requested >= effective ? Math.floor(effective * ratio) : undefined;
  return { settings, official, effective, scaled, valid: effective > 0 && (scaled ?? requested) < effective };
}
