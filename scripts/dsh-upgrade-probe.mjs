// Read-only probe for a Desktop DSH installation: compares installed versions,
// official presets, HMR adapter lines, upgrade guide entries and bundled pnpm
// against the current compat matrix without mutating the workspace or profile.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { inspectManifest } from '../dsh-compaction-256k/scripts/dsh-inspect.mjs';
import { presetDigests, upstreamVersion } from '../dsh-compaction-256k/presets/overlay.mjs';
import { sharedHostPackages, target } from './compat-matrix.mjs';

const DEFAULT_DESKTOP_EXE = 'D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness/DeepSeek Harness.exe';
const PROBE_PACKAGES = [
  ...sharedHostPackages,
  '@deepseek-ai/dsh-web-app',
  '@deepseek-ai/dsh-hmr',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-chat',
];
const HMR_METHODS = ['hasEsmCache', 'loadedUrls', 'planReplacement'];

function findMethodLine(lines, name) {
  const pattern = new RegExp(`^\\s*(?:async\\s+|\\*)?${name}\\s*\\(`);
  const index = lines.findIndex(line => pattern.test(line));
  return index >= 0 ? index + 1 : null;
}

export async function probeDshUpgrade({
  resources,
  dshHome = process.env.DSH_HOME || join(homedir(), '.dsh'),
  matrixTarget = target,
  expectedPresets = presetDigests,
  expectedPresetVersion = upstreamVersion,
} = {}) {
  const root = resolve(resources);
  const dshNm = join(root, 'app.asar', 'dsh', 'node_modules');
  const manifest = await inspectManifest(root, PROBE_PACKAGES);
  const packages = Object.fromEntries(Object.entries(manifest.packages).map(([name, info]) => [name, info.version]));

  const presetsDir = join(dshNm, '@deepseek-ai', 'dsh-web-app', 'presets');
  const files = existsSync(presetsDir) ? readdirSync(presetsDir).filter(name => name.endsWith('.patch.yml')).sort() : [];
  const expectedIds = Object.keys(expectedPresets);
  const actualIds = files.map(name => name.slice(0, -'.patch.yml'.length));
  const missing = expectedIds.filter(id => !actualIds.includes(id));
  const extra = actualIds.filter(id => !expectedIds.includes(id));
  const changed = [];
  for (const id of expectedIds) {
    if (!actualIds.includes(id)) continue;
    const text = readFileSync(join(presetsDir, `${id}.patch.yml`), 'utf8').replaceAll('\r\n', '\n');
    const actual = createHash('sha256').update(text).digest('hex');
    if (actual !== expectedPresets[id]) changed.push({ id, expected: expectedPresets[id], actual });
  }

  const hmrFile = join(dshNm, '@deepseek-ai', 'dsh-hmr', 'lib', 'index.js');
  const hmrLines = existsSync(hmrFile) ? readFileSync(hmrFile, 'utf8').split(/\r?\n/) : [];
  const hmr = {
    version: packages['@deepseek-ai/dsh-hmr'] ?? null,
    lines: Object.fromEntries(HMR_METHODS.map(name => [name, findMethodLine(hmrLines, name)])),
  };

  const upgradeRoot = join(dshNm, '@deepseek-ai', 'dsh', 'docs', 'upgrade-guide');
  const listGuideItems = dir => existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
    : [];
  const availableVersions = existsSync(upgradeRoot)
    ? readdirSync(upgradeRoot, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && entry.name.startsWith('v'))
      .map(entry => entry.name.slice(1))
      .sort()
    : [];
  const fromItems = listGuideItems(join(upgradeRoot, `v${matrixTarget}`));
  const installedItems = manifest.dshVersion && manifest.dshVersion !== matrixTarget
    ? listGuideItems(join(upgradeRoot, `v${manifest.dshVersion}`))
    : [];
  const byVersion = {};
  if (fromItems.length) byVersion[matrixTarget] = fromItems;
  if (installedItems.length) byVersion[manifest.dshVersion] = installedItems;
  const guideItems = [...new Set([...fromItems, ...installedItems])].sort();

  const pnpmCandidate = join(dshHome, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.cjs');
  const bundledPnpm = existsSync(pnpmCandidate) && statSync(pnpmCandidate).isFile() ? pnpmCandidate : null;

  return {
    matrixTarget,
    installed: { dshVersion: manifest.dshVersion, packages },
    presets: { upstreamVersion: expectedPresetVersion, checked: expectedIds.length, changed, missing, extra },
    hmr,
    upgradeGuide: {
      fromVersion: matrixTarget,
      installedVersion: manifest.dshVersion,
      items: guideItems,
      byVersion,
      availableVersions,
    },
    bundledPnpm,
  };
}

const HELP = `Read-only DSH Desktop upgrade probe
  node scripts/dsh-upgrade-probe.mjs [--resources <desktop resources>] [--dsh-home <dir>]
Uses Electron in ELECTRON_RUN_AS_NODE mode when reading a packed app.asar, or plain Node on directory fixtures.
`;

async function main() {
  const { values } = parseArgs({
    options: {
      resources: { type: 'string' },
      'dsh-home': { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) { process.stdout.write(HELP); return; }
  const exe = process.env.DSH_DESKTOP_EXE || process.env.DSH_NODE_EXECUTABLE || DEFAULT_DESKTOP_EXE;
  const resources = resolve(values.resources || process.env.DSH_DESKTOP_RESOURCES || join(dirname(exe), 'resources'));
  const asarPath = join(resources, 'app.asar');
  const packedAsar = existsSync(asarPath) && statSync(asarPath).isFile();

  if (!process.versions.electron && packedAsar) {
    if (!existsSync(exe) || !statSync(exe).isFile()) {
      throw new Error(`Electron runtime not found at ${exe}; set DSH_DESKTOP_EXE.`);
    }
    const child = spawnSync(exe, [
      '--expose-internals', fileURLToPath(import.meta.url),
      '--resources', resources,
      ...(values['dsh-home'] ? ['--dsh-home', values['dsh-home']] : []),
    ], {
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 20_000,
      maxBuffer: 256 * 1024,
      windowsHide: true,
    });
    if (child.error) throw child.error;
    if (child.status !== 0) throw new Error(child.stderr?.trim() || `Electron exited with code ${child.status}`);
    process.stdout.write(child.stdout);
    return;
  }

  const report = await probeDshUpgrade({ resources, ...(values['dsh-home'] ? { dshHome: values['dsh-home'] } : {}) });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`dsh-upgrade-probe: ${error.message}\n`);
    process.exitCode = 1;
  });
}
