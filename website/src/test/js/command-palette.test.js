import assert from 'node:assert/strict';
import test from 'node:test';

import {
  STATIC_COMMANDS,
  buildLiveSearchItems,
  filterStaticCommands,
  isSafeInternalHref,
} from '../../main/resources/static/js/components/command-palette.js';

test('filterStaticCommands hides auth-only items when signed out and matches queries', () => {
  const anon = filterStaticCommands(STATIC_COMMANDS, '', { isSignedIn: false });
  assert.equal(anon.some(item => item.id === 'nav-messages'), false);
  assert.equal(anon.some(item => item.id === 'nav-notifications'), false);

  const authed = filterStaticCommands(STATIC_COMMANDS, 'messages', { isSignedIn: true });
  assert.deepEqual(authed.map(item => item.id), ['nav-messages']);

  const light = filterStaticCommands(STATIC_COMMANDS, 'light', { isSignedIn: false });
  assert.deepEqual(light.map(item => item.id), ['theme-light']);
});

test('the palette offers only the Void feed for discovery in both sign-in states', () => {
  for (const isSignedIn of [false, true]) {
    const commands = filterStaticCommands(STATIC_COMMANDS, 'void', { isSignedIn });
    assert.deepEqual(commands.map(command => command.href), ['/void']);
    assert.deepEqual(filterStaticCommands(STATIC_COMMANDS, 'explore', { isSignedIn }), []);
  }
});

test('buildLiveSearchItems adds quick DM only when signed in and encodes URL segments', () => {
  const payload = {
    people: [{ username: 'alice smith' }],
    topics: [{ canonical: 'music', display: 'Music' }],
    posts: [{ id: 'p/1', username: 'alice smith', text: 'hello\nworld' }],
  };
  const anonItems = buildLiveSearchItems(payload, { isSignedIn: false });
  assert.equal(anonItems.some(item => item.id.startsWith('dm-')), false);
  assert.equal(anonItems.find(item => item.id === 'topic-music').href, '/void/topic/music');
  assert.equal(anonItems.find(item => item.id === 'post-p/1').href, '/p/p%2F1');

  const authedItems = buildLiveSearchItems(payload, { isSignedIn: true });
  assert.equal(
    authedItems.find(item => item.id === 'dm-alice smith').href,
    '/messages?with=alice%20smith',
  );
});

test('isSafeInternalHref allows relative site paths and rejects protocol-relative or external URLs', () => {
  assert.equal(isSafeInternalHref('/void'), true);
  assert.equal(isSafeInternalHref('//evil.test'), false);
  assert.equal(isSafeInternalHref('https://evil.test'), false);
  assert.equal(isSafeInternalHref('javascript:alert(1)'), false);
});
