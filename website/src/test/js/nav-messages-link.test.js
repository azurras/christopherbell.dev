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
  topLevelNavItems,
  toolsMenuItems
} = await import('../../main/resources/static/js/components/nav.js');

test('navigation access defaults closed and derives every capability from one account snapshot', () => {
  assert.deepEqual(accountNavigationAccess(null), {
    isAdmin: false,
    hasMusicRead: false,
    hasSharedFolderRead: false,
  });
  assert.deepEqual(accountNavigationAccess({ role: 'ADMIN', permissions: [] }), {
    isAdmin: true,
    hasMusicRead: true,
    hasSharedFolderRead: true,
  });
  assert.deepEqual(accountNavigationAccess({
    role: 'USER', permissions: ['MUSIC_WRITE', 'SHARED_FOLDER_READ'],
  }), {
    isAdmin: false,
    hasMusicRead: true,
    hasSharedFolderRead: true,
  });
});

test('messages nav link sends signed-out users to login and back to messages', () => {
  assert.equal(messagesNavHref(false), '/login?redirect=%2Fmessages');
});

test('messages nav link sends signed-in users directly to messages', () => {
  assert.equal(messagesNavHref(true), '/messages');
});

test('Tools excludes removed tools and handoff offer', () => {
  for (const options of [{}, { hasSharedFolderRead: true, sharedFolderEnabled: true }, { isAdmin: true }]) {
    const items = toolsMenuItems(options);
    for (const removed of ['/software-handoff-kit', '/site-monitor', '/vin-decoder', '/zip-coordinates']) {
      assert.equal(items.some((item) => item.href === removed), false, removed);
    }
  }
});

test('Tools keeps public entries and Shared Folder effective-read gating', () => {
  assert.equal(toolsMenuItems().some((item) => item.href === '/shared'), false);
  assert.deepEqual(
    toolsMenuItems({ hasSharedFolderRead: true, sharedFolderEnabled: true }).map((item) => item.label),
    ['Raising Canes Box Index', 'Shared Folder', 'Survive', "What's For Lunch"]
  );
});

test('Tools gates moved destinations and sorts every visible item alphabetically', () => {
  assert.equal(toolsMenuItems().some((item) => item.href === '/music'), false);
  assert.deepEqual(
    toolsMenuItems({ hasMusicRead: true, musicEnabled: true }).map((item) => item.label),
    ['Music', 'Raising Canes Box Index', 'Survive', "What's For Lunch"]
  );
  assert.deepEqual(
    toolsMenuItems({ isAdmin: true, hasSharedFolderRead: true, sharedFolderEnabled: true, musicEnabled: true }).map((item) => item.label),
    ['Back Office', 'Music', 'Raising Canes Box Index', 'Shared Folder', 'Survive', "What's For Lunch"]
  );
});

test('void nav uses Void as the primary Void link', () => {
  assert.deepEqual(
    topLevelNavItems(true).find((item) => item.href === '/void'),
    { href: '/void', label: 'Void' }
  );
});

test('Explore is public and owns Explore and topic route highlighting', () => {
  assert.deepEqual(
    topLevelNavItems(false).find((item) => item.href === '/void/explore'),
    { href: '/void/explore', label: 'Explore' }
  );
  assert.equal(isActiveNavHref('/void/explore', '/void/explore'), true);
  assert.equal(isActiveNavHref('/void/explore', '/void/topic/music'), true);
  assert.equal(isActiveNavHref('/void', '/void/topic/music'), false);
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

test('disk-backed navigation stays hidden even with administrator permissions', () => {
  const tools = toolsMenuItems({ isAdmin: true, hasMusicRead: true, hasSharedFolderRead: true });
  assert.equal(tools.some(({ href }) => ['/music', '/shared'].includes(href)), false);
  assert.equal(tools.some(({ href }) => href === '/back-office'), true);
});
