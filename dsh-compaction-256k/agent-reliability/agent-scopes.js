// Agent effects belong to a different fiber. Keep the exact disposer so
// either the agent or this plugin can release its registrations first.
export function registerAgentScopes(ctx, ...installers) {
  const installed = new Map();

  function install(agent) {
    if (installed.has(agent.id)) return;
    const wrapped = [];
    const dispose = agent.ctx.effect(() => {
      const stack = new DisposableStack();
      function track(name, cleanup) {
        stack.defer(cleanup);
        if (name) wrapped.push(name);
      }
      try {
        for (const setup of installers) setup(agent, track);
      } catch (error) {
        stack.dispose();
        throw error;
      }
      return () => {
        installed.delete(agent.id);
        stack.dispose();
      };
    }, 'agent-reliability: scoped tools');
    installed.set(agent.id, { dispose, names: () => wrapped.flatMap(item => typeof item === 'function' ? item() : item) });
  }

  function disposeAll() {
    for (const item of [...installed.values()]) item.dispose();
  }
  ctx.on('agent/created', ({ agent }) => install(agent));
  try {
    for (const agent of ctx.agents.list()) install(agent);
  } catch (error) {
    disposeAll();
    throw error;
  }
  ctx.effect(() => disposeAll, 'agent-reliability: agent cleanup');

  return sessionId => ({
    activeAgents: installed.size,
    wrappers: sessionId ? installed.get(sessionId)?.names() ?? []
      : [...new Set([...installed.values()].flatMap(item => item.names()))],
  });
}
