import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const RESOURCES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../main/resources',
);

async function resource(relativePath) {
  return readFile(path.join(RESOURCES, relativePath), 'utf8').catch(() => '');
}

test('feature-only selectors have one dedicated stylesheet owner', async () => {
  const [
    main,
    backOffice,
    messages,
    tools,
    voidDiscovery,
    commandCenter,
    sharedFolder,
    siteMediaPlayer,
    whatsForLunch,
    voidStyles,
    profileStyles,
  ] = await Promise.all([
    resource('static/css/main.css'),
    resource('static/css/back-office.css'),
    resource('static/css/messages.css'),
    resource('static/css/tools.css'),
    resource('static/css/void-discovery.css'),
    resource('static/css/command-center.css'),
    resource('static/css/shared-folder.css'),
    resource('static/css/site-media-player.css'),
    resource('static/css/whats-for-lunch.css'),
    resource('static/css/void.css'),
    resource('static/css/profile.css'),
  ]);
  const ownership = [
    ['.admin-dashboard-grid', backOffice],
    ['.void-messages-page', messages],
    ['.canes-box-index-grid', tools],
    ['.vin-decoder-shell', tools],
    ['.zip-coordinate-main', tools],
    ['.void-discovery-hero', voidDiscovery],
    ['.command-center-section', commandCenter],
    ['.shared-folder-main', sharedFolder],
    ['.site-media-player-host', siteMediaPlayer],
    ['.lunch-void-page', whatsForLunch],
    ['.restaurant-profile-void', whatsForLunch],
    ['.lunch-panel', whatsForLunch],
    ['.wfl-secondary-nav', whatsForLunch],
    ['.feed-toolbar', voidStyles],
    ['.composer-autocomplete', voidStyles],
    ['.shortcuts-modal-overlay', voidStyles],
    ['.profile-shell', profileStyles],
    ['.user-profile-shell', profileStyles],
  ];

  for (const [selector, owner] of ownership) {
    assert.doesNotMatch(main, new RegExp(selector.replace('.', '\\.')));
    assert.match(owner, new RegExp(selector.replace('.', '\\.')));
  }
});

test('feature templates link their versioned dedicated stylesheets', async () => {
  const templates = [
    ['templates/index.html', 'quiet.css'],
    ['templates/void/index.html', 'quiet.css'],
    ['templates/canes-box-tracker.html', 'quiet.css'],
    ['templates/post.html', 'quiet.css'],
    ['templates/post-vanished.html', 'quiet.css'],
    ['templates/profile.html', 'quiet.css'],
    ['templates/user.html', 'quiet.css'],
    ['templates/messages.html', 'quiet.css'],
    ['templates/notifications.html', 'quiet.css'],
    ['templates/whatsforlunch.html', 'quiet.css'],
    ['templates/wfl-list.html', 'quiet.css'],
    ['templates/restaurant.html', 'quiet.css'],
    ['templates/login.html', 'quiet.css'],
    ['templates/signup.html', 'quiet.css'],
    ['templates/forgot-password.html', 'quiet.css'],
    ['templates/reset-password.html', 'quiet.css'],
    ['templates/report.html', 'quiet.css'],
    ['templates/void/explore.html', 'quiet.css'],
    ['templates/void/topic.html', 'quiet.css'],
    ['templates/blog.html', 'quiet.css'],
    ['templates/back-office.html', 'quiet.css'],
    ['templates/shared-folder.html', 'quiet.css'],
    ['templates/music.html', 'quiet.css'],
    ['templates/site-monitor.html', 'quiet.css'],
    ['templates/vin-decoder.html', 'quiet.css'],
    ['templates/zip-coordinates.html', 'quiet.css'],
    ['templates/back-office.html', 'command-center.css'],
    ['templates/back-office.html', 'back-office.css'],
    ['templates/messages.html', 'messages.css'],
    ['templates/notifications.html', 'messages.css'],
    ['templates/vin-decoder.html', 'tools.css'],
    ['templates/zip-coordinates.html', 'tools.css'],
    ['templates/canes-box-tracker.html', 'tools.css'],
    ['templates/site-monitor.html', 'tools.css'],
    ['templates/shared-folder.html', 'shared-folder.css'],
    ['templates/void/explore.html', 'void-discovery.css'],
    ['templates/void/topic.html', 'void-discovery.css'],
    ['templates/whatsforlunch.html', 'whats-for-lunch.css'],
    ['templates/restaurant.html', 'whats-for-lunch.css'],
    ['templates/wfl-list.html', 'whats-for-lunch.css'],
    ['templates/void/index.html', 'void.css'],
    ['templates/void/explore.html', 'void.css'],
    ['templates/void/topic.html', 'void.css'],
    ['templates/post.html', 'void.css'],
    ['templates/post-vanished.html', 'void.css'],
    ['templates/user.html', 'void.css'],
    ['templates/profile.html', 'void.css'],
    ['templates/report.html', 'void.css'],
    ['templates/profile.html', 'profile.css'],
    ['templates/user.html', 'profile.css'],
  ];

  for (const [template, stylesheet] of templates) {
    const source = await resource(template);
    assert.match(source, new RegExp(
      `href="/css/${stylesheet.replace('.', '\\.')}"[^>]+th:href="@\\{/css/${stylesheet.replace('.', '\\.')}\\}"`,
    ));
  }
});

test('command center preserves the shared Void shell cascade', async () => {
  const source = await resource('templates/back-office.html');
  const featureStylesheet = source.indexOf('href="/css/command-center.css"');
  const sharedStylesheet = source.indexOf('href="/css/main.css"');

  assert.ok(featureStylesheet >= 0);
  assert.ok(sharedStylesheet >= 0);
  assert.ok(featureStylesheet < sharedStylesheet,
    'command-center.css must precede main.css so shared Void shell rules remain effective');
});

test('stylesheet ownership documentation names every split feature file', async () => {
  const readme = await resource('static/css/README.md');

  for (const stylesheet of [
    'quiet.css',
    'back-office.css',
    'messages.css',
    'tools.css',
    'command-center.css',
    'shared-folder.css',
    'site-media-player.css',
    'void-discovery.css',
    'whats-for-lunch.css',
    'void.css',
    'profile.css',
  ]) {
    const reference = String.fromCharCode(96) + stylesheet + String.fromCharCode(96);
    assert.ok(readme.includes(reference), `CSS README must document ${reference}`);
  }
});

test('main.css stays within the 45,000 byte LF budget and drops legacy light borders', async () => {
  const main = (await resource('static/css/main.css')).replace(/\r\n/g, '\n');
  const bytes = Buffer.byteLength(main, 'utf8');
  assert.ok(bytes <= 45_000, `main.css is ${bytes} bytes LF (limit 45,000)`);
  assert.doesNotMatch(main, /rgba\(23,\s*32,\s*42/);
});

test('all 23 extended templates load quiet.css after main.css with quiet-page and survive stays isolated', async () => {
  const extendedTemplates = [
    'templates/post.html',
    'templates/post-vanished.html',
    'templates/profile.html',
    'templates/user.html',
    'templates/messages.html',
    'templates/notifications.html',
    'templates/whatsforlunch.html',
    'templates/wfl-list.html',
    'templates/restaurant.html',
    'templates/login.html',
    'templates/signup.html',
    'templates/forgot-password.html',
    'templates/reset-password.html',
    'templates/report.html',
    'templates/void/explore.html',
    'templates/void/topic.html',
    'templates/blog.html',
    'templates/back-office.html',
    'templates/shared-folder.html',
    'templates/music.html',
    'templates/site-monitor.html',
    'templates/vin-decoder.html',
    'templates/zip-coordinates.html',
  ];

  for (const template of extendedTemplates) {
    const source = await resource(template);
    const mainIndex = source.indexOf('href="/css/main.css"');
    const quietIndex = source.indexOf('href="/css/quiet.css"');
    assert.ok(mainIndex >= 0, `${template} must link main.css`);
    assert.ok(quietIndex > mainIndex, `${template} must link quiet.css after main.css`);
    assert.match(source, /<body\b[^>]*\bclass="[^"]*\bquiet-page\b[^"]*"/);
  }

  const survive = await resource('templates/survive.html');
  assert.doesNotMatch(survive, /quiet\.css/);
  assert.doesNotMatch(survive, /\bquiet-page\b/);
});

test('Quiet palette drops legacy teal and blue accents across owned stylesheets and scopes font-size: 0', async () => {
  const legacyPattern = /rgba\(79,\s*209,\s*197|rgba\(117,\s*202,\s*185|rgba\(32,\s*91,\s*118|rgba\(15,\s*118,\s*110|#4fd1c5|#0f766e|#7ddccd|#4f7d4d|#dc3545|#b8fff0|#9fe7d8|#b91c1c/i;
  for (const file of [
    'static/css/main.css',
    'static/css/void.css',
    'static/css/profile.css',
    'static/css/messages.css',
    'static/css/whats-for-lunch.css',
  ]) {
    const css = await resource(file);
    assert.doesNotMatch(css, legacyPattern, `${file} must not keep legacy teal or blue colors`);
  }

  const main = await resource('static/css/main.css');
  assert.match(main, /body:not\(\.survive-page\)\s+\.btn-primary[\s\S]*--bs-btn-active-bg:\s*var\(--cb-accent-fill-hover\)/);

  const quiet = await resource('static/css/quiet.css');
  const zeroFontRules = quiet.match(/[^{}]*\{[^{}]*font-size\s*:\s*0\b[^{}]*\}/g) ?? [];
  assert.equal(zeroFontRules.length, 1);
  assert.doesNotMatch(zeroFontRules[0], /\.notification-btn/);
  assert.match(zeroFontRules[0], /\.command-palette-trigger/);
  assert.match(zeroFontRules[0], /\.theme-toggle-btn/);

  const wfl = await resource('static/css/whats-for-lunch.css');
  assert.match(wfl, /\.lunch-void-page\s*\{[^}]*background-color:\s*transparent;/s);
  assert.doesNotMatch(wfl, /\.lunch-void-page\s*\{[^}]*\bbackground:\s*transparent;/s);

  const voidCss = await resource('static/css/void.css');
  const gifBadgeRule = voidCss.match(/\.post-rich-gif-badge\s*\{[^}]*\}/);
  assert.ok(gifBadgeRule, 'void.css must define .post-rich-gif-badge');
  assert.doesNotMatch(gifBadgeRule[0], /var\(--cb-accent-hover\)/, 'fixed dark GIF badge scrim must use theme-invariant light ink');
  assert.match(gifBadgeRule[0], /color:\s*#edeadf\b/i);
});
