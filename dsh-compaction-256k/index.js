import { BasicCompactionEngine } from "@deepseek-ai/dsh-compaction-basic";
import { isCompactCheckpointSource } from "@deepseek-ai/dsh-compaction";
import z from "@deepseek-ai/schemastery";
import { DEFAULT_THRESHOLD_TOKENS, pressureBudget } from "./context-meter/budget.js";

// Reserve half the trigger for the priced tail plus system, tools and the
// provider/meter delta. Leave another 1/8 for the checkpoint and rounding.
function recentBudget(session, measurement, threshold) {
  const { nodes, totalTokens, surfaceTokens } = measurement;
  const system = nodes.length && session.eventAt(nodes[0].seq).type === "system/message" ? nodes[0].tokens : 0;
  const fixed = totalTokens - (surfaceTokens ?? nodes.reduce((sum, n) => sum + n.tokens, 0)) + system;
  const budget = Math.max(Math.floor(threshold / 16), Math.floor(threshold / 2) - fixed);
  // The official selector rounds up to the next message and protects tool
  // pairs. Round the requested count down first, retaining at least the newest.
  let keep = 0;
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (keep + nodes[i].tokens > budget) break;
    keep += nodes[i].tokens;
  }
  return Math.max(keep, Math.floor(threshold / 16));
}

function checkpoint(session, seq) {
  const event = session.eventAt(seq);
  return event.type === "user/message" && event.data.source && isCompactCheckpointSource(event.data.source);
}

function hasQuotedRecent(message) {
  const first = message.content?.[0]?.text ?? "";
  const last = message.content?.at(-1)?.text ?? "";
  return first.includes("\n\n<recent-messages>\n") || last.includes("\n\n<recent-messages>\n");
}

// Use the official transaction's final, framed checkpoint price, before it
// replaces anything. Keep the original meter and the engine shared by other
// sessions untouched, including when an image-offload recovery reprices input.
function guardedRegion(engine, start, end, threshold, signal) {
  const { ctx } = engine;
  const meter = ctx.tokenMeter;
  let sourceTokens;
  const tokenMeter = {
    measure(session, header) {
      const measurement = meter.measure(session, header);
      const nodes = measurement.nodes;
      const first = nodes.findIndex(node => node.seq === start);
      const last = nodes.findIndex(node => node.seq === end);
      if (first >= 0 && last >= first) {
        sourceTokens = nodes.slice(first, last + 1).reduce((sum, node) => sum + node.tokens, 0);
      }
      return measurement;
    },
    estimateMessage(message) {
      signal?.throwIfAborted();
      const tokens = meter.estimateMessage(message);
      if (!message?.source || !isCompactCheckpointSource(message.source)) return tokens;
      if (sourceTokens === undefined || hasQuotedRecent(message)) return tokens;
      const minimum = Math.ceil(Math.min(sourceTokens / 5, threshold / 16));
      if (tokens < sourceTokens && sourceTokens - tokens < minimum) {
        throw new Error(`compaction: insufficient savings (${sourceTokens - tokens} tokens, need ${minimum})`);
      }
      return tokens;
    },
  };
  const llm = ctx.llm ? {
    ...ctx.llm,
    fileRequestText: ctx.llm.fileRequestText ? (...args) => ctx.llm.fileRequestText(...args) : undefined,
  } : undefined;
  // A Cordis service proxy rewrites `ctx` on inherited method calls. Inherit
  // the class prototype directly so the transaction always uses this meter.
  return Object.create(Object.getPrototypeOf(engine), {
    ctx: { value: { tokenMeter, llm, get: ctx.get.bind(ctx), waterfall: (...args) => ctx.waterfall(...args) } },
    pressureFailures: { value: engine.pressureFailures },
    summarize: { value: engine.summarize.bind(engine) },
    compactRange: { value: engine.compactRange },
  });
}

export default class ConfigurableThresholdCompactionEngine extends BasicCompactionEngine {
  // A failed automatic summary must not turn every subsequent step into a
  // repeat of the same paid request. Never store messages or share a cooldown.
  deferred = new WeakMap();

  // Inherit BasicCompactionEngine.inject, including its answered-route projection.
  static Config = z.object({
    ...BasicCompactionEngine.Config.dict,
    thresholdTokens: z.number().step(1).min(1),
  });

  constructor(ctx, config = {}) {
    const { thresholdTokens = DEFAULT_THRESHOLD_TOKENS, ...officialConfig } = config;
    if (!Number.isSafeInteger(thresholdTokens) || thresholdTokens < 1) throw new Error("thresholdTokens must be a positive safe integer");
    for (const [i, policy] of [officialConfig, ...(officialConfig.modelPolicies ?? [])].entries()) {
      const retainTail = policy?.retainTail ?? officialConfig.retainTail ?? false;
      if (retainTail && policy?.retainTokens >= thresholdTokens) {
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

    // Keep the same snapshots for policy and selection. Subsequent measurements
    // (after a replacement) must always read the changed surface.
    let measurement;
    const initial = () => measurement ??= ctx.tokenMeter.measure(agent.session, header);
    const { config, guard } = this.pressurePolicy(agent.session, header, info, requireBelowThreshold, initial);
    let first = true;
    const pressureContext = {
      tokenMeter: {
        measure(session, request) {
          if (first && session === agent.session && request === header) {
            first = false;
            return initial();
          }
          return measurement = ctx.tokenMeter.measure(session, request);
        },
        estimateMessage: ctx.tokenMeter.estimateMessage?.bind(ctx.tokenMeter),
      },
      get: ctx.get.bind(ctx),
      waterfall: ctx.waterfall ? (...args) => ctx.waterfall(...args) : undefined,
      logger: ctx.logger,
      llm: {
        ...ctx.llm,
        fileRequestText: ctx.llm.fileRequestText ? (...args) => ctx.llm.fileRequestText(...args) : undefined,
        resolveModelInfo(route, name, abort) {
          abort?.throwIfAborted();
          if (route === provider && name === model && abort === signal) return info;
          return ctx.llm.resolveModelInfo(route, name, abort);
        },
      },
    };
    const defer = Symbol("no new history to summarize");
    let committed = null;
    const compactRange = async (start, end, owner, options, abort) => {
      if (!guard) return this.compactRange(start, end, owner, options, abort);
      abort?.throwIfAborted();
      if (committed) throw defer;
      const { session } = owner;
      const { threshold, official } = guard;
      const { totalTokens, nodes } = measurement;
      const firstIdx = nodes.findIndex(node => node.seq === start);
      const lastIdx = nodes.findIndex(node => node.seq === end);
      const spanTokens = firstIdx >= 0 && lastIdx >= firstIdx
        ? nodes.slice(firstIdx, lastIdx + 1).reduce((sum, node) => sum + node.tokens, 0) : undefined;
      if (checkpoint(session, start)) {
        // Even with the old checkpoint in front, the new part must justify a
        // paid summary. The provider's own pressure limit still takes priority.
        if (start === end) throw defer;
        const fresh = firstIdx >= 0 && lastIdx >= firstIdx
          ? nodes.slice(firstIdx + 1, lastIdx + 1).reduce((sum, node) => sum + node.tokens, 0) : 0;
        if (fresh < threshold / 16 && totalTokens < official) throw defer;
      }
      const previous = this.deferred.get(session);
      if (previous?.provider === provider && previous.model === model && previous.threshold === threshold
          && totalTokens < previous.retryAt && totalTokens < official) throw defer;
      this.deferred.delete(session);
      const guardedOptions = spanTokens !== undefined
        ? {
            ...options,
            checkpointLimitTokens: Math.min(
              options?.checkpointLimitTokens ?? Number.POSITIVE_INFINITY,
              spanTokens - Math.ceil(Math.min(spanTokens / 5, threshold / 16)) + 1,
            ),
          }
        : options;
      const region = guardedRegion(this, start, end, threshold, abort);
      try {
        committed = await region.compactRange(start, end, owner, guardedOptions, abort);
        return committed;
      } catch (error) {
        if (!abort?.aborted) {
          const retryAt = totalTokens + Math.ceil(threshold / 16);
          this.deferred.set(session, { provider, model, threshold, retryAt });
        }
        throw error;
      }
    };
    const view = Object.create(this, {
      ctx: { value: pressureContext },
      config: { value: config },
      compactRange: { value: compactRange },
    });
    try {
      const result = await super.compactPressure.call(view, agent, header, signal, requireBelowThreshold);
      // A normal return means the pressure cycle ended. A deliberate deferral
      // exits through the catch below and must keep its original retry mark.
      this.deferred.delete(agent.session);
      this.pressureFailures?.delete(agent);
      return result;
    } catch (error) {
      if (error === defer) return committed;
      throw error;
    }
  }

  pressurePolicy(session, header, info, switching, initial) {
    const contextWindow = info.context?.contextWindow;
    if (!Number.isInteger(contextWindow) || contextWindow <= 0) return { config: this.config };

    const target = header.config;
    const thresholdTokens = this.thresholdFor(session.id);
    const { settings, retainTail, scaled, effective, official, valid } = pressureBudget(
      { ...this.pressureDefaults, thresholdTokens }, target, contextWindow, target.maxTokens ?? info.defaultMaxTokens,
    );
    const route = this.config.modelPolicies.find(p => p.provider === target.provider && p.model === target.model);
    const guard = !switching && valid && effective < official;
    const adaptiveTail = guard && retainTail && this.pressureDefaults.retainTokens === undefined
      && this.pressureDefaults.retainRatio === undefined && route?.retainTokens === undefined && route?.retainRatio === undefined;
    const retainTokens = adaptiveTail && initial().totalTokens >= effective
      ? recentBudget(session, initial(), effective) : scaled;
    const officialThresholdRatio = settings.thresholdRatio;

    // The official engine applies its headroom, quote/retention, range
    // selection, and summary-room checks after resolving this ratio.
    const thresholdRatio = Math.min(
      officialThresholdRatio,
      (settings.thresholdTokens + 0.5) / contextWindow,
    );
    if (thresholdRatio === officialThresholdRatio && scaled === undefined) return { config: this.config };
    const config = {
      ...this.config,
      ...(retainTokens === undefined ? {} : { retainTokens }),
      thresholdRatio,
      modelPolicies: this.config.modelPolicies.map((policy) => (
        policy.provider === target.provider && policy.model === target.model
          ? { ...policy, thresholdRatio }
          : policy
      )),
    };
    return { config, guard: guard ? { threshold: effective, official } : undefined };
  }
}
