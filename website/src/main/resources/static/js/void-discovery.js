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

function appendTopicChips(card, post) {
  const topics = Array.isArray(post.topics) ? post.topics : [];
  if (!topics.length) {
    return;
  }
  const chips = document.createElement('nav');
  chips.className = 'void-post-topics';
  chips.setAttribute('aria-label', 'Post topics');
  topics.forEach(topic => {
    if (!topic?.canonical) {
      return;
    }
    const link = document.createElement('a');
    link.className = 'void-topic-chip';
    link.href = topicHref(topic.canonical);
    link.textContent = `#${topic.display || topic.canonical}`;
    chips.append(link);
  });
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

function startTopicFeed(panel, topic, rendererContext) {
  const state = createDiscoverySectionState('topic');
  const status = panel.querySelector('[data-discovery-status]');
  const items = panel.querySelector('[data-discovery-items]');
  const retry = panel.querySelector('[data-discovery-action="retry"]');
  const more = panel.querySelector('[data-discovery-action="more"]');

  async function loadPosts() {
    if (state.loading) {
      return;
    }
    retry.hidden = true;
    more.disabled = true;
    status.textContent = 'Loading…';
    const append = Boolean(state.nextCursor);
    await loadDiscoverySection(state, cursor => fetchJson(
      API.posts.discovery.topic(topic, cursor, PAGE_SIZE),
      { headers: authHeaders() },
    ), append);

    retry.hidden = !state.error;
    more.hidden = Boolean(state.error) || !state.nextCursor;
    more.disabled = false;
    status.textContent = state.error || (state.items.length ? '' : 'No posts yet.');
    items.replaceChildren();
    renderPosts(items, state.items, rendererContext);
  }

  retry.addEventListener('click', loadPosts);
  more.addEventListener('click', loadPosts);
  void loadPosts();
}

document.addEventListener('DOMContentLoaded', () => {
  const panel = document.querySelector('[data-discovery-section="topic"]');
  const topic = document.body.dataset.topic;
  if (!topic || !panel) {
    return;
  }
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
  startTopicFeed(panel, topic, rendererContext);
});
