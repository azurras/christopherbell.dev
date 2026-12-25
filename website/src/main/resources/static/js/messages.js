import { API } from './lib/api.js';
import { connectEventStream } from './lib/sse.js';
import { renderAlert } from './lib/status-message.js';
import { appendTextWithMentionLinks, authHeaders, fetchJson, formatWhen, isLoggedIn, sanitize, loginRedirectUrl } from './lib/util.js';

let ACTIVE_USERNAME = null;
let CONVERSATIONS = [];
let THREAD_STATE = { items: [], nextCursor: null };
let SEEN_MESSAGE_IDS = new Set();
let conversationSelectionGeneration = 0;
let messageDraftGeneration = 0;
let suggestionTimer = null;
let suggestionRequest = null;
let typingIndicatorTimer = null;
let lastTypingPingMs = 0;
const MESSAGE_SUGGESTION_LIMIT = 8;
const MESSAGE_SUGGESTION_DEBOUNCE_MS = 200;
const TYPING_PING_INTERVAL_MS = 2500;
const TYPING_INDICATOR_TTL_MS = 3500;

export function shouldSendTypingPing(lastSentMs, nowMs, intervalMs = TYPING_PING_INTERVAL_MS) {
  if (!Number.isFinite(nowMs)) {
    return false;
  }
  return !Number.isFinite(lastSentMs) || lastSentMs <= 0 || (nowMs - lastSentMs) >= intervalMs;
}

export function applyConversationReadEvent(threadItems, event) {
  const current = Array.isArray(threadItems) ? [...threadItems] : [];
  const readIds = new Set(Array.isArray(event?.messageIds) ? event.messageIds : []);
  if (!readIds.size) {
    return { items: current, changed: false };
  }
  let changed = false;
  const updated = current.map(item => {
    if (!item?.id || !readIds.has(item.id) || item.read) {
      return item;
    }
    changed = true;
    return { ...item, read: true };
  });
  return { items: updated, changed };
}

function clearTypingIndicator() {
  if (typingIndicatorTimer !== null && typeof window?.clearTimeout === 'function') {
    window.clearTimeout(typingIndicatorTimer);
  }
  typingIndicatorTimer = null;
  const indicator = document.getElementById('typingIndicator');
  if (indicator) {
    indicator.textContent = '';
    indicator.classList.add('d-none');
  }
}

function showTypingIndicator(username) {
  const indicator = document.getElementById('typingIndicator');
  if (!indicator || !username) {
    return;
  }
  indicator.textContent = `@${username} is typing...`;
  indicator.classList.remove('d-none');
  if (typingIndicatorTimer !== null && typeof window?.clearTimeout === 'function') {
    window.clearTimeout(typingIndicatorTimer);
  }
  if (typeof window?.setTimeout === 'function') {
    typingIndicatorTimer = window.setTimeout(() => clearTypingIndicator(), TYPING_INDICATOR_TTL_MS);
  }
}

function maybeSendTypingPing() {
  if (!ACTIVE_USERNAME) {
    return;
  }
  const now = Date.now();
  if (!shouldSendTypingPing(lastTypingPingMs, now, TYPING_PING_INTERVAL_MS)) {
    return;
  }
  lastTypingPingMs = now;
  const target = ACTIVE_USERNAME;
  void fetchJson(API.messages.typing(target), {
    method: 'POST',
    headers: authHeaders(),
    body: '{}',
  }).catch(() => {
    // Typing indicator is ephemeral and best-effort.
  });
}

function sameHandle(first, second) {
  if (!first || !second) {
    return false;
  }
  return String(first).toLowerCase() === String(second).toLowerCase();
}

export function applyIncomingMessageEvent({
  conversations = [],
  threadItems = [],
  activeUsername = null,
  seenIds = new Set(),
} = {}, event) {
  const message = event?.message;
  const conversationWith = event?.conversationWith || '';
  if (!message?.id || !conversationWith) {
    return { conversations: [...conversations], threadItems: [...threadItems], activeMatch: false, duplicate: false };
  }
  const duplicate = seenIds.has(message.id) || threadItems.some(item => item.id === message.id);
  seenIds.add(message.id);
  const activeMatch = sameHandle(conversationWith, activeUsername);
  const nextThreadItems = activeMatch && !duplicate
    ? [...threadItems, message]
    : [...threadItems];

  const existingIndex = conversations.findIndex(item => sameHandle(item.username, conversationWith));
  const existing = existingIndex >= 0 ? conversations[existingIndex] : null;
  const nextUnread = activeMatch
    ? 0
    : duplicate || message.mine
      ? Number(existing?.unreadCount || 0)
      : Number(existing?.unreadCount || 0) + 1;
  const updatedSummary = {
    accountId: existing?.accountId || (message.mine ? message.recipientAccountId : message.senderAccountId),
    username: existing?.username || conversationWith,
    displayName: existing?.displayName || conversationWith,
    latestText: message.text || existing?.latestText || '',
    lastMessageOn: message.createdOn || existing?.lastMessageOn || null,
    unreadCount: nextUnread,
  };
  const nextConversations = [
    updatedSummary,
    ...conversations.filter((_, index) => index !== existingIndex),
  ];
  return {
    conversations: nextConversations,
    threadItems: nextThreadItems,
    activeMatch,
    duplicate,
  };
}

export function applyConversationArchivedEvent({
  conversations = [],
  threadItems = [],
  activeUsername = null,
} = {}, event) {
  const otherUsername = event?.conversationWith || '';
  const otherAccountId = event?.otherAccountId || '';
  const matchesTarget = (conversation) => (
    sameHandle(conversation?.username, otherUsername)
    || (Boolean(otherAccountId) && conversation?.accountId === otherAccountId)
  );
  const activeEntry = conversations.find(item => sameHandle(item?.username, activeUsername));
  const clearedActive = sameHandle(activeUsername, otherUsername)
    || (Boolean(activeEntry) && matchesTarget(activeEntry));
  return {
    conversations: conversations.filter(conversation => !matchesTarget(conversation)),
    threadItems: clearedActive ? [] : [...threadItems],
    clearedActive,
  };
}

function dispatchNotificationsChanged() {
  if (typeof document?.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    document.dispatchEvent(new CustomEvent('notifications:changed'));
  }
}

function updateMessagesStreamStatus(pill, state) {
  if (!pill) {
    return;
  }
  if (state === 'connected') {
    pill.textContent = 'Live';
    pill.className = 'stream-status-pill is-live';
  } else if (state === 'reconnecting') {
    pill.textContent = 'Reconnecting';
    pill.className = 'stream-status-pill is-reconnecting';
  } else {
    pill.className = 'stream-status-pill d-none';
  }
}

export function conversationRowMarkup(conversation, activeUsername) {
  const username = conversation.username || '';
  const active = username === activeUsername;
  const unread = Number(conversation.unreadCount || 0);
  const rowClasses = ['conversation-row'];
  if (active) {
    rowClasses.push('active');
  }
  if (unread > 0) {
    rowClasses.push('is-unread');
  }
  return `
      <button class="${rowClasses.join(' ')}" type="button" data-username="${sanitize(username)}">
        <span class="conversation-avatar">${sanitize((username || '?')[0].toUpperCase())}</span>
        <span class="conversation-main">
          <strong>@${sanitize(username || 'unknown')}</strong>
          <small>${sanitize(conversation.latestText || 'No message text')}</small>
        </span>
        ${unread > 0 ? `<span class="conversation-unread" aria-label="${unread} unread messages">${unread > 9 ? '9+' : unread}</span>` : ''}
      </button>`;
}

export function shouldFetchMessageSuggestions(enteredHandle) {
  return String(enteredHandle || '').trim().length > 0;
}

export function parseConversationPage(payload) {
  const validCursor = payload?.nextCursor === null
      || typeof payload?.nextCursor === 'string';
  if (!payload || !Array.isArray(payload.items) || !validCursor) {
    throw new TypeError('Server returned an invalid conversation page.');
  }
  return { items: [...payload.items], nextCursor: payload.nextCursor };
}

export function mergeOlderConversationPage(currentItems, olderPage) {
  return [...olderPage.items, ...currentItems];
}

export function messageSuggestionListMarkup(suggestions) {
  if (!Array.isArray(suggestions) || suggestions.length === 0) {
    return '<div class="message-suggestion-empty">No matching handles</div>';
  }

  return suggestions.map(suggestion => {
    const username = suggestion?.username || '';
    return `<button class="message-suggestion-option" type="button" role="option" data-username="${sanitize(username)}">
      <span class="message-suggestion-avatar">${sanitize((username || '?')[0].toUpperCase())}</span>
      <span>@${sanitize(username)}</span>
    </button>`;
  }).join('');
}

function alertBox() {
  return document.getElementById('messagesAlert');
}

function showAlert(message) {
  renderAlert(alertBox(), message);
}

function clearAlert() {
  alertBox()?.classList.add('d-none');
}

function suggestionBox() {
  return document.getElementById('recipientSuggestions');
}

function clearRecipientSuggestions() {
  const box = suggestionBox();
  if (!box) {
    return;
  }
  box.innerHTML = '';
  box.classList.add('d-none');
}

function renderRecipientSuggestions(suggestions) {
  const box = suggestionBox();
  if (!box) {
    return;
  }
  box.innerHTML = messageSuggestionListMarkup(suggestions);
  box.classList.remove('d-none');
  box.querySelectorAll('[data-username]').forEach(option => {
    option.addEventListener('click', async () => {
      const username = option.dataset.username || '';
      const input = document.getElementById('recipientHandle');
      if (input) {
        input.value = username;
      }
      clearRecipientSuggestions();
      await openConversation(username);
    });
  });
}

function getInitialTarget() {
  const params = new URLSearchParams(window.location.search);
  return params.get('with') || params.get('to');
}

function updateCounter() {
  const draftText = document.getElementById('messageText')?.value || '';
  const characterCount = document.getElementById('messageCount');
  if (characterCount) {
    characterCount.textContent = `${draftText.length} / 1000`;
  }
}

async function loadRecipientSuggestions(enteredHandle) {
  const prefix = String(enteredHandle || '').trim();
  if (!shouldFetchMessageSuggestions(prefix)) {
    clearRecipientSuggestions();
    return;
  }

  suggestionRequest?.abort();
  suggestionRequest = new AbortController();
  try {
    const suggestions = await fetchJson(API.accounts.search(prefix, MESSAGE_SUGGESTION_LIMIT), {
      headers: authHeaders(),
      redirectOnUnauthorized: true,
      signal: suggestionRequest.signal,
    });
    renderRecipientSuggestions(suggestions || []);
  } catch (suggestionFailure) {
    if (suggestionFailure.name !== 'AbortError') {
      clearRecipientSuggestions();
    }
  }
}

function scheduleRecipientSuggestionLoad(enteredHandle) {
  window.clearTimeout(suggestionTimer);
  suggestionTimer = window.setTimeout(
      () => loadRecipientSuggestions(enteredHandle),
      MESSAGE_SUGGESTION_DEBOUNCE_MS);
}

function renderConversations() {
  const list = document.getElementById('conversationList');
  if (!list) {
    return;
  }
  if (!CONVERSATIONS.length) {
    list.innerHTML = `
      <div class="conversation-empty">
        No signals yet. Start one with a handle.
      </div>`;
    return;
  }
  list.innerHTML = CONVERSATIONS.map(conversation => conversationRowMarkup(conversation, ACTIVE_USERNAME)).join('');
  list.querySelectorAll('.conversation-row').forEach(row => {
    row.addEventListener('click', () => openConversation(row.dataset.username));
  });
}

function renderMessages(messages, scrollToEnd = true) {
  const list = document.getElementById('messageList');
  if (!list) {
    return;
  }
  if (!messages.length) {
    list.innerHTML = `
      <div class="feed-empty-state message-empty-state">
        <h2>No signals yet</h2>
        <p>Send the first private message in this conversation.</p>
      </div>`;
    return;
  }
  list.innerHTML = '';
  for (const message of messages) {
    const row = document.createElement('div');
    row.className = `message-bubble-row ${message.mine ? 'is-mine' : 'is-theirs'}`;
    row.innerHTML = `
      <div class="message-bubble">
        <div class="message-bubble-meta">
          <span>${message.mine ? 'You' : `@${sanitize(message.senderUsername || ACTIVE_USERNAME || 'user')}`}</span>
          <time>${formatWhen(message.createdOn)}</time>
          ${message.mine && message.read ? '<span class="message-seen-label">Seen</span>' : ''}
        </div>
        <p></p>
      </div>`;
    appendTextWithMentionLinks(row.querySelector('p'), message.text || '');
    list.appendChild(row);
  }
  if (scrollToEnd) {
    list.scrollTop = list.scrollHeight;
  }
}

function renderConversationActions() {
  const older = document.getElementById('loadOlderMessages');
  const archive = document.getElementById('archiveConversation');
  older?.classList.toggle('d-none', !ACTIVE_USERNAME || !THREAD_STATE.nextCursor);
  archive?.classList.toggle('d-none', !ACTIVE_USERNAME);
}

async function loadConversations(selectionGeneration = null) {
  const conversations = await fetchJson(`${API.messages.conversations}?limit=30`, {
    headers: authHeaders(),
    redirectOnUnauthorized: true,
  });
  if (selectionGeneration !== null
      && selectionGeneration !== conversationSelectionGeneration) return;
  CONVERSATIONS = conversations;
  renderConversations();
}

function isCurrentConversationSelectionFor(username, selectionGeneration) {
  return ACTIVE_USERNAME === username
      && conversationSelectionGeneration === selectionGeneration;
}

async function openConversation(username) {
  if (!username) {
    return;
  }
  clearAlert();
  clearRecipientSuggestions();
  clearTypingIndicator();
  lastTypingPingMs = 0;
  const selectedUsername = username.trim().replace(/^@/, '');
  const selectionGeneration = ++conversationSelectionGeneration;
  ACTIVE_USERNAME = selectedUsername;
  const title = document.getElementById('conversationTitle');
  if (title) {
    title.textContent = `@${selectedUsername}`;
  }
  const profileLink = document.getElementById('conversationProfileLink');
  if (profileLink) {
    profileLink.href = `/u/${encodeURIComponent(selectedUsername)}`;
    profileLink.classList.remove('d-none');
  }
  document.getElementById('messageForm')?.classList.remove('d-none');
  const olderMessagesButton = document.getElementById('loadOlderMessages');
  if (olderMessagesButton) {
    olderMessagesButton.disabled = false;
  }
  renderConversations();
  const page = parseConversationPage(await fetchJson(
      API.messages.conversationPage(selectedUsername, null, 50), {
    headers: authHeaders(),
    redirectOnUnauthorized: true,
  }));
  if (!isCurrentConversationSelectionFor(selectedUsername, selectionGeneration)) {
    return;
  }
  THREAD_STATE = page;
  for (const item of page.items) {
    if (item?.id) {
      SEEN_MESSAGE_IDS.add(item.id);
    }
  }
  renderMessages(THREAD_STATE.items);
  renderConversationActions();
  await loadConversations(selectionGeneration);
  if (!isCurrentConversationSelectionFor(selectedUsername, selectionGeneration)) {
    return;
  }
  renderConversations();
  const url = new URL(window.location.href);
  url.searchParams.set('with', selectedUsername);
  window.history.replaceState({}, '', url.toString());
}

async function loadOlderMessages() {
  if (!ACTIVE_USERNAME || !THREAD_STATE.nextCursor) {
    return;
  }
  const selectedUsername = ACTIVE_USERNAME;
  const selectionGeneration = conversationSelectionGeneration;
  const nextCursor = THREAD_STATE.nextCursor;
  const button = document.getElementById('loadOlderMessages');
  const list = document.getElementById('messageList');
  const priorHeight = list?.scrollHeight || 0;
  try {
    if (button) {
      button.disabled = true;
    }
    const olderPage = parseConversationPage(await fetchJson(
        API.messages.conversationPage(selectedUsername, nextCursor, 50), {
          headers: authHeaders(),
          redirectOnUnauthorized: true,
        }));
    if (!isCurrentConversationSelectionFor(selectedUsername, selectionGeneration)) {
      return;
    }
    THREAD_STATE = {
      items: mergeOlderConversationPage(THREAD_STATE.items, olderPage),
      nextCursor: olderPage.nextCursor,
    };
    renderMessages(THREAD_STATE.items, false);
    if (list) {
      list.scrollTop = Math.max(0, list.scrollHeight - priorHeight);
    }
    renderConversationActions();
  } catch (olderMessagesFailure) {
    if (isCurrentConversationSelectionFor(selectedUsername, selectionGeneration)) {
      showAlert(olderMessagesFailure?.message || 'Failed to load older messages.');
    }
  } finally {
    if (isCurrentConversationSelectionFor(selectedUsername, selectionGeneration)
        && button) button.disabled = false;
  }
}

async function archiveActiveConversation() {
  if (!ACTIVE_USERNAME) {
    return;
  }
  const button = document.getElementById('archiveConversation');
  const selectedUsername = ACTIVE_USERNAME;
  const selectionGeneration = conversationSelectionGeneration;
  let clearedGeneration = null;
  try {
    if (button) {
      button.disabled = true;
    }
    await fetchJson(API.messages.archiveConversation(selectedUsername), {
      method: 'POST',
      headers: authHeaders(),
      redirectOnUnauthorized: true,
      body: '{}',
    });
    if (!isCurrentConversationSelectionFor(selectedUsername, selectionGeneration)) {
      return;
    }
    clearedGeneration = ++conversationSelectionGeneration;
    ACTIVE_USERNAME = null;
    THREAD_STATE = { items: [], nextCursor: null };
    clearTypingIndicator();
    lastTypingPingMs = 0;
    document.getElementById('messageForm')?.classList.add('d-none');
    document.getElementById('conversationProfileLink')?.classList.add('d-none');
    const title = document.getElementById('conversationTitle');
    if (title) {
      title.textContent = 'Pick a conversation';
    }
    renderMessages([]);
    renderConversationActions();
    await loadConversations(clearedGeneration);
    if (conversationSelectionGeneration !== clearedGeneration) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('with');
    window.history.replaceState({}, '', url.toString());
  } catch (archiveFailure) {
    if (isCurrentConversationSelectionFor(selectedUsername, selectionGeneration)
        || (clearedGeneration !== null && ACTIVE_USERNAME === null
            && conversationSelectionGeneration === clearedGeneration)) {
      showAlert(archiveFailure?.message || 'Failed to archive conversation.');
    }
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

async function sendActiveMessage() {
  const textarea = document.getElementById('messageText');
  const button = document.getElementById('sendMessageBtn');
  const text = (textarea?.value || '').trim();
  if (!ACTIVE_USERNAME || !text) {
    return;
  }
  const selectedUsername = ACTIVE_USERNAME;
  const selectionGeneration = conversationSelectionGeneration;
  const submittedDraft = textarea.value;
  const submittedDraftGeneration = messageDraftGeneration;
  let completionGeneration = selectionGeneration;
  clearAlert();
  try {
    if (button) {
      button.disabled = true;
    }
    await fetchJson(API.messages.base, {
      method: 'POST',
      headers: authHeaders(),
      redirectOnUnauthorized: true,
      body: JSON.stringify({ recipientUsername: selectedUsername, text })
    });
    if (!isCurrentConversationSelectionFor(selectedUsername, selectionGeneration)) return;
    if (textarea && textarea.value === submittedDraft
        && messageDraftGeneration === submittedDraftGeneration) {
      textarea.value = '';
    }
    updateCounter();
    completionGeneration = conversationSelectionGeneration + 1;
    await openConversation(selectedUsername);
  } catch (sendFailure) {
    if (isCurrentConversationSelectionFor(selectedUsername, completionGeneration)) {
      showAlert(sendFailure.message);
    }
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  if (!isLoggedIn()) {
    window.location.href = loginRedirectUrl();
    return;
  }

  document.getElementById('messageText')?.addEventListener('input', () => {
    messageDraftGeneration += 1;
    updateCounter();
    maybeSendTypingPing();
  });
  document.getElementById('recipientHandle')?.addEventListener('input', (event) => {
    scheduleRecipientSuggestionLoad(event.target.value);
  });
  document.getElementById('messageForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    await sendActiveMessage();
  });
  document.getElementById('loadOlderMessages')?.addEventListener('click', loadOlderMessages);
  document.getElementById('archiveConversation')?.addEventListener(
      'click', archiveActiveConversation);
  document.getElementById('newConversationForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const username = document.getElementById('recipientHandle')?.value || '';
    await openConversation(username);
  });

  try {
    await loadConversations();
    const target = getInitialTarget();
    if (target) {
      const input = document.getElementById('recipientHandle');
      if (input) {
        input.value = target.replace(/^@/, '');
      }
      await openConversation(target);
    }
    const statusPill = document.getElementById('messagesStreamStatus');
    connectEventStream(API.messages.stream, {
      events: {
        'message-received': (event) => {
          const list = document.getElementById('messageList');
          const isNearBottom = list
            ? (list.scrollHeight - list.scrollTop - list.clientHeight) < 80
            : true;
          const result = applyIncomingMessageEvent({
            conversations: CONVERSATIONS,
            threadItems: THREAD_STATE.items,
            activeUsername: ACTIVE_USERNAME,
            seenIds: SEEN_MESSAGE_IDS,
          }, event);
          CONVERSATIONS = result.conversations;
          renderConversations();
          if (result.activeMatch && !result.duplicate) {
            if (!event?.message?.mine) {
              clearTypingIndicator();
            }
            THREAD_STATE = { ...THREAD_STATE, items: result.threadItems };
            const shouldScroll = Boolean(event?.message?.mine) || isNearBottom;
            renderMessages(THREAD_STATE.items, shouldScroll);
            if (!event?.message?.mine && !document.hidden && ACTIVE_USERNAME) {
              const selectedUsername = ACTIVE_USERNAME;
              const selectionGeneration = conversationSelectionGeneration;
              void fetchJson(API.messages.conversationPage(selectedUsername, null, 50), {
                headers: authHeaders(),
              }).then(() => {
                if (isCurrentConversationSelectionFor(selectedUsername, selectionGeneration)) {
                  dispatchNotificationsChanged();
                }
              }).catch(() => { /* ignore transient read-sync failure */ });
            }
          }
          if (!result.duplicate && !event?.message?.mine) {
            dispatchNotificationsChanged();
          }
        },
        'conversation-read': (event) => {
          if (!sameHandle(event?.conversationWith, ACTIVE_USERNAME)) {
            return;
          }
          const updated = applyConversationReadEvent(THREAD_STATE.items, event);
          if (updated.changed) {
            THREAD_STATE = { ...THREAD_STATE, items: updated.items };
            renderMessages(THREAD_STATE.items, false);
          }
        },
        'typing': (event) => {
          if (sameHandle(event?.conversationWith, ACTIVE_USERNAME)) {
            showTypingIndicator(event.conversationWith);
          }
        },
        'conversation-archived': (event) => {
          const result = applyConversationArchivedEvent({
            conversations: CONVERSATIONS,
            threadItems: THREAD_STATE.items,
            activeUsername: ACTIVE_USERNAME,
          }, event);
          CONVERSATIONS = result.conversations;
          renderConversations();
          if (result.clearedActive) {
            conversationSelectionGeneration += 1;
            ACTIVE_USERNAME = null;
            THREAD_STATE = { items: [], nextCursor: null };
            clearTypingIndicator();
            document.getElementById('messageForm')?.classList.add('d-none');
            document.getElementById('conversationProfileLink')?.classList.add('d-none');
            const title = document.getElementById('conversationTitle');
            if (title) {
              title.textContent = 'Pick a conversation';
            }
            renderMessages([]);
            renderConversationActions();
            const url = new URL(window.location.href);
            url.searchParams.delete('with');
            window.history.replaceState({}, '', url.toString());
          }
        },
      },
      onStateChange: (state) => updateMessagesStreamStatus(statusPill, state),
    });
  } catch (startupFailure) {
    showAlert(startupFailure.message);
  }
});
