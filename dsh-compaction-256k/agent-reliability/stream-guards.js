import { z } from 'zod';
import { createUserMessage, isAgentLoopRequest } from '@deepseek-ai/dsh-llm';
import { initialSources, foldSources, guardCitationStream, REPAIR_REQUEST } from './citations.js';
import { recoverTruncatedSseStream } from './stream-recovery.js';

const stateSchema = z.object({
  calls: z.record(z.string(), z.string()), sources: z.record(z.string(), z.string()),
  turn: z.number().int(), repairRequested: z.boolean(),
});

export async function registerSources(ctx) {
  const registry = await ctx.sessionProjections.register({
    key: 'agentReliabilitySources', stateVersion: 1, stateSchema, init: initialSources, apply: foldSources,
  });
  // Cover the interval before steer is logged, without retaining disposed agents
  // or suppressing a new agent that resumes the same session id.
  const repairs = new WeakMap();
  const metrics = { checkedStreams: 0, blockedCitations: 0, repairRequests: 0, reclassifiedSseErrors: 0 };

  async function* stream(options, next) {
    const recovered = recoverTruncatedSseStream(next(), options?.signal, () => { metrics.reclassifiedSseErrors++; });
    if (!isAgentLoopRequest(options)) { yield* recovered; return; }
    const agent = options.sessionId ? ctx.agents.get(options.sessionId) : undefined;
    if (!agent) { yield* recovered; return; }
    const state = registry.stateOf(agent.session);
    metrics.checkedStreams++;
    let rejected = 0, finish;
    async function* observeFinish() {
      for await (const chunk of recovered) {
        if (chunk.type === 'finish') finish = chunk.reason?.kind;
        yield chunk;
      }
    }
    yield* guardCitationStream(observeFinish(), state.sources, () => { rejected++; metrics.blockedCitations++; });
    if (rejected && ['stop', 'tool-calls'].includes(finish) && !state.repairRequested && repairs.get(agent) !== state.turn && !options.signal?.aborted) {
      repairs.set(agent, state.turn);
      metrics.repairRequests++;
      agent.steer(createUserMessage({ source: { kind: 'citation-source-guard' }, content: [{ type: 'text', text: REPAIR_REQUEST }] }));
    }
  }

  return {
    registerStream: () => ctx.on('llm/stream', stream),
    metrics: () => ({ ...metrics }),
    sourceCount: agent => agent ? Object.keys(registry.stateOf(agent.session).sources).length : null,
  };
}
