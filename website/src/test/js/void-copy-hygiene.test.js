import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const SCOPED_FILES = [
  'website/src/main/resources/templates/void/index.html',
  'website/src/main/resources/templates/void/explore.html',
  'website/src/main/resources/templates/void/topic.html',
  'website/src/main/resources/templates/post.html',
  'website/src/main/resources/templates/post-vanished.html',
  'website/src/main/resources/templates/messages.html',
  'website/src/main/resources/templates/notifications.html',
  'website/src/main/resources/templates/profile.html',
  'website/src/main/resources/templates/user.html',
  'website/src/main/resources/templates/index.html',
  'website/src/main/resources/templates/whatsforlunch.html',
  'website/src/main/resources/templates/restaurant.html',
  'website/src/main/resources/templates/zip-coordinates.html',
  'website/src/main/resources/templates/canes-box-tracker.html',
  'website/src/main/resources/static/js/home-feed.js',
  'website/src/main/resources/static/js/void-discovery.js',
  'website/src/main/resources/static/js/post.js',
  'website/src/main/resources/static/js/messages.js',
  'website/src/main/resources/static/js/notifications.js',
  'website/src/main/resources/static/js/lib/composer-preview.js',
  'website/src/main/resources/static/js/lib/thread-navigation.js',
  'website/src/main/resources/static/js/profile.js',
  'website/src/main/resources/static/js/user-feed.js',
];

const BANNED_PHRASES = [
  'Send a signal',
  'Explore the signal',
  'Public signal map',
  'Private signal',
  'Private signals',
  'Signal rail',
  'Signal log',
  'Signal lost',
  'Signal controls',
  'Just transmitted',
  'Other transmitters',
  'Shared frequencies',
  'Still resonating',
  'like what resonates',
  'Three signals',
  'Restaurant signal',
  'Public signal',
  'Your signal',
  'Location signal',
  'Encrypted by session',
  'Live while open',
  'Preview appears as you type',
  'Loading thread signal',
  'Loading signals',
  'No signals yet',
  'No signal selected',
  'Temporary 24-hour social feed',
  'This thread is quiet for now',
  'vanished into the Void',
  'corner of the Void',
  'Chicken signal',
  'One Metro Signal',
  'Untitled signal',
];

test('scoped templates and Void scripts contain no banned slop phrases', () => {
  const hits = [];
  for (const relativePath of SCOPED_FILES) {
    const content = fs.readFileSync(relativePath, 'utf8');
    const lower = content.toLowerCase();
    for (const phrase of BANNED_PHRASES) {
      if (lower.includes(phrase.toLowerCase())) {
        hits.push(`${relativePath}: "${phrase}"`);
      }
    }
  }
  assert.deepEqual(hits, [], `Found banned copy:\n${hits.join('\n')}`);
});
