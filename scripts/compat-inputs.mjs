import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function rejectCompileCache(name) {
  if (name.split('/').includes('node-compile-cache')) {
    throw new Error(`Unexpected ${name}: keep TEMP outside the repository or set NODE_DISABLE_COMPILE_CACHE=1`);
  }
}

// Compare file bytes, not Git status: an already-dirty file can change during a run.
export function checkStableInputs(root, list, run) {
  const snapshot = () => {
    const files = new Map();
    for (const name of list()) {
      const path = join(root, name);
      if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
      rejectCompileCache(name);
      files.set(name, hash('sha256', readFileSync(path)));
    }
    return files;
  };
  const before = snapshot();
  function checkpoint(stage) {
    const after = snapshot();
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter(file => before.get(file) !== after.get(file));
    if (changed.length) throw new Error(`Check inputs changed (${stage}); rerun after edits finish: ${changed.slice(0, 8).join(', ')}`);
  }
  const result = run(checkpoint);
  checkpoint('final');
  return result;
}

export function verifyWorkspace(root, run) {
  return checkStableInputs(root, () => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'utf8', windowsHide: true }).split('\0').filter(Boolean), run);
}
