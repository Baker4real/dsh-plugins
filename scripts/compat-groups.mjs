import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { root } from './compat-matrix.mjs';

function failureReason({ error, signal, stdout, stderr, status }) {
  const output = [stderr, stdout].filter(Boolean).join('\n').trim();
  // Prefer the failing test, assertion or package check over a long list of successes.
  const match = output.search(/^[ \t]*(?:not ok |✖ |\w*Error\b)|"error":/m);
  const detail = output.slice(output.length > 480 && match > 0 ? match : 0);
  return [error?.code, signal, detail.length > 480 ? `${detail.slice(0, 477)}...` : detail]
    .filter(Boolean).join(' ') || `exit ${status}`;
}

export function runGroups(groups, checkpoint, onResult) {
  const results = [];
  for (const { name, args, dir = '.', executable = process.execPath, env = process.env } of groups) {
    // A moving workspace invalidates the whole run, even after a failed group.
    if (results.length) checkpoint(`before ${name}`);
    const childEnv = { ...env };
    delete childEnv.NODE_TEST_CONTEXT;
    const child = spawnSync(executable, args, { cwd: join(root, dir), env: childEnv, windowsHide: true,
      encoding: 'utf8', timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
    const ok = !child.error && child.status === 0;
    const group = { name, status: ok ? 'passed' : 'failed', exitCode: child.status };
    if (!ok) group.reason = failureReason(child);
    results.push(group);
    onResult?.(group);
  }
  const failed = results.filter(group => group.status === 'failed').length;
  return { status: failed ? 'failed' : 'passed', passed: results.length - failed, failed, groups: results };
}
