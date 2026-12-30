import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

function filesUnder(root) {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(root, entry.name);
    return entry.isDirectory() ? filesUnder(child) : [child];
  });
}

test('Bootstrap WebJar dependency and references are removed', () => {
  const build = fs.readFileSync('website/build.gradle.kts', 'utf8');
  assert.doesNotMatch(build, /org\.webjars:bootstrap/);

  const roots = [
    'website/src/main/resources',
    'website/src/main/java/dev/christopherbell/configuration/security',
  ];

  for (const file of roots.flatMap(filesUnder)) {
    if (!/\.(?:css|html|js|java|md)$/i.test(file)) {
      continue;
    }
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /\/webjars\/bootstrap\//i, file);
    assert.doesNotMatch(source, /cdn\.jsdelivr\.net\/npm\/bootstrap/i, file);
    assert.doesNotMatch(source, /\bdata-bs-[a-z-]+/i, file);
    assert.doesNotMatch(source, /window\.bootstrap\b/i, file);
    assert.doesNotMatch(source, /shown\.bs\.tab\b/i, file);
  }
});

test('restaurant website links allow only absolute HTTP(S) URLs', async () => {
  const { restaurantWebsiteUrl } = await import('../../main/resources/static/js/lib/restaurant-website.js');

  assert.equal(restaurantWebsiteUrl('https://example.com/menu'), 'https://example.com/menu');
  assert.equal(restaurantWebsiteUrl('http://example.com'), 'http://example.com/');
  assert.equal(restaurantWebsiteUrl('javascript:alert(1)'), null);
  assert.equal(restaurantWebsiteUrl('data:text/html,unsafe'), null);
  assert.equal(restaurantWebsiteUrl('/relative-path'), null);
});
