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

test('command center shell exposes labelled regions and an accessible action dialog', () => {
  const html = fs.readFileSync('website/src/main/resources/templates/fragments/command-center.html', 'utf8');
  const css = fs.readFileSync(
    'website/src/main/resources/static/css/command-center.css', 'utf8');

  assert.match(html, /id="commandCenterRoot"[^>]*class="[^"]*d-none/);
  assert.match(html, /aria-labelledby="commandCenterTitle"/);
  assert.match(html, /id="commandCenterUnavailable"[^>]+role="status"[^>]+hidden/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /aria-live="assertive"/);
  assert.match(html, /<dialog[^>]+id="commandActionDialog"/);
  assert.match(html, /<label[^>]+for="commandActionPassword"/);
  assert.match(html, /<label[^>]+for="commandActionPhrase"/);
  assert.match(html, /id="commandDialogStatus"[^>]+aria-live="assertive"/);
  assert.match(html, /aria-label="Server log level"/);
  assert.match(html, /aria-label="Search server logs literally"/);
  assert.match(html, /id="commandDangerZone"/);
  assert.match(html, /<div class="command-center-health">\s*<div[^>]+aria-live="polite"[^>]*>\s*<span id="commandHealthBadge"[\s\S]*?<\/div>\s*<span id="commandSampleAge"/);
  assert.match(css, /\.command-center-section button:focus-visible/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('back office links admins to in-page Command Center controls', () => {
  const html = fs.readFileSync('website/src/main/resources/templates/back-office.html', 'utf8');

  assert.match(html, /href="#command-center"/);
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

test('back office Music permissions expose labelled read and write controls', () => {
  const html = fs.readFileSync('website/src/main/resources/templates/back-office.html', 'utf8');

  assert.match(html, /id="musicPermissionsTemplate"/);
  assert.match(html, /id="musicReadPermission"[^>]+data-music-permission="read"/);
  assert.match(html, /<label[^>]+for="musicReadPermission">Listen to Music<\/label>/);
  assert.match(html, /id="musicWritePermission"[^>]+data-music-permission="write"/);
  assert.match(html, /<label[^>]+for="musicWritePermission">Manage Music<\/label>/);
});

test('Void Explore exposes permanent sections and gates expiration sections by config', () => {
  const html = fs.readFileSync('website/src/main/resources/templates/void/explore.html', 'utf8');

  for (const section of ['new', 'topics', 'people']) {
    assert.match(html, new RegExp(`data-discovery-section="${section}"`));
  }
  for (const section of ['fading', 'revived']) {
    assert.match(
      html,
      new RegExp(`data-discovery-section="${section}"[^>]*th:if="\\$\\{postExpirationEnabled\\}"`));
  }
  assert.match(html, /aria-labelledby="voidExploreTitle"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /data-discovery-action="retry"/);
  assert.match(html, /data-discovery-action="more"/);
});

test('every button declares its intended type explicitly', () => {
  const files = [
    'website/src/main/resources/templates/post.html',
    'website/src/main/resources/templates/messages.html',
    'website/src/main/resources/templates/music.html',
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

  const music = fs.readFileSync('website/src/main/resources/templates/music.html', 'utf8');
  assert.equal(
    (music.match(/<button\b[^>]*value="cancel"[^>]*formnovalidate[^>]*>/g) || []).length,
    2,
    'dialog Cancel submitters must bypass unrelated required-field validation'
  );
});

test('The Bell archive pages expose one main landmark and one page heading', () => {
  for (const name of ['index', 'tony']) {
    const html = fs.readFileSync(`website/src/main/resources/templates/thebell/${name}.html`, 'utf8');
    assert.equal((html.match(/<main\b/g) || []).length, 1);
    assert.equal((html.match(/<h1\b/g) || []).length, 1);
    for (const link of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) {
      assert.match(link[0], /rel="noopener noreferrer"/);
    }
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
