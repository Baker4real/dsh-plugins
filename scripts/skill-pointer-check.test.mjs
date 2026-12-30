import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from './compat-matrix.mjs';

const script = join(root, 'scripts', 'Invoke-DshSkillPointerCheck.ps1');

test('Invoke-DshSkillPointerCheck avoids Mandatory stdin prompts and fails fast when -SkillFile is omitted', { skip: process.platform !== 'win32' }, () => {
  const source = readFileSync(script, 'utf8');
  assert.doesNotMatch(source, /\[Parameter\([^\]]*Mandatory/i, 'Mandatory prompts hang non-interactive agent runs');
  const result = spawnSync('pwsh.exe', ['-NoProfile', '-File', script], {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    input: '',
    timeout: 5_000,
    windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 2, `Expected exit 2, got ${result.status}; stdout=${result.stdout}; stderr=${result.stderr}`);
  assert.match(result.stderr, /-SkillFile/i);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /Supply values for the following parameters/i);
});
