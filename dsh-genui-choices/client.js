window.__ModuleLoader__.load({
  id: '@local/dsh-genui-choices',
  factory() {
    const ns = 'genui-choices';
    // GenUI 0.18–0.22 sends the action name twice. Match both and the complete relay text.
    const headers = [
      action => `。用户刚刚在界面中触发了动作 "${action}"，请根据组件数据执行相应操作，并用 dsh-ui 输出更新后的界面。 组件数据: `,
      action => `。用户刚刚在面板中触发了动作 "${action}"，请根据组件数据执行相应操作，只输出一个 panel:true 的 dsh-ui 围栏来更新面板，回复文本至多一行 10 字以内的确认（如"已刷新"），不要解释、不要普通围栏。 组件数据: `,
      action => `。用户刚刚在面板中触发了动作 "${action}"，请根据组件数据执行相应操作，只输出一个 panel:true 的 dsh-ui 围栏来更新面板（更新局部内容优先用 patch:true），回复文本至多一行 10 字以内的确认（如"已刷新"），不要解释、不要普通围栏。 组件数据: `,
      action => `. The user just triggered this action "${action}" in the interface. Carry it out using the component data, then reply with an updated dsh-ui fence. Component data: `,
      action => `. The user just triggered this action "${action}" in the panel. Carry it out using the component data and emit a single panel:true dsh-ui fence that updates the panel, with at most a one-line confirmation in the reply (for example "Refreshed"). Do not explain, and do not emit an ordinary fence. Component data: `,
      action => `. The user just triggered this action "${action}" in the panel. Carry it out using the component data and emit a single panel:true dsh-ui fence that updates the panel (prefer patch:true for partial updates), with at most a one-line confirmation in the reply (for example "Refreshed"). Do not explain, and do not emit an ordinary fence. Component data: `,
    ];

    const isLabel = value => typeof value === 'string' && value.trim().length > 0;

    function groupedReply({ type, answers, total, answered }, json, t) {
      if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return;
      const groups = Object.values(answers);
      if (!groups.length || total !== groups.length || answered !== total) return;
      const rows = [];
      for (const group of groups) {
        if (isLabel(group)) rows.push(group);
        else if (Array.isArray(group) && group.length && group.every(isLabel)) rows.push(group.join(t('join')));
        else return;
      }
      // Preserve comments, mixed forms and additional fields verbatim.
      if (JSON.stringify({ type, answers, total, answered }) !== json) return;
      // The wire order need not be question order. Don't assign question numbers.
      return t('grouped', { rows: rows.join('\n• ') });
    }

    function choiceReply(text, t) {
      const start = /^\[genui-action\] (.{1,200}?)(?=。用户刚刚在|\. The user just triggered)/.exec(text);
      if (!start || !start[1].trim()) return;
      const header = headers.map(make => make(start[1])).find(value => text.startsWith(value, start[0].length));
      if (!header) return;
      const json = text.slice(start[0].length + header.length);
      let payload;
      try { payload = JSON.parse(json); } catch { return; }
      if (payload?.type === 'submit') return groupedReply(payload, json, t);
      const { question, selected, mode } = payload ?? {};
      if (typeof question !== 'string' || !Array.isArray(selected)) return;
      if (mode !== 'single' && mode !== 'multi') return;
      if (!selected.length || selected.length > (mode === 'single' ? 1 : 8)) return;
      if (!selected.every(isLabel)) return;
      // Only hide the exact standalone Choices submission, never a user's own additions.
      if (JSON.stringify({ question, selected, mode }) !== json) return;
      return t('reply', { labels: selected.join(t('separator')) });
    }

    return {
      inject: ['uiConversation', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ns, {
          zh: { reply: '我选「{labels}」', separator: '」、「', grouped: '我的选择：\n• {rows}', join: '、' },
          en: { reply: 'I chose “{labels}”', separator: '”, “', grouped: 'My choices:\n• {rows}', join: ', ' },
        }), 'GenUI choices: locale');
        const t = ctx.locale.bind(ns);
        ctx.uiConversation.userText.register({
          id: 'genui.choices', order: 50,
          match(text, from) {
            if (from !== 0 || !text.startsWith('[genui-action] ')) return;
            const display = choiceReply(text, t);
            if (!display) return;
            return { id: 'text', start: 0, end: text.length, data: { text, display } };
          },
        });
      },
    };
  },
});
