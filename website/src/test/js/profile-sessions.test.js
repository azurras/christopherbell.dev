import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { API } from '../../main/resources/static/js/lib/api.js';

test('API.accounts.revokeAllSessions points to the CSRF-protected endpoint', () => {
  assert.equal(API.accounts.revokeAllSessions, '/api/accounts/2026-07-29/sessions/revoke-all');
});

test('profile Account tab includes Quiet Sessions card and Sign out all devices button', () => {
  const html = readFileSync(
    new URL('../../main/resources/templates/profile.html', import.meta.url),
    'utf8',
  );
  const js = readFileSync(
    new URL('../../main/resources/static/js/profile.js', import.meta.url),
    'utf8',
  );
  assert.match(html, /id="profileSessionsTitle"[^>]*>Sessions<\/h2>/);
  assert.match(html, /id="signOutAllDevicesBtn"[^>]*>Sign out all devices<\/button>/);
  assert.match(html, /id="profileSessionsStatus"/);
  assert.match(js, /API\.accounts\.revokeAllSessions/);
  assert.match(js, /window\.confirm\(/);
  assert.match(js, /clearAuthState\(\)/);
  assert.match(js, /window\.location\.href\s*=\s*'\/login'/);
});
