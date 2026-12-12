export function verifyObservation(observation, { scope, thresholdK, dialog = false }) {
  const meter = observation?.meter;
  if (!meter?.visible || meter.budget !== "host" || !["global", "session"].includes(meter.scope)) return false;
  if (scope !== undefined && scope !== meter.scope) return false;
  const configured = Number(meter.configured);
  const effective = Number(meter.threshold);
  if (!Number.isSafeInteger(configured) || configured < 1 || !Number.isSafeInteger(effective)
      || effective < 1 || effective > configured || (thresholdK !== undefined && thresholdK * 1024 !== configured)) return false;
  if (!/^(?:100|[1-9]?\d)$/.test(meter.remaining) || !meter.title) return false;
  const text = meter.text ?? "";
  if (text.match(/(\d+)%/)?.[1] !== meter.remaining || text.match(/(\d+)K\s*$/)?.[1] !== String(configured / 1024)) return false;
  if (!dialog) return true;
  const editor = observation.dialog;
  return editor?.visible === true && editor.sameRow === true && editor.mode === (meter.scope === "session" ? "custom" : "global")
    && editor.value === String(configured / 1024);
}
