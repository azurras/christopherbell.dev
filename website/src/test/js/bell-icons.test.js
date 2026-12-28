import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const resources = new URL('../../main/resources/', import.meta.url);

function staticAsset(publicPath) {
  return readFileSync(new URL(`static${publicPath}`, resources));
}

function assertSquarePng(bytes, size) {
  assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.equal(bytes.toString('ascii', 12, 16), 'IHDR');
  assert.equal(bytes.readUInt32BE(16), size);
  assert.equal(bytes.readUInt32BE(20), size);
}

test('the tab icon uses the navigation bell and adapts to the browser color scheme', () => {
  const bell = staticAsset('/images/bell.svg').toString();
  const icon = staticAsset('/images/icon.svg').toString();
  const outline = bell.match(/<path\b[^>]*\sd="([^"]+)"/)[1];
  assert.ok(icon.includes(`d="${outline}"`), 'missing navigation bell outline');
  assert.match(icon, /<circle\b/);
  assert.doesNotMatch(icon, /<(?:text|rect)\b/);
  const [light, dark] = icon.split(/@media\s*\(prefers-color-scheme:\s*dark\)/i);
  assert.ok(dark, 'missing dark browser palette');
  assert.match(light, /#272b25/i);
  assert.match(light, /#ae442c/i);
  assert.match(dark, /#edeadf/i);
  assert.match(dark, /#e58c6f/i);
});

test('the ICO fallback includes small, medium and large tab frames', () => {
  const ico = staticAsset('/favicon.ico');
  assert.equal(ico.readUInt16LE(2), 1);
  const widths = [];
  for (let index = 0; index < ico.readUInt16LE(4); index++) {
    const entry = 6 + index * 16;
    const width = ico[entry];
    assert.equal(ico[entry + 1], width);
    const length = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);
    assert.ok(offset + length <= ico.length);
    assertSquarePng(ico.subarray(offset, offset + length), width);
    widths.push(width);
  }
  assert.deepEqual(widths.sort((a, b) => a - b), [16, 32, 48]);
});

test('the app manifest and touch link offer images at their declared sizes', () => {
  const { icons } = JSON.parse(staticAsset('/manifest.webmanifest').toString());
  assert.ok(icons.some(icon => icon.src === '/images/icon.svg'
    && icon.type === 'image/svg+xml' && icon.sizes === 'any'));
  for (const size of [192, 512]) {
    const png = icons.find(icon => icon.type === 'image/png' && icon.sizes === `${size}x${size}`);
    assert.ok(png, `missing ${size}px app icon`);
    assert.match(png.src, /^\/images\/[\w-]+\.png$/);
    assertSquarePng(staticAsset(png.src), size);
  }
  const preview = readFileSync(new URL('templates/fragments/social-preview.html', resources), 'utf8');
  const touchLink = preview.match(/<link\b[^>]*rel="apple-touch-icon"[^>]*>/)?.[0];
  assert.ok(touchLink, 'missing touch icon');
  assert.match(touchLink, /sizes="180x180"/);
  assert.match(touchLink, /th:href="@\{\/images\/apple-touch-icon\.png\}"/);
  assertSquarePng(staticAsset('/images/apple-touch-icon.png'), 180);
});
