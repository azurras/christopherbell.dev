import { API } from './lib/api.js';
import { createFeedItem } from './lib/feed-render.js';
import { makeRendererContext } from './lib/feed-context.js';
import { initLazyMedia } from './lib/lazy-media.js';
import { initPostImageLightbox } from './lib/image-lightbox.js';
import { authHeaders, fetchJson, formatWhen, isLoggedIn, sanitize } from './lib/util.js';
import {
  createDiscoverySectionState,
  loadDiscoverySection,
  topicHref,
} from './lib/void-discovery.js';

const PAGE_SIZE = 12;
const MAX_SHARED_TOPICS = 3;

function definitions() {
  const topic = document.body.dataset.topic || '';
  if (topic) {
    return [{ key: 'topic', kind: 'posts', url: cursor => API.posts.discovery.topic(topic, cursor, PAGE_SIZE) }];
  }
  return [
    { key: 'new', kind: 'posts', url: cursor => API.posts.discovery.new(cursor, PAGE_SIZE) },
    { key: 'fading', kind: 'posts', url: cursor => API.posts.discovery.fading(cursor, PAGE_SIZE) },
    { key: 'revived', kind: 'posts', url: cursor => API.posts.discovery.revived(cursor, PAGE_SIZE) },
    { key: 'topics', kind: 'topics', url: cursor => API.posts.discovery.topics(cursor, PAGE_SIZE) },
    { key: 'people', kind: 'people', url: () => API.posts.discovery.people },
  ];
}

/** Append a link for each topic that has a canonical name; topic text stays a DOM text node. */
function appendTopicLinks(container, topics, className) {
  topics.forEach(topic => {
    if (!topic?.canonical) {
      return;
    }
    const link = document.createElement('a');
    link.className = className;
    link.href = topicHref(topic.canonical);
    link.textContent = `#${topic.display || topic.canonical}`;
    container.append(link);
  });
}

function appendTopicChips(card, post) {
  const topics = Array.isArray(post.topics) ? post.topics : [];
  if (!topics.length) {
    return;
  }
  const chips = document.createElement('nav');
  chips.className = 'void-post-topics';
  chips.setAttribute('aria-label', 'Post topics');
  appendTopicLinks(chips, topics, 'void-topic-chip');
  if (chips.childElementCount) {
    card.append(chips);
  }
}

function renderPosts(container, items, rendererContext) {
  items.forEach(post => {
    const card = createFeedItem(post, rendererContext);
    appendTopicChips(card, post);
    container.append(card);
  });
  initLazyMedia(container);
}

function renderTopics(container, items) {
  appendTopicLinks(container, items, 'void-topic-chip void-topic-chip-large');
}

function personDetail(person) {
  const shared = Array.isArray(person.sharedTopics) ? person.sharedTopics.slice(0, MAX_SHARED_TOPICS) : [];
  if (!shared.length) {
    return 'Recently active in the Void';
  }
  return `Shared: ${shared.map(topic => `#${topic}`).join(' · ')}`;
}

function personCard(person) {
  const card = document.createElement('article');
  card.className = 'void-person-card';
  const avatar = document.createElement('span');
  avatar.className = 'void-person-avatar';
  avatar.textContent = person.username.slice(0, 1).toUpperCase();
  const copy = document.createElement('div');
  const profile = document.createElement('a');
  profile.className = 'void-person-name';
  profile.href = `/u/${encodeURIComponent(person.username)}`;
  profile.textContent = `@${person.username}`;
  const detail = document.createElement('p');
  detail.textContent = personDetail(person);
  copy.append(profile, detail);
  card.append(avatar, copy);
  return card;
}

function renderPeople(container, items) {
  items.forEach(person => {
    if (!person?.accountId || !person?.username) {
      return;
    }
    container.append(personCard(person));
  });
}

function emptyCopy(kind) {
  if (kind === 'topics') {
    return 'No topics yet.';
  }
  if (kind === 'people') {
    return 'No recent people to suggest right now.';
  }
  return 'No conversations in this section yet.';
}

function renderSection(definition, state, rendererContext) {
  const panel = document.querySelector(`[data-discovery-section="${definition.key}"]`);
  if (!panel) {
    return;
  }
  const status = panel.querySelector('[data-discovery-status]');
  const items = panel.querySelector('[data-discovery-items]');
  const retry = panel.querySelector('[data-discovery-action="retry"]');
  const more = panel.querySelector('[data-discovery-action="more"]');
  status.textContent = state.loading && state.items.length === 0 ? 'Loading…' : state.error || '';
  retry.hidden = !state.error;
  more.hidden = state.loading || Boolean(state.error) || !state.nextCursor;
  more.disabled = state.loading;
  items.replaceChildren();
  if (definition.kind === 'posts') {
    renderPosts(items, state.items, rendererContext);
  }
  if (definition.kind === 'topics') {
    renderTopics(items, state.items);
  }
  if (definition.kind === 'people') {
    renderPeople(items, state.items);
  }
  if (!state.loading && !state.error && state.items.length === 0) {
    status.textContent = emptyCopy(definition.kind);
  }
}

async function startSection(definition, rendererContext) {
  const state = createDiscoverySectionState(definition.key);
  const panel = document.querySelector(`[data-discovery-section="${definition.key}"]`);
  if (!panel) {
    return;
  }
  const load = async append => {
    panel.querySelector('[data-discovery-status]').textContent = 'Loading…';
    await loadDiscoverySection(state, async cursor => {
      const payload = await fetchJson(definition.url(cursor), { headers: authHeaders() });
      return definition.kind === 'people' ? { items: payload, nextCursor: null } : payload;
    }, append);
    renderSection(definition, state, rendererContext);
  };
  panel.querySelector('[data-discovery-action="retry"]').addEventListener('click', () => void load(false));
  panel.querySelector('[data-discovery-action="more"]').addEventListener('click', () => void load(true));
  await load(false);
}

function wireExploreSearch(rendererContext) {
  const form = document.getElementById('voidExploreSearchForm');
  const input = document.getElementById('voidExploreSearchInput');
  const clearBtn = document.getElementById('voidExploreSearchClear');
  const panel = document.getElementById('voidExploreSearchResults');
  const status = document.getElementById('voidExploreSearchStatus');
  const heading = document.getElementById('voidExploreSearchHeading');
  const peopleEl = document.getElementById('voidExploreSearchPeople');
  const topicsEl = document.getElementById('voidExploreSearchTopics');
  const postsEl = document.getElementById('voidExploreSearchPosts');
  const moreBtn = document.getElementById('voidExploreSearchMore');
  if (!form || !input || !panel) {
    return;
  }

  let controller = null;
  let searchState = { query: '', nextCursor: null };

  const reset = () => {
    controller?.abort();
    searchState = { query: '', nextCursor: null };
    panel.classList.add('d-none');
    clearBtn?.classList.add('d-none');
    status.textContent = '';
    peopleEl.replaceChildren();
    topicsEl.replaceChildren();
    postsEl.replaceChildren();
    moreBtn.hidden = true;
  };

  const runSearch = async (rawQuery, append = false) => {
    const query = String(rawQuery || '').trim();
    if (!query) {
      reset();
      return;
    }
    controller?.abort();
    controller = new AbortController();
    panel.classList.remove('d-none');
    clearBtn?.classList.remove('d-none');
    heading.textContent = `Results for "${query}"`;
    status.textContent = 'Searching…';
    moreBtn.hidden = true;

    try {
      const cursor = append ? searchState.nextCursor || '' : '';
      const payload = await fetchJson(API.posts.discovery.search(query, cursor, PAGE_SIZE), {
        headers: authHeaders(),
        signal: controller.signal,
      });
      if (!append) {
        peopleEl.replaceChildren();
        topicsEl.replaceChildren();
        postsEl.replaceChildren();
        renderPeople(peopleEl, Array.isArray(payload?.people) ? payload.people : []);
        renderTopics(topicsEl, Array.isArray(payload?.topics) ? payload.topics : []);
      }
      const matchedPosts = Array.isArray(payload?.posts) ? payload.posts : [];
      renderPosts(postsEl, matchedPosts, rendererContext);
      searchState = { query, nextCursor: payload?.nextCursor || null };
      moreBtn.hidden = !searchState.nextCursor;
      const total = peopleEl.childElementCount + topicsEl.childElementCount + postsEl.childElementCount;
      status.textContent = total === 0 ? 'No matching posts, topics, or people.' : '';
    } catch (err) {
      if (err?.name !== 'AbortError') {
        status.textContent = err?.message || 'Search failed.';
      }
    }
  };

  form.addEventListener('submit', event => {
    event.preventDefault();
    void runSearch(input.value, false);
  });
  input.addEventListener('input', () => {
    if (!input.value.trim()) {
      reset();
    }
  });
  clearBtn?.addEventListener('click', () => {
    input.value = '';
    reset();
    input.focus();
  });
  moreBtn?.addEventListener('click', () => void runSearch(searchState.query, true));
}

document.addEventListener('DOMContentLoaded', () => {
  initPostImageLightbox();
  const rendererContext = makeRendererContext({
    fetchJson,
    authHeaders,
    sanitize,
    formatWhen,
    isLoggedIn,
    canDelete: () => false,
    canEdit: () => false,
    currentUserName: localStorage.getItem('cbellUsername') || null,
  });
  wireExploreSearch(rendererContext);
  definitions().forEach(definition => void startSection(definition, rendererContext));
});
