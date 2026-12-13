/** Bounded plugin listings and a preflight for local bundle changes. */
import { approveEscalation } from "@deepseek-ai/dsh-sandbox";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { getDshRuntimeVersion } from "@deepseek-ai/dsh-app-boot";
import { isAbsolute, join, resolve } from "node:path";
import { realpath } from "node:fs/promises";
import { localBundleNames, localProjectRoot, runLocalBundleCheck } from "./local-bundle-check.js";

export const inject = ["tools", "pluginManager", "sandboxPolicy"];

async function requireAccess(ctx, exec, toolName, justification) {
  const policy = ctx.sandboxPolicy.resolve(exec.agent === undefined ? {} : { session: exec.agent.session });
  await approveEscalation({
    requestedMode: "danger-full-access", effectiveMode: policy.mode, subject: "plugin management operation", justification,
  }, { approver: ctx.get("approval"), agent: exec.agent, callId: exec.callId, toolName, signal: exec.signal });
  exec.signal.throwIfAborted();
}

function summarizeBundle(row) {
  const { name, version, enabled, installed, availability, removable, installTarget, error, rows } = row;
  return { name, version, enabled, installed, availability, removable, installTarget, error, rowCount: rows.length };
}

async function needsLocalCheck(args, manager) {
  if (args.action === "install_bundle" && typeof args.target === "string") {
    const spec = args.target.trim();
    if (localBundleNames.has(spec)) return true;
    const directory = spec.startsWith("file:") ? spec.slice(5) : spec.startsWith("link:") ? spec.slice(5) : spec;
    if (!isAbsolute(directory)) return false;
    const target = await realpath(directory);
    const directories = await Promise.all([
      realpath(localProjectRoot),
      realpath(join(localProjectRoot, "context-meter")),
      realpath(join(localProjectRoot, "daily-update-guards")),
    ]);
    return directories.some((directory) => resolve(directory) === resolve(target));
  }
  if (args.enabled !== true) return false;
  if (args.action === "set_bundle") return localBundleNames.has(args.target);
  if (args.action === "set_plugin") {
    const row = (await manager.listPlugins()).find((item) => item.entryId === args.target);
    return [...localBundleNames].some((name) => row?.moduleName === name || row?.moduleName?.startsWith(`${name}/`));
  }
  return false;
}

// The official tool still owns its approval, execution, rollback and complete result.
export function createCheckMiddleware(ctx, check = runLocalBundleCheck, runtimeVersion = getDshRuntimeVersion()) {
  return async (exec, next) => {
    if (exec.name !== "plugin_manager" || !exec.arguments || !(await needsLocalCheck(exec.arguments, ctx.pluginManager))) return next();
    await requireAccess(ctx, exec, exec.name, "Run the local compaction bundle checks before installation or activation.");
    await check({ signal: exec.signal, runtimeVersion });
    exec.signal.throwIfAborted();
    return next();
  };
}

export function createPluginListTool(ctx) {
  const name = "plugin_list_compact";
  return defineTool({
    name,
    host: "independent",
    description: "Read profile plugins or bundles filtered by exact name before paging. Requires danger-full-access or approval. Use plugin_manager for changes.",
    parameters: {
      action: { type: "string", required: true, enum: ["list_plugins", "list_bundles"], description: "Listing to read." },
      name: { type: "string", description: "Exact bundle name, plugin entryId, moduleName, or patchId." },
      summary: { type: "boolean", description: "For list_bundles, return management fields and rowCount instead of full rows. Defaults to false." },
      offset: { type: "number", description: "Zero-based list offset; defaults to 0." },
      limit: { type: "number", description: "List page size, from 1 to 100; defaults to 25." },
    },
    output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
    async execute(args, exec) {
      if (!["list_plugins", "list_bundles"].includes(args.action)) throw new Error("Expected list_plugins or list_bundles");
      await requireAccess(ctx, exec, name, `Read the current profile's ${args.action === "list_plugins" ? "plugins" : "bundles"}.`);
      const offset = args.offset ?? 0;
      const limit = args.limit ?? 25;
      if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("offset must be a non-negative integer and limit must be an integer from 1 to 100");
      const all = args.action === "list_plugins" ? await ctx.pluginManager.listPlugins() : await ctx.pluginManager.listBundles();
      const rows = all.filter(row => args.name === undefined || [row.name, row.entryId, row.moduleName, row.patchId].includes(args.name));
      const entries = rows.slice(offset, offset + limit).map(({ meta: _meta, ...row }) => {
        if (args.summary === true && args.action === "list_bundles") return summarizeBundle(row);
        if (!("rows" in row)) return row;
        const { update: _update, updatable: _updatable, listedByDefault: _listedByDefault, ...bundle } = row;
        return { ...bundle, rows: bundle.rows.map(({ meta: _rowMeta, ...declared }) => declared) };
      });
      return JSON.stringify({ entries, total: rows.length, nextOffset: offset + entries.length < rows.length ? offset + entries.length : null });
    },
    presentCall: args => ({ card: "generic", title: "List profile plugins", kind: "read", rawInput: args }),
  });
}

export function apply(ctx) {
  ctx.tools.register(createPluginListTool(ctx));
  ctx.on("tools/execute", createCheckMiddleware(ctx));
}
