import { mkdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { verifyObservation } from "./ui-observation.mjs";

const proxy = process.env.WEB_ACCESS_PROXY ?? "http://localhost:3456";
const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  scope: { type: "string" }, thresholdK: { type: "string" }, dialog: { type: "boolean" },
  typography: { type: "boolean" },
} });
if (positionals.length !== 1) throw new Error("Pass the exact connected page origin and path");
const url = new URL(positionals[0]);
if (url.username || url.password || url.search || url.hash || !["http:", "https:", "dsh-app:"].includes(url.protocol)) {
  throw new Error("Use only the connected page origin and path");
}
const targetUrl = url.href;
const timeoutMs = 20_000;
const resultPath = "D:/agents/run-evidence/dsh-compaction-256k/ui-smoke-result.json";

async function request(path, options = {}) {
  const response = await fetch(`${proxy}${path}`, {
    ...options,
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`web-access: HTTP ${response.status}`);
  return text.length === 0 ? null : JSON.parse(text);
}

const expression = `(() => {
  const visible = node => {
    if (!node?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
  };
  const matches = [...document.querySelectorAll("button[data-compaction-remaining][aria-haspopup=dialog]")].filter(visible);
  if (matches.length !== 1) return { meter: null };
  const element = matches[0];
  const styleOf = node => {
    if (!visible(node) || node.matches(":hover")) return null;
    const { fontFamily, fontSize, fontWeight, lineHeight, color } = getComputedStyle(node);
    return { fontFamily, fontSize, fontWeight, lineHeight, color };
  };
  const native = element.closest("[data-composer-dock]")?.querySelector(":scope > :last-child button");
  const dialogs = document.querySelectorAll('.dsh-compaction-dialog[role=dialog][aria-modal=true]');
  const dialog = element.getAttribute('aria-expanded') === 'true' && dialogs.length === 1 ? dialogs[0] : null;
  const editor = dialog?.querySelector("[data-compaction-editor=session]");
  const buttons = [...(dialog?.querySelectorAll(".dsh-compaction-actions button") ?? [])];
  const selected = editor?.querySelector('[role=tab][aria-selected=true]');
  const panel = document.getElementById(selected?.getAttribute('aria-controls') ?? '');
  const input = editor?.querySelector("[data-compaction-input]");
  return {
    dialog: editor ? {
      visible: visible(editor) && visible(input) && buttons.length === 2 && buttons.every(visible),
      mode: visible(panel) && panel.getAttribute('aria-labelledby') === selected?.id ? selected.id.split('-').at(-1) : undefined,
      value: input?.value,
      sameRow: buttons.length === 2 && Math.abs(buttons[0].getBoundingClientRect().top - buttons[1].getBoundingClientRect().top) <= 1,
    } : null,
    meter: {
      visible: true, text: element.innerText.trim(),
      ...(${Boolean(values.typography)} && { style: styleOf(element), nativeStyle: styleOf(native) }),
      budget: element.dataset.compactionBudget, scope: element.dataset.compactionScope, state: element.dataset.compactionState,
      configured: element.dataset.compactionConfigured,
      remaining: element.getAttribute('data-compaction-remaining'),
      threshold: element.getAttribute('data-compaction-threshold'),
      title: element.getAttribute('aria-description') ?? '',
    },
  };
})()`;

let result;
try {
  const health = await request("/health");
  if (health.connected !== true) throw new Error("web-access proxy has no connected browser");
  const targets = await request("/targets");
  const pages = targets.filter((target) => {
    try {
      const candidate = new URL(target.url);
      return candidate.protocol === url.protocol && candidate.host === url.host && candidate.pathname === url.pathname;
    } catch { return false; }
  });
  if (pages.length !== 1) throw new Error("Expected exactly one connected page at the requested path");
  const { targetId } = pages[0];
  const deadline = Date.now() + timeoutMs;
  let observation;
  do {
    const evaluated = await request(`/eval?target=${encodeURIComponent(targetId)}`, {
      method: "POST",
      body: expression,
    });
    if (evaluated.error !== undefined) throw new Error("UI observation failed");
    observation = evaluated.value;
    if (verifyObservation(observation, values)) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  } while (Date.now() < deadline);

  result = {
    status: verifyObservation(observation, values) ? "pass" : "fail",
    scope: values.dialog ? "client-dialog-layout" : "client-meter",
    targetUrl,
    ...(values.dialog ? { dialog: observation?.dialog ?? null } : {}),
    meter: observation?.meter ?? null,
  };
} catch (error) {
  result = {
    status: "fail",
    scope: "client-dom",
    targetUrl,
    error: error instanceof Error ? error.message : String(error),
  };
}

await mkdir("D:/agents/run-evidence/dsh-compaction-256k", { recursive: true });
await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
console.log(JSON.stringify(result, null, 2));
if (result.status !== "pass") process.exitCode = 1;
