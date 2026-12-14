window.__ModuleLoader__.load({
  id: "@local/dsh-compaction-context-meter",
  factory(require) {
    const React = require("react");
    const { Button, IconEditOutlineRegular, Input, Modal, Pill, SegmentedControl,
      SettingsForm, SettingsValueField, StateDot, Tooltip } = require("@deepseek-ai/dsh-client-ui-primitives/client");
    const h = React.createElement;
    const NS = "compaction-context-meter";
    const BUNDLE = "@local/dsh-compaction-256k";
    const css = `
      button.dsh-compaction-remaining {
        flex: 0 1 auto; min-width: 0; height: auto; padding: 1px 8px; flex-wrap: wrap;
        color: var(--dsw-alias-label-tertiary); font-family: inherit; font-weight: 400;
        font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
        line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
        font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
      }
      .dsh-compaction-remaining:is([data-compaction-state=failed],[data-compaction-state=waiting]) {
        color: var(--dsw-alias-state-error-primary);
      }
      .dsh-compaction-remaining[data-compaction-state=running] { color: var(--dsw-alias-brand-primary); }
      .dsh-compaction-dialog { max-height: 100%; }
      .dsh-compaction-content { overflow: auto; overscroll-behavior: contain; min-height: 0; }
      .dsh-compaction-session { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; margin: 0; font-variant-numeric: tabular-nums; }
      .dsh-compaction-actions { display: flex; align-items: center; gap: 8px; }
      @scope (.dsh-compaction-session) {
        .ct-field { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        .ct-field > :first-child { min-width: 0; flex: 1 1 114px; }
        .ct-field input { width: 100%; min-width: 0; }
        .ct-field > span:last-child, .ct-caption, .ct-note, .ct-source { color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
        .ct-source { overflow-wrap: anywhere; }
        .ct-caption { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 8px; }
        .ct-caption strong, .ct-note strong { color: var(--dsw-alias-label-primary); font-weight: 500; }
        .ct-note:is([data-compaction-state=failed],[data-compaction-state=waiting]) strong, [role=alert] { color: var(--dsw-alias-state-error-primary); }
        .ct-presets { display: grid; grid-template-columns: repeat(auto-fit, minmax(52px,1fr)); gap: 6px; }
        .ct-presets button { justify-content: center; }
        .ct-scale { --ct-fill: var(--dsw-alias-brand-primary); display: grid; gap: 6px; }
        .ct-scale[data-full=true] { --ct-fill: var(--dsw-alias-state-warn-primary); }
        .ct-ruler { display: flex; justify-content: space-between; align-items: end; position: relative; height: 24px; margin: 0 2px; }
        .ct-ruler i { height: 11px; width: 2px; border-radius: 1px; background: var(--dsw-alias-border-l2); }
        .ct-ruler i:nth-child(5n+1) { height: 17px; }
        .ct-ruler i[data-lit=true], .ct-ruler b { background: var(--ct-fill); }
        .ct-ruler b { position: absolute; width: 4px; height: 23px; bottom: 0; border-radius: 2px;
          transform: translateX(-50%); outline: 2px solid var(--dsw-alias-bg-layer-2); }
        @media (forced-colors: active) {
          .ct-presets button[aria-pressed=true] { outline: 2px solid Highlight; }
          .ct-ruler i, .ct-ruler b { forced-color-adjust: none; background: GrayText; }
          .ct-ruler i[data-lit=true], .ct-ruler b { background: Highlight; }
        }
        @media (max-width: 380px) { [role=tab] { padding-inline: 6px; white-space: normal; height: auto; min-height: 28px; } }
      }
      @media (pointer: coarse) {
        .dsh-compaction-session button, .dsh-compaction-actions button { min-height: 44px; }
      }
    `;

    function formatTokens(value) {
      return value % 1024 === 0 ? `${value / 1024}K` : value.toLocaleString();
    }

    function remaining(used, limit) {
      if (!Number.isFinite(used) || used < 0 || !Number.isFinite(limit) || limit <= 0) return undefined;
      return Math.max(0, Math.round((limit - used) / limit * 100));
    }

    function activity(settings, used, limit, t) {
      if (settings.compacting) return { state: "running", label: t("running"), detail: t("summarizing") };
      const reached = remaining(used, limit) !== undefined && used >= limit;
      if (!settings.failure) return reached ? { state: "reached", label: t("reached"), detail: t("nextCheck") } : { state: "normal" };
      const reason = /^[45]\d\d$/.test(settings.failure) ? settings.failure : t(settings.failure);
      if (!reached) return { state: "normal", history: t("summaryFailed", { reason }), detail: t("manual") };
      const retry = limit === settings.effectiveThresholdTokens ? settings.retryAt : undefined;
      if (!Number.isFinite(retry)) return { state: "failed", label: t("summaryFailed", { reason }), detail: t("manual") };
      if (retry <= used) return { state: "retry-ready", label: t("retryReady", { reason }), detail: t("nextCheck") };
      return { state: "waiting", label: t("waiting", { reason }),
        detail: t("retryDetail", { count: (retry - used).toLocaleString() }) };
    }

    function CompactionRemaining({ useProjection, useMobile, t, saved, form }) {
      const mobile = useMobile();
      const pressure = useProjection("contextPressure");
      const settings = useProjection("compactionSettings");
      if (settings === undefined || settings.auto === false) return null;
      const usedTokens = pressure?.projectedTokens ?? pressure?.pressureTokens;
      const sessionKey = settings.sessionKey;
      const local = sessionKey ? saved.value?.sessionThresholds?.[sessionKey] : undefined;
      let configured = settings.thresholdTokens ?? settings.effectiveThresholdTokens;
      let effective = settings.effectiveThresholdTokens;
      if (saved.status === "ready" && settings.presetThresholdTokens !== undefined) {
        const k = local ?? saved.value?.thresholdK;
        configured = k == null ? settings.presetThresholdTokens : k * 1024;
        if (settings.officialThresholdTokens !== undefined) effective = Math.min(configured, settings.officialThresholdTokens);
      }
      const status = activity(settings, usedTokens, effective, t);
      const editor = { t, form, saved, mobile, sessionKey, presetK: (settings.presetThresholdTokens ?? 262_144) / 1024,
        usage: { usedTokens, status, effective, official: settings.officialThresholdTokens } };
      return effective === undefined
        ? h(LegacyMeter, { useProjection, editor, settings, windowSize: pressure?.contextWindow })
        : h(Meter, { editor, thresholdTokens: effective, configured, budget: "host", pinned: local != null });
    }

    // A linked Client may load before its Host. Only v1 needs the optional timeline.
    function LegacyMeter({ useProjection, editor, settings, windowSize }) {
      const output = useProjection("contextTimeline")?.maxOutputTokens ?? 0;
      const threshold = Math.floor(Math.min(settings.thresholdTokens,
        windowSize * settings.thresholdRatio, windowSize - output - settings.headroomTokens));
      return h(Meter, { editor, thresholdTokens: threshold, configured: settings.thresholdTokens, budget: "legacy" });
    }

    function Meter({ editor, thresholdTokens, configured, budget, pinned = false }) {
      const { t, usage, sessionKey, saved } = editor;
      const { usedTokens } = usage;
      const status = budget === "legacy" ? activity({}, usedTokens, thresholdTokens, t) : usage.status;
      const [editing, setEditing] = React.useState(false);
      if (!Number.isFinite(configured) || configured <= 0) return null;
      const known = Number.isFinite(thresholdTokens) && thresholdTokens > 0;
      const remainingPercent = remaining(usedTokens, thresholdTokens);
      const percent = remainingPercent === 0 && usedTokens < thresholdTokens ? "<1" : remainingPercent;
      const threshold = formatTokens(configured);
      const limit = t(pinned ? "localLimit" : "limit", { threshold });
      const label = status.label ? `${status.label} · ${limit}` : percent === undefined ? limit
        : t(pinned ? "localRemaining" : "remaining", { percent, threshold });
      const description = !known || thresholdTokens === configured ? t("threshold", { threshold })
        : t("limited", { threshold, effective: formatTokens(thresholdTokens) });
      const help = status.detail ? `${status.label ?? status.history}\n${status.detail}\n${description}` : description;
      const close = () => setEditing(false);
      const trigger = h(Button, {
        type: "button", onClick: () => setEditing(true), "aria-haspopup": "dialog", "aria-expanded": editing,
        className: "dsh-compaction-remaining", "aria-description": help,
        "data-compaction-state": status.state,
        "aria-label": `${label}. ${t("edit")}`,
        "data-compaction-scope": pinned ? "session" : "global",
        "data-compaction-configured": configured,
        "data-compaction-remaining": remainingPercent,
        "data-compaction-budget": budget,
        "data-compaction-threshold": known ? thresholdTokens : undefined,
      }, status.state === "running" && h(StateDot, { state: "ongoing" }), label);
      return h(React.Fragment, null, h("style", null, css),
        h(Tooltip, { label: help, side: "top", delayMs: 200, disabled: editing, portal: true }, trigger),
        editing && (sessionKey && saved.status === "ready"
          ? h(ThresholdForm, { ...editor, key: sessionKey, close })
          : h(Modal, { open: true, title: t("sessionField"), closeLabel: t("close"), onClose: close },
            h("div", { role: "status" }, t(saved.status === "loading" ? "loading" : "restart")))));
    }

    function usageScale(usage, limit, preview, t) {
      const used = usage?.usedTokens;
      const percent = remaining(used, limit);
      if (percent === undefined) return null;
      const ratio = Math.min(1, used / limit);
      const amount = t("used", { tokens: used.toLocaleString() });
      const balance = used >= limit ? t("reached") : t("balance", { percent: percent || "<1" });
      return h("div", { className: "ct-scale", "data-full": used >= limit },
        h("div", { className: "ct-ruler", role: "meter", "aria-label": t("usage"),
          "aria-valuemin": 0, "aria-valuemax": limit, "aria-valuenow": Math.min(used, limit),
          "aria-valuetext": `${amount}, ${balance}` },
          Array.from({ length: 51 }, (_, i) => h("i", { key: i, "data-lit": used > 0 && i / 50 <= ratio })),
          h("b", { style: { insetInlineStart: `${ratio * 100}%` } })),
        h("div", { className: "ct-caption" }, h("span", null, amount),
          h("strong", null, preview ? t("preview", { balance }) : balance)));
    }

    function ThresholdForm({ t, form, saved, sessionKey, presetK = 256, close, mobile, usage }) {
      const id = React.useId();
      const [draft, setDraft] = React.useState(null);
      const [status, setStatus] = React.useState("");
      const saving = React.useRef(false);
      if (saved.status !== "ready") return h("div", { role: "status" }, t(saved.status === "loading" ? "loading" : "unavailable"));
      const scoped = sessionKey !== undefined;
      const globalK = saved.value?.thresholdK ?? presetK;
      const local = scoped ? saved.value?.sessionThresholds?.[sessionKey] : undefined;
      const current = local ?? globalK;
      const follow = scoped && (draft?.follow ?? (local == null));
      const text = follow ? String(globalK) : draft?.text ?? String(current);
      const value = Number(text);
      const valid = /^\d+$/.test(text) && value > 0 && Number.isSafeInteger(value * 1024);
      const pending = status === "saving";
      const conflict = draft !== null && !pending && (draft.current !== current || draft.local !== local);
      const unchanged = follow ? local == null : value === current && (!scoped || local != null);
      const locked = !saved.writable || pending || conflict;
      const error = !saved.writable ? "readonly" : conflict ? "conflict" : !valid ? "invalid" : status === "failed" ? "failed" : "";
      function edit(follow, text = draft?.text ?? String(current)) {
        setDraft({ ...(draft ?? { current, local }), follow, text });
        setStatus("");
      }
      function discard() { setDraft(null); setStatus(""); }
      async function save(reset) {
        if (saving.current || locked || ((scoped || !reset) && (!valid || unchanged))) return;
        const path = scoped ? ["sessionThresholds", sessionKey] : ["thresholdK"];
        saving.current = true;
        setStatus("saving");
        try {
          const ok = await form.mutate([reset ? { op: "unset", path } : { op: "set", path, value }], saved.revision);
          if (ok) setDraft(null);
          setStatus(ok ? "saved" : "failed");
          if (ok && scoped) close();
        } catch {
          setStatus("failed");
        } finally {
          saving.current = false;
        }
      }
      const submit = e => {
        e.preventDefault();
        e.stopPropagation();
        return save(follow);
      };
      const reload = h(Button, { variant: "outline", onClick: discard }, t("reload"));
      if (!scoped) {
        return h("form", { "data-compaction-editor": "global", noValidate: true, onSubmit: submit },
          h(SettingsForm, {
            labels: { unavailable: t("unavailable"), readOnly: t("readonly"), saveFailed: t("failed"), save: t("save"), saving: t("saving") },
            state: { available: true, writable: saved.writable, dirty: !unchanged, invalid: locked || !valid, saving: pending, failed: status === "failed" },
            onSave: () => save(false), onDiscard: discard,
          }, h(SettingsValueField, {
            id, label: t("field"), numeric: true, text, disabled: locked, invalid: !valid, invalidLabel: t("invalid"),
            hint: t(status === "saved" ? "saved" : "current", { current, tokens: (current * 1024).toLocaleString() }),
            overridden: saved.user?.thresholdK !== undefined, overriddenLabel: t("custom"), resetLabel: t("reset"),
            onEdit: next => edit(false, next), onReset: () => save(true),
          }), conflict && h("div", { role: "alert" }, t("conflict", { current }), " ", reload)));
      }
      const preview = valid && value !== current;
      const limit = preview && usage?.official ? Math.min(usage.official, value * 1024) : usage?.effective;
      const notice = usage?.status;
      const formId = `${id}-form`;
      const mode = follow ? "global" : "custom";
      const dismiss = () => { if (!saving.current && !pending) close(); };
      const footer = h("div", { className: "dsh-compaction-actions" },
        h(Button, { disabled: pending, onClick: dismiss }, t("cancel")),
        conflict ? reload : h(Button, { variant: "primary", type: "submit", form: formId, disabled: locked || !valid || unchanged }, t(pending ? "saving" : "save")));
      return h(Modal, { open: true, title: t("sessionField"), closeLabel: t("close"), onClose: dismiss, footer,
        className: "dsh-compaction-dialog", contentClassName: "dsh-compaction-content" },
      h("form", { id: formId, className: "dsh-compaction-session", "data-compaction-editor": "session", noValidate: true, onSubmit: submit },
        h(SegmentedControl, { id, label: t("source"), value: mode, disabled: locked,
          options: [{ value: "global", label: t("follow") }, { value: "custom", label: t("custom") }],
          onChange: next => edit(next === "global") }),
        ["global", "custom"].map(key => h("div", { key, role: "tabpanel", id: `${id}-${key}-panel`,
          "aria-labelledby": `${id}-${key}`, hidden: key !== mode, className: "ct-source" },
          key === "global" ? t("inherited", { globalK }) : value !== globalK ? t("globalLimit", { globalK }) : t("pinned"))),
        h("div", { className: "ct-field" },
          h(Input, { id: `${id}-amount`, type: "text", inputMode: "numeric", autoComplete: "off", value: text, disabled: locked,
            icon: h(IconEditOutlineRegular, { size: 16, "aria-hidden": true }), "aria-label": t("amount"),
            "data-modal-autofocus": !locked && !mobile ? "" : undefined, onFocus: e => e.target.select(),
            "data-compaction-input": "", "aria-invalid": !valid, "aria-describedby": error ? `${id}-error` : `${id}-status`,
            onChange: e => edit(false, e.target.value) }),
          h("span", { "aria-hidden": true }, "K"),
          h("span", { id: `${id}-status` }, valid ? t("tokens", { tokens: (value * 1024).toLocaleString() }) : t("amount"))),
        h("div", { className: "ct-presets", role: "group", "aria-label": t("presets") },
          [128, 256, 384, 512].map(k => h(Pill, { key: k, disabled: locked, active: !follow && value === k,
            "aria-pressed": !follow && value === k, onClick: () => edit(false, String(k)) }, `${k}K`))),
        valid && usageScale(usage, limit, preview, t),
        valid && limit > 0 && limit < value * 1024 && h("div", { className: "ct-note" }, t("ceiling", { limit: formatTokens(limit) })),
        (notice?.label || notice?.history) &&
          h("div", { role: "status", className: "ct-note", "data-compaction-state": notice.state },
            h("strong", null, notice.label ?? notice.history), " ", notice.detail),
        error && h("div", { role: "alert", id: `${id}-error` }, t(error, { current }))));
    }

    return {
      inject: ["slots", "locale", "configForms"],
      apply(ctx) {
        const form = ctx.configForms.get("compaction-threshold");
        const subscribe = listener => form.subscribe(listener);
        const snapshot = () => form.getSnapshot();
        function withSettings(Component) {
          return function Connected(props) {
            const saved = React.useSyncExternalStore(subscribe, snapshot);
            return h(Component, { ...props, key: props.sessionId, saved, form });
          };
        }
        ctx.effect(() => ctx.locale.register(NS, {
          zh: {
            used: "已用 {tokens} tokens", usage: "本会话用量", balance: "剩余 {percent}%", preview: "预览 · {balance}",
            presets: "快捷设置本会话阈值", ceiling: "受模型限制，预计在 {limit} 触发压缩。",
            running: "正在压缩", summarizing: "正在生成摘要，完成后会更新余量。",
            reached: "已达阈值", nextCheck: "下一步开始前会再次检查用量。",
            summaryFailed: "上次压缩失败 · {reason}", manual: "会话空闲时可发送 /compact 手动重试。",
            waiting: "等待重试 · {reason}", retryReady: "可重试 · {reason}",
            retryDetail: "上次压缩失败。用量再增加约 {count} tokens 后可自动重试，空闲时也可发送 /compact。",
            timeout: "请求超时", network: "网络异常", savings: "摘要过长", unknown: "原因未知",
            remaining: "压缩剩余 {percent}% · 阈值 {threshold}",
            limit: "阈值 {threshold}", edit: "修改本会话的自动压缩阈值",
            localRemaining: "压缩剩余 {percent}% · 本会话 {threshold}", localLimit: "本会话 {threshold}",
            sessionField: "本会话压缩阈值", source: "阈值来源", amount: "压缩阈值（K）", follow: "跟随全局", custom: "自定义",
            inherited: "当前跟随全局 {globalK}K，编辑数值将切换为自定义。", pinned: "保存后，修改全局阈值不会影响本会话。",
            tokens: "{tokens} tokens", globalLimit: "全局 {globalK}K", cancel: "取消", close: "关闭",
            restart: "会话设置尚未加载，请完整退出并重开 DSH。",
            threshold: "自动压缩阈值：{threshold} · 点击修改本会话阈值",
            limited: "设定阈值：{threshold}，当前模型预计触发点：{effective} · 点击修改本会话阈值",
            field: "全局自动压缩阈值（K）", save: "保存", saving: "保存中…", reset: "恢复默认", reload: "载入最新值",
            current: "当前 {current}K（{tokens} tokens）", saved: "已保存 {current}K（{tokens} tokens）",
            invalid: "请输入有效的正整数，1K 等于 1,024 tokens。", conflict: "阈值已改为 {current}K，请载入最新值后重试。",
            loading: "正在读取阈值…", unavailable: "阈值设置不可用，请检查压缩插件是否已启用。",
            readonly: "当前配置只读。", failed: "未能确认保存，请检查配置后重试。",
          },
          en: {
            used: "{tokens} tokens used", usage: "Session usage", balance: "{percent}% left", preview: "Preview · {balance}",
            presets: "Session limit presets", ceiling: "The current model may compact earlier, at {limit}.",
            running: "Compacting", summarizing: "Creating a summary. Usage will update when it finishes.",
            reached: "Limit reached", nextCheck: "Usage will be checked before the next step.",
            summaryFailed: "Last compaction failed · {reason}", manual: "Send /compact when the session is idle to retry.",
            waiting: "Waiting to retry · {reason}", retryReady: "Retry eligible · {reason}",
            retryDetail: "Compaction failed. Eligible to retry after about {count} more tokens. Send /compact when idle to retry now.",
            timeout: "Timeout", network: "Network error", savings: "Summary too long", unknown: "Unknown cause",
            remaining: "Compaction remaining {percent}% · Limit {threshold}",
            limit: "Limit {threshold}", edit: "Edit compaction threshold for this session",
            localRemaining: "Compaction remaining {percent}% · Session {threshold}", localLimit: "Session {threshold}",
            sessionField: "Session compaction threshold", source: "Threshold source", amount: "Compaction threshold (K)", follow: "Follow global", custom: "Custom",
            inherited: "Following the global limit of {globalK}K. Editing the value switches to Custom.", pinned: "After saving, global changes won’t affect this session.",
            tokens: "{tokens} tokens", globalLimit: "Global {globalK}K", cancel: "Cancel", close: "Close",
            restart: "Session settings are not loaded. Quit and reopen DSH.",
            threshold: "Automatic compaction threshold: {threshold}. Click to edit for this session.",
            limited: "Configured: {threshold}. Estimated model trigger: {effective}. Click to edit for this session.",
            field: "Global compaction threshold (K)", save: "Save", saving: "Saving…", reset: "Reset to default", reload: "Load latest",
            current: "Current: {current}K ({tokens} tokens)", saved: "Saved: {current}K ({tokens} tokens)",
            invalid: "Enter a positive whole number. 1K equals 1,024 tokens.", conflict: "Threshold changed to {current}K. Load the latest value and try again.",
            loading: "Loading threshold…", unavailable: "Threshold unavailable. Check that the compaction plugin is enabled.",
            readonly: "This profile is read-only.", failed: "Could not confirm the save. Check your settings and try again.",
          },
        }), "compaction-context-meter: locale");
        ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
          name: "conversation.composer.dock",
          id: "compaction-remaining",
          order: 2,
          locale: NS,
        }, withSettings(CompactionRemaining)));
        ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
          name: "plugins.bundle.config", key: BUNDLE, locale: NS,
        }, withSettings(ThresholdForm)));
      },
    };
  },
});
