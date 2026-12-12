import { guardAskUserQuestion } from './question-guard.js';
import { explicitGitGlob, recoverExplicitGitGlob, projectGitGlob } from './glob-tools.js';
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

  function currentGlob(agent, toolSet) {
    const native = globs.get(agent?.id);
    return native && agent.ctx.tools.get('glob', agent, toolSet) === native ? native : undefined;
  }

  // Wait for the initial agent scopes before publishing the waterfalls.
  function registerHooks() {
    ctx.on('tools/execute', async (exec, next) => {
      if (exec.name !== 'glob' || !explicitGitGlob(exec.arguments)) return next();
      const nativeGlob = currentGlob(exec.agent, exec.toolSet);
      if (!nativeGlob) return next();
      // Start the budget before the original call and drain it before returning.
      const previousSignal = exec.signal;
      exec.signal = AbortSignal.any([previousSignal, AbortSignal.timeout(nativeGlob.timeoutMs ?? 30_000)]);
      try {
        const result = await next();
        return await recoverExplicitGitGlob(ctx, exec, result, nativeGlob);
      } finally {
        exec.signal = previousSignal;
      }
    });

    ctx.on('tools/post-execute', async (exec, result, next) => {
      const decision = await next();
      if (exec.name === 'glob' && currentGlob(exec.agent, exec.toolSet)) return projectGitGlob(exec, result, decision);
      if (exec.name !== 'skill') return decision;
      const nativeSkill = exec.agent?.ctx.tools.get('skill', exec.agent, exec.toolSet);
      return projectLoadedSkill(exec, result, decision, nativeSkill);
    });
  }

  return {
    install, registerHooks,
    metrics: () => ({ questionRejections }),
    status: agent => agent ? { glob: Boolean(currentGlob(agent)), validate_dsh_ui: false } : null,
  };
}
