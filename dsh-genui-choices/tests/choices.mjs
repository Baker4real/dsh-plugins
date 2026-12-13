import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import vm from 'node:vm';

const { values: { portable, desktop, submission, templates } } = parseArgs({
  options: { portable: { type: 'boolean' }, desktop: { type: 'boolean' }, submission: { type: 'string' }, templates: { type: 'string' } },
});
assert.ok(!(portable && desktop), 'Choose either --portable or --desktop');
if (!portable && !process.versions.electron) {
  // Consume the launch settings once: a plain Node executable must not respawn itself.
  const { DSH_DESKTOP_EXE, DSH_NODE_EXECUTABLE, ...env } = process.env;
  const exe = DSH_DESKTOP_EXE || DSH_NODE_EXECUTABLE;
  assert.ok(exe, 'Set DSH_DESKTOP_EXE or DSH_NODE_EXECUTABLE to the installed DeepSeek Harness executable.');
  const run = spawnSync(exe, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', timeout: 20000, windowsHide: true,
  });
  if (run.error) throw run.error;
  process.exit(run.status ?? 1);
}

// The installed document reconciles all rules and checks the original UTF-16 ranges.
async function installed(file) {
  const resources = process.env.DSH_DESKTOP_RESOURCES || join(dirname(process.execPath), 'resources');
  const dir = join(resources, 'app.asar/dsh/node_modules/@deepseek-ai/dsh-client-ui-conversation/src/client');
  const code = stripTypeScriptTypes(readFileSync(join(dir, file), 'utf8'), { mode: 'transform' });
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}
const { UserTextDocument } = portable ? {} : await installed('conversation/user-text-document.ts');
const { collapseWhitespaceRule } = portable ? {} : await installed('user-text/whitespace-rules.ts');
let plugin;
vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
  window: { __ModuleLoader__: { load(entry) { plugin = entry.factory(); } } },
});

function chat(language) {
  const rules = portable ? [] : [collapseWhitespaceRule];
  const cleanups = [];
  let messages;
  plugin.apply({
    effect(start) { cleanups.push(start()); },
    locale: {
      register(_, dictionaries) { messages = dictionaries[language]; return () => { messages = undefined; }; },
      bind() { return (key, params) => messages[key].replace(/\{(\w+)\}/g, (_, name) => params[name]); },
    },
    uiConversation: { userText: { register(rule) {
      rules.push(rule);
      cleanups.push(() => rules.splice(rules.indexOf(rule), 1));
    } } },
  });
  const document = portable ? undefined : new UserTextDocument();
  return {
    expectReply(text, display) {
      // A portable miss means the rule abstains; only Desktop produces a fallback text node.
      const node = portable ? rules[0]?.match(text, 0) : document.evaluate({ text, facts: {} }, rules.slice())[0];
      if (portable && display === undefined) return assert.equal(node, undefined, text);
      assert.ok(node, 'Submission did not match the choice display rule');
      assert.equal(node.data.display, display, text);
      assert.equal(node.data.text, text);
      if (portable) assert.deepEqual([node.id, node.start, node.end], ['text', 0, text.length]);
    },
    dispose() { for (const dispose of cleanups.reverse()) dispose(); },
  };
}

if (templates) {
  const packets = JSON.parse(templates);
  assert.equal(packets.length, 4);
  for (const { lang, single, grouped } of packets) {
    const target = chat(lang);
    target.expectReply(single, lang === 'zh' ? '我选「A」' : 'I chose “A”');
    target.expectReply(grouped, lang === 'zh' ? '我的选择：\n• A\n• B' : 'My choices:\n• A\n• B');
    target.expectReply(grouped + ' extra', undefined);
    target.dispose();
  }
}
const prefix = '[genui-action] pick-style。用户刚刚在界面中触发了动作 "pick-style"，请根据组件数据执行相应操作，并用 dsh-ui 输出更新后的界面。 组件数据: ';
const single = prefix + '{"question":"哪种风格？","selected":["水彩：浅蓝与金色"],"mode":"single"}';
const zh = chat('zh');
if (submission !== undefined) {
  // This synthetic packet comes from the patched SubmitNode, not the fixtures below.
  zh.expectReply(submission, '我的选择：\n• A\n• B');
  zh.expectReply(submission + '.补充说明', undefined);
}
zh.expectReply(single, '我选「水彩：浅蓝与金色」');
for (const action of ['pick style', '选择 风格', 'style. next']) {
  zh.expectReply(single.replaceAll('pick-style', action), '我选「水彩：浅蓝与金色」');
}
const multi = prefix + '{"question":"选颜色","selected":["靛蓝","金色"],"mode":"multi"}';
zh.expectReply(multi, '我选「靛蓝」、「金色」');
const grouped = prefix + '{"type":"submit","answers":{"theme":"浅色","layout":"两栏布局"},"total":2,"answered":2}';
zh.expectReply(grouped, '我的选择：\n• 浅色\n• 两栏布局');
const mixed = grouped.replace('"浅色"', '["浅色","深色"]');
zh.expectReply(mixed, '我的选择：\n• 浅色、深色\n• 两栏布局');
for (const text of [
  grouped + '.补充说明', '引用：' + grouped, mixed + '\n备注',
  grouped.replace('"total":2', '"fields":{"note":"加一行"},"total":2'),
  grouped.replace('"answered":2', '"answered":1'), grouped.replace('"total":2', '"total":1'),
  grouped.replace('"浅色"', '[]'), grouped.replace('"浅色"', '["蓝色",false]'),
  grouped.replace('"浅色"', '" "'), grouped.replace('"submit"', '"submit-reset"'),
  prefix + '{"type":"submit","answers":{},"total":0,"answered":0}',
  prefix + '{"type":"submit","answers":["A"],"total":1,"answered":1}',
  '普通回复', '引用：' + single, single + ' 这段看不懂', single + '\n补充说明',
  single.replace('"pick-style"', '"other"'), prefix + '{', prefix + 'null',
  single.replaceAll('pick-style', ' '), single.replaceAll('pick-style', 'a'.repeat(201)),
  prefix + '{"answers":{"color":"金色"}}', multi.replace('multi', 'single'),
  single.replace('single', 'other'), single.replace('["水彩：浅蓝与金色"]', '[]'),
  single.replace('["水彩：浅蓝与金色"]', '[false]'), single.replace('水彩：浅蓝与金色', ' '),
  single.replace('"mode":', '"note":"保留备注","mode":'),
]) {
  zh.expectReply(text, undefined);
}
const zhPanel = '[genui-action] pick-style。用户刚刚在面板中触发了动作 "pick-style"，请根据组件数据执行相应操作，只输出一个 panel:true 的 dsh-ui 围栏来更新面板，回复文本至多一行 10 字以内的确认（如"已刷新"），不要解释、不要普通围栏。 组件数据: ';
zh.expectReply(single.replace(prefix, zhPanel), '我选「水彩：浅蓝与金色」');
zh.expectReply(grouped.replace(prefix, zhPanel), '我的选择：\n• 浅色\n• 两栏布局');
zh.dispose();
zh.expectReply(single, undefined);
zh.expectReply(grouped, undefined);
const en = chat('en');
for (const header of [
  '[genui-action] colors. The user just triggered this action "colors" in the interface. Carry it out using the component data, then reply with an updated dsh-ui fence. Component data: ',
  '[genui-action] colors. The user just triggered this action "colors" in the panel. Carry it out using the component data and emit a single panel:true dsh-ui fence that updates the panel, with at most a one-line confirmation in the reply (for example "Refreshed"). Do not explain, and do not emit an ordinary fence. Component data: ',
]) {
  const text = header + '{"question":"Colors?","selected":["Blue","Gold"],"mode":"multi"}';
  en.expectReply(text, 'I chose “Blue”, “Gold”');
  en.expectReply(header + '{"type":"submit","answers":{"palette":["Blue","Gold"],"size":"Large"},"total":2,"answered":2}',
    'My choices:\n• Blue, Gold\n• Large');
}
en.dispose();
console.log(portable ? 'GenUI choices: passed portable rule checks (no ASAR)' : 'GenUI choices: passed with the installed DSH user-text evaluator');
