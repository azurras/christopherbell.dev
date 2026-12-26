import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterProfilePosts,
  formatJoinedDate,
  formatWebsiteLabel,
  nextSavedStateAfterBookmarkChange,
  normalizeSafeWebsiteUrl,
  profileInitials,
} from '../../main/resources/static/js/lib/profile-view.js';

test('formatJoinedDate formats valid UTC ISO timestamps as Mon YYYY', () => {
  assert.equal(formatJoinedDate('2026-03-14T18:30:00.000Z'), 'Mar 2026');
  assert.equal(formatJoinedDate(''), '');
  assert.equal(formatJoinedDate('not-a-date'), '');
});

test('normalizeSafeWebsiteUrl allows http/https and rejects unsafe schemes or userinfo', () => {
  assert.equal(normalizeSafeWebsiteUrl('https://example.com/path'), 'https://example.com/path');
  assert.equal(normalizeSafeWebsiteUrl('http://sub.example.org'), 'http://sub.example.org/');
  assert.equal(normalizeSafeWebsiteUrl('   '), null);
  assert.equal(normalizeSafeWebsiteUrl('javascript:alert(1)'), null);
  assert.equal(normalizeSafeWebsiteUrl('data:text/html,<h1>hi</h1>'), null);
  assert.equal(normalizeSafeWebsiteUrl('https://user:pass@example.com'), null);
});

test('formatWebsiteLabel strips protocol and trailing slash', () => {
  assert.equal(formatWebsiteLabel('https://example.com/'), 'example.com');
  assert.equal(formatWebsiteLabel('https://example.com/notes/'), 'example.com/notes');
  assert.equal(formatWebsiteLabel('javascript:alert(1)'), '');
});

test('filterProfilePosts splits root posts and replies cleanly', () => {
  const sample = [
    { id: '1', parentId: null, level: 0 },
    { id: '2', parentId: '1', level: 1 },
    { id: '3', parentId: null, level: 2 },
  ];
  assert.deepEqual(filterProfilePosts(sample, 'posts').map(item => item.id), ['1']);
  assert.deepEqual(filterProfilePosts(sample, 'replies').map(item => item.id), ['2', '3']);
});

test('profileInitials prefers full name and falls back to username or ?', () => {
  assert.equal(profileInitials({ firstName: 'Chris', lastName: 'Bell', username: 'cb' }), 'CB');
  assert.equal(profileInitials({ username: 'alice' }), 'A');
  assert.equal(profileInitials({}), '?');
});

test('nextSavedStateAfterBookmarkChange preserves pagination and triggers reload when page 1 empties', () => {
  assert.deepEqual(
    nextSavedStateAfterBookmarkChange({
      items: [{ id: 'p1' }],
      nextCursor: 'p1',
      postId: 'p1',
      saved: false,
    }),
    { items: [], nextCursor: null, shouldReload: true },
  );
  assert.deepEqual(
    nextSavedStateAfterBookmarkChange({
      items: [{ id: 'p1' }, { id: 'p2' }],
      nextCursor: 'p2',
      postId: 'p2',
      saved: false,
    }),
    { items: [{ id: 'p1' }], nextCursor: 'p1', shouldReload: false },
  );
  assert.deepEqual(
    nextSavedStateAfterBookmarkChange({
      items: [{ id: 'p1' }],
      nextCursor: null,
      postId: 'p1',
      saved: false,
    }),
    { items: [], nextCursor: null, shouldReload: false },
  );
  assert.deepEqual(
    nextSavedStateAfterBookmarkChange({
      items: [{ id: 'p1' }],
      nextCursor: 'p1',
      postId: 'p2',
      saved: true,
    }),
    { items: null, nextCursor: null, shouldReload: false },
  );
});
