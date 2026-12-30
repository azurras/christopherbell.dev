import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createFeedItem,
  directGifUrl,
  directImageUrl,
  githubCardDetail,
  keepAlivePresentation,
  linkPreviewCardMarkup,
  postStatusChips,
  richEmbedMarkupForPost,
  richEmbedsForPost,
  sharePost,
  soundCloudEmbedUrl,
  spotifyEmbedUrl,
  youtubeEmbedUrl,
  youtubeEmbedUrlsForPost
} from '../../main/resources/static/js/lib/feed-render.js';

test('like presentation shows permanent Like copy', () => {
  assert.deepEqual(keepAlivePresentation(false, 1), {
    ariaLabel: 'Like post',
    count: 1,
    countAriaLabel: '1 like',
    label: 'Like',
    selected: false
  });
  assert.deepEqual(keepAlivePresentation(true, 4), {
    ariaLabel: 'Remove like',
    count: 4,
    countAriaLabel: '4 likes',
    label: 'Liked',
    selected: true
  });
});

test('status chips omit Kept alive on permanent posts', () => {
  assert.doesNotMatch(postStatusChips({}, true), />Kept alive</);
  assert.doesNotMatch(postStatusChips({ expiresOn: '2026-07-29T12:00:00Z' }, true), />Kept alive</);
});

test('sharePost uses native sharing with the canonical post URL', async () => {
  const shared = [];
  const browser = {
    location: { origin: 'https://christopherbell.dev' },
    navigator: { share: async payload => shared.push(payload) }
  };

  assert.equal(await sharePost('post / 1', browser), 'shared');
  assert.deepEqual(shared, [{
    title: 'Void post',
    url: 'https://christopherbell.dev/p/post%20%2F%201'
  }]);
});

test('sharePost copies the canonical URL when native sharing is unavailable', async () => {
  const copied = [];
  const browser = {
    location: { origin: 'https://christopherbell.dev' },
    navigator: { clipboard: { writeText: async value => copied.push(value) } }
  };

  assert.equal(await sharePost('post-123', browser), 'copied');
  assert.deepEqual(copied, ['https://christopherbell.dev/p/post-123']);
});

test('sharePost treats native share cancellation as a quiet outcome', async () => {
  const cancelled = new Error('cancelled');
  cancelled.name = 'AbortError';
  const browser = {
    location: { origin: 'https://christopherbell.dev' },
    navigator: { share: async () => { throw cancelled; } }
  };

  assert.equal(await sharePost('post-123', browser), 'cancelled');
});

test('sharePost falls back to promptFn when share and clipboard APIs are unavailable', async () => {
  const calls = [];
  const browser = { location: { origin: 'https://christopherbell.dev' }, navigator: {} };
  const result = await sharePost('post-456', browser, async (opts) => {
    calls.push(opts);
    return opts.defaultValue;
  });

  assert.equal(result, 'prompted');
  assert.deepEqual(calls, [{
    title: 'Copy post link',
    message: 'Copy this URL:',
    defaultValue: 'https://christopherbell.dev/p/post-456',
    confirmLabel: 'Done',
  }]);
});

test('edited posts expose a clear status chip', () => {
  assert.match(postStatusChips({ editedOn: '2026-07-26T12:00:00Z' }, false), />Edited</);
  assert.doesNotMatch(postStatusChips({}, false), />Edited</);
});

test('link preview markup keeps rich metadata outside post text', () => {
  const markup = linkPreviewCardMarkup({
    url: 'https://example.com/lunch',
    domain: 'example.com',
    title: '<Lunch Picks>',
    description: 'Three places nearby',
    imageUrl: 'https://example.com/lunch.jpg'
  }, text => String(text).replaceAll('<', '&lt;').replaceAll('>', '&gt;'));

  assert.match(markup, /class="post-link-preview"/);
  assert.match(markup, /&lt;Lunch Picks&gt;/);
  assert.match(markup, /Three places nearby/);
  assert.match(markup, /lunch\.jpg/);
  assert.match(markup, /loading="lazy"/);
  assert.match(markup, /decoding="async"/);
  assert.match(markup, /referrerpolicy="no-referrer"/);
  assert.doesNotMatch(markup, /\sonerror=/i);
});

test('createFeedItem hides broken preview thumbnails with CSP-safe error listener', () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const makeClassList = (initial = []) => {
    const classes = new Set(initial);
    return {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      toggle: name => {
        if (classes.has(name)) {
          classes.delete(name);
          return false;
        }
        classes.add(name);
        return true;
      },
      contains: name => classes.has(name),
    };
  };
  const card = { classList: makeClassList(['post-link-preview']) };
  const imageWrap = { classList: makeClassList(['post-link-preview-image']), hidden: false };
  const errorListeners = [];
  const previewImg = {
    addEventListener(type, handler) {
      if (type === 'error') {
        errorListeners.push(handler);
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
  };
  const makeStub = () => ({
    className: '',
    dataset: {},
    innerHTML: '',
    isConnected: false,
    classList: makeClassList(),
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: selector => (selector === '.post-link-preview-image img' ? [previewImg] : []),
  });
  globalThis.document = {
    createElement: () => makeStub(),
    addEventListener() {},
    querySelectorAll: () => [],
  };
  globalThis.window = {
    location: { origin: 'https://christopherbell.dev', href: '' },
    setInterval: () => 0,
    clearInterval() {},
    setTimeout: () => 0,
    clearTimeout() {},
  };

  try {
    createFeedItem({
      id: 'p2',
      username: 'alice',
      text: 'Read https://example.com/article',
      linkPreviews: [{
        url: 'https://example.com/article',
        domain: 'example.com',
        title: 'Example',
        imageUrl: 'https://example.com/broken.jpg',
      }],
    }, {
      sanitize: text => String(text ?? ''),
      formatWhen: () => '1m',
      isLoggedIn: () => true,
      canEdit: () => false,
      canDelete: () => false,
      onLike: async () => ({ liked: true, likesCount: 1 }),
      onBookmark: async () => {},
      onDelete: async () => {},
    });

    assert.equal(errorListeners.length, 1);
    errorListeners[0]();
    assert.equal(imageWrap.hidden, true);
    assert.equal(imageWrap.classList.contains('d-none'), true);
    assert.equal(card.classList.contains('post-link-preview-no-image'), true);
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
    if (previousWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previousWindow;
    }
  }
});

test('link preview markup never activates non-HTTP image values', () => {
  for (const imageUrl of [
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    '/relative.jpg',
    '//cdn.example.com/protocol-relative.jpg',
    'https:example.com/image.jpg',
    'https:/example.com/image.jpg',
    'https:\\example.com\\image.jpg',
    'https:\\\\example.com\\image.jpg',
    'http://[malformed'
  ]) {
    const markup = linkPreviewCardMarkup({
      url: 'https://example.com/post',
      domain: 'example.com',
      title: 'Safe title',
      imageUrl
    }, String);

    assert.doesNotMatch(markup, /post-link-preview-image/);
    assert.doesNotMatch(markup, /<img/);
    assert.match(markup, /post-link-preview-no-image/);
  }
});

test('youtubeEmbedUrl supports common YouTube URL formats', () => {
  assert.equal(
    youtubeEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s'),
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'
  );
  assert.equal(
    youtubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ.'),
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'
  );
  assert.equal(
    youtubeEmbedUrl('https://youtube.com/shorts/dQw4w9WgXcQ?feature=share'),
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'
  );
  assert.equal(
    youtubeEmbedUrl('https://www.youtube.com/embed/dQw4w9WgXcQ'),
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'
  );
});

test('youtubeEmbedUrl rejects non-YouTube and malformed video ids', () => {
  assert.equal(youtubeEmbedUrl('https://example.com/watch?v=dQw4w9WgXcQ'), '');
  assert.equal(youtubeEmbedUrl('https://youtube.com/watch?v=bad'), '');
});

test('youtubeEmbedUrlsForPost deduplicates text and preview YouTube links', () => {
  const post = {
    text: 'watch https://youtu.be/dQw4w9WgXcQ and https://youtube.com/watch?v=dQw4w9WgXcQ',
    linkPreviews: [
      { url: 'https://www.youtube.com/embed/dQw4w9WgXcQ' },
      { url: 'https://www.youtube.com/shorts/abcdefghijk' }
    ]
  };

  assert.deepEqual(youtubeEmbedUrlsForPost(post), [
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    'https://www.youtube-nocookie.com/embed/abcdefghijk'
  ]);
});

test('directImageUrl supports common web image formats only', () => {
  assert.equal(directImageUrl('https://example.com/cat.jpg?size=large'), 'https://example.com/cat.jpg?size=large');
  assert.equal(directImageUrl('https://example.com/cat.webp.'), 'https://example.com/cat.webp');
  assert.equal(directImageUrl('https://example.com/cat.avif'), 'https://example.com/cat.avif');
  assert.equal(directImageUrl('https://pbs.twimg.com/media/example?format=jpg&name=large'), 'https://pbs.twimg.com/media/example?format=jpg&name=large');
  assert.equal(directImageUrl('https://images.example.com/render?id=42&fm=webp'), 'https://images.example.com/render?id=42&fm=webp');
  assert.equal(directImageUrl('https://example.com/vector.svg'), '');
  assert.equal(directImageUrl('https://example.com/file?id=42&format=svg'), '');
  assert.equal(directImageUrl('not-a-url'), '');
});

test('directGifUrl supports animated gif links only', () => {
  assert.equal(directGifUrl('https://example.com/reaction.gif?size=large'), 'https://example.com/reaction.gif?size=large');
  assert.equal(directGifUrl('https://pbs.twimg.com/media/example?format=gif&name=large'), 'https://pbs.twimg.com/media/example?format=gif&name=large');
  assert.equal(directGifUrl('https://images.example.com/render?id=42&fm=gif.'), 'https://images.example.com/render?id=42&fm=gif');
  assert.equal(directGifUrl('https://example.com/photo.jpg'), '');
  assert.equal(directGifUrl('not-a-url'), '');
});

test('spotifyEmbedUrl supports allowlisted Spotify content types', () => {
  assert.equal(
    spotifyEmbedUrl('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=test'),
    'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC'
  );
  assert.equal(
    spotifyEmbedUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'),
    'https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M'
  );
  assert.equal(spotifyEmbedUrl('https://open.spotify.com/user/example'), '');
});

test('soundCloudEmbedUrl creates a widget iframe URL for SoundCloud links', () => {
  assert.equal(
    soundCloudEmbedUrl('https://soundcloud.com/example/song-name?utm_source=feed'),
    'https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fexample%2Fsong-name%3Futm_source%3Dfeed'
  );
  assert.equal(soundCloudEmbedUrl('https://example.com/example/song-name'), '');
});

test('githubCardDetail identifies repositories, issues, and pull requests', () => {
  assert.deepEqual(githubCardDetail('https://github.com/openai/codex'), {
    href: 'https://github.com/openai/codex',
    owner: 'openai',
    repo: 'codex',
    label: 'Repository',
    title: 'openai/codex'
  });
  assert.deepEqual(githubCardDetail('https://github.com/openai/codex/issues/42'), {
    href: 'https://github.com/openai/codex/issues/42',
    owner: 'openai',
    repo: 'codex',
    label: 'Issue #42',
    title: 'openai/codex'
  });
  assert.deepEqual(githubCardDetail('https://github.com/openai/codex/pull/7'), {
    href: 'https://github.com/openai/codex/pull/7',
    owner: 'openai',
    repo: 'codex',
    label: 'Pull request #7',
    title: 'openai/codex'
  });
  assert.equal(githubCardDetail('https://gist.github.com/openai/codex'), null);
});

test('richEmbedsForPost deduplicates provider URLs across text and previews', () => {
  const post = {
    text: [
      'Watch https://youtu.be/dQw4w9WgXcQ',
      'image https://example.com/lunch.png',
      'music https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
      'code https://github.com/openai/codex'
    ].join(' '),
    linkPreviews: [
      { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      { url: 'https://example.com/lunch.png' },
      { url: 'https://soundcloud.com/example/song-name' }
    ]
  };

  assert.deepEqual(richEmbedsForPost(post).map(embed => embed.type), [
    'youtube',
    'image',
    'spotify',
    'github',
    'soundcloud'
  ]);
});

test('richEmbedsForPost identifies direct gif links separately from static images', () => {
  const post = {
    text: 'gif https://example.com/reaction.gif static https://example.com/lunch.png'
  };

  assert.deepEqual(richEmbedsForPost(post).map(embed => embed.type), [
    'gif',
    'image'
  ]);
});

test('richEmbedMarkupForPost renders provider-specific markup safely', () => {
  const markup = richEmbedMarkupForPost({
    text: 'image https://example.com/lunch.jpg code https://github.com/openai/codex'
  }, text => String(text).replaceAll('<', '&lt;').replaceAll('>', '&gt;'));

  assert.match(markup, /class="post-rich-embeds"/);
  assert.match(markup, /post-rich-image/);
  assert.match(markup, /lunch\.jpg/);
  assert.match(markup, /post-rich-card-github/);
  assert.match(markup, /openai\/codex/);
});

test('richEmbedMarkupForPost renders direct gifs as animated image cards', () => {
  const markup = richEmbedMarkupForPost({
    text: 'gif https://example.com/reaction.gif'
  }, text => String(text).replaceAll('<', '&lt;').replaceAll('>', '&gt;'));

  assert.match(markup, /post-rich-gif-trigger/);
  assert.match(markup, /post-rich-gif-badge/);
  assert.match(markup, /Animated GIF/);
  assert.match(markup, /data-post-image-src="https:\/\/example.com\/reaction.gif"/);
});

test('richEmbedMarkupForPost groups multiple direct images', () => {
  const markup = richEmbedMarkupForPost({
    text: 'one https://example.com/1.jpg two https://example.com/2.png'
  }, text => String(text).replaceAll('<', '&lt;').replaceAll('>', '&gt;'));

  assert.match(markup, /post-rich-embeds-images/);
  assert.match(markup, /data-image-count="2"/);
  assert.match(markup, /data-post-image-src="https:\/\/example.com\/1.jpg"/);
  assert.match(markup, /data-post-image-src="https:\/\/example.com\/2.png"/);
});

test('postStatusChips omits New and Reply chips while keeping Edited and Expires soon', () => {
  const recentReply = {
    level: 1,
    createdOn: new Date().toISOString(),
    editedOn: '2026-07-26T12:00:00Z'
  };
  const chips = postStatusChips(recentReply, false);

  assert.doesNotMatch(chips, />New</);
  assert.doesNotMatch(chips, />Reply</);
  assert.match(chips, />Edited</);
});

test('createFeedItem omits duplicate Replies and Copy link buttons and keeps core actions', () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const makeStub = () => ({
    className: '',
    dataset: {},
    innerHTML: '',
    isConnected: false,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
  });
  globalThis.document = {
    createElement: () => makeStub(),
    addEventListener() {},
    querySelectorAll: () => [],
  };
  globalThis.window = {
    location: { origin: 'https://christopherbell.dev', href: '' },
    setInterval: () => 0,
    clearInterval() {},
    setTimeout: () => 0,
    clearTimeout() {},
  };

  try {
    const item = createFeedItem({
      id: 'p1',
      username: 'alice',
      text: 'Hello Void',
      createdOn: '2026-07-26T12:00:00Z',
      likesCount: 2,
      replyCount: 1,
      liked: false,
      bookmarked: false
    }, {
      sanitize: text => String(text ?? ''),
      formatWhen: () => '1m',
      isLoggedIn: () => true,
      canEdit: () => false,
      canDelete: () => false,
      onLike: async () => ({ liked: true, likesCount: 3 }),
      onBookmark: async () => {},
      onDelete: async () => {},
    });

    assert.doesNotMatch(item.innerHTML, /post-replies-toggle/);
    assert.doesNotMatch(item.innerHTML, /post-copy-btn/);
    assert.match(item.innerHTML, /post-reply-btn/);
    assert.match(item.innerHTML, /post-keep-alive-btn[^>]*title="Like"/);
    assert.match(item.innerHTML, /keep-alive-label visually-hidden/);
    assert.match(item.innerHTML, /post-bookmark-btn[^>]*title="Save"/);
    assert.doesNotMatch(item.innerHTML, /bookmark-label/);
    assert.match(item.innerHTML, /post-share-btn/);
    assert.match(item.innerHTML, /class="post-action-icon"/);
    assert.doesNotMatch(item.innerHTML, /fa-ellipsis-h|fa-bookmark-o/);
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
    if (previousWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previousWindow;
    }
  }
});

test('main.css removes Font Awesome CDN import and nav.js renders inline SVG bell', async () => {
  const { readFile } = await import('node:fs/promises');
  const mainCss = await readFile(new URL('../../main/resources/static/css/main.css', import.meta.url), 'utf8');
  const navJs = await readFile(new URL('../../main/resources/static/js/components/nav.js', import.meta.url), 'utf8');
  const feedRenderJs = await readFile(new URL('../../main/resources/static/js/lib/feed-render.js', import.meta.url), 'utf8');

  assert.doesNotMatch(mainCss, /maxcdn\.bootstrapcdn\.com|font-awesome/i);
  assert.match(navJs, /class="nav-bell-icon"/);
  assert.doesNotMatch(navJs, /fa-bell-o/);
  assert.doesNotMatch(feedRenderJs, /window\.prompt\('Edit post'/);
  assert.doesNotMatch(feedRenderJs, /confirm\('Delete this post\?'\)/);
  assert.match(feedRenderJs, /post-edit-form/);
  assert.match(feedRenderJs, /post-delete-confirm/);
});
