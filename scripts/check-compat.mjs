import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { checkPins, dshPins, readManifest, root, target } from './compat-matrix.mjs';
import { verifyWorkspace } from './compat-inputs.mjs';

const { values } = parseArgs({ options: { desktop: { type: 'boolean' }, 'reliability-pins': { type: 'boolean' } } });
const compaction = 'dsh-compaction-256k';
const reliability = `${compaction}/agent-reliability`;
const progress = 'dsh-progress-guard';
const choices = 'dsh-genui-choices';
const url = path => pathToFileURL(join(root, path)).href;

function run(args, dir = '.', executable = process.execPath, env = process.env) {
  console.log(`[compat] ${dir}: ${args.join(' ')}`);
  const childEnv = { ...env };
  delete childEnv.NODE_TEST_CONTEXT;
  execFileSync(executable, args, { cwd: join(root, dir), env: childEnv, stdio: 'inherit', windowsHide: true });
}

function portable(checkpoint) {
  console.log(`[compat] SDK ${target}; Desktop/ASAR, native drivers, live UI and Goal driver NOT tested`);
  run(['--test', 'scripts/compat-matrix.test.mjs', 'scripts/compat-report.test.mjs']);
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
  const exe = process.env.DSH_DESKTOP_EXE || process.env.DSH_NODE_EXECUTABLE;
  assert.ok(exe, 'Set DSH_DESKTOP_EXE to the installed DeepSeek Harness executable.');
  const resources = resolve(process.env.DSH_DESKTOP_RESOURCES || join(dirname(exe), 'resources'));
  const env = { ...process.env, DSH_DESKTOP_EXE: exe, DSH_DESKTOP_RESOURCES: resources,
    DSH_GOAL_WAIT_DSH_ROOT: join(resources, 'app.asar/dsh') };
  const electron = { ...env, ELECTRON_RUN_AS_NODE: '1', DSH_CHECK_LOADER: '1', DSH_CHECK_RESOURCES: resources };
  const loader = ['--import', url(`${progress}/scripts/check-runtime.mjs`)];
  run([...loader, 'scripts/compat-desktop.mjs'], '.', exe, electron);
  run(['tests/choices.mjs', '--desktop'], choices, exe, electron);
  run(['scripts/preset-sync.mjs', 'check', '--resources', resources], compaction, process.execPath, env);
  run([...loader, '--test', 'tests/compaction.test.js', 'tests/context-meter.test.js'], compaction, exe, electron);
  run([...loader, '--test', 'tests/plugin-manager.integration.js'], compaction, exe, electron);
  run([...loader, '--test', 'tests/*.test.js'], reliability, exe, electron);
  run([...loader, '--test', 'tests/apply-patch.integration.js'], 'dsh-skills-root-guard', exe, electron);
  run([...loader, '--test', 'tests/job-list-native.integration.js', 'tests/ptc.integration.js'], `${compaction}/daily-update-guards`, exe, electron);
  for (const dir of [progress, `${progress}/devtools`, `${progress}/goal-wait`]) {
    checkpoint(`before ${dir}`);
    run(['scripts/check.mjs'], dir, process.execPath, env);
  }
}

if (values['reliability-pins']) {
  assert.ok(!values.desktop, 'Run the installed SDK and Desktop checks separately.');
  const pins = dshPins(readManifest(reliability));
  assert.ok(pins['@deepseek-ai/dsh-llm'] && pins['@deepseek-ai/dsh-tool-fs-search'], 'Missing reliability SDK pins');
  checkPins(reliability, pins, target);
  console.log(`[compat] ${reliability} installed test SDKs: ${JSON.stringify(pins)}; Desktop target ${target} NOT tested here`);
} else verifyWorkspace(root, values.desktop ? desktop : portable);
