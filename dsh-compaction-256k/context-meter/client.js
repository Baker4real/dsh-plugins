window.__ModuleLoader__.load({
  id: "@local/dsh-compaction-context-meter",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const NS = "compaction-context-meter";
    const BUNDLE = "@local/dsh-compaction-256k";
    const css = `
      .dsh-compaction-remaining {
        flex: 0 1 auto;
        min-width: 0;
        display: inline-flex;
        align-items: center;
        padding: 1px 8px;
        background: transparent;
        border: 0;
        color: var(--dsw-alias-label-secondary);
        font-family: inherit;
        font-size: var(--dsh-content-font-size-secondary, 13px);
        font-variant-numeric: tabular-nums;
        line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
        flex-wrap: wrap;
        overflow-wrap: anywhere;
      }
      button.dsh-compaction-remaining { cursor: pointer; }
      button.dsh-compaction-remaining:hover { color: var(--dsw-alias-brand-primary); text-decoration: underline; }
      button.dsh-compaction-remaining:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .dsh-compaction-dialog {
        --ct-ink: var(--dsw-alias-label-primary);
        --ct-muted: var(--dsw-alias-label-secondary);
        --ct-paper: var(--dsw-alias-bg-base);
        --ct-accent: var(--dsw-alias-brand-primary);
        --ct-wash: color-mix(in srgb, var(--ct-ink) 6%, var(--ct-paper));
        box-sizing: border-box; width: min(368px, calc(100vw - 28px)); max-height: calc(100dvh - 28px);
        margin: auto; padding: 22px; border: 0; border-radius: 8px;
        color: var(--ct-ink); background: var(--ct-paper);
        box-shadow: 0 12px 42px color-mix(in srgb, var(--ct-ink) 14%, transparent);
        font: inherit; font-size: 14px; line-height: 1.45; letter-spacing: 0; text-align: start;
        white-space: normal; overflow: auto; overflow-wrap: anywhere; font-variant-numeric: tabular-nums;
      }
      .dsh-compaction-dialog::backdrop { background: color-mix(in srgb, var(--dsw-alias-label-primary) 23%, transparent); }
      .dsh-compaction-session { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; margin: 0; }
      .dsh-compaction-heading { font-size: 16px; line-height: 24px; font-weight: 600; color: var(--ct-ink); }
      .dsh-compaction-modes {
        display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px;
        padding: 3px; background: var(--ct-wash); border-radius: 8px;
      }
      .dsh-compaction-modes label { position: relative; display: grid; min-width: 0; }
      .dsh-compaction-modes input {
        position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer;
      }
      .dsh-compaction-modes span {
        display: grid; place-items: center; min-height: 32px; padding-inline: 6px; border-radius: 6px;
        text-align: center; font-size: 13px; font-weight: 500; color: var(--ct-muted);
      }
      .dsh-compaction-modes input:enabled:hover + span { color: var(--ct-ink); }
      .dsh-compaction-modes input:checked + span {
        background: var(--ct-paper); color: var(--ct-ink); font-weight: 600;
        box-shadow: 0 1px 4px color-mix(in srgb, var(--ct-ink) 12%, transparent);
      }
      .dsh-compaction-modes input:focus-visible + span, .dsh-compaction-actions button:focus-visible {
        outline: 2px solid var(--ct-accent); outline-offset: 2px;
      }
      .dsh-compaction-value {
        display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
        padding: 9px 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; cursor: text;
      }
      .dsh-compaction-value:focus-within { border-color: var(--ct-accent); }
      .dsh-compaction-value[data-invalid=true] { border-color: var(--dsw-alias-state-error-primary); }
      .dsh-compaction-amount { display: flex; align-items: baseline; min-width: 0; gap: 4px; flex: 1 1 7ch; }
      .dsh-compaction-amount input {
        appearance: none; box-sizing: border-box; min-width: 0; max-width: calc(100% - 20px); width: 4ch;
        margin: 0; padding: 0; border: 0; border-radius: 0; outline: none; box-shadow: none;
        color: var(--ct-ink); caret-color: var(--ct-accent); background: transparent;
        font: inherit; font-size: 20px; font-weight: 550; line-height: 28px; font-variant-numeric: tabular-nums;
      }
      .dsh-compaction-amount span { color: var(--ct-muted); font-size: 14px; }
      .dsh-compaction-conversion, .dsh-compaction-actions span { font-size: 12px; color: var(--ct-muted); }
      .dsh-compaction-conversion { margin-inline-start: auto; }
      .dsh-compaction-session [role=alert] { font-size: 13px; color: var(--dsw-alias-state-error-primary); }
      .dsh-compaction-actions {
        display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, auto) minmax(0, auto);
        gap: 8px; align-items: center; margin-top: 6px;
      }
      .dsh-compaction-actions button {
        box-sizing: border-box; margin: 0; padding: 6px 15px; min-width: 0; min-height: 34px;
        border: 0; border-radius: 7px; font: inherit; font-weight: 500; text-align: center; cursor: pointer;
        color: var(--ct-muted); background: transparent; white-space: normal;
      }
      .dsh-compaction-actions button:first-of-type { grid-column: 2; }
      .dsh-compaction-actions button:first-of-type:enabled:hover { color: var(--ct-ink); background: var(--ct-wash); }
      .dsh-compaction-actions button:last-child { min-width: min(80px, 28vw); background: var(--ct-ink); color: var(--ct-paper); }
      .dsh-compaction-actions button:last-child:enabled:hover { background: color-mix(in srgb, var(--ct-ink) 86%, var(--ct-paper)); }
      .dsh-compaction-actions button:disabled { cursor: default; background: var(--ct-wash); color: var(--ct-muted); }
      .dsh-compaction-actions button:enabled:active { opacity: .8; }
      @media (max-width: 360px) {
        .dsh-compaction-dialog { padding: 16px; }
        .dsh-compaction-actions button { padding-inline: 10px; }
      }
      @media (pointer: coarse) {
        .dsh-compaction-modes span, .dsh-compaction-actions button { min-height: 44px; }
      }
      @media (forced-colors: active) {
        .dsh-compaction-modes input:checked + span, .dsh-compaction-value:focus-within { outline: 2px solid Highlight; }
        .dsh-compaction-actions button, .dsh-compaction-dialog { border: 1px solid ButtonText; }
      }
      .dsh-compaction-form { display: grid; gap: 8px; color: var(--dsw-alias-label-primary); }
      .dsh-compaction-form label { font-weight: 500; }
      .dsh-compaction-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
      .dsh-compaction-form :is(input, button) {
        box-sizing: border-box; min-height: 32px; max-width: 100%; padding: 4px 10px; font: inherit; color: inherit;
        background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px;
      }
      .dsh-compaction-form input { width: 12ch; font-variant-numeric: tabular-nums; }
      .dsh-compaction-form button:enabled { cursor: pointer; }
      .dsh-compaction-form button:enabled:hover { background: var(--dsw-alias-bg-layer-2); }
      .dsh-compaction-form button[type=submit]:enabled { color: var(--dsw-alias-brand-primary); border-color: currentColor; }
      .dsh-compaction-form :disabled { opacity: .55; }
      .dsh-compaction-form :focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .dsh-compaction-form [role=status] { color: var(--dsw-alias-label-secondary); font-size: 13px; }
      .dsh-compaction-form [role=alert] { color: var(--dsw-alias-state-error-primary); }
      .dsh-compaction-form input[aria-invalid=true] {
        border-color: var(--dsw-alias-state-error-primary);
      }
    `;

    function formatTokens(value) {
      return value % 1024 === 0 ? `${value / 1024}K` : value.toLocaleString();
    }

    function CompactionRemaining({ useProjection, t, saved, form }) {
      const [editing, setEditing] = React.useState(false);
      const pressure = useProjection("contextPressure");
      const settings = useProjection("compactionSettings");
      if (settings === undefined || settings.auto === false) return null;
      const open = () => setEditing(true);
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
      const meter = effective === undefined
        ? h(LegacyMeter, { useProjection, t, usedTokens, settings, windowSize: pressure?.contextWindow, open })
        : renderMeter(usedTokens, effective, configured, t, "host", open, local != null);
      if (!editing) return meter;
      return h(React.Fragment, null, meter, h(SessionDialog, {
        t, form, saved, sessionKey, presetK: (settings.presetThresholdTokens ?? 262_144) / 1024,
        dismiss: () => setEditing(false),
      }));
    }

    // A linked Client may load before its Host. Only v1 needs the optional timeline.
    function LegacyMeter({ useProjection, t, usedTokens, settings, windowSize, open }) {
      const output = useProjection("contextTimeline")?.maxOutputTokens ?? 0;
      const threshold = Math.floor(Math.min(settings.thresholdTokens,
        windowSize * settings.thresholdRatio, windowSize - output - settings.headroomTokens));
      return renderMeter(usedTokens, threshold, settings.thresholdTokens, t, "legacy", open);
    }

    function renderMeter(usedTokens, thresholdTokens, configured, t, budget, open, pinned = false) {
      if (!Number.isFinite(configured) || configured <= 0) return null;
      const known = Number.isFinite(thresholdTokens) && thresholdTokens > 0;
      const remainingPercent = known && Number.isFinite(usedTokens) && usedTokens >= 0
        ? Math.max(0, Math.round((thresholdTokens - usedTokens) / thresholdTokens * 100)) : undefined;
      const threshold = formatTokens(configured);
      const label = remainingPercent === undefined ? t(pinned ? "localLimit" : "limit", { threshold })
        : t(pinned ? "localRemaining" : "remaining", { percent: remainingPercent, threshold });
      const title = !known || thresholdTokens === configured ? t("threshold", { threshold })
        : t("limited", { threshold, effective: formatTokens(thresholdTokens) });
      return h("button", {
        type: "button", onClick: open, "aria-haspopup": "dialog",
        className: "dsh-compaction-remaining",
        title,
        "aria-label": `${label}. ${t("edit")}`,
        "data-compaction-scope": pinned ? "session" : "global",
        "data-compaction-configured": configured,
        "data-compaction-remaining": remainingPercent,
        "data-compaction-budget": budget,
        "data-compaction-threshold": known ? thresholdTokens : undefined,
      }, h("style", null, css), label);
    }

    function SessionDialog({ t, form, saved, sessionKey, presetK, dismiss }) {
      const ref = React.useRef(null);
      const saving = React.useRef(false);
      React.useEffect(() => {
        const dialog = ref.current;
        dialog.showModal();
        return () => dialog.close();
      }, []);
      const close = () => ref.current.close();
      return h("dialog", { ref, className: "dsh-compaction-dialog", "aria-label": t("edit"),
        onCancel: event => { if (saving.current) event.preventDefault(); },
        onClose: () => { if (!ref.current?.open) dismiss(); } },
      h("style", null, css),
      sessionKey && saved.status === "ready"
        ? h(ThresholdForm, { key: sessionKey, t, form, saved, sessionKey, presetK, close, saving })
        : h("div", { className: "dsh-compaction-form" },
          h("div", { role: "status" }, t(saved.status === "loading" ? "loading" : "restart")),
          h("button", { type: "button", onClick: close }, t("close"))));
    }

    function ThresholdForm({ t, form, saved, sessionKey, presetK = 256, close, saving }) {
      const id = React.useId();
      const [draft, setDraft] = React.useState(null);
      const [status, setStatus] = React.useState("");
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
      const locked = !saved.writable || pending;
      const error = !saved.writable ? "readonly" : conflict ? "conflict" : !valid ? "invalid" : status === "failed" ? "failed" : "";
      function edit(follow, text = draft?.text ?? String(current)) {
        setDraft({ ...(draft ?? { current, local }), follow, text });
        setStatus("");
      }
      async function save(reset) {
        if (locked || conflict || ((scoped || !reset) && (!valid || unchanged))) return;
        const path = scoped ? ["sessionThresholds", sessionKey] : ["thresholdK"];
        if (saving) saving.current = true;
        setStatus("saving");
        try {
          const ok = await form.mutate([reset ? { op: "unset", path } : { op: "set", path, value }], saved.revision);
          if (ok) setDraft(null);
          setStatus(ok ? "saved" : "failed");
          if (ok && scoped) close();
        } catch {
          setStatus("failed");
        } finally {
          if (saving) saving.current = false;
        }
      }
      const submit = e => {
        e.preventDefault();
        e.stopPropagation();
        return save(follow);
      };
      const input = h("input", {
        id, type: "text", inputMode: "numeric", autoComplete: "off", value: text, disabled: locked,
        ...(scoped ? { style: { width: `${Math.max(1, text.length) + 0.2}ch` }, "aria-label": t("amount") } : {}),
        "data-compaction-input": "", "aria-invalid": !valid, "aria-describedby": scoped && error ? `${id}-error` : `${id}-status`,
        onChange: e => edit(false, e.target.value),
      });
      const primary = conflict
        ? h("button", { type: "button", onClick: () => { setDraft(null); setStatus(""); } }, t("reload"))
        : h("button", { type: "submit", disabled: locked || !valid || unchanged }, t(pending ? "saving" : "save"));
      if (!scoped) {
        return h("form", { className: "dsh-compaction-form", "data-compaction-editor": "global", noValidate: true, onSubmit: submit },
          h("style", null, css), h("label", { htmlFor: id }, t("field")),
          h("div", { className: "dsh-compaction-controls" }, input, primary,
            h("button", { type: "button", disabled: locked || conflict || saved.user?.thresholdK === undefined,
              onClick: () => void save(true) }, t("reset"))),
          h("div", { id: `${id}-status`, role: error ? "alert" : "status" },
            error ? t(error, { current }) : t(status === "saved" ? "saved" : "current", { current, tokens: (current * 1024).toLocaleString() })));
      }
      const mode = (value, label) => h("label", null,
        h("input", { type: "radio", name: `${id}-mode`, value, checked: follow === (value === "global"),
          disabled: locked, onChange: () => edit(value === "global") }), h("span", null, label));
      return h("form", { className: "dsh-compaction-session", "data-compaction-editor": "session", noValidate: true, onSubmit: submit },
        h("label", { className: "dsh-compaction-heading", htmlFor: id }, t("sessionField")),
        h("div", { className: "dsh-compaction-modes", role: "radiogroup", "aria-label": t("source") },
          mode("global", t("follow")), mode("custom", t("custom"))),
        h("label", { className: "dsh-compaction-value", htmlFor: id, "data-invalid": !valid },
          h("span", { className: "dsh-compaction-amount" }, input, h("span", null, "K")),
          h("span", { id: `${id}-status`, className: "dsh-compaction-conversion" },
            valid && t("tokens", { tokens: (value * 1024).toLocaleString() }))),
        error && h("div", { role: "alert", id: `${id}-error` }, t(error, { current })),
        h("div", { className: "dsh-compaction-actions" },
          !follow && value !== globalK && h("span", null, t("globalLimit", { globalK })),
          h("button", { type: "button", disabled: pending, onClick: close }, t("cancel")), primary));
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
            remaining: "压缩剩余 {percent}% · 阈值 {threshold}",
            limit: "阈值 {threshold}", edit: "修改本会话的自动压缩阈值",
            localRemaining: "压缩剩余 {percent}% · 本会话 {threshold}", localLimit: "本会话 {threshold}",
            sessionField: "本会话压缩阈值", source: "阈值来源", amount: "压缩阈值（K）", follow: "跟随全局", custom: "自定义",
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
            remaining: "Compaction remaining {percent}% · Limit {threshold}",
            limit: "Limit {threshold}", edit: "Edit compaction threshold for this session",
            localRemaining: "Compaction remaining {percent}% · Session {threshold}", localLimit: "Session {threshold}",
            sessionField: "Session compaction threshold", source: "Threshold source", amount: "Compaction threshold (K)", follow: "Follow global", custom: "Custom",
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
