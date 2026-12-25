import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyAutocompleteSuggestion,
  buildAutocompleteSuggestions,
  extractActiveTrigger,
} from '../../main/resources/static/js/lib/composer-autocomplete.js';

test('extractActiveTrigger detects @mention and #topic tokens at word boundaries', () => {
  assert.deepEqual(extractActiveTrigger('Hello @al', 9), {
    kind: 'mention',
    prefix: '@',
    query: 'al',
    start: 6,
    end: 9,
  });
  assert.deepEqual(extractActiveTrigger('#void', 5), {
    kind: 'topic',
    prefix: '#',
    query: 'void',
    start: 0,
    end: 5,
  });
  assert.equal(extractActiveTrigger('email@domain', 12), null);
  assert.equal(extractActiveTrigger('@', 1), null);
  assert.equal(extractActiveTrigger('#', 1), null);
});

test('applyAutocompleteSuggestion replaces only the active token and adds a space', () => {
  const trigger = extractActiveTrigger('hi @al world', 6);
  const result = applyAutocompleteSuggestion('hi @al world', trigger, '@alice');
  assert.equal(result.text, 'hi @alice  world');
  assert.equal(result.cursor, 10);
});

test('buildAutocompleteSuggestions maps people and topics safely', () => {
  const mentionItems = buildAutocompleteSuggestions(
    { kind: 'mention', prefix: '@', query: 'a' },
    { people: [{ username: 'alice' }, { username: '  ' }, null] },
  );
  assert.deepEqual(mentionItems, [{ value: 'alice', label: '@alice', meta: 'Person' }]);

  const topicItems = buildAutocompleteSuggestions(
    { kind: 'topic', prefix: '#', query: 'v' },
    { topics: [{ canonical: 'void', display: '#void', postCount: 4 }] },
  );
  assert.deepEqual(topicItems, [{ value: 'void', label: '#void', meta: '4 posts' }]);
});
