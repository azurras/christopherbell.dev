import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

async function loadHomeFeedModule() {
  const previousDocument = globalThis.document;
  globalThis.document = {
    addEventListener() {},
  };
  try {
    return await import('../../main/resources/static/js/home-feed.js');
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
}

async function loadPostModule() {
  const previousDocument = globalThis.document;
  globalThis.document = {
    addEventListener() {},
    getElementById: () => null,
    querySelector: () => null,
  };
  try {
    return await import('../../main/resources/static/js/post.js');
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
  const { syncFeedFilterState } = await loadHomeFeedModule();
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

test('normalizeSearchQuery trims whitespace and clamps to 80 characters', async () => {
  const { normalizeSearchQuery } = await loadHomeFeedModule();
  assert.equal(normalizeSearchQuery('  @alice  '), '@alice');
  assert.equal(normalizeSearchQuery(''), '');
  assert.equal(normalizeSearchQuery(null), '');
  assert.equal(normalizeSearchQuery('a'.repeat(120)).length, 80);
});

test('buildVoidSearchUrl sets and removes ?q= while preserving unrelated parameters and hash', async () => {
  const { buildVoidSearchUrl } = await loadHomeFeedModule();
  assert.equal(
    buildVoidSearchUrl('http://127.0.0.1:8081/void?tab=1#top', '  hello #void '),
    '/void?tab=1&q=hello+%23void#top',
  );
  assert.equal(
    buildVoidSearchUrl('http://127.0.0.1:8081/void?tab=1&q=old#top', '   '),
    '/void?tab=1#top',
  );
});

test('formatStreamStatus and formatThreadStreamStatus expose live, reconnecting, and offline states', async () => {
  const { formatStreamStatus } = await loadHomeFeedModule();
  const { formatThreadStreamStatus } = await loadPostModule();

  for (const formatter of [formatStreamStatus, formatThreadStreamStatus]) {
    assert.deepEqual(formatter('connected'), { visible: true, label: 'Live', tone: 'live' });
    assert.deepEqual(formatter('reconnecting'), { visible: true, label: 'Reconnecting', tone: 'reconnecting' });
    assert.deepEqual(formatter('offline'), { visible: true, label: 'Offline', tone: 'offline' });
    assert.deepEqual(formatter('evicted'), { visible: true, label: 'Offline', tone: 'offline' });
    assert.deepEqual(formatter('unavailable'), { visible: true, label: 'Offline', tone: 'offline' });
    assert.deepEqual(formatter('closed'), { visible: false, label: '', tone: 'idle' });
    assert.deepEqual(formatter('connecting'), { visible: false, label: '', tone: 'idle' });
  }
});

test('Void templates, scripts, and discovery stylesheet satisfy accessibility and Quiet theme contracts', async () => {
  const [voidHtml, postHtml, postJs, homeFeedJs, discoveryCss] = await Promise.all([
    readFile(new URL('../../main/resources/templates/void/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../../main/resources/templates/post.html', import.meta.url), 'utf8'),
    readFile(new URL('../../main/resources/static/js/post.js', import.meta.url), 'utf8'),
    readFile(new URL('../../main/resources/static/js/home-feed.js', import.meta.url), 'utf8'),
    readFile(new URL('../../main/resources/static/css/void-discovery.css', import.meta.url), 'utf8'),
  ]);

  assert.match(voidHtml, /id="voidSearchInput"[^>]*aria-label="Search posts and people"/);
  assert.match(voidHtml, /id="voidSearchClear"[^>]*type="button"/);
  assert.match(voidHtml, /id="voidDiscoveryRail"/);
  assert.match(postHtml, /id="threadStatus"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.doesNotMatch(postJs, /home-feed\.js/);
  assert.match(postJs, /onStateChange:\s*handleStreamState/);
  assert.match(homeFeedJs, /link\.textContent\s*=\s*`@\$\{person\.username\}`/);
  assert.match(homeFeedJs, /link\.textContent\s*=\s*`#\$\{topic\.display \|\| topic\.canonical\}`/);

  const legacyDiscoveryColors = /#4fd1c5|#0f766e|#81e6d9|rgba\(79,\s*209,\s*197|#f3f4f6|#a1a8b3|#262c36|#161a20|#374151|#1e232b|#fbbf24|#f9fafb/i;
  assert.doesNotMatch(discoveryCss, legacyDiscoveryColors, 'void-discovery.css must not keep legacy teal or hardcoded dark fallbacks');
});
