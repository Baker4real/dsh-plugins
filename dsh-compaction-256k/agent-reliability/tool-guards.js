import { guardAskUserQuestion } from './question-guard.js';
import { explicitGitGlob, recoverExplicitGitGlob, projectGitGlob, rootOnlyGlob, searchRootOnly } from './glob-tools.js';
import { projectLoadedSkill } from './skill-loading.js';

export function registerToolGuards(ctx) {
  const globs = new Map();
  let questionRejections = 0;
  ctx.effect(() => ctx.tools.guard(exec => {
    const reason = guardAskUserQuestion(exec);
    if (reason) questionRejections++;
    return reason;
  }), 'agent-reliability: question schema guard');

  function install(agent, track) {
    const nativeGlob = agent.ctx.tools.get('glob', agent);
    if (!nativeGlob) return;
    globs.set(agent.id, nativeGlob);
    track('glob', () => globs.delete(agent.id));
  }

  function currentGlob(agent) {
    const native = globs.get(agent?.id);
    return native && agent.ctx.tools.get('glob', agent) === native ? native : undefined;
  }

  function localGlob(exec) {
    // Only an unbound call can reuse the Host's working directory and subprocess.
    if (exec.host !== undefined || exec.name !== 'glob') return;
    const native = globs.get(exec.agent?.id);
    if (native === exec.definition) return native;
  }

  // Wait for the initial agent scopes before publishing the waterfalls.
  function registerHooks() {
    ctx.on('tools/execute', async (exec, next) => {
      const nativeGlob = localGlob(exec);
      if (!nativeGlob) return next();
      const git = explicitGitGlob(exec.arguments);
      if (!git && !rootOnlyGlob(exec.arguments)) return next();
      // The pipeline budgets the original call. Charge that elapsed time to the follow-up too.
      const signal = AbortSignal.any([exec.signal, AbortSignal.timeout(nativeGlob.timeoutMs ?? 30_000)]);
      if (!git) return searchRootOnly(ctx, { ...exec, signal }, nativeGlob);
      const result = await next();
      return recoverExplicitGitGlob(ctx, { ...exec, signal }, result, nativeGlob);
    });

    ctx.on('tools/post-execute', async (exec, result, next) => {
      const decision = await next();
      if (localGlob(exec)) return projectGitGlob(exec, result, decision);
      if (exec.name !== 'skill') return decision;
      return projectLoadedSkill(exec, result, decision, exec.definition);
    });
  }

  return {
    install, registerHooks,
    metrics: () => ({ questionRejections }),
    status: agent => agent ? { glob: Boolean(currentGlob(agent)), validate_dsh_ui: false } : null,
  };
}
