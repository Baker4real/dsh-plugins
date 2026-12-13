import { registerAgentScopes } from './agent-scopes.js';
import { createReadingTools } from './reading-tools.js';
import { registerSources } from './stream-guards.js';
import { registerToolGuards } from './tool-guards.js';

export const inject = ['tools', 'agents', 'sessionData', 'cordisInspect', 'subprocess', 'workingDirectory'];

export async function apply(ctx) {
  const sources = await registerSources(ctx);
  const reading = createReadingTools(ctx);
  const guards = registerToolGuards(ctx);
  const scopes = registerAgentScopes(ctx, reading.install, guards.install);
  reading.registerHooks();
  guards.registerHooks();
  sources.registerStream();

  ctx.effect(() => ctx.cordisInspect.register({
    manifest: {
      id: 'AgentReliability',
      description: 'Read-only status of source citation checks, bounded reading and the configured search route.',
      methods: [{ name: 'status', description: 'Report installed wrappers, per-session source counts and last search health without credentials.', inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, additionalProperties: false }, outputSchema: { description: 'Runtime status and bounded verification counters.' } }],
    },
    async query(method, input = {}) {
      if (method !== 'status') throw new Error('Unknown AgentReliability method');
      const agent = input.sessionId ? ctx.agents.get(input.sessionId) : undefined;
      return {
        version: '1.1.1', citationStreamGuard: true, questionSchemaGuard: true,
        globExplicitGit: true, genuiValidationGuard: false, truncatedSseRetryGuard: true,
        ...scopes(input.sessionId),
        toolGuards: guards.status(agent),
        sourceCount: sources.sourceCount(agent),
        search: reading.searchHealth(),
        metrics: { ...sources.metrics(), ...guards.metrics() },
      };
    },
  }), 'agent-reliability: read-only status');
}
