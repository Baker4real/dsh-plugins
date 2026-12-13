import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Verify the installed extension point, independently of the historical ASAR patch.
export function checkChatSlot({ packageRoot, hostVersion }) {
  const read = path => readFileSync(join(packageRoot, path), 'utf8');
  const { name, version } = JSON.parse(read('package.json'));
  if (name !== '@deepseek-ai/dsh-client-ui-chat') throw new Error('Chat package mismatch');
  if (version !== hostVersion) throw new Error(`Chat release mismatch: ${version} vs ${hostVersion}`);
  const slot = 'conversation.chat.turnTail';
  const source = read('src/client/chat/TurnTailNodeView.tsx');
  const bundle = read('lib/client.js');
  const dispatch = /renderSlot\(\s*['"`]conversation\.chat\.turnTail['"`]\s*,/;
  if (!dispatch.test(source) || !dispatch.test(bundle)) throw new Error(`${slot} dispatch missing in Chat source or bundle`);
  if (!/['"`]conversation\.chat\.turnTail['"`]:\{kind:['"`]list['"`],scope:['"`]session['"`]/.test(bundle)) {
    throw new Error(`${slot} is not a session-scoped list in the Chat bundle`);
  }
  if (!bundle.includes('"data-turn-tail":data.turn')) throw new Error(`${slot} lost its data-turn-tail marker`);
  return { name, version, slot };
}
