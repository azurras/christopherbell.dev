import { sanitize, authHeaders, fetchJson, isLoggedIn, formatWhen, closeOnOutside, loginRedirectUrl } from './lib/util.js';
import { API } from './lib/api.js';
import { createFeedItem } from './lib/feed-render.js';
import { makeRendererContext, canDeleteFor, canEditFor } from './lib/feed-context.js';
import { initPostImageLightbox } from './lib/image-lightbox.js';
import { initLazyMedia } from './lib/lazy-media.js';
import { clearDraft, readDraft, saveDraft } from './lib/draft-storage.js';
import { connectEventStream } from './lib/sse.js';
import {
  replyIdsWithChildren,
  visibleThreadAfterCollapsedBranches
} from './lib/thread-navigation.js';

const MAX_REPLY_INDENT = 5;

let collapsedBranches = new Set();
let currentPost = null;
let currentPostId = null;
let currentThread = [];
let currentUser = null;
let threadRefreshGeneration = 0;
let threadRefreshTimer = null;

/** Extract the post id from the /p/{id} path. */
function getPostId() {
  const postPathMatch = location.pathname.match(/\/p\/(.+)$/);
  return postPathMatch ? decodeURIComponent(postPathMatch[1]) : null;
}

/** Build a post-scoped sessionStorage draft key, or an empty string for blank ids. */
export function replyDraftKeyFor(postId) {
  const trimmedPostId = typeof postId === 'string' ? postId.trim() : '';
  return trimmedPostId ? `void:draft:reply:${trimmedPostId}` : '';
}

/** Map a stream or network state to an accessible thread pill presentation. */
export function formatThreadStreamStatus(state) {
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

function setStatusPill(label, tone, visible = true) {
  const statusPill = document.getElementById('threadStatus');
  if (!statusPill) {
    return;
  }
  statusPill.textContent = label;
  statusPill.className = `thread-status-pill is-${tone}${visible ? '' : ' d-none'}`;
}

function applyThreadStreamStatus(state) {
  const effectiveState = typeof navigator !== 'undefined' && navigator.onLine === false
    ? 'offline'
    : state;
  const presentation = formatThreadStreamStatus(effectiveState);
  setStatusPill(presentation.label, presentation.tone, presentation.visible);
}

function replyCountLabel(count) {
  return `${count} ${count === 1 ? 'reply' : 'replies'}`;
}

function renderThreadSummary(post, directReplies) {
  const author = post.username ? `@${post.username}` : '@user';

  const heroTitle = document.getElementById('postHeroTitle');
  if (heroTitle) {
    heroTitle.textContent = 'Post';
  }

  const heroMeta = document.getElementById('postHeroMeta');
  if (heroMeta) {
    heroMeta.textContent = `${author} · ${replyCountLabel(directReplies.length)}`;
  }
}

function renderRemovedRootState(root) {
  root.innerHTML = `
    <div class="thread-expired-state" role="status">
      <h2>This post is no longer available.</h2>
      <a class="btn btn-outline-secondary btn-sm" href="/void">Back to Void</a>
    </div>`;

  const heroMeta = document.getElementById('postHeroMeta');
  if (heroMeta) {
    heroMeta.textContent = 'Unavailable';
  }

  setStatusPill('Unavailable', 'expired', false);
}

function contextCard(kind, postId) {
  return `
    <a class="void-context-echo" href="/p/${encodeURIComponent(postId)}" data-context-kind="${kind}">
      <span class="void-context-line" aria-hidden="true"></span>
      <span class="void-context-copy">
        <span class="void-context-label">${kind === 'root' ? 'Thread root' : 'In reply to'}</span>
        <span class="void-context-handle" data-context-handle>@user</span>
        <span class="void-context-text" data-context-text>Loading context...</span>
      </span>
    </a>`;
}

async function fillContext(root, kind, postId) {
  try {
    const context = await fetchJson(API.posts.byId(postId), { headers: authHeaders() });
    const card = root.querySelector(`[data-context-kind="${kind}"]`);
    const handle = card?.querySelector('[data-context-handle]');
    const text = card?.querySelector('[data-context-text]');
    if (handle) {
      const username = context.username || '';
      handle.textContent = username ? `@${username}` : '@user';
    }
    if (text) {
      text.textContent = context.text || '';
    }
  } catch {
    const text = root.querySelector(`[data-context-kind="${kind}"] [data-context-text]`);
    if (text) {
      text.textContent = 'Context unavailable';
    }
  }
}

/** A reply below the first level also shows its thread root as context. */
function showsRootContext(post) {
  return Boolean(post.rootId) && post.rootId !== post.id && post.rootId !== post.parentId;
}

/**
 * Build the shared feed renderer context for the thread page.
 * @param {{username?:string}|null} viewer signed-in account, or null
 */
function rendererContextFor(viewer) {
  return makeRendererContext({
    fetchJson,
    authHeaders,
    sanitize,
    formatWhen,
    isLoggedIn,
    canDelete: canDeleteFor(viewer),
    canEdit: canEditFor(viewer),
    currentUserName: viewer?.username || null,
    suppressParentContext: true
  });
}

/**
 * Render the root post (with context cards) using the shared feed renderer.
 * @param {object} post root post feed item
 * @param {{id?:string,role?:string,username?:string}|null} viewer signed-in account, or null
 */
function renderRoot(post, viewer) {
  const root = document.querySelector('#rootPost .thread-root-body');
  if (!root) {
    return;
  }
  root.innerHTML = '';
  const contextStack = document.createElement('div');
  contextStack.className = 'thread-context-stack';
  if (showsRootContext(post)) {
    contextStack.insertAdjacentHTML('beforeend', contextCard('root', post.rootId));
  }
  if (post.parentId) {
    contextStack.insertAdjacentHTML('beforeend', contextCard('parent', post.parentId));
  }
  if (contextStack.children.length > 0) {
    root.appendChild(contextStack);
  }

  const rootCtx = rendererContextFor(viewer);
  rootCtx.onReplyTrigger = () => {
    const replyText = document.getElementById('replyText');
    if (replyText && !replyText.classList.contains('d-none')) {
      replyText.scrollIntoView({ behavior: 'smooth', block: 'center' });
      replyText.focus();
      return;
    }
    window.location.href = loginRedirectUrl();
  };
  const focusedPost = createFeedItem(post, rootCtx);
  focusedPost.dataset.postId = post.id;
  focusedPost.classList.add('void-thread-selected-post');
  root.appendChild(focusedPost);
  initLazyMedia(root);

  if (post.parentId) {
    void fillContext(root, 'parent', post.parentId);
  }

  if (showsRootContext(post)) {
    void fillContext(root, 'root', post.rootId);
  }
}

function showReplyComposer(viewer) {
  const composer = document.getElementById('replyComposer');
  const meta = document.getElementById('replyComposerMeta');
  const replyButton = document.getElementById('replyBtn');
  const replyText = document.getElementById('replyText');
  if (!composer) {
    return;
  }

  composer.classList.remove('d-none');
  if (!viewer) {
    replyText?.classList.add('d-none');
    replyButton?.classList.add('d-none');
    if (meta) {
      meta.textContent = '';
      const link = document.createElement('a');
      link.href = loginRedirectUrl();
      link.className = 'void-reply-signin-link';
      link.textContent = 'Sign in to reply';
      meta.appendChild(link);
    }
    return;
  }

  replyText?.classList.remove('d-none');
  replyButton?.classList.remove('d-none');
  replyText?.removeAttribute('disabled');
  replyButton?.removeAttribute('disabled');
  const replyDraftKey = replyDraftKeyFor(currentPostId);
  if (replyDraftKey && replyText && !replyText.value) {
    const savedDraft = readDraft(replyDraftKey);
    if (savedDraft) {
      replyText.value = savedDraft;
    }
  }
  if (meta) {
    meta.textContent = '';
  }
}

async function submitReply(parentId) {
  const replyText = document.getElementById('replyText');
  const replyButton = document.getElementById('replyBtn');
  const alert = document.getElementById('postAlert');
  const text = replyText?.value?.trim() || '';
  if (!text) {
    return;
  }

  replyButton?.setAttribute('disabled', 'disabled');
  if (alert) {
    alert.classList.add('d-none');
  }
  try {
    await fetchJson(API.posts.create, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ text, parentId })
    });
    clearDraft(replyDraftKeyFor(parentId));
    window.location.reload();
  } catch (error) {
    if (alert) {
      alert.textContent = error.message || 'Could not post reply.';
      alert.classList.remove('d-none');
    }
  } finally {
    replyButton?.removeAttribute('disabled');
  }
}

function cssString(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function scrollToPost(postId) {
  const target = document.querySelector(`[data-post-id="${cssString(postId)}"]`);
  if (!target) {
    return false;
  }
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return true;
}

function numericLevel(post) {
  const level = Number(post?.level || 0);
  return Number.isFinite(level) && level > 0 ? level : 0;
}

function descendantPostsForCurrent(visibleThread, currentId) {
  const postsById = new Map(currentThread.filter(post => post?.id).map(post => [post.id, post]));
  return visibleThread.filter(post => {
    if (!post?.id || post.id === currentId) {
      return false;
    }
    let parentId = post.parentId || null;
    while (parentId) {
      if (parentId === currentId) {
        return true;
      }
      parentId = postsById.get(parentId)?.parentId || null;
    }
    return false;
  });
}

function branchTools(post, childIds) {
  if (!childIds.has(post.id)) {
    return null;
  }
  const collapsed = collapsedBranches.has(post.id);
  const row = document.createElement('div');
  row.className = 'void-thread-row-tools';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'void-thread-collapse';
  button.dataset.collapseThread = post.id;
  button.setAttribute('aria-expanded', String(!collapsed));
  button.textContent = collapsed ? 'Expand' : 'Collapse';
  row.appendChild(button);

  return row;
}

function decorateReplyItem(item, post, childIds, selectedLevel) {
  const relativeDepth = Math.max(1, numericLevel(post) - selectedLevel);
  item.dataset.postId = post.id;
  item.style.setProperty('--thread-depth', String(Math.min(relativeDepth - 1, MAX_REPLY_INDENT)));

  const content = item.querySelector('.post-content');
  const tools = branchTools(post, childIds);
  if (!content || !tools) {
    return;
  }
  content.insertBefore(tools, content.firstChild);
}

function updateThreadControls() {
  document.getElementById('threadControls')?.classList.toggle('d-none', collapsedBranches.size === 0);
}

function rerenderThreadReplies() {
  if (!currentPost || !currentPostId) {
    return;
  }
  const directReplies = renderThread(currentThread, currentUser, currentPostId);
  renderThreadSummary(currentPost, directReplies);
}

function wireThreadControls() {
  document.getElementById('expandAllReplies')?.addEventListener('click', () => {
    collapsedBranches.clear();
    rerenderThreadReplies();
  });
}

function toggleBranch(postId) {
  if (collapsedBranches.has(postId)) {
    collapsedBranches.delete(postId);
  } else {
    collapsedBranches.add(postId);
  }
  rerenderThreadReplies();
  requestAnimationFrame(() => scrollToPost(postId));
}

/**
 * Render the replies list, excluding the currentId item if present.
 * @param {Array} items thread feed items
 * @param {{id?:string,role?:string}|null} viewer signed-in account, or null
 * @param {string} currentId post id to omit from replies
 * @returns {Array} direct replies to currentId; empty when the page has no reply list
 */
function renderThread(items, viewer, currentId) {
  const list = document.getElementById('threadList');
  if (!list) {
    return [];
  }
  list.innerHTML = '';
  const thread = Array.isArray(items) ? items : [];
  const directReplies = thread.filter(threadPost => threadPost.parentId === currentId);
  const visibleThread = visibleThreadAfterCollapsedBranches(thread, collapsedBranches);
  const visibleReplies = descendantPostsForCurrent(visibleThread, currentId);
  if (visibleReplies.length === 0) {
    list.innerHTML = `
      <div class="feed-empty-state thread-empty-state">
        <h2>No replies yet.</h2>
      </div>`;
    updateThreadControls();
    return directReplies;
  }
  const rendererContext = rendererContextFor(viewer);
  const childIds = replyIdsWithChildren(thread);
  const selectedLevel = numericLevel(thread.find(post => post?.id === currentId));
  for (const replyPost of visibleReplies) {
    const item = createFeedItem(replyPost, rendererContext);
    decorateReplyItem(item, replyPost, childIds, selectedLevel);
    list.appendChild(item);
  }
  initLazyMedia(list);
  list.querySelectorAll('[data-collapse-thread]').forEach(button => {
    button.addEventListener('click', event => {
      event.stopPropagation();
      const postId = button.dataset.collapseThread;
      if (postId) {
        toggleBranch(postId);
      }
    });
  });
  updateThreadControls();
  return directReplies;
}

/** The signed-in account, or null when nobody is signed in or the session has lapsed. */
async function loadViewer() {
  if (!isLoggedIn()) {
    return null;
  }
  try {
    return await fetchJson(API.accounts.me, { headers: authHeaders() });
  } catch {
    // A lapsed session still reads the public thread, without reply or owner actions.
    return null;
  }
}

async function loadThreadPage(id) {
  const [post, thread] = await Promise.all([
    fetchJson(API.posts.byId(id), { headers: authHeaders() }),
    fetchJson(API.posts.thread(id), { headers: authHeaders() })
  ]);
  const viewer = await loadViewer();
  currentPost = post;
  currentThread = Array.isArray(thread) ? thread : [];
  currentUser = viewer;
  collapsedBranches = new Set();

  renderRoot(post, viewer);
  showReplyComposer(viewer);
  renderThreadSummary(post, renderThread(currentThread, viewer, id));
}

async function refreshThreadPreservingState() {
  if (!currentPostId) {
    return;
  }
  const generation = ++threadRefreshGeneration;
  try {
    const [post, thread] = await Promise.all([
      fetchJson(API.posts.byId(currentPostId), { headers: authHeaders() }),
      fetchJson(API.posts.thread(currentPostId), { headers: authHeaders() })
    ]);
    if (generation !== threadRefreshGeneration) {
      return;
    }
    currentPost = post;
    currentThread = Array.isArray(thread) ? thread : [];
    renderRoot(post, currentUser);
    renderThreadSummary(post, renderThread(currentThread, currentUser, currentPostId));
  } catch {
    // Ignore transient background refresh failures; next event or reload recovers.
  }
}

function scheduleThreadRefresh() {
  window.clearTimeout(threadRefreshTimer);
  threadRefreshTimer = window.setTimeout(() => {
    void refreshThreadPreservingState();
  }, 120);
}

function matchesCurrentThread(event) {
  if (!event || !currentPostId) {
    return false;
  }
  const activeRootId = currentPost?.rootId || currentPostId;
  return event.postId === currentPostId || (Boolean(event.rootId) && event.rootId === activeRootId);
}

/** Wire page once DOM is ready. */
document.addEventListener('DOMContentLoaded', async () => {
  initPostImageLightbox();

  closeOnOutside('.post-menu');
  const id = getPostId();
  if (!id) {
    return;
  }
  currentPostId = id;
  const replyText = document.getElementById('replyText');
  const replyDraftKey = replyDraftKeyFor(id);
  replyText?.addEventListener('input', () => {
    if (replyDraftKey) {
      saveDraft(replyDraftKey, replyText.value || '');
    }
  });
  document.getElementById('replyBtn')?.addEventListener('click', () => submitReply(id));
  replyText?.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void submitReply(id);
    }
  });
  wireThreadControls();
  try {
    await loadThreadPage(id);
    let lastThreadStreamState = 'connecting';
    let rootRemoved = false;
    const handleStreamState = (state) => {
      lastThreadStreamState = state;
      if (!rootRemoved) {
        applyThreadStreamStatus(state);
      }
    };
    window.addEventListener('offline', () => {
      if (!rootRemoved) {
        applyThreadStreamStatus('offline');
      }
    });
    window.addEventListener('online', () => {
      if (!rootRemoved) {
        applyThreadStreamStatus(lastThreadStreamState);
      }
    });
    const handleEvent = (event) => {
      if (!matchesCurrentThread(event)) {
        return;
      }
      if (event.type === 'post-deleted' && (event.postId === currentPostId
          || (event.rootId && event.postId === event.rootId && event.rootId === currentPost?.rootId))) {
        rootRemoved = true;
        const root = document.querySelector('#rootPost .thread-root-body');
        if (root) {
          renderRemovedRootState(root);
        }
        return;
      }
      scheduleThreadRefresh();
    };
    connectEventStream(API.posts.stream, {
      events: {
        'post-created': handleEvent,
        'post-updated': handleEvent,
        'post-liked': handleEvent,
        'post-deleted': handleEvent,
      },
      onStateChange: handleStreamState,
    });
  } catch (error) {
    const alert = document.getElementById('postAlert');
    if (alert) {
      alert.textContent = error.message;
      alert.classList.remove('d-none');
    }
  }
});
