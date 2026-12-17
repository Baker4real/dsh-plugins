import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { selectRelease, verifyAssets, stage, verify, desktopFixture } from "./workbench-release.mjs";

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

test("accept multi-entry main module chunk and relative directory index link", async () => {
  const files = new Map([
    ["index.html", Buffer.from(`<script type="module" crossorigin src="./assets/main-abcd1234.js"></script><a href="./en/">English</a>`)],
    ["en/index.html", Buffer.from(`<html lang="en"></html>`)],
    ["sw.js", Buffer.from("const CACHE_NAME = 'gpt-image-playground-v0.10.3'")],
    ["assets/main-abcd1234.js", Buffer.from(`const App = await import("./App-abcd1234.js")`)],
    ["assets/App-abcd1234.js", Buffer.from(`export default {name:"GPT Image Playground", version:"0.10.3"}`)],
  ]);
  const manifest = await verifyAssets(key => files.get(key), "0.10.3");
  assert.equal(Object.keys(manifest).length, 5);
  assert.ok(manifest["en/index.html"]);
  files.delete("en/index.html");
  await assert.rejects(verifyAssets(key => files.get(key), "0.10.3"), /missing en\/index\.html/);
});

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const read = file => JSON.parse(readFileSync(file, "utf8"));

function releaseFixture(t, adapterVersion = "0.2.13") {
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
    name: "dsh-gpt-image-playground", version: adapterVersion, type: "module", main: "lib/index.js",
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
  const check = origin => verify(out, origin, review);
  const generate = (target = join(root, "probe"), dsh = "1.2.3-rc.4") => desktopFixture(out, dsh, target, review);
  return { raw, out, source, commit, pkg, pack, check, values, git, generate };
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

const route = "/plugins/dsh-gpt-image-playground";
async function workbench(t) {
  const f = releaseFixture(t, "1.2.34");
  const assets = webAssets();
  assets.set("extra.css", Buffer.from("body {}"));
  writeFileSync(join(f.source, "dist/extra.css"), assets.get("extra.css"));
  await f.pack();
  const settings = { pluginVersion: f.pkg.version, appRoute: route + "/app", proxyRoute: route + "/proxy", other: "private-marker" };
  const paths = [], overrides = new Map();
  const server = createServer((req, res) => {
    paths.push(req.url);
    if (overrides.has(req.url)) return overrides.get(req.url)(res);
    if (req.url === route + "/settings") return res.end(JSON.stringify(settings));
    const body = assets.get(req.url.slice((route + "/app/").length));
    if (!body) res.writeHead(404);
    res.end(body);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const generated = await f.generate();
  const manifest = read(join(generated.target, "package.json"));
  let client, provider;
  const window = { __ModuleLoader__: { load(mod) { client = mod; } } };
  runInNewContext(readFileSync(join(generated.target, manifest.exports["./client"]), "utf8"), {
    window, crypto, URL, AbortSignal, fetch(path, options) {
      const url = new URL(path, origin);
      assert.equal(url.origin, origin);
      assert.equal(options.mode, "same-origin");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers, undefined);
      return fetch(url, options);
    },
  });
  client.factory().apply({ effect: start => start(), cordisInspect: { register(item) { provider = item; } } });
  const query = async (input = {}, method = "verify") => JSON.parse(JSON.stringify(
    await provider.query(method, input, { signal: new AbortController().signal })));
  return { f, generated, manifest, client, provider, query, origin, paths, settings, assets, overrides };
}

test("desktop fixture checks the staged adapter and every served asset in the Client", async t => {
  const { generated, manifest, client, provider, query, paths, assets } = await workbench(t);
  assert.equal(generated.live, false);
  assert.equal(generated.files, 5);
  assert.equal(manifest.name, "@local/dsh-workbench-verification");
  assert.equal(manifest.engines.dsh, "1.2.3-rc.4");
  assert.equal(client.id, manifest.name);
  assert.equal(provider.manifest.id, "WorkbenchAssets");
  assert.deepEqual(paths, []);
  assert.deepEqual(await query(), { ok: true, route: true, total: 5, verified: 5, mismatches: 0, httpErrors: 0 });
  assert.equal(paths.shift(), route + "/settings");
  assert.deepEqual(paths.sort(), [...assets.keys()].map(key => route + "/app/" + key).sort());
});

test("desktop fixture requires an exact DSH version, a verified release and a new separate directory", async t => {
  const f = releaseFixture(t);
  await f.pack();
  const root = dirname(f.out), target = join(root, "new");
  for (const version of ["", "latest", "^1.2.3", "1.2.3-rc.04", "1.2.3 || 2.0.0"]) {
    await assert.rejects(f.generate(target, version), /DSH version/);
    assert.equal(existsSync(target), false);
  }
  await assert.rejects(f.generate(join(f.out, "probe")), /separate/);
  await assert.rejects(f.generate(root), /EEXIST|exists/);
  const link = join(root, "link");
  symlinkSync(f.out, link, "junction");
  await assert.rejects(f.generate(join(link, "probe")), /link/);
  assert.equal(existsSync(join(f.out, "probe")), false);
  writeFileSync(join(f.out, "vendor-app/sw.js"), "stale");
  await assert.rejects(f.generate(target), /hash/);
  assert.equal(existsSync(target), false);
});

test("HTTP 401 fails both checks even when the body matches exactly", async t => {
  const { f, origin, query, settings, assets, overrides, paths } = await workbench(t);
  assert.equal((await f.check(origin)).live, true);
  for (const [path, body] of [["/settings", JSON.stringify(settings)], ["/app/extra.css", assets.get("extra.css")]]) {
    overrides.set(route + path, res => res.writeHead(401).end(body));
    await assert.rejects(f.check(origin), /HTTP 401/);
    paths.length = 0;
    const result = await query();
    assert.equal(result.ok, false);
    assert.equal(result.httpErrors, 1);
    assert.equal(result.verified, path === "/settings" ? 0 : 4);
    if (path === "/settings") assert.deepEqual(paths, [route + path]);
    overrides.clear();
  }
});

test("only an empty verify query can reach the fixed workbench routes", async t => {
  const { query, settings, paths, assets } = await workbench(t);
  for (const input of [null, [], "url", { url: "/other" }, { assets: {} }]) {
    await assert.rejects(query(input), /invalid workbench query/);
  }
  await assert.rejects(query({}, "other"), /invalid workbench query/);
  assert.deepEqual(paths, []);
  for (const key of ["pluginVersion", "appRoute", "proxyRoute"]) {
    const original = settings[key];
    settings[key] = "private-marker";
    assert.deepEqual(await query(), { ok: false, route: false, total: 5, verified: 0, mismatches: 0, httpErrors: 0 });
    assert.deepEqual(paths.splice(0), [route + "/settings"]);
    settings[key] = original;
  }
  assets.set("extra.css", Buffer.from("stale"));
  assert.deepEqual(await query(), { ok: false, route: true, total: 5, verified: 4, mismatches: 1, httpErrors: 0 });
});

test("malformed settings and redirects fail without disclosing content or following a new path", async t => {
  const { f, origin, query, overrides, paths } = await workbench(t);
  overrides.set(route + "/settings", res => res.end("private-marker, not JSON"));
  await assert.rejects(f.check(origin), /^Error: invalid DSH settings response$/);
  assert.deepEqual(await query(), { ok: false, route: false, total: 5, verified: 0, mismatches: 0, httpErrors: 0 });
  overrides.clear();
  for (const path of ["/settings", "/app/extra.css"]) {
    overrides.set(route + path, res => res.writeHead(302, { Location: "/other" }).end());
    const result = await query();
    assert.equal(result.ok, false);
    assert.equal(result.httpErrors, 1);
    assert.equal(paths.includes("/other"), false);
    overrides.clear();
  }
});
