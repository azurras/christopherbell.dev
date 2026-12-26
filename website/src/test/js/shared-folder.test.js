import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { API } from '../../main/resources/static/js/lib/api.js';
import * as sharedFolder from '../../main/resources/static/js/lib/shared-folder.js';
import * as sharedFolderPage from '../../main/resources/static/js/shared-folder.js';
import {
  accountHasSharedFolderRead,
  accountHasSharedFolderWrite,
  breadcrumbItems,
  formatSharedFolderModifiedAt,
  formatSharedFolderSize,
  internalSharedFolderUrl,
  isSharedFolderAccessDenied,
  sharedFolderEntryKind,
  sortSharedFolderEntries,
  renderPreviewText,
  shouldActivateEntry,
  uploadProgressPercent,
  uploadIsTerminal,
  uploadResumeMatchesFile,
  uploadChunkSize,
  verifyCommittedUploadPrefix,
  retryUploadOperation,
  createUploadOperationGate,
  runUploadWorkflow,
  cancelUploadWorkflow,
  moveMutationPayload,
  mediaOutputProfile,
  mediaStatusMessage,
  waitForPlayableMediaJob,
  waitForTerminalMediaJob,
} from '../../main/resources/static/js/lib/shared-folder.js';

function searchPage(overrides = {}) {
  return {
    query: 'report', entries: [], nextCursor: null, generation: 7,
    snapshotCreatedAt: '2026-07-25T00:00:00Z', freshness: 'FRESH', partial: false,
    ...overrides,
  };
}

test('shared-folder API paths encode each decoded relative path once', () => {
  assert.equal(API.sharedFolder.entries('music/live set'),
    '/api/shared-folder/2026-07-17/entries?path=music%2Flive+set');
  assert.equal(API.sharedFolder.content('music/track.flac'),
    '/api/shared-folder/2026-07-17/content?path=music%2Ftrack.flac');
  assert.equal(API.sharedFolder.preview('notes/<draft>.txt'),
    '/api/shared-folder/2026-07-17/preview?path=notes%2F%3Cdraft%3E.txt');
  assert.equal(API.sharedFolder.media.fallback,
    '/api/shared-folder/2026-07-17/media/fallback');
  assert.equal(API.sharedFolder.media.job('job/id'),
    '/api/shared-folder/2026-07-17/media/jobs/job%2Fid');
  assert.equal(API.sharedFolder.media.stream('job/id'),
    '/api/shared-folder/2026-07-17/media/jobs/job%2Fid/stream');
  assert.equal(API.sharedFolder.radio.playback,
    '/api/shared-folder/2026-07-17/radio');
  assert.equal(API.sharedFolder.radio.duration,
    '/api/shared-folder/2026-07-17/radio/duration');
});

test('shared-folder radio control delegates playback and reports an empty station safely', async () => {
  assert.equal(typeof sharedFolderPage.bindSharedFolderRadioControl, 'function');
  const button = fakeButton();
  const statuses = [];
  let playCalls = 0;
  const bound = sharedFolderPage.bindSharedFolderRadioControl({
    button,
    playRadioFn: async () => {
      playCalls += 1;
      return { status: 'EMPTY', playback: null };
    },
    statusFn: message => statuses.push(message),
  });

  assert.equal(bound, true);
  await button.click();
  assert.equal(playCalls, 1);
  assert.equal(button.disabled, false);
  assert.deepEqual(statuses, [
    'Connecting to shared-folder radio…',
    'The shared-folder radio has no audio tracks yet.',
  ]);
});

test('shared-folder toolbar reports a rejected clipboard write without claiming success', async () => {
  const button = fakeButton();
  const statuses = [];
  let copiedText = null;

  const bound = sharedFolderPage.bindSharedFolderToolbarCopyControl({
    button,
    href: 'https://christopherbell.dev/shared?path=reports',
    clipboard: {
      async writeText(text) {
        copiedText = text;
        throw new Error('Permission denied');
      },
    },
    statusFn: message => statuses.push(message),
  });

  assert.equal(bound, true);
  await button.click();
  assert.equal(copiedText, 'https://christopherbell.dev/shared?path=reports');
  assert.deepEqual(statuses, [
    'Unable to copy the link. Copy it manually: https://christopherbell.dev/shared?path=reports',
  ]);
});

test('shared-folder toolbar reports when the clipboard API is unavailable', async () => {
  const button = fakeButton();
  const statuses = [];

  const bound = sharedFolderPage.bindSharedFolderToolbarCopyControl({
    button,
    href: 'https://christopherbell.dev/shared?path=reports',
    clipboard: null,
    statusFn: message => statuses.push(message),
  });

  assert.equal(bound, true);
  await button.click();
  assert.deepEqual(statuses, [
    'Unable to copy the link. Copy it manually: https://christopherbell.dev/shared?path=reports',
  ]);
});

test('shared-folder toolbar announces a link only after clipboard succeeds', async () => {
  const button = fakeButton();
  const statuses = [];
  let copiedText = null;

  const bound = sharedFolderPage.bindSharedFolderToolbarCopyControl({
    button,
    href: 'https://christopherbell.dev/shared?path=reports',
    clipboard: {
      async writeText(text) { copiedText = text; },
    },
    statusFn: message => statuses.push(message),
  });

  assert.equal(bound, true);
  await button.click();
  assert.equal(copiedText, 'https://christopherbell.dev/shared?path=reports');
  assert.deepEqual(statuses, ['Internal link copied']);
});

test('shared-folder search encodes queries and presents validated recursive results', () => {
  assert.equal(typeof API.sharedFolder.search, 'function');
  assert.equal(API.sharedFolder.search('plans & notes', 'opaque', 10),
    '/api/shared-folder/2026-07-17/search?query=plans+%26+notes&cursor=opaque&size=10');
  assert.equal(typeof sharedFolder.validateSharedFolderSearchResponse, 'function');
  assert.equal(typeof sharedFolder.sharedFolderSearchResultDescription, 'function');
  assert.equal(typeof sharedFolder.sharedFolderEntryParentPath, 'function');

  const response = sharedFolder.validateSharedFolderSearchResponse(searchPage({
    entries: [{
      name: 'report.txt', path: 'archive/2026/report.txt', type: 'FILE', size: 12,
      modifiedAt: '2026-07-25T00:00:00Z', previewKind: 'TEXT', observedToken: 'proof',
    }],
    nextCursor: 'next-page', partial: true,
  }));
  assert.deepEqual(response.entries.map(entry => entry.name), ['report.txt']);
  assert.equal(sharedFolder.sharedFolderEntryParentPath(response.entries[0]), 'archive/2026');
  assert.equal(sharedFolder.sharedFolderSearchResultDescription(response),
    '1 result for “report”. More results are available. Catalog coverage is partial.');
});

test('shared-folder search rejects every malformed result partition before row actions use it', () => {
  const validEntry = {
    name: 'report.txt', path: 'archive/2026/report.txt', type: 'FILE', size: 12,
    modifiedAt: '2026-07-25T00:00:00Z', previewKind: 'TEXT', observedToken: 'proof',
  };
  const invalidResponses = [
    ['blank query', searchPage({ query: '' })],
    ['whitespace query', searchPage({ query: ' ' })],
    ['untrimmed query', searchPage({ query: ' report' })],
    ['overlong query', searchPage({ query: 'x'.repeat(201) })],
    ['blank name', searchPage({ entries: [{ ...validEntry, name: '  ' }] })],
    ['untrimmed name', searchPage({ entries: [{ ...validEntry, name: ' report.txt' }] })],
    ['mismatched name', searchPage({ entries: [{ ...validEntry, name: 'target.txt' }] })],
    ['slash in name', searchPage({ entries: [{ ...validEntry, name: 'archive/report.txt' }] })],
    ['backslash in name', searchPage({ entries: [{ ...validEntry, name: 'archive\\report.txt' }] })],
    ['dot name', searchPage({ entries: [{ ...validEntry, name: '.' }] })],
    ['NUL in name', searchPage({ entries: [{ ...validEntry, name: 'report\0.txt' }] })],
    ['control character in name', searchPage({ entries: [{ ...validEntry, name: 'report\n.txt' }] })],
    ['C1 control character in name', {
      ...searchPage(),
      entries: [{ ...validEntry, name: 'report\u0085.txt', path: 'archive/2026/report\u0085.txt' }],
    }],
    ['empty path', searchPage({ entries: [{ ...validEntry, path: '' }] })],
    ['absolute path', searchPage({ entries: [{ ...validEntry, path: '/report.txt' }] })],
    ['empty path segment', searchPage({ entries: [{ ...validEntry, path: 'archive//report.txt' }] })],
    ['current-directory path segment', searchPage({ entries: [{ ...validEntry, path: 'archive/./report.txt' }] })],
    ['traversal path segment', searchPage({ entries: [{ ...validEntry, path: 'archive/../report.txt' }] })],
    ['backslash path separator', searchPage({ entries: [{ ...validEntry, path: 'archive\\report.txt' }] })],
    ['unknown entry type', searchPage({ entries: [{ ...validEntry, type: 'SYMLINK' }] })],
    ['fractional size', searchPage({ entries: [{ ...validEntry, size: 1.5 }] })],
    ['negative size', searchPage({ entries: [{ ...validEntry, size: -1 }] })],
    ['unsafe size', searchPage({ entries: [{ ...validEntry, size: Number.MAX_SAFE_INTEGER + 1 }] })],
    ['invalid timestamp', searchPage({ entries: [{ ...validEntry, modifiedAt: 'not-a-date' }] })],
    ['unknown preview kind', searchPage({ entries: [{ ...validEntry, previewKind: 'SCRIPT' }] })],
    ['directory preview kind', searchPage({ entries: [{ ...validEntry, type: 'DIRECTORY', previewKind: 'TEXT' }] })],
    ['invalid cursor', searchPage({ nextCursor: '' })],
    ['invalid generation', searchPage({ generation: 0 })],
    ['invalid snapshot timestamp', searchPage({ snapshotCreatedAt: 'nope' })],
    ['invalid freshness', searchPage({ freshness: 'MAGICAL' })],
    ['invalid partial flag', searchPage({ partial: 'false' })],
  ];

  invalidResponses.forEach(([name, response]) => {
    assert.throws(() => sharedFolder.validateSharedFolderSearchResponse(response),
      /invalid search response/i, name);
  });

  const validUnicodeName = 'Résumé final 2026.txt';
  const validUnicodeResponse = sharedFolder.validateSharedFolderSearchResponse(searchPage({
    query: 'résumé',
    entries: [{
      ...validEntry,
      name: validUnicodeName,
      path: `archive/${validUnicodeName}`,
    }],
  }));
  assert.equal(validUnicodeResponse.entries[0].name, validUnicodeName);
});

test('shared-folder search controller ignores stale results and clear restores the active folder', async () => {
  assert.equal(typeof sharedFolderPage.createSharedFolderSearchController, 'function');
  let resolveFirst;
  const rendered = [];
  const restoredPaths = [];
  const errors = [];
  const controller = sharedFolderPage.createSharedFolderSearchController({
    load: query => query === 'first'
      ? new Promise(resolve => { resolveFirst = resolve; })
      : Promise.resolve(searchPage({ query })),
    render: response => rendered.push(response.query),
    restore: async () => { restoredPaths.push('archive/2026'); return true; },
    onError: error => errors.push(error.message),
  });

  const first = controller.search('first');
  assert.equal(controller.active(), true);
  await controller.clear();
  assert.deepEqual(restoredPaths, ['archive/2026']);
  assert.equal(controller.active(), false);
  resolveFirst(searchPage({ query: 'first' }));
  assert.equal(await first, false);
  assert.deepEqual(rendered, []);
  assert.deepEqual(errors, []);

  assert.equal(await controller.search('second'), true);
  assert.deepEqual(rendered, ['second']);
  assert.equal(controller.leave(), true);
  assert.equal(controller.active(), false);
});

test('shared-folder search controller loads the next stable page without duplicate rows', async () => {
  const requests = [];
  const renderedPaths = [];
  const controller = sharedFolderPage.createSharedFolderSearchController({
    load: async (query, _signal, cursor) => {
      requests.push([query, cursor]);
      if (!cursor) {
        return searchPage({
          query,
          entries: [{
            name: 'a.txt', path: 'a.txt', type: 'FILE', size: 1,
            modifiedAt: '2026-07-25T00:00:00Z', previewKind: 'TEXT', observedToken: 'a',
          }],
          nextCursor: 'page-2',
        });
      }
      return searchPage({
        query,
        entries: [{
          name: 'b.txt', path: 'b.txt', type: 'FILE', size: 1,
          modifiedAt: '2026-07-25T00:00:00Z', previewKind: 'TEXT', observedToken: 'b',
        }],
      });
    },
    render: response => renderedPaths.push(response.entries.map(entry => entry.path)),
    restore: async () => true,
    onError: error => assert.fail(error),
  });

  assert.equal(await controller.search('txt'), true);
  assert.equal(controller.hasMore(), true);
  assert.equal(await controller.loadMore(), true);
  assert.equal(controller.hasMore(), false);
  assert.deepEqual(requests, [['txt', null], ['txt', 'page-2']]);
  assert.deepEqual(renderedPaths, [['a.txt'], ['a.txt', 'b.txt']]);
});

test('search invalidates a deferred folder navigation before it can render or rewrite history', async () => {
  let resolveFolder;
  const events = [];
  const navigator = sharedFolderPage.createSharedFolderNavigator({
    load: () => new Promise(resolve => { resolveFolder = resolve; }),
    render: response => events.push(['folder', response.path]),
    pushPath: path => events.push(['history', path]),
    onError: error => assert.fail(error),
  });
  const controller = sharedFolderPage.createSharedFolderSearchController({
    load: async query => searchPage({ query }),
    render: response => events.push(['search', response.query]),
    restore: async () => true,
    onError: error => assert.fail(error),
    invalidateNavigation: navigator.invalidate,
  });

  const pendingFolder = navigator.open('archive');
  assert.equal(await controller.search('report'), true);
  resolveFolder({ path: 'archive', entries: [] });
  assert.equal(await pendingFolder, false);
  assert.deepEqual(events, [['search', 'report']]);
});

function fakeSearchControl() {
  const listeners = new Map();
  return {
    disabled: false,
    value: '',
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    dispatch(type) {
      const event = {
        prevented: false,
        preventDefault() { this.prevented = true; },
      };
      listeners.get(type)?.(event);
      return event;
    },
  };
}

async function flushSearchFormEvents() {
  await Promise.resolve();
  await Promise.resolve();
}

test('search form submits, warns on an emptied active query, and clears through the DOM boundary', async () => {
  assert.equal(typeof sharedFolderPage.bindSharedFolderSearchForm, 'function');
  assert.equal(typeof sharedFolder.renderSharedFolderEntryParentPath, 'function');
  const form = fakeSearchControl();
  const input = fakeSearchControl();
  const clearButton = fakeSearchControl();
  const requests = [];
  const statuses = [];
  const parentPath = { textContent: '' };
  const restoredPaths = [];
  const controller = sharedFolderPage.createSharedFolderSearchController({
    load: async query => {
      requests.push(API.sharedFolder.search(query));
      return searchPage({
        query,
        entries: [{
          name: 'report.txt', path: '<img src=x>/report.txt', type: 'FILE', size: 1,
          modifiedAt: '2026-07-25T00:00:00Z', previewKind: 'TEXT', observedToken: 'proof',
        }],
      });
    },
    render: response => sharedFolder.renderSharedFolderEntryParentPath(parentPath, response.entries[0]),
    restore: async () => { restoredPaths.push('archive/2026'); return true; },
    onError: error => assert.fail(error),
  });
  sharedFolderPage.bindSharedFolderSearchForm({ form, input, clearButton, controller,
    statusFn: message => statuses.push(message) });

  assert.equal(clearButton.disabled, true);
  input.value = 'report';
  const submitted = form.dispatch('submit');
  assert.equal(submitted.prevented, true);
  await flushSearchFormEvents();
  assert.deepEqual(requests, ['/api/shared-folder/2026-07-17/search?query=report&size=25']);
  assert.equal(clearButton.disabled, false);
  assert.equal(parentPath.textContent, 'In <img src=x>');

  input.value = '';
  input.dispatch('input');
  assert.deepEqual(statuses, ['Clear search to return to the current folder.']);
  input.value = 'report';
  clearButton.dispatch('click');
  await flushSearchFormEvents();
  assert.deepEqual(restoredPaths, ['archive/2026']);
  assert.equal(input.value, '');
  assert.equal(clearButton.disabled, true);
});

test('media profiles and every public job state have clear browser text', () => {
  assert.equal(mediaOutputProfile({ previewKind: 'VIDEO' }), 'VIDEO_MP4');
  assert.equal(mediaOutputProfile({ previewKind: 'AUDIO' }), 'AUDIO_M4A');
  assert.throws(() => mediaOutputProfile({ previewKind: 'IMAGE' }), /media entry/);
  for (const state of ['QUEUED', 'INSPECTING', 'TRANSCODING', 'BUFFERING', 'READY',
    'FAILED', 'CANCELED', 'INSUFFICIENT_SPACE', 'TIMED_OUT']) {
    assert.match(mediaStatusMessage(state), /\S/);
  }
  assert.equal(mediaStatusMessage('unknown'), 'Preparing media…');
});

test('media fallback polling begins progressive playback at buffering and supports cache hits', async () => {
  const seen = [];
  const states = ['INSPECTING', 'TRANSCODING', 'BUFFERING'];
  const result = await waitForPlayableMediaJob({ id: 'job-1', status: 'QUEUED' }, {
    load: async () => ({ id: 'job-1', status: states.shift() }),
    onStatus: job => seen.push(job.status), delays: [0, 0, 0],
  });
  assert.equal(result.status, 'BUFFERING');
  assert.deepEqual(seen, ['QUEUED', 'INSPECTING', 'TRANSCODING', 'BUFFERING']);

  const ready = await waitForPlayableMediaJob({ id: 'cache-1', status: 'READY' }, {
    load: async () => { throw new Error('cache hit must not poll'); },
    onStatus: () => {}, delays: [],
  });
  assert.equal(ready.status, 'READY');
});

test('media fallback polling stops on safe terminal state and disconnect', async () => {
  await assert.rejects(waitForPlayableMediaJob({ id: 'job-1', status: 'FAILED' }, {
    load: async () => { throw new Error('must not poll'); }, onStatus: () => {}, delays: [],
  }), /could not be prepared/);

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(waitForPlayableMediaJob({ id: 'job-1', status: 'QUEUED' }, {
    load: async () => ({ id: 'job-1', status: 'BUFFERING' }), onStatus: () => {},
    signal: controller.signal, delays: [0],
  }), error => error.name === 'AbortError');
});

test('progressive media remains observed after buffering and exposes terminal failure', async () => {
  const seen = [];
  const states = ['TRANSCODING', 'FAILED'];
  await assert.rejects(waitForTerminalMediaJob({ id: 'job-1', status: 'BUFFERING' }, {
    load: async () => ({ id: 'job-1', status: states.shift() }),
    onStatus: job => seen.push(job.status), delays: [0, 0],
  }), error => error.mediaStatus === 'FAILED');
  assert.deepEqual(seen, ['BUFFERING', 'TRANSCODING', 'FAILED']);

  const ready = await waitForTerminalMediaJob({ id: 'job-2', status: 'BUFFERING' }, {
    load: async () => ({ id: 'job-2', status: 'READY' }),
    onStatus: () => {}, delays: [0],
  });
  assert.equal(ready.status, 'READY');
});

test('effective read access includes admins and stored write capability', () => {
  assert.equal(accountHasSharedFolderRead({ role: 'ADMIN', permissions: [] }), true);
  assert.equal(accountHasSharedFolderRead({ role: 'USER', permissions: ['SHARED_FOLDER_READ'] }), true);
  assert.equal(accountHasSharedFolderRead({ role: 'MOD', permissions: ['SHARED_FOLDER_WRITE'] }), true);
  assert.equal(accountHasSharedFolderRead({ role: 'USER', permissions: [] }), false);
});

test('effective write access and resumable upload progress are explicit', () => {
  assert.equal(accountHasSharedFolderWrite({ role: 'ADMIN', permissions: [] }), true);
  assert.equal(accountHasSharedFolderWrite({ role: 'USER', permissions: ['SHARED_FOLDER_WRITE'] }), true);
  assert.equal(accountHasSharedFolderWrite({ role: 'USER', permissions: ['SHARED_FOLDER_READ'] }), false);
  assert.equal(uploadProgressPercent({ expectedBytes: 20, nextOffset: 5 }), 25);
  assert.equal(uploadProgressPercent({ expectedBytes: 0, nextOffset: 0 }), 0);
  assert.equal(uploadProgressPercent({ expectedBytes: 20, nextOffset: 99 }), 100);
  assert.equal(uploadIsTerminal({ state: 'COMPLETED' }), true);
  assert.equal(uploadIsTerminal({ state: 'CANCELLED' }), true);
  assert.equal(uploadIsTerminal({ state: 'EXPIRED' }), true);
  assert.equal(uploadIsTerminal({ state: 'ACTIVE' }), false);
  assert.equal(uploadResumeMatchesFile(
    { parentPath: 'docs', name: 'video.mkv', expectedBytes: 10 },
    { name: 'video.mkv', size: 10 }, 'docs'), true);
  assert.equal(uploadResumeMatchesFile(
    { parentPath: 'docs', name: 'Video.MKV', expectedBytes: 10 },
    { name: 'video.mkv', size: 10 }, 'docs'), true);
  assert.equal(uploadResumeMatchesFile(
    { parentPath: 'docs', name: 'video.mkv', expectedBytes: 10 },
    { name: 'other.mkv', size: 10 }, 'docs'), false);
});

test('resume authenticates every committed server chunk and uses the configured chunk size', async () => {
  const bytes = new TextEncoder().encode('abcdefgh');
  const file = new Blob([bytes]);
  const digests = new Map([
    ['abcd', 'proof-1'],
    ['ef', 'proof-2'],
  ]);
  const status = {
    nextOffset: 6,
    chunkSizeBytes: 3,
    committedChunks: [
      { offset: 0, length: 4, sha256: 'proof-1' },
      { offset: 4, length: 2, sha256: 'proof-2' },
    ],
  };
  const digest = async chunk => digests.get(new TextDecoder().decode(await chunk.arrayBuffer()));

  assert.equal(uploadChunkSize(status), 3);
  await verifyCommittedUploadPrefix(status, file, digest);
  await assert.rejects(
    verifyCommittedUploadPrefix(status, new Blob(['abcdZZgh']), digest),
    /does not match the committed upload prefix/);
  assert.throws(() => uploadChunkSize({ chunkSizeBytes: 0 }), /chunk size/);
});

test('bounded retry handles only network and 5xx failures', async () => {
  let attempts = 0;
  const result = await retryUploadOperation(async () => {
    attempts += 1;
    if (attempts < 3) {
      throw Object.assign(new Error('temporary'), { status: 503 });
    }
    return 'ok';
  }, { delays: [0, 0] });
  assert.equal(result, 'ok');
  assert.equal(attempts, 3);

  attempts = 0;
  await assert.rejects(retryUploadOperation(async () => {
    attempts += 1;
    throw Object.assign(new Error('conflict'), { status: 409 });
  }, { delays: [0, 0] }), /conflict/);
  assert.equal(attempts, 1);
});

test('operation gate rejects double submit and pause aborts without cancelling server state', async () => {
  const gate = createUploadOperationGate();
  let release;
  const first = gate.start(signal => new Promise(resolve => {
    release = () => resolve(signal.aborted ? 'paused' : 'done');
  }));
  assert.equal(gate.start(async () => 'duplicate'), null);
  assert.equal(gate.pause(), true);
  release();
  assert.equal(await first, 'paused');
  assert.equal(gate.active(), false);
  assert.equal(await gate.start(async () => 'resumed'), 'resumed');
});

test('mocked browser workflow retries, chunks from server config, gates duplicates, and replaces explicitly', async () => {
  const file = Object.assign(new Blob(['abcdefgh']), { name: 'target.bin' });
  const gate = createUploadOperationGate();
  const chunks = [];
  let firstChunkAttempts = 0;
  let createRequest;
  let completedReplace;
  const operation = gate.start(signal => runUploadWorkflow({
    parentPath: 'docs', file, signal, resume: null,
    digest: async () => 'digest',
    loadStatus: async () => { throw new Error('unexpected resume'); },
    listEntries: async () => ({ entries: [{ name: 'target.bin', observedToken: 'target-proof' }] }),
    confirmReplace: () => true,
    createUpload: async request => {
      createRequest = request;
      return { id: 'u1', name: file.name, expectedBytes: file.size, nextOffset: 0,
        state: 'ACTIVE', chunkSizeBytes: 3, committedChunks: [] };
    },
    putChunk: async (upload, offset, chunk) => {
      if (offset === 0 && firstChunkAttempts++ === 0) {
        throw Object.assign(new Error('temporary'), { status: 503 });
      }
      chunks.push([offset, chunk.size]);
      return { ...upload, nextOffset: offset + chunk.size };
    },
    completeUpload: async (upload, replace) => {
      completedReplace = replace;
      return { ...upload, state: 'COMPLETED' };
    },
  }));
  assert.equal(gate.start(async () => 'duplicate-drop-or-submit'), null);
  assert.equal((await operation).state, 'COMPLETED');
  assert.deepEqual(chunks, [[0, 3], [3, 3], [6, 2]]);
  assert.equal(firstChunkAttempts, 2);
  assert.equal(createRequest.targetObservedToken, 'target-proof');
  assert.equal(completedReplace, true);
});

test('replacement uses canonical server spelling and upload-session create is never retried', async () => {
  const file = Object.assign(new Blob(['x']), { name: 'foo.mkv' });
  let createRequest;
  const completed = await runUploadWorkflow({
    parentPath: 'media', file, resume: null, digest: async () => 'digest',
    loadStatus: async () => { throw new Error('unexpected resume'); },
    listEntries: async () => ({ entries: [{ name: 'Foo.mkv', observedToken: 'target-proof' }] }),
    confirmReplace: () => true,
    createUpload: async request => {
      createRequest = request;
      return { id: 'u-canonical', parentPath: 'media', name: request.name,
        expectedBytes: 1, nextOffset: 0, state: 'ACTIVE', chunkSizeBytes: 1,
        committedChunks: [] };
    },
    putChunk: async upload => ({ ...upload, nextOffset: 1 }),
    completeUpload: async upload => ({ ...upload, state: 'COMPLETED' }),
  });
  assert.equal(completed.state, 'COMPLETED');
  assert.equal(createRequest.name, 'Foo.mkv');
  assert.equal(createRequest.targetObservedToken, 'target-proof');

  let attempts = 0;
  await assert.rejects(runUploadWorkflow({
    parentPath: 'media', file, resume: null, digest: async () => 'digest',
    loadStatus: async () => { throw new Error('unexpected resume'); },
    listEntries: async () => ({ entries: [] }), confirmReplace: () => false,
    createUpload: async () => {
      attempts += 1;
      throw Object.assign(new Error('ambiguous create'), { status: 503 });
    },
    putChunk: async () => { throw new Error('must not upload'); },
    completeUpload: async upload => upload,
  }), /ambiguous create/);
  assert.equal(attempts, 1);
});

test('case-insensitive resume still proves the committed local prefix', async () => {
  const file = Object.assign(new Blob(['abc']), { name: 'resume.bin' });
  const resume = { id: 'u-case', parentPath: 'docs', name: 'Resume.BIN', expectedBytes: 3 };
  const active = { ...resume, nextOffset: 3, state: 'ACTIVE', chunkSizeBytes: 3,
    committedChunks: [{ offset: 0, length: 3, sha256: 'proof' }] };
  let createCalls = 0;

  const completed = await runUploadWorkflow({
    parentPath: 'docs', file, resume, digest: async () => 'proof',
    loadStatus: async () => active, listEntries: async () => ({ entries: [] }),
    confirmReplace: () => false,
    createUpload: async () => { createCalls += 1; return active; },
    putChunk: async () => { throw new Error('prefix is already committed'); },
    completeUpload: async upload => ({ ...upload, state: 'COMPLETED' }),
  });

  assert.equal(completed.state, 'COMPLETED');
  assert.equal(createCalls, 0);
});

test('resume revalidates the authoritative server destination before sending bytes', async () => {
  const file = Object.assign(new Blob(['abc']), { name: 'resume.bin' });
  const resume = { id: 'u-forged', parentPath: 'docs', name: 'resume.bin', expectedBytes: 3 };
  const server = { ...resume, parentPath: 'other', nextOffset: 0, state: 'ACTIVE',
    chunkSizeBytes: 3, committedChunks: [] };
  let putCalls = 0;

  await assert.rejects(runUploadWorkflow({
    parentPath: 'docs', file, resume, digest: async () => 'proof',
    loadStatus: async () => server, listEntries: async () => ({ entries: [] }),
    confirmReplace: () => false, createUpload: async () => server,
    putChunk: async status => { putCalls += 1; return { ...status, nextOffset: 3 }; },
    completeUpload: async status => ({ ...status, state: 'COMPLETED' }),
  }), /server upload does not match/i);

  assert.equal(putCalls, 0);
});

test('mocked browser workflow pauses without cancel, resumes, and rejects changed local bytes', async () => {
  const file = Object.assign(new Blob(['abc']), { name: 'resume.bin' });
  const resume = { id: 'u2', parentPath: 'docs', name: file.name, expectedBytes: file.size };
  const active = { id: 'u2', parentPath: 'docs', name: file.name, expectedBytes: file.size,
    nextOffset: 0, state: 'ACTIVE', chunkSizeBytes: 3, committedChunks: [] };
  const gate = createUploadOperationGate();
  let cancelCalls = 0;
  const paused = gate.start(signal => runUploadWorkflow({
    parentPath: 'docs', file, resume, signal, digest: async () => 'unused',
    loadStatus: async () => active,
    listEntries: async () => ({ entries: [] }), confirmReplace: () => false,
    createUpload: async () => active,
    putChunk: async (_upload, _offset, _chunk, requestSignal) => new Promise((resolve, reject) =>
      requestSignal.addEventListener('abort', () => reject(new DOMException('paused', 'AbortError')),
        { once: true })),
    completeUpload: async upload => upload,
    cancelUpload: async () => { cancelCalls += 1; },
  }));
  assert.equal(gate.pause(), true);
  await assert.rejects(paused, error => error.name === 'AbortError');
  assert.equal(cancelCalls, 0);

  const resumed = await runUploadWorkflow({
    parentPath: 'docs', file, resume, digest: async () => 'unused',
    loadStatus: async () => active,
    listEntries: async () => ({ entries: [] }), confirmReplace: () => false,
    createUpload: async () => active,
    putChunk: async (upload, offset, chunk) => ({ ...upload, nextOffset: offset + chunk.size }),
    completeUpload: async upload => ({ ...upload, state: 'COMPLETED' }),
  });
  assert.equal(resumed.state, 'COMPLETED');

  const changedStatus = { ...active, nextOffset: 3,
    committedChunks: [{ offset: 0, length: 3, sha256: 'original-proof' }] };
  await assert.rejects(runUploadWorkflow({
    parentPath: 'docs', file: Object.assign(new Blob(['xyz']), { name: 'resume.bin' }), resume,
    digest: async () => 'changed-proof', loadStatus: async () => changedStatus,
    listEntries: async () => ({ entries: [] }), confirmReplace: () => false,
    createUpload: async () => active,
    putChunk: async () => { throw new Error('must not upload changed bytes'); },
    completeUpload: async upload => upload,
  }), /does not match the committed upload prefix/);
});

test('cancel waits for aborted append settlement and retries the normal APPENDING conflict', async () => {
  const gate = createUploadOperationGate();
  let appendSettled = false;
  const upload = gate.start(signal => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => {
      appendSettled = true;
      reject(new DOMException('paused', 'AbortError'));
    }, { once: true });
  }));
  upload.catch(() => {});
  let cancels = 0;
  const cancelled = await cancelUploadWorkflow(gate, async () => {
    assert.equal(appendSettled, true);
    cancels += 1;
    if (cancels === 1) {
      throw Object.assign(new Error('append rollback pending'), { status: 409 });
    }
    return { state: 'CANCELLED' };
  }, { delays: [0] });
  assert.equal(cancelled.state, 'CANCELLED');
  assert.equal(cancels, 2);
});

test('shared-folder write API paths encode identifiers and expose resumable upload actions', () => {
  assert.equal(API.sharedFolder.folders, '/api/shared-folder/2026-07-17/folders');
  assert.equal(API.sharedFolder.uploads, '/api/shared-folder/2026-07-17/uploads');
  assert.equal(API.sharedFolder.uploadStatus('session/id'),
    '/api/shared-folder/2026-07-17/uploads/session%2Fid');
  assert.equal(API.sharedFolder.uploadChunk('session/id', 8192),
    '/api/shared-folder/2026-07-17/uploads/session%2Fid/chunks/8192');
  assert.equal(API.sharedFolder.uploadComplete('session/id'),
    '/api/shared-folder/2026-07-17/uploads/session%2Fid/complete');
  assert.equal(API.sharedFolder.admin.recycle(3),
    '/api/shared-folder/2026-07-17/admin/recycle?page=3');
});

test('move payload requires an explicit observed replacement token', () => {
  const source = { path: 'docs/a.txt', observedToken: 'source-token' };
  assert.deepEqual(moveMutationPayload(source, 'archive', 'a.txt'), {
    path: 'docs/a.txt', destinationPath: 'archive', name: 'a.txt',
    observedToken: 'source-token', replace: false, replacedObservedToken: null,
  });
  assert.deepEqual(moveMutationPayload(
    source, 'archive', 'a.txt', { name: 'A.txt', observedToken: 'target-token' }), {
    path: 'docs/a.txt', destinationPath: 'archive', name: 'A.txt',
    observedToken: 'source-token', replace: true, replacedObservedToken: 'target-token',
  });
});

test('breadcrumbs and copied links contain only internal decoded paths', () => {
  assert.deepEqual(breadcrumbItems('music/live set'), [
    { label: 'Shared', path: '' },
    { label: 'music', path: 'music' },
    { label: 'live set', path: 'music/live set' },
  ]);
  assert.equal(internalSharedFolderUrl('music/live set'), '/shared?path=music%2Flive+set');
});

test('preview text is rendered as text and keyboard activation is explicit', () => {
  const target = { textContent: '' };
  renderPreviewText(target, '<img src=x onerror=alert(1)>');
  assert.equal(target.textContent, '<img src=x onerror=alert(1)>');
  assert.equal(shouldActivateEntry({ key: 'Enter' }), true);
  assert.equal(shouldActivateEntry({ key: ' ' }), true);
  assert.equal(shouldActivateEntry({ key: 'Tab' }), false);
});

test('mobile file selection reveals the preview without moving the desktop viewport', () => {
  assert.equal(typeof sharedFolder.revealSharedFolderPreview, 'function');
  const scrollRequests = [];
  const preview = {
    scrollIntoView(options) {
      scrollRequests.push(options);
    },
  };

  assert.equal(sharedFolder.revealSharedFolderPreview(preview, true), true);
  assert.deepEqual(scrollRequests, [{ behavior: 'smooth', block: 'start' }]);
  assert.equal(sharedFolder.revealSharedFolderPreview(preview, false), false);
  assert.equal(sharedFolder.revealSharedFolderPreview(null, true), false);
  assert.equal(scrollRequests.length, 1);
});

test('permission denial distinguishes 401 and 403 from other failures', () => {
  assert.equal(isSharedFolderAccessDenied({ status: 401 }), true);
  assert.equal(isSharedFolderAccessDenied({ status: 403 }), true);
  assert.equal(isSharedFolderAccessDenied({ status: 500 }), false);
});

test('runUploadWorkflow awaits async confirmReplace decisions', async () => {
  const file = Object.assign(new Blob(['abc']), { name: 'dup.bin' });
  let completed = false;
  await runUploadWorkflow({
    parentPath: 'docs', file, resume: null, digest: async () => 'proof',
    loadStatus: async () => { throw new Error('unused'); },
    listEntries: async () => ({ entries: [{ name: 'dup.bin', observedToken: 'tok' }] }),
    confirmReplace: async () => true,
    createUpload: async request => ({
      id: 'u-async', parentPath: 'docs', name: request.name, expectedBytes: 3,
      nextOffset: 0, state: 'ACTIVE', chunkSizeBytes: 3, committedChunks: [],
    }),
    putChunk: async upload => ({ ...upload, nextOffset: 3 }),
    completeUpload: async (upload, replace) => {
      completed = replace === true;
      return { ...upload, state: 'COMPLETED' };
    },
  });
  assert.equal(completed, true);
});

test('file-browser presentation exposes familiar types, sizes, and folder-first ordering', () => {
  assert.equal(sharedFolderEntryKind({ type: 'DIRECTORY' }), 'folder');
  assert.equal(sharedFolderEntryKind({ type: 'FILE', previewKind: 'AUDIO' }), 'audio');
  assert.equal(sharedFolderEntryKind({ type: 'FILE', previewKind: 'VIDEO' }), 'video');
  assert.equal(sharedFolderEntryKind({ type: 'FILE', previewKind: 'IMAGE' }), 'image');
  assert.equal(sharedFolderEntryKind({ type: 'FILE', previewKind: 'PDF' }), 'pdf');
  assert.equal(sharedFolderEntryKind({ type: 'FILE', previewKind: 'TEXT' }), 'text');
  assert.equal(sharedFolderEntryKind({ type: 'FILE', previewKind: 'NONE' }), 'file');
  assert.equal(formatSharedFolderSize(0), '0 B');
  assert.equal(formatSharedFolderSize(1_536), '1.5 KB');
  assert.equal(formatSharedFolderSize(26_188_800), '25 MB');
  assert.equal(formatSharedFolderModifiedAt('not-a-date'), '—');
  assert.equal(formatSharedFolderModifiedAt('2026-07-16T21:48:23Z', 'en-US', 'UTC'),
    'Jul 16, 2026, 9:48 PM');
  assert.deepEqual(sortSharedFolderEntries([
    { name: 'zeta.mp3', type: 'FILE' },
    { name: 'Archive', type: 'DIRECTORY' },
    { name: 'alpha.jpg', type: 'FILE' },
  ]).map(entry => entry.name), ['Archive', 'alpha.jpg', 'zeta.mp3']);
});

test('shared-folder shell presents an explorer layout with compact actions and responsive preview', () => {
  const css = fs.readFileSync(
    'website/src/main/resources/static/css/shared-folder.css', 'utf8');
  const page = fs.readFileSync('website/src/main/resources/static/js/shared-folder.js', 'utf8');
  const player = fs.readFileSync(
    'website/src/main/resources/static/js/components/site-media-player.js', 'utf8');
  const template = fs.readFileSync('website/src/main/resources/templates/shared-folder.html', 'utf8');
  assert.match(template, /shared-folder-list-header/);
  assert.match(template, /Name[\s\S]*Size[\s\S]*Modified/);
  assert.match(template, /Select a file to preview it/);
  assert.match(css, /\.shared-folder-browser-shell/);
  assert.match(css, /\.shared-folder-entry-icon/);
  assert.match(css, /\.shared-folder-entry-menu/);
  assert.match(page, /formatSharedFolderSize/);
  assert.match(page, /sharedFolderEntryKind/);
  assert.match(page, /sortSharedFolderEntries/);
  assert.match(page, /aria-expanded/);
  assert.doesNotMatch(page, /setAttribute\('role', 'cell'\)/);
  assert.doesNotMatch(template, /id="shared-list"[^>]*role="table"/);
  assert.match(css, /@media[^{}]*\(max-width:\s*767px\)[\s\S]*\.shared-folder-layout[\s\S]*grid-template-columns:\s*1fr/);
  assert.match(page, /download/);
  assert.match(page, /loginRedirectUrl/);
  assert.match(page, /clipboard\.writeText/);
  assert.match(page, /setAttribute\('sandbox', ''\)/);
  assert.match(page, /shared-upload-progress/);
  assert.match(page, /localStorage/);
  assert.match(page, /crypto\.subtle\.digest/);
  assert.match(page, /uploadCancel/);
  assert.match(page, /runUploadWorkflow/);
  assert.match(page, /uploadOperationGate/);
  assert.doesNotMatch(page, /UPLOAD_CHUNK_BYTES/);
  assert.match(page, /dragover/);
  assert.match(page, /API\.sharedFolder\.folders/);
  assert.match(page, /API\.sharedFolder\.rename/);
  assert.match(page, /API\.sharedFolder\.move/);
  assert.match(page, /API\.sharedFolder\.delete/);
  assert.match(page, /confirmDialog/);
  assert.match(page, /playSharedFolderMedia/);
  assert.match(player, /loadFallbackSource/);
  assert.match(player, /waitForPlayableMediaJob/);
  assert.match(player, /waitForTerminalMediaJob/);
  assert.match(player, /API\.sharedFolder\.media\.playback/);
  assert.match(player, /site-media-player-retry/);
  assert.match(player, /API\.sharedFolder\.media\.stream/);
  assert.match(page, /window\.history\.pushState/);
  assert.doesNotMatch(page, /window\.location\.href\s*=/);
});

test('shared-folder command bar stacks before tablet controls can overflow', () => {
  const css = fs.readFileSync(
    'website/src/main/resources/static/css/shared-folder.css', 'utf8');
  const tablet = cssMediaBlock(css, '@media (max-width: 1024px)');

  assert.match(tablet,
    /\.shared-folder-command-bar\s*\{[^}]*align-items:\s*flex-start;[^}]*flex-direction:\s*column;/);
  assert.match(tablet,
    /\.shared-folder-command-bar,\s*\.shared-folder-toolbar,\s*\.shared-folder-search\s*\{[^}]*width:\s*100%;/);
});

function fakeButton() {
  let clickHandler = null;
  return {
    disabled: false,
    addEventListener(name, handler) {
      if (name === 'click') {
        clickHandler = handler;
      }
    },
    click() {
      return clickHandler?.({ preventDefault() {} });
    },
  };
}

function cssMediaBlock(css, heading) {
  const headingStart = css.indexOf(heading);
  assert.notEqual(headingStart, -1, `Missing CSS media query: ${heading}`);
  const bodyStart = css.indexOf('{', headingStart);
  let depth = 0;
  for (let index = bodyStart; index < css.length; index += 1) {
    if (css[index] === '{') {
      depth += 1;
    }
    if (css[index] === '}') {
      depth -= 1;
    }
    if (depth === 0) {
      return css.slice(headingStart, index + 1);
    }
  }
  assert.fail(`Unclosed CSS media query: ${heading}`);
}
