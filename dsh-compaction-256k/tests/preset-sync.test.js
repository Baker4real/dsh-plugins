import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { composeEntries, loadOverlayPatches } from "@deepseek-ai/dsh-app-boot";
import { generateOverlay, recoverUpstream, upstreamVersion } from "../presets/overlay.mjs";

const patch = fileURLToPath(new URL("../cordis.patch.yml", import.meta.url));
const overlay = readFileSync(patch, "utf8").replaceAll("\r\n", "\n");
const [, standard] = loadOverlayPatches("dsh", patch);
const compaction = standard.config.plugins.find((row) => row.id === "compaction");
const threshold = compaction.config.find((row) => row.id === "compaction-basic").config.thresholdTokens;

test("recover the four pinned official presets offline and regenerate the shipped YAML exactly", () => {
  const sources = recoverUpstream(overlay, threshold);
  assert.deepEqual(Object.keys(sources), ["standard", "chat", "ptc", "minimal"]);
  for (const [id, source] of Object.entries(sources)) {
    assert.ok(source.includes(`- insert:\n    - id: preset-${id}\n`));
    assert.ok(!source.includes("@local/"));
  }
  assert.equal(generateOverlay(sources, threshold), overlay);
});

test("reject upstream drift even in untouched tools, settings and chat", () => {
  const sources = recoverUpstream(overlay, threshold);
  for (const [id, original, change] of [
    ["minimal", "readImage: true", "readImage: false"],
    ["standard", "!!js process.platform", "!!js unknown() || process.platform"],
    ["chat", "order: 2", "order: 9"],
    ["ptc", "order: 1", "order: 1\n        unexpected: true"],
  ]) {
    const changed = { ...sources, [id]: sources[id].replace(original, change) };
    assert.throws(() => generateOverlay(changed, threshold), new RegExp(`upstream drift: ${id}`));
  }
  assert.throws(() => generateOverlay({ ...sources, extra: "" }, threshold), /preset list drift/);
});

test("offline check rejects local drift but keeps the threshold configurable", () => {
  for (const changed of [
    overlay.replace("preset-inspect-256k", "other"),
    overlay.replace("readImage: true", "readImage: false"),
    overlay.replace("!!js process.platform", "process.platform"),
    overlay.replace("tool-cordis-compact", "other"),
    overlay.replace(`thresholdTokens: ${threshold}`, `thresholdTokens: ${threshold + 1}`),
  ]) assert.throws(() => recoverUpstream(changed, threshold), /drift/);
  const sources = recoverUpstream(overlay, threshold);
  const updated = generateOverlay(sources, 654321);
  assert.equal(updated, overlay.replaceAll(`thresholdTokens: ${threshold}`, "thresholdTokens: 654321"));
  assert.deepEqual(recoverUpstream(updated, 654321), sources);
  assert.throws(() => generateOverlay(sources, "!!js unknown()"), /thresholdTokens/);
});

function cli(...args) {
  const script = fileURLToPath(new URL("../scripts/preset-sync.mjs", import.meta.url));
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", windowsHide: true });
}

test("CLI checks offline and emits only the full overlay from an unpacked official bundle", (t) => {
  const offline = cli("check");
  assert.equal(offline.status, 0, offline.stderr);
  assert.equal(JSON.parse(offline.stdout).source, "offline");

  const dir = mkdtempDisposableSync(join(tmpdir(), "preset-sync-"));
  t.after(() => dir.remove());
  const args = ["--web-app", dir.path];
  writeFileSync(join(dir.path, "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-web-app", version: upstreamVersion }));
  mkdirSync(join(dir.path, "presets"));
  const sources = recoverUpstream(overlay, threshold);
  for (const [id, text] of Object.entries(sources)) {
    writeFileSync(join(dir.path, "presets", `${id}.patch.yml`), text);
  }
  const checked = cli("check", ...args);
  assert.equal(checked.status, 0, checked.stderr);
  assert.equal(JSON.parse(checked.stdout).source, "@deepseek-ai/dsh-web-app");
  const result = cli("generate", ...args);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, overlay);

  const output = join(dir.path, "result.yml");
  writeFileSync(output, result.stdout);
  const layers = Object.keys(sources).map((id) => loadOverlayPatches("dsh", join(dir.path, "presets", `${id}.patch.yml`)));
  const rows = composeEntries([...layers, loadOverlayPatches("dsh", output)], assert.fail);
  const [{ insert }, ...expected] = loadOverlayPatches("dsh", patch);
  assert.deepEqual(rows, [...expected, ...insert]);
  // Compare the composed result to the shipped templates, not our own transform.
  for (const row of composeEntries(layers, assert.fail)) {
    const local = structuredClone(rows.find(candidate => candidate.id === row.id));
    const group = local.config.plugins.find(plugin => plugin.id === "compaction");
    const engine = group.config.find(plugin => plugin.id === "compaction-basic");
    assert.equal(engine.name, "@local/dsh-compaction-256k");
    engine.name = "@deepseek-ai/dsh-compaction-basic";
    delete engine.config;
    local.config.plugins = local.config.plugins.filter(plugin => !plugin.name.startsWith("@local/"));
    assert.deepEqual(local, row);
  }
  for (const presetId of ["preset-standard", "preset-ptc"]) {
    const plugins = rows.find((row) => row.id === presetId).config.plugins;
    assert.deepEqual(plugins.find((row) => row.id === "tool-plugin-manager").disabled, { __jsExpr: "!ctx.get('profileContext')" });
    assert.ok(plugins.some((row) => row.id === "tool-cordis-compact"));
  }

  writeFileSync(join(dir.path, "presets", "ptc.patch.yml"), sources.ptc.replace("order: 1", "order: 6"));
  const rejected = cli("generate", ...args);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /upstream drift: ptc/);
  assert.equal(rejected.stdout, "");
});

test("CLI generate --out writes UTF-8 LF directly and refuses to overwrite on upstream drift", (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), "preset-sync-out-"));
  t.after(() => dir.remove());
  writeFileSync(join(dir.path, "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-web-app", version: upstreamVersion }));
  mkdirSync(join(dir.path, "presets"));
  const sources = recoverUpstream(overlay, threshold);
  for (const [id, text] of Object.entries(sources)) {
    writeFileSync(join(dir.path, "presets", `${id}.patch.yml`), text);
  }
  const outFile = join(dir.path, "written.patch.yml");
  const written = cli("generate", "--web-app", dir.path, "--out", outFile);
  assert.equal(written.status, 0, written.stderr);
  const meta = JSON.parse(written.stdout);
  assert.equal(meta.status, "written");
  assert.equal(meta.path, outFile);
  const raw = readFileSync(outFile, "utf8");
  assert.ok(!raw.includes("\r\n"), "must write LF line endings");
  assert.equal(raw, overlay);

  writeFileSync(join(dir.path, "presets", "ptc.patch.yml"), sources.ptc.replace("order: 1", "order: 6"));
  const sentinel = "# unchanged\n";
  writeFileSync(outFile, sentinel);
  const rejected = cli("generate", "--web-app", dir.path, "--out", outFile);
  assert.equal(rejected.status, 1);
  assert.equal(readFileSync(outFile, "utf8"), sentinel);

  assert.equal(cli("check", "--write").status, 1);
  assert.equal(cli("generate", "--web-app", dir.path, "--write", "--out", outFile).status, 1);
});

test("CLI never falls back to offline validation when an upstream path is empty", () => {
  for (const option of ["--web-app", "--resources"]) {
    const result = cli("check", option, "");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /preset-sync.mjs check/);
  }
});
