import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SourceNavigator } from '../source-nav.js';

test('maxMatches resumes at the absolute next hit near the 2 MiB file limit', async t => {
  const root = mkdtempDisposableSync(join(tmpdir(), 'source-tail-'));
  t.after(() => root.remove());
  const dir = join(root.path, 'node_modules', 'fixture');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"name":"fixture"}');
  const prefix = ('x'.repeat(63) + '\n').repeat(32743);
  writeFileSync(join(dir, 'large.js'), prefix + ('HIT' + 'x'.repeat(60) + '\n').repeat(25));
  const nav = new SourceNavigator(root.path);
  const input = { packageName: 'fixture', file: 'large.js', needle: 'HIT', contextChars: 0, maxMatches: 5 };
  let offset = 0;
  for (let i = 0; i < 25; i += 5) {
    const result = await nav.search({ ...input, offset });
    assert.equal(result.matches.length, 5);
    assert.equal(result.matches[0].line, 32744 + i);
    assert.equal(result.matches[0].offset, prefix.length + i * 64);
    assert.equal(result.nextOffset, i === 20 ? null : prefix.length + (i + 5) * 64);
    offset = result.nextOffset;
  }
});
