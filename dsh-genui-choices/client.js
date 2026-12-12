window.__ModuleLoader__.load({
  id: '@local/dsh-genui-choices',
  factory() {
    const ns = 'genui-choices';
    // GenUI 0.18 sends the action name twice. Match both and the complete relay text.
    const headers = [
      action => `。用户刚刚在界面中触发了动作 "${action}"，请根据组件数据执行相应操作，并用 dsh-ui 输出更新后的界面。 组件数据: `,
      action => `。用户刚刚在面板中触发了动作 "${action}"，请根据组件数据执行相应操作，只输出一个 panel:true 的 dsh-ui 围栏来更新面板，回复文本至多一行 10 字以内的确认（如"已刷新"），不要解释、不要普通围栏。 组件数据: `,
      action => `. The user just triggered this action "${action}" in the interface. Carry it out using the component data, then reply with an updated dsh-ui fence. Component data: `,
      action => `. The user just triggered this action "${action}" in the panel. Carry it out using the component data and emit a single panel:true dsh-ui fence that updates the panel, with at most a one-line confirmation in the reply (for example "Refreshed"). Do not explain, and do not emit an ordinary fence. Component data: `,
    ];

    function choices(text) {
      const start = /^\[genui-action\] (.{1,200}?)(?=。用户刚刚在|\. The user just triggered)/.exec(text);
      if (!start || !start[1].trim()) return;
      const header = headers.map(make => make(start[1])).find(value => text.startsWith(value, start[0].length));
      if (!header) return;
      const json = text.slice(start[0].length + header.length);
      let payload;
      try { payload = JSON.parse(json); } catch { return; }
      const { question, selected, mode } = payload ?? {};
      if (typeof question !== 'string' || !Array.isArray(selected)) return;
      if (mode !== 'single' && mode !== 'multi') return;
      if (!selected.length || selected.length > (mode === 'single' ? 1 : 8)) return;
      if (!selected.every(label => typeof label === 'string' && label.trim())) return;
      // Only hide the exact standalone Choices submission, never a user's own additions.
      if (JSON.stringify({ question, selected, mode }) !== json) return;
      return selected;
    }

    return {
      inject: ['uiConversation', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ns, {
          zh: { reply: '我选「{labels}」', separator: '」、「' },
          en: { reply: 'I chose “{labels}”', separator: '”, “' },
        }), 'GenUI choices: locale');
        const t = ctx.locale.bind(ns);
        ctx.uiConversation.userText.register({
          id: 'genui.choices', order: 50,
          match(text, from) {
            if (from !== 0 || !text.startsWith('[genui-action] ')) return;
            const labels = choices(text);
            if (!labels) return;
            const display = t('reply', { labels: labels.join(t('separator')) });
            return { id: 'text', start: 0, end: text.length, data: { text, display } };
          },
        });
      },
    };
  },
});
