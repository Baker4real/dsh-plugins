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
    this.presetThreshold = thresholdTokens;
    // Resolved defaults alone cannot distinguish an explicit retainRatio of 0.16.
    this.pressureDefaults = Object.freeze({ ...this.config, retainRatio: officialConfig.retainRatio });
  }

  get thresholdTokens() {
    return this.thresholdFor();
  }

  thresholdFor(sessionId) {
    return this.ctx.get("compactionThreshold")?.tokens(sessionId) ?? this.presetThreshold;
  }

  async compactPressure(agent, header, signal, requireBelowThreshold) {
    signal?.throwIfAborted();
    const target = header.config;
    const { provider, model } = target;
    const ctx = this.ctx;
    const info = await ctx.llm.resolveModelInfo(provider, model, signal);
    signal?.throwIfAborted();

    // Only the official pressure calculation sees this snapshot. Summary generation
    // runs on the real engine, and concurrent checks never share or modify services.
    const pressureContext = {
      tokenMeter: ctx.tokenMeter,
      get: ctx.get.bind(ctx),
      llm: {
        resolveModelInfo(route, name, abort) {
          abort?.throwIfAborted();
          if (route === provider && name === model && abort === signal) return info;
          return ctx.llm.resolveModelInfo(route, name, abort);
        },
      },
    };
    const view = Object.create(this, {
      ctx: { value: pressureContext },
      config: { value: this.pressurePolicy(agent.session.id, target, info) },
      compactRegion: { value: this.compactRegion.bind(this) },
    });
    return super.compactPressure.call(view, agent, header, signal, requireBelowThreshold);
  }

  pressurePolicy(sessionId, target, info) {
    const contextWindow = info.context?.contextWindow;
    if (!Number.isInteger(contextWindow) || contextWindow <= 0) return this.config;

    const thresholdTokens = this.thresholdFor(sessionId);
    const { settings, scaled } = pressureBudget({ ...this.pressureDefaults, thresholdTokens }, target,
      contextWindow, target.maxTokens ?? info.defaultMaxTokens);
    const officialThresholdRatio = settings.thresholdRatio;

    // The official engine applies its output reservation, headroom, retention,
    // pruning, range selection, and retry policy after resolving this ratio.
    const thresholdRatio = Math.min(
      officialThresholdRatio,
      (settings.thresholdTokens + 0.5) / contextWindow,
    );
    if (thresholdRatio === officialThresholdRatio && scaled === undefined) return this.config;
    return {
      ...this.config,
      ...(scaled === undefined ? {} : { retainTokens: scaled }),
      thresholdRatio,
      modelPolicies: this.config.modelPolicies.map((policy) => (
        policy.provider === target.provider && policy.model === target.model
          ? { ...policy, thresholdRatio }
          : policy
      )),
    };
  }
}
