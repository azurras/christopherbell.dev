import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const nav = readFileSync('website/src/main/resources/static/js/components/nav.js', 'utf8');
const mainCss = readFileSync('website/src/main/resources/static/css/main.css', 'utf8');
const surviveCss = readFileSync('website/src/main/resources/static/css/survive.css', 'utf8');

test('shared navigation uses one flat light christopherbell.dev bar without Void console chrome', () => {
  assert.match(nav, /navbar-light void-console-nav/);
  assert.match(nav, /aria-label="christopherbell\.dev home">christopherbell\.dev<\/a>/);
  assert.doesNotMatch(nav, /navbar-dark/);
  assert.doesNotMatch(nav, /Signal Online/);
  assert.doesNotMatch(nav, /Void channel \/ public/);
  assert.doesNotMatch(nav, /void-nav-status-row/);
  assert.doesNotMatch(nav, /void-signal-dot/);
  assert.doesNotMatch(nav, /void-brand-mark/);
});

test('main stylesheet defines light minimalist tokens and removes blinking status dot rules', () => {
  assert.match(mainCss, /--cb-bg:\s*#fafafa;/);
  assert.match(mainCss, /--cb-surface:\s*#ffffff;/);
  assert.match(mainCss, /--cb-ink:\s*#111827;/);
  assert.doesNotMatch(mainCss, /\.void-signal-dot\s*\{/);
  assert.doesNotMatch(mainCss, /@keyframes\s+voidSignalBlink\s*\{/);
  assert.doesNotMatch(mainCss, /\.void-nav-status-row\s*\{/);
  assert.doesNotMatch(mainCss, /\.void-brand-mark\s*\{/);
});

test('survive stylesheet isolates its dark shell and light mobile toggler icon', () => {
  assert.match(surviveCss, /body\.survive-page\s*\{[^}]*background:\s*#070b10;/s);
  assert.match(surviveCss, /\.survive-page #nav \.navbar-toggler-icon\s*\{/);
});
