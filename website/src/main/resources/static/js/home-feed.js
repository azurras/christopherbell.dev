import { authHeaders, fetchJson, sanitize, isLoggedIn, formatWhen, closeOnOutside, loginRedirectUrl } from './lib/util.js';
import { API } from './lib/api.js';
import { createFeedItem } from './lib/feed-render.js';
import { canDeleteFor, canEditFor, makeRendererContext } from './lib/feed-context.js';
import { sortVoidFeedItems } from './lib/feed-sort.js';
import { createInfiniteScroller } from './lib/infinite.js';
import { initComposer } from './lib/composer.js';
import { attachFeedShortcuts } from './lib/feed-shortcuts.js';
import { initPostImageLightbox } from './lib/image-lightbox.js';
import { initLazyMedia } from './lib/lazy-media.js';
import { clearAlertIfMessage, renderAlert } from './lib/status-message.js';
import { connectEventStream } from './lib/sse.js';
/**
 * Home feed page script.
 * - Renders global feed with infinite scroll, SSE live updates, and 15s polling fallback
 * - Provides a top composer for authenticated users
 * - Wires item actions (reply/like/delete) via feed-render + feed-context
 */

let USER_STATE = { id: null, role: null, username: null };
let LATEST_TS = null;
let SCROLLER = null;
let RENDER_CTX = null;
let FEED_ITEMS = [];
let ACTIVE_FILTER = 'all';
let ACTIVE_SORT = 'newest';
let feedLoadErrorMessage = null;
let streamConnected = false;
let pendingNewPosts = 0;
let FEED_SHORTCUTS = null;

/** Keep .active and aria-pressed in sync across Void feed filter buttons. */
export function syncFeedFilterState(filterButtons, activeFilter) {
  for (const button of filterButtons) {
    const isActive = (button.dataset?.filter || 'all') === activeFilter;
    button.classList?.toggle('active', isActive);
    button.setAttribute?.('aria-pressed', String(isActive));
  }
}

/** Format the sticky Void new-posts pill label. */
export function formatNewPostsLabel(count) {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (safeCount === 0) {
    return 'New posts';
  }
  return safeCount === 1 ? '1 new post' : `${safeCount} new posts`;
}

/** Increment the pending banner count when an off-screen SSE post arrives. */
export function nextPendingBannerCount(current, outcome) {
  const safeCurrent = Number.isFinite(current) && current > 0 ? Math.floor(current) : 0;
  return outcome?.showBanner ? safeCurrent + 1 : safeCurrent;
}

export function mergeFeedPageItems(existingItems, pageItems) {
  const existing = Array.isArray(existingItems) ? existingItems : [];
  const incoming = Array.isArray(pageItems) ? pageItems : [];
  if (!incoming.length) {
    return [...existing];
  }
  const seen = new Set(existing.map(item => item?.id).filter(Boolean));
  const merged = [...existing];
  for (const item of incoming) {
    if (item?.id && seen.has(item.id)) {
      continue;
    }
    if (item?.id) {
      seen.add(item.id);
    }
    merged.push(item);
  }
  return merged;
}

export function applyPostStreamEvent(items, event, {
  filter = 'all',
  sort = 'newest',
  isNearTop = true,
  currentUserId = null,
} = {}) {
  const current = Array.isArray(items) ? [...items] : [];
  if (!event || !event.type) {
    return { items: current, showBanner: false, changed: false, latestTs: null };
  }

  if (event.type === 'post-created') {
    const incoming = event.post;
    if (!incoming?.id) {
      return { items: current, showBanner: false, changed: false, latestTs: null };
    }
    if (current.some(item => item.id === incoming.id)) {
      return { items: current, showBanner: false, changed: false, latestTs: null };
    }
    const withoutOptimistic = current.filter(item => !(
      item.optimistic
      && item.accountId === incoming.accountId
      && item.text === incoming.text
    ));
    const replacedOptimistic = withoutOptimistic.length !== current.length;
    const isOwnPost = currentUserId !== null && incoming.accountId === currentUserId;
    if (filter === 'saved') {
      return { items: withoutOptimistic, showBanner: false, changed: replacedOptimistic, latestTs: null };
    }
    if ((filter === 'all' && sort === 'newest' && isNearTop) || replacedOptimistic || isOwnPost) {
      return {
        items: [incoming, ...withoutOptimistic],
        showBanner: false,
        changed: true,
        latestTs: incoming.createdOn || incoming.lastUpdatedOn || null,
      };
    }
    return {
      items: withoutOptimistic,
      showBanner: true,
      changed: replacedOptimistic,
      latestTs: null,
    };
  }

  if (event.type === 'post-updated' && event.postId) {
    let changed = false;
    const updated = current.map(item => {
      if (item.id !== event.postId) {
        return item;
      }
      changed = true;
      return {
        ...item,
        text: event.text ?? item.text,
        editedOn: event.editedOn ?? item.editedOn,
        linkPreviews: event.linkPreviews ?? item.linkPreviews,
        topics: event.topics ?? item.topics,
      };
    });
    return { items: updated, showBanner: false, changed, latestTs: null };
  }

  if (event.type === 'post-liked' && event.postId) {
    let changed = false;
    const updated = current.map(item => {
      if (item.id !== event.postId) {
        return item;
      }
      changed = true;
      return {
        ...item,
        likesCount: event.likesCount ?? item.likesCount,
        expiresOn: event.expiresOn !== undefined ? event.expiresOn : item.expiresOn,
        lastExtendedOn: event.lastExtendedOn ?? item.lastExtendedOn,
      };
    });
    return { items: updated, showBanner: false, changed, latestTs: null };
  }

  if (event.type === 'post-deleted' && event.postId) {
    const deletedRoot = Boolean(event.rootId && event.postId === event.rootId);
    const filtered = current.filter(item => {
      if (item.id === event.postId || item.parentId === event.postId) {
        return false;
      }
      if (deletedRoot && item.rootId === event.rootId) {
        return false;
      }
      return true;
    });
    return {
      items: filtered,
      showBanner: false,
      changed: filtered.length !== current.length,
      latestTs: null,
    };
  }

  return { items: current, showBanner: false, changed: false, latestTs: null };
}

function updateStreamStatus(pill, state) {
  if (!pill) {
    return;
  }
  if (state === 'reconnecting') {
    pill.textContent = 'Reconnecting';
    pill.className = 'stream-status-pill is-reconnecting';
  } else {
    pill.className = 'stream-status-pill d-none';
  }
}

function feedList() {
  return document.getElementById('feedList');
}

function showSkeleton() {
  const list = feedList();
  if (!list) {
    return;
  }
  list.innerHTML = Array.from({ length: 4 }).map(() => `
    <div class="feed-skeleton">
      <div class="skeleton-avatar"></div>
      <div class="skeleton-lines">
        <span></span>
        <span></span>
        <span></span>
      </div>
    </div>
  `).join('');
}

export function renderFeedLoadError(error, {
  list = feedList(),
  alert = document.getElementById('homeAlert'),
  hasRenderedItems = FEED_ITEMS.length > 0,
} = {}) {
  if (!hasRenderedItems) {
    list?.replaceChildren();
  }
  const message = error?.message || 'Could not load the feed.';
  const rendered = renderAlert(alert, message);
  feedLoadErrorMessage = rendered ? message : null;
  return rendered;
}

export function clearFeedLoadError() {
  const message = feedLoadErrorMessage;
  feedLoadErrorMessage = null;
  return clearAlertIfMessage(document.getElementById('homeAlert'), message);
}

function renderEmpty(message = 'No posts yet.') {
  const list = feedList();
  if (!list) {
    return;
  }
  list.innerHTML = `
    <div class="feed-empty-state">
      <h2>${sanitize(message)}</h2>
    </div>
  `;
}

function filteredItems() {
  let items = [...FEED_ITEMS];
  if (ACTIVE_FILTER === 'mine') {
    items = items.filter(item => item.accountId === USER_STATE.id || item.username === USER_STATE.username);
  } else if (ACTIVE_FILTER === 'following') {
    items = items.filter(item => item.accountId !== USER_STATE.id);
  } else if (ACTIVE_FILTER === 'replies') {
    items = items.filter(item => item.level && item.level > 0);
  }

  if (ACTIVE_FILTER === 'saved') {
    return items;
  }
  return sortVoidFeedItems(items, ACTIVE_SORT);
}

function renderFeed() {
  const list = feedList();
  if (!list || !RENDER_CTX) {
    return;
  }
  const items = filteredItems();
  list.innerHTML = '';
  if (!items.length) {
    const message = ACTIVE_FILTER === 'replies'
        ? 'No replies in this view yet.'
        : ACTIVE_FILTER === 'following'
            ? 'No posts from followed accounts yet.'
        : ACTIVE_FILTER === 'mine'
            ? 'You have not posted anything yet.'
        : ACTIVE_FILTER === 'saved'
            ? 'No saved posts yet.'
            : 'Nothing in the Void yet.';
    renderEmpty(message);
    return;
  }
  for (const post of items) {
    list.appendChild(createFeedItem(post, RENDER_CTX));
  }
  initLazyMedia(list);
  FEED_SHORTCUTS?.reapplySelection();
}

function optimisticPost(text) {
  return {
    id: `optimistic-${Date.now()}`,
    accountId: USER_STATE.id,
    username: USER_STATE.username || 'you',
    text,
    rootId: null,
    parentId: null,
    level: 0,
    likesCount: 0,
    liked: false,
    replyCount: 0,
    createdOn: new Date().toISOString(),
    lastUpdatedOn: new Date().toISOString(),
    optimistic: true,
  };
}

async function reloadFeed() {
  FEED_ITEMS = [];
  LATEST_TS = null;
  pendingNewPosts = 0;
  showSkeleton();
  SCROLLER?.loadInitial();
}

/** Wire page once DOM is ready. */
document.addEventListener('DOMContentLoaded', async () => {
  initPostImageLightbox();

  // Load current user to determine delete permissions before first render
  if (isLoggedIn()) {
    try {
      const me = await fetchJson(API.accounts.me, { headers: authHeaders() });
      USER_STATE = { id: me.id, role: me.role, username: me.username };
    } catch (_) { /* ignore */ }
  }
  // Close any open menus on outside click
  closeOnOutside('.post-menu');
  // Composer
  initComposer({
    selectors: {
      composer: '#composer',
      prompt: '#composerPrompt',
      textarea: '#postText',
      counter: '#charCount',
      button: '#postBtn',
      alert: '#homeAlert',
      preview: '#composerPreview',
    },
    isLoggedIn,
    draftKey: 'void:draft:home',
    onSubmit: async (text) => {
      const optimistic = optimisticPost(text);
      FEED_ITEMS.unshift(optimistic);
      renderFeed();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      try {
        await fetchJson(API.posts.create, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ text }) });
        await reloadFeed();
      } catch (err) {
        FEED_ITEMS = FEED_ITEMS.filter(item => item.id !== optimistic.id);
        renderFeed();
        throw err;
      }
    },
  });
  // Show new posts banner when available
  const banner = document.getElementById('newPostsBanner');
  const showBtn = document.getElementById('showNewPostsBtn');
  if (showBtn) {
    showBtn.addEventListener('click', async () => {
      pendingNewPosts = 0;
      if (banner) {
        banner.classList.add('d-none');
      }
      await reloadFeed();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }
  const filterButtons = document.querySelectorAll('.feed-filter');
  syncFeedFilterState(filterButtons, ACTIVE_FILTER);
  filterButtons.forEach(button => {
    button.addEventListener('click', async () => {
      if (button.disabled) {
        return;
      }
      ACTIVE_FILTER = button.dataset.filter || 'all';
      syncFeedFilterState(filterButtons, ACTIVE_FILTER);
      if ((ACTIVE_FILTER === 'mine' || ACTIVE_FILTER === 'following' || ACTIVE_FILTER === 'saved') && !isLoggedIn()) {
        window.location.href = loginRedirectUrl();
        return;
      }
      await reloadFeed();
    });
  });
  const sortSelect = document.getElementById('feedSort');
  sortSelect?.addEventListener('change', () => {
    ACTIVE_SORT = sortSelect.value || 'newest';
    renderFeed();
  });
  showSkeleton();
  RENDER_CTX = makeRendererContext({
    fetchJson,
    authHeaders,
    sanitize,
    formatWhen,
    isLoggedIn,
    canDelete: canDeleteFor(USER_STATE),
    canEdit: canEditFor(USER_STATE),
    currentUserName: USER_STATE?.username || null,
    onBookmarkChange: (postId, saved) => {
      if (ACTIVE_FILTER === 'saved' && !saved) {
        FEED_ITEMS = FEED_ITEMS.filter(item => item.id !== postId);
        renderFeed();
      }
    },
  });
  FEED_SHORTCUTS = attachFeedShortcuts({ listSelector: '#feedList', composerSelector: '#postText' });
  SCROLLER = createInfiniteScroller({
    thresholdPx: 200,
    limit: 20,
    fetchPage: async ({ cursor, limit }) => {
      if (ACTIVE_FILTER === 'saved') {
        return await fetchJson(API.posts.bookmarks(cursor || '', limit), { headers: authHeaders() });
      }
      const params = new URLSearchParams();
      params.set('size', String(limit));
      if (cursor) {
        params.set('cursor', cursor);
      }
      const endpoint = ACTIVE_FILTER === 'mine'
        ? API.posts.meFeedPage
        : ACTIVE_FILTER === 'following'
            ? API.posts.followingFeedPage
            : API.posts.feedPage;
      return await fetchJson(`${endpoint}?${params.toString()}`, { headers: authHeaders() });
    },
    onError: error => renderFeedLoadError(error),
    onSuccess: clearFeedLoadError,
    onPage: (items) => {
      if (!items || items.length === 0) {
        renderFeed();
        return;
      }
      if (!LATEST_TS) {
        const first = items[0];
        LATEST_TS = first.createdOn || first.lastUpdatedOn;
      }
      FEED_ITEMS = mergeFeedPageItems(FEED_ITEMS, items);
      renderFeed();
    },
    getCursor: (it) => it.createdOn || it.lastUpdatedOn,
    onEmpty: () => renderFeed()
  });
  SCROLLER.attach();
  SCROLLER.loadInitial();
  const statusPill = document.getElementById('feedStreamStatus');
  const handleStreamEvent = (event) => {
    const outcome = applyPostStreamEvent(FEED_ITEMS, event, {
      filter: ACTIVE_FILTER,
      sort: ACTIVE_SORT,
      isNearTop: (window.scrollY || 0) < 160,
      currentUserId: USER_STATE.id,
    });
    if (outcome.changed) {
      FEED_ITEMS = outcome.items;
      renderFeed();
    }
    if (outcome.latestTs && (!LATEST_TS || new Date(outcome.latestTs) > new Date(LATEST_TS))) {
      LATEST_TS = outcome.latestTs;
    }
    if (outcome.showBanner && banner) {
      pendingNewPosts = nextPendingBannerCount(pendingNewPosts, outcome);
      if (showBtn) {
        showBtn.textContent = formatNewPostsLabel(pendingNewPosts);
      }
      banner.classList.remove('d-none');
    }
  };
  connectEventStream(API.posts.stream, {
    events: {
      'post-created': handleStreamEvent,
      'post-updated': handleStreamEvent,
      'post-liked': handleStreamEvent,
      'post-deleted': handleStreamEvent,
    },
    onStateChange: (state) => {
      streamConnected = state === 'connected';
      updateStreamStatus(statusPill, state);
    },
  });
  // Poll for new posts every 15 seconds only while SSE is disconnected
  setInterval(async () => {
    if (streamConnected) {
      return;
    }
    try {
      const latest = await fetchJson('/api/posts/2025-09-14/feed?limit=1', { headers: authHeaders() });
      const top = latest && latest[0];
/**
 * Global home feed behavior.
 *
 * Responsibilities:
 * - Load newest posts with infinite scroll, SSE updates, and 15s polling fallback
 * - Render each item with user handle, content, parent-context (when reply)
 * - Allow posting (when authenticated), liking, and deleting (owner/admin)
 */
      if (!top) {
        return;
      }
      const topTs = top.createdOn || top.lastUpdatedOn;
      if (LATEST_TS && new Date(topTs) > new Date(LATEST_TS)) {
        if (banner) {
          if (showBtn) {
            showBtn.textContent = formatNewPostsLabel(pendingNewPosts);
          }
          banner.classList.remove('d-none');
        }
      }
    } catch (_) { /* ignore polling failures */ }
  }, 15000);
});
