import { randomUUID } from 'node:crypto';
import { createBoundedFetchTool, createProgressiveSkillTool } from './content-tools.js';
import { createExaSearchTool, initialSearchHealth } from './search.js';
import { createSkillReloadTool } from './skill-loading.js';

export function createReadingTools(ctx) {
  const health = initialSearchHealth();
  const webScopes = new Map();

  async function runConfiguredMcp(args, exec) {
    const name = 'mcp__magpie__call_tool';
    const backend = ctx.tools.get(name, exec.agent);
    if (!backend || (exec.toolStep && !exec.toolStep.declares(backend))) {
      throw new Error('Configured Magpie MCP tool is not available to this agent');
    }
    const result = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: `reliability-${randomUUID()}`, name, arguments: JSON.stringify(args) }],
      signal: exec.signal, agent: exec.agent, toolStep: exec.toolStep, maxParallelToolCalls: 1,
    });
    for (const message of result.additionalContexts) exec.deferContext(message);
    const outcome = result.results[0]?.result;
    if (!outcome || outcome.isError) throw new Error(outcome?.error?.message ?? 'Configured search backend returned no result');
    return outcome.content;
  }

  function installWeb(agent, track) {
    const tools = agent.ctx.tools;
    const entries = new Map();
    let probing = false, generation = 0;
    // Read the underlying root outside registry callbacks, temporarily withholding only
    // our contribution. This preserves the Agent's restrictions and execution-host registry.
    function original(name) {
      probing = true;
      try { return tools.get(name, agent); }
      catch (error) {
        if (error.code !== 'TOOL_REGISTRY_UNAVAILABLE') throw error;
      } finally { probing = false; }
    }
    function refresh() {
      for (const name of ['web_fetch', 'web_search']) {
        const source = original(name);
        if (!source) { entries.delete(name); continue; }
        if (entries.get(name)?.source === source) continue;
        const admitted = execute => (args, exec) => {
          if (exec.agent !== agent || entries.get(name)?.tool !== tool || original(name) !== source) {
            throw new Error(`${name} is no longer available to this agent`);
          }
          return execute(args, exec);
        };
        // A batch may lose authorization while an earlier query is in flight.
        const tool = name === 'web_fetch' ? createBoundedFetchTool(source)
          : createExaSearchTool(source, admitted(runConfiguredMcp), health);
        if (name === 'web_fetch') tool.execute = admitted(tool.execute);
        entries.set(name, { source, tool });
      }
    }
    refresh();
    const visible = scope => !probing && (scope === undefined || scope === agent);
    const remove = tools.include({
      get: (name, scope) => visible(scope) ? entries.get(name)?.tool : undefined,
      getAll: scope => visible(scope) ? [...entries.values()].map(entry => entry.tool) : [],
    });
    // AgentToolRegistry.set() does not emit tools/change. Drop stale entries immediately
    // and re-read the official registry once its per-route checks have had time to finish.
    let provider = agent.model?.current()?.provider;
    async function invalidate(routeOnly = false) {
      const nextProvider = agent.model?.current()?.provider;
      if (routeOnly && provider === nextProvider) return;
      provider = nextProvider;
      const revision = ++generation;
      entries.clear();
      const web = ctx.get('web');
      if (!web) return;
      await Promise.allSettled([web.fetchReady(provider), web.searchReady(provider)]);
      if (generation === revision) refresh();
    }
    webScopes.set(agent, { invalidate, refresh });
    track(() => [...entries.keys()], () => {
      generation++;
      webScopes.delete(agent);
      entries.clear();
      remove();
    });
  }

  function registerHooks() {
    const invalidateAll = () => Promise.all([...webScopes.values()].map(scope => scope.invalidate()));
    ctx.on('web/providers-changed', invalidateAll);
    ctx.on('credentials/reference-updated', invalidateAll);
    ctx.on('credentials/record-updated', invalidateAll);
    ctx.on('session/event', (session, event) => {
      // The AgentLoop captures ToolStep before agent/pre-step, including on continuations.
      if (event.type === 'turn/start' || event.type === 'step/end') {
        webScopes.get(ctx.agents.get(session.id))?.refresh();
        return;
      }
      if (!['model/selection', 'request/header', 'agent-preset/selected'].includes(event.type)) return;
      return webScopes.get(ctx.agents.get(session.id))?.invalidate(event.type !== 'agent-preset/selected');
    });
    ctx.on('tools/change', () => { for (const scope of webScopes.values()) scope.refresh(); });
  }

  function install(agent, track) {
    const tools = agent.ctx.tools;
    const register = tool => track(tool.name, tools.register(tool));
    installWeb(agent, track);

    // Keep the native skill object's identity: the upstream catalog uses it as its visibility gate.
    const nativeSkill = tools.get('skill', agent);
    if (!nativeSkill) return;
    register(createSkillReloadTool(nativeSkill));
    const sections = createProgressiveSkillTool(nativeSkill);
    register({
      ...sections,
      name: 'genui_reference',
      description: 'Optional GenUI reference lookup. Choose all, charts, interaction, advanced, examples, or an upstream heading. The local core summary is not authoritative.',
      parameters: { type: 'object', properties: { section: { type: 'string', description: 'Reference section or all for the unchanged full upstream document.' } }, required: ['section'], additionalProperties: false },
      execute: (args, exec) => sections.execute({ name: 'genui', section: args.section }, exec),
      presentCall: args => ({ card: 'generic', title: 'GenUI 分段参考', kind: 'read', rawInput: args }),
    });
  }

  return { install, registerHooks, searchHealth: () => ({ ...health }) };
}
