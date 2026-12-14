window.__ModuleLoader__.load({
  id: '@local/dsh-goal-wait',
  factory(require) {
    const { createElement, useState, useSyncExternalStore } = require('react');
    const { DisclosureRow, IconChevronDownOutlineRegular, StateDot, Tag } = require('@deepseek-ai/dsh-client-ui-primitives/client');
    const namespace = 'local-goal-wait';
    const slot = 'conversation.chat.turnTail';
    const nodeSlot = 'conversation.chat.node';
    const kind = 'local-goal-wait-reply';
    const style = {
      margin: '0 0 8px',
      color: 'var(--dsw-alias-label-primary)',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
    };

    function waitingReply(turn) {
      if (turn.status !== 'closed' || turn.end?.data.reason.kind !== 'completed') return;
      const assistant = turn.steps.at(-1)?.data.get('assistant-step');
      if (assistant?.status !== 'settled' || !assistant.finalNode) return;
      const calls = assistant.blocks.filter(block => block.kind === 'tool-call');
      if (!calls.length || calls.some(call => call.name !== 'wait_goal')) return;
      const blocks = assistant.blocks.filter(block => block.kind === 'text');
      if (!blocks.some(block => block.text.trim())) return;
      return { status: 'settled', turn: assistant.turn, step: assistant.step, blocks,
        finalNode: { ...assistant.finalNode, blocks } };
    }

    const replyText = reply => reply?.blocks.map(block => block.text).join('\n').trim() ?? '';

    // Only match direct requests at a sentence boundary. A reported or
    // negated quote must not hide the actual action. Preserve phrase spacing.
    function quotedReply(text) {
      const prefix = /(?:^|[。！？.!?\n])\s*(?:\*\*)?(?:请?(?:在这里|在此)?(?:回复|发送)|(?:please )?(?:reply(?: with)?|send))\s*[:：]?\s*/iu.exec(text);
      if (!prefix) return;
      const rest = text.slice(prefix.index + prefix[0].length);
      const quote = /^(?:\*\*)?(?:“([^”\n]+)”|「([^」\n]+)」|"([^"\n]+)"|`([^`\n]+)`)(?:\*\*)?/u.exec(rest);
      if (!quote) return;
      return { phrase: quote.slice(1).find(Boolean), start: prefix.index, suffix: rest.slice(quote[0].length).trim() };
    }

    return {
      inject: ['slots', 'locale', 'uiConversation'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(namespace, {
          zh: { waiting: '等待人工操作', details: '操作说明' },
          en: { waiting: 'Human action needed', details: 'Instructions' },
        }), 'goal-wait: locale');
        const t = ctx.locale.bind(namespace);
        const localeSnapshot = ctx.locale.getSnapshot.bind(ctx.locale);
        const subscribeLocale = ctx.locale.subscribe.bind(ctx.locale);
        ctx.uiConversation.events.register({
          kind, target: 'chat',
          match: { 'turn/end': event => event.data.reason.kind === 'completed'
            ? { id: String(event.data.turn), role: 'start' } : null },
          start: (_context, match) => match.event.seq,
          update: context => context.state,
          buildViewNode({ start, state, id, key }) {
            const location = start?.location;
            if (location?.kind !== 'turn' && location?.kind !== 'step') return null;
            const data = waitingReply(location.turn);
            if (!data) return null;
            return { key, id, kind, target: 'chat', location, anchorSeq: state,
              groupTree: 'turn', visibility: 'visible', data };
          },
        });

        // Reuse Chat's elected renderer with its own file and locale bindings.
        // Only text blocks reach it, so no reasoning or image slots are needed.
        const subscribeNode = listener => ctx.slots.subscribe(nodeSlot, listener);
        const getAssistant = () => ctx.slots.entriesOfSlot(nodeSlot).find(entry => entry.options.key === 'assistant-step');
        function FoldedReply(props) {
          const entry = useSyncExternalStore(subscribeNode, getAssistant, getAssistant);
          useSyncExternalStore(subscribeLocale, localeSnapshot, localeSnapshot);
          if (!entry) return createElement('p', { style }, replyText(props.node.data));
          return createElement(entry.component, {
            ...props, ...entry.inject?.(props.sessionId),
            t: ctx.locale.bind(entry.locale), groupPart: 'response',
            node: { ...props.node, kind: 'assistant-step' },
          });
        }

        function WaitReply(props) {
          const finalOnly = props.usePresentation(policy => policy.foldCompletedTurns && policy.foldedReplies === 'final');
          if (!finalOnly || props.turnProcess?.open !== false || props.turnProcess.spec.answerAnchorSeq !== null) return null;
          return createElement('div', { 'data-chat-final-response': true }, createElement(FoldedReply, props));
        }
        ctx.slots.inject(nodeSlot, () => ctx.slots.register({ name: nodeSlot, key: kind }, WaitReply));

        function Instructions({ label, action }) {
          const [open, setOpen] = useState(false);
          return createElement(DisclosureRow, {
            title: t('details'), icon: createElement(IconChevronDownOutlineRegular, { 'aria-hidden': true }),
            open, expandable: true, expandOnRowClick: true, previewChevron: false,
            collapsedContent: label, keepContentWhenOpen: true, onToggle: () => setOpen(value => !value),
          }, createElement('div', null, action));
        }

        function WaitNotice({ turn, useProjection }) {
          const notice = useProjection('localGoalWait');
          useSyncExternalStore(subscribeLocale, localeSnapshot, localeSnapshot);
          if (notice?.turn !== turn.turn) return null;
          const props = { 'data-dsh-goal-wait-action': turn.turn, role: 'status', style };
          const label = createElement(Tag, { tone: 'warning' },
            createElement(StateDot, { state: 'warning', size: 6 }), '\u00a0', createElement('span', null, t('waiting')));
          const noticeRow = text => createElement('div', props, label, text && `　${text}`);
          const reply = replyText(waitingReply(turn));
          const action = notice.action.trim();
          if (reply === action || reply.split('\n').some(line => line.trim() === action)) {
            return noticeRow();
          }
          const request = quotedReply(action);
          if (request?.start === 0 && quotedReply(reply)?.phrase === request.phrase) {
            // Split only at a clause boundary. Keep prerequisites intact.
            const suffix = request.suffix.replace(/^即可(?:继续)?(?=[。！]|$)/u, '');
            if (suffix && !/^[，,。.:：]/u.test(suffix)) return noticeRow(action);
            const scope = suffix.replace(/^[，,。.:：]\s*/u, '');
            if (scope && !reply.includes(scope)) return noticeRow(scope);
            return createElement('div', props, createElement(Instructions, { key: turn.turn, label, action }));
          }
          return noticeRow(action);
        }

        ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, id: '@local/dsh-goal-wait' }, WaitNotice));
      },
    };
  },
});
