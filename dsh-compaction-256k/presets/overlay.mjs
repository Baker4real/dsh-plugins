import { hash } from "node:crypto";

// SHA-256 of the four complete @deepseek-ai/dsh-web-app/presets/*.patch.yml files (LF).
export const upstreamVersion = "0.2.2-rc.5";
const digests = {
  standard: "e40bb192ed3b835312c2acd2ccd64d3bc4b85f80a7bc95b132cb18fbee190b5d",
  ptc: "838665e063dc8bcab4caf24e41ec848373c434df4262feb981306944e1cec7fd",
  minimal: "a2a9ba1c9c392a45466708f18bc0aefbf300577f9b544dc06049f73a8a5b3267",
  cordis: "6be896c3d4885f395bf1856753f454cf725709ffdddcc57f1e6b8d8c07181f34",
};
export const presetIds = Object.freeze(Object.keys(digests));

function verifySources(sources) {
  if (Object.keys(sources).length !== presetIds.length || presetIds.some((id) => !Object.hasOwn(sources, id))) {
    throw new Error(`upstream preset list drift: expected ${presetIds.join(", ")}`);
  }
  for (const id of presetIds) {
    const actual = hash("sha256", sources[id]);
    if (actual !== digests[id]) {
      throw new Error(`upstream drift: ${id}.patch.yml expected ${digests[id]}, got ${actual}; review before repinning`);
    }
  }
}

const host = `- insert:
    - id: compaction-threshold
      name: "@local/dsh-compaction-256k/settings"
    - id: preset-inspect-256k
      name: "@local/dsh-compaction-256k/preset-inspect"
    - id: source-inspect-256k
      name: "@local/dsh-compaction-256k/source-inspect"
`;

function header(id) {
  return `# Agent preset ${id}: one \`@deepseek-ai/dsh-agent-preset\` declaration inserted
# after the web patch. Edits saved from the Web editor override this row's
# \`config.plugins\` by id from the profile patch.
- insert:
`;
}

// Keep the original block scalars, comments, !!js quoting and shared plan-mode anchor.
// Every hunk has context in both directions: never silently skip a missing/ambiguous edit.
function replaceOnce(text, from, to) {
  const start = text.indexOf(from);
  if (start < 0 || text.lastIndexOf(from) !== start) throw new Error(`preset hunk drift: ${from.trim().slice(0, 60)}`);
  return text.slice(0, start) + to + text.slice(start + from.length);
}

const planHeader = "              section: |\n";
const planAnchor = `              # ptc and cordis reuse this text through *plan-mode-section.
              section: &plan-mode-section |
`;
const omittedParagraph = `                The tool catalog stays the same across modes for request-cache stability. These plan-mode rules override any later tool description or guidance that suggests using mutation tools; those tools remain listed to keep the tool catalog unchanged. Do not use todo_write to track this planning phase: it tracks implementation after an approved plan, while the plan itself belongs in exit_plan_mode.

`;

function planSections(standard, reverse) {
  const marker = reverse ? planAnchor : planHeader;
  const start = standard.indexOf(marker);
  const end = standard.indexOf("\n      - id: compaction\n", start);
  if (start < 0 || end < 0) throw new Error("standard plan-mode section drift");
  const body = standard.slice(start + marker.length, end);
  const next = "                Resolve discoverable facts by inspection.";
  const original = reverse ? replaceOnce(body, next, omittedParagraph + next) : body;
  const local = reverse ? body : replaceOnce(body, omittedParagraph + next, next);
  return { original: planHeader + original, local: planAnchor + local };
}

// Reversible [official, local] pairs in the overlay's indentation and name style.
function changes(id, threshold, plan) {
  const edits = [[`name: "@deepseek-ai/dsh-compaction-basic"`, `name: "@local/dsh-compaction-256k"
            config:
              thresholdTokens: ${threshold}`]];
  if (id === "minimal") return edits;
  const flag = id === "standard" ? "false to drop" : "true to add";
  edits.push(
    [`          # Set ${flag} the apply_patch tool beside edit.\n          applyPatch: false`, "          applyPatch: false"],
    [plan.original, id === "standard" ? plan.local : "              section: *plan-mode-section"],
    [`name: "@deepseek-ai/dsh-tool-subagent-control"\n            config:\n              interrupt: false`,
      `name: "@deepseek-ai/dsh-tool-subagent-control"`],
    [`name: "@deepseek-ai/dsh-plugin-manager/tools"`, `name: "@local/dsh-compaction-256k/plugin-manager-tools"`],
  );
  if (id === "standard") {
    edits.push([`name: "@deepseek-ai/dsh-skill-filesystem"
        config:
          customSkillDirs:
            - !!js process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')`,
    `name: "@deepseek-ai/dsh-skill-filesystem"`]);
  }
  if (id === "cordis") {
    edits.push(
      ["      # The dsh-doc skill owns plugin implementation and authorization guidance.\n      - id: persona", "      - id: persona"],
      ["{{model}} model.\n            You help the user customize DeepSeek Harness itself.", "{{model}} model."],
      [`name: "@deepseek-ai/dsh-tool-cordis"`, `name: "@deepseek-ai/dsh-tool-cordis"
      - id: tool-cordis-compact
        name: "@local/dsh-compaction-256k/compact-inspect"`],
    );
  } else {
    edits.push([`      - id: tool-office\n        name: "@deepseek-ai/dsh-tool-office"\n      - id: tool-plugin-manager`,
      "      - id: tool-plugin-manager"]);
  }
  return edits;
}

function transform(rows, threshold, reverse) {
  if (!Number.isSafeInteger(threshold) || threshold < 1) throw new Error("thresholdTokens must be a positive safe integer");
  const plan = planSections(rows.standard, reverse);
  for (const id of presetIds) {
    for (const [from, to] of changes(id, threshold, plan)) {
      rows[id] = reverse ? replaceOnce(rows[id], to, from) : replaceOnce(rows[id], from, to);
    }
  }
  return rows;
}

export function generateOverlay(sources, threshold) {
  verifySources(sources);
  const rows = {};
  for (const id of presetIds) {
    rows[id] = sources[id].slice(header(id).length).replace(/^    /gm, "").replace(/^( +name: )'(@[^']+)'$/gm, '$1"$2"');
  }
  return [host, ...Object.values(transform(rows, threshold, false))].join("\n");
}

// CI can recover the *exact* reviewed upstream bytes without shipping a second preset tree.
export function recoverUpstream(overlay, threshold) {
  const parts = overlay.split(/\n(?=- id: preset-)/);
  if (parts[0] !== host || parts.length !== presetIds.length + 1) throw new Error("local Host or preset list drift");
  const rows = Object.fromEntries(presetIds.map((id, i) => [id, parts[i + 1]]));
  transform(rows, threshold, true);
  for (const id of presetIds) {
    rows[id] = header(id) + rows[id].replace(/^( +name: )"(@[^"]+)"$/gm, "$1'$2'").replace(/^(?=.)/gm, "    ");
  }
  verifySources(rows);
  return rows;
}
