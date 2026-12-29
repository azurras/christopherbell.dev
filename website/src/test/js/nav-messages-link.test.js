import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.HTMLElement = class {};
globalThis.customElements = { define() {} };
globalThis.window = {
  location: {
    origin: 'http://localhost:8081',
    pathname: '/',
    search: '',
    hash: ''
  }
};
globalThis.localStorage = {
  getItem() {
    return '';
  },
  setItem() {},
  removeItem() {}
};
globalThis.document = {
  createElement() {
    return {
      textContent: '',
      get innerHTML() {
        return this.textContent;
      }
    };
  },
  addEventListener() {},
  removeEventListener() {}
};

const {
  accountNavigationAccess,
  hideNavPanel,
  isActiveNavHref,
  messagesNavHref,
  profileMenuItems,
  safeNotificationTarget,
  topLevelNavItems,
  toolsMenuItems
} = await import('../../main/resources/static/js/components/nav.js');
const { safeRedirectTarget } = await import('../../main/resources/static/js/lib/util.js');

test('navigation access defaults closed and derives admin state from one account snapshot', () => {
  assert.deepEqual(accountNavigationAccess(null), {
    isAdmin: false,
  });
  assert.deepEqual(accountNavigationAccess({ role: 'ADMIN', permissions: [] }), {
    isAdmin: true,
  });
  assert.deepEqual(accountNavigationAccess({
    role: 'USER', permissions: ['MUSIC_WRITE', 'SHARED_FOLDER_READ'],
  }), {
    isAdmin: false,
  });
});

test('messages nav link sends signed-out users to login and back to messages', () => {
  assert.equal(messagesNavHref(false), '/login?redirect=%2Fmessages');
});

test('messages nav link sends signed-in users directly to messages', () => {
  assert.equal(messagesNavHref(true), '/messages');
});

test('Tools excludes removed tools, disk features, and handoff offer', () => {
  for (const options of [{}, { isAdmin: true }]) {
    const items = toolsMenuItems(options);
    for (const removed of [
      '/software-handoff-kit', '/site-monitor', '/vin-decoder', '/zip-coordinates', '/music', '/shared',
    ]) {
      assert.equal(items.some((item) => item.href === removed), false, removed);
    }
  }
});

test('Tools keeps public entries and sorts every visible item alphabetically', () => {
  assert.deepEqual(
    toolsMenuItems().map((item) => item.label),
    ['Raising Canes Box Index', 'Survive', "What's For Lunch"]
  );
  assert.deepEqual(
    toolsMenuItems({ isAdmin: true }).map((item) => item.label),
    ['Back Office', 'Raising Canes Box Index', 'Survive', "What's For Lunch"]
  );
});

test('guest and signed-in navigation offer Void without a separate Explore link', () => {
  for (const isSignedIn of [false, true]) {
    const items = topLevelNavItems(isSignedIn);
    assert.deepEqual(
      items.filter(item => item.href === '/void'),
      [{ href: '/void', label: 'Void' }]
    );
    assert.equal(items.some(item => item.href === '/void/explore' || item.label === 'Explore'), false);
  }
});

test('Void highlights the feed, posts and topics only', () => {
  assert.equal(isActiveNavHref('/void', '/void'), true);
  assert.equal(isActiveNavHref('/void', '/p/123'), true);
  assert.equal(isActiveNavHref('/void', '/void/topic/music'), true);
  assert.equal(isActiveNavHref('/void', '/void/login'), false);
  assert.equal(isActiveNavHref('/void', '/void/topics'), false);
});

test('moved destinations no longer appear in the top-level or profile menus', () => {
  assert.equal(topLevelNavItems(false).some((item) => item.href === '/music'), false);
  assert.equal(topLevelNavItems(true).some((item) => item.href === '/music'), false);
  assert.deepEqual(profileMenuItems(), [{ href: '/profile', label: 'Profile' }]);
});

test('tools menu includes What’s For Lunch instead of top-level WFL', () => {
  assert.deepEqual(
    toolsMenuItems().find((item) => item.href === '/wfl'),
    { href: '/wfl', label: "What's For Lunch" }
  );
  assert.equal(topLevelNavItems(true).some((item) => item.href === '/wfl'), false);
});

test('messages route highlights Messages instead of Feed', () => {
  assert.equal(isActiveNavHref('/messages', '/messages'), true);
  assert.equal(isActiveNavHref('/void', '/messages'), false);
});

test('tools routes only highlight their matching dropdown item', () => {
  assert.equal(isActiveNavHref('/wfl', '/wfl'), true);
  assert.equal(isActiveNavHref('/canes-box-tracker', '/wfl'), false);
  assert.equal(isActiveNavHref('/survive', '/wfl'), false);
});

test('hideNavPanel closes a nav panel and resets the trigger state', () => {
  const classes = new Set(['show']);
  const panel = {
    classList: {
      add(className) {
        classes.add(className);
      },
      remove(className) {
        classes.delete(className);
      },
      contains(className) {
        return classes.has(className);
      }
    }
  };
  const triggerAttributes = {};
  const trigger = {
    setAttribute(name, value) {
      triggerAttributes[name] = value;
    }
  };

  hideNavPanel(panel, trigger, 'show');

  assert.equal(classes.has('show'), false);
  assert.equal(triggerAttributes['aria-expanded'], 'false');
});

test('safeRedirectTarget allows same-origin relative paths and rejects unsafe targets', () => {
  assert.equal(safeRedirectTarget('/wfl?session=abc', '/notifications'), '/wfl?session=abc');
  assert.equal(safeRedirectTarget('/p/123', '/notifications'), '/p/123');
  assert.equal(safeRedirectTarget('javascript:alert(1)', '/notifications'), '/notifications');
  assert.equal(safeRedirectTarget('//evil.example', '/notifications'), '/notifications');
  assert.equal(safeRedirectTarget('https://evil.example', '/notifications'), '/notifications');
  assert.equal(safeRedirectTarget('/\\evil.example', '/notifications'), '/notifications');
});

test('safeNotificationTarget resolves only from known in-memory notifications', () => {
  const notifications = [
    { id: 'n-1', notificationType: 'WFL_SESSION', whatsForLunchSessionId: 'abc' },
    { id: 'n-2', notificationType: 'MENTION', postId: '123' },
  ];
  assert.equal(safeNotificationTarget(notifications, 'n-1'), '/wfl?session=abc');
  assert.equal(safeNotificationTarget(notifications, 'n-2'), '/p/123');
  assert.equal(safeNotificationTarget(notifications, 'missing'), '/notifications');
  assert.equal(safeNotificationTarget(notifications, 'javascript:alert(1)'), '/notifications');
});
