import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const nav = readFileSync('website/src/main/resources/static/js/components/nav.js', 'utf8');
const mainCss = readFileSync('website/src/main/resources/static/css/main.css', 'utf8');
const surviveCss = readFileSync('website/src/main/resources/static/css/survive.css', 'utf8');

test('shared navigation uses one flat christopherbell.dev bar with dynamic theme tone and no console chrome', () => {
  assert.match(nav, /void-console-nav/);
  assert.match(nav, /theme-toggle-btn/);
  assert.match(nav, /navbar-light/);
  assert.match(nav, /navbar-dark/);
  assert.match(nav, /aria-label="christopherbell\.dev home">christopherbell\.dev<\/a>/);
  assert.doesNotMatch(nav, /Signal Online/);
  assert.doesNotMatch(nav, /Void channel \/ public/);
  assert.doesNotMatch(nav, /void-nav-status-row/);
  assert.doesNotMatch(nav, /void-signal-dot/);
  assert.doesNotMatch(nav, /void-brand-mark/);
});

test('main stylesheet defines dark default tokens, light theme override, and removes blinking dot rules', () => {
  assert.match(mainCss, /color-scheme:\s*dark;/);
  assert.match(mainCss, /--cb-bg:\s*#1c211f;/);
  assert.match(mainCss, /--cb-surface:\s*#222825;/);
  assert.match(mainCss, /--cb-ink:\s*#edeadf;/);
  assert.match(mainCss, /:root\[data-theme="light"\]:not\(:has\(body\.survive-page\)\)/);
  assert.match(mainCss, /color-scheme:\s*light;/);
  assert.match(mainCss, /--cb-bg:\s*#f8f7f1;/);
  assert.doesNotMatch(mainCss, /\.void-signal-dot\s*\{/);
  assert.doesNotMatch(mainCss, /@keyframes\s+voidSignalBlink\s*\{/);
  assert.doesNotMatch(mainCss, /\.void-nav-status-row\s*\{/);
  assert.doesNotMatch(mainCss, /\.void-brand-mark\s*\{/);
});

test('survive stylesheet isolates its dark shell and light mobile toggler icon', () => {
  assert.match(surviveCss, /body\.survive-page\s*\{[^}]*background:\s*#070b10;/s);
  assert.match(surviveCss, /\.survive-page #nav \.navbar-toggler-icon\s*\{/);
});

test('back-office stylesheet uses Quiet border tokens instead of legacy slate rgba literals', () => {
  const backOfficeCss = readFileSync('website/src/main/resources/static/css/back-office.css', 'utf8');
  assert.doesNotMatch(backOfficeCss, /rgba\(\s*23\s*,\s*32\s*,\s*42/i);
  assert.match(backOfficeCss, /var\(--cb-border\)/);
  assert.match(backOfficeCss, /var\(--cb-border-strong\)/);
  assert.match(backOfficeCss, /color-mix\(in srgb, var\(--cb-border\) 80%, transparent\)/);
});
