import assert from 'node:assert/strict';
import test from 'node:test';
import { createFakeDocument } from './support/fake-dom.js';

const {
  browserNotificationsToShow,
  notificationPreferenceEntries,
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

test('notificationPreferenceEntries returns fresh category pairs', () => {
  const entries = notificationPreferenceEntries();
  assert.deepEqual(entries, [
    ['mentions', 'Mentions'],
    ['likes', 'Likes'],
    ['comments', 'Comments'],
    ['messages', 'Messages'],
    ['wflSessions', 'WFL sessions'],
  ]);
  entries[0][1] = 'Mutated';
  assert.equal(notificationPreferenceEntries()[0][1], 'Mentions');
});

function installTestDom(t) {
  const { documentRoot } = createFakeDocument();
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  globalThis.document = documentRoot;
  globalThis.window = {
    location: { origin: 'http://127.0.0.1:8081', href: '' },
    addEventListener() {},
    removeEventListener() {},
  };
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  return { documentRoot, windowRef: globalThis.window };
}

test('buildNotificationItemElement renders XSS payloads as literal text without innerHTML', async t => {
  installTestDom(t);
  const { buildNotificationItemElement } = await import('../../main/resources/static/js/notifications.js');
  const payloads = [
    {
      id: '" onclick="alert(1)',
      notificationType: 'MENTION',
      actorUsername: '<script>alert(1)</script>',
      postText: '<img src=x onerror=alert(1)>',
      postId: '../admin" onmouseover="alert(1)',
      read: false,
      createdOn: '2026-12-29T12:00:00Z',
    },
    {
      id: 'n-msg',
      notificationType: 'MESSAGE',
      actorUsername: 'javascript:alert(1)',
      messageText: '"><svg onload=alert(1)>',
      read: true,
      createdOn: '2026-12-29T12:05:00Z',
    },
    {
      id: 'n-wfl',
      notificationType: 'WFL_SESSION',
      actorUsername: 'host',
      whatsForLunchSessionText: '<b>invite</b>',
      whatsForLunchSessionId: '//evil.example/steal',
      read: false,
      createdOn: '2026-12-29T12:10:00Z',
    },
  ];

  const activated = [];
  const elements = payloads.map(item => buildNotificationItemElement(item, id => activated.push(id)));

  assert.equal(elements[0].tagName, 'BUTTON');
  assert.equal(elements[0].type, 'button');
  assert.equal(elements[0].className, 'notification-center-item unread');
  assert.equal(elements[0].dataset.notificationId, '" onclick="alert(1)');
  assert.equal(elements[0].dataset.targetUrl, '/p/..%2Fadmin%22%20onmouseover%3D%22alert(1)');
  assert.equal(elements[0].children[0].className, 'notification-center-state');
  assert.equal(elements[0].children[0].textContent, 'Unread');
  assert.equal(elements[0].children[1].className, 'notification-center-copy');
  assert.equal(elements[0].children[1].children[0].tagName, 'STRONG');
  assert.equal(elements[0].children[1].children[0].textContent, '@<script>alert(1)</script> mentioned you');
  assert.equal(elements[0].children[1].children[1].tagName, 'SPAN');
  assert.equal(elements[0].children[1].children[1].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(elements[0].children[2].tagName, 'TIME');
  assert.equal(elements[0].querySelector('script'), null);
  assert.equal(elements[0].querySelector('img'), null);

  assert.equal(elements[1].className, 'notification-center-item');
  assert.equal(elements[1].children[0].textContent, 'Read');
  assert.equal(elements[1].dataset.targetUrl, '/messages?with=javascript%3Aalert(1)');
  assert.equal(elements[1].children[1].children[1].textContent, '"><svg onload=alert(1)>');
  assert.equal(elements[1].querySelector('svg'), null);

  assert.equal(elements[2].dataset.targetUrl, '/wfl?session=%2F%2Fevil.example%2Fsteal');
  assert.equal(elements[2].children[1].children[1].textContent, '<b>invite</b>');
  assert.equal(elements[2].querySelector('b'), null);

  elements[0].click();
  elements[1].click();
  assert.deepEqual(activated, ['" onclick="alert(1)', 'n-msg']);
});

test('safeNotificationTarget validates local paths and ignores unknown or unsafe targets', async t => {
  installTestDom(t);
  const { safeNotificationTarget } = await import('../../main/resources/static/js/notifications.js');
  const notifications = [
    { id: 'n-post', notificationType: 'LIKE', postId: 'abc-123' },
    { id: 'n-msg', notificationType: 'MESSAGE', actorUsername: 'alice' },
    { id: 'n-wfl', notificationType: 'WFL_SESSION', whatsForLunchSessionId: 's-1' },
    { id: 'n-empty', notificationType: 'MENTION' },
  ];

  assert.equal(safeNotificationTarget(notifications, 'n-post'), '/p/abc-123');
  assert.equal(safeNotificationTarget(notifications, 'n-msg'), '/messages?with=alice');
  assert.equal(safeNotificationTarget(notifications, 'n-wfl'), '/wfl?session=s-1');
  assert.equal(safeNotificationTarget(notifications, 'n-empty'), '/notifications');
  assert.equal(safeNotificationTarget(notifications, 'missing'), '/notifications');
  assert.equal(safeNotificationTarget(notifications, 'javascript:alert(1)'), '/notifications');
  assert.equal(safeNotificationTarget(notifications, '//evil.example'), '/notifications');
});

test('buildNotificationSettingsElements builds checkboxes with safe DOM APIs', async t => {
  installTestDom(t);
  const { buildNotificationSettingsElements } = await import('../../main/resources/static/js/notifications.js');
  let changes = 0;
  const labels = buildNotificationSettingsElements({
    mentions: true,
    likes: false,
    comments: true,
    messages: true,
    wflSessions: false,
  }, () => {
    changes += 1;
  });

  assert.equal(labels.length, 5);
  assert.equal(labels[0].className, 'notification-setting-toggle');
  assert.equal(labels[0].children[0].textContent, 'Mentions');
  assert.equal(labels[0].children[1].dataset.notificationSetting, 'mentions');
  assert.equal(labels[0].children[1].checked, true);
  assert.equal(labels[1].children[1].dataset.notificationSetting, 'likes');
  assert.equal(labels[1].children[1].checked, false);
  assert.equal(labels[4].children[1].dataset.notificationSetting, 'wflSessions');
  assert.equal(labels[4].children[1].checked, false);

  labels[1].children[1].dispatch('change');
  assert.equal(changes, 1);
});

test('clicking a rendered notification navigates from in-memory state instead of mutated DOM attribute', async t => {
  const { documentRoot, windowRef } = installTestDom(t);
  let onReady;
  const listEl = documentRoot.createElement('div');
  listEl.setAttribute('id', 'notificationsList');
  listEl.classList = { toggle() {}, remove() {}, add() {} };
  const pageEl = documentRoot.createElement('section');
  pageEl.setAttribute('id', 'notificationsPage');
  const settingsEl = documentRoot.createElement('div');
  settingsEl.setAttribute('id', 'notificationSettingsForm');
  documentRoot.body.appendChild(pageEl);
  documentRoot.body.appendChild(settingsEl);
  documentRoot.body.appendChild(listEl);
  documentRoot.cookie = 'CBELL_AUTH_STATE=signed-in; XSRF-TOKEN=tok';
  const origAdd = documentRoot.addEventListener.bind(documentRoot);
  documentRoot.addEventListener = (type, listener) => {
    if (type === 'DOMContentLoaded') onReady = listener;
    else origAdd(type, listener);
  };
  documentRoot.dispatchEvent = () => {};

  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    requests.push({ url, method: init.method || 'GET' });
    if (url.includes('/preferences')) {
      return Response.json({ payload: { mentions: true, likes: true, comments: true, messages: true, wflSessions: true } });
    }
    if (url.includes('/read')) {
      return Response.json({ payload: { read: true } });
    }
    return Response.json({
      payload: {
        items: [{
          id: 'n-safe-1',
          notificationType: 'LIKE',
          actorUsername: '<img src=x onerror=alert(1)>',
          postText: '<script>evil()</script>',
          postId: 'post-42',
          read: false,
          createdOn: '2026-12-29T12:00:00Z',
        }],
        nextCursor: null,
      },
    });
  });

  await import(`../../main/resources/static/js/notifications.js?case=${Date.now()}`);
  await onReady(new Event('DOMContentLoaded'));
  // Wait for Promise.all microtasks inside loadNotifications.
  await new Promise(resolve => setImmediate(resolve));

  const button = listEl.children[0];
  assert.equal(button.tagName, 'BUTTON');
  // Tamper with the DOM attribute to prove navigation ignores DOM data-target-url.
  button.setAttribute('data-target-url', 'javascript:alert(1)');
  button.click();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(windowRef.location.href, '/p/post-42');
  assert.ok(requests.some(req => req.method === 'POST' && req.url.includes('/n-safe-1/read')));
});

test('empty notification list renders empty state with zero innerHTML', async t => {
  const { documentRoot } = installTestDom(t);
  let onReady;
  const listEl = documentRoot.createElement('div');
  listEl.setAttribute('id', 'notificationsList');
  const pageEl = documentRoot.createElement('section');
  pageEl.setAttribute('id', 'notificationsPage');
  documentRoot.body.appendChild(pageEl);
  documentRoot.body.appendChild(listEl);
  documentRoot.cookie = 'CBELL_AUTH_STATE=signed-in';
  documentRoot.addEventListener = (type, listener) => {
    if (type === 'DOMContentLoaded') onReady = listener;
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ payload: { items: [] } }));

  await import(`../../main/resources/static/js/notifications.js?empty=${Date.now()}`);
  await onReady(new Event('DOMContentLoaded'));
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(listEl.children.length, 1);
  assert.equal(listEl.children[0].className, 'feed-empty-state notifications-empty-state');
  assert.equal(listEl.children[0].children[0].textContent, 'No notifications yet');
});
