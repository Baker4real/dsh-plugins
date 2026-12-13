import { createHash } from 'node:crypto';
import { readdir, readFile, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/** Hash only product and check inputs; generated reports and transient probes are not source. */
export async function projectFingerprint(root) {
  const paths = ['package.json', 'index.js', 'policy.js', 'client.js', 'cordis.patch.yml', 'icon.svg'];
  async function collect(directory) {
    for (const item of await readdir(join(root, directory), { withFileTypes: true })) {
      if (item.name.startsWith('.') || item.name === 'node_modules') continue;
      if (item.isSymbolicLink()) throw new Error('Check input contains a symbolic link');
      const file = `${directory}/${item.name}`;
      if (item.isDirectory()) await collect(file);
      else if (item.isFile()) paths.push(file);
    }
  }
  for (const directory of ['scripts', 'tests', 'locale', 'devtools']) await collect(directory);
  const hash = createHash('sha256');
  for (const path of paths.sort()) {
    const info = await lstat(join(root, path));
    if (info.isSymbolicLink() || !info.isFile()) throw new Error('Check input must be a regular project file');
    if (info.size > 2 * 1024 * 1024) throw new Error('Check input exceeds 2 MiB');
    hash.update(path); hash.update('\0'); hash.update(await readFile(join(root, path))); hash.update('\0');
  }
  return hash.digest('hex');
}

export const PROGRESS_PACKAGE = '@local/dsh-progress-guard';
const CHAT = '@deepseek-ai/dsh-client-ui-chat';

/** The progress filter runs on the Host. Chat owns the visible Client registrations. */
export async function checkProgressRuntime(ctx, { agent, signal }) {
  const host = (await ctx.pluginManager.listPlugins()).find(row => row.moduleName === PROGRESS_PACKAGE && row.enabled && row.fiberPhase === 'active');
  if (!host) return { status: 'failed', code: 'HOST_NOT_ACTIVE' };
  if (!ctx.cordisInspect.list().some(row => row.platform === 'client' && row.id === 'Runtime')) return { status: 'failed', code: 'CLIENT_NOT_CONNECTED' };
  const status = input => ctx.cordisInspect.query('client', 'Runtime', 'status', input, agent, signal);
  const actual = await status({ packageName: CHAT });
  if (actual.failures.length || actual.slotErrors.length || actual.moduleSystem !== 'available' || actual.syncing !== false) return { status: 'failed', code: 'CLIENT_MODULE_FAILURE' };
  if (!actual.registrations.some(row => row.active)) return { status: 'failed', code: 'CLIENT_NOT_ACTIVE' };
  // A package filter would omit the current Session's RenderBoundary errors.
  const rendered = await status({ sessionId: agent.id });
  if (rendered.renderErrors.length) return { status: 'failed', code: 'CLIENT_RENDER_FAILURE', count: rendered.renderErrors.length };
  const advertised = ctx.clientModules.graph().entries.find(row => row.id === CHAT);
  const loaded = actual.entries.find(row => row.id === CHAT);
  if (!advertised?.rev || loaded?.rev !== advertised.rev) return { status: 'failed', code: 'CLIENT_GENERATION_MISMATCH' };
  return { status: 'passed', hostEntry: host.entryId, registrant: CHAT, revision: loaded.rev };
}

/** Delivery admission through the public check CLI and actual connected Client. */
export class ProjectValidationGate {
  constructor({ fingerprint, run, client }) {
    this.fingerprint = fingerprint;
    this.run = run;
    this.client = client;
    this.cached = undefined;
    this.latest = { status: 'not-run', runs: 0, cliRuns: 0, automatic: true };
  }
  async verify({ agent, reason, signal = new AbortController().signal }) {
    signal.throwIfAborted();
    const summary = { status: 'failed', reason, fingerprint: null, runs: this.latest.runs + 1, cliRuns: this.latest.cliRuns, automatic: true, observedAt: new Date().toISOString() };
    this.latest = summary;
    let stage = 'fingerprint';
    try {
      const fingerprint = await this.fingerprint();
      summary.fingerprint = fingerprint;
      let report;
      if (this.cached?.fingerprint === fingerprint) { report = this.cached.report; summary.cached = true; }
      else {
        summary.cliRuns++;
        stage = 'cli';
        report = await this.run({ signal, fingerprint });
        summary.cached = false;
        if (report.status !== 'passed') { summary.failure = 'PROJECT_CHECK_FAILED'; summary.checks = (report.checks ?? []).map(row => ({ name: row.name, status: row.status })); return summary; }
      }
      signal.throwIfAborted();
      if (await this.fingerprint() !== fingerprint) { summary.failure = 'SOURCE_CHANGED'; return summary; }
      stage = 'client';
      const client = reason === 'install' ? { status: 'deferred', reason: 'Host activation and chat rendering are verified at turn stopping, after installation.' } : await this.client({ agent, signal });
      signal.throwIfAborted();
      summary.client = client;
      if (client.status !== 'passed' && client.status !== 'deferred') { summary.failure = client.code ?? 'CLIENT_CHECK_FAILED'; return summary; }
      if (await this.fingerprint() !== fingerprint) { summary.failure = 'SOURCE_CHANGED'; return summary; }
      this.cached = { fingerprint, report };
      summary.status = 'passed';
      summary.report = report.reportPath ?? null;
      summary.checks = (report.checks ?? []).map(row => ({ name: row.name, status: row.status }));
      return summary;
    } catch (error) {
      if (signal.aborted) throw error;
      summary.failedStage = stage;
      summary.failure = stage === 'client' ? 'CLIENT_QUERY_UNAVAILABLE' : typeof error.code === 'string' ? error.code : 'CHECK_EXECUTION_FAILED';
      return summary;
    }
  }
}

/** Attribute a contribution to its live top-level owner, so reviewers never owe another Agent's UI check. */
export function deliveryOwner(registry, agent) {
  // DSH 0.2.2-rc.2 removed AgentRegistry.roots() and isOwnedBy(). Like the official subagent service, follow
  // session headers: origin 'subagent' marks a delegated session and parentSession names its direct creator
  // (rc.1's subagent service writes the same fields; ordinary forks may keep parentSession, so origin decides).
  const all = registry.list();
  const visited = new Set();
  let current = agent;
  while (current.session.header.origin === 'subagent' && !visited.has(current.id)) {
    visited.add(current.id);
    const parent = all.find(candidate => candidate.session.id === current.session.header.parentSession);
    if (parent === undefined) break;
    current = parent;
  }
  return current;
}

export function sameProject(directory, root) {
  return typeof directory === 'string' && resolve(directory).toLowerCase() === resolve(root).toLowerCase();
}
