import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

async function loadSyncFeedFilterState() {
  const previousDocument = globalThis.document;
  globalThis.document = {
    addEventListener() {},
  };
  try {
    const module = await import('../../main/resources/static/js/home-feed.js');
    return module.syncFeedFilterState;
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
}

function makeFilterButton(filter, initiallyActive = false) {
  const classes = new Set(initiallyActive ? ['active'] : []);
  const attributes = new Map();
  return {
    dataset: { filter },
    classList: {
      toggle(name, force) {
        if (force) {
          classes.add(name);
        } else {
          classes.delete(name);
        }
      },
      contains(name) {
        return classes.has(name);
      },
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.get(name);
    },
  };
}

test('syncFeedFilterState sets aria-pressed and active class on load and filter switch', async () => {
  const syncFeedFilterState = await loadSyncFeedFilterState();
  const buttons = [
    makeFilterButton('all', true),
    makeFilterButton('following', false),
    makeFilterButton('saved', false),
  ];

  syncFeedFilterState(buttons, 'all');
  assert.deepEqual(
    buttons.map(button => [button.dataset.filter, button.classList.contains('active'), button.getAttribute('aria-pressed')]),
    [
      ['all', true, 'true'],
      ['following', false, 'false'],
      ['saved', false, 'false'],
    ],
  );

  syncFeedFilterState(buttons, 'saved');
  assert.deepEqual(
    buttons.map(button => [button.dataset.filter, button.classList.contains('active'), button.getAttribute('aria-pressed')]),
    [
      ['all', false, 'false'],
      ['following', false, 'false'],
      ['saved', true, 'true'],
    ],
  );
});

test('home-feed.js calls syncFeedFilterState during init and click handling', async () => {
  const source = await readFile(
    new URL('../../main/resources/static/js/home-feed.js', import.meta.url),
    'utf8',
  );
  const calls = source.match(/syncFeedFilterState\(filterButtons,\s*ACTIVE_FILTER\)/g) ?? [];
  assert.equal(calls.length, 2, 'home-feed.js must sync aria-pressed on load and on click');
});
