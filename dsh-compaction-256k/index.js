import { BasicCompactionEngine } from "@deepseek-ai/dsh-compaction-basic";
import z from "@deepseek-ai/schemastery";
import { DEFAULT_THRESHOLD_TOKENS, pressureBudget } from "./context-meter/budget.js";

export default class ConfigurableThresholdCompactionEngine extends BasicCompactionEngine {
  static inject = ["llm", "tokenMeter", "sessions"];
  static Config = z.object({
    ...BasicCompactionEngine.Config.dict,
    thresholdTokens: z.number().step(1).min(1),
  });

  constructor(ctx, config = {}) {
    const { thresholdTokens = DEFAULT_THRESHOLD_TOKENS, ...officialConfig } = config;
    if (!Number.isSafeInteger(thresholdTokens) || thresholdTokens < 1) throw new Error("thresholdTokens must be a positive safe integer");
    for (const [i, policy] of [officialConfig, ...(officialConfig.modelPolicies ?? [])].entries()) {
      if (policy?.retainTokens >= thresholdTokens) {
        const field = i === 0 ? "" : `modelPolicies[${i - 1}].`;
        throw new Error(`${field}retainTokens (${policy.retainTokens}) must be less than thresholdTokens (${thresholdTokens})`);
      }
    }
    super(ctx, officialConfig);
    this.thresholdTokens = thresholdTokens;
    // Resolved defaults alone cannot distinguish an explicit retainRatio of 0.16.
    this.pressureConfig = Object.freeze({ ...this.config, thresholdTokens, retainRatio: officialConfig.retainRatio });
  }

  async compactPressure(agent, header, signal, requireBelowThreshold) {
    const target = header.config;
    const info = await this.ctx.llm.resolveModelInfo(target.provider, target.model, signal);
    const contextWindow = info.context?.contextWindow;
    if (!Number.isInteger(contextWindow) || contextWindow <= 0) {
      return super.compactPressure(agent, header, signal, requireBelowThreshold);
    }

    const { settings, scaled } = pressureBudget(this.pressureConfig, target, contextWindow, target.maxTokens ?? info.defaultMaxTokens);
    const officialThresholdRatio = settings.thresholdRatio;

    // The official engine applies its output reservation, headroom, retention,
    // pruning, range selection, and retry policy after resolving this ratio.
    const thresholdRatio = Math.min(
      officialThresholdRatio,
      (this.thresholdTokens + 0.5) / contextWindow,
    );
    if (thresholdRatio === officialThresholdRatio && scaled === undefined) {
      return super.compactPressure(agent, header, signal, requireBelowThreshold);
    }

    const view = Object.create(this);
    Object.defineProperty(view, "config", {
      value: {
        ...this.config,
        ...(scaled === undefined ? {} : { retainTokens: scaled }),
        thresholdRatio,
        modelPolicies: this.config.modelPolicies.map((policy) => (
          policy.provider === target.provider && policy.model === target.model
            ? { ...policy, thresholdRatio }
            : policy
        )),
      },
    });
    return BasicCompactionEngine.prototype.compactPressure.call(
      view,
      agent,
      header,
      signal,
      requireBelowThreshold,
    );
  }
}
