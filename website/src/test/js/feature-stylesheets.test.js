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
