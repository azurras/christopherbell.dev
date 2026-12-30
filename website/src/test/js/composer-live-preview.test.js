import assert from 'node:assert/strict';
import test from 'node:test';
import { API } from '../../main/resources/static/js/lib/api.js';
import { initComposer } from '../../main/resources/static/js/lib/composer.js';

function createClassList(initialClasses = []) {
  const classes = new Set(initialClasses);
  return {
    add: name => classes.add(name),
    remove: name => classes.delete(name),
    contains: name => classes.has(name),
    toggle(name, force) {
      if (force === undefined) {
        if (classes.has(name)) {
          classes.delete(name);
          return false;
        }
        classes.add(name);
        return true;
      }
      if (force) {
        classes.add(name);
      } else {
        classes.delete(name);
      }
      return Boolean(force);
    },
  };
}

function createFakeNode(initialClasses = []) {
  const listeners = new Map();
  return {
    value: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    classList: createClassList(initialClasses),
    previewImages: [],
    setAttribute() {},
    replaceChildren() {},
    remove() {},
    querySelectorAll(selector) {
      return selector === '.post-link-preview-image img' ? this.previewImages : [];
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      listeners.get(type)?.delete(handler);
    },
    dispatch(type, properties = {}) {
      const event = {
        type,
        target: this,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...properties,
      };
      for (const handler of [...(listeners.get(type) ?? [])]) {
        handler(event);
      }
      return event;
    },
  };
}

function createFixture() {
  const elements = new Map([
    ['#composer', createFakeNode()],
    ['#composerPrompt', createFakeNode(['d-none'])],
    ['#postText', createFakeNode()],
    ['#charCount', createFakeNode()],
    ['#postBtn', createFakeNode()],
    ['#homeAlert', createFakeNode(['d-none'])],
    ['#composerPreview', createFakeNode()],
  ]);
  const selectors = {
    composer: '#composer',
    prompt: '#composerPrompt',
    textarea: '#postText',
    counter: '#charCount',
    button: '#postBtn',
    alert: '#homeAlert',
    preview: '#composerPreview',
  };
  return {
    selectors,
    textarea: elements.get('#postText'),
    alert: elements.get('#homeAlert'),
    preview: elements.get('#composerPreview'),
    documentStub: {
      querySelector: selector => elements.get(selector) ?? null,
      createElement: () => createFakeNode(),
      addEventListener() {},
      removeEventListener() {},
    },
  };
}

async function withDocument(documentStub, run) {
  const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: documentStub,
  });
  try {
    return await run();
  } finally {
    if (previousDescriptor) {
      Object.defineProperty(globalThis, 'document', previousDescriptor);
    } else {
      delete globalThis.document;
    }
  }
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('API exposes versioned Void link preview endpoint', () => {
  assert.equal(API.posts.linkPreview, '/api/posts/2026-07-29/link-preview');
});

test('initComposer debounces live previews, skips rich-embed and over-limit drafts, and wires fallback listeners', async () => {
  const fixture = createFixture();
  const card = { classList: createClassList(['post-link-preview']) };
  const imageWrap = { classList: createClassList(['post-link-preview-image']), hidden: false };
  const imageListeners = [];
  fixture.preview.previewImages = [{
    addEventListener(type, handler) {
      if (type === 'error') {
        imageListeners.push(handler);
      }
    },
    closest(selector) {
      if (selector === '.post-link-preview-image') {
        return imageWrap;
      }
      if (selector === '.post-link-preview') {
        return card;
      }
      return null;
    },
  }];

  const calls = [];
  await withDocument(fixture.documentStub, async () => {
    const composer = initComposer({
      selectors: fixture.selectors,
      isLoggedIn: () => true,
      onSubmit: async () => {},
      linkPreviewDebounceMs: 25,
      fetchLinkPreviews: async (text) => {
        calls.push(text);
        return [{
          url: 'https://example.com/story',
          domain: 'example.com',
          title: 'Story Title',
          description: 'Story summary',
          imageUrl: 'https://example.com/story.jpg',
        }];
      },
    });

    // Rich-embed-only URL never calls endpoint.
    fixture.textarea.value = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    fixture.textarea.dispatch('input');
    await delay(50);
    assert.deepEqual(calls, []);

    // Over-limit draft never calls endpoint.
    fixture.textarea.value = `https://example.com/story ${'x'.repeat(270)}`;
    fixture.textarea.dispatch('input');
    await delay(50);
    assert.deepEqual(calls, []);

    // Rapid edits coalesce into one debounced call.
    fixture.textarea.value = 'See https://example.com/st';
    fixture.textarea.dispatch('input');
    fixture.textarea.value = 'See https://example.com/story';
    fixture.textarea.dispatch('input');
    await delay(60);

    assert.deepEqual(calls, ['https://example.com/story']);
    assert.match(fixture.preview.innerHTML, /class="post-link-previews"/);
    assert.match(fixture.preview.innerHTML, /Story Title/);
    assert.match(fixture.preview.innerHTML, /referrerpolicy="no-referrer"/);
    assert.ok(imageListeners.length >= 1);

    imageListeners.at(-1)();
    assert.equal(imageWrap.hidden, true);
    assert.equal(imageWrap.classList.contains('d-none'), true);
    assert.equal(card.classList.contains('post-link-preview-no-image'), true);

    composer.destroy();
  });
});

test('initComposer aborts superseded requests and ignores stale out-of-order responses', async () => {
  const fixture = createFixture();
  const requests = [];

  await withDocument(fixture.documentStub, async () => {
    const composer = initComposer({
      selectors: fixture.selectors,
      isLoggedIn: () => true,
      onSubmit: async () => {},
      linkPreviewDebounceMs: 15,
      fetchLinkPreviews: (text, { signal }) => new Promise((resolve) => {
        requests.push({ text, signal, resolve });
      }),
    });

    fixture.textarea.value = 'First https://example.com/old';
    fixture.textarea.dispatch('input');
    await delay(35);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].signal.aborted, false);

    fixture.textarea.value = 'Second https://example.com/new';
    fixture.textarea.dispatch('input');
    assert.equal(requests[0].signal.aborted, true);
    await delay(35);
    assert.equal(requests.length, 2);

    requests[1].resolve([{
      url: 'https://example.com/new',
      domain: 'example.com',
      title: 'New Card',
    }]);
    await delay(10);
    assert.match(fixture.preview.innerHTML, /New Card/);

    requests[0].resolve([{
      url: 'https://example.com/old',
      domain: 'example.com',
      title: 'Stale Old Card',
    }]);
    await delay(10);
    assert.match(fixture.preview.innerHTML, /New Card/);
    assert.doesNotMatch(fixture.preview.innerHTML, /Stale Old Card/);

    composer.destroy();
  });
});

test('initComposer caches hits and 200 misses, skips caching errors/429, and cleans up on reset/destroy', async () => {
  const fixture = createFixture();
  const calls = [];
  let failNext = true;

  await withDocument(fixture.documentStub, async () => {
    const composer = initComposer({
      selectors: fixture.selectors,
      isLoggedIn: () => true,
      onSubmit: async () => {},
      linkPreviewDebounceMs: 15,
      fetchLinkPreviews: async (text) => {
        calls.push(text);
        if (text === 'https://example.com/flaky' && failNext) {
          const error = new Error('Too many requests');
          error.status = 429;
          throw error;
        }
        if (text === 'https://example.com/miss') {
          return [];
        }
        return [{
          url: text,
          domain: 'example.com',
          title: `Title for ${text}`,
        }];
      },
    });

    // 429 fails silently without alert and without caching.
    fixture.textarea.value = 'https://example.com/flaky';
    fixture.textarea.dispatch('input');
    await delay(40);
    assert.equal(fixture.alert.classList.contains('d-none'), true);
    assert.doesNotMatch(fixture.preview.innerHTML, /Title for/);

    // Subsequent edit retries flaky URL and caches success.
    failNext = false;
    fixture.textarea.value = 'Retry https://example.com/flaky';
    fixture.textarea.dispatch('input');
    await delay(40);
    assert.match(fixture.preview.innerHTML, /Title for https:\/\/example\.com\/flaky/);
    assert.deepEqual(calls, ['https://example.com/flaky', 'https://example.com/flaky']);

    // Editing non-URL text hits cache without duplicate fetch.
    fixture.textarea.value = 'Still cached https://example.com/flaky';
    fixture.textarea.dispatch('input');
    await delay(40);
    assert.equal(calls.length, 2);
    assert.match(fixture.preview.innerHTML, /Title for https:\/\/example\.com\/flaky/);

    // Empty 200 miss is cached and does not refetch.
    fixture.textarea.value = 'https://example.com/miss';
    fixture.textarea.dispatch('input');
    await delay(40);
    fixture.textarea.value = 'Again https://example.com/miss';
    fixture.textarea.dispatch('input');
    await delay(40);
    assert.equal(calls.filter(item => item === 'https://example.com/miss').length, 1);

    // reset() cancels pending timer before fetch fires.
    fixture.textarea.value = 'https://example.com/cancelled';
    fixture.textarea.dispatch('input');
    composer.reset();
    await delay(40);
    assert.deepEqual(calls, [
      'https://example.com/flaky',
      'https://example.com/flaky',
      'https://example.com/miss',
    ]);

    // destroy() cancels pending timer before fetch fires.
    fixture.textarea.value = 'https://example.com/destroyed';
    fixture.textarea.dispatch('input');
    composer.destroy();
    await delay(40);
    assert.deepEqual(calls, [
      'https://example.com/flaky',
      'https://example.com/flaky',
      'https://example.com/miss',
    ]);
  });
});

test('initComposer skips live preview fetches when signed out', async () => {
  const fixture = createFixture();
  const calls = [];

  await withDocument(fixture.documentStub, async () => {
    const composer = initComposer({
      selectors: fixture.selectors,
      isLoggedIn: () => false,
      onSubmit: async () => {},
      linkPreviewDebounceMs: 15,
      fetchLinkPreviews: async (text) => {
        calls.push(text);
        return [];
      },
    });

    fixture.textarea.value = 'https://example.com/signed-out';
    fixture.textarea.dispatch('input');
    await delay(40);
    assert.deepEqual(calls, []);
    composer.destroy();
  });
});
