import test from "node:test";
import assert from "node:assert/strict";
import { apply, createPluginListTool, createCheckMiddleware } from "../plugin-manager-tools.js";
import { fileURLToPath } from "node:url";

function fixture() {
  let definition;
  const bundles = [
    { name: "alpha", enabled: true, installed: true, availability: "profile", removable: true, rows: [{}] },
    { name: "beta", enabled: false, installed: true, availability: "profile", removable: true, rows: [{}, {}] },
  ];
  const plugins = [
    { entryId: "include:alpha", moduleName: "alpha", enabled: true },
    { entryId: "include:beta", moduleName: "beta", enabled: false },
  ];
  const ctx = {
    tools: { register: (value) => { definition = value; } },
    on: (event, callback) => { assert.equal(event, "tools/execute"); assert.equal(typeof callback, "function"); },
    sandboxPolicy: { resolve: () => ({ mode: "danger-full-access" }) },
    pluginManager: {
      listBundles: async () => bundles,
      listPlugins: async () => plugins,
    },
    get: () => undefined,
  };
  apply(ctx);
  const exec = { signal: new AbortController().signal };
  return { definition, exec };
}

test("the additional tool cannot shadow the official manager or perform any mutation", async () => {
  const { definition, exec } = fixture();
  assert.equal(definition.name, "plugin_list_compact");
  await assert.rejects(definition.execute({ action: "install_bundle", target: "example" }, exec), /list_plugins|list_bundles/);
});

test("list_bundles filters by exact name before returning a row-free summary", async () => {
  const { definition, exec } = fixture();
  const output = JSON.parse(await definition.execute({ action: "list_bundles", name: "beta", summary: true }, exec));
  assert.equal(output.total, 1);
  assert.equal(output.entries.length, 1);
  assert.equal(output.entries[0].name, "beta");
  assert.equal(output.entries[0].rowCount, 2);
  assert.equal("rows" in output.entries[0], false);
});

test("list_plugins filters by moduleName", async () => {
  const { definition, exec } = fixture();
  const output = JSON.parse(await definition.execute({ action: "list_plugins", name: "beta" }, exec));
  assert.equal(output.total, 1);
  assert.equal(output.entries[0].entryId, "include:beta");
});

test("full bundle listings drop GUI-only fields named by either host release", async () => {
  const ctx = {
    sandboxPolicy: { resolve: () => ({ mode: "danger-full-access" }) },
    pluginManager: {
      listBundles: async () => [
        { name: "rc1-row", updatable: true, listedByDefault: true, meta: {}, rows: [{ meta: {}, rowId: "a" }] },
        { name: "rc2-row", update: "registry", listedByDefault: false, meta: {}, rows: [{ meta: {}, rowId: "b" }] },
      ],
    },
    get: () => undefined,
  };
  const tool = createPluginListTool(ctx);
  const output = JSON.parse(await tool.execute({ action: "list_bundles" }, { signal: new AbortController().signal }));
  assert.deepEqual(output.entries, [{ name: "rc1-row", rows: [{ rowId: "a" }] }, { name: "rc2-row", rows: [{ rowId: "b" }] }]);
});

test("the official manager retains its own rollback and approval result", async () => {
  const check = createCheckMiddleware({}, async () => assert.fail("unrelated packages must not run the local check"));
  const official = { isError: false, value: '{"application":"failed","nextStep":"rolled back; report this to the user"}', content: [] };
  const exec = { name: "plugin_manager", arguments: { action: "install_bundle", target: "unrelated-package@1.0.0" }, signal: AbortSignal.timeout(1000) };
  assert.equal(await check(exec, async () => official), official);
});

test("list pagination rejects a limit above 100", async () => {
  const { definition, exec } = fixture();
  await assert.rejects(definition.execute({ action: "list_plugins", limit: 101 }, exec), /from 1 to 100/);
});

test("a failed local bundle check blocks installation before the manager changes the profile", async () => {
  const mutations = [];
  const ctx = {
    sandboxPolicy: { resolve: () => ({ mode: "danger-full-access" }) },
    pluginManager: { installBundle: async (...args) => { mutations.push(args); return { application: "applied" }; } },
    get: () => undefined,
  };
  const check = createCheckMiddleware(ctx, async () => { throw new Error("local bundle check failed: incompatible projection"); });
  await assert.rejects(check({ name: "plugin_manager", arguments: {
    action: "install_bundle",
    target: fileURLToPath(new URL("../daily-update-guards", import.meta.url)),
  }, signal: new AbortController().signal }, ctx.pluginManager.installBundle), /local bundle check failed/);
  assert.deepEqual(mutations, []);
});

test("official file/link specs and surrounding whitespace cannot bypass local validation", async () => {
  let calls = 0;
  const ctx = {
    sandboxPolicy: { resolve: () => ({ mode: "danger-full-access" }) },
    pluginManager: { installBundle: async () => { calls += 1; return { application: "applied" }; } },
    get: () => undefined,
  };
  const check = createCheckMiddleware(ctx, async () => { throw new Error("check refused"); });
  const directory = fileURLToPath(new URL("../context-meter", import.meta.url));
  for (const target of [`file:${directory}`, `link:${directory}`, `  ${directory}  `]) {
    await assert.rejects(check({ name: "plugin_manager", arguments: { action: "install_bundle", target }, signal: new AbortController().signal }, ctx.pluginManager.installBundle), /check refused/);
  }
  assert.equal(calls, 0);
});

test("local bundle and plugin re-enables validate first; recovery disables and unrelated bundles remain available", async () => {
  const operations = [];
  const manager = {
    listPlugins: async () => [{ entryId: "meter-row", moduleName: "@local/dsh-compaction-context-meter" }],
    setPluginEnabled: async (...args) => { operations.push(["plugin", ...args]); return { application: "applied" }; },
    setBundleEnabled: async (...args) => { operations.push(["bundle", ...args]); return { application: "applied" }; },
    removeBundle: async (...args) => { operations.push(["remove", ...args]); return { application: "applied" }; },
    installBundle: async (...args) => { operations.push(["install", ...args]); return { application: "applied" }; },
  };
  const ctx = { pluginManager: manager, sandboxPolicy: { resolve: () => ({ mode: "danger-full-access" }) }, get: () => undefined };
  const exec = { name: "plugin_manager", signal: new AbortController().signal };
  const dispatch = (check, args) => check({ ...exec, arguments: args }, async () => {
    const operation = { set_bundle: "setBundleEnabled", set_plugin: "setPluginEnabled", remove_bundle: "removeBundle", install_bundle: "installBundle" }[args.action];
    return manager[operation](args.target, args.enabled);
  });
  const blocked = createCheckMiddleware(ctx, async () => { throw new Error("regression failed"); });
  for (const args of [
    { action: "set_bundle", target: "@local/dsh-compaction-context-meter", enabled: true },
    { action: "set_plugin", target: "meter-row", enabled: true },
  ]) await assert.rejects(dispatch(blocked, args), /regression failed/);
  assert.deepEqual(operations, []);
  for (const args of [
    { action: "set_bundle", target: "@local/dsh-compaction-context-meter", enabled: false },
    { action: "set_plugin", target: "meter-row", enabled: false },
    { action: "remove_bundle", target: "@local/dsh-compaction-context-meter" },
    { action: "install_bundle", target: "unrelated-package@1.0.0" },
  ]) assert.equal((await dispatch(blocked, args)).application, "applied");
  assert.equal(operations.length, 4);

  const passed = createCheckMiddleware(ctx, async () => { operations.push(["check"]); });
  const output = await dispatch(passed, { action: "set_bundle", target: "@local/dsh-compaction-context-meter", enabled: true });
  assert.deepEqual(operations.slice(-2), [["check"], ["bundle", "@local/dsh-compaction-context-meter", true]]);
  assert.deepEqual(output, { application: "applied" });
});
