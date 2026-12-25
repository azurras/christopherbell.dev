import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.document ??= {
  addEventListener() {},
  getElementById: () => null,
  querySelectorAll: () => [],
};

const { mergeFeedPageItems } = await import('../../main/resources/static/js/home-feed.js');
const { applyNotificationStreamEvent } = await import('../../main/resources/static/js/notifications.js');
const {
  applyConversationReadEvent,
  shouldSendTypingPing,
} = await import('../../main/resources/static/js/messages.js');

test('mergeFeedPageItems dedupes incoming page rows by id', () => {
  const merged = mergeFeedPageItems(
    [{ id: 'p2', text: 'two' }, { id: 'p1', text: 'one' }],
    [{ id: 'p2', text: 'two-dup' }, { id: 'p0', text: 'zero' }],
  );
  assert.deepEqual(merged.map(item => item.id), ['p2', 'p1', 'p0']);
});

test('applyNotificationStreamEvent prepends, dedupes, marks read, and marks all read', () => {
  const created = applyNotificationStreamEvent(
    [{ id: 'n1', read: false }],
    { type: 'notification-created', notification: { id: 'n2', read: false } },
  );
  assert.equal(created.changed, true);
  assert.deepEqual(created.items.map(item => item.id), ['n2', 'n1']);

  const duplicate = applyNotificationStreamEvent(
    created.items,
    { type: 'notification-created', notification: { id: 'n2', read: false } },
  );
  assert.equal(duplicate.changed, false);

  const read = applyNotificationStreamEvent(
    created.items,
    { type: 'notification-read', notificationId: 'n2' },
  );
  assert.equal(read.changed, true);
  assert.equal(read.items[0].read, true);

  const readAll = applyNotificationStreamEvent(read.items, { type: 'notifications-read-all' });
  assert.equal(readAll.changed, true);
  assert.ok(readAll.items.every(item => item.read));
});

test('shouldSendTypingPing throttles typing pings inside the 2.5s window', () => {
  assert.equal(shouldSendTypingPing(0, 1000, 2500), true);
  assert.equal(shouldSendTypingPing(1000, 2000, 2500), false);
  assert.equal(shouldSendTypingPing(1000, 3500, 2500), true);
});

test('applyConversationReadEvent flips matching unread outgoing messages to read', () => {
  const result = applyConversationReadEvent(
    [
      { id: 'm1', mine: true, read: false },
      { id: 'm2', mine: true, read: false },
      { id: 'm3', mine: false, read: true },
    ],
    { type: 'conversation-read', messageIds: ['m1'] },
  );
  assert.equal(result.changed, true);
  assert.equal(result.items[0].read, true);
  assert.equal(result.items[1].read, false);
});
