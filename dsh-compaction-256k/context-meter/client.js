window.__ModuleLoader__.load({
  id: "@local/dsh-compaction-context-meter",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const NS = "compaction-context-meter";
    const css = `
      .dsh-compaction-remaining {
        flex: none;
        display: inline-flex;
        align-items: center;
        padding: 1px 8px;
        color: var(--dsw-alias-label-tertiary);
        font-family: inherit;
        font-size: var(--dsh-content-font-size-secondary, 13px);
        font-variant-numeric: tabular-nums;
        line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
        white-space: nowrap;
      }
    `;

    function formatTokens(value) {
      if (value < 1000) return String(value);
      const scaled = value / 1000;
      return `${scaled >= 100 ? Math.round(scaled) : Math.round(scaled * 10) / 10}K`;
    }

    function CompactionRemaining({ useProjection, t }) {
      const pressure = useProjection("contextPressure");
      const settings = useProjection("compactionSettings");
      if (settings === undefined || settings.auto === false) return null;
      const usedTokens = pressure?.projectedTokens ?? pressure?.pressureTokens;
      if (settings.effectiveThresholdTokens === undefined) {
        return h(LegacyMeter, { useProjection, t, usedTokens, settings, windowSize: pressure?.contextWindow });
      }
      return renderMeter(usedTokens, settings.effectiveThresholdTokens, t, "host");
    }

    // A linked Client may load before its Host. Only v1 needs the optional timeline.
    function LegacyMeter({ useProjection, t, usedTokens, settings, windowSize }) {
      const output = useProjection("contextTimeline")?.maxOutputTokens ?? 0;
      const threshold = Math.floor(Math.min(settings.thresholdTokens,
        windowSize * settings.thresholdRatio, windowSize - output - settings.headroomTokens));
      return renderMeter(usedTokens, threshold, t, "legacy");
    }

    function renderMeter(usedTokens, thresholdTokens, t, budget) {
      if (!Number.isFinite(usedTokens) || usedTokens < 0 || !Number.isFinite(thresholdTokens) || thresholdTokens <= 0) return null;
      const remainingPercent = Math.max(
        0,
        Math.round((thresholdTokens - usedTokens) / thresholdTokens * 100),
      );
      const label = t("remaining", { percent: remainingPercent });
      const title = t("threshold", { threshold: formatTokens(thresholdTokens) });
      return h("span", {
        className: "dsh-compaction-remaining",
        title,
        "aria-label": `${title}，${label}`,
        "data-compaction-remaining": remainingPercent,
        "data-compaction-budget": budget,
        "data-compaction-threshold": thresholdTokens,
      }, h("style", null, css), label);
    }

    return {
      inject: ["slots", "locale"],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, {
          zh: {
            remaining: "压缩剩余 {percent}%",
            threshold: "自动压缩阈值：{threshold}",
          },
          en: {
            remaining: "Compaction remaining {percent}%",
            threshold: "Automatic compaction threshold: {threshold}",
          },
        }), "compaction-context-meter: locale");
        ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
          name: "conversation.composer.dock",
          id: "compaction-remaining",
          order: 2,
          locale: NS,
        }, CompactionRemaining));
      },
    };
  },
});
