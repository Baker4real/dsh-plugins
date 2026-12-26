import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const name = "dsh-gpt-image-playground";
const repo = "https://github.com/CookSleep/gpt_image_playground";
const route = `/plugins/${name}`;
const hash = data => createHash("sha256").update(data).digest("hex");
const json = file => JSON.parse(readFileSync(file, "utf8"));
const requireOk = (ok, message) => { if (!ok) throw new Error(message); };

// SHA-256 over sorted [relative path, file SHA-256] pairs. Review the actual
// npm package and its undecorated runtime together before adding a version.
const reviewed = new Map([
  ["0.2.13", {
    raw: "ecffcd5034c9c610cc11f671035ea394b3475996e1f5c592d01b6fd63dfe02be",
    output: "bbf482aefb48e510109868cc19f960e01b66581fae39f20ade0d44537a12a04e",
    commits: { "0.9.11": "0403d6f99f0628c15f7fb35a27173439be3f2749" },
  }],
  ["0.2.14", {
    raw: "63e7a2a3ef8595151363e30a70733001144b4173b10bf8e62ee159d88d50b2f4",
    output: "d867bbea0a3520927089fe62b79e006120546ed07c4d98d570a949a61d4e3ce3",
    commits: { "0.10.8": "26c4193430188d2b01869b92f861aafc2d24fbb3" },
  }],
]);
const copied = ["lib/index.js", "cordis.patch.yml", "LICENSE", "README.md", "THIRD-PARTY-NOTICES.md"];
const adapterKeys = [...copied, "lib/client.js", "package.json", "LICENSE.upstream", "LOCAL-BUILD.md"];
const fingerprint = digests => hash(JSON.stringify(Object.keys(digests).sort().map(k => [k, digests[k]])));
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));

function checkCommit(version, commit, review) {
  const known = review?.commits?.[version];
  requireOk(typeof commit === "string" && /^[0-9a-f]{40}$/.test(commit) && !/^0+$/.test(commit) &&
    (!known || known === commit), "invalid or mismatched web commit");
}

function physical(dir) {
  requireOk(!relative(resolve(dir), realpathSync(dir)) && lstatSync(dir).isDirectory(), "linked directory");
}

function regular(path) {
  const stat = lstatSync(path);
  requireOk(stat.isFile() && stat.nlink === 1, "linked or non-regular file");
  return readFileSync(path);
}

function supported(pkg) {
  requireOk(pkg.repository?.url === "git+https://github.com/southcul/dsh-gpt-image-playground.git" &&
    pkg.type === "module" && pkg.main === "lib/index.js" && pkg.exports?.["."] === "./lib/index.js" &&
    pkg.exports["./client"] === "./lib/client.js" && pkg.dsh.bundle?.patch === "./cordis.patch.yml" &&
    pkg.dsh.client?.platform === "web" && !pkg.dependencies && !pkg.optionalDependencies &&
    !pkg.bundleDependencies && !pkg.bundledDependencies && !pkg.bin &&
    Object.keys(pkg.scripts ?? {}).every(key => ["test", "pack", "check:package"].includes(key)), "unsupported adapter manifest");
}

function rawAdapter(dir, review) {
  physical(dir);
  const keys = files(dir);
  requireOk(!keys.includes("release.json"), "expected raw adapter, not a staged release");
  const pkg = manifest(dir);
  supported(pkg);
  requireOk(!Object.hasOwn(pkg.dsh.upstream, "commit"), "expected raw adapter");
  review ??= reviewed.get(pkg.version);
  requireOk(review, "unreviewed raw adapter version");
  const bytes = Object.create(null), digests = Object.create(null);
  for (const key of keys) {
    const data = regular(join(dir, key));
    digests[key] = hash(data);
    if (adapterKeys.includes(key)) bytes[key] = data;
  }
  requireOk(fingerprint(digests) === review.raw, "unreviewed raw adapter contents");
  return { pkg: JSON.parse(bytes["package.json"]), bytes, review };
}

function stable(value) {
  requireOk(typeof value === "string" && /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(value), "not a stable version");
  const parts = value.split(".").map(Number);
  requireOk(parts.every(Number.isSafeInteger), "version overflow");
  return parts;
}

function compareRelease(installed, candidate, component) {
  const next = stable(candidate);
  const base = stable(installed);
  const index = base.findIndex((n, i) => n !== next[i]);
  requireOk(index === -1 || next[index] > base[index], `refusing ${component} downgrade`);
  return installed === candidate ? "current" : "stage";
}

export function selectRelease(installed, embedded, candidate) {
  compareRelease(embedded, candidate, "web");
  return compareRelease(installed, candidate, "web");
}

function plan(dir, latest, adapterLatest = null) {
  const { version: adapter, dsh: { upstream: { version: web } } } = manifest(dir);
  const action = compareRelease(web, latest, "web");
  const adapterAction = adapterLatest === null ? "unchecked" : compareRelease(adapter, adapterLatest, "adapter");
  return { adapter, web, latest, action, adapterLatest, adapterAction };
}

function assetName(key) {
  requireOk(/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(key) && !key.split("/").some(p => p.startsWith(".") || p.endsWith(".") || p === "__proto__"), "unexpected asset path");
  return key;
}

async function inspectAssets(load, version, expected) {
  stable(version);
  const results = Object.create(null);
  async function get(key) {
    const bytes = await load(assetName(key));
    requireOk(bytes?.length, `missing ${key}`);
    results[key] = hash(bytes);
    if (expected) requireOk(Object.hasOwn(expected, key) && results[key] === expected[key], `hash mismatch: ${key}`);
    return bytes;
  }
  const sw = await get("sw.js");
  requireOk(sw.toString().startsWith(`const CACHE_NAME = 'gpt-image-playground-v${version}'`), "web version mismatch");
  const html = (await get("index.html")).toString().replace(/<!--[\s\S]*?-->/g, "");
  const scripts = html.match(/<script\s[^>]*>/gi) ?? [];
  const modules = scripts.filter(tag => /\stype="module"/.test(tag));
  const entry = modules[0]?.match(/\ssrc="\.\/(assets\/(?:index|main)-[\w-]+\.js)"/)?.[1];
  requireOk(modules.length === 1 && entry, "missing relative module entry");
  const main = (await get(entry)).toString();
  const chunk = main.match(/\bimport\(["']\.\/(App-[\w-]+\.js)["']\)/)?.[1];
  requireOk(chunk, "missing UI import");
  const ui = `assets/${chunk}`;
  const app = (await get(ui)).toString();
  requireOk(app.includes("GPT Image Playground") && app.includes(JSON.stringify(version)), "UI version mismatch");
  const refs = Array.from(html.matchAll(/(?:href|src)="\.\/([^"]+)"/g), match => match[1].endsWith("/") ? `${match[1]}index.html` : match[1]);
  for (const key of new Set([...refs, ...Object.keys(expected ?? {})])) if (!Object.hasOwn(results, key)) await get(key);
  return { results, entry, ui };
}

export async function verifyAssets(load, version, expected) {
  return (await inspectAssets(load, version, expected)).results;
}

function manifest(root) {
  const pkg = json(join(root, "package.json"));
  requireOk(pkg.name === name && pkg.dsh?.upstream?.name === "gpt-image-playground" && pkg.dsh.upstream.repository === repo && pkg.dsh.upstream.build === "vendor-app", "unknown adapter");
  stable(pkg.version);
  stable(pkg.dsh.upstream.version);
  return pkg;
}

function files(root, prefix = "") {
  const dir = join(root, prefix);
  requireOk(!lstatSync(dir).isSymbolicLink(), "linked build directory");
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const key = assetName(prefix + entry.name);
    if (entry.isDirectory()) return files(root, key + "/");
    requireOk(entry.isFile() && lstatSync(join(root, key)).nlink === 1, `linked or unexpected file: ${key}`);
    return [key];
  });
}

function buildNote({ adapter, web, originalWeb, commit }) {
  return `DSH adapter ${adapter}, original web ${originalWeb}.\n\nThis local distribution uses the complete ${repo}/tree/${commit} Web build (v${web}) without frame decoration. The original notices describe the npm distribution. See LICENSE.upstream for this build.\n`;
}

function inventory(actual, expected, area) {
  const keys = new Set(actual);
  requireOk(keys.size === expected.length && expected.every(key => keys.has(key)), `${area} inventory mismatch`);
}

async function verifyDisk(dir, review) {
  physical(dir);
  const disk = files(dir);
  const pkg = manifest(dir);
  supported(pkg);
  const record = json(join(dir, "release.json"));
  requireOk(pkg.version === record.adapter && pkg.dsh.upstream.version === record.web, "manifest drift");
  review ??= reviewed.get(pkg.version);
  checkCommit(record.web, record.commit, review);
  requireOk(record.commit === pkg.dsh.upstream.commit, "commit mismatch");
  compareRelease(record.originalWeb, record.web, "web");
  inventory(Object.keys(record.adapterFiles), adapterKeys, "adapter");
  const assets = Object.keys(record.assets).map(assetName);
  inventory(disk, [...adapterKeys, "release.json", ...assets.map(k => `vendor-app/${k}`)], "release");
  for (const [key, digest] of Object.entries(record.adapterFiles)) {
    requireOk(hash(regular(join(dir, key))) === digest, `adapter mismatch: ${key}`);
  }
  // Normalize only fields added by stage. A self-reported file hash alone
  // cannot authorize a different client, entry point or dependency graph.
  requireOk(hash(buildNote(record)) === record.adapterFiles["LOCAL-BUILD.md"], "build commit or source mismatch");
  pkg.dsh.upstream.version = record.originalWeb;
  delete pkg.dsh.upstream.commit;
  const runtime = Object.fromEntries([...copied, "lib/client.js"].map(key => [key, record.adapterFiles[key]]));
  runtime["package.json"] = hash(JSON.stringify(pkg));
  requireOk(fingerprint(runtime) === review?.output, "unreviewed adapter runtime or client");
  const app = join(dir, "vendor-app");
  const { entry, ui, results } = await inspectAssets(key => regular(join(app, key)), record.web, record.assets);
  return { adapter: record.adapter, web: record.web, commit: record.commit, entry, ui, assets: results };
}

export async function verify(dir, origin, review) {
  const { assets, ...release } = await verifyDisk(dir, review);
  const live = origin !== undefined;
  if (live) {
    requireOk(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) && Number(origin.split(":").at(-1)) <= 65535, "expected local DSH origin");
    const get = async path => {
      const r = await fetch(origin + route + path, { redirect: "error", signal: AbortSignal.timeout(10000) });
      requireOk(r.ok, `failed HTTP ${r.status} ${path}`);
      return Buffer.from(await r.arrayBuffer());
    };
    const body = await get("/settings");
    let settings;
    try { settings = JSON.parse(body.toString()); } catch { throw new Error("invalid DSH settings response"); }
    requireOk(settings.pluginVersion === release.adapter && settings.appRoute === route + "/app" && settings.proxyRoute === route + "/proxy", "DSH adapter route mismatch");
    await verifyAssets(key => get("/app/" + key), release.web, assets);
  }
  return { ok: true, ...release, files: Object.keys(assets).length, live, verified: live ? ["disk", "routes", "served-assets"] : ["disk"] };
}

// This function is shipped verbatim. Its only inputs come from verifyDisk and
// the fixed workbench route, never from the caller of the Inspect method.
function registerClient({ id, route, adapter, assets }) {
  async function query(method, input = {}, context) {
    if (method !== "verify" || !input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length) {
      throw new Error("invalid workbench query");
    }
    const pending = Object.entries(assets);
    const result = { ok: false, route: false, total: pending.length, verified: 0, mismatches: 0, httpErrors: 0 };
    const signal = AbortSignal.any([context.signal, AbortSignal.timeout(7500)]);
    async function get(path) {
      const response = await fetch(route + path, {
        mode: "same-origin", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", signal,
      }).catch(() => null);
      if (response?.status === 200) return response;
      result.httpErrors++;
    }
    const metadata = await get("/settings");
    if (!metadata) return result;
    // Inspect forwards thrown messages. A JSON parse error can contain response text.
    const settings = await metadata.json().catch(() => null);
    result.route = settings?.pluginVersion === adapter && settings.appRoute === route + "/app" && settings.proxyRoute === route + "/proxy";
    if (!result.route) return result;
    async function check() {
      while (pending.length && !signal.aborted) {
        const [key, expected] = pending.pop();
        const response = await get("/app/" + key);
        if (!response) continue;
        const digest = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
        const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
        if (hex === expected) result.verified++; else result.mismatches++;
      }
    }
    await Promise.all(Array.from({ length: 4 }, check));
    result.ok = !signal.aborted && result.total > 0 && result.verified === result.total;
    return result;
  }

  window.__ModuleLoader__.load({
    id,
    factory() {
      return { inject: ["cordisInspect"], apply(ctx) {
        ctx.effect(() => ctx.cordisInspect.register({
          manifest: { id: "WorkbenchAssets", description: "Verify the staged workbench on this Client.", methods: [{
            name: "verify", description: "Compare adapter routes and static asset digests.",
            inputSchema: { type: "object", properties: {}, additionalProperties: false },
            outputSchema: { description: "Pass flag, route match and aggregate counts only." },
          }] },
          query,
        }), "workbench release verification");
      } };
    },
  });
}

export async function desktopFixture(dir, dsh, out, review) {
  const version = typeof dsh === "string" && /^(\d+\.\d+\.\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(dsh);
  requireOk(version && !version[2]?.split(".").some(part => /^0\d+$/.test(part)), "expected exact DSH version");
  stable(version[1]);
  requireOk(isAbsolute(out) && (process.platform !== "win32" || /^D:[\\/]/i.test(out)), "expected absolute D: fixture directory");
  const { assets, ...release } = await verifyDisk(dir, review);
  const target = resolve(out);
  physical(dirname(target));
  const subpath = relative(dir, target);
  requireOk(isAbsolute(subpath) || subpath.startsWith(".." + sep) || subpath === "..", "expected separate fixture directory");
  mkdirSync(target);
  const id = "@local/dsh-workbench-verification";
  const manifest = {
    name: id, description: "Temporary read-only workbench asset check", version: "1.0.0", private: true,
    type: "module", engines: { dsh }, exports: { ".": "./index.js", "./client": "./client.js" },
    dsh: { bundle: { patch: "./cordis.patch.yml" }, client: { platform: "web", immediately: true } },
  };
  const put = (file, data) => writeFileSync(join(target, file), data, { flag: "wx" });
  put("index.js", "export function apply() {}\n");
  put("client.js", `(${registerClient})(${JSON.stringify({ id, route, adapter: release.adapter, assets })});\n`);
  put("cordis.patch.yml", `- insert:\n    - id: workbench-verification\n      name: '${id}'\n`);
  put("package.json", JSON.stringify(manifest, null, 2) + "\n");
  return { ...release, target, packageName: id, files: Object.keys(assets).length, live: false };
}

// Drop only the reviewed frame decorator. Keep the persistent panel, dock,
// proxy settings and all Host code. Never guess at new adapter internals.
function nativeFrame(source) {
  const start = source.indexOf("    /**\n     * Header controls");
  const end = source.indexOf("    /**\n     * Bridges the");
  requireOk(start >= 0 && end > start, "review changed adapter decorator");
  const clean = (source.slice(0, start) + source.slice(end))
    .replace("      const versionsRef = useRef({})\n", "")
    .replace(`          versionsRef.current = {\n            pluginVersion: settings.pluginVersion,\n          }\n          if (frameRef.current) decorateFrame(frameRef.current, versionsRef.current)\n`, "")
    .replace("          onLoad: (event) => decorateFrame(event.currentTarget, versionsRef.current),\n", "");
  requireOk(!/decorateFrame|versionsRef|contentDocument|FRAME_TRIM/.test(clean) && clean.includes("src: APP_SRC,"), "adapter injection or frame mismatch");
  return clean;
}

export async function stage(activeDir, adapterDir, source, commit, out, trusted) {
  const active = manifest(activeDir);
  const { pkg, bytes, review } = rawAdapter(adapterDir, trusted);
  physical(source);
  const web = JSON.parse(regular(join(source, "package.json")));
  stable(web.version);
  requireOk(web.name === "gpt-image-playground", "unknown web source");
  checkCommit(web.version, commit, review);
  const git = (...args) => execFileSync("git", ["-C", source, ...args], { env: gitEnv, encoding: "utf8", stdio: "pipe" }).trim();
  requireOk(!relative(source, git("rev-parse", "--show-toplevel")) && git("remote", "get-url", "origin").replace(/\.git$/, "") === repo &&
    git("rev-parse", "HEAD") === commit && git("rev-parse", `refs/tags/v${web.version}^{commit}`) === commit &&
    git("status", "--porcelain", "--untracked-files=all") === "", "source or tag drift");
  for (const key of ["package.json", "LICENSE"]) {
    requireOk(git("rev-parse", `${commit}:${key}`) === git("hash-object", "--no-filters", key), `source mismatch: ${key}`);
  }
  const appAction = selectRelease(active.dsh.upstream.version, pkg.dsh.upstream.version, web.version);
  const adapterAction = compareRelease(active.version, pkg.version, "adapter");
  requireOk(appAction === "stage" || adapterAction === "stage", "already current");
  const dist = join(source, "dist");
  const assets = Object.fromEntries(files(dist).map(key => [key, hash(readFileSync(join(dist, key)))]));
  await verifyAssets(key => readFileSync(join(dist, key)), web.version, assets);
  const client = nativeFrame(bytes["lib/client.js"].toString());
  const adapterFiles = {};
  const originalWeb = pkg.dsh.upstream.version;
  pkg.dsh.upstream.version = web.version;
  pkg.dsh.upstream.commit = commit;
  const dest = resolve(out);
  physical(dirname(dest));
  mkdirSync(dest);
  function put(key, bytes) {
    const file = join(dest, assetName(key));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes, { flag: "wx" });
    if (!key.startsWith("vendor-app/")) adapterFiles[key] = hash(bytes);
  }
  for (const file of copied) put(file, bytes[file]);
  put("package.json", JSON.stringify(pkg, null, 2) + "\n");
  put("lib/client.js", client);
  put("LICENSE.upstream", regular(join(source, "LICENSE")));
  put("LOCAL-BUILD.md", buildNote({ adapter: pkg.version, web: web.version, originalWeb, commit }));
  for (const key of Object.keys(assets)) put(`vendor-app/${key}`, regular(join(dist, key)));
  const record = { adapter: pkg.version, web: web.version, originalWeb, commit, assets, adapterFiles };
  writeFileSync(join(dest, "release.json"), JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
  execFileSync(process.execPath, ["--check", join(dest, "lib/client.js")]);
  execFileSync(process.execPath, ["--check", join(dest, "lib/index.js")]);
  return { ...await verify(dest, undefined, review), target: dest, previous: realpathSync(activeDir) };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [action, ...args] = process.argv.slice(2);
  let result;
  if (action === "stage" && args.length === 5) result = await stage(...args);
  else if (action === "verify" && [1, 2].includes(args.length)) result = await verify(...args);
  else if (action === "fixture" && args.length === 3) result = await desktopFixture(...args);
  else if (action === "plan" && [2, 3].includes(args.length)) result = plan(...args);
  else throw new Error("plan ACTIVE WEB_LATEST [NPM_LATEST] | stage ACTIVE RAW_ADAPTER SOURCE VERIFIED_COMMIT NEW_DIR | verify DIR [DSH_ORIGIN] | fixture DIR DSH_VERSION NEW_DIR");
  console.log(JSON.stringify(result));
}
