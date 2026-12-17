import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundles, root } from './compat-matrix.mjs';
import { rejectCompileCache, verifyWorkspace } from './compat-inputs.mjs';
import { desktopRuntime } from '../dsh-progress-guard/goal-wait/scripts/check.mjs';

function stagedFiles() {
  // Keep deletions; a rename across package boundaries must select BOTH packages.
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '--no-renames', '-z'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  const paths = out.split('\0').filter(Boolean);
  // A staged cache may no longer exist on disk. Deletions must remain committable.
  if (paths.some(file => file.includes('node-compile-cache'))) {
    const present = execFileSync('git', ['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=d', '-z'],
      { cwd: root, encoding: 'utf8', windowsHide: true });
    present.split('\0').forEach(rejectCompileCache);
  }
  return paths;
}

const mainCompaction = file => file.startsWith('dsh-compaction-256k/')
  && !file.startsWith('dsh-compaction-256k/agent-reliability/')
  && !file.startsWith('dsh-compaction-256k/daily-update-guards/');

const targets = [
  {
    name: 'source',
    match: file => /\.(?:[cm]?js)$|package\.json$|pnpm-lock\.yaml$/u.test(file),
    cwd: root,
    args: ['scripts/check-source.mjs'],
  },
  {
    name: 'workbench-release',
    match: file => /^scripts\/workbench-[\w.-]+\.mjs$/.test(file) || file === 'scripts/pre-commit.mjs',
    cwd: root,
    args: ['--test', 'scripts/workbench-release.test.mjs'],
  },
  {
    name: 'desktop-compatibility (portable SDK)',
    match: file => file.endsWith('/package.json') || bundles.some(({ dir }) => file.startsWith(`${dir}/`))
      || file.startsWith('patches/genui-submit/') || /^patches\/genui-submit-[\w.-]+\.diff$/.test(file)
      || /^scripts\/(?:.*compat.*|.*matrix.*|dsh-upgrade-probe(?:\.test)?|pre-commit|check-source)\.mjs$/.test(file)
      || file === '.github/workflows/check.yml',
    cwd: root,
    args: ['scripts/check-compat.mjs'],
  },
  {
    name: 'agent-reliability SDK pins',
    match: file => file.startsWith('dsh-compaction-256k/agent-reliability/'),
    cwd: root,
    args: ['scripts/check-compat.mjs', '--reliability-pins'],
  },
  {
    name: 'dsh-compaction-256k/agent-reliability',
    match: file => file.startsWith('dsh-compaction-256k/agent-reliability/'),
    cwd: join(root, 'dsh-compaction-256k', 'agent-reliability'),
    args: ['--test', 'tests/*.test.js'],
  },
  {
    name: 'dsh-compaction-256k/daily-update-guards',
    match: file => file.startsWith('dsh-compaction-256k/daily-update-guards/'),
    cwd: join(root, 'dsh-compaction-256k'),
    args: ['--import', '../scripts/compat-sdk.mjs', '--test', 'daily-update-guards/tests/*.test.js'],
  },
  {
    name: 'dsh-compaction-256k preset sync',
    match: mainCompaction,
    cwd: join(root, 'dsh-compaction-256k'),
    args: ['scripts/preset-sync.mjs', 'check'],
  },
  {
    name: 'dsh-compaction-256k',
    match: mainCompaction,
    cwd: join(root, 'dsh-compaction-256k'),
    args: ['--test', 'tests/*.test.js'],
  },
  {
    name: 'dsh-skills-root-guard',
    match: file => file.startsWith('dsh-skills-root-guard/'),
    cwd: join(root, 'dsh-skills-root-guard'),
    args: ['--test', 'tests/*.test.js'],
  },
  {
    name: 'dsh-gpt-image-playground-magpie',
    match: file => file.startsWith('dsh-gpt-image-playground-magpie/'),
    cwd: join(root, 'dsh-gpt-image-playground-magpie'),
    args: ['--test', 'test/*.test.mjs'],
  },
  {
    name: 'dsh-failure-status-dot',
    match: file => file.startsWith('dsh-failure-status-dot/'),
    cwd: join(root, 'dsh-failure-status-dot'),
    args: ['scripts/check.mjs'],
  },
  {
    name: 'dsh-progress-guard/devtools',
    match: file => file.startsWith('dsh-progress-guard/devtools/'),
    cwd: join(root, 'dsh-progress-guard', 'devtools'),
    args: ['--test', 'tests/*.test.js'],
  },
  {
    name: 'goal-wait (installed Chat)',
    desktop: true,
    match: file => file.startsWith('dsh-progress-guard/goal-wait/'),
    cwd: join(root, 'dsh-progress-guard', 'goal-wait'),
    args: ['scripts/check.mjs', '--chat-only'],
  },
];

export function preCommitPlan(files, runAll = false, desktop = existsSync(desktopRuntime())) {
  return targets.filter(target => (!target.desktop || desktop) && (runAll || files.some(target.match)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const runAll = process.argv.includes('--all');
  const plan = preCommitPlan(runAll ? [] : stagedFiles(), runAll);
  if (plan.length) verifyWorkspace(root, checkpoint => {
    for (const target of plan) {
      if (target !== plan[0]) checkpoint(`before ${target.name}`);
      console.log(`[pre-commit] testing ${target.name}`);
      execFileSync(process.execPath, target.args, { cwd: target.cwd, stdio: 'inherit', windowsHide: true });
    }
  });
}
