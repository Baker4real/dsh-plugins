import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Context } from '@deepseek-ai/cordis';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import AgentLoop from '@deepseek-ai/dsh-agent-loop';
import LocalFileSystem from '@deepseek-ai/dsh-fs-local';
import LocalJobs from '@deepseek-ai/dsh-jobs-local';
import LlmRuntime from '@deepseek-ai/dsh-llm';
import NodePtcRuntime from '@deepseek-ai/dsh-ptc-runtime-node';
import LocalSandbox from '@deepseek-ai/dsh-sandbox-local';
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy';
import { SessionId } from '@deepseek-ai/dsh-session';
import SessionData from '@deepseek-ai/dsh-session-data-persisted';
import ProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SessionStore from '@deepseek-ai/dsh-session-store';
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import * as JobTools from '@deepseek-ai/dsh-tool-jobs';
import * as PtcRegistry from '@deepseek-ai/dsh-tool-registry-ptc';
import * as ScheduleTools from '@deepseek-ai/dsh-tool-schedule';
import ToolsService, { defineTool } from '@deepseek-ai/dsh-tools';
import WorkingDirectory from '@deepseek-ai/dsh-working-directory';
import * as DailyUpdateGuards from '../index.js';
import { CANONICAL_PROMPT_FILE } from '../index.js';
import { launcherIdSha256, TARGET_ID } from './fixtures.js';

test('Desktop run_code checks nested calls, projects inspect output and restores dispatch on unload', async () => {
  assert.ok(process.versions.electron);
  const ctx = new Context();
  let handle;
  try {
    for (const plugin of [SessionStore, SessionData, ProjectionRegistry, AgentRegistry, SystemPrompt,
      LlmRuntime, ToolsService, LocalFileSystem, WorkingDirectory, LocalSubprocess, LocalSandbox, SandboxPolicy]) {
      await ctx.plugin(plugin, {});
    }
    await ctx.plugin(NodePtcRuntime, { executionMode: 'per-call' });
    await ctx.plugin(PtcRegistry, {});
    await ctx.plugin(AgentLoop, {});
    await ctx.plugin(LocalJobs, {});
    await ctx.plugin(JobTools, { completionDelivery: 'quiet', inlineOutputBytes: 0 });
    const prompt = 'A'.repeat(95) + 'not in the preview';
    const launcher = `读取 ${CANONICAL_PROMPT_FILE} 全文 ${'B'.repeat(32)} not in the preview`;
    const task = { id: TARGET_ID, kind: 'at', title: 'fixture', prompt: launcher,
      status: 'active', scheduledAt: '2030-02-03T11:00:00Z', target: { kind: 'session', sessionId: 'fixture' } };
    const edits = [];
    ctx.provide('schedule', {
      deliveryLimits: () => ({ newSessionIntervalSeconds: 60 }),
      view: async request => ({ ...task, id: request.id }),
      edit: async request => { edits.push(request); return { ...task, id: request.id, prompt, ...request.patch }; },
    });
    await ctx.plugin(ScheduleTools);
    let unavailable = false;
    const readPromptFile = async file => {
      assert.equal(file, CANONICAL_PROMPT_FILE);
      if (unavailable) throw new Error('fixture canonical unavailable');
      return Buffer.from(`${prompt}\n`);
    };
    const commands = [];
    // Only the terminal boundary is inert. A failing guard must never run a real test command.
    ctx.tools.register(defineTool({
      name: 'pwsh', description: 'Record command dispatch',
      parameters: { command: { type: 'string', required: true } },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      async execute({ command }) { commands.push(command); return 'recorded'; },
    }));
    handle = await ctx.agents.create({ sessionId: SessionId('ptc-guard-test'), agentOptions: { provider: 'fixture', model: 'fixture' } });
    const { agent } = handle;
    assert.deepEqual(ctx.tools.getAll(agent).map(tool => tool.name), ['run_code']);
    const guard = ctx.plugin({ inject: DailyUpdateGuards.inject,
      apply: scope => DailyUpdateGuards.mountDailyUpdateGuards(scope, { launcherIdSha256, readPromptFile }),
    });
    await guard;
    let sequence = 0;
    async function run(code) {
      const { results } = await ctx.tools.execute({
        agent, signal: new AbortController().signal,
        calls: [{ type: 'tool-call', id: `program-${++sequence}`, name: 'run_code',
          arguments: JSON.stringify({ code, description: 'Test nested calls under PTC' }) }],
      });
      const { result } = results[0];
      assert.equal(result.isError, false, JSON.stringify(result));
      return result.content.map(block => block.text).join('\n');
    }
    const unsafe = 'Invoke-CheckedPowerShell -CommandText "echo $example"';
    const command = input => `try { inspect(await tools.pwsh(${JSON.stringify({ command: input })})) } catch (e) { inspect(e.message) }`;
    assert.match(await run(command('Get-Date')), /recorded/);
    assert.match(await run(command(unsafe)), /ScriptPath/);
    assert.match(await run(command('gh issue list --json number,title')), /bare-comma-array/);
    assert.deepEqual(commands, ['Get-Date']);
    const view = `await tools.schedule_view({ id: '${task.id}' })`;
    const shown = await run(`const task = ${view}; inspect(task); inspect(task.prompt.length)`);
    assert.doesNotMatch(shown, /not in the preview/);
    assert.match(shown, /"promptMatchesCanonical":false/);
    assert.match(shown, /"promptReferencesCanonical":true/);
    assert.ok(shown.includes(createHash('sha256').update(prompt).digest('hex')));
    assert.ok(shown.includes(String(launcher.length)));
    const update = extra => `try { inspect(await tools.schedule_edit(${JSON.stringify({
      id: DailyUpdateGuards.PROMPT_FILE_SCHEDULE_ID, action: 'update', title: 'new', ...extra,
    })})) } catch (e) { inspect(e.message) }`;
    assert.match(await run(update({ promptFile: CANONICAL_PROMPT_FILE })), /promptFile/);
    assert.match(await run(update({ id: task.id, promptFile: CANONICAL_PROMPT_FILE })), /promptFile/);
    assert.equal(edits.length, 0);
    unavailable = true;
    const copy = await run(`inspect(await tools.schedule_view({ id: '${task.id}-copy' }))`);
    assert.match(copy, /"promptSha256"/);
    assert.doesNotMatch(copy, /canonicalPromptSha256|promptReferencesCanonical/);
    assert.match(await run(update({})), /fixture canonical unavailable/);
    assert.equal(edits.length, 0);
    unavailable = false;
    const edited = await run(update({}));
    assert.match(edited, /"promptMatchesCanonical":true/);
    assert.deepEqual(edits, [{ id: DailyUpdateGuards.PROMPT_FILE_SCHEDULE_ID, action: 'update', patch: { title: 'new' } }]);
    const job = ctx.jobs.start({ kind: 'bash', owner: agent.id, label: 'long fixture label',
      run: () => ({ cancel() {}, done: Promise.resolve({ status: 'completed', result: 'done' }) }),
    });
    await new Promise(resolve => setImmediate(resolve));
    const jobs = await run(`const jobs = await tools.job_list({}); inspect(jobs); inspect('kind=' + jobs[0].kind)`);
    assert.ok(jobs.includes(`${job} completed`), jobs);
    assert.match(jobs, /kind=bash/);
    assert.doesNotMatch(jobs, /long fixture label/);
    const override = ctx.on('tools/post-execute', async (exec, result, next) => {
      const decision = await next();
      if (exec.name !== 'job_list') return decision;
      return { ...decision, content: [{ type: 'text', text: 'downstream content' }] };
    });
    assert.match(await run('inspect(await tools.job_list({}))'), /downstream content/);
    override();
    await guard.dispose();
    assert.match(await run(command(unsafe)), /recorded/);
    assert.deepEqual(commands, ['Get-Date', unsafe]);
  } finally {
    await handle?.dispose();
    await ctx.fiber.dispose();
  }
});
