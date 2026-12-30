import { formatWhen, sanitize } from './util.js';

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
const DATABASE_BADGES = new Map([
  ['UP', { label: 'Up', pillClass: 'status-resolved', tone: 'success' }],
  ['DOWN', { label: 'Down', pillClass: 'status-suspended', tone: 'danger' }],
]);
const STORAGE_BADGES = new Map([
  ['OK', { label: 'OK', pillClass: 'status-resolved', tone: 'success' }],
  ['WARN', { label: 'Warn', pillClass: 'status-pending', tone: 'warning' }],
  ['CRITICAL', { label: 'Critical', pillClass: 'status-suspended', tone: 'danger' }],
  ['UNAVAILABLE', { label: 'Unavailable', pillClass: 'status-neutral', tone: 'neutral' }],
]);
const UNKNOWN_BADGE = { label: 'Unknown', pillClass: 'status-neutral', tone: 'neutral' };

/** Format a non-negative byte count into a compact human-readable unit. */
export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || typeof bytes !== 'number'
      || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${BYTE_UNITS[unitIndex]}`;
}

/** Format uptime seconds into a concise duration label. */
export function formatUptime(seconds) {
  if (seconds === null || seconds === undefined || typeof seconds !== 'number'
      || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }
  const totalSeconds = Math.floor(seconds);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${remainingSeconds}s`;
  }
  return `${remainingSeconds}s`;
}

/** Format a percentage with one decimal place. */
export function formatPercent(value) {
  if (value === null || value === undefined || typeof value !== 'number'
      || !Number.isFinite(value) || value < 0) {
    return '—';
  }
  return `${value.toFixed(1)}%`;
}

/** Resolve an allowlisted badge descriptor for a database status string. */
export function databaseStatusBadge(status) {
  const key = String(status || '').toUpperCase();
  return DATABASE_BADGES.get(key) ?? UNKNOWN_BADGE;
}

/** Resolve an allowlisted badge descriptor for a storage status string. */
export function storageStatusBadge(status) {
  const key = String(status || '').toUpperCase();
  return STORAGE_BADGES.get(key) ?? UNKNOWN_BADGE;
}

/** Derive the summary pill and card tone for a full telemetry snapshot. */
export function telemetryOverallBadge(snapshot) {
  const dbStatus = String(snapshot?.database?.status || '').toUpperCase();
  const storageStatus = String(snapshot?.storage?.status || '').toUpperCase();
  if (dbStatus === 'DOWN' || storageStatus === 'CRITICAL') {
    return { label: 'Degraded', pillClass: 'status-suspended', tone: 'danger' };
  }
  if (storageStatus === 'WARN' || storageStatus === 'UNAVAILABLE') {
    return { label: 'Watch', pillClass: 'status-pending', tone: 'warning' };
  }
  if (dbStatus === 'UP') {
    return { label: 'Healthy', pillClass: 'status-resolved', tone: 'success' };
  }
  return UNKNOWN_BADGE;
}

function renderCacheRows(caches) {
  if (!Array.isArray(caches) || caches.length === 0) {
    return '<p class="telemetry-empty mb-0">No cache telemetry sources registered.</p>';
  }
  const rows = caches.map(cache => {
    const refreshed = cache?.lastRefreshedAt ? formatWhen(cache.lastRefreshedAt) : 'Never';
    return `
      <tr>
        <th scope="row">${sanitize(cache?.name || 'unknown')}</th>
        <td>${sanitize(cache?.entries ?? '—')}</td>
        <td>${sanitize(cache?.hits ?? '—')}</td>
        <td>${sanitize(cache?.misses ?? '—')}</td>
        <td>${sanitize(formatPercent(cache?.hitRatePercent))}</td>
        <td>${sanitize(cache?.generation ?? '—')}</td>
        <td>${sanitize(refreshed)}</td>
      </tr>
    `;
  }).join('');
  return `
    <div class="table-responsive telemetry-cache-wrap">
      <table class="table table-sm telemetry-cache-table mb-0">
        <thead>
          <tr>
            <th scope="col">Cache</th>
            <th scope="col">Entries</th>
            <th scope="col">Hits</th>
            <th scope="col">Misses</th>
            <th scope="col">Hit Rate</th>
            <th scope="col">Gen</th>
            <th scope="col">Last Refreshed</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

/** Build sanitized HTML markup for the Back Office Runtime Telemetry panel. */
export function telemetryMarkup(snapshot) {
  const jvm = snapshot?.jvm || {};
  const storage = snapshot?.storage || {};
  const database = snapshot?.database || {};
  const identity = database?.identity || null;

  const dbBadge = databaseStatusBadge(database.status);
  const storageBadge = storageStatusBadge(storage.status);
  const capturedLabel = snapshot?.capturedAt ? formatWhen(snapshot.capturedAt) : '—';
  const latencyLabel = typeof database.latencyMs === 'number' && Number.isFinite(database.latencyMs)
    ? `${database.latencyMs} ms`
    : '—';
  const identityLabel = identity
    ? `${identity.backend || 'unknown'} / ${identity.database || 'unknown'} (${identity.schemaVersion || 'unknown'})`
    : 'Identity unavailable';
  const heapMaxLabel = typeof jvm.heapMaxBytes === 'number' && jvm.heapMaxBytes > 0
    ? formatBytes(jvm.heapMaxBytes)
    : 'Unbounded';
  const heapPercentLabel = typeof jvm.heapMaxBytes === 'number' && jvm.heapMaxBytes > 0
    ? formatPercent(jvm.heapUsedPercent)
    : '—';
  const virtualThreadsLabel = typeof jvm.virtualThreadsEnabled === 'boolean'
    ? (jvm.virtualThreadsEnabled ? 'Enabled' : 'Disabled')
    : '—';
  const storageDetail = storageBadge === STORAGE_BADGES.get('UNAVAILABLE')
    ? 'Disk metrics unavailable for configured path.'
    : `${formatBytes(storage.usedBytes)} / ${formatBytes(storage.totalBytes)} used (${formatPercent(storage.usedPercent)})`;
  const storageFree = storageBadge === STORAGE_BADGES.get('UNAVAILABLE')
    ? '—'
    : `${formatBytes(storage.usableBytes)} free`;

  return `
    <p class="telemetry-captured mb-2">Captured: ${sanitize(capturedLabel)}</p>
    <div class="telemetry-grid">
      <article class="telemetry-card">
        <div class="telemetry-status-row">
          <span class="telemetry-label">Database</span>
          <span class="status-pill ${dbBadge.pillClass}">${sanitize(dbBadge.label)}</span>
        </div>
        <strong class="telemetry-value">${sanitize(latencyLabel)}</strong>
        <p class="telemetry-meta mb-0">${sanitize(identityLabel)}</p>
      </article>
      <article class="telemetry-card">
        <div class="telemetry-status-row">
          <span class="telemetry-label">JVM Heap</span>
          <span class="telemetry-pill-meta">${sanitize(heapPercentLabel)}</span>
        </div>
        <strong class="telemetry-value">${sanitize(formatBytes(jvm.heapUsedBytes))} / ${sanitize(heapMaxLabel)}</strong>
        <p class="telemetry-meta mb-0">Committed ${sanitize(formatBytes(jvm.heapCommittedBytes))} · Uptime ${sanitize(formatUptime(jvm.uptimeSeconds))}</p>
      </article>
      <article class="telemetry-card">
        <div class="telemetry-status-row">
          <span class="telemetry-label">Runtime</span>
          <span class="telemetry-pill-meta">Java ${sanitize(jvm.javaVersion || '—')}</span>
        </div>
        <strong class="telemetry-value">Virtual threads: ${sanitize(virtualThreadsLabel)}</strong>
        <p class="telemetry-meta mb-0">${sanitize(jvm.liveThreadCount ?? '—')} platform threads · ${sanitize(jvm.availableProcessors ?? '—')} CPUs</p>
      </article>
      <article class="telemetry-card">
        <div class="telemetry-status-row">
          <span class="telemetry-label">Storage</span>
          <span class="status-pill ${storageBadge.pillClass}">${sanitize(storageBadge.label)}</span>
        </div>
        <strong class="telemetry-value">${sanitize(storageFree)}</strong>
        <p class="telemetry-meta mb-0">${sanitize(storageDetail)}</p>
        <p class="telemetry-path mb-0">${sanitize(storage.path || '—')}</p>
      </article>
    </div>
    <div class="telemetry-caches mt-3">
      <h3 class="telemetry-subhead">In-Memory Caches</h3>
      ${renderCacheRows(snapshot?.caches)}
    </div>
  `;
}
