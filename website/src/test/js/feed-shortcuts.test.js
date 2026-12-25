import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldIgnoreShortcutEvent } from '../../main/resources/static/js/lib/feed-shortcuts.js';

const emptyDoc = { getElementById: () => null };
const openPaletteDoc = { getElementById: (id) => (id === 'commandPaletteModal' ? {} : null) };

test('shouldIgnoreShortcutEvent allows plain feed keys when unfocused', () => {
  assert.equal(shouldIgnoreShortcutEvent({ key: 'j', target: { tagName: 'DIV' } }, emptyDoc), false);
  assert.equal(shouldIgnoreShortcutEvent({ key: '?', target: { tagName: 'BODY' } }, emptyDoc), false);
});

test('shouldIgnoreShortcutEvent ignores inputs, modifiers, contenteditable, and open palette', () => {
  assert.equal(shouldIgnoreShortcutEvent({ key: 'j', target: { tagName: 'TEXTAREA' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'b', target: { tagName: 'INPUT' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'n', target: { tagName: 'SELECT' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'l', target: { tagName: 'DIV', isContentEditable: true } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'k', ctrlKey: true, target: { tagName: 'BODY' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'j', metaKey: true, target: { tagName: 'BODY' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'j', altKey: true, target: { tagName: 'BODY' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'j', target: { tagName: 'BODY' } }, openPaletteDoc), true);
});
