import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { selectRelease, verifyAssets, stage, verify } from "./workbench-release.mjs";

const cli = fileURLToPath(new URL("./workbench-release.mjs", import.meta.url));
const repo = "https://github.com/CookSleep/gpt_image_playground";
const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], { stdio: "pipe" }));
const save = (path, object) => writeFileSync(path, JSON.stringify(object));

function fixture(t) {
  const parent = realpathSync(tmpdir());
  const temp = mkdtempDisposableSync(join(parent, "dsh-workbench-test-"));
  const root = temp.path;
  t.after(() => {
    assert.equal(dirname(root), parent);
    assert.equal(realpathSync(root), root);
    temp.remove();
  });
  return root;
}

test("plan checks the web and optional npm versions independently", t => {
  const root = fixture(t);
  save(join(root, "package.json"), {
    name: "dsh-gpt-image-playground", version: "0.2.13",
    dsh: { upstream: { name: "gpt-image-playground", version: "0.9.11", repository: repo, build: "vendor-app" } },
  });
  const plan = (...args) => run("plan", root, ...args);
  assert.equal(plan("0.9.11").adapterAction, "unchecked");
  assert.deepEqual(plan("0.9.12", "0.2.13"), {
    adapter: "0.2.13", web: "0.9.11", latest: "0.9.12", action: "stage",
    adapterLatest: "0.2.13", adapterAction: "current",
  });
  const adapterOnly = plan("0.9.11", "0.2.14");
  assert.equal(adapterOnly.action, "current");
  assert.equal(adapterOnly.adapterAction, "stage");
  assert.throws(() => plan("0.9.12", "0.2.12"), /downgrade/);
  assert.throws(() => plan("0.9.10", "0.2.14"), /downgrade/);
  assert.throws(() => plan("0.9.11", "0.3.0-rc.1"), /stable version/);
});

test("update web independently without downgrading the embedded version", () => {
  assert.equal(selectRelease("0.9.9", "0.9.10", "0.9.11"), "stage");
  assert.equal(selectRelease("0.9.11", "0.9.10", "0.9.11"), "current");
  assert.equal(selectRelease("0.9.10", "0.9.10", "0.10.0"), "stage");
  for (const next of ["0.9.9", "0.9.12-rc.1", "latest", "0.9.11/other"]) {
    assert.throws(() => selectRelease("0.9.11", "0.9.10", next));
  }
  assert.throws(() => selectRelease("0.9.9", "0.9.12", "0.9.11"));
});

function webAssets() {
  return new Map([
    ["index.html", Buffer.from(`<script type="module" src="./assets/index-abcd1234.js"></script>`)],
    ["sw.js", Buffer.from("const CACHE_NAME = 'gpt-image-playground-v0.9.11'")],
    ["assets/index-abcd1234.js", Buffer.from(`const App = await import("./App-abcd1234.js")`)],
    ["assets/App-abcd1234.js", Buffer.from(`export default {name:"GPT Image Playground", version:"0.9.11"}`)],
  ]);
}

test("reject stale service worker, missing chunk or changed web file", async () => {
  const files = webAssets();
  const load = async key => files.get(key);
  const manifest = await verifyAssets(load, "0.9.11");
  assert.equal(Object.keys(manifest).length, 4);
  await assert.rejects(verifyAssets(load, "0.9.12"), /version/);
  files.set("assets/index-abcd1234.js", Buffer.from("old"));
  await assert.rejects(verifyAssets(load, "0.9.11", manifest), /hash/);
  files.delete("assets/index-abcd1234.js");
  await assert.rejects(verifyAssets(load, "0.9.11"), /missing/);
});

test("require a real module entry importing the matching workbench UI", async () => {
  const files = webAssets();
  const check = () => verifyAssets(key => files.get(key), "0.9.11");
  files.set("assets/App-abcd1234.js", Buffer.from(`export default {name:"GPT Image Playground", version:"0.9.10"}`));
  await assert.rejects(check(), /UI version/);
  files.delete("assets/App-abcd1234.js");
  await assert.rejects(check(), /missing/);
  files.set("assets/index-abcd1234.js", Buffer.from(`export default 42`));
  await assert.rejects(check(), /UI import/);
  files.set("index.html", Buffer.from(`<a href="./assets/index-abcd1234.js">not an entry</a>`));
  await assert.rejects(check(), /module entry/);
});

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const read = file => JSON.parse(readFileSync(file, "utf8"));

function releaseFixture(t) {
  const root = fixture(t);
  const source = join(root, "checkout"), raw = join(root, "package"), out = join(root, "release");
  mkdirSync(join(source, "dist/assets"), { recursive: true });
  save(join(source, "package.json"), { name: "gpt-image-playground", version: "0.9.11" });
  writeFileSync(join(source, "LICENSE"), "MIT\n");
  writeFileSync(join(source, ".gitignore"), "dist/\n");
  for (const [path, bytes] of webAssets()) writeFileSync(join(source, "dist", path), bytes);

  // Build a detached, local-only Git fixture. No network, shared Git identity or project history.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  const git = (args, input) => execFileSync("git", args, { cwd: source, env, input, encoding: "utf8", stdio: "pipe" }).trim();
  git(["init", "-q", "--object-format=sha1"]);
  git(["remote", "add", "origin", repo + ".git"]);
  git(["add", "."]);
  const identity = "Fixture <fixture@example.invalid> 1700000000 +0000";
  const commit = git(["hash-object", "-t", "commit", "-w", "--stdin"],
    `tree ${git(["write-tree"])}\nauthor ${identity}\ncommitter ${identity}\n\nfixture\n`);
  writeFileSync(join(source, ".git/HEAD"), commit + "\n");
  git(["tag", "--no-sign", "v0.9.11", commit]);

  const pkg = {
    name: "dsh-gpt-image-playground", version: "0.2.13", type: "module", main: "lib/index.js",
    repository: { type: "git", url: "git+https://github.com/southcul/dsh-gpt-image-playground.git" },
    exports: { ".": "./lib/index.js", "./client": "./lib/client.js", "./package.json": "./package.json" },
    dsh: { bundle: { patch: "./cordis.patch.yml" }, client: { platform: "web" },
      upstream: { name: "gpt-image-playground", version: "0.9.10", repository: repo, build: "vendor-app" } },
  };
  save(join(root, "package.json"), pkg);
  const clean = "const frame = {src: APP_SRC,}\n    /**\n     * Bridges the test frame. */\n";
  const values = {
    "package.json": JSON.stringify(pkg), "lib/index.js": "export function apply() {}",
    "lib/client.js": clean.replace("Bridges the", "Header controls */\n    const FRAME_TRIM = []\n    /**\n     * Bridges the"),
    "cordis.patch.yml": "[]", LICENSE: "MIT", "README.md": "Readme", "THIRD-PARTY-NOTICES.md": "MIT",
  };
  mkdirSync(join(raw, "lib"), { recursive: true });
  for (const [file, body] of Object.entries(values)) writeFileSync(join(raw, file), body);
  // Trust only this fixture tree and its expected output. The CLI never accepts review data.
  const fingerprint = map => digest(JSON.stringify(Object.keys(map).sort().map(key => [key, digest(map[key])])));
  const review = { raw: fingerprint(values), output: fingerprint({ ...values, "lib/client.js": clean }), commits: { "0.9.11": commit } };
  const pack = (adapter = raw, revision = commit) => stage(root, adapter, source, revision, out, review);
  const check = () => verify(out, undefined, review);
  return { raw, out, source, commit, pkg, pack, check, values, git };
}

test("stage and verify use the same checkout and exact adapter and web file sets", async t => {
  const f = releaseFixture(t);
  const result = await f.pack();
  assert.equal(result.commit, f.commit);
  assert.equal(result.files, 4);
  assert.equal(result.entry, "assets/index-abcd1234.js");
  assert.equal(result.live, false);
  assert.equal((await f.check()).web, "0.9.11");
  await assert.rejects(f.pack(f.out), /raw adapter/);
  await assert.rejects(f.pack(), /EEXIST|exists/);
  const file = join(f.out, "release.json");
  const record = read(file);
  save(file, { ...record, commit: "f".repeat(40) });
  await assert.rejects(f.check(), /commit/);
  save(file, { ...record, adapterFiles: {} });
  await assert.rejects(f.check(), /adapter/);
  const assets = { ...record.assets };
  assets["assets/missing.js"] = assets["assets/App-abcd1234.js"];
  delete assets["assets/App-abcd1234.js"];
  save(file, { ...record, assets });
  await assert.rejects(f.check(), /inventory/);
  save(file, record);
  writeFileSync(join(f.out, "vendor-app/untracked.js"), "untracked");
  await assert.rejects(f.check(), /inventory/);
});

test("reject unreviewed inputs, bad origin, mismatched tag and unsupported manifests before staging", async t => {
  const f = releaseFixture(t);
  await assert.rejects(f.pack(f.raw, "f".repeat(40)), /source|commit/);
  const link = join(dirname(f.raw), "adapter-link");
  symlinkSync(f.raw, link, "junction");
  await assert.rejects(f.pack(link), /link/);
  const file = join(f.raw, "package.json");
  for (const extra of [{ dependencies: { thing: "1.0.0" } }, { optionalDependencies: { thing: "1.0.0" } },
    { scripts: { postinstall: "node unknown.js" } }, { main: "other.js" }, { repository: { url: "other" } }]) {
    save(file, { ...f.pkg, ...extra });
    await assert.rejects(f.pack(), /adapter|manifest/);
  }
  save(file, f.pkg);
  writeFileSync(join(f.raw, "lib/index.js"), "export const unexpected = 1");
  await assert.rejects(f.pack(), /adapter/);
  writeFileSync(join(f.raw, "lib/index.js"), f.values["lib/index.js"]);
  f.git(["remote", "set-url", "origin", "https://example.invalid/other"]);
  await assert.rejects(f.pack(), /source/);
});

test("changing the recorded hash cannot bless the original decorated client", async t => {
  const f = releaseFixture(t);
  await f.pack();
  const file = join(f.out, "release.json");
  const record = read(file);
  const client = f.values["lib/client.js"];
  writeFileSync(join(f.out, "lib/client.js"), client);
  record.adapterFiles["lib/client.js"] = digest(client);
  save(file, record);
  await assert.rejects(f.check(), /adapter|client/);
});

test("a known release commit remains bound even after rewriting local records", async t => {
  const f = releaseFixture(t);
  await f.pack();
  const file = join(f.out, "release.json"), record = read(file);
  const forged = "b".repeat(40);
  for (const key of ["package.json", "LOCAL-BUILD.md"]) {
    const path = join(f.out, key);
    const data = readFileSync(path, "utf8").replace(f.commit, forged);
    writeFileSync(path, data);
    record.adapterFiles[key] = digest(data);
  }
  save(file, { ...record, commit: forged });
  await assert.rejects(f.check(), /commit/);
});
