// Canonical source in devtools. Run node scripts/sync-inspect.mjs --write at the repository root.
export const textBytes = value => Buffer.byteLength(JSON.stringify(value, null, 2), 'utf8');

export function budget(input) {
  const value = input.maxBytes ?? 6000;
  if (!Number.isInteger(value) || value < 800 || value > 16000) throw new Error('maxBytes must be an integer from 800 to 16000');
  return value;
}

export function signatureName(signature) {
  const plain = signature.trim().replace(/^(?:@[A-Za-z_$][\w$]*(?:\([^)]*\))?\s*)+/u, '').replace(/^(?:(?:declare|abstract|public|protected|readonly|async|static)\s+)+/u, '').replace(/^\*\s*/u, '');
  return /^(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)/u.exec(plain)?.[1] ?? plain;
}

export function serviceRow(service) {
  return { key: service.key, methods: [...new Set((service.methods ?? []).map(method => signatureName(method.signature)))] };
}

// Measure the real wire envelope, including UTF-8 indentation and the continuation cursor.
// Grow geometrically, then bisect the last interval. Project each requested row at most once.
export function page(base, key, values, input = {}, { project = value => value, envelope = value => value } = {}) {
  const maxBytes = budget(input);
  const offset = input.offset ?? 0, limit = input.limit ?? 20;
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('offset must be nonnegative and limit must be from 1 to 100');
  const total = values.length;
  const rows = [];
  function measure(count) {
    while (rows.length < count) rows.push(project(values[offset + rows.length]));
    const nextOffset = offset + count < total ? offset + count : null;
    const result = { ...base, [key]: rows.slice(0, count), total, offset, nextOffset, truncated: nextOffset !== null };
    return textBytes(envelope(result)) <= maxBytes - 256 ? result : null;
  }
  const size = Math.max(0, Math.min(total - offset, limit));
  let best = null, low = 0, high = size;
  let count = Math.min(4, size);
  while (true) {
    const candidate = measure(count);
    if (candidate) {
      best = candidate;
      low = count;
    } else high = count - 1;
    if (low >= high) break;
    count = high === size ? Math.min(count * 2, size) : Math.ceil((low + high) / 2);
  }
  return best ?? { error: { code: 'BUDGET_TOO_SMALL', message: 'Increase maxBytes or select a narrower root, provider, or method.' }, maxBytes };
}

// Pre-order traversal. A factory and a Slot may have the same name.
export function slotNodes(data, root) {
  const pending = [...(data.trees ?? [])].reverse().map(node => ({ node, parent: null }));
  const nodes = [];
  let seeking = root !== undefined;
  while (pending.length) {
    const item = pending.pop();
    const { node } = item;
    if (seeking && ((node.type === 'slot' && root === node.name) || (node.type === 'factory' && root === `factory:${node.name}`))) {
      seeking = false;
      pending.length = 0;
    }
    if (!seeking) nodes.push(item);
    const children = node.children ?? [];
    for (let i = children.length - 1; i >= 0; i--) pending.push({ node: children[i], parent: node.name });
  }
  return nodes;
}

export function slotRow({ node, parent }, includeScope = false) {
  return { type: node.type, name: node.name, parent,
    ...(node.kind === undefined ? {} : { kind: node.kind }),
    ...(!includeScope || node.scope === undefined ? {} : { scope: node.scope }),
    childrenCount: node.children?.length ?? 0, occupantsCount: node.occupants?.length ?? 0 };
}
