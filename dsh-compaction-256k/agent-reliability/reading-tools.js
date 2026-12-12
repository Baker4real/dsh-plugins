import { randomUUID } from 'node:crypto';
import { createBoundedFetchTool, createProgressiveSkillTool } from './content-tools.js';
import { createExaSearchTool, initialSearchHealth } from './search.js';
import { createSkillReloadTool } from './skill-loading.js';

export function createReadingTools(ctx) {
  const health = initialSearchHealth();

  async function runConfiguredMcp(args, exec) {
    const name = 'mcp__magpie__call_tool';
    if (!ctx.tools.get(name, exec.agent, exec.toolSet)) throw new Error('Configured Magpie MCP tool is not available to this agent');
    const result = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: `reliability-${randomUUID()}`, name, arguments: JSON.stringify(args) }],
      signal: exec.signal, agent: exec.agent, toolSet: exec.toolSet, maxParallelToolCalls: 1,
    });
    for (const message of result.additionalContexts) exec.deferContext(message);
    const outcome = result.results[0]?.result;
    if (!outcome || outcome.isError) throw new Error(outcome?.error?.message ?? 'Configured search backend returned no result');
    return outcome.content;
  }

  function install(agent, track) {
    const tools = agent.ctx.tools;
    const register = tool => track(tool.name, tools.register(tool));
    const fetch = tools.get('web_fetch', agent);
    if (fetch) register(createBoundedFetchTool(fetch));
    const search = tools.get('web_search', agent);
    if (search) register(createExaSearchTool(search, runConfiguredMcp, health));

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

  return { install, searchHealth: () => ({ ...health }) };
}
