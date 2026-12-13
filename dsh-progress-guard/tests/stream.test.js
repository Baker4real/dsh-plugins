import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockAssembler } from '@deepseek-ai/dsh-llm';
import { filterRepeatedProgressStream } from '../policy.js';

const PROGRESS = '三笔 skills 提交已在隔离快照中全部预演通过，接下来只执行已经核验的写入步骤。';

function chunks(text = PROGRESS, tool = true) {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: text.slice(0, 12) },
    { type: 'text-delta', index: 0, text: text.slice(12) },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    ...(tool ? [
      { type: 'block-start', index: 1, blockType: 'tool-call' },
      { type: 'tool-call-delta', index: 1, id: 'call-1', name: 'read', argumentsDelta: '{}' },
      { type: 'block-end', index: 1, block: { type: 'tool-call', id: 'call-1', name: 'read', arguments: '{}' } },
    ] : []),
    { type: 'finish', reason: { kind: tool ? 'tool-calls' : 'stop' }, replayState: { id: 'preserved' } },
  ];
}

async function collect(input) {
  const output = [];
  for await (const chunk of input) output.push(chunk);
  return output;
}

test('an exact repeated intermediate progress loses its text before assembly but keeps tools and replay state', async () => {
  let dropped = 0;
  const output = await collect(filterRepeatedProgressStream(chunks(), PROGRESS, () => { dropped++; }));
  assert.equal(dropped, 1);
  assert.ok(output.every(chunk => chunk.type !== 'text-delta'));
  assert.equal(output.at(-1).replayState.id, 'preserved');
  const assembler = new BlockAssembler();
  for (const chunk of output) assembler.push(chunk);
  const blocks = assembler.blocks();
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'tool-call');
  assert.equal(blocks[0].id, 'call-1');
});

test('reasoning and tool-only steps stream without reading ahead after progress', async () => {
  const frames = [
    { type: 'block-start', index: 0, blockType: 'reasoning' },
    ...Array.from({ length: 100 }, () => ({ type: 'reasoning-delta', index: 0, text: 'x' })),
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'x'.repeat(100) } },
    ...chunks().slice(4),
  ];
  for (const cancel of [false, true]) {
    const controller = new AbortController();
    let reads = 0;
    async function* source() {
      for (const frame of frames) {
        if (cancel && reads === 2) { controller.abort(); return; }
        reads++;
        yield frame;
      }
    }
    const delivered = [];
    for await (const frame of filterRepeatedProgressStream(source(), PROGRESS)) {
      if (controller.signal.aborted) break;
      delivered.push(frame);
      assert.equal(reads, delivered.length);
    }
    assert.deepEqual(delivered, cancel ? frames.slice(0, 2) : frames);
  }
});

test('different text and a final answer are never truncated', async () => {
  for (const input of [chunks('这是一条新的进度更新，内容与上一版不同，并且需要完整保留。'), chunks(PROGRESS, false)]) {
    const output = await collect(filterRepeatedProgressStream(input, PROGRESS));
    assert.deepEqual(output, input);
  }
});

test('wait_goal concludes the turn and keeps its human instructions even when repeated verbatim', async () => {
  const input = chunks();
  input.find(frame => frame.type === 'tool-call-delta').name = 'wait_goal';
  input.find(frame => frame.block?.type === 'tool-call').block.name = 'wait_goal';
  assert.deepEqual(await collect(filterRepeatedProgressStream(input, PROGRESS)), input);
});

test('an interrupted stream without finish fails open with every original chunk', async () => {
  const input = chunks().slice(0, -1);
  const output = await collect(filterRepeatedProgressStream(input, PROGRESS));
  assert.deepEqual(output, input);
});

test('an aborted finish also preserves the interrupted text and tool call', async () => {
  const input = chunks();
  input[input.length - 1] = { type: 'finish', reason: { kind: 'aborted', failure: { message: 'fixture abort', code: 'aborted' } } };
  const output = await collect(filterRepeatedProgressStream(input, PROGRESS));
  assert.deepEqual(output, input);
});
