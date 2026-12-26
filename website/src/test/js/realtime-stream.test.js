import assert from 'node:assert/strict';
import test from 'node:test';

import { connectEventStream, nextReconnectDelayMs } from '../../main/resources/static/js/lib/sse.js';

globalThis.document ??= { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] };
const {
  applyPostStreamEvent,
  formatNewPostsLabel,
  nextPendingBannerCount,
} = await import('../../main/resources/static/js/home-feed.js');
const {
  applyConversationArchivedEvent,
  applyIncomingMessageEvent,
} = await import('../../main/resources/static/js/messages.js');

class FakeEventSource {
  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.listeners = new Map();
    this.closed = false;
    FakeEventSource.instances.push(this);
  }

  addEventListener(name, handler) {
    const existing = this.listeners.get(name) || [];
    existing.push(handler);
    this.listeners.set(name, existing);
  }

  emit(name, payload) {
    for (const handler of this.listeners.get(name) || []) {
      handler(payload);
    }
  }

  close() {
    this.closed = true;
  }
}
FakeEventSource.instances = [];

test('nextReconnectDelayMs backs off exponentially and caps at 30 seconds', () => {
  assert.equal(nextReconnectDelayMs(0), 1000);
  assert.equal(nextReconnectDelayMs(1), 2000);
  assert.equal(nextReconnectDelayMs(2), 4000);
  assert.equal(nextReconnectDelayMs(5), 30000);
  assert.equal(nextReconnectDelayMs(99), 30000);
});

test('connectEventStream parses JSON, ignores malformed payloads, reconnects, and closes cleanly', () => {
  FakeEventSource.instances = [];
  const states = [];
  const received = [];
  const scheduled = [];
  const windowListeners = new Map();
  const fakeWindow = {
    addEventListener: (name, fn) => windowListeners.set(name, fn),
    removeEventListener: (name) => windowListeners.delete(name),
  };

  const handle = connectEventStream('/api/posts/2026-07-29/stream', {
    events: { 'post-created': (data) => received.push(data) },
    onStateChange: (state) => states.push(state),
    EventSourceImpl: FakeEventSource,
    windowRef: fakeWindow,
    setTimer: (fn, ms) => {
      scheduled.push({ fn, ms });
      return scheduled.length;
    },
    clearTimer: () => {},
  });

  const first = FakeEventSource.instances[0];
  first.emit('open');
  first.emit('post-created', { data: JSON.stringify({ postId: 'p1' }) });
  first.emit('post-created', { data: '{not-valid-json' });
  assert.deepEqual(received, [{ postId: 'p1' }]);

  first.emit('error');
  assert.equal(first.closed, true);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].ms, 1000);

  scheduled[0].fn();
  assert.equal(FakeEventSource.instances.length, 2);

  handle.close();
  assert.equal(FakeEventSource.instances[1].closed, true);
  assert.equal(windowListeners.has('pagehide'), false);
  assert.ok(states.includes('connected'));
  assert.ok(states.includes('reconnecting'));
  assert.equal(states.at(-1), 'closed');
});

test('connectEventStream closes cleanly without reconnecting on stream-evicted', () => {
  FakeEventSource.instances = [];
  const states = [];
  const scheduled = [];
  const windowListeners = new Map();
  const fakeWindow = {
    addEventListener: (name, fn) => windowListeners.set(name, fn),
    removeEventListener: (name) => windowListeners.delete(name),
  };

  connectEventStream('/api/notifications/2026-07-29/stream', {
    onStateChange: (state) => states.push(state),
    EventSourceImpl: FakeEventSource,
    windowRef: fakeWindow,
    setTimer: (fn, ms) => {
      scheduled.push({ fn, ms });
      return scheduled.length;
    },
    clearTimer: () => {},
  });

  const first = FakeEventSource.instances[0];
  first.emit('open');
  first.emit('stream-evicted', { data: JSON.stringify({ type: 'stream-evicted' }) });
  first.emit('error');

  assert.equal(first.closed, true);
  assert.equal(scheduled.length, 0);
  assert.equal(windowListeners.has('pagehide'), false);
  assert.equal(states.at(-1), 'evicted');
});

test('applyPostStreamEvent handles prepend, optimistic replacement, banner, update, like, and delete', () => {
  const existing = [{
    id: 'optimistic-1',
    accountId: 'a1',
    text: 'hello',
    likesCount: 0,
    liked: true,
    optimistic: true,
  }, {
    id: 'p0',
    accountId: 'a2',
    rootId: 'p0',
    text: 'older',
    likesCount: 2,
    liked: true,
  }];

  const replaced = applyPostStreamEvent(existing, {
    type: 'post-created',
    post: { id: 'p1', accountId: 'a1', rootId: 'p1', text: 'hello', createdOn: '2026-12-25T12:00:00Z' },
  }, { filter: 'all', sort: 'newest', isNearTop: true, currentUserId: 'a1' });
  assert.equal(replaced.items.length, 2);
  assert.equal(replaced.items[0].id, 'p1');
  assert.equal(replaced.showBanner, false);
  assert.equal(replaced.latestTs, '2026-12-25T12:00:00Z');

  const banner = applyPostStreamEvent(replaced.items, {
    type: 'post-created',
    post: { id: 'p2', accountId: 'a3', rootId: 'p2', text: 'from afar' },
  }, { filter: 'all', sort: 'newest', isNearTop: false, currentUserId: 'a1' });
  assert.equal(banner.showBanner, true);
  assert.equal(banner.items.length, 2);

  const liked = applyPostStreamEvent(replaced.items, {
    type: 'post-liked',
    postId: 'p0',
    likesCount: 9,
  });
  assert.equal(liked.items[1].likesCount, 9);
  assert.equal(liked.items[1].liked, true);

  const edited = applyPostStreamEvent(liked.items, {
    type: 'post-updated',
    postId: 'p0',
    text: 'edited older',
  });
  assert.equal(edited.items[1].text, 'edited older');
  assert.equal(edited.items[1].liked, true);

  const deleted = applyPostStreamEvent(edited.items, {
    type: 'post-deleted',
    postId: 'p0',
    rootId: 'p0',
  });
  assert.deepEqual(deleted.items.map(item => item.id), ['p1']);
});

test('applyIncomingMessageEvent and applyConversationArchivedEvent keep threads and unread counts accurate', () => {
  const seenIds = new Set();
  const baseConversations = [
    { accountId: 'b-id', username: 'bob', latestText: 'prev', unreadCount: 0 },
  ];

  const active = applyIncomingMessageEvent({
    conversations: baseConversations,
    threadItems: [],
    activeUsername: 'bob',
    seenIds,
  }, {
    type: 'message-received',
    conversationWith: 'bob',
    message: { id: 'm1', text: 'hi active', mine: false, createdOn: '2026-12-25T12:00:00Z' },
  });
  assert.equal(active.activeMatch, true);
  assert.equal(active.duplicate, false);
  assert.equal(active.threadItems.length, 1);
  assert.equal(active.conversations[0].unreadCount, 0);

  const bg = applyIncomingMessageEvent({
    conversations: active.conversations,
    threadItems: active.threadItems,
    activeUsername: 'bob',
    seenIds,
  }, {
    type: 'message-received',
    conversationWith: 'carol',
    message: { id: 'm2', senderAccountId: 'c-id', text: 'ping', mine: false, createdOn: '2026-12-25T12:01:00Z' },
  });
  assert.equal(bg.activeMatch, false);
  assert.equal(bg.conversations[0].username, 'carol');
  assert.equal(bg.conversations[0].unreadCount, 1);

  const duplicateBg = applyIncomingMessageEvent({
    conversations: bg.conversations,
    threadItems: bg.threadItems,
    activeUsername: 'bob',
    seenIds,
  }, {
    type: 'message-received',
    conversationWith: 'carol',
    message: { id: 'm2', senderAccountId: 'c-id', text: 'ping', mine: false },
  });
  assert.equal(duplicateBg.duplicate, true);
  assert.equal(duplicateBg.conversations[0].unreadCount, 1);

  const archived = applyConversationArchivedEvent({
    conversations: duplicateBg.conversations,
    threadItems: duplicateBg.threadItems,
    activeUsername: 'bob',
  }, {
    type: 'conversation-archived',
    conversationWith: 'bob',
    otherAccountId: 'b-id',
  });
  assert.equal(archived.clearedActive, true);
  assert.deepEqual(archived.threadItems, []);
  assert.deepEqual(archived.conversations.map(item => item.username), ['carol']);
});

test('formatNewPostsLabel and nextPendingBannerCount track off-screen SSE post counts', () => {
  assert.equal(formatNewPostsLabel(0), 'New posts');
  assert.equal(formatNewPostsLabel(1), '1 new post');
  assert.equal(formatNewPostsLabel(4), '4 new posts');
  assert.equal(nextPendingBannerCount(0, { showBanner: true }), 1);
  assert.equal(nextPendingBannerCount(1, { showBanner: true }), 2);
  assert.equal(nextPendingBannerCount(2, { showBanner: false }), 2);
});
