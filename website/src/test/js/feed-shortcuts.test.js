import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveShortcutAction,
  shouldIgnoreShortcutEvent,
} from '../../main/resources/static/js/lib/feed-shortcuts.js';

const emptyDoc = { getElementById: () => null };
const openPaletteDoc = { getElementById: (id) => (id === 'commandPaletteModal' ? {} : null) };
const plainTarget = { tagName: 'DIV', closest: () => null };

test('shouldIgnoreShortcutEvent allows plain feed keys when unfocused', () => {
  assert.equal(shouldIgnoreShortcutEvent({ key: 'j', target: { tagName: 'DIV' } }, emptyDoc), false);
  assert.equal(shouldIgnoreShortcutEvent({ key: '/', target: { tagName: 'BODY' } }, emptyDoc), false);
  assert.equal(shouldIgnoreShortcutEvent({ key: 's', target: { tagName: 'BODY' } }, emptyDoc), false);
  assert.equal(shouldIgnoreShortcutEvent({ key: '?', target: { tagName: 'BODY' } }, emptyDoc), false);
});

test('shouldIgnoreShortcutEvent ignores inputs, modifiers, contenteditable, and open palette', () => {
  assert.equal(shouldIgnoreShortcutEvent({ key: 'j', target: { tagName: 'TEXTAREA' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 's', target: { tagName: 'INPUT' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'b', target: { tagName: 'INPUT' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'n', target: { tagName: 'SELECT' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'l', target: { tagName: 'DIV', isContentEditable: true } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: '/', target: { tagName: 'INPUT' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'k', ctrlKey: true, target: { tagName: 'BODY' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'j', metaKey: true, target: { tagName: 'BODY' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'j', altKey: true, target: { tagName: 'BODY' } }, emptyDoc), true);
  assert.equal(shouldIgnoreShortcutEvent({ key: 'j', target: { tagName: 'BODY' } }, openPaletteDoc), true);
});

test('resolveShortcutAction maps all Void navigation, action, search, and modal keys', () => {
  const cases = [
    ['j', 'select-next'],
    ['k', 'select-prev'],
    ['l', 'like'],
    ['s', 'bookmark'],
    ['b', 'bookmark'],
    ['r', 'reply'],
    ['/', 'focus-search'],
    ['n', 'focus-composer'],
    ['?', 'toggle-modal'],
  ];

  for (const [key, expected] of cases) {
    assert.equal(
      resolveShortcutAction({ key, target: plainTarget }, { doc: emptyDoc }),
      expected,
      `expected key "${key}" to map to "${expected}"`,
    );
  }
});

test('resolveShortcutAction guards Enter for selected non-interactive targets only', () => {
  assert.equal(
    resolveShortcutAction({ key: 'Enter', target: plainTarget }, { hasSelection: false, doc: emptyDoc }),
    null,
  );
  assert.equal(
    resolveShortcutAction({ key: 'Enter', target: plainTarget }, { hasSelection: true, doc: emptyDoc }),
    'open-thread',
  );
  assert.equal(
    resolveShortcutAction(
      { key: 'Enter', target: { tagName: 'BUTTON', closest: () => null } },
      { hasSelection: true, doc: emptyDoc },
    ),
    null,
  );
  assert.equal(
    resolveShortcutAction(
      { key: 'Enter', target: { tagName: 'A', closest: () => null } },
      { hasSelection: true, doc: emptyDoc },
    ),
    null,
  );
  assert.equal(
    resolveShortcutAction(
      { key: 'Enter', target: { tagName: 'SPAN', closest: () => ({ tagName: 'A' }) } },
      { hasSelection: true, doc: emptyDoc },
    ),
    null,
  );
});

test('resolveShortcutAction prioritizes Escape for modal, then search, then selection', () => {
  assert.equal(
    resolveShortcutAction(
      { key: 'Escape', target: plainTarget },
      { modalOpen: true, hasActiveSearch: true, hasSelection: true, doc: emptyDoc },
    ),
    'close-modal',
  );
  assert.equal(
    resolveShortcutAction(
      { key: 'Escape', target: plainTarget },
      { modalOpen: false, hasActiveSearch: true, hasSelection: true, doc: emptyDoc },
    ),
    'clear-search',
  );
  assert.equal(
    resolveShortcutAction(
      { key: 'Escape', target: plainTarget },
      { modalOpen: false, hasActiveSearch: false, hasSelection: true, doc: emptyDoc },
    ),
    'clear-selection',
  );
  assert.equal(
    resolveShortcutAction(
      { key: 'Escape', target: plainTarget },
      { modalOpen: false, hasActiveSearch: false, hasSelection: false, doc: emptyDoc },
    ),
    null,
  );
  assert.equal(
    resolveShortcutAction(
      { key: 'j', target: plainTarget },
      { modalOpen: true, doc: emptyDoc },
    ),
    null,
  );
});
