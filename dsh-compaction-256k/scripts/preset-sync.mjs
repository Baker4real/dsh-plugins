import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadOverlayPatches } from "@deepseek-ai/dsh-app-boot";
import { generateOverlay, presetIds, recoverUpstream, upstreamVersion } from "../presets/overlay.mjs";
import { runCheckProcess } from "./run-check-process.mjs";

const webApp = "@deepseek-ai/dsh-web-app";
const patch = fileURLToPath(new URL("../cordis.patch.yml", import.meta.url));
const usage = "preset-sync.mjs check|generate [--resources <desktop resources> | --web-app <unpacked web-app package>] [--write | --out <file>]";
const read = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");

function readSources(root) {
  const manifest = JSON.parse(read(join(root, "package.json")));
  if (manifest.name !== webApp || manifest.version !== upstreamVersion) {
    throw new Error(`expected ${webApp}@${upstreamVersion}; review the upstream version before repinning`);
  }
  const presets = join(root, "presets");
  const names = readdirSync(presets).filter((name) => name.endsWith(".patch.yml"));
  if (names.length !== presetIds.length || !presetIds.every((id) => names.includes(`${id}.patch.yml`))) {
    throw new Error(`upstream preset list drift: expected ${presetIds.join(", ")}`);
  }
  return Object.fromEntries(presetIds.map((id) => [id, read(join(presets, `${id}.patch.yml`))]));
}

// Loader parsing preserves !!js as data. Never activate a preset to obtain the threshold.
function readThreshold() {
  const patches = loadOverlayPatches("dsh", patch);
  const values = presetIds.map((id) => {
    const preset = patches.find((entry) => entry.id === `preset-${id}`);
    const group = preset?.config?.plugins?.find((row) => row.id === "compaction" && row.group === true);
    return group?.config?.find((row) => row.id === "compaction-basic")?.config?.thresholdTokens;
  });
  if (!values.every((value) => value === values[0])) {
    throw new Error("expected the same thresholdTokens in all shipped presets");
  }
  return values[0];
}

async function run() {
  const [action, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: {
    resources: { type: "string" },
    "web-app": { type: "string" },
    write: { type: "boolean" },
    out: { type: "string" },
  } });
  const { resources, "web-app": root, write, out } = values;
  if (action === "--help") return `${usage}\ncheck defaults to offline; generate requires upstream and prints YAML to stdout unless --write or --out <file> writes UTF-8 LF directly.\n`;
  if (!["check", "generate"].includes(action)
      || [resources, root, out].some((value) => value !== undefined && !value.trim())
      || (resources && root) || (write && out)
      || (action === "check" && (write || out))
      || (action === "generate" && !resources && !root)) {
    throw new Error(usage);
  }
  if (resources) {
    const desktop = resolve(resources);
    const childArgs = [
      "--expose-internals", fileURLToPath(import.meta.url), action,
      "--web-app", join(desktop, "app.asar", "dsh", "node_modules", webApp),
    ];
    if (write) childArgs.push("--write");
    if (out) childArgs.push("--out", resolve(out));
    const { stdout } = await runCheckProcess(join(dirname(desktop), "DeepSeek Harness.exe"), childArgs,
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 15_000 });
    return stdout;
  }
  const threshold = readThreshold();
  const current = read(patch);
  const sources = root ? readSources(root) : recoverUpstream(current, threshold);
  const generated = generateOverlay(sources, threshold);
  if (action === "generate") {
    if (write || out) {
      const target = write ? patch : resolve(out);
      writeFileSync(target, generated, "utf8");
      return JSON.stringify({ status: "written", path: target, bytes: Buffer.byteLength(generated, "utf8"), upstreamVersion, presets: presetIds }) + "\n";
    }
    return generated;
  }
  if (generated !== current) throw new Error("cordis.patch.yml drift: review the output of generate against the checked-in overlay");
  return JSON.stringify({ status: "passed", source: root ? webApp : "offline", upstreamVersion, presets: presetIds }) + "\n";
}

try {
  process.stdout.write(await run());
} catch (error) {
  console.error(error.stderr?.trim() || `preset-sync: ${error.message}`);
  process.exitCode = 1;
}
