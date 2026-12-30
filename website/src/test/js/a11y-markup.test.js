import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('main stylesheet includes visible focus states for Void controls', () => {
  const css = fs.readFileSync('website/src/main/resources/static/css/main.css', 'utf8');

  assert.match(css, /:focus-visible/);
  assert.match(css, /\.post-action:focus-visible/);
  assert.match(css, /\.void-thread-control:focus-visible/);
  assert.match(css, /\.post-rich-image-trigger:hover,\r?\n\.post-rich-image-trigger:focus-visible/);
});

test('Cane’s index cards stack into a shrinkable column on mobile', () => {
  const css = fs.readFileSync('website/src/main/resources/static/css/tools.css', 'utf8');
  const mobileRules = css.match(/@media \(max-width: 720px\)\s*{([\s\S]*?)\n}/)?.[1] ?? '';

  assert.match(mobileRules, /\.canes-box-index-grid[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);
});

test('post template exposes thread controls as a labelled group', () => {
  const html = fs.readFileSync('website/src/main/resources/templates/post.html', 'utf8');

  assert.match(html, /role="group" aria-label="Thread controls"/);
});

test('image lightbox keeps keyboard behavior in its module', () => {
  const script = fs.readFileSync('website/src/main/resources/static/js/lib/image-lightbox.js', 'utf8');

  assert.match(script, /keyEvent\.key === 'Escape'/);
  assert.match(script, /keyEvent\.key !== 'Tab'/);
});

test('back office keeps a single main landmark without Command Center', () => {
  const html = fs.readFileSync('website/src/main/resources/templates/back-office.html', 'utf8');

  assert.doesNotMatch(html, /command-center/);
  assert.equal((html.match(/<main\b/g) || []).length, 1);
});

test('WFL decision console is labelled, non-ranked, and keyboard visible', () => {
  const html = fs.readFileSync(
    'website/src/main/resources/templates/whatsforlunch.html', 'utf8');
  const css = fs.readFileSync(
    'website/src/main/resources/static/css/whats-for-lunch.css', 'utf8');
  const script = fs.readFileSync(
    'website/src/main/resources/static/js/whats-for-lunch.js', 'utf8');

  assert.equal((html.match(/<main\b/g) || []).length, 1);
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.match(html, /<main[^>]+aria-labelledby="lunchTitle"/);
  assert.match(html, /class="[^"]*lunch-void-page/);
  assert.match(script, /class="lunch-weighting-note"/);
  assert.match(script, /Member approval influences the draw\. Every eligible restaurant stays in the mix\./);
  assert.doesNotMatch(script, /lunch-pick-rank/);
  assert.match(css, /\.lunch-void-page [^{]+:focus-visible/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(
    css,
    /\.lunch-void-page p\.lunch-vote-summary,\s*\.lunch-void-page \.lunch-vote-summary p\s*{[^}]*color:\s*var\(--lunch-void-teal\)/s,
  );
});

test('restaurant profile uses the accessible Void profile shell', () => {
  const html = fs.readFileSync(
    'website/src/main/resources/templates/restaurant.html', 'utf8');
  const css = fs.readFileSync(
    'website/src/main/resources/static/css/whats-for-lunch.css', 'utf8');

  assert.equal((html.match(/<main\b/g) || []).length, 1);
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.match(html, /<main[^>]+aria-labelledby="restaurantTitle"/);
  assert.match(html, /class="[^"]*lunch-void-page[^"]*restaurant-profile-page/);
  assert.match(html, /<article class="restaurant-profile-void"/);
  assert.match(html, /id="restaurant-member-controls"[\s\S]*?aria-live="polite"/);
  assert.match(html, /Sign in to vote or favorite this restaurant\./);
  assert.match(html, /type="application\/ld\+json"/);
  assert.match(css, /\.lunch-void-page \.restaurant-profile-void/);
  assert.match(
    css,
    /\.lunch-void-page \.restaurant-vote-value\s*{[^}]*white-space:\s*normal[^}]*overflow-wrap:\s*anywhere/s,
  );
  assert.match(
    css,
    /@media \(max-width: 767\.98px\)\s*{[\s\S]*\.lunch-void-page \.restaurant-vote-value\s*{[^}]*font-size:\s*1\.625rem/,
  );
  assert.match(css, /\.lunch-void-page [^{]+:focus-visible/);
  assert.match(
    css,
    /\.lunch-void-page \.lunch-vote-button\[aria-pressed="true"\]\s*{[^}]*background:/s,
  );
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('WFL list vote controls are scoped, wrapping, and keyboard visible', () => {
  const css = fs.readFileSync(
    'website/src/main/resources/static/css/main.css', 'utf8');

  assert.match(
    css,
    /\.wfl-list-card \.lunch-vote-control\s*{[^}]*display:\s*flex[^}]*flex-wrap:\s*wrap/s,
  );
  assert.match(
    css,
    /\.wfl-list-card \.lunch-vote-button:focus-visible\s*{[^}]*outline:/s,
  );
  assert.match(
    css,
    /\.wfl-list-card \.lunch-vote-button\[aria-pressed="true"\]\s*{[^}]*background:/s,
  );
});

test('Void keeps accessible inline discovery and topic controls without an Explore page', () => {
  const directory = 'website/src/main/resources/templates/void';
  assert.equal(fs.existsSync(directory + '/explore.html'), false);
  const feed = fs.readFileSync(directory + '/index.html', 'utf8');
  assert.match(feed, /<label[^>]+for="voidSearchInput"/);
  assert.match(feed, /aria-labelledby="voidRailTopicsHeading"/);
  assert.match(feed, /aria-labelledby="voidRailPeopleHeading"/);

  const topic = fs.readFileSync(directory + '/topic.html', 'utf8');
  assert.match(topic, /aria-labelledby="voidTopicTitle"/);
  assert.match(topic, /aria-live="polite"/);
  assert.match(topic, /data-discovery-action="retry"/);
  assert.match(topic, /data-discovery-action="more"/);
  assert.match(topic, /<a[^>]+href="\/void"[^>]*>[^<]*Void<\/a>/);
});

test('every button declares its intended type explicitly', () => {
  const files = [
    'website/src/main/resources/templates/post.html',
    'website/src/main/resources/templates/messages.html',
    'website/src/main/resources/templates/void/index.html',
    'website/src/main/resources/static/js/lib/feed-render.js',
  ];

  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const ambiguousButtons = [...source.matchAll(/<button\b[^>]*>/gi)]
      .map((match) => match[0])
      .filter((button) => !/\btype=(?:"[^"]+"|'[^']+')/i.test(button));
    assert.deepEqual(ambiguousButtons, [], `${file} has buttons without an explicit type`);
  }
});

test('authentication forms provide stable names and autocomplete purposes', () => {
  const expectations = new Map([
    ['login.html', ['name="email" autocomplete="username"', 'name="password" autocomplete="current-password"']],
    ['signup.html', [
      'name="email" autocomplete="email"',
      'name="username" autocomplete="username"',
      'name="firstName" autocomplete="given-name"',
      'name="lastName" autocomplete="family-name"',
      'name="password" autocomplete="new-password"',
    ]],
    ['forgot-password.html', ['name="email" autocomplete="email"']],
    ['reset-password.html', [
      'name="password" autocomplete="new-password"',
      'name="confirmPassword" autocomplete="new-password"',
    ]],
  ]);

  for (const [name, attributes] of expectations) {
    const html = fs.readFileSync(`website/src/main/resources/templates/${name}`, 'utf8');
    assert.match(html, /<form\b[^>]*method="post"/i);
    for (const attribute of attributes) {
      assert.match(html, new RegExp(attribute));
    }
  }
});

test('templates omit Bootstrap bundle scripts and data-bs attributes', () => {
  const templates = [
    'back-office.html',
    'forgot-password.html',
    'login.html',
    'messages.html',
    'notifications.html',
    'post.html',
    'profile.html',
    'reset-password.html',
    'signup.html',
    'user.html',
  ];

  for (const name of templates) {
    const html = fs.readFileSync(`website/src/main/resources/templates/${name}`, 'utf8');
    assert.doesNotMatch(
      html,
      /\/webjars\/bootstrap\//,
      `${name} must not load Bootstrap WebJar assets`,
    );
    assert.doesNotMatch(
      html,
      /\bdata-bs-/,
      `${name} must not rely on data-bs-* attributes`,
    );
  }
});
