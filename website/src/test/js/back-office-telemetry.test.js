import assert from 'node:assert/strict';
import test from 'node:test';

const {
  databaseStatusBadge,
  formatBytes,
  formatPercent,
  formatUptime,
  storageStatusBadge,
  telemetryMarkup,
  telemetryOverallBadge,
} = await import('../../main/resources/static/js/lib/back-office-telemetry.js');

test('formatBytes formats units and rejects invalid values', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(1024 * 1024 * 5), '5.0 MB');
  assert.equal(formatBytes(-1), '—');
  assert.equal(formatBytes(null), '—');
  assert.equal(formatBytes(Number.NaN), '—');
});

test('formatUptime and formatPercent handle boundaries', () => {
  assert.equal(formatUptime(42), '42s');
  assert.equal(formatUptime(125), '2m 5s');
  assert.equal(formatUptime(7320), '2h 2m');
  assert.equal(formatUptime(90000), '1d 1h');
  assert.equal(formatUptime(-5), '—');
  assert.equal(formatPercent(0), '0.0%');
  assert.equal(formatPercent(83.33), '83.3%');
  assert.equal(formatPercent(undefined), '—');
});

test('status badge helpers use explicit allowlists', () => {
  assert.equal(databaseStatusBadge('UP').label, 'Up');
  assert.equal(databaseStatusBadge('DOWN').label, 'Down');
  assert.equal(databaseStatusBadge('UP" onclick="evil()').label, 'Unknown');
  assert.equal(storageStatusBadge('OK').tone, 'success');
  assert.equal(storageStatusBadge('WARN').tone, 'warning');
  assert.equal(storageStatusBadge('CRITICAL').tone, 'danger');
  assert.equal(storageStatusBadge('UNAVAILABLE').tone, 'neutral');
  assert.equal(storageStatusBadge('BOGUS').label, 'Unknown');
  assert.equal(telemetryOverallBadge({ database: { status: 'DOWN' }, storage: { status: 'OK' } }).label, 'Degraded');
  assert.equal(telemetryOverallBadge({ database: { status: 'UP' }, storage: { status: 'WARN' } }).label, 'Watch');
  assert.equal(telemetryOverallBadge({ database: { status: 'UP' }, storage: { status: 'OK' } }).label, 'Healthy');
});

test('telemetryMarkup renders all four sections and escapes dynamic text', () => {
  const markup = telemetryMarkup({
    capturedAt: '2026-12-29T20:00:00Z',
    jvm: {
      heapUsedBytes: 100 * 1024 * 1024,
      heapCommittedBytes: 200 * 1024 * 1024,
      heapMaxBytes: 512 * 1024 * 1024,
      heapUsedPercent: 19.5,
      uptimeSeconds: 3665,
      javaVersion: '25<script>alert(1)</script>',
      virtualThreadsEnabled: true,
      liveThreadCount: 31,
      availableProcessors: 8,
    },
    caches: [
      {
        name: '<img src=x onerror=alert(1)>',
        entries: 2,
        hits: 9,
        misses: 1,
        hitRatePercent: 90.0,
        generation: 3,
        lastRefreshedAt: '2026-12-29T19:59:00Z',
      },
    ],
    storage: {
      path: '/var/data/<bad>',
      usableBytes: 20 * 1024 * 1024 * 1024,
      totalBytes: 100 * 1024 * 1024 * 1024,
      usedBytes: 80 * 1024 * 1024 * 1024,
      usedPercent: 80.0,
      status: 'WARN',
    },
    database: {
      status: 'UP',
      latencyMs: 4,
      identity: {
        backend: 'mongodb',
        database: 'test',
        schemaVersion: 'legacy',
      },
    },
  });

  assert.match(markup, /Database/);
  assert.match(markup, /4 ms/);
  assert.match(markup, /mongodb \/ test \(legacy\)/);
  assert.match(markup, /Virtual threads: Enabled/);
  assert.match(markup, /31 platform threads/);
  assert.match(markup, /8 CPUs/);
  assert.match(markup, /20\.0 GB free/);
  assert.match(markup, /90\.0%/);
  const lowerMarkup = markup.toLowerCase();
  assert.ok(!lowerMarkup.includes('<script'));
  assert.ok(!lowerMarkup.includes('<img src=x'));
  assert.ok(markup.includes('&lt;script&gt;'));
  assert.ok(markup.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(markup.includes('&lt;bad&gt;'));
});

test('telemetryMarkup handles missing fields and unavailable storage', () => {
  const markup = telemetryMarkup({
    jvm: { heapMaxBytes: -1 },
    caches: [],
    storage: { path: 'missing', status: 'UNAVAILABLE' },
    database: { status: 'DOWN', identity: null },
  });

  assert.match(markup, /Unbounded/);
  assert.match(markup, /Disk metrics unavailable/);
  assert.match(markup, /Identity unavailable/);
  assert.match(markup, /No cache telemetry sources registered/);
});
