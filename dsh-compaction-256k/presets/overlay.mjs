import { hash } from "node:crypto";

// LF-normalized @deepseek-ai/dsh-web-app/presets/*.patch.yml from the tested Desktop SDK.
export const upstreamVersion = "0.3.0-rc.3";
const digests = {
  standard: "c218f397bd59dc25064388c06e0940d21d6bf303bb8e2575c23eda283fbb6a2a",
  chat: "e4fd8e336520602f468ad80441a6a80b9e4f936f1f5371e411d85535aa8b67b6",
  ptc: "79beac32279a727eb87dff00d0711b0ab993bd2ce079a93c503144692b28f92a",
  minimal: "fe16a3f788cda556b6c03029e4310a01e666ba749a26eca657911a1e3a71afc2",
  cordis: "43cdb2f654f0cc19da79da62cd3940215114b3ca298321ca6b1ec33aedccd3ca",
};
export const presetDigests = Object.freeze(digests);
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

// The Loader replaces an entire preset's config. Keep every shipped tool, permission,
// comment, block scalar and !!js expression intact. Require each edit to be unique.
function replaceOnce(text, from, to) {
  const start = text.indexOf(from);
  if (start < 0 || text.lastIndexOf(from) !== start) throw new Error(`preset hunk drift: ${from.trim().slice(0, 60)}`);
  return text.slice(0, start) + to + text.slice(start + from.length);
}

function transform(rows, threshold, reverse) {
  if (!Number.isSafeInteger(threshold) || threshold < 1) throw new Error("thresholdTokens must be a positive safe integer");
  for (const id of presetIds) {
    const changes = [[`name: '@deepseek-ai/dsh-compaction-basic'`, `name: '@local/dsh-compaction-256k'
            config:
              thresholdTokens: ${threshold}`]];
    if (id === "cordis") {
      const inspect = `name: '@deepseek-ai/dsh-tool-cordis'`;
      changes.push([inspect, `${inspect}
      - id: tool-cordis-compact
        name: '@local/dsh-compaction-256k/compact-inspect'`]);
    }
    if (["standard", "ptc", "cordis"].includes(id)) {
      const manager = `      - id: tool-plugin-manager`;
      changes.push([manager, `      - id: tool-plugin-list-compact
        name: '@local/dsh-compaction-256k/plugin-manager-tools'
        disabled: !!js "!ctx.get('profileContext')"
${manager}`]);
    }
    for (const [from, to] of changes) {
      rows[id] = reverse ? replaceOnce(rows[id], to, from) : replaceOnce(rows[id], from, to);
    }
  }
  return rows;
}

export function generateOverlay(sources, threshold) {
  verifySources(sources);
  const rows = {};
  for (const id of presetIds) rows[id] = sources[id].slice(header(id).length).replace(/^    /gm, "");
  return [host, ...Object.values(transform(rows, threshold, false))].join("\n");
}

// CI can recover the exact reviewed upstream bytes without a second preset tree.
export function recoverUpstream(overlay, threshold) {
  const parts = overlay.split(/\n(?=- id: preset-)/);
  if (parts[0] !== host || parts.length !== presetIds.length + 1) throw new Error("local Host or preset list drift");
  const rows = Object.fromEntries(presetIds.map((id, i) => [id, parts[i + 1]]));
  transform(rows, threshold, true);
  for (const id of presetIds) rows[id] = header(id) + rows[id].replace(/^(?=.)/gm, "    ");
  verifySources(rows);
  return rows;
}
