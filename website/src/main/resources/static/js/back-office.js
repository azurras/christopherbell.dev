/**
 * Back Office access guard + admin dashboard.
 */
import { API } from './lib/api.js';
import { confirmDialog, promptDialog } from './lib/ui-feedback.js';
import { canesBoxIndexResultMarkup } from './lib/back-office-canes-box-index.js';
import { telemetryMarkup, telemetryOverallBadge } from './lib/back-office-telemetry.js';
import { renderAlert } from './lib/status-message.js';
import {
  accountPageNavigation,
  parseAdminAccountPage,
  promotedRoleForAction,
  rolePromotionOptions,
} from './lib/back-office-users.js';
import {
  parseReportPage,
  reportFilterValue,
  reportPageNavigation,
} from './lib/back-office-reports.js';
import {
  activityFilterValue,
  activityPageNavigation,
  moderationActivitySummary,
  moderationReasonValue,
  parseActivityPage,
} from './lib/back-office-activity.js';
import { authHeaders, fetchJson, formatWhen, isLoggedIn, sanitize } from './lib/util.js';

const content = document.getElementById('backOfficeContent');
const alertBox = document.getElementById('backOfficeAlert');
const reportQueue = document.getElementById('reportQueue');
const reportFilters = document.getElementById('reportFilters');
const reportPrevious = document.getElementById('reportPrevious');
const reportNext = document.getElementById('reportNext');
const reportPage = document.getElementById('reportPage');
const userQueue = document.getElementById('userQueue');
const userFilters = document.getElementById('userFilters');
const userPrevious = document.getElementById('userPrevious');
const userNext = document.getElementById('userNext');
const userPage = document.getElementById('userPage');
const activityList = document.getElementById('activityList');
const activityFilters = document.getElementById('activityFilters');
const activityPrevious = document.getElementById('activityPrevious');
const activityNext = document.getElementById('activityNext');
const activityPage = document.getElementById('activityPage');
const drawer = document.getElementById('backOfficeDrawer');
const drawerBody = document.getElementById('drawerBody');
const drawerClose = document.getElementById('drawerClose');
const drawerKicker = document.getElementById('drawerKicker');
const drawerTitle = document.getElementById('drawerTitle');
const wflOperationStatus = document.getElementById('wflOperationStatus');
const wflInventoryFilters = document.getElementById('wflInventoryFilters');
const wflInventory = document.getElementById('wflInventory');
const wflInventoryMore = document.getElementById('wflInventoryMore');
const canesBoxIndexOperationStatus = document.getElementById('canesBoxIndexOperationStatus');
const canesBoxManualPriceForm = document.getElementById('canesBoxManualPriceForm');
const canesBoxHealthCard = document.getElementById('canesBoxHealthCard');
const canesBoxHealthStatusPill = document.getElementById('canesBoxHealthStatusPill');
const canesBoxHealthSummary = document.getElementById('canesBoxHealthSummary');
const locationOperationStatus = document.getElementById('locationOperationStatus');
const operationsTabButton = document.getElementById('tab-operations');
const runtimeTelemetryStatusPill = document.getElementById('runtimeTelemetryStatusPill');
const runtimeTelemetrySummary = document.getElementById('runtimeTelemetrySummary');

let accounts = [];
let accountQuery = {
  page: 0,
  size: 25,
  sort: 'createdOn',
  direction: 'desc',
  status: '',
  role: '',
  text: '',
};
let accountPageState = {
  page: 0,
  size: 25,
  totalElements: 0,
  totalPages: 0,
  sort: 'createdOn',
  direction: 'DESC',
};
let reports = [];
let reportQuery = {
  page: 0,
  size: 25,
  status: '',
  reportType: '',
  targetType: '',
  reporter: '',
  from: '',
  to: '',
};
let reportPageState = { page: 0, size: 25, totalElements: 0, totalPages: 0 };
let activities = [];
let activityQuery = {
  page: 0,
  size: 25,
  action: '',
  targetType: '',
  actor: '',
  from: '',
  to: '',
};
let activityPageState = { page: 0, size: 25, totalElements: 0, totalPages: 0 };
let restaurants = [];
let restaurantInventoryQuery = { name: '', city: '', state: '', cursor: '', size: 25 };
let restaurantInventoryNextCursor = '';
let restaurantInventoryTotal = 0;
let duplicatePreviewCursor = '';
let telemetryRequestSequence = 0;

function showAlert(message) {
  renderAlert(alertBox, message);
}

function clearAlert() {
  alertBox?.classList.add('d-none');
}

function setLoading() {
  renderState(reportQueue, 'Loading reports…');
  renderState(userQueue, 'Loading users…');
  renderState(activityList, 'Loading activity…');
  renderOperationResult(wflOperationStatus, 'Restaurant counts have not been loaded yet.');
  renderOperationResult(canesBoxIndexOperationStatus, 'Raising Canes Box Index has not been pulled in this session.');
  renderOperationResult(locationOperationStatus, 'Census ZIP coordinates have not been imported in this session.');
}

function renderState(container, message) {
  if (!container) {
    return;
  }
  container.innerHTML = `<div class="empty-state">${sanitize(message)}</div>`;
}

function renderOperationResult(container, markup, tone = 'neutral') {
  if (!container) {
    return;
  }
  container.className = `operation-result operation-${tone}`;
  container.innerHTML = markup;
}

function statusClass(status) {
  const value = (status || '').toLowerCase();
  if (value === 'open') {
    return 'status-open';
  }
  if (value === 'resolved' || value === 'active') {
    return 'status-resolved';
  }
  if (value === 'suspended') {
    return 'status-suspended';
  }
  if (value === 'inactive') {
    return 'status-pending';
  }
  return 'status-neutral';
}

function reportSeverityClass(report) {
  if ((report.status || 'OPEN') === 'RESOLVED') {
    return 'queue-resolved';
  }
  const reason = (report.reason || '').toLowerCase();
  if (['harassment', 'violence', 'sexual'].includes(reason)) {
    return 'queue-severe';
  }
  return 'queue-open';
}

function userSeverityClass(account) {
  if ((account.status || '').toUpperCase() === 'SUSPENDED') {
    return 'queue-suspended';
  }
  if ((account.status || '').toUpperCase() === 'INACTIVE') {
    return 'queue-pending';
  }
  return 'queue-resolved';
}

function relativeAge(value) {
  if (!value) {
    return '—';
  }
  const seconds = Math.max(1, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) {
    return `${seconds}s ago`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function fullName(account) {
  return [account.firstName, account.lastName].filter(Boolean).join(' ');
}

function renderMetrics() {
  const totalReports = reportPageState.totalElements;
  const openReports = reports.filter(report => (report.status || 'OPEN') === 'OPEN').length;
  const inactiveUsers = accounts.filter(
      account => (account.status || '').toUpperCase() === 'INACTIVE').length;
  const suspendedUsers = accounts.filter(account => (account.status || '').toUpperCase() === 'SUSPENDED').length;
  const metrics = {
    metricTotalReports: totalReports,
    metricOpenReports: openReports,
    metricInactiveUsers: inactiveUsers,
    metricSuspendedUsers: suspendedUsers,
    metricRecentActivity: activityPageState.totalElements,
    reportQueueCount: `${totalReports} total`,
    userQueueCount: `${accountPageState.totalElements} total`,
  };

  Object.entries(metrics).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (element) {
      element.textContent = String(value);
    }
  });
}

function renderReports() {
  if (!reportQueue) {
    return;
  }
  if (!reports.length) {
    renderState(reportQueue, 'No reports yet. The queue is clear.');
    return;
  }

  reportQueue.innerHTML = reports.map(report => {
    const status = report.status || 'OPEN';
    const reason = report.reason || 'other';
    const postText = sanitize(report.postText || 'No post text available.');
    return `
      <article class="queue-card ${reportSeverityClass(report)}" data-detail-type="report" data-id="${sanitize(report.id || '')}" tabindex="0">
        <div class="queue-main">
          <div class="queue-topline">
            <span class="status-pill ${statusClass(status)}">${sanitize(status)}</span>
            <span class="queue-age">${relativeAge(report.createdOn)}</span>
          </div>
          <h3>${sanitize(reason)}</h3>
          <p>${postText}</p>
          <div class="queue-meta">
            <span>Reporter @${sanitize(report.reporterUsername || 'unknown')}</span>
            <span>Reported @${sanitize(report.reportedUsername || 'unknown')}</span>
            <span>${sanitize(repeatReportSummary(report))}</span>
          </div>
        </div>
        <div class="queue-actions">
          ${reportActionSelect(report)}
        </div>
      </article>
    `;
  }).join('');
}

function reportActionSelect(report) {
  const status = report.status || 'OPEN';
  const options = status === 'OPEN'
      ? `
        <option value="CLOSE_NO_ACTION">Close</option>
        <option value="DELETE_POST">Delete post</option>
        <option value="DELETE_POST_AND_SUSPEND_USER">Delete + suspend</option>
      `
      : '<option value="REOPEN">Reopen</option>';

  return `
    <select class="form-select form-select-sm report-action" data-report="${sanitize(report.id || '')}" aria-label="Report action">
      <option value="" selected>Action…</option>
      ${options}
    </select>
  `;
}

function repeatReportSummary(report) {
  const open = report.openReportsForAccount ?? 0;
  const resolved = report.resolvedReportsForAccount ?? 0;
  return `${open} open / ${resolved} resolved reports for account`;
}

function renderUsers() {
  if (!userQueue) {
    return;
  }
  if (!accounts.length) {
    renderState(userQueue, 'No accounts found.');
    return;
  }

  userQueue.innerHTML = accounts.map(account => {
    const status = account.status || 'UNKNOWN';
    const name = fullName(account);
    return `
      <article class="queue-card ${userSeverityClass(account)}" data-detail-type="user" data-id="${sanitize(account.id || '')}" tabindex="0">
        <div class="queue-main">
          <div class="queue-topline">
            <span class="status-pill ${statusClass(status)}">${sanitize(status)}</span>
            <span class="queue-age">${account.createdOn ? `Joined ${relativeAge(account.createdOn)}` : 'No creation date'}</span>
          </div>
          <h3>@${sanitize(account.username || 'unknown')}</h3>
          <p>${sanitize(name || account.email || 'No profile details')}</p>
          <div class="queue-meta">
            <span>${sanitize(account.role || 'USER')}</span>
          </div>
        </div>
        <div class="queue-actions">
          ${userActionSelect(account)}
        </div>
      </article>
    `;
  }).join('');
}

function applyReportPage(payload) {
  const parsed = parseReportPage(payload);
  reports = parsed.items;
  reportPageState = {
    page: parsed.page,
    size: parsed.size,
    totalElements: parsed.totalElements,
    totalPages: parsed.totalPages,
  };
}

function renderReportNavigation() {
  const state = reportPageNavigation(reportPageState);
  if (reportPrevious) {
    reportPrevious.disabled = state.previousDisabled;
  }
  if (reportNext) {
    reportNext.disabled = state.nextDisabled;
  }
  if (reportPage) {
    reportPage.textContent = state.label;
  }
}

function renderUserNavigation() {
  const state = accountPageNavigation(accountPageState);
  if (userPrevious) {
    userPrevious.disabled = state.previousDisabled;
  }
  if (userNext) {
    userNext.disabled = state.nextDisabled;
  }
  if (userPage) {
    userPage.textContent = state.label;
  }
}

function applyActivityPage(payload) {
  const parsed = parseActivityPage(payload);
  activities = parsed.items;
  activityPageState = {
    page: parsed.page,
    size: parsed.size,
    totalElements: parsed.totalElements,
    totalPages: parsed.totalPages,
  };
}

function renderActivityNavigation() {
  const state = activityPageNavigation(activityPageState);
  if (activityPrevious) {
    activityPrevious.disabled = state.previousDisabled;
  }
  if (activityNext) {
    activityNext.disabled = state.nextDisabled;
  }
  if (activityPage) {
    activityPage.textContent = state.label;
  }
}

function applyAccountPage(payload) {
  const parsed = parseAdminAccountPage(payload);
  accounts = parsed.items;
  accountPageState = {
    page: parsed.page,
    size: parsed.size,
    totalElements: parsed.totalElements,
    totalPages: parsed.totalPages,
    sort: parsed.sort,
    direction: parsed.direction,
  };
}

function userActionSelect(account) {
  const status = (account.status || '').toUpperCase();
  const options = [];
  rolePromotionOptions(account).forEach(option => {
    options.push(`<option value="${sanitize(option.value)}">${sanitize(option.label)}</option>`);
  });
  if (status !== 'SUSPENDED') {
    options.push('<option value="SUSPEND">Suspend</option>');
  }
  if (status !== 'ACTIVE') {
    options.push('<option value="ACTIVATE">Activate</option>');
  }
  if (!options.length) {
    return '<span class="queue-age">No actions</span>';
  }
  return `
    <select class="form-select form-select-sm user-action" data-account="${sanitize(account.id || '')}" aria-label="User action">
      <option value="" selected>Action…</option>
      ${options.join('')}
    </select>
  `;
}

function renderActivity() {
  if (!activityList) {
    return;
  }
  if (!activities.length) {
    renderState(activityList, 'No admin activity recorded yet.');
    return;
  }

  activityList.innerHTML = activities.map(activity => {
    const audit = moderationActivitySummary(activity);
    return `
      <article class="activity-item">
        <div class="activity-dot ${activityClass(activity.action)}"></div>
        <div>
          <strong>${sanitize(activity.message || activity.action || 'Activity')}</strong>
          ${audit.reason ? `<span><b>Reason:</b> ${sanitize(audit.reason)}</span>` : ''}
          ${audit.transition ? `<span>${sanitize(audit.transition)}</span>` : ''}
          <span>${activity.createdOn ? formatWhen(activity.createdOn) : '—'}</span>
        </div>
      </article>
    `;
  }).join('');
}

function activityClass(action) {
  if (action === 'USER_SUSPENDED') {
    return 'activity-danger';
  }
  if (action === 'POST_DELETED') {
    return 'activity-warning';
  }
  if (action === 'REPORT_RESOLVED') {
    return 'activity-success';
  }
  return 'activity-neutral';
}

function openDrawer(type, id) {
  const item = type === 'report'
      ? reports.find(report => report.id === id)
      : accounts.find(account => account.id === id);
  if (!item || !drawer || !drawerBody || !drawerTitle || !drawerKicker) {
    return;
  }

  drawerKicker.textContent = type === 'report' ? 'Report Details' : 'User Details';
  drawerTitle.textContent = type === 'report'
      ? `${item.reason || 'Report'}`
      : `@${item.username || 'user'}`;
  drawerBody.innerHTML = type === 'report' ? reportDetails(item) : userDetails(item);
  drawer.classList.remove('d-none');
  drawer.setAttribute('aria-hidden', 'false');
}

function closeDrawer() {
  drawer?.classList.add('d-none');
  drawer?.setAttribute('aria-hidden', 'true');
}

function detailRow(label, value) {
  return `
    <div class="detail-row">
      <span>${sanitize(label)}</span>
      <strong>${sanitize(value || '—')}</strong>
    </div>
  `;
}

function reportDetails(report) {
  return `
    <div class="detail-section">
      ${detailRow('Status', report.status || 'OPEN')}
      ${detailRow('Reason', report.reason)}
      ${detailRow('Reporter', `@${report.reporterUsername || 'unknown'}`)}
      ${detailRow('Reported', `@${report.reportedUsername || 'unknown'}`)}
      ${detailRow('Open reports for account', report.openReportsForAccount ?? 0)}
      ${detailRow('Resolved reports for account', report.resolvedReportsForAccount ?? 0)}
      ${detailRow('Created', report.createdOn ? formatWhen(report.createdOn) : '—')}
      ${detailRow('Resolved', report.resolvedOn ? formatWhen(report.resolvedOn) : '—')}
      ${detailRow('Resolution', report.resolution)}
    </div>
    <div class="detail-section">
      <span class="detail-label">Post</span>
      <p class="detail-copy">${sanitize(report.postText || 'No post text available.')}</p>
    </div>
    <div class="detail-section">
      <span class="detail-label">Details</span>
      <p class="detail-copy">${sanitize(report.details || 'No additional details.')}</p>
    </div>
    <div class="detail-section">
      ${reportActionSelect(report)}
    </div>
  `;
}

function userDetails(account) {
  return `
    <div class="detail-section">
      ${detailRow('Status', account.status)}
      ${detailRow('Role', account.role)}
      ${detailRow('Email', account.email)}
      ${detailRow('Name', fullName(account))}
      ${detailRow('Created', account.createdOn ? formatWhen(account.createdOn) : '—')}
      ${detailRow('Last login', account.lastLoginOn ? formatWhen(account.lastLoginOn) : '—')}
      ${detailRow('Updated', account.lastUpdatedOn ? formatWhen(account.lastUpdatedOn) : '—')}
      ${detailRow('ID', account.id)}
    </div>
    <div class="detail-section">
      ${userActionSelect(account)}
      <button type="button" class="btn btn-outline-secondary btn-sm" data-user-posts="${sanitize(account.id || '')}">Load User Posts</button>
      <div id="drawerUserPosts" class="operation-result">Posts have not been loaded.</div>
    </div>
  `;
}

async function resolveReport(reportId, resolution, reason) {
  await fetchJson(API.reports.resolve(reportId), {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ resolution, reason })
  });
}

async function updateAccount(accountId, patch) {
  return fetchJson(API.accounts.update, {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify({ id: accountId, ...patch }),
  });
}

async function refreshDashboard() {
  clearAlert();
  const [accountPage, reportPagePayload, activityPagePayload] = await Promise.all([
    fetchJson(API.accounts.adminPage(accountQuery), { headers: authHeaders() }),
    fetchJson(API.reports.page(reportQuery), { headers: authHeaders() }),
    fetchJson(API.admin.activityPage(activityQuery), { headers: authHeaders() }),
  ]);
  applyAccountPage(accountPage);
  applyReportPage(reportPagePayload);
  applyActivityPage(activityPagePayload);
  renderMetrics();
  renderReports();
  renderReportNavigation();
  renderUsers();
  renderUserNavigation();
  renderActivity();
  renderActivityNavigation();
  void refreshCanesBoxHealth();
}

async function refreshReports() {
  clearAlert();
  applyReportPage(await fetchJson(API.reports.page(reportQuery), { headers: authHeaders() }));
  renderMetrics();
  renderReports();
  renderReportNavigation();
}

async function refreshActivity() {
  clearAlert();
  applyActivityPage(await fetchJson(
      API.admin.activityPage(activityQuery), { headers: authHeaders() }));
  renderMetrics();
  renderActivity();
  renderActivityNavigation();
  void refreshCanesBoxHealth();
}

async function refreshAccounts() {
  clearAlert();
  applyAccountPage(await fetchJson(API.accounts.adminPage(accountQuery), {
    headers: authHeaders(),
  }));
  renderMetrics();
  renderUsers();
  renderUserNavigation();
}

function wflCountsMarkup() {
  const withCoordinates = restaurants.filter(restaurant =>
    restaurant.address
    && typeof restaurant.address.latitude === 'number'
    && typeof restaurant.address.longitude === 'number').length;
  const withoutCoordinates = Math.max(0, restaurants.length - withCoordinates);
  return `
    <div class="operation-stat-grid">
      <span><strong>${restaurantInventoryTotal}</strong>Matching restaurants</span>
      <span><strong>${withCoordinates}</strong>With coordinates on this page</span>
      <span><strong>${withoutCoordinates}</strong>Missing coordinates on this page</span>
    </div>
  `;
}

function wflInventoryMarkup(items, total, append) {
  const summary = append ? '' : `<p><strong>${sanitize(total)}</strong> matching restaurants</p>`;
  const cards = items.map((restaurant) => {
    const address = restaurant.address || {};
    const location = [address.city, address.state].filter(Boolean).join(', ') || 'Location unavailable';
    return `<article class="queue-card">
      <strong>${sanitize(restaurant.name || 'Unnamed restaurant')}</strong>
      <span>${sanitize(location)}</span>
    </article>`;
  }).join('');
  return `${summary}${cards || (append ? '' : '<p>No restaurants matched.</p>')}`;
}

async function loadRestaurantInventory({ append = false } = {}) {
  const page = await fetchJson(API.whatsForLunch.inventory(restaurantInventoryQuery), {
    headers: authHeaders(),
  }) || { items: [], nextCursor: null, total: 0 };
  const items = Array.isArray(page.items) ? page.items : [];
  if (wflInventory) {
    const markup = wflInventoryMarkup(items, page.total ?? 0, append);
    if (append) {
      wflInventory.insertAdjacentHTML('beforeend', markup);
    } else {
      wflInventory.innerHTML = markup;
    }
  }
  restaurantInventoryNextCursor = String(page.nextCursor || '');
  restaurantInventoryTotal = Number(page.total || 0);
  wflInventoryMore?.classList.toggle('d-none', !restaurantInventoryNextCursor);
  restaurants = items;
  return page;
}

function resultSummary(result, labels) {
  return `
    <div class="operation-stat-grid">
      ${labels.map(([key, label]) => `<span><strong>${sanitize(result?.[key] ?? 0)}</strong>${sanitize(label)}</span>`).join('')}
    </div>
  `;
}

async function loadWflCounts() {
  await loadRestaurantInventory();
  renderOperationResult(wflOperationStatus, wflCountsMarkup(), 'success');
}

async function getWflCountsMarkup() {
  await loadRestaurantInventory();
  return wflCountsMarkup();
}

async function importRestaurants(button) {
  button.disabled = true;
  renderOperationResult(wflOperationStatus, 'Preparing an OpenStreetMap import preview…');
  try {
    const preview = await fetchJson(API.whatsForLunch.importOpenStreetMapPreview, {
      method: 'POST',
      headers: authHeaders(),
    });
    const counts = preview?.counts || {};
    renderOperationResult(wflOperationStatus, `
      <p class="operation-message">Review the import preview before applying.</p>
      ${resultSummary(counts, [
        ['fetched', 'Fetched'],
        ['created', 'Create'],
        ['updated', 'Update'],
        ['deleted', 'Delete'],
        ['unchanged', 'Unchanged'],
        ['invalid', 'Invalid'],
      ])}
      <p>${(preview?.representativeChanges || []).map(sanitize).join('<br>') || 'No changed records.'}</p>
    `);
    const applyConfirmed = await confirmDialog({
      title: 'Apply import preview',
      message: 'Apply this exact OpenStreetMap import preview?',
      confirmLabel: 'Apply import',
    });
    if (!applyConfirmed) {
      return;
    }
    renderOperationResult(wflOperationStatus, 'Applying the reviewed import…');
    const outcome = await fetchJson(API.whatsForLunch.importOpenStreetMapApply, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ token: preview.token }),
    });
    const result = outcome?.result || {};
    renderOperationResult(wflOperationStatus, `
      <p class="operation-message">Import complete.</p>
      ${resultSummary(result, [
        ['fetched', 'Fetched'],
        ['imported', 'Imported'],
        ['updated', 'Updated'],
        ['skippedExisting', 'Skipped existing'],
        ['skippedInvalid', 'Skipped invalid'],
      ])}
      ${await getWflCountsMarkup()}
    `, 'success');
  } finally {
    button.disabled = false;
  }
}

async function dedupeRestaurants(button) {
  button.disabled = true;
  renderOperationResult(wflOperationStatus, 'Preparing a duplicate-name preview…');
  try {
    const preview = await fetchJson(API.whatsForLunch.dedupeNamesPreviewPage(duplicatePreviewCursor, 25), {
      headers: authHeaders(),
    });
    const groups = Array.isArray(preview?.groups) ? preview.groups : [];
    renderOperationResult(wflOperationStatus, `
      <p class="operation-message">Review this bounded page of ${groups.length} duplicate group${groups.length === 1 ? '' : 's'}${preview?.nextCursor ? '; more groups remain' : ''}.</p>
      ${groups.map(group => `<p><strong>${sanitize(group.normalizedName)}</strong>: keep ${sanitize(group.survivorId)}, remove ${Math.max(0, (group.memberIds || []).length - 1)}</p>`).join('') || '<p>No duplicate groups found.</p>'}
    `);
    if (groups.length === 0) {
      duplicatePreviewCursor = '';
      return;
    }
    const deleteConfirmed = await confirmDialog({
      title: 'Delete duplicates',
      message: 'Delete the previewed duplicate records?',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!deleteConfirmed) {
      duplicatePreviewCursor = String(preview?.nextCursor || '');
      button.textContent = duplicatePreviewCursor
        ? 'Preview Next Duplicate Page'
        : 'Remove Duplicate Names';
      return;
    }
    const result = await fetchJson(API.whatsForLunch.dedupeNamesApply, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        groups: groups.map(({ normalizedName, version, survivorId, memberIds }) => ({
          normalizedName,
          version,
          survivorId,
          memberIds,
        })),
      }),
    });
    duplicatePreviewCursor = '';
    button.textContent = 'Remove Duplicate Names';
    renderOperationResult(wflOperationStatus, `
      <p class="operation-message">Duplicate cleanup complete.</p>
      ${resultSummary(result, [
        ['duplicateGroups', 'Duplicate groups'],
        ['deleted', 'Deleted'],
        ['updatedSurvivors', 'Updated survivors'],
      ])}
      ${await getWflCountsMarkup()}
    `, 'success');
  } finally {
    button.disabled = false;
  }
}

function canesBoxHealthBadge(status) {
  const normalized = String(status || 'NO_DATA').toUpperCase();
  if (normalized === 'HEALTHY') {
    return { label: 'Healthy', pillClass: 'status-resolved', tone: 'success' };
  }
  if (normalized === 'DEGRADED') {
    return { label: 'Degraded', pillClass: 'status-pending', tone: 'neutral' };
  }
  if (normalized === 'NEEDS_ATTENTION') {
    return { label: 'Needs attention', pillClass: 'status-suspended', tone: 'neutral' };
  }
  return { label: 'No data', pillClass: 'status-neutral', tone: 'neutral' };
}

function renderCanesBoxHealth(health) {
  if (!canesBoxHealthSummary || !canesBoxHealthStatusPill || !canesBoxHealthCard) {
    return;
  }
  const badge = canesBoxHealthBadge(health?.status);
  canesBoxHealthStatusPill.className = `status-pill ${badge.pillClass}`;
  canesBoxHealthStatusPill.textContent = badge.label;
  canesBoxHealthCard.className = `operation-result mb-3 operation-${badge.tone}`;

  const weekLabel = health?.weekStartDate || '—';
  const lastRunLabel = health?.collectedOn ? formatWhen(health.collectedOn) : 'No runs recorded yet';
  const storeYieldText = health?.storeYieldPercent != null
    ? `${Number(health.storeYieldPercent).toFixed(1)}%`
    : '—';
  const runMeta = health?.lastRunSource && health.lastRunSource !== 'NONE'
    ? `Source: ${health.lastRunSource} · Status: ${health.lastRunStatus || '—'}${health.lastRunErrorCategory ? ` · Top issue: ${health.lastRunErrorCategory}` : ''}`
    : 'No weekly snapshots stored yet.';
  const issues = Array.isArray(health?.issues) ? health.issues : [];
  const issueMarkup = issues.length
    ? `<ul class="operation-list mt-2">${issues.slice(0, 10).map(issue => `
        <li>
          <strong>${sanitize(issue.metroName || 'Metro')} (${sanitize(issue.category || 'ISSUE')})</strong>
          <span>${sanitize(issue.reason || 'Details unavailable')}</span>
        </li>
      `).join('')}</ul>${issues.length > 10 ? `<p class="mt-2 mb-0">${sanitize(issues.length - 10)} more issues not shown.</p>` : ''}`
    : '<p class="mt-2 mb-0">No degraded or failed metros in the latest snapshot.</p>';

  canesBoxHealthSummary.innerHTML = `
    <p class="operation-message mb-2">Last run: ${sanitize(lastRunLabel)} · Week ${sanitize(weekLabel)}</p>
    <div class="operation-stat-grid">
      <span><strong>${sanitize(health?.verifiedMetroCount ?? 0)}/${sanitize(health?.totalMetroCount ?? 0)}</strong>Verified metros</span>
      <span><strong>${sanitize(health?.sampledStoreCount ?? 0)}/${sanitize(health?.targetStoreCount ?? 0)}</strong>Store samples (${sanitize(storeYieldText)})</span>
      <span><strong>${sanitize(health?.failedMetroCount ?? 0)}</strong>Failed · ${sanitize(health?.provisionalMetroCount ?? 0)} prov · ${sanitize(health?.excludedMetroCount ?? 0)} excl</span>
    </div>
    <p class="mt-2 mb-1">${sanitize(runMeta)}</p>
    ${issueMarkup}
  `;
}

function renderCanesBoxHealthError(message) {
  if (!canesBoxHealthSummary || !canesBoxHealthStatusPill || !canesBoxHealthCard) {
    return;
  }
  canesBoxHealthStatusPill.className = 'status-pill status-neutral';
  canesBoxHealthStatusPill.textContent = 'Unavailable';
  canesBoxHealthCard.className = 'operation-result mb-3 operation-neutral';
  canesBoxHealthSummary.innerHTML = `<p class="mb-0">${sanitize(message || 'Collector health could not be loaded.')}</p>`;
}

async function refreshCanesBoxHealth(button = null) {
  if (button) {
    button.disabled = true;
  }
  try {
    const health = await fetchJson(API.canesBoxTracker.health, { headers: authHeaders() });
    renderCanesBoxHealth(health);
  } catch (error) {
    renderCanesBoxHealthError(error?.message || 'Collector health could not be loaded.');
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

function renderRuntimeTelemetryError(message) {
  if (!runtimeTelemetrySummary || !runtimeTelemetryStatusPill) {
    return;
  }
  runtimeTelemetryStatusPill.className = 'status-pill status-neutral';
  runtimeTelemetryStatusPill.textContent = 'Unavailable';
  runtimeTelemetrySummary.className = 'operation-result operation-neutral';
  runtimeTelemetrySummary.innerHTML =
    `<p class="mb-0">${sanitize(message || 'Runtime telemetry could not be loaded.')}</p>`;
}

async function refreshRuntimeTelemetry(button = null) {
  if (!runtimeTelemetrySummary || !runtimeTelemetryStatusPill) {
    return;
  }
  const requestId = ++telemetryRequestSequence;
  if (button) {
    button.disabled = true;
  }
  runtimeTelemetryStatusPill.className = 'status-pill status-neutral';
  runtimeTelemetryStatusPill.textContent = 'Loading';
  try {
    const snapshot = await fetchJson(API.admin.telemetry, { headers: authHeaders() });
    if (requestId !== telemetryRequestSequence) {
      return;
    }
    const badge = telemetryOverallBadge(snapshot);
    runtimeTelemetryStatusPill.className = `status-pill ${badge.pillClass}`;
    runtimeTelemetryStatusPill.textContent = badge.label;
    runtimeTelemetrySummary.className = `operation-result operation-${badge.tone}`;
    runtimeTelemetrySummary.innerHTML = telemetryMarkup(snapshot);
  } catch (error) {
    if (requestId !== telemetryRequestSequence) {
      return;
    }
    renderRuntimeTelemetryError(error?.message || 'Runtime telemetry could not be loaded.');
  } finally {
    if (button && requestId === telemetryRequestSequence) {
      button.disabled = false;
    }
  }
}

async function collectCanesBoxIndex(button) {
  button.disabled = true;
  const originalLabel = button.textContent;
  button.textContent = 'Collecting…';
  renderOperationResult(
    canesBoxIndexOperationStatus,
    '<p class="operation-message mb-0">Collecting Raising Canes Box Index prices across configured metros…</p>',
    'neutral');
  try {
    const result = await fetchJson(API.canesBoxTracker.collect, {
      method: 'POST',
      headers: authHeaders(),
    });
    renderOperationResult(canesBoxIndexOperationStatus, canesBoxIndexResultMarkup(result), 'success');
  } catch (error) {
    renderOperationResult(
      canesBoxIndexOperationStatus,
      `<p class="operation-message mb-0">Collection failed: ${sanitize(error?.message || 'Unknown error.')}</p>`,
      'neutral');
    throw error;
  } finally {
    button.textContent = originalLabel;
    button.disabled = false;
    await refreshCanesBoxHealth();
  }
}

async function reviewCanesBoxMetro(button) {
  const action = button.getAttribute('data-canes-box-review');
  const weekStartDate = button.getAttribute('data-week-start-date');
  const metroName = button.getAttribute('data-metro-name');
  if (!action || !weekStartDate || !metroName) {
    return;
  }
  button.disabled = true;
  try {
    const rawNote = await promptDialog({
      title: `${action === 'approve' ? 'Approve' : 'Reject'} ${metroName}`,
      message: 'Review note (optional)',
      confirmLabel: action === 'approve' ? 'Approve' : 'Reject',
      maxLength: 500,
    });
    if (rawNote === null) {
      return;
    }
    const note = rawNote;
    const url = action === 'approve'
      ? API.canesBoxTracker.approveMetro(weekStartDate, metroName)
      : API.canesBoxTracker.rejectMetro(weekStartDate, metroName);
    const result = await fetchJson(url, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ note }),
    });
    renderOperationResult(canesBoxIndexOperationStatus, canesBoxIndexResultMarkup(result), 'success');
    await refreshCanesBoxHealth();
  } finally {
    button.disabled = false;
  }
}

async function saveManualCanesBoxPrice(form) {
  const data = new FormData(form);
  const payload = {
    metroName: String(data.get('metroName') || '').trim(),
    price: Number(data.get('price')),
    sourceUrl: String(data.get('sourceUrl') || '').trim(),
    note: String(data.get('note') || '').trim(),
  };
  if (!payload.metroName || !payload.price || !payload.sourceUrl) {
    showAlert('Metro, price, and evidence URL are required.');
    return;
  }
  const result = await fetchJson(API.canesBoxTracker.manualPrice, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  form.reset();
  renderOperationResult(canesBoxIndexOperationStatus, canesBoxIndexResultMarkup(result), 'success');
  await refreshCanesBoxHealth();
}

async function importZipCoordinates(button) {
  button.disabled = true;
  renderOperationResult(locationOperationStatus, 'Importing Census ZIP coordinates…');
  try {
    const result = await fetchJson(API.location.importCensusZipCoordinates, {
      method: 'POST',
      headers: authHeaders(),
    });
    renderOperationResult(locationOperationStatus, `
      <p class="operation-message">ZIP coordinate import complete.</p>
      <p class="operation-message">${sanitize(result.source || 'Source')} ${sanitize(result.sourceYear || '')}</p>
      ${resultSummary(result, [
        ['processed', 'Processed'],
        ['created', 'Created'],
        ['updated', 'Updated'],
        ['unchanged', 'Unchanged'],
        ['deleted', 'Deleted'],
      ])}
    `, 'success');
  } finally {
    button.disabled = false;
  }
}

async function loadUserPosts(accountId) {
  const target = document.getElementById('drawerUserPosts');
  if (!target) {
    return;
  }
  renderOperationResult(target, 'Loading posts…');
  const page = await fetchJson(API.posts.byAccount(accountId), { headers: authHeaders() }) || {};
  const posts = page.items || [];
  const postList = posts.slice(0, 8).map(post => `
    <li>
      <strong>${sanitize(post.content || post.text || post.id || 'Post')}</strong>
      <span>${post.createdOn ? sanitize(formatWhen(post.createdOn)) : sanitize(post.id || '')}</span>
    </li>
  `).join('');
  renderOperationResult(target, `
    <div class="operation-stat-grid">
      <span><strong>${posts.length}</strong>User posts</span>
    </div>
    ${postList ? `<ul class="operation-list">${postList}</ul>` : ''}
  `, 'success');
}

async function handleReportAction(target) {
  const reportId = target.getAttribute('data-report');
  const resolution = target.value;
  if (!reportId || !resolution) {
    return;
  }

  const reason = moderationReasonValue(await promptDialog({
    title: 'Report decision',
    message: 'Reason for this report decision:',
    confirmLabel: 'Save',
    maxLength: 500,
  }));
  if (!reason) {
    target.value = '';
    showAlert('A moderation reason of 500 characters or fewer is required.');
    return;
  }
  target.disabled = true;
  try {
    await resolveReport(reportId, resolution, reason);
    await refreshDashboard();
    closeDrawer();
  } catch (error) {
    showAlert(error.message || 'Failed to resolve report.');
  } finally {
    target.disabled = false;
  }
}

async function handleUserAction(target) {
  const accountId = target.getAttribute('data-account');
  const action = target.value;
  if (!accountId || !action) {
    return;
  }

  const reason = moderationReasonValue(await promptDialog({
    title: 'Account change',
    message: 'Reason for this account change:',
    confirmLabel: 'Save',
    maxLength: 500,
  }));
  if (!reason) {
    target.value = '';
    showAlert('A moderation reason of 500 characters or fewer is required.');
    return;
  }
  target.disabled = true;
  try {
    if (action === 'SUSPEND') {
      await updateAccount(accountId, { status: 'SUSPENDED', moderationReason: reason });
    } else if (action === 'ACTIVATE') {
      await updateAccount(accountId, { status: 'ACTIVE', moderationReason: reason });
    } else {
      const role = promotedRoleForAction(action);
      if (role) {
        await updateAccount(accountId, { role, moderationReason: reason });
      }
    }
    await refreshDashboard();
    closeDrawer();
  } catch (error) {
    showAlert(error.message || 'Failed to update user.');
  } finally {
    target.disabled = false;
  }
}

async function handleOperation(button) {
  const operation = button.getAttribute('data-operation');
  clearAlert();
  try {
    if (operation === 'wfl-import') {
      await importRestaurants(button);
    } else if (operation === 'wfl-dedupe') {
      await dedupeRestaurants(button);
    } else if (operation === 'wfl-load') {
      button.disabled = true;
      await loadWflCounts();
    } else if (operation === 'canes-box-health-refresh') {
      await refreshCanesBoxHealth(button);
    } else if (operation === 'runtime-telemetry-refresh') {
      await refreshRuntimeTelemetry(button);
    } else if (operation === 'canes-box-index-collect') {
      await collectCanesBoxIndex(button);
    } else if (operation === 'location-zip-import') {
      await importZipCoordinates(button);
    }
  } catch (error) {
    showAlert(error.message || 'Operation failed.');
  } finally {
    button.disabled = false;
  }
}

/** Wires previous and next buttons that move one page and roll back when loading fails. */
function wirePager({ previous, next, getQuery, setQuery, totalPages, refresh, noun }) {
  const move = async (step, direction) => {
    setQuery({ ...getQuery(), page: getQuery().page + step });
    try {
      await refresh();
    } catch (error) {
      setQuery({ ...getQuery(), page: getQuery().page - step });
      showAlert(error?.message || `Failed to load the ${direction} ${noun} page.`);
    }
  };
  previous?.addEventListener('click', async () => {
    if (getQuery().page <= 0) {
      return;
    }
    await move(-1, 'previous');
  });
  next?.addEventListener('click', async () => {
    if (getQuery().page + 1 >= totalPages()) {
      return;
    }
    await move(1, 'next');
  });
}

function wireEvents() {
  wflInventoryFilters?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(wflInventoryFilters);
    restaurantInventoryQuery = {
      ...restaurantInventoryQuery,
      name: String(values.get('name') || '').trim(),
      city: String(values.get('city') || '').trim(),
      state: String(values.get('state') || '').trim(),
      cursor: '',
    };
    try {
      await loadRestaurantInventory();
    } catch (error) {
      showAlert(error.message || 'Failed to search restaurant inventory.');
    }
  });

  wflInventoryMore?.addEventListener('click', async () => {
    if (!restaurantInventoryNextCursor) {
      return;
    }
    restaurantInventoryQuery = { ...restaurantInventoryQuery, cursor: restaurantInventoryNextCursor };
    wflInventoryMore.disabled = true;
    try {
      await loadRestaurantInventory({ append: true });
    } catch (error) {
      showAlert(error.message || 'Failed to load more restaurants.');
    } finally {
      wflInventoryMore.disabled = false;
    }
  });

  reportFilters?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const filters = reportFilterValue(reportFilters);
    if ((filters.from && !filters.to) || (!filters.from && filters.to)) {
      showAlert('Report date filters require both From and To.');
      return;
    }
    reportQuery = { ...reportQuery, ...filters, page: 0 };
    try {
      await refreshReports();
    } catch (error) {
      showAlert(error?.message || 'Failed to filter reports.');
    }
  });

  wirePager({
    previous: reportPrevious,
    next: reportNext,
    getQuery: () => reportQuery,
    setQuery: query => { reportQuery = query; },
    totalPages: () => reportPageState.totalPages,
    refresh: refreshReports,
    noun: 'report',
  });

  activityFilters?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const filters = activityFilterValue(activityFilters);
    if ((filters.from && !filters.to) || (!filters.from && filters.to)) {
      showAlert('Audit date filters require both From and To.');
      return;
    }
    activityQuery = { ...activityQuery, ...filters, page: 0 };
    try {
      await refreshActivity();
    } catch (error) {
      showAlert(error?.message || 'Failed to filter audit activity.');
    }
  });

  wirePager({
    previous: activityPrevious,
    next: activityNext,
    getQuery: () => activityQuery,
    setQuery: query => { activityQuery = query; },
    totalPages: () => activityPageState.totalPages,
    refresh: refreshActivity,
    noun: 'audit',
  });

  userFilters?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(userFilters);
    accountQuery = {
      ...accountQuery,
      page: 0,
      text: String(values.get('text') || '').trim(),
      status: String(values.get('status') || ''),
      role: String(values.get('role') || ''),
      sort: String(values.get('sort') || 'createdOn'),
      direction: String(values.get('direction') || 'desc'),
    };
    try {
      await refreshAccounts();
    } catch (error) {
      showAlert(error?.message || 'Failed to filter accounts.');
    }
  });

  wirePager({
    previous: userPrevious,
    next: userNext,
    getQuery: () => accountQuery,
    setQuery: query => { accountQuery = query; },
    totalPages: () => accountPageState.totalPages,
    refresh: refreshAccounts,
    noun: 'account',
  });

  document.addEventListener('click', (event) => {
    const action = event.target;
    const operationButton = action.closest?.('[data-operation]');
    if (operationButton instanceof HTMLButtonElement) {
      void handleOperation(operationButton);
      return;
    }

    const canesReviewButton = action.closest?.('[data-canes-box-review]');
    if (canesReviewButton instanceof HTMLButtonElement) {
      reviewCanesBoxMetro(canesReviewButton).catch(error => showAlert(error.message || 'Failed to review price.'));
      return;
    }

    const userPostsButton = action.closest?.('[data-user-posts]');
    if (userPostsButton instanceof HTMLButtonElement) {
      loadUserPosts(userPostsButton.getAttribute('data-user-posts'))
        .catch(error => showAlert(error?.message || 'Failed to load user posts.'));
      return;
    }

    if (action.closest?.('.queue-actions')) {
      return;
    }

    const card = event.target.closest?.('.queue-card');
    if (!card) {
      return;
    }
    openDrawer(card.getAttribute('data-detail-type'), card.getAttribute('data-id'));
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeDrawer();
    }
    if (event.key !== 'Enter') {
      return;
    }
    const card = event.target.closest?.('.queue-card');
    if (!card) {
      return;
    }
    openDrawer(card.getAttribute('data-detail-type'), card.getAttribute('data-id'));
  });

  document.addEventListener('change', async (event) => {
    const target = event.target;
    if (target instanceof HTMLSelectElement && target.classList.contains('report-action')) {
      await handleReportAction(target);
    } else if (target instanceof HTMLSelectElement && target.classList.contains('user-action')) {
      await handleUserAction(target);
    }
  });

  canesBoxManualPriceForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearAlert();
    try {
      await saveManualCanesBoxPrice(canesBoxManualPriceForm);
    } catch (error) {
      showAlert(error.message || 'Failed to save manual price.');
    }
  });

  drawerClose?.addEventListener('click', closeDrawer);
  const tabButtons = [...document.querySelectorAll('#backOfficeTabs [role="tab"][data-tab-target]')];
  const activateTab = (nextButton) => {
    const targetSelector = nextButton.getAttribute('data-tab-target');
    const targetPanel = targetSelector ? document.querySelector(targetSelector) : null;
    if (!targetPanel) {
      return;
    }
    for (const button of tabButtons) {
      const isSelected = button === nextButton;
      button.classList.toggle('active', isSelected);
      button.setAttribute('aria-selected', String(isSelected));
      const panelSelector = button.getAttribute('data-tab-target');
      const panel = panelSelector ? document.querySelector(panelSelector) : null;
      if (panel) {
        panel.classList.toggle('active', isSelected);
        panel.classList.toggle('show', isSelected);
      }
    }
    if (nextButton === operationsTabButton) {
      void refreshRuntimeTelemetry();
    }
  };
  for (const button of tabButtons) {
    button.addEventListener('click', () => activateTab(button));
  }
}

async function gateBackOffice() {
  if (!isLoggedIn()) {
    window.location.replace('/404');
    return;
  }

  try {
    const account = await fetchJson(API.accounts.me);
    const role = account?.role || '';
    if (role !== 'ADMIN') {
      window.location.replace('/404');
      return;
    }

    localStorage.setItem('cbellRole', role);
    content?.classList.remove('d-none');
    setLoading();
    wireEvents();
    await refreshDashboard();
    content.dataset.dashboardReady = 'true';
    content.dispatchEvent(new Event('back-office-ready'));
  } catch (error) {
    if (error?.message) {
      showAlert(error.message);
    }
    window.location.replace('/404');
  }
}

void gateBackOffice();
