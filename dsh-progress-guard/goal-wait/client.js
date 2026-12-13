window.__ModuleLoader__.load({
  id: '@local/dsh-goal-wait',
  factory(require) {
    const { createElement, useSyncExternalStore } = require('react');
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
      if (turn.status !== 'closed' || turn.end?.data.reason.kind !== 'completed') return '';
      const assistant = turn.steps.at(-1)?.data.get('assistant-step');
      if (assistant?.status !== 'settled' || !assistant.finalNode) return '';
      const calls = assistant.blocks.filter(block => block.kind === 'tool-call');
      if (!calls.length || calls.some(call => call.name !== 'wait_goal')) return '';
      return assistant.blocks.filter(block => block.kind === 'text').map(block => block.text).join('\n').trim();
    }

    // Only a Chat node receives the effective disclosure state, including
    // manual overrides, interleaved input and the deferred latest exchange.
    function WaitReply({ node, turnProcess, usePresentation }) {
      const finalOnly = usePresentation(policy => policy.foldCompletedTurns && policy.foldedReplies === 'final');
      if (!finalOnly || turnProcess?.open !== false || turnProcess.spec.answerAnchorSeq !== null) return null;
      return createElement('p', { 'data-chat-final-response': true, style }, node.data.text);
    }

    return {
      inject: ['slots', 'locale', 'uiConversation'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(namespace, {
          zh: { waiting: '等待人工操作' },
          en: { waiting: 'Human action needed' },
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
            const text = waitingReply(location.turn);
            if (!text) return null;
            return { key, id, kind, target: 'chat', location, anchorSeq: state,
              groupTree: 'turn', visibility: 'visible', data: { text } };
          },
        });
        ctx.slots.inject(nodeSlot, () => ctx.slots.register({ name: nodeSlot, key: kind }, WaitReply));

        function WaitNotice({ turn, useProjection }) {
          const notice = useProjection('localGoalWait');
          useSyncExternalStore(subscribeLocale, localeSnapshot, localeSnapshot);
          if (notice?.turn !== turn.turn) return null;
          return createElement('p', { 'data-dsh-goal-wait-action': turn.turn, style },
            createElement('strong', null, t('waiting')),
            notice.action.trim() === waitingReply(turn) ? null : `　${notice.action}`);
        }

        ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, id: '@local/dsh-goal-wait' }, WaitNotice));
      },
    };
  },
});
