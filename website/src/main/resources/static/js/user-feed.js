import { fetchJson, sanitize, authHeaders, isLoggedIn, formatWhen, closeOnOutside, loginRedirectUrl } from './lib/util.js';
import { API } from './lib/api.js';
import { createFeedItem } from './lib/feed-render.js';
import { initPostImageLightbox } from './lib/image-lightbox.js';
import { initLazyMedia } from './lib/lazy-media.js';
import { profileActivityStats } from './lib/profile-stats.js';
import {
  filterProfilePosts,
  formatJoinedDate,
  formatWebsiteLabel,
  normalizeSafeWebsiteUrl,
  profileInitials,
} from './lib/profile-view.js';
import { clearAlertIfMessage, renderAlert } from './lib/status-message.js';
import { canDeleteFor, canEditFor, makeRendererContext } from './lib/feed-context.js';
import { createInfiniteScroller } from './lib/infinite.js';

let ME = { id: null, role: null, username: null };
let SCROLLER = null;
let RENDER_CTX = null;
let PROFILE = null;
let loadedPosts = [];
let activeTab = 'posts';
let feedLoadErrorMessage = null;

function getUsernameFromPath() {
  const match = window.location.pathname.match(/\/u\/(.+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) {
    el.textContent = value ?? '';
  }
}

function renderMetadata(profile) {
  const bioEl = document.getElementById('userBio');
  if (bioEl) {
    const bio = String(profile?.bio ?? '').trim();
    bioEl.textContent = bio;
    bioEl.classList.toggle('d-none', !bio);
  }
  const locationEl = document.getElementById('userLocation');
  if (locationEl) {
    const location = String(profile?.location ?? '').trim();
    locationEl.textContent = location;
    locationEl.classList.toggle('d-none', !location);
  }
  const websiteEl = document.getElementById('userWebsite');
  if (websiteEl) {
    const safeUrl = normalizeSafeWebsiteUrl(profile?.website);
    if (safeUrl) {
      websiteEl.href = safeUrl;
      websiteEl.textContent = formatWebsiteLabel(safeUrl);
      websiteEl.classList.remove('d-none');
    } else {
      websiteEl.removeAttribute('href');
      websiteEl.textContent = '';
      websiteEl.classList.add('d-none');
    }
  }
  const joinedEl = document.getElementById('userJoined');
  if (joinedEl) {
    const label = formatJoinedDate(profile?.joinedOn);
    joinedEl.textContent = label ? `Joined ${label}` : '';
    joinedEl.classList.toggle('d-none', !label);
  }
}

function renderProfile(profile) {
  PROFILE = profile;
  const username = profile?.username || getUsernameFromPath();
  const handle = username ? `@${username}` : '@user';
  setText('userHeroTitle', handle);
  setText('userHandle', handle);
  setText('userInitials', profileInitials({ username }));
  renderMetadata(profile);
  renderActivityStats(profile);
  renderOwnProfileLink(profile);
  renderFollowButton(profile);
  renderMessageLink(profile);
  renderTrustButtons(profile);
}

function renderActivityStats(profile) {
  const stats = profileActivityStats(profile);
  setText('userPostCount', String(stats.postCount));
  setText('userReplyCount', String(stats.replyCount));
  setText('userFollowerCount', String(stats.followerCount));
  setText('userFollowingCount', String(stats.followingCount));
}

function renderOwnProfileLink(profile) {
  const link = document.getElementById('editOwnProfileLink');
  if (!link) {
    return;
  }
  link.classList.toggle('d-none', !profile?.self);
}

function renderFollowButton(profile) {
  const button = document.getElementById('followBtn');
  if (!button) {
    return;
  }
  if (!profile || profile.self) {
    button.classList.add('d-none');
    return;
  }
  button.classList.remove('d-none');
  button.classList.toggle('btn-dark', !profile.followedByMe);
  button.classList.toggle('btn-outline-secondary', Boolean(profile.followedByMe));
  button.textContent = profile.followedByMe ? 'Following' : 'Follow';
}

function renderMessageLink(profile) {
  const link = document.getElementById('messageUserLink');
  if (!link) {
    return;
  }
  if (!profile || profile.self) {
    link.classList.add('d-none');
    return;
  }
  link.href = `/messages?to=${encodeURIComponent(profile.username || '')}`;
  link.classList.remove('d-none');
}

function renderTrustButtons(profile) {
  for (const id of ['muteUserBtn', 'blockUserBtn']) {
    const button = document.getElementById(id);
    if (!button) {
      continue;
    }
    button.classList.toggle('d-none', !profile || Boolean(profile.self));
  }
}

function showTrustStatus(message) {
  const status = document.getElementById('userTrustStatus');
  if (!status) {
    return;
  }
  status.textContent = message;
  status.classList.remove('d-none');
}

function renderEmptyFeed(heading = activeTab === 'replies' ? 'No replies yet.' : 'No posts yet.') {
  const list = document.getElementById('userFeed');
  if (!list) {
    return;
  }
  const wrapper = document.createElement('div');
  wrapper.className = 'feed-empty-state user-empty-state';
  const title = document.createElement('h2');
  title.textContent = heading;
  wrapper.appendChild(title);
  list.replaceChildren(wrapper);
}

function renderFeedTab() {
  const list = document.getElementById('userFeed');
  if (!list || !RENDER_CTX) {
    return;
  }
  document.querySelectorAll('[data-user-tab]').forEach(tab => {
    const selected = tab.dataset.userTab === activeTab;
    tab.classList.toggle('is-active', selected);
    tab.setAttribute('aria-selected', String(selected));
  });
  const filtered = filterProfilePosts(loadedPosts, activeTab);
  list.replaceChildren();
  if (filtered.length === 0) {
    renderEmptyFeed();
    return;
  }
  for (const feedPost of filtered) {
    list.appendChild(createFeedItem(feedPost, RENDER_CTX));
  }
  initLazyMedia(list);
}

function showAlert(message) {
  renderAlert(document.getElementById('userAlert'), message);
}

function showFeedLoadError(error) {
  const message = error?.message || 'Could not load this feed.';
  const rendered = renderAlert(document.getElementById('userAlert'), message);
  feedLoadErrorMessage = rendered ? message : null;
}

function clearFeedLoadError() {
  const message = feedLoadErrorMessage;
  feedLoadErrorMessage = null;
  return clearAlertIfMessage(document.getElementById('userAlert'), message);
}

async function toggleFollow() {
  if (!PROFILE) {
    return;
  }
  if (!isLoggedIn()) {
    window.location.href = loginRedirectUrl();
    return;
  }
  const button = document.getElementById('followBtn');
  try {
    if (button) {
      button.disabled = true;
    }
    const method = PROFILE.followedByMe ? 'DELETE' : 'POST';
    const updated = await fetchJson(API.accounts.follow(PROFILE.username), {
      method,
      headers: authHeaders(),
    });
    renderProfile(updated);
  } catch (err) {
    showAlert(err.message);
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

async function setTrust(type) {
  if (!PROFILE) {
    return;
  }
  if (!isLoggedIn()) {
    window.location.href = loginRedirectUrl();
    return;
  }
  const button = type === 'BLOCK'
    ? document.getElementById('blockUserBtn')
    : document.getElementById('muteUserBtn');
  try {
    if (button) {
      button.disabled = true;
    }
    await fetchJson(API.accounts.setTrust(PROFILE.username), {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ type }),
    });
    showTrustStatus(type === 'BLOCK'
      ? `@${PROFILE.username} is blocked. They cannot message you.`
      : `@${PROFILE.username} is muted. Their posts are hidden from your feeds.`);
  } catch (err) {
    showAlert(err.message);
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  initPostImageLightbox();

  if (isLoggedIn()) {
    try {
      const me = await fetchJson(API.accounts.me, { headers: authHeaders() });
      ME = { id: me.id, role: me.role, username: me.username };
    } catch (_) {}
  }

  document.querySelectorAll('[data-user-tab]').forEach(tab => {
    tab.addEventListener('click', () => {
      activeTab = tab.dataset.userTab || 'posts';
      renderFeedTab();
    });
  });

  const list = document.getElementById('userFeed');
  const username = getUsernameFromPath();
  if (list && username) {
    try {
      const profile = await fetchJson(API.accounts.profile(username), { headers: authHeaders() });
      renderProfile(profile);
    } catch (err) {
      showAlert(err.message);
      renderProfile({ username });
    }
    document.getElementById('followBtn')?.addEventListener('click', toggleFollow);
    document.getElementById('muteUserBtn')?.addEventListener('click', () => setTrust('MUTE'));
    document.getElementById('blockUserBtn')?.addEventListener('click', () => setTrust('BLOCK'));
    list.replaceChildren();
    RENDER_CTX = makeRendererContext({
      fetchJson,
      authHeaders,
      sanitize,
      formatWhen,
      isLoggedIn,
      canDelete: canDeleteFor(ME),
      canEdit: canEditFor(ME),
      currentUserName: ME?.username || null,
    });
    SCROLLER = createInfiniteScroller({
      thresholdPx: 200,
      limit: 20,
      fetchPage: async ({ cursor, limit }) => {
        const params = new URLSearchParams();
        params.set('size', String(limit));
        if (cursor) {
          params.set('cursor', cursor);
        }
        return await fetchJson(`${API.posts.userFeedPage(username)}?${params.toString()}`, { headers: authHeaders() });
      },
      onError: showFeedLoadError,
      onSuccess: clearFeedLoadError,
      onPage: (items) => {
        if (!items || items.length === 0) {
          return;
        }
        loadedPosts.push(...items);
        renderFeedTab();
      },
      getCursor: (feedPost) => feedPost.createdOn || feedPost.lastUpdatedOn,
      onEmpty: () => renderEmptyFeed(),
    });
    SCROLLER.attach();
    SCROLLER.loadInitial();
  }
  closeOnOutside('.post-menu');
});
