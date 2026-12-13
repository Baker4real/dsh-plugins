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
        color: var(--dsw-alias-label-tertiary);
        font-family: inherit;
        font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
        font-weight: 400;
        font-variant-numeric: tabular-nums;
        line-height: calc(20px + var(--dsh-content-font-delta-secondary, 0px));
        flex-wrap: wrap;
        overflow-wrap: anywhere;
      }
      button.dsh-compaction-remaining { cursor: pointer; }
      .dsh-compaction-remaining:is([data-compaction-state=failed],[data-compaction-state=waiting]) {
        color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 72%, var(--dsw-alias-label-primary));
      }
      .dsh-compaction-remaining[data-compaction-state=running], button.dsh-compaction-remaining:hover {
        color: var(--dsw-alias-brand-primary);
      }
      .dsh-compaction-remaining[data-compaction-state=running]::before {
        content: ''; width: 11px; height: 11px; border: 1.5px solid currentColor;
        border-inline-end-color: transparent; border-radius: 50%; margin-inline-end: 6px;
        animation: ct-spin 900ms linear infinite;
      }
      @keyframes ct-spin { to { transform: rotate(1turn); } }
      button.dsh-compaction-remaining:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .dsh-compaction-dialog {
        --ct-ink: var(--dsw-alias-label-primary);
        --ct-muted: color-mix(in srgb, var(--dsw-alias-label-secondary) 78%, var(--ct-ink));
        --ct-paper: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-base));
        --ct-accent: var(--dsw-alias-brand-primary);
        --ct-brand-ink: color-mix(in srgb, var(--ct-accent) 76%, var(--ct-ink));
        --ct-wash: color-mix(in srgb, var(--ct-ink) 5%, var(--ct-paper));
        --ct-line: var(--dsw-alias-border-l2);
        --ct-ease: cubic-bezier(.16,1,.3,1);
        box-sizing: border-box; width: min(410px, calc(100vw - 24px)); max-width: none; max-height: calc(100dvh - 24px);
        margin: auto; padding: 20px 24px; border: 0; border-radius: 16px;
        color: var(--ct-ink); background: var(--ct-paper);
        box-shadow: 0 18px 60px color-mix(in srgb, var(--ct-ink) 17%, transparent);
        font: inherit; font-size: 14px; line-height: 1.45; letter-spacing: 0; text-align: start;
        white-space: normal; overflow: auto; overflow-wrap: anywhere; font-variant-numeric: tabular-nums;
        scrollbar-width: thin; scrollbar-color: var(--ct-line) transparent;
      }
      .dsh-compaction-dialog::backdrop { background: color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent); }
      .dsh-compaction-session { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; margin: 0; }
      .dsh-compaction-session * { box-sizing: border-box; min-width: 0; }
      .dsh-compaction-session button {
        appearance: none; display: inline-flex; justify-content: center; align-items: center;
        font: inherit; font-weight: 500; min-height: 32px; padding: 0; margin: 0; cursor: pointer;
        border: none; border-radius: 8px; background: transparent; color: var(--ct-muted); white-space: normal;
        transition: background-color 140ms var(--ct-ease), color 140ms var(--ct-ease), transform 140ms var(--ct-ease);
      }
      .dsh-compaction-session button:enabled:hover { color: var(--ct-ink); background: var(--ct-wash); }
      .dsh-compaction-session button:enabled:active { transform: scale(.97); }
      .dsh-compaction-session button:disabled { opacity: .64; cursor: default; }
      @scope (.dsh-compaction-dialog) {
      .ct-heading, .ct-setting, .ct-caption, .ct-amount { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .ct-heading { font-size: 16px; font-weight: 600; line-height: 1.4; }
      .ct-heading .ct-dismiss { width: 32px; flex-shrink: 0; margin-inline-end: -6px; }
      .ct-dismiss svg { width: 18px; height: 18px; }
      .ct-setting, .ct-caption { flex-wrap: wrap; }
      .ct-setting { gap: 12px; align-items: flex-start; }
      .ct-value { display: grid; grid-template-columns: minmax(0, 1fr); max-width: 100%; gap: 4px; cursor: text; }
      .ct-amount { align-items: baseline; justify-content: flex-start; gap: 4px; width: fit-content; max-width: 100%;
        border-bottom: 1px solid transparent; transition: border-color 140ms var(--ct-ease); }
      .ct-value:hover .ct-amount { border-color: var(--ct-line); }
      .ct-value:focus-within .ct-amount { border-color: var(--ct-accent); }
      .ct-value[data-invalid=true] .ct-amount { border-color: var(--dsw-alias-state-error-primary); }
      .ct-amount input {
        appearance: none; min-width: 1.2ch; flex: 0 1 auto; padding: 0; margin: 0;
        border: 0; border-radius: 0; outline: none; box-shadow: none; background: transparent; color: var(--ct-ink);
        font: inherit; font-size: 36px; font-weight: 600; line-height: 42px; font-variant-numeric: tabular-nums;
        caret-color: var(--ct-accent);
      }
      .ct-amount input::selection { background: color-mix(in srgb, var(--ct-accent) 25%, transparent); }
      .ct-amount span { flex: none; font-size: 20px; font-weight: 500; color: var(--ct-muted); }
      .ct-amount svg { align-self: center; color: var(--ct-muted); margin-inline-start: 3px; flex: none; }
      .ct-value:is(:hover,:focus-within) svg { color: var(--ct-accent); }
      .ct-source { display: grid; justify-items: end; margin-inline-start: auto; margin-top: 4px; gap: 7px; }
      .ct-source > span, .ct-conversion, .ct-caption { font-size: 12px; line-height: 18px; color: var(--ct-muted); }
      .dsh-compaction-modes {
        display: flex; padding: 3px; gap: 2px; background: var(--ct-wash); border-radius: 10px;
      }
      .dsh-compaction-modes label { position: relative; display: grid; min-width: 0; }
      .dsh-compaction-modes input {
        position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; z-index: 1;
      }
      .dsh-compaction-modes span {
        display: grid; place-items: center; min-height: 30px; padding: 4px 11px; border-radius: 7px;
        text-align: center; font-size: 13px; font-weight: 500; color: var(--ct-muted);
        transition: background-color 140ms var(--ct-ease), color 140ms var(--ct-ease);
      }
      .dsh-compaction-modes input:enabled:hover + span { color: var(--ct-ink); }
      .dsh-compaction-modes input:checked + span {
        background: var(--ct-paper); color: var(--ct-brand-ink); font-weight: 600;
        box-shadow: 0 1px 3px color-mix(in srgb, var(--ct-ink) 11%, transparent);
      }
      .dsh-compaction-modes input:focus-visible + span, .dsh-compaction-session button:focus-visible {
        outline: 2px solid var(--ct-accent); outline-offset: 2px;
      }
      .ct-scale { --ct-fill: var(--ct-accent); display: grid; gap: 7px; }
      .ct-scale[data-full=true] { --ct-fill: var(--dsw-alias-state-warn-primary); }
      .ct-ruler { display: flex; justify-content: space-between; align-items: end; position: relative; height: 24px; margin: 0 2px; }
      .ct-ruler i { height: 11px; width: 2px; border-radius: 1px; background: color-mix(in srgb, var(--ct-ink) 17%, var(--ct-paper)); }
      .ct-ruler i:nth-child(5n+1) { height: 17px; }
      .ct-ruler i[data-lit=true], .ct-ruler b { background: var(--ct-fill); }
      .ct-ruler b { position: absolute; width: 4px; height: 23px; bottom: 0; border-radius: 2px;
        transform: translateX(-50%); outline: 2px solid var(--ct-paper); transition: inset-inline-start 220ms var(--ct-ease); }
      .ct-caption strong { color: var(--ct-brand-ink); font-weight: 600; }
      .ct-scale[data-full=true] strong { color: var(--ct-ink); }
      .ct-note { color: var(--ct-muted); font-size: 13px; line-height: 1.6; }
      .ct-note strong { color: var(--ct-ink); font-weight: 600; }
      .ct-note[data-compaction-state=running] strong { color: var(--ct-brand-ink); }
      .ct-note:is([data-compaction-state=failed],[data-compaction-state=waiting]) strong,
      .dsh-compaction-session [role=alert] { color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 75%, var(--ct-ink)); }
      .ct-presets { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 8px; }
      .ct-presets button { font-size: 13px; border: 1px solid var(--ct-line); color: var(--ct-ink); }
      .ct-presets button[aria-pressed=true], .ct-presets button:enabled:hover {
        color: var(--ct-brand-ink); background: color-mix(in srgb, var(--ct-accent) 8%, var(--ct-paper));
        border-color: color-mix(in srgb, var(--ct-accent) 48%, var(--ct-paper));
      }
      .dsh-compaction-actions {
        display: flex; justify-content: flex-end; gap: 8px; padding-top: 16px; margin-top: 2px;
        border-top: 1px solid var(--dsw-alias-border-l1);
      }
      .dsh-compaction-actions button { min-height: 36px; padding: 6px 16px; }
      .dsh-compaction-actions button:last-child {
        min-width: min(86px, 30vw); color: var(--ct-paper); font-weight: 600; background: var(--ct-brand-ink);
      }
      .dsh-compaction-actions button:last-child:enabled:hover { color: var(--ct-paper); background: color-mix(in srgb, var(--ct-accent) 62%, var(--ct-ink)); }
      .dsh-compaction-actions button:disabled:last-child { opacity: 1; color: var(--ct-brand-ink); background: color-mix(in srgb, var(--ct-accent) 11%, var(--ct-paper)); }
      @media (max-width: 380px) {
        .dsh-compaction-dialog { padding: 16px; }
        .ct-setting { gap: 6px; }
        .dsh-compaction-modes span { padding-inline: 7px; }
        .ct-presets { gap: 5px; }
      }
      @media (pointer: coarse) {
        .dsh-compaction-modes span, .dsh-compaction-session button { min-height: 44px; }
        .ct-heading .ct-dismiss { width: 44px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .dsh-compaction-session * { transition: none; }
      }
      @media (forced-colors: active) {
        .dsh-compaction-modes input:checked + span, .ct-value:focus-within, .ct-presets button[aria-pressed=true] { outline: 2px solid Highlight; }
        .dsh-compaction-session button, .dsh-compaction-dialog { border: 1px solid ButtonText; }
        .ct-ruler i, .ct-ruler b { forced-color-adjust: none; background: GrayText; }
        .ct-ruler i[data-lit=true], .ct-ruler b { background: Highlight; }
      }
      }
      @media (prefers-reduced-motion: reduce) {
        .dsh-compaction-remaining[data-compaction-state=running]::before { animation: none; }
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
      const status = activity(settings, usedTokens, effective, t);
      const meter = effective === undefined
        ? h(LegacyMeter, { useProjection, t, usedTokens, settings, windowSize: pressure?.contextWindow, open })
        : renderMeter(usedTokens, effective, configured, t, "host", open, local != null, status);
      if (!editing) return meter;
      return h(React.Fragment, null, meter, h(SessionDialog, {
        t, form, saved, sessionKey, presetK: (settings.presetThresholdTokens ?? 262_144) / 1024,
        usage: { usedTokens, status, effective, official: settings.officialThresholdTokens },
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

    function renderMeter(usedTokens, thresholdTokens, configured, t, budget, open, pinned = false,
      status = activity({}, usedTokens, thresholdTokens, t)) {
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
      return h("button", {
        type: "button", onClick: open, "aria-haspopup": "dialog",
        className: "dsh-compaction-remaining",
        title: status.detail ? `${status.label ?? status.history}\n${status.detail}\n${description}` : description,
        "data-compaction-state": status.state,
        "aria-label": `${label}. ${t("edit")}`,
        "data-compaction-scope": pinned ? "session" : "global",
        "data-compaction-configured": configured,
        "data-compaction-remaining": remainingPercent,
        "data-compaction-budget": budget,
        "data-compaction-threshold": known ? thresholdTokens : undefined,
      }, h("style", null, css), label);
    }

    function SessionDialog({ t, form, saved, sessionKey, presetK, dismiss, usage }) {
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
        ? h(ThresholdForm, { key: sessionKey, t, form, saved, sessionKey, presetK, close, saving, usage })
        : h("div", { className: "dsh-compaction-form" },
          h("div", { role: "status" }, t(saved.status === "loading" ? "loading" : "restart")),
          h("button", { type: "button", onClick: close }, t("close"))));
    }

    function icon(path) {
      return h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, fill: "none", stroke: "currentColor",
        strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true }, h("path", { d: path }));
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

    function ThresholdForm({ t, form, saved, sessionKey, presetK = 256, close, saving, usage }) {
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
      const locked = !saved.writable || pending || conflict;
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
        ...(scoped ? { style: { width: `${Math.max(1, text.length) + 0.12}ch` }, "aria-label": t("amount"),
          onFocus: e => e.target.select() } : {}),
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
      const preview = valid && value !== current;
      const limit = preview && usage?.official ? Math.min(usage.official, value * 1024) : usage?.effective;
      const notice = usage?.status;
      return h("form", { className: "dsh-compaction-session", "data-compaction-editor": "session", noValidate: true, onSubmit: submit },
        h("div", { className: "ct-heading" },
          h("label", { htmlFor: id }, t("sessionField")),
          h("button", { type: "button", className: "ct-dismiss", disabled: pending,
            "aria-label": t("close"), onClick: close }, icon("M6 6l12 12M18 6 6 18"))),
        h("div", { className: "ct-setting" },
          h("label", { className: "ct-value", htmlFor: id, "data-invalid": !valid },
            h("span", { className: "ct-amount" }, input, h("span", null, "K"),
              icon("M14 5l5 5M5 14l11-11a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L10 19l-7 2z")),
            h("span", { id: `${id}-status`, className: "ct-conversion" },
              valid ? t("tokens", { tokens: (value * 1024).toLocaleString() }) : t("amount"))),
          h("div", { className: "ct-source" },
            h("div", { className: "dsh-compaction-modes", role: "radiogroup", "aria-label": t("source") },
              mode("global", t("follow")), mode("custom", t("custom"))),
            !follow && value !== globalK && h("span", null, t("globalLimit", { globalK })))),
        valid && usageScale(usage, limit, preview, t),
        valid && limit > 0 && limit < value * 1024 && h("div", { className: "ct-note" }, t("ceiling", { limit: formatTokens(limit) })),
        (notice?.label || notice?.history) &&
          h("div", { role: "status", className: "ct-note", "data-compaction-state": notice.state },
            h("strong", null, notice.label ?? notice.history), " ", notice.detail),
        error && h("div", { role: "alert", id: `${id}-error` }, t(error, { current })),
        h("div", { className: "ct-presets", role: "group", "aria-label": t("presets") },
          [128, 256, 384, 512].map(k => h("button", { key: k, type: "button", disabled: locked,
            "aria-pressed": !follow && value === k, onClick: () => edit(false, String(k)) }, `${k}K`))),
        h("div", { className: "dsh-compaction-actions" },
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
