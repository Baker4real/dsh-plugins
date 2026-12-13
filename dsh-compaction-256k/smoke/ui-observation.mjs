export function matchesDock(actual, native, state) {
  const fields = ["fontFamily", "fontSize", "fontWeight", "lineHeight"];
  if (!["waiting", "failed", "running"].includes(state)) fields.push("color");
  return fields.every(key => actual?.[key] && actual[key] === native?.[key]);
}

export function verifyObservation(observation, { scope, thresholdK, dialog = false, typography = false }) {
  const meter = observation?.meter;
  if (!meter?.visible || meter.budget !== "host" || !["global", "session"].includes(meter.scope)) return false;
  if (!meter.state || (typography && !matchesDock(meter.style, meter.nativeStyle, meter.state))) return false;
  if (scope !== undefined && scope !== meter.scope) return false;
  const configured = Number(meter.configured);
  const effective = Number(meter.threshold);
  if (!Number.isSafeInteger(configured) || configured < 1 || !Number.isSafeInteger(effective)
      || effective < 1 || effective > configured || (thresholdK !== undefined && thresholdK * 1024 !== configured)) return false;
  if (!/^(?:100|[1-9]?\d)$/.test(meter.remaining) || !meter.title) return false;
  const text = meter.text ?? "";
  if (text.match(/(\d+)K\s*$/)?.[1] !== String(configured / 1024)) return false;
  if (meter.state !== "normal") {
    const prefix = {
      reached: /^(已达阈值|Limit reached) · /, running: /^(正在压缩|Compacting) · /,
      failed: /^(上次压缩失败|Last compaction failed) · /, waiting: /^(等待重试|Waiting to retry) · /,
      "retry-ready": /^(可重试|Retry eligible) · /,
    };
    if (!Object.hasOwn(prefix, meter.state) || !prefix[meter.state].test(text)) return false;
    if (meter.state !== "running" && meter.remaining !== "0") return false;
  } else {
    const percent = text.match(/(<?\d+)%/)?.[1];
    if (percent !== (meter.remaining === "0" ? "<1" : meter.remaining)) return false;
  }
  if (!dialog) return true;
  const editor = observation.dialog;
  return editor?.visible === true && editor.sameRow === true && editor.mode === (meter.scope === "session" ? "custom" : "global")
    && editor.value === String(configured / 1024);
}
