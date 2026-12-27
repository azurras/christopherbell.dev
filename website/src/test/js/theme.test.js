import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  nextThemeMode,
  normalizeThemeMode,
  readStoredThemeMode,
  resolveTheme,
} from '../../main/resources/static/js/lib/theme.js';

function fakeEnv(storedValue = null, prefersLight = false) {
  const store = new Map();
  if (storedValue !== null) {
    store.set(THEME_STORAGE_KEY, storedValue);
  }
  const metaAttrs = new Map();
  const rootDataset = {};
  return {
    store,
    rootDataset,
    metaAttrs,
    doc: {
      documentElement: { dataset: rootDataset },
      querySelector(selector) {
        if (selector === 'meta[name="theme-color"]') {
          return { setAttribute: (k, v) => metaAttrs.set(k, v) };
        }
        return null;
      },
    },
    win: {
      matchMedia: () => ({ matches: prefersLight }),
    },
    storage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
    },
  };
}

test('normalizeThemeMode defaults invalid values to dark', () => {
  assert.equal(normalizeThemeMode(null), 'dark');
  assert.equal(normalizeThemeMode('sepia'), 'dark');
  assert.equal(normalizeThemeMode('light'), 'light');
  assert.equal(normalizeThemeMode('system'), 'system');
});

test('nextThemeMode cycles dark -> light -> system -> dark', () => {
  assert.equal(nextThemeMode('dark'), 'light');
  assert.equal(nextThemeMode('light'), 'system');
  assert.equal(nextThemeMode('system'), 'dark');
});

test('resolveTheme honors system preference only in system mode', () => {
  assert.equal(resolveTheme('dark', true), 'dark');
  assert.equal(resolveTheme('light', false), 'light');
  assert.equal(resolveTheme('system', true), 'light');
  assert.equal(resolveTheme('system', false), 'dark');
});

test('applyTheme persists mode, sets data attributes, and updates theme-color', () => {
  const env = fakeEnv(null, true);
  assert.equal(readStoredThemeMode(env.storage), 'dark');

  assert.deepEqual(applyTheme('light', env), { mode: 'light', resolved: 'light' });
  assert.equal(env.store.get(THEME_STORAGE_KEY), 'light');
  assert.equal(env.rootDataset.themeMode, 'light');
  assert.equal(env.rootDataset.theme, 'light');
  assert.equal(env.metaAttrs.get('content'), '#f8f7f1');

  assert.deepEqual(applyTheme('system', env), { mode: 'system', resolved: 'light' });
  assert.equal(env.metaAttrs.get('content'), '#f8f7f1');

  env.win.matchMedia = () => ({ matches: false });
  assert.deepEqual(applyTheme('system', env), { mode: 'system', resolved: 'dark' });
  assert.equal(env.metaAttrs.get('content'), '#1c211f');
});

test('theme-init script is synchronous, CSP-safe, and loaded once per template', () => {
  const initScript = readFileSync('website/src/main/resources/static/js/theme-init.js', 'utf8');
  assert.match(initScript, /cbellTheme/);
  assert.match(initScript, /prefers-color-scheme: light/);
  assert.match(initScript, /theme-color/);
  assert.match(initScript, /#f8f7f1/);
  assert.match(initScript, /#1c211f/);
  assert.doesNotMatch(initScript, /#fafafa|#0f1115/i);

  const socialPreview = readFileSync(
    'website/src/main/resources/templates/fragments/social-preview.html',
    'utf8',
  );
  assert.match(socialPreview, /<meta name="theme-color"[\s\S]*\/js\/theme-init\.js/);

  for (const file of [
    'website/src/main/resources/templates/error/404.html',
    'website/src/main/resources/templates/void/topic.html',
  ]) {
    const html = readFileSync(file, 'utf8');
    assert.match(html, /\/js\/theme-init\.js/);
  }

  const error404 = readFileSync('website/src/main/resources/templates/error/404.html', 'utf8');
  assert.match(error404, /<meta name="theme-color" content="#1c211f"/);
  assert.match(error404, /\/css\/quiet\.css/);
  assert.match(error404, /quiet-page/);
  assert.doesNotMatch(error404, /#fafafa|#0f1115/i);
});
