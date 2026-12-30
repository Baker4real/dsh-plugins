import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { checkPins, dshPins, readManifest, root, target } from './compat-matrix.mjs';
import { verifyWorkspace } from './compat-inputs.mjs';
import { runGroups } from './compat-groups.mjs';

const { values } = parseArgs({ options: { desktop: { type: 'boolean' }, 'reliability-pins': { type: 'boolean' } } });
const compaction = 'dsh-compaction-256k';
const reliability = `${compaction}/agent-reliability`;
const progress = 'dsh-progress-guard';
const choices = 'dsh-genui-choices';
const DEFAULT_DESKTOP_EXE = 'D:/Users/WINDOWS/AppData/Local/Programs/DeepSeek Harness/DeepSeek Harness.exe';
const url = path => pathToFileURL(join(root, path)).href;

function run(args, dir = '.') {
  console.log(`[compat] ${dir}: ${args.join(' ')}`);
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  execFileSync(process.execPath, args, { cwd: join(root, dir), env: childEnv, stdio: 'inherit', windowsHide: true });
}

function portable(checkpoint) {
  console.log(`[compat] SDK ${target}; Desktop/ASAR, native drivers, live UI and Goal driver NOT tested`);
  run(['--test', 'scripts/compat-matrix.test.mjs', 'scripts/compat-report.test.mjs', 'scripts/compat-groups.test.mjs', 'scripts/dsh-upgrade-probe.test.mjs', 'scripts/skill-pointer-check.test.mjs']);
  run(['tests/choices.mjs', '--portable'], choices);
  checkpoint('before SDK tests');
  const sdk = ['--import', url('scripts/compat-sdk.mjs')];
  run([...sdk, '--test', '--test-concurrency=1',
    'scripts/compat-goal.test.mjs',
    'scripts/compat-smoke.test.mjs',
    ...['question-guard', 'search'].map(test => `${reliability}/tests/${test}.test.js`),
    ...['boundaries', 'client-lifecycle', 'incident-replay', 'progress', 'stream'].map(test => `${progress}/tests/${test}.test.js`),
    ...['job-list', 'schedule-tools', 'pwsh-guard'].map(test => `${compaction}/daily-update-guards/tests/${test}.test.js`),
  ]);
  run([...sdk, 'scripts/validate-runtime.mjs'], `${progress}/devtools`);
}

function desktop(checkpoint) {
  const configured = process.env.DSH_DESKTOP_EXE || process.env.DSH_NODE_EXECUTABLE;
  const exe = configured || (existsSync(DEFAULT_DESKTOP_EXE) ? DEFAULT_DESKTOP_EXE : '');
  assert.ok(exe, 'Set DSH_DESKTOP_EXE to the installed DeepSeek Harness executable.');
  const resources = resolve(process.env.DSH_DESKTOP_RESOURCES || join(dirname(exe), 'resources'));
  const env = { ...process.env, DSH_DESKTOP_EXE: exe, DSH_DESKTOP_RESOURCES: resources,
    DSH_GOAL_WAIT_DSH_ROOT: join(resources, 'app.asar/dsh') };
  const electron = { ...env, ELECTRON_RUN_AS_NODE: '1', DSH_CHECK_LOADER: '1', DSH_CHECK_RESOURCES: resources };
  const loader = ['--import', url(`${progress}/scripts/check-runtime.mjs`)];
  const asar = { executable: exe, env: electron };
  const tests = (name, dir, ...files) => ({ name, dir, ...asar, args: [...loader, '--test', ...files] });
  return runGroups([
    { name: 'desktop-sdk', ...asar, args: [...loader, 'scripts/compat-desktop.mjs'] },
    { name: 'genui-choices', dir: choices, ...asar, args: ['tests/choices.mjs', '--desktop'] },
    { name: 'presets', dir: compaction, env, args: ['scripts/preset-sync.mjs', 'check', '--resources', resources] },
    tests('compaction', compaction, 'tests/compaction.test.js', 'tests/context-meter.test.js', 'tests/pressure.test.js'),
    tests('plugin-manager', compaction, 'tests/plugin-manager.integration.js'),
    tests('reliability', reliability, 'tests/*.test.js'),
    tests('skills-root', 'dsh-skills-root-guard', 'tests/apply-patch.integration.js'),
    tests('daily-update', `${compaction}/daily-update-guards`, 'tests/job-list-native.integration.js', 'tests/ptc.integration.js'),
    ...[progress, `${progress}/devtools`, `${progress}/goal-wait`].map(dir => ({ name: dir, dir, env, args: ['scripts/check.mjs'] })),
  ], checkpoint, group => console.error(`[compat] ${group.name}: ${group.status}`, group.reason ?? ''));
}

if (values['reliability-pins']) {
  assert.ok(!values.desktop, 'Run the installed SDK and Desktop checks separately.');
  const pins = dshPins(readManifest(reliability));
  assert.ok(pins['@deepseek-ai/dsh-llm'] && pins['@deepseek-ai/dsh-tool-fs-search'], 'Missing reliability SDK pins');
  checkPins(reliability, pins, target);
  console.log(`[compat] ${reliability} installed test SDKs: ${JSON.stringify(pins)}; Desktop target ${target} NOT tested here`);
} else if (values.desktop) {
  const report = verifyWorkspace(root, desktop);
  console.log(JSON.stringify(report));
  if (report.failed) process.exitCode = 1;
} else verifyWorkspace(root, portable);
