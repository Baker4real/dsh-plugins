import { createHash } from 'node:crypto';

function fullSkill(text) {
  if (typeof text !== 'string') return undefined;
  // The installed dsh-skill renderer uses this framing for both tool loads and user invocations.
  const match = /^<skill_content name="([^"\n]+)">\n<skill_resources>\n([\s\S]*?)\n<\/skill_resources>\n\n<skill_instructions>\n([\s\S]*)\n<\/skill_instructions>\n<\/skill_content>$/.exec(text);
  if (!match || !match[3].trim()) return undefined;
  return { name: match[1], resources: match[2], body: match[3], fingerprint: createHash('sha256').update(match[3]).digest('hex') };
}

function hasMatchingCall(session, event, name) {
  const message = event.data.message;
  const callId = message.source?.callId;
  if (message.isError || typeof callId !== 'string') return false;
  return event.sourceEventSeqs?.some(seq => {
    const call = session.eventAt(seq);
    if (call?.type !== 'tool/call' || call.data.callId !== callId) return false;
    try {
      if (call.data.name === 'skill' || call.data.name === 'skill_reload') return JSON.parse(call.data.arguments)?.name === name;
      return name === 'genui' && call.data.name === 'genui_reference'
        && JSON.parse(call.data.arguments)?.section?.trim().toLowerCase() === 'all';
    } catch { return false; }
  }) === true;
}

/** A value and its complete canonical rendered body must agree before any projection. */
export function completeSkillResult(exec, result, nativeSkill) {
  const raw = result.value;
  if (result.isError || typeof raw?.name !== 'string' || raw.name !== exec.arguments?.name
    || typeof raw.provider !== 'string' || typeof raw.content !== 'string' || !nativeSkill) return undefined;
  const rendered = nativeSkill.output.render({ name: raw.name }, raw);
  if (rendered.length !== 1 || rendered[0].type !== 'text' || result.content?.length !== 1
    || result.content[0].type !== 'text' || result.content[0].text !== rendered[0].text) return undefined;
  const expected = fullSkill(rendered[0].text);
  return expected?.body === raw.content ? expected : undefined;
}

/** Read the formal, projected Session surface: replaced/pruned content cannot authorize a receipt. */
export function projectLoadedSkill(exec, result, decision, nativeSkill) {
  if (exec.name !== 'skill' || result.isError || exec.signal?.aborted || decision.kind !== 'accept'
    || Object.hasOwn(decision, 'content') || Object.hasOwn(decision, 'value')) return decision;
  const expected = completeSkillResult(exec, result, nativeSkill);
  if (!expected) return decision;
  const canonical = result.content[0].text;
  const raw = result.value;
  const session = exec.agent?.session;
  const nodes = session?.surface?.nodes;
  if (!Array.isArray(nodes) || typeof session.deriveEventMessage !== 'function') return decision;
  for (const seq of nodes) {
    const event = session.eventAt(seq);
    if (event?.type === 'tool/result') {
      if (!hasMatchingCall(session, event, expected.name)) continue;
    } else if (event?.type !== 'user/message') continue;
    const message = session.deriveEventMessage(event);
    if (event.type === 'user/message') {
      if (message?.role !== 'user') continue;
    } else if (message?.role !== 'tool' || message.isError || message.source?.callId !== event.data.message.source.callId) continue;
    for (const block of message.content ?? []) {
      if (block.type === 'text' && block.text === canonical) {
        const reload = exec.parent ? 'The full body remains in the returned value’s content field.'
          : `To read the full body again, call skill_reload({"name":${JSON.stringify(raw.name)}}).`;
        return { ...decision, content: [{ type: 'text', text: `Skill "${raw.name}" is already loaded in the current effective context (body SHA-256: ${expected.fingerprint}). Reuse those complete instructions. ${reload}` }] };
      }
    }
  }
  return decision;
}

/** Independent entry point; the original skill registration and catalog identity remain untouched. */
export function createSkillReloadTool(nativeSkill) {
  return {
    ...nativeSkill,
    name: 'skill_reload',
    description: 'Reload the full current instructions for a skill, even when the same body is already in this context. Use skill for normal loading.',
    execute: (args, exec) => nativeSkill.execute(args, exec),
    presentCall: args => ({ card: 'generic', title: '重新加载技能', kind: 'read', rawInput: args }),
  };
}
