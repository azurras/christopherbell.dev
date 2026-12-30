/**
 * Notification center page.
 *
 * Renders the full signed-in notification list while the nav keeps only the
 * three most recent items in its dropdown.
 */
import { API } from './lib/api.js';
import { connectEventStream } from './lib/sse.js';
import { authHeaders, fetchJson, formatWhen, getAuthToken, loginRedirectUrl, safeRedirectTarget } from './lib/util.js';
import {
  notificationPreferenceEntries,
  notificationPreferencePayload,
  mergeNotificationPages,
  notificationTargetUrl,
  notificationText,
  notificationTitle,
  unreadNotificationCount
} from './lib/notifications.js';

const page = document.getElementById('notificationsPage');
const list = document.getElementById('notificationsList');
const alertBox = document.getElementById('notificationsAlert');
const settingsForm = document.getElementById('notificationSettingsForm');
const settingsStatus = document.getElementById('notificationSettingsStatus');
const loadMoreButton = document.getElementById('loadMoreNotifications');
const markAllReadButton = document.getElementById('markAllNotificationsRead');
const notificationState = { items: [], nextCursor: null, loading: false };

export function applyNotificationStreamEvent(items, event) {
  const current = Array.isArray(items) ? [...items] : [];
  if (!event?.type) {
    return { items: current, changed: false };
  }
  if (event.type === 'notification-created' && event.notification?.id) {
    if (current.some(item => item.id === event.notification.id)) {
      return { items: current, changed: false };
    }
    return { items: [event.notification, ...current], changed: true };
  }
  if (event.type === 'notification-read' && event.notificationId) {
    let changed = false;
    const updated = current.map(item => {
      if (item.id !== event.notificationId || item.read) {
        return item;
      }
      changed = true;
      return { ...item, read: true };
    });
    return { items: updated, changed };
  }
  if (event.type === 'notifications-read-all') {
    const updated = current.map(item => ({ ...item, read: true }));
    return { items: updated, changed: current.some(item => !item.read) };
  }
  return { items: current, changed: false };
}

function showError(message) {
  if (!alertBox) {
    return;
  }
  alertBox.textContent = message;
  alertBox.classList.remove('d-none');
}

function clearError() {
  if (!alertBox) {
    return;
  }
  alertBox.textContent = '';
  alertBox.classList.add('d-none');
}

function setSettingsStatus(message) {
  if (!settingsStatus) {
    return;
  }
  settingsStatus.textContent = message || '';
}

/** Resolve a notification click destination from in-memory data instead of DOM attributes. */
export function safeNotificationTarget(notifications, notificationId) {
  const matched = (Array.isArray(notifications) ? notifications : [])
    .find(notification => notification?.id && notification.id === notificationId);
  const rawTarget = matched ? notificationTargetUrl(matched) : '/notifications';
  return safeRedirectTarget(rawTarget, '/notifications');
}

function validatedNotificationTarget(notification) {
  return safeRedirectTarget(notificationTargetUrl(notification), '/notifications');
}

/** Build one notification row using safe DOM APIs with no HTML parsing. */
export function buildNotificationItemElement(notification, onActivate) {
  const unread = !notification?.read;
  const notificationId = String(notification?.id ?? '');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = unread ? 'notification-center-item unread' : 'notification-center-item';
  button.dataset.notificationId = notificationId;
  button.dataset.targetUrl = validatedNotificationTarget(notification);

  const stateSpan = document.createElement('span');
  stateSpan.className = 'notification-center-state';
  stateSpan.textContent = unread ? 'Unread' : 'Read';

  const copySpan = document.createElement('span');
  copySpan.className = 'notification-center-copy';
  const titleElement = document.createElement('strong');
  titleElement.textContent = notificationTitle(notification);
  const bodyElement = document.createElement('span');
  bodyElement.textContent = notificationText(notification);
  copySpan.replaceChildren(titleElement, bodyElement);

  const timestampElement = document.createElement('time');
  timestampElement.textContent = formatWhen(notification?.createdOn);

  button.replaceChildren(stateSpan, copySpan, timestampElement);
  button.addEventListener('click', () => onActivate(notificationId));
  return button;
}

function buildEmptyNotificationsElement() {
  const container = document.createElement('div');
  container.className = 'feed-empty-state notifications-empty-state';
  const heading = document.createElement('h2');
  heading.textContent = 'No notifications yet';
  const message = document.createElement('p');
  message.textContent = 'Likes, replies, mentions, messages, and lunch invites appear here.';
  container.replaceChildren(heading, message);
  return container;
}

/** Build category toggle controls using safe DOM APIs. */
export function buildNotificationSettingsElements(preferences = {}, onChange = null) {
  return notificationPreferenceEntries().map(([key, labelText]) => {
    const label = document.createElement('label');
    label.className = 'notification-setting-toggle';

    const span = document.createElement('span');
    span.textContent = labelText;

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.notificationSetting = key;
    input.checked = preferences?.[key] !== false;
    if (typeof onChange === 'function') {
      input.addEventListener('change', onChange);
    }

    label.replaceChildren(span, input);
    return label;
  });
}

function renderNotificationSettings(preferences) {
  if (!settingsForm) {
    return;
  }
  const elements = buildNotificationSettingsElements(preferences, saveNotificationSettings);
  settingsForm.replaceChildren(...elements);
}

async function loadNotificationSettings() {
  if (!settingsForm) {
    return;
  }
  setSettingsStatus('Loading settings...');
  try {
    const preferences = await fetchJson(API.notifications.preferences, {
      headers: authHeaders(),
      redirectOnUnauthorized: true,
    });
    renderNotificationSettings(preferences);
    setSettingsStatus('');
  } catch (error) {
    setSettingsStatus(error.message || 'Could not load notification settings.');
  }
}

async function saveNotificationSettings() {
  if (!settingsForm) {
    return;
  }
  setSettingsStatus('Saving settings...');
  try {
    const preferences = await fetchJson(API.notifications.preferences, {
      method: 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(notificationPreferencePayload(settingsForm)),
      redirectOnUnauthorized: true,
    });
    renderNotificationSettings(preferences);
    setSettingsStatus('Settings saved.');
  } catch (error) {
    setSettingsStatus(error.message || 'Could not save notification settings.');
  }
}

function updateNotificationControls() {
  if (loadMoreButton) {
    loadMoreButton.classList.toggle('d-none', !notificationState.nextCursor);
    loadMoreButton.disabled = notificationState.loading;
  }
  if (markAllReadButton) {
    markAllReadButton.disabled = notificationState.loading
      || unreadNotificationCount(notificationState.items) === 0;
  }
}

async function openNotification(notificationId) {
  const targetUrl = safeNotificationTarget(notificationState.items, notificationId);
  if (notificationId) {
    try {
      await fetchJson(API.notifications.markRead(notificationId), {
        method: 'POST',
        headers: authHeaders(),
        redirectOnUnauthorized: true,
      });
      notificationState.items = notificationState.items.map(notification =>
        notification.id === notificationId ? { ...notification, read: true } : notification);
      document.dispatchEvent(new CustomEvent('notifications:changed'));
    } catch (_) {
      // Navigation is still useful even if marking read fails.
    }
  }
  window.location.href = targetUrl;
}

function renderNotifications(notifications) {
  if (!list) {
    return;
  }
  if (!Array.isArray(notifications) || notifications.length === 0) {
    list.replaceChildren(buildEmptyNotificationsElement());
    return;
  }

  const items = notifications.map(notification =>
    buildNotificationItemElement(notification, openNotification));
  list.replaceChildren(...items);
  updateNotificationControls();
}

async function loadNotifications(cursor = null) {
  if (!page) {
    return;
  }
  if (!getAuthToken()) {
    window.location.href = loginRedirectUrl('/notifications');
    return;
  }
  if (notificationState.loading) {
    return;
  }
  clearError();
  notificationState.loading = true;
  updateNotificationControls();
  try {
    const [notificationPage] = await Promise.all([
      fetchJson(API.notifications.page(cursor, 25), {
        headers: authHeaders(),
        redirectOnUnauthorized: true,
      }),
      cursor ? Promise.resolve() : loadNotificationSettings()
    ]);
    notificationState.items = mergeNotificationPages(
      cursor ? notificationState.items : [], notificationPage?.items || []);
    notificationState.nextCursor = notificationPage?.nextCursor || null;
    renderNotifications(notificationState.items);
  } catch (error) {
    showError(error.message || 'Could not load notifications.');
  } finally {
    notificationState.loading = false;
    updateNotificationControls();
  }
}

async function markAllRead() {
  if (notificationState.loading) {
    return;
  }
  notificationState.loading = true;
  updateNotificationControls();
  clearError();
  try {
    await fetchJson(API.notifications.markAllRead, {
      method: 'POST',
      headers: authHeaders(),
      redirectOnUnauthorized: true,
    });
    notificationState.items = notificationState.items.map(notification => ({
      ...notification,
      read: true
    }));
    renderNotifications(notificationState.items);
    document.dispatchEvent(new CustomEvent('notifications:changed'));
  } catch (error) {
    showError(error.message || 'Could not mark notifications read.');
  } finally {
    notificationState.loading = false;
    updateNotificationControls();
  }
}

loadMoreButton?.addEventListener('click', () => loadNotifications(notificationState.nextCursor));
markAllReadButton?.addEventListener('click', markAllRead);

document.addEventListener('DOMContentLoaded', () => {
  void loadNotifications();
  if (page && getAuthToken()) {
    const handleStreamEvent = (event) => {
      const outcome = applyNotificationStreamEvent(notificationState.items, event);
      if (outcome.changed) {
        notificationState.items = outcome.items;
        renderNotifications(notificationState.items);
      }
    };
    connectEventStream(API.notifications.stream, {
      events: {
        'notification-created': handleStreamEvent,
        'notification-read': handleStreamEvent,
        'notifications-read-all': handleStreamEvent,
      },
    });
  }
});
