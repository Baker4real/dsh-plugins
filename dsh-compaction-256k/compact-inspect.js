import { defineTool } from "@deepseek-ai/dsh-tools";
import { page, serviceRow, slotNodes, slotRow } from './inspect-core.js';

const SUPPORTED = new Set(["Service/listService", "Slots/listSubTree"]);

function compactPage(base, key, rows, input, envelope, project) {
  const output = page(base, key, rows, input, { envelope, project });
  if (!output.error) return output;
  const narrow = key === 'nodes' ? 'Select input.root, or use Inspect.slots and SourceNav.slot.' : 'Select input.service; use Inspect.method for one exact contract.';
  return { ...output, error: { ...output.error, message: 'Increase maxBytes or narrow the query.' }, narrow };
}

export function compactInspection(provider, method, data, input = {}, envelope) {
  if (!SUPPORTED.has(`${provider}/${method}`)) throw new Error('cordis_inspect_compact only supports Service.listService and Slots.listSubTree; use cordis_inspect_query for this provider');
  if (provider === 'Service') {
    if (!['catalog', 'service'].includes(data.mode)) throw new Error('Service.listService returned an unknown data mode; use cordis_inspect_query for the full result');
    const rows = data.mode === 'catalog' ? (data.services ?? []) : [data.service];
    return compactPage({ mode: data.mode, compact: { omitted: ['descriptions', 'method signatures', 'access', 'referencedTypes'], detail: 'Inspect.method returns one exact method contract.' } }, 'services', rows, input, envelope, serviceRow);
  }
  const root = input.input?.root;
  const rows = slotNodes(data, root);
  if (root !== undefined && rows.length) rows[0].parent = null;
  return compactPage({ compact: { omitted: ['trees', 'selected schemas', 'occupants', 'referencedTypes'], detail: 'Select input.root; SourceNav.slot resolves verified package/source evidence.' } }, 'nodes', rows, input, envelope, row => slotRow(row, true));
}

export const inject = ["tools", "cordisInspect"];

export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: "cordis_inspect_compact",
    description: "Bounded read-only Service names or flat Slot navigation. Defaults to 6000 bytes and 20 rows; nextOffset explicitly continues. Provider and method come from cordis_inspect_list. Use Inspect.method for one exact Service contract and SourceNav.slot for verified package/source ownership.",
    parameters: {
      platform: {
        type: "string",
        required: true,
        enum: ["host", "client"],
        description: "Runtime platform that owns the Provider.",
      },
      provider: {
        type: "string",
        required: true,
        description: "Service or Slots.",
      },
      method: {
        type: "string",
        required: true,
        description: "listService for Service, or listSubTree for Slots.",
      },
      offset: { type: 'integer', description: 'Zero-based result cursor; default 0.' },
      limit: { type: 'integer', description: 'Page size, 1-100; default 20.' },
      maxBytes: { type: 'integer', description: 'Pretty-printed UTF-8 output budget, 800-16000 bytes; default 6000.' },
      input: {
        type: "json",
        description: "Optional provider input, such as an exact service name or slot root.",
      },
    },
    output: {
      schema: { type: "json" },
      render: (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      if (exec.agent === undefined) throw new Error("Cordis inspection requires an Agent-backed session");
      if (!SUPPORTED.has(`${args.provider}/${args.method}`)) {
        throw new Error("cordis_inspect_compact only supports Service.listService and Slots.listSubTree; use cordis_inspect_query for this provider");
      }
      page({}, 'nodes', [], args); // Validate the paging contract before dispatching a Client query.
      const data = await ctx.cordisInspect.query(
        args.platform,
        args.provider,
        args.method,
        args.input,
        exec.agent,
        exec.signal,
      );
      const envelope = projected => ({ platform: args.platform, provider: args.provider, method: args.method, data: projected });
      return envelope(compactInspection(args.provider, args.method, data, args, envelope));
    },
    presentCall: (args) => ({
      card: "generic",
      title: `Compact Cordis ${args.platform} ${args.provider}.${args.method}`,
      kind: "read",
      rawInput: args,
    }),
  }));
}
