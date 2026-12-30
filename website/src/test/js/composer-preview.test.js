import assert from 'node:assert/strict';
import test from 'node:test';

import {
  composerPreviewMarkup,
  composerPreviewModel,
  extractComposerPreviewUrls,
} from '../../main/resources/static/js/lib/composer-preview.js';

const sanitize = value => String(value ?? '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

test('composerPreviewModel trims empty text and reports remaining characters', () => {
  const model = composerPreviewModel('   ', 280);

  assert.equal(model.hasContent, false);
  assert.equal(model.remaining, 280);
  assert.equal(model.overLimit, false);
});

test('composerPreviewModel detects over-limit drafts', () => {
  const model = composerPreviewModel('x'.repeat(281), 280);

  assert.equal(model.hasContent, true);
  assert.equal(model.remaining, -1);
  assert.equal(model.overLimit, true);
});

test('composerPreviewMarkup links mentions and renders supported rich embeds', () => {
  const markup = composerPreviewMarkup(
    composerPreviewModel('hey @alice https://example.com/cat.jpg', 280),
    sanitize
  );

  assert.match(markup, /class="composer-preview"/);
  assert.match(markup, /href="\/u\/alice"/);
  assert.match(markup, /href="https:\/\/example.com\/cat.jpg"/);
  assert.match(markup, /post-rich-image/);
});

test('composerPreviewMarkup returns empty markup when draft is blank', () => {
  const markup = composerPreviewMarkup(composerPreviewModel('', 280), sanitize);

  assert.equal(markup, '');
});

test('composerPreviewMarkup escapes malicious draft text before innerHTML injection', () => {
  const markup = composerPreviewMarkup(
    composerPreviewModel([
      '<script>alert(0)</script>',
      '<img src=x onerror=alert(0)>',
      '<SCRIPT>alert(1)</SCRIPT>',
      '<IMG src=x onerror=alert(1)> @<bad',
    ].join(' ')),
    sanitize
  );

  assert.doesNotMatch(markup, /<(?:script|img)\b/i);
  assert.doesNotMatch(markup, /href="\/u\/&lt;bad"/);
  assert.match(markup, /&lt;script&gt;alert\(0\)&lt;\/script&gt;/);
  assert.match(markup, /&lt;img src=x onerror=alert\(0\)&gt;/);
  assert.match(markup, /&lt;SCRIPT&gt;alert\(1\)&lt;\/SCRIPT&gt;/);
  assert.match(markup, /&lt;IMG src=x onerror=alert\(1\)&gt;/);
});

test('composerPreviewMarkup escapes URL attribute breakout attempts', () => {
  const markup = composerPreviewMarkup(
    composerPreviewModel('look https://example.com/"onmouseover="alert(1).jpg'),
    sanitize
  );

  assert.match(markup, /href="https:\/\/example.com\/&quot;onmouseover=&quot;alert"/);
  assert.doesNotMatch(markup, /\sonmouseover=/);
});

test('extractComposerPreviewUrls deduplicates, skips rich embeds, trims punctuation, and caps count', () => {
  const urls = extractComposerPreviewUrls([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://example.com/photo.jpg',
    'https://github.com/openai/codex',
    'https://example.com/one.',
    'https://example.com/one!',
    'https://example.com/two,',
    'https://example.com/three;',
    'https://example.com/four',
  ].join(' '));

  assert.deepEqual(urls, [
    'https://example.com/one',
    'https://example.com/two',
    'https://example.com/three',
  ]);
});

test('composerPreviewMarkup renders sanitized live link preview cards and omits rich-embed duplicates', () => {
  const markup = composerPreviewMarkup(
    composerPreviewModel('check https://example.com/guide and https://github.com/openai/codex', 280),
    sanitize,
    [
      {
        url: 'https://example.com/guide',
        domain: 'example.com',
        title: '<Guide>',
        description: 'Helpful summary',
        imageUrl: 'https://example.com/thumb.png',
      },
      {
        url: 'https://github.com/openai/codex',
        domain: 'github.com',
        title: 'openai/codex',
      },
    ]
  );

  assert.match(markup, /class="post-link-previews"/);
  assert.match(markup, /&lt;Guide&gt;/);
  assert.match(markup, /loading="lazy" decoding="async" referrerpolicy="no-referrer"/);
  assert.doesNotMatch(markup, /\sonerror=/i);
  assert.equal((markup.match(/<a class="post-link-preview(?:\s|")/g) || []).length, 1);
});
