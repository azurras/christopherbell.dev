import assert from 'node:assert/strict';
import test from 'node:test';
import { initComposer } from '../../main/resources/static/js/lib/composer.js';
import { clearDraft, readDraft, saveDraft } from '../../main/resources/static/js/lib/draft-storage.js';

function createMemoryStorage() {
  const entries = new Map();
  const calls = { getItem: 0, setItem: 0, removeItem: 0 };
  return {
    entries,
    calls,
    getItem(key) {
      calls.getItem += 1;
      return entries.has(key) ? entries.get(key) : null;
    },
    setItem(key, value) {
      calls.setItem += 1;
      entries.set(key, String(value));
    },
    removeItem(key) {
      calls.removeItem += 1;
      entries.delete(key);
    },
  };
}

function createThrowingStorage() {
  return {
    getItem() {
      throw new Error('storage read blocked');
    },
    setItem() {
      throw new Error('storage quota exceeded');
    },
    removeItem() {
      throw new Error('storage delete blocked');
    },
  };
}

function withSessionStorage(storage, run) {
  const previousDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  if (typeof storage === 'function') {
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get: storage,
    });
  } else {
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      writable: true,
      value: storage,
    });
  }
  const restore = () => {
    if (previousDescriptor) {
      Object.defineProperty(globalThis, 'sessionStorage', previousDescriptor);
    } else {
      delete globalThis.sessionStorage;
    }
  };
  try {
    const result = run();
    if (result && typeof result.finally === 'function') {
      return result.finally(restore);
    }
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

function createClassList(initialClasses = []) {
  const classes = new Set(initialClasses);
  return {
    add: (name) => classes.add(name),
    remove: (name) => classes.delete(name),
    contains: (name) => classes.has(name),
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
    setAttribute() {},
    replaceChildren() {},
    remove() {},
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
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

function createComposerFixture() {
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
    elements,
    selectors,
    textarea: elements.get('#postText'),
    counter: elements.get('#charCount'),
    button: elements.get('#postBtn'),
    alert: elements.get('#homeAlert'),
    preview: elements.get('#composerPreview'),
    documentStub: {
      querySelector(selector) {
        return elements.get(selector) ?? null;
      },
      createElement() {
        return createFakeNode();
      },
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

test('draft-storage reads, saves, trims whitespace-only entries, and clears keys', () => {
  const storage = createMemoryStorage();
  withSessionStorage(storage, () => {
    assert.equal(readDraft('void:draft:home'), '');

    saveDraft('void:draft:home', 'Hello #void ');
    assert.equal(readDraft('void:draft:home'), 'Hello #void ');
    assert.equal(storage.entries.get('void:draft:home'), 'Hello #void ');

    saveDraft('void:draft:home', '   \n\t  ');
    assert.equal(storage.entries.has('void:draft:home'), false);
    assert.equal(readDraft('void:draft:home'), '');

    storage.entries.set('void:draft:home', '   ');
    assert.equal(readDraft('void:draft:home'), '');

    saveDraft('void:draft:home', 'Saved');
    clearDraft('void:draft:home');
    assert.equal(storage.entries.has('void:draft:home'), false);

    saveDraft('   ', 'Ignored');
    assert.equal(readDraft('   '), '');
    clearDraft('');
    assert.equal(storage.entries.size, 0);
  });
});

test('draft-storage swallows missing, blocked, and throwing sessionStorage errors', () => {
  withSessionStorage(undefined, () => {
    assert.equal(readDraft('void:draft:home'), '');
    assert.doesNotThrow(() => saveDraft('void:draft:home', 'Draft'));
    assert.doesNotThrow(() => clearDraft('void:draft:home'));
  });

  withSessionStorage(() => {
    throw new Error('SecurityError');
  }, () => {
    assert.equal(readDraft('void:draft:home'), '');
    assert.doesNotThrow(() => saveDraft('void:draft:home', 'Draft'));
    assert.doesNotThrow(() => clearDraft('void:draft:home'));
  });

  withSessionStorage(createThrowingStorage(), () => {
    assert.equal(readDraft('void:draft:home'), '');
    assert.doesNotThrow(() => saveDraft('void:draft:home', 'Draft'));
    assert.doesNotThrow(() => saveDraft('void:draft:home', '   '));
    assert.doesNotThrow(() => clearDraft('void:draft:home'));
  });
});

test('initComposer restores saved draft when empty and refreshes counter and preview', async () => {
  const storage = createMemoryStorage();
  storage.entries.set('void:draft:home', 'Hello #void');
  const fixture = createComposerFixture();

  await withSessionStorage(storage, () => withDocument(fixture.documentStub, () => {
    const composer = initComposer({
      selectors: fixture.selectors,
      isLoggedIn: () => true,
      onSubmit: async () => {},
      draftKey: 'void:draft:home',
    });

    assert.equal(fixture.textarea.value, 'Hello #void');
    assert.equal(fixture.counter.textContent, '11 / 280');
    assert.match(fixture.preview.innerHTML, /#void/);
    composer.destroy();
  }));
});

test('initComposer keeps pre-populated textarea text and ignores whitespace-only drafts', async () => {
  const storage = createMemoryStorage();
  storage.entries.set('void:draft:home', 'Old saved draft');
  const fixture = createComposerFixture();
  fixture.textarea.value = 'Existing input';

  await withSessionStorage(storage, () => withDocument(fixture.documentStub, () => {
    const composer = initComposer({
      selectors: fixture.selectors,
      isLoggedIn: () => true,
      onSubmit: async () => {},
      draftKey: 'void:draft:home',
    });

    assert.equal(fixture.textarea.value, 'Existing input');
    assert.equal(fixture.counter.textContent, '14 / 280');
    composer.destroy();
  }));

  storage.entries.set('void:draft:home', '   \n ');
  const blankFixture = createComposerFixture();

  await withSessionStorage(storage, () => withDocument(blankFixture.documentStub, () => {
    const composer = initComposer({
      selectors: blankFixture.selectors,
      isLoggedIn: () => true,
      onSubmit: async () => {},
      draftKey: 'void:draft:home',
    });

    assert.equal(blankFixture.textarea.value, '');
    assert.equal(blankFixture.counter.textContent, '0 / 280');
    composer.destroy();
  }));
});

test('initComposer saves on input, removes whitespace drafts, clears on reset, and unwires on destroy', async () => {
  const storage = createMemoryStorage();
  const fixture = createComposerFixture();

  await withSessionStorage(storage, () => withDocument(fixture.documentStub, () => {
    const composer = initComposer({
      selectors: fixture.selectors,
      isLoggedIn: () => true,
      onSubmit: async () => {},
      draftKey: 'void:draft:home',
    });

    fixture.textarea.value = 'Draft line';
    fixture.textarea.dispatch('input');
    assert.equal(storage.entries.get('void:draft:home'), 'Draft line');
    assert.equal(fixture.counter.textContent, '10 / 280');

    fixture.textarea.value = '   ';
    fixture.textarea.dispatch('input');
    assert.equal(storage.entries.has('void:draft:home'), false);

    fixture.textarea.value = 'Draft before reset';
    fixture.textarea.dispatch('input');
    assert.equal(storage.entries.get('void:draft:home'), 'Draft before reset');

    composer.reset();
    assert.equal(fixture.textarea.value, '');
    assert.equal(storage.entries.has('void:draft:home'), false);
    assert.equal(fixture.counter.textContent, '0 / 280');

    composer.destroy();
    assert.equal(fixture.textarea.listenerCount('input'), 0);
    fixture.textarea.value = 'After destroy';
    fixture.textarea.dispatch('input');
    assert.equal(storage.entries.has('void:draft:home'), false);
  }));
});

test('initComposer clears draft on submit success and keeps draft on submit failure', async () => {
  const storage = createMemoryStorage();
  const fixture = createComposerFixture();
  let shouldFail = true;
  const submitted = [];

  await withSessionStorage(storage, () => withDocument(fixture.documentStub, async () => {
    const composer = initComposer({
      selectors: fixture.selectors,
      isLoggedIn: () => true,
      onSubmit: async (text) => {
        submitted.push(text);
        if (shouldFail) {
          throw new Error('Server rejected post');
        }
      },
      draftKey: 'void:draft:home',
    });

    fixture.textarea.value = 'Keep me on error';
    fixture.textarea.dispatch('input');
    fixture.button.dispatch('click');
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(storage.entries.get('void:draft:home'), 'Keep me on error');
    assert.equal(fixture.textarea.value, 'Keep me on error');
    assert.equal(fixture.alert.textContent, 'Server rejected post');
    assert.equal(fixture.alert.classList.contains('d-none'), false);

    shouldFail = false;
    fixture.button.dispatch('click');
    await Promise.resolve();
    await Promise.resolve();

    assert.deepEqual(submitted, ['Keep me on error', 'Keep me on error']);
    assert.equal(storage.entries.has('void:draft:home'), false);
    assert.equal(fixture.textarea.value, '');
    assert.equal(fixture.counter.textContent, '0 / 280');
    composer.destroy();
  }));
});

test('initComposer skips sessionStorage when draftKey is omitted and survives throwing storage', async () => {
  const storage = createMemoryStorage();
  const noKeyFixture = createComposerFixture();

  await withSessionStorage(storage, () => withDocument(noKeyFixture.documentStub, async () => {
    const composer = initComposer({
      selectors: noKeyFixture.selectors,
      isLoggedIn: () => true,
      onSubmit: async () => {},
    });

    noKeyFixture.textarea.value = 'Transient text';
    noKeyFixture.textarea.dispatch('input');
    composer.reset();
    assert.deepEqual(storage.calls, { getItem: 0, setItem: 0, removeItem: 0 });
    composer.destroy();
  }));

  const throwingFixture = createComposerFixture();
  await withSessionStorage(createThrowingStorage(), () => withDocument(throwingFixture.documentStub, async () => {
    const composer = initComposer({
      selectors: throwingFixture.selectors,
      isLoggedIn: () => true,
      onSubmit: async () => {},
      draftKey: 'void:draft:home',
    });

    throwingFixture.textarea.value = 'Still works';
    throwingFixture.textarea.dispatch('input');
    assert.equal(throwingFixture.counter.textContent, '11 / 280');
    composer.reset();
    assert.equal(throwingFixture.textarea.value, '');
    composer.destroy();
  }));
});

test('replyDraftKeyFor builds post-scoped keys only for non-empty ids', async () => {
  const documentStub = {
    addEventListener() {},
    getElementById() {
      return null;
    },
    querySelector() {
      return null;
    },
  };
  await withDocument(documentStub, async () => {
    const { replyDraftKeyFor } = await import('../../main/resources/static/js/post.js');
    assert.equal(replyDraftKeyFor('abc-123'), 'void:draft:reply:abc-123');
    assert.equal(replyDraftKeyFor('  abc-123  '), 'void:draft:reply:abc-123');
    assert.equal(replyDraftKeyFor(''), '');
    assert.equal(replyDraftKeyFor('   '), '');
    assert.equal(replyDraftKeyFor(null), '');
    assert.equal(replyDraftKeyFor(undefined), '');
  });
});
