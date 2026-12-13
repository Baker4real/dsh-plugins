import SessionData from '@deepseek-ai/dsh-session-data-persisted';
import SessionStore from '@deepseek-ai/dsh-session-store';
import ProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import AgentLoop from '@deepseek-ai/dsh-agent-loop';
import GoalService from '@deepseek-ai/dsh-goal';
import ToolsService from '@deepseek-ai/dsh-tools';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import LlmRuntime from '@deepseek-ai/dsh-llm';
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native';
import * as RoundDriver from '@deepseek-ai/dsh-goal-round-driver';

export async function mountSessionServices(ctx) {
  await ctx.plugin(SessionData);
  await ctx.plugin(SessionStore);
  await ctx.plugin(ProjectionRegistry);
  await ctx.plugin(AgentRegistry);
}

// Without a persistence backend the official provider keeps events in memory.
export async function createSession(ctx, id, meta = {}, seed = []) {
  const data = await ctx.sessionData.create(id, meta, { seed });
  ctx.effect(() => () => data.close());
  const session = ctx.sessions.prepare(data, { mode: 'create' });
  await data.flush();
  ctx.effect(() => ctx.sessions.enter(session));
  ctx.sessions.announce(session);
  return session;
}

export async function mountWaitLoop(ctx, plugin, config = {}) {
  await mountSessionServices(ctx);
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(LlmRuntime);
  await ctx.plugin(ToolsService, {});
  await ctx.plugin(NativeRegistry);
  await ctx.plugin(GoalService);
  await ctx.plugin(RoundDriver);
  await ctx.plugin(plugin, config);
  await ctx.plugin(AgentLoop, {});
}
