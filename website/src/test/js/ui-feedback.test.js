import assert from 'node:assert/strict';
import test from 'node:test';

import {
  confirmDialog,
  promptDialog,
  showToast,
} from '../../main/resources/static/js/lib/ui-feedback.js';

function createFakeElement(tag, doc) {
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    id: '',
    className: '',
    type: '',
    value: '',
    placeholder: '',
    maxLength: 0,
    textContent: '',
    children: [],
    open: false,
    parentNode: null,
    append(...nodes) {
      for (const node of nodes) {
        node.parentNode = el;
        el.children.push(node);
      }
    },
    appendChild(node) {
      el.append(node);
      return node;
    },
    replaceChildren() {
      el.children = [];
    },
    remove() {
      if (el.parentNode) {
        el.parentNode.children = el.parentNode.children.filter(item => item !== el);
        el.parentNode = null;
      }
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    addEventListener(name, fn) {
      const list = listeners.get(name) || [];
      list.push(fn);
      listeners.set(name, list);
    },
    removeEventListener(name, fn) {
      const list = listeners.get(name) || [];
      listeners.set(name, list.filter(item => item !== fn));
    },
    dispatch(name, event = {}) {
      const payload = { target: el, preventDefault() {}, ...event };
      for (const fn of [...(listeners.get(name) || [])]) {
        fn(payload);
      }
      return payload;
    },
    showModal() {
      el.open = true;
    },
    close() {
      el.open = false;
    },
    focus() {
      doc.activeElement = el;
    },
    select() {},
  };
  return el;
}

function createFakeDocument() {
  const doc = {
    activeElement: null,
    body: null,
    createElement(tag) {
      return createFakeElement(tag, doc);
    },
    getElementById(id) {
      const visit = (node) => {
        if (!node) {
          return null;
        }
        if (node.id === id) {
          return node;
        }
        for (const child of node.children || []) {
          const found = visit(child);
          if (found) {
            return found;
          }
        }
        return null;
      };
      return visit(doc.body);
    },
  };
  doc.body = createFakeElement('body', doc);
  return doc;
}

test('showToast renders safe textContent, role, explicit button type, and dismisses', () => {
  const doc = createFakeDocument();
  const timers = [];
  const toast = showToast('<img src=x onerror=alert(1)>', {
    variant: 'error',
    durationMs: 3000,
    doc,
    setTimer: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimer: () => {},
  });

  assert.equal(toast.element.getAttribute('role'), 'alert');
  assert.equal(toast.element.children[0].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(toast.element.children[1].type, 'button');
  assert.equal(timers[0].ms, 3000);
  toast.element.children[1].dispatch('click');
  assert.equal(doc.getElementById('cbToastRegion').children.length, 0);
});

test('confirmDialog supports confirm, cancel, Escape, and restores focus', async () => {
  const doc = createFakeDocument();
  const trigger = doc.createElement('button');
  doc.activeElement = trigger;

  const confirmPromise = confirmDialog({
    title: 'Delete',
    message: 'Delete <b>item</b>?',
    danger: true,
    doc,
  });
  assert.equal(doc.getElementById('uiConfirmCancelBtn').type, 'button');
  assert.equal(doc.getElementById('uiConfirmOkBtn').type, 'button');
  doc.getElementById('uiConfirmOkBtn').dispatch('click');
  assert.equal(await confirmPromise, true);
  assert.equal(doc.activeElement, trigger);

  const escapePromise = confirmDialog({ title: 'Delete', message: 'Sure?', doc });
  doc.getElementById('uiConfirmDialog').dispatch('cancel');
  assert.equal(await escapePromise, false);
});

test('promptDialog returns raw value on submit, null on cancel, and explicit button types', async () => {
  const doc = createFakeDocument();
  const submitPromise = promptDialog({
    title: 'New folder',
    message: 'Folder name',
    defaultValue: 'docs',
    confirmLabel: 'Create',
    doc,
  });
  const input = doc.getElementById('uiPromptInput');
  assert.equal(doc.getElementById('uiPromptCancelBtn').type, 'button');
  assert.equal(doc.getElementById('uiPromptConfirmBtn').type, 'submit');
  input.value = '  notes  ';
  doc.getElementById('uiPromptDialog').children[0].dispatch('submit');
  assert.equal(await submitPromise, '  notes  ');

  const cancelPromise = promptDialog({ title: 'Rename', doc });
  doc.getElementById('uiPromptCancelBtn').dispatch('click');
  assert.equal(await cancelPromise, null);
});

test('concurrent confirmDialog and promptDialog calls leave the active dialog intact', async () => {
  const doc = createFakeDocument();
  const firstConfirm = confirmDialog({ title: 'First', message: 'Keep me', doc });
  const activeDialog = doc.getElementById('uiConfirmDialog');
  const initialChildren = [...activeDialog.children];

  assert.equal(await confirmDialog({ title: 'Second', message: 'Do not clobber', doc }), false);
  assert.deepEqual(activeDialog.children, initialChildren);
  assert.equal(activeDialog.children[0].textContent, 'First');

  doc.getElementById('uiConfirmOkBtn').dispatch('click');
  assert.equal(await firstConfirm, true);

  const firstPrompt = promptDialog({ title: 'First prompt', defaultValue: 'alpha', doc });
  const activePrompt = doc.getElementById('uiPromptDialog');
  const promptChildren = [...activePrompt.children];

  assert.equal(await promptDialog({ title: 'Second prompt', defaultValue: 'beta', doc }), null);
  assert.deepEqual(activePrompt.children, promptChildren);
  assert.equal(doc.getElementById('uiPromptInput').value, 'alpha');

  doc.getElementById('uiPromptCancelBtn').dispatch('click');
  assert.equal(await firstPrompt, null);
});
