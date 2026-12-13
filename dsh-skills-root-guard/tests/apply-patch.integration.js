import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtempDisposable, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import SessionData from '@deepseek-ai/dsh-session-data-persisted';
import SessionProjections from '@deepseek-ai/dsh-session-projection';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import ToolsService from '@deepseek-ai/dsh-tools';
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native';
import * as FileTools from '@deepseek-ai/dsh-tool-fs';
import * as SkillsGuard from '../index.js';

test('Desktop file tools reject an entire patch touching the active root, including either end of a move', async () => {
  assert.ok(process.versions.electron);
  const temp = await mkdtempDisposable('D:/agents/tmp/dsh-skills-patch-');
  const cwd = temp.path;
  const skillsRoot = join(cwd, 'skills');
  const ctx = new Context();
  try {
    await mkdir(skillsRoot);
    await writeFile(join(skillsRoot, 'keep.md'), 'before\n');
    await writeFile(join(cwd, 'outside.md'), 'before\n');
    await symlink(skillsRoot, join(cwd, 'alias'), 'junction');
    ctx.provide('workingDirectory', { get: () => cwd, ensure: async () => cwd });
    await ctx.plugin(LocalFileSystem, { cwd });
    await ctx.plugin(SessionData);
    await ctx.plugin(SessionProjections);
    await ctx.plugin(SystemPrompt, {});
    await ctx.plugin(ToolsService, {});
    await ctx.plugin(NativeRegistry);
    await ctx.plugin(FileTools, {});
    const guard = ctx.plugin(SkillsGuard, { skillsRoot });
    await guard;
    const agent = { id: 'fixture', session: {} };
    let call = 0;
    async function patch(body, caller = agent) {
      const input = `*** Begin Patch\n${body}\n*** End Patch`.replaceAll('\n', '\r\n');
      const { results } = await ctx.tools.execute({
        agent: caller ?? undefined, signal: new AbortController().signal,
        calls: [{ type: 'tool-call', id: `patch-${++call}`, name: 'apply_patch', arguments: JSON.stringify({ input }) }],
      });
      return results[0].result;
    }
    const allowed = await patch('*** Add File: skills-next/demo.md\n+*** Delete File: skills/keep.md');
    assert.equal(allowed.isError, false, JSON.stringify(allowed));
    assert.equal(await readFile(join(cwd, 'skills-next/demo.md'), 'utf8'), '*** Delete File: skills/keep.md\n');
    for (const body of [
      '*** Add File: skills/new.md\n+new',
      `*** Update File: ${join(skillsRoot, 'keep.md')}\n@@\n-before\n+after`,
      '*** Delete File: ./skills/keep.md',
      '*** Update File: skills/keep.md\n*** Move to: new.md\n@@\n-before\n+after',
      '*** Update File: outside.md\n*** Move to: skills/moved.md\n@@\n-before\n+after',
      '*** Add File: alias/missing/deep/new.md\n+new',
    ]) {
      const result = await patch(`*** Add File: first.md\n+first\n${body}`);
      assert.equal(result.isError, true, JSON.stringify(result));
      assert.match(result.content[0].text, /install-skill-guarded\.ps1/);
      assert.ok(!(await readdir(cwd)).includes('first.md'));
    }
    assert.deepEqual(await readdir(skillsRoot), ['keep.md']);
    const standalone = await patch('*** Add File: skills/standalone.md\n+new', null);
    assert.equal(standalone.isError, true);
    assert.match(standalone.content[0].text, /install-skill-guarded\.ps1/);
    assert.equal(await readFile(join(skillsRoot, 'keep.md'), 'utf8'), 'before\n');
    assert.equal(await readFile(join(cwd, 'outside.md'), 'utf8'), 'before\n');
    await guard.dispose();
    assert.equal((await patch('*** Add File: skills/new.md\n+new')).isError, false);
    assert.equal(await readFile(join(skillsRoot, 'new.md'), 'utf8'), 'new\n');
  } finally {
    await ctx.fiber.dispose();
    await temp.remove();
  }
});
