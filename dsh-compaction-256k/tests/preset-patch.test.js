import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadOverlayPatches } from "@deepseek-ai/dsh-app-boot";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENGINE_PACKAGE = "@local/dsh-compaction-256k";
const PRESETS = ["standard", "chat", "ptc", "minimal", "cordis"];

function engineRows(rows, found = []) {
  for (const row of rows ?? []) {
    if (row.group === true) engineRows(row.config, found);
    else if (row.name === ENGINE_PACKAGE) found.push(row);
  }
  return found;
}

test("all five Agent presets fall back to 256K and keep the shipped tools", () => {
  const patches = loadOverlayPatches("dsh", join(projectRoot, "cordis.patch.yml"));
  const thresholds = Object.fromEntries(PRESETS.map((preset) => {
    const declared = patches.filter((patch) => patch.id === `preset-${preset}`);
    assert.equal(declared.length, 1, `preset-${preset} is patched once`);
    const rows = engineRows(declared[0].config.plugins);
    assert.equal(rows.length, 1, `preset-${preset} has one ${ENGINE_PACKAGE} row`);
    const names = declared[0].config.plugins.map(row => row.name);
    if (["standard", "ptc", "cordis"].includes(preset)) assert.ok(names.includes("@deepseek-ai/dsh-plugin-manager/tools"));
    if (["standard", "ptc"].includes(preset)) assert.ok(names.includes("@deepseek-ai/dsh-tool-document"));
    if (preset === "ptc") assert.ok(names.includes("@deepseek-ai/dsh-tool-registry-ptc"));
    if (preset === "standard") assert.ok(names.includes("@deepseek-ai/dsh-tool-cordis"));
    return [preset, rows[0].config?.thresholdTokens];
  }));
  assert.deepEqual(thresholds, Object.fromEntries(PRESETS.map((preset) => [preset, 262_144])));
});
