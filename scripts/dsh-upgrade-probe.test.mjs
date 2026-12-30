import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { probeDshUpgrade } from './dsh-upgrade-probe.mjs';

function writePkg(root, name, version, extraFiles = {}) {
  const dir = join(root, 'app.asar', 'dsh', 'node_modules', ...name.split('/'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version }));
  for (const [rel, content] of Object.entries(extraFiles)) {
    const file = join(dir, rel);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, content);
  }
}

test('upgrade probe reports matching presets, HMR contract lines, upgrade guide items and bundled pnpm', async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'dsh-upgrade-probe-'));
  t.after(() => temp.remove());
  const resources = join(temp.path, 'resources');
  const dshHome = join(temp.path, 'dsh-home');

  const standardBody = 'standard: 1\n';
  const chatBody = 'chat: 2\n';
  const digests = {
    standard: createHash('sha256').update(standardBody).digest('hex'),
    chat: createHash('sha256').update('chat: 1\n').digest('hex'),
  };

  writePkg(resources, '@deepseek-ai/dsh', '0.3.0-rc.4', {
    'docs/upgrade-guide/v0.3.0-rc.3/chat-tools/guide.zh.md': '# guide\n',
    'docs/upgrade-guide/v0.3.0-rc.3/cua-default/guide.zh.md': '# guide\n',
  });
  writePkg(resources, '@deepseek-ai/cordis', '4.2.1');
  writePkg(resources, '@deepseek-ai/schemastery', '3.20.1');
  writePkg(resources, 'zod', '4.6.6');
  writePkg(resources, '@deepseek-ai/dsh-web-app', '0.3.0-rc.4', {
    'presets/standard.patch.yml': standardBody.replace('\n', '\r\n'),
    'presets/chat.patch.yml': chatBody,
  });
  writePkg(resources, '@deepseek-ai/dsh-hmr', '0.3.0-rc.4', {
    'lib/index.js': [
      'class Hmr {',
      '  hasEsmCache() { return true; }',
      '  *loadedUrls() { yield* []; }',
      '  async planReplacement(stale, roots) { return { pending: [] }; }',
      '}',
    ].join('\n'),
  });
  writePkg(resources, '@deepseek-ai/dsh-client-ui-primitives', '0.3.0-rc.4');
  writePkg(resources, '@deepseek-ai/dsh-client-ui-chat', '0.3.0-rc.4');

  const pnpmFile = join(dshHome, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'pnpm', 'bin', 'pnpm.cjs');
  mkdirSync(join(pnpmFile, '..'), { recursive: true });
  writeFileSync(pnpmFile, '// pnpm stub\n');

  const report = await probeDshUpgrade({
    resources,
    dshHome,
    matrixTarget: '0.3.0-rc.3',
    expectedPresets: digests,
    expectedPresetVersion: '0.3.0-rc.3',
  });

  assert.equal(report.installed.dshVersion, '0.3.0-rc.4');
  assert.equal(report.installed.packages['@deepseek-ai/cordis'], '4.2.1');
  assert.equal(report.installed.packages['@deepseek-ai/schemastery'], '3.20.1');
  assert.equal(report.presets.checked, 2);
  assert.deepEqual(report.presets.missing, []);
  assert.deepEqual(report.presets.extra, []);
  assert.equal(report.presets.changed.length, 1);
  assert.equal(report.presets.changed[0].id, 'chat');
  assert.equal(report.presets.changed[0].actual, createHash('sha256').update(chatBody).digest('hex'));
  assert.deepEqual(report.hmr, { version: '0.3.0-rc.4', lines: { hasEsmCache: 2, loadedUrls: 3, planReplacement: 4 } });
  assert.equal(report.upgradeGuide.fromVersion, '0.3.0-rc.3');
  assert.equal(report.upgradeGuide.installedVersion, '0.3.0-rc.4');
  assert.deepEqual(report.upgradeGuide.items, ['chat-tools', 'cua-default']);
  assert.deepEqual(report.upgradeGuide.byVersion, { '0.3.0-rc.3': ['chat-tools', 'cua-default'] });
  assert.deepEqual(report.upgradeGuide.availableVersions, ['0.3.0-rc.3']);
  assert.equal(report.bundledPnpm, pnpmFile);
});

test('upgrade probe surfaces installed-version upgrade guides before matrixTarget is bumped', async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'dsh-upgrade-probe-installed-'));
  t.after(() => temp.remove());
  const resources = join(temp.path, 'resources');
  const dshHome = join(temp.path, 'dsh-home');

  writePkg(resources, '@deepseek-ai/dsh', '0.4.1-alpha.1', {
    'docs/upgrade-guide/v0.4.1-alpha.1/cordis-bail-result/guide.zh.md': '# bail\n',
    'docs/upgrade-guide/v0.4.1-alpha.1/session-modes/guide.zh.md': '# modes\n',
  });
  writePkg(resources, '@deepseek-ai/cordis', '4.3.1-alpha.1');
  writePkg(resources, '@deepseek-ai/schemastery', '3.21.1-alpha.1');
  writePkg(resources, 'zod', '4.6.6');
  writePkg(resources, '@deepseek-ai/dsh-web-app', '0.4.1-alpha.1');
  writePkg(resources, '@deepseek-ai/dsh-hmr', '0.4.1-alpha.1');
  writePkg(resources, '@deepseek-ai/dsh-client-ui-primitives', '0.4.1-alpha.1');
  writePkg(resources, '@deepseek-ai/dsh-client-ui-chat', '0.4.1-alpha.1');

  const report = await probeDshUpgrade({
    resources,
    dshHome,
    matrixTarget: '0.4.0-rc.1',
    expectedPresets: {},
    expectedPresetVersion: '0.4.0-rc.1',
  });

  assert.equal(report.upgradeGuide.fromVersion, '0.4.0-rc.1');
  assert.equal(report.upgradeGuide.installedVersion, '0.4.1-alpha.1');
  assert.deepEqual(report.upgradeGuide.items, ['cordis-bail-result', 'session-modes']);
  assert.deepEqual(report.upgradeGuide.byVersion, { '0.4.1-alpha.1': ['cordis-bail-result', 'session-modes'] });
  assert.deepEqual(report.upgradeGuide.availableVersions, ['0.4.1-alpha.1']);
});
