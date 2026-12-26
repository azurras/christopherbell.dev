import assert from 'node:assert/strict';
import test from 'node:test';

import * as util from '../../main/resources/static/js/lib/util.js';

test('linkMentions links mentions and web urls without swallowing sentence punctuation', () => {
  const html = util.linkMentions('Ask @bell or open https://example.com/lunch.');

  assert.match(html, /href="\/u\/bell" class="mention-link">@bell<\/a>/);
  assert.match(html, /href="https:\/\/example\.com\/lunch" class="text-link" target="_blank" rel="noopener noreferrer">https:\/\/example\.com\/lunch<\/a>\./);
});

test('URL punctuation trimming removes every trailing sentence delimiter', () => {
  assert.equal(typeof util.trimUrlPunctuation, 'function');
  assert.equal(util.trimUrlPunctuation('https://example.com/path...!?'),
    'https://example.com/path');
  assert.equal(util.trimUrlPunctuation(null), '');
});

test('appendTextWithMentionLinks allows valid http(s) URLs and keeps credentialed URLs as text', () => {
  const previousDocument = globalThis.document;
  const appended = [];
  const container = {
    textContent: '',
    appendChild(node) {
      appended.push(node);
    },
  };
  globalThis.document = {
    createTextNode: text => ({ type: 'text', textContent: text }),
    createElement: tag => ({ type: tag, href: '', className: '', target: '', rel: '', textContent: '' }),
  };

  try {
    util.appendTextWithMentionLinks(container, 'See https://example.com/ok and https://user:pass@example.com/no');
    const links = appended.filter(node => node.type === 'a');
    const texts = appended.filter(node => node.type === 'text').map(node => node.textContent).join('');

    assert.equal(links.length, 1);
    assert.equal(links[0].href, 'https://example.com/ok');
    assert.match(texts, /https:\/\/user:pass@example\.com\/no/);
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
});

test('appendTextWithMentionLinks renders safe inline code, bold, and italic without mangling URLs or XSS', () => {
  const previousDocument = globalThis.document;
  const appended = [];
  const container = {
    textContent: '',
    appendChild(node) {
      appended.push(node);
    },
  };
  globalThis.document = {
    createTextNode: text => ({ type: 'text', textContent: text }),
    createElement: tag => ({ type: tag, href: '', className: '', target: '', rel: '', textContent: '' }),
  };

  try {
    util.appendTextWithMentionLinks(
      container,
      'Try `<b>x</b>` with **bold**, *italic*, *unclosed, https://example.com/a*b*c and <img src=x>',
    );
    const codes = appended.filter(node => node.type === 'code');
    const bolds = appended.filter(node => node.type === 'strong');
    const italics = appended.filter(node => node.type === 'em');
    const links = appended.filter(node => node.type === 'a');
    const texts = appended.filter(node => node.type === 'text').map(node => node.textContent).join('');

    assert.equal(codes.length, 1);
    assert.equal(codes[0].className, 'post-inline-code');
    assert.equal(codes[0].textContent, '<b>x</b>');
    assert.deepEqual(bolds.map(node => node.textContent), ['bold']);
    assert.deepEqual(italics.map(node => node.textContent), ['italic']);
    assert.equal(links.length, 1);
    assert.equal(links[0].href, 'https://example.com/a*b*c');
    assert.match(texts, /\*unclosed/);
    assert.match(texts, /<img src=x>/);
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
});
