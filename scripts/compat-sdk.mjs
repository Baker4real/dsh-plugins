// Node --import for the portable tests only. Resolve the same physical SDK for
// both fixture and plugin: loop-request identity does not survive a second copy.
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, target } from './compat-matrix.mjs';

const compaction = createRequire(join(root, 'dsh-compaction-256k/package.json'));
const tools = createRequire(compaction.resolve('@deepseek-ai/dsh-tools'));
const aliases = new Map();
const toolPeers = ['@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-agent', '@deepseek-ai/dsh-system-prompt'];
for (const name of ['@deepseek-ai/cordis', 'zod', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-session',
  '@deepseek-ai/dsh-session-store', '@deepseek-ai/dsh-session-data', '@deepseek-ai/dsh-session-data-persisted',
  '@deepseek-ai/dsh-tool-registry-native',
  '@deepseek-ai/dsh-session-projection', ...toolPeers]) {
  const from = toolPeers.includes(name) ? tools : compaction;
  const installed = from(`${name}/package.json`);
  assert.equal(installed.name, name);
  if (name.startsWith('@deepseek-ai/dsh-')) assert.equal(installed.version, target, `${name} must resolve to ${target}`);
  aliases.set(name, pathToFileURL(from.resolve(name)).href);
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes('/node_modules/')) return nextResolve(specifier, context);
    return nextResolve(aliases.get(specifier) ?? specifier, context);
  },
});
