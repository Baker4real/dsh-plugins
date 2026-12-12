window.__ModuleLoader__.load({
  id: '@local/dsh-failure-status-dot',
  factory(require) {
    const React = require('react');
    // POLICY: generated from the same pure functions used by the Host and tests.
    /* @policy */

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
