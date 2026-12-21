import assert from 'node:assert/strict';
import test from 'node:test';

const {
  browserNotificationsToShow,
  notificationPreferencePayload,
  mergeNotificationPages,
  unreadNotificationCount,
  notificationSettingsMarkup,
  notificationTargetUrl,
  notificationText,
  notificationTitle,
  recentNotifications
} = await import('../../main/resources/static/js/lib/notifications.js');

test('notification pages append without duplicating an existing id', () => {
  const current = [{ id: 'n2', read: false }, { id: 'n1', read: true }];
  const next = [{ id: 'n1', read: true }, { id: 'n0', read: false }];

  assert.deepEqual(mergeNotificationPages(current, next).map(item => item.id), ['n2', 'n1', 'n0']);
});

test('unread notification count reflects locally marked pages', () => {
  assert.equal(unreadNotificationCount([
    { id: 'n2', read: false },
    { id: 'n1', read: true },
    { id: 'n0', read: false }
  ]), 2);
});

test('notification titles describe like and comment activity', () => {
  assert.equal(
    notificationTitle({ notificationType: 'LIKE', actorUsername: 'reader' }),
    '@reader liked your post'
  );
  assert.equal(
    notificationTitle({ notificationType: 'COMMENT', actorUsername: 'reader' }),
    '@reader commented on your post'
  );
});

test('notification text uses the post, message, or WFL payload', () => {
  assert.equal(notificationText({ notificationType: 'LIKE', postText: 'post text' }), 'post text');
  assert.equal(notificationText({ notificationType: 'MESSAGE', messageText: 'hello' }), 'hello');
  assert.equal(
    notificationText({ notificationType: 'WFL_SESSION', whatsForLunchSessionText: 'vote now' }),
    'vote now'
  );
});

test('notification target routes users to the right detail page', () => {
  assert.equal(notificationTargetUrl({ notificationType: 'MESSAGE', actorUsername: 'friend' }), '/messages?with=friend');
  assert.equal(notificationTargetUrl({ notificationType: 'WFL_SESSION', whatsForLunchSessionId: 'session-1' }), '/wfl?session=session-1');
  assert.equal(notificationTargetUrl({ notificationType: 'LIKE', postId: 'post-1' }), '/p/post-1');
  assert.equal(notificationTargetUrl({ notificationType: 'COMMENT', postId: 'reply-1' }), '/p/reply-1');
});

test('recent notifications caps the nav dropdown at three items', () => {
  const notifications = [
    { id: '1' },
    { id: '2' },
    { id: '3' },
    { id: '4' }
  ];

  assert.deepEqual(recentNotifications(notifications).map(notification => notification.id), ['1', '2', '3']);
});

test('browser notification selection skips read, seen, and missing-id notifications', () => {
  const notifications = [
    { id: 'new-unread', read: false },
    { id: 'seen-unread', read: false },
    { id: 'read', read: true },
    { read: false }
  ];

  assert.deepEqual(
    browserNotificationsToShow(notifications, new Set(['seen-unread'])).map(notification => notification.id),
    ['new-unread']
  );
});

test('browser notification selection respects disabled categories', () => {
  const notifications = [
    { id: 'like', read: false, notificationType: 'LIKE' },
    { id: 'comment', read: false, notificationType: 'COMMENT' },
    { id: 'message', read: false, notificationType: 'MESSAGE' }
  ];

  assert.deepEqual(
    browserNotificationsToShow(notifications, new Set(), {
      likes: false,
      comments: true,
      messages: false
    }).map(notification => notification.id),
    ['comment']
  );
});

test('notificationSettingsMarkup renders all category toggles', () => {
  const markup = notificationSettingsMarkup({
    mentions: true,
    likes: false,
    comments: true,
    messages: true,
    wflSessions: false
  });

  assert.match(markup, /data-notification-setting="mentions"/);
  assert.match(markup, /data-notification-setting="likes"/);
  assert.match(markup, /data-notification-setting="comments"/);
  assert.match(markup, /data-notification-setting="messages"/);
  assert.match(markup, /data-notification-setting="wflSessions"/);
  assert.match(markup, /checked/);
});

test('notificationPreferencePayload reads checkbox settings from a form root', () => {
  const root = {
    querySelector(selector) {
      const key = selector.match(/\[data-notification-setting="([^"]+)"\]/)?.[1];
      return {
        mentions: { checked: false },
        likes: { checked: true },
        comments: { checked: false },
        messages: { checked: true },
        wflSessions: { checked: false }
      }[key] || null;
    }
  };

  assert.deepEqual(notificationPreferencePayload(root), {
    mentions: false,
    likes: true,
    comments: false,
    messages: true,
    wflSessions: false
  });
});

test('the first notification request never sends the DOM ready event as a cursor', async t => {
  let onReady;
  const requests = [];
  const previousDocument = globalThis.document;
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  globalThis.document = {
    cookie: 'CBELL_AUTH_STATE=signed-in',
    getElementById: id => id === 'notificationsPage' ? {} : null,
    addEventListener: (event, listener) => {
      if (event === 'DOMContentLoaded') onReady = listener;
    },
  };
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return Response.json({ payload: { items: [] } });
  });
  await import('../../main/resources/static/js/notifications.js');
  await onReady(new Event('DOMContentLoaded'));
  assert.deepEqual(requests, ['/api/notifications/2026-07-26?size=25']);
});
