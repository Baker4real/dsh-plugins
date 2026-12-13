import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const inject = ['tools', 'agents', 'agentPresets', 'skills', 'tokenMeter'];
const DIRECTORY = 'D:/agents/run-evidence/dsh-compaction-256k';
const body = result => (result?.content ?? []).map(block => block.type === 'text' ? block.text : '').join('\n');

export async function apply(ctx) {
  const report = { checkedAt: new Date().toISOString(), modelRequestMade: false, checks: {} };
  const cwd = fileURLToPath(new URL('../../', import.meta.url));
  const handle = await ctx.agents.create({
    sessionId: randomUUID(),
    meta: { cwd, agentPreset: 'cordis' },
    setup: async agentCtx => { await ctx.agentPresets.mount(agentCtx, 'cordis'); },
  });
  const agent = handle.agent;
  const signal = AbortSignal.timeout(30000);
  let step = 0;
  try {
    agent.session.append('turn/start', { turn: 1 });
    async function run(name, args) {
      const number = ++step;
      agent.session.append('step/start', { turn: 1, step: number });
      const result = await ctx.tools.execute({
        agent, signal, log: { turn: 1, step: number }, maxParallelToolCalls: 1,
        calls: [{ type: 'tool-call', id: randomUUID(), name, arguments: JSON.stringify(args) }],
      });
      agent.session.append('step/end', { turn: 1, step: number });
      return result.results[0]?.result;
    }
    const native = ctx.tools.get('skill', agent);
    const schemas = ctx.tools.getAll(agent).map(({ name, description, parameters }) => ({ name, description, parameters }));
    report.skillReloadAvailable = schemas.some(tool => tool.name === 'skill_reload');
    const catalog = await ctx.skills.snapshot({ cwd, scope: agent, signal });
    report.checks.catalog = catalog.skills.some(skill => skill.name === 'tdd') && catalog.skills.some(skill => skill.name === 'genui');
    if (report.skillReloadAvailable) {
      const first = await run('skill', { name: 'tdd' });
      const repeated = await run('skill', { name: 'tdd' });
      const reloaded = await run('skill_reload', { name: 'tdd' });
      report.checks.firstComplete = !first?.isError && body(first).includes('<skill_instructions>');
      report.checks.duplicateReceipt = !repeated?.isError && body(repeated).includes('already loaded');
      report.checks.reloadExact = !reloaded?.isError && body(reloaded) === body(first);
      report.checks.nativeIdentity = native === ctx.tools.get('skill', agent);
      report.characters = { first: body(first).length, duplicate: body(repeated).length, reloaded: body(reloaded).length };
      const quoteMessage = text => ({ id: randomUUID(), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] });
      report.heuristicTokens = {
        firstBody: ctx.tokenMeter.estimateMessage(quoteMessage(body(first))),
        duplicateBody: ctx.tokenMeter.estimateMessage(quoteMessage(body(repeated))),
        reloadSchema: ctx.tokenMeter.estimateMessage(quoteMessage(JSON.stringify(schemas.find(tool => tool.name === 'skill_reload')))),
        note: 'Service heuristic, not provider-reported billing tokens. No model request was sent.',
      };
    }
    const pwsh = ctx.tools.get('pwsh', agent);
    report.nativePreflightAdvertised = pwsh?.description?.includes('Direct gh calls with a separate --json') === true;
    if (report.nativePreflightAdvertised) {
      const rejected = await run('pwsh', { description: 'Check bad native arguments without executing gh', command: 'if ($false) { gh issue list --json number,title }' });
      report.checks.nativeArgumentsRejected = !!rejected?.isError && /PWSH_PREFLIGHT_REJECTED|bare-comma-array/.test(body(rejected) + JSON.stringify(rejected?.error ?? {}));
      const accepted = await run('pwsh', { description: 'Verify the original command executor', command: "Write-Output 'RETRO-PREFLIGHT-OK'" });
      report.checks.originalExecutorPreserved = !accepted?.isError && body(accepted).includes('RETRO-PREFLIGHT-OK');
    }
    agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });
    report.status = report.skillReloadAvailable && report.nativePreflightAdvertised && Object.values(report.checks).every(Boolean) ? 'pass' : 'pending-runtime-reload';
  } catch (error) {
    report.status = 'fail';
    report.error = { name: error.name, code: error.code };
  } finally {
    await handle.dispose();
    await mkdir(DIRECTORY, { recursive: true });
    await writeFile(`${DIRECTORY}/retro-smoke.json`, JSON.stringify(report, null, 2) + '\n');
  }
  if (report.status !== 'pass') throw new Error('Fresh Agent skill and PowerShell integration check failed. See retro-smoke.json.');
}
