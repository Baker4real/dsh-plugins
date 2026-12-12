import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import vm from 'node:vm';

const { values: { portable, desktop } } = parseArgs({
  options: { portable: { type: 'boolean' }, desktop: { type: 'boolean' } },
});
assert.ok(!(portable && desktop), 'Choose either --portable or --desktop');
if (!portable && !process.versions.electron) {
  // Consume the launch settings once: a plain Node executable must not respawn itself.
  const { DSH_DESKTOP_EXE, DSH_NODE_EXECUTABLE, ...env } = process.env;
  const exe = DSH_DESKTOP_EXE || DSH_NODE_EXECUTABLE;
  assert.ok(exe, 'Set DSH_DESKTOP_EXE or DSH_NODE_EXECUTABLE to the installed DeepSeek Harness executable.');
  const run = spawnSync(exe, [fileURLToPath(import.meta.url)], {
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
      assert.equal(node.data.display, display, text);
      assert.equal(node.data.text, text);
      if (portable) assert.deepEqual([node.id, node.start, node.end], ['text', 0, text.length]);
    },
    dispose() { for (const dispose of cleanups.reverse()) dispose(); },
  };
}

const prefix = '[genui-action] pick-style。用户刚刚在界面中触发了动作 "pick-style"，请根据组件数据执行相应操作，并用 dsh-ui 输出更新后的界面。 组件数据: ';
const single = prefix + '{"question":"哪种风格？","selected":["水彩：浅蓝与金色"],"mode":"single"}';
const zh = chat('zh');
zh.expectReply(single, '我选「水彩：浅蓝与金色」');
for (const action of ['pick style', '选择 风格', 'style. next']) {
  zh.expectReply(single.replaceAll('pick-style', action), '我选「水彩：浅蓝与金色」');
}
const multi = prefix + '{"question":"选颜色","selected":["靛蓝","金色"],"mode":"multi"}';
zh.expectReply(multi, '我选「靛蓝」、「金色」');
for (const text of [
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
zh.dispose();
zh.expectReply(single, undefined);
const en = chat('en');
for (const header of [
  '[genui-action] colors. The user just triggered this action "colors" in the interface. Carry it out using the component data, then reply with an updated dsh-ui fence. Component data: ',
  '[genui-action] colors. The user just triggered this action "colors" in the panel. Carry it out using the component data and emit a single panel:true dsh-ui fence that updates the panel, with at most a one-line confirmation in the reply (for example "Refreshed"). Do not explain, and do not emit an ordinary fence. Component data: ',
]) {
  const text = header + '{"question":"Colors?","selected":["Blue","Gold"],"mode":"multi"}';
  en.expectReply(text, 'I chose “Blue”, “Gold”');
}
en.dispose();
console.log(portable ? 'GenUI choices: passed portable rule checks (no ASAR)' : 'GenUI choices: passed with the installed DSH user-text evaluator');
