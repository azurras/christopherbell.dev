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
import { topicHref } from './lib/void-discovery.js';

/**
 * Home feed page script.
 * - Renders global feed with infinite scroll, SSE live updates, and 15s polling fallback
 * - Provides inline debounced search for posts, topics, and @handles with ?q= sync
 * - Loads Quiet Topics and People rail lists that hide silently when empty
 * - Provides a top composer for authenticated users
 * - Wires item actions (reply/like/delete) via feed-render + feed-context
 */

const SEARCH_DEBOUNCE_MS = 250;
const SEARCH_PAGE_SIZE = 12;
const MAX_SEARCH_LENGTH = 80;
const RAIL_TOPICS_LIMIT = 6;
const RAIL_PEOPLE_LIMIT = 6;
const MOBILE_RAIL_QUERY = '(max-width: 52rem)';

let USER_STATE = { id: null, role: null, username: null };
let LATEST_TS = null;
let SCROLLER = null;
let RENDER_CTX = null;
let FEED_ITEMS = [];
let ACTIVE_FILTER = 'all';
let feedLoadErrorMessage = null;
let streamConnected = false;
let pendingNewPosts = 0;
let FEED_SHORTCUTS = null;
let SEARCH_STATE = createEmptySearchState();

function createEmptySearchState() {
  return {
    query: '',
    nextCursor: null,
    posts: [],
    topics: [],
    people: [],
    loading: false,
    error: null,
  };
}

/** Trim and clamp a Void search query to the API's 80-character limit. */
export function normalizeSearchQuery(rawQuery) {
  return String(rawQuery ?? '').trim().slice(0, MAX_SEARCH_LENGTH);
}

/** Build a Void page URL with `?q=` set or removed, preserving unrelated parameters. */
export function buildVoidSearchUrl(currentHref, rawQuery) {
  const query = normalizeSearchQuery(rawQuery);
  const url = new URL(currentHref, 'https://christopherbell.dev');
  if (query) {
    url.searchParams.set('q', query);
  } else {
    url.searchParams.delete('q');
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Map a stream or network state to an accessible pill presentation. */
export function formatStreamStatus(state) {
  switch (state) {
    case 'connected':
      return { visible: true, label: 'Live', tone: 'live' };
    case 'reconnecting':
      return { visible: true, label: 'Reconnecting', tone: 'reconnecting' };
    case 'offline':
    case 'evicted':
    case 'unavailable':
      return { visible: true, label: 'Offline', tone: 'offline' };
    default:
      return { visible: false, label: '', tone: 'idle' };
  }
}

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
  const effectiveState = typeof navigator !== 'undefined' && navigator.onLine === false
    ? 'offline'
    : state;
  const presentation = formatStreamStatus(effectiveState);
  if (!presentation.visible) {
    pill.textContent = '';
    pill.className = 'stream-status-pill d-none';
    return;
  }
  pill.textContent = presentation.label;
  pill.className = `stream-status-pill is-${presentation.tone}`;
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
  const emptyState = document.createElement('div');
  emptyState.className = 'feed-empty-state';
  const heading = document.createElement('h2');
  heading.textContent = message;
  emptyState.appendChild(heading);
  list.replaceChildren(emptyState);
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
  return sortVoidFeedItems(items);
}

function createSearchResultsHeader(query) {
  const header = document.createElement('div');
  header.className = 'void-search-header';
  const title = document.createElement('h2');
  title.className = 'void-search-title';
  title.textContent = `Results for "${query}"`;
  header.appendChild(title);
  return header;
}

function createMatchedPeopleSection(people) {
  if (!people.length) {
    return null;
  }
  const section = document.createElement('section');
  section.className = 'void-search-matches';
  section.setAttribute('aria-label', 'Matching people');

  const heading = document.createElement('h3');
  heading.className = 'void-search-section-heading';
  heading.textContent = 'People';

  const list = document.createElement('ul');
  list.className = 'void-search-people-list';
  for (const person of people) {
    if (!person?.username) {
      continue;
    }
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.className = 'void-search-handle-link';
    link.href = `/u/${encodeURIComponent(person.username)}`;
    link.textContent = `@${person.username}`;
    item.appendChild(link);
    list.appendChild(item);
  }
  if (!list.childElementCount) {
    return null;
  }
  section.append(heading, list);
  return section;
}

function createMatchedTopicsSection(topics) {
  if (!topics.length) {
    return null;
  }
  const section = document.createElement('section');
  section.className = 'void-search-matches';
  section.setAttribute('aria-label', 'Matching topics');

  const heading = document.createElement('h3');
  heading.className = 'void-search-section-heading';
  heading.textContent = 'Topics';

  const list = document.createElement('ul');
  list.className = 'void-search-topics-list';
  for (const topic of topics) {
    if (!topic?.canonical) {
      continue;
    }
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.className = 'void-search-topic-link';
    link.href = topicHref(topic.canonical);
    link.textContent = `#${topic.display || topic.canonical}`;
    item.appendChild(link);
    list.appendChild(item);
  }
  if (!list.childElementCount) {
    return null;
  }
  section.append(heading, list);
  return section;
}

function renderSearchResults(onLoadMore) {
  const list = feedList();
  if (!list || !RENDER_CTX) {
    return;
  }
  const fragment = document.createDocumentFragment();
  fragment.appendChild(createSearchResultsHeader(SEARCH_STATE.query));

  if (SEARCH_STATE.error) {
    const errorBox = document.createElement('div');
    errorBox.className = 'feed-empty-state';
    errorBox.setAttribute('role', 'status');
    const errorText = document.createElement('p');
    errorText.textContent = SEARCH_STATE.error;
    errorBox.appendChild(errorText);
    fragment.appendChild(errorBox);
    list.replaceChildren(fragment);
    return;
  }

  const peopleSection = createMatchedPeopleSection(SEARCH_STATE.people);
  if (peopleSection) {
    fragment.appendChild(peopleSection);
  }

  const topicsSection = createMatchedTopicsSection(SEARCH_STATE.topics);
  if (topicsSection) {
    fragment.appendChild(topicsSection);
  }

  if (SEARCH_STATE.loading && !SEARCH_STATE.posts.length && !peopleSection && !topicsSection) {
    const loadingBox = document.createElement('div');
    loadingBox.className = 'void-search-status';
    loadingBox.setAttribute('role', 'status');
    loadingBox.textContent = 'Searching…';
    fragment.appendChild(loadingBox);
    list.replaceChildren(fragment);
    return;
  }

  if (SEARCH_STATE.posts.length) {
    for (const post of SEARCH_STATE.posts) {
      fragment.appendChild(createFeedItem(post, RENDER_CTX));
    }
  } else if (!peopleSection && !topicsSection && !SEARCH_STATE.loading) {
    const emptyBox = document.createElement('div');
    emptyBox.className = 'feed-empty-state void-search-empty';
    emptyBox.setAttribute('role', 'status');
    const emptyHeading = document.createElement('h3');
    emptyHeading.textContent = 'No matches yet.';
    const emptyDetail = document.createElement('p');
    emptyDetail.textContent = 'Try another word, #topic, or @handle.';
    emptyBox.append(emptyHeading, emptyDetail);
    fragment.appendChild(emptyBox);
  }

  if (SEARCH_STATE.nextCursor) {
    const moreWrap = document.createElement('div');
    moreWrap.className = 'void-search-more-wrap';
    const moreBtn = document.createElement('button');
    moreBtn.id = 'voidSearchMoreBtn';
    moreBtn.type = 'button';
    moreBtn.className = 'void-search-more-btn';
    moreBtn.disabled = SEARCH_STATE.loading;
    moreBtn.textContent = SEARCH_STATE.loading ? 'Loading…' : 'Load more';
    moreBtn.addEventListener('click', onLoadMore);
    moreWrap.appendChild(moreBtn);
    fragment.appendChild(moreWrap);
  }

  list.replaceChildren(fragment);
  initLazyMedia(list);
  FEED_SHORTCUTS?.reapplySelection();
}

function renderFeed() {
  if (SEARCH_STATE.query) {
    return;
  }
  const list = feedList();
  if (!list || !RENDER_CTX) {
    return;
  }
  const items = filteredItems();
  list.replaceChildren();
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

function syncUrlQuery(rawQuery) {
  if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function') {
    return;
  }
  const nextUrl = buildVoidSearchUrl(window.location.href, rawQuery);
  window.history.replaceState(null, '', nextUrl);
}

function createSearchController({ input, clearButton, banner, onRestoreFeed }) {
  let debounceTimer = null;
  let activeController = null;
  let requestGeneration = 0;

  const cancelInFlight = () => {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
    activeController?.abort();
    activeController = null;
    requestGeneration += 1;
  };

  const syncClearVisibility = () => {
    const hasValue = Boolean(input && normalizeSearchQuery(input.value));
    clearButton?.classList.toggle('d-none', !hasValue);
  };

  const clearSearch = ({ restoreFocus = false, reloadTab = true } = {}) => {
    cancelInFlight();
    const hadActiveQuery = Boolean(SEARCH_STATE.query);
    SEARCH_STATE = createEmptySearchState();
    if (input) {
      input.value = '';
    }
    syncClearVisibility();
    syncUrlQuery('');
    if (reloadTab && hadActiveQuery) {
      onRestoreFeed();
    }
    if (restoreFocus && input) {
      input.focus();
    }
  };

  const executeSearch = async (rawQuery, { append = false } = {}) => {
    const query = normalizeSearchQuery(rawQuery);
    if (!query) {
      clearSearch();
      return;
    }

    cancelInFlight();
    const generation = requestGeneration;
    const controller = new AbortController();
    activeController = controller;
    banner?.classList.add('d-none');

    if (append) {
      SEARCH_STATE = { ...SEARCH_STATE, loading: true, error: null };
    } else {
      SEARCH_STATE = {
        ...createEmptySearchState(),
        query,
        loading: true,
      };
    }
    syncClearVisibility();
    syncUrlQuery(query);
    renderSearchResults(() => {
      void executeSearch(SEARCH_STATE.query, { append: true });
    });

    try {
      const cursor = append ? SEARCH_STATE.nextCursor || '' : '';
      const payload = await fetchJson(API.posts.discovery.search(query, cursor, SEARCH_PAGE_SIZE), {
        headers: authHeaders(),
        signal: controller.signal,
      });
      if (generation !== requestGeneration) {
        return;
      }
      const matchedPosts = Array.isArray(payload?.posts) ? payload.posts : [];
      const matchedTopics = Array.isArray(payload?.topics) ? payload.topics : [];
      const matchedPeople = Array.isArray(payload?.people) ? payload.people : [];
      SEARCH_STATE = {
        query,
        posts: append ? mergeFeedPageItems(SEARCH_STATE.posts, matchedPosts) : matchedPosts,
        topics: append ? SEARCH_STATE.topics : matchedTopics,
        people: append ? SEARCH_STATE.people : matchedPeople,
        nextCursor: typeof payload?.nextCursor === 'string' && payload.nextCursor ? payload.nextCursor : null,
        loading: false,
        error: null,
      };
      renderSearchResults(() => {
        void executeSearch(SEARCH_STATE.query, { append: true });
      });
    } catch (error) {
      if (error?.name === 'AbortError' || generation !== requestGeneration) {
        return;
      }
      SEARCH_STATE = {
        ...SEARCH_STATE,
        loading: false,
        error: error?.message || 'Could not search right now.',
      };
      renderSearchResults(() => {
        void executeSearch(SEARCH_STATE.query, { append: true });
      });
    }
  };

  const scheduleSearch = () => {
    syncClearVisibility();
    window.clearTimeout(debounceTimer);
    const query = normalizeSearchQuery(input?.value);
    if (!query) {
      clearSearch();
      return;
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      void executeSearch(query, { append: false });
    }, SEARCH_DEBOUNCE_MS);
  };

  return {
    cancelInFlight,
    clearSearch,
    executeSearch,
    scheduleSearch,
    hasActiveSearch: () => Boolean(SEARCH_STATE.query),
  };
}

function renderRailItems(listElement, sectionElement, entries, buildLink) {
  if (!listElement || !sectionElement) {
    return false;
  }
  const fragment = document.createDocumentFragment();
  for (const entry of entries) {
    const link = buildLink(entry);
    if (!link) {
      continue;
    }
    const item = document.createElement('li');
    item.appendChild(link);
    fragment.appendChild(item);
  }
  const hasItems = fragment.childElementCount > 0;
  listElement.replaceChildren(fragment);
  sectionElement.classList.toggle('d-none', !hasItems);
  return hasItems;
}

async function loadQuietDiscoveryRail() {
  const rail = document.getElementById('voidDiscoveryRail');
  const topicsSection = document.getElementById('voidRailTopicsSection');
  const topicsList = document.getElementById('voidRailTopicsList');
  const peopleSection = document.getElementById('voidRailPeopleSection');
  const peopleList = document.getElementById('voidRailPeopleList');
  if (!rail) {
    return;
  }

  const [topicsResult, peopleResult] = await Promise.allSettled([
    fetchJson(API.posts.discovery.topics('', RAIL_TOPICS_LIMIT), { headers: authHeaders() }),
    fetchJson(API.posts.discovery.people, { headers: authHeaders() }),
  ]);

  const topics = topicsResult.status === 'fulfilled' && Array.isArray(topicsResult.value?.items)
    ? topicsResult.value.items.slice(0, RAIL_TOPICS_LIMIT)
    : [];
  const people = peopleResult.status === 'fulfilled' && Array.isArray(peopleResult.value)
    ? peopleResult.value.slice(0, RAIL_PEOPLE_LIMIT)
    : [];

  const hasTopics = renderRailItems(topicsList, topicsSection, topics, (topic) => {
    if (!topic?.canonical) {
      return null;
    }
    const link = document.createElement('a');
    link.className = 'void-rail-link';
    link.href = topicHref(topic.canonical);
    link.textContent = `#${topic.display || topic.canonical}`;
    return link;
  });

  const hasPeople = renderRailItems(peopleList, peopleSection, people, (person) => {
    if (!person?.username) {
      return null;
    }
    const link = document.createElement('a');
    link.className = 'void-rail-link';
    link.href = `/u/${encodeURIComponent(person.username)}`;
    link.textContent = `@${person.username}`;
    return link;
  });

  const hasAnyDiscovery = hasTopics || hasPeople;
  rail.classList.toggle('d-none', !hasAnyDiscovery);
  if (hasAnyDiscovery && typeof window.matchMedia === 'function') {
    rail.open = !window.matchMedia(MOBILE_RAIL_QUERY).matches;
  }
}

/** Wire page once DOM is ready. */
document.addEventListener('DOMContentLoaded', async () => {
  initPostImageLightbox();

  if (isLoggedIn()) {
    try {
      const me = await fetchJson(API.accounts.me, { headers: authHeaders() });
      USER_STATE = { id: me.id, role: me.role, username: me.username };
    } catch (_) { /* ignore */ }
  }

  closeOnOutside('.post-menu');

  const banner = document.getElementById('newPostsBanner');
  const showBtn = document.getElementById('showNewPostsBtn');
  const searchForm = document.getElementById('voidSearchForm');
  const searchInput = document.getElementById('voidSearchInput');
  const searchClear = document.getElementById('voidSearchClear');

  const searchController = createSearchController({
    input: searchInput,
    clearButton: searchClear,
    banner,
    onRestoreFeed: () => {
      renderFeed();
      if (!FEED_ITEMS.length) {
        void reloadFeed();
      }
    },
  });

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
      if (searchController.hasActiveSearch()) {
        searchController.clearSearch({ reloadTab: false });
      }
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

  if (showBtn) {
    showBtn.addEventListener('click', async () => {
      pendingNewPosts = 0;
      banner?.classList.add('d-none');
      if (searchController.hasActiveSearch()) {
        searchController.clearSearch({ reloadTab: false });
      }
      await reloadFeed();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  searchForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    void searchController.executeSearch(searchInput?.value || '', { append: false });
  });
  searchInput?.addEventListener('input', () => searchController.scheduleSearch());
  searchInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      searchController.clearSearch({ restoreFocus: false });
      searchInput.blur();
    }
  });
  searchClear?.addEventListener('click', () => {
    searchController.clearSearch({ restoreFocus: true });
  });

  const filterButtons = document.querySelectorAll('.feed-filter');
  syncFeedFilterState(filterButtons, ACTIVE_FILTER);
  filterButtons.forEach(button => {
    button.addEventListener('click', async () => {
      if (button.disabled) {
        return;
      }
      if (searchController.hasActiveSearch() || normalizeSearchQuery(searchInput?.value)) {
        searchController.clearSearch({ reloadTab: false });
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

  FEED_SHORTCUTS = attachFeedShortcuts({
    listSelector: '#feedList',
    composerSelector: '#postText',
    searchSelector: '#voidSearchInput',
    hasActiveSearch: searchController.hasActiveSearch,
    onClearSearch: () => searchController.clearSearch({ restoreFocus: false }),
  });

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
    onEmpty: () => renderFeed(),
  });
  SCROLLER.attach();

  const initialQuery = normalizeSearchQuery(new URLSearchParams(window.location.search).get('q'));
  if (initialQuery && searchInput) {
    searchInput.value = initialQuery;
    void searchController.executeSearch(initialQuery, { append: false });
  } else {
    SCROLLER.loadInitial();
  }

  void loadQuietDiscoveryRail();

  const statusPill = document.getElementById('feedStreamStatus');
  let lastStreamState = 'connecting';
  const applyStatusState = (state) => {
    lastStreamState = state;
    streamConnected = state === 'connected';
    updateStreamStatus(statusPill, state);
  };
  window.addEventListener('offline', () => updateStreamStatus(statusPill, 'offline'));
  window.addEventListener('online', () => updateStreamStatus(statusPill, lastStreamState));

  const handleStreamEvent = (event) => {
    const outcome = applyPostStreamEvent(FEED_ITEMS, event, {
      filter: ACTIVE_FILTER,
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
    if (outcome.showBanner && banner && !searchController.hasActiveSearch()) {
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
    onStateChange: applyStatusState,
  });

  // Poll for new posts every 15 seconds only while SSE is disconnected
  setInterval(async () => {
    if (streamConnected || searchController.hasActiveSearch()) {
      return;
    }
    try {
      const latest = await fetchJson('/api/posts/2025-09-14/feed?limit=1', { headers: authHeaders() });
      const top = latest && latest[0];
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
