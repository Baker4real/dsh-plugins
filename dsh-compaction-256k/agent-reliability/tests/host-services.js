import { Context } from '@deepseek-ai/cordis';
import SessionData from '@deepseek-ai/dsh-session-data-persisted';
import SessionStore from '@deepseek-ai/dsh-session-store';
import Projections from '@deepseek-ai/dsh-session-projection';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import ToolsService from '@deepseek-ai/dsh-tools';
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline';
import * as NativeRoot from '@deepseek-ai/dsh-tool-registry-native';

// Small pipeline fixtures keep their own definitions. Let the real registry resolve
// live inclusions above them, as an Agent scope does over inherited registrations.
export function withInclusions(lookup) {
  const included = new NativeToolRegistry();
  return {
    get: (name, scope) => included.get(name, scope) ?? lookup(name),
    include: source => included.include(source),
  };
}

// The shipped provider keeps data in memory without a persistence backend.
export async function hostServices(t, { native = true } = {}) {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  await ctx.plugin(SessionData);
  await ctx.plugin(SessionStore);
  await ctx.plugin(Projections);
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(ToolsService, {});
  if (native) await ctx.plugin(NativeRoot);
  return ctx;
}
