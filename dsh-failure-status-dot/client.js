window.__ModuleLoader__.load({
  id: '@local/dsh-failure-status-dot',
  factory(require) {
    const React = require('react');
    // POLICY: generated from the same pure functions used by the Host and tests.
    const initialState = () => false;

function foldOutcome(state, event) {
  if (event.type === 'turn/start') return false;
  if (event.type === 'turn/end') return event.data.reason.kind === 'error';
  return state;
}

function stoppedFailure(list, sessionId) {
  return list.projectionsBySession[sessionId]?.values.failureStatusDot === true
    && list.byId[sessionId]?.running === false;
}

function unreadCompletion(statuses, sessionId) {
  const status = statuses.get(sessionId);
  return status?.completionUnread === true
    && status.running !== true
    && status.pendingInteraction === undefined;
}

function rowStyles(sessionId) {
  const id = sessionId.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  return `[data-row-key="session:${id}"] > span:first-child {
    --dsw-alias-state-success-primary: var(--dsw-alias-state-error-primary);
  }`;
}


    function FailureDotStyle({ sessionId, useSessions, useSessionStatus }) {
      const failed = useSessions(list => stoppedFailure(list, sessionId));
      const unread = useSessionStatus(statuses => unreadCompletion(statuses, sessionId));
      const visible = failed && unread;
      return React.useMemo(() => visible ? React.createElement('style', {
        'data-dsh-failure-dot': sessionId,
      }, rowStyles(sessionId)) : null, [visible, sessionId]);
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
          name: 'sidebar.session.row.trailing',
          id: 'failure-status-dot',
          order: 100,
        }, FailureDotStyle));
      },
    };
  },
});
