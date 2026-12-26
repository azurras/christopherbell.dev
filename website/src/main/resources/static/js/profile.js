import { authHeaders, fetchJson, sanitize, isLoggedIn, formatWhen, loginRedirectUrl } from './lib/util.js';
import { API } from './lib/api.js';
import { createFeedItem } from './lib/feed-render.js';
import { canEditFor, makeRendererContext } from './lib/feed-context.js';
import { initPostImageLightbox } from './lib/image-lightbox.js';
import { initLazyMedia } from './lib/lazy-media.js';
import { showToast } from './lib/ui-feedback.js';
import { profileActivityStats } from './lib/profile-stats.js';
import {
  filterProfilePosts,
  formatJoinedDate,
  formatWebsiteLabel,
  normalizeSafeWebsiteUrl,
  profileInitials,
} from './lib/profile-view.js';
import {
  federationConsentControlModel,
  normalizeFederationConsentStatus,
} from './lib/federation-consent.js';

const MAX_BIO_LENGTH = 280;
const ROOT_CACHE = {};

const alertBox = () => document.getElementById('profileAlert');
const displayValue = (value) => value || '-';

let currentAccount = null;
let currentPosts = [];
let savedPosts = null;
let savedNextCursor = null;
let loadingSaved = false;
let activeTab = 'posts';
let federationStatus = null;

function setBioDisplay(bio) {
  const bioEl = document.getElementById('profileBio');
  if (!bioEl) {
    return;
  }
  const value = String(bio ?? '').trim();
  bioEl.textContent = value;
  bioEl.classList.toggle('d-none', !value);
}

function setMetadataRow(location, website, joinedOn) {
  const locationEl = document.getElementById('profileLocation');
  if (locationEl) {
    const value = String(location ?? '').trim();
    locationEl.textContent = value;
    locationEl.classList.toggle('d-none', !value);
  }
  const websiteEl = document.getElementById('profileWebsite');
  if (websiteEl) {
    const safeUrl = normalizeSafeWebsiteUrl(website);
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
  const joinedEl = document.getElementById('profileJoined');
  if (joinedEl) {
    const label = formatJoinedDate(joinedOn);
    joinedEl.textContent = label ? `Joined ${label}` : '';
    joinedEl.classList.toggle('d-none', !label);
  }
}

function renderAccount(detail) {
  currentAccount = detail;
  const fullName = [detail.firstName, detail.lastName].filter(Boolean).join(' ').trim();
  const handle = detail.username ? `@${detail.username}` : '@user';

  const title = document.getElementById('profileTitle');
  if (title) {
    title.textContent = fullName || handle;
  }
  const avatar = document.getElementById('profileAvatar');
  if (avatar) {
    avatar.textContent = profileInitials(detail);
  }
  const profileHandle = document.getElementById('profileHandle');
  if (profileHandle) {
    profileHandle.textContent = handle;
  }
  const publicLink = document.getElementById('profilePublicLink');
  if (publicLink && detail.username) {
    publicLink.href = `/u/${encodeURIComponent(detail.username)}`;
    publicLink.classList.remove('d-none');
  }
  const role = document.getElementById('profileRole');
  if (role) {
    role.textContent = displayValue(detail.role);
  }
  const status = document.getElementById('profileStatus');
  if (status) {
    status.textContent = displayValue(detail.status);
    status.classList.toggle('is-suspended', detail.status === 'SUSPENDED');
    status.classList.toggle('is-active', detail.status === 'ACTIVE');
  }

  setBioDisplay(detail.bio);
  setMetadataRow(detail.location, detail.website, detail.createdOn);

  const root = document.getElementById('accountDetails');
  if (!root) {
    return;
  }
  const set = (name, value) => {
    const el = root.querySelector(`[data-field="${name}"]`);
    if (el) {
      el.textContent = displayValue(value);
    }
  };
  set('username', detail.username);
  set('email', detail.email);
  set('name', fullName);
  set('role', detail.role);
  set('status', detail.status);
}

function renderStats(profile, posts) {
  const items = Array.isArray(posts) ? posts : [];
  const stats = profileActivityStats({
    postCount: profile?.postCount ?? filterProfilePosts(items, 'posts').length,
    replyCount: profile?.replyCount ?? filterProfilePosts(items, 'replies').length,
    followerCount: profile?.followerCount ?? 0,
    followingCount: profile?.followingCount ?? 0,
  });
  const set = (id, value) => {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = String(value);
    }
  };
  set('profilePostCount', stats.postCount);
  set('profileReplyCount', stats.replyCount);
  set('profileFollowerCount', stats.followerCount);
  set('profileFollowingCount', stats.followingCount);
}

function renderFederationConsent(status, busy = false, overrideMessage = '') {
  federationStatus = normalizeFederationConsentStatus(status);
  const model = federationConsentControlModel(federationStatus, busy);
  const control = document.getElementById('profileFederationEnabled');
  const statusText = document.getElementById('profileFederationStatus');
  if (control) {
    control.checked = model.checked;
    control.disabled = model.disabled;
  }
  if (statusText) {
    statusText.textContent = overrideMessage || model.message;
  }
}

async function fetchFederationConsent() {
  const status = await fetchJson(API.accounts.federation, {
    headers: authHeaders(),
    redirectOnUnauthorized: true,
  });
  return normalizeFederationConsentStatus(status);
}

async function initializeFederationConsent() {
  const control = document.getElementById('profileFederationEnabled');
  if (!control) {
    return;
  }
  try {
    renderFederationConsent(await fetchFederationConsent());
  } catch (error) {
    control.disabled = true;
    const statusText = document.getElementById('profileFederationStatus');
    if (statusText) {
      statusText.textContent = error.message || 'Could not load federation status.';
    }
    return;
  }

  control.addEventListener('change', async () => {
    const previous = federationStatus;
    const requested = control.checked;
    renderFederationConsent(previous, true);
    try {
      await fetchJson(API.accounts.federation, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ enabled: requested }),
      });
      renderFederationConsent(await fetchFederationConsent());
    } catch (error) {
      let authoritative = previous;
      try {
        authoritative = await fetchFederationConsent();
      } catch (_) {
        // Keep the last confirmed state when refresh fails.
      }
      renderFederationConsent(
        authoritative,
        false,
        error.message || 'Could not update federation. Your confirmed choice was restored.',
      );
    }
  });
}

function renderFeedEmpty(container, heading) {
  const wrapper = document.createElement('div');
  wrapper.className = 'feed-empty-state profile-empty-state';
  const title = document.createElement('h2');
  title.textContent = heading;
  wrapper.appendChild(title);
  container.replaceChildren(wrapper);
}

function syncLoadMoreButton() {
  const wrap = document.getElementById('profileLoadMoreWrap');
  const btn = document.getElementById('profileLoadMoreBtn');
  const show = activeTab === 'saved' && Boolean(savedNextCursor);
  wrap?.classList.toggle('d-none', !show);
  if (btn) {
    btn.disabled = loadingSaved;
  }
}

async function loadSavedPage({ reset = false } = {}) {
  if (loadingSaved) {
    return;
  }
  const container = document.getElementById('postsList');
  loadingSaved = true;
  syncLoadMoreButton();
  if (reset && container && activeTab === 'saved') {
    renderFeedEmpty(container, 'Loading saved posts…');
  }
  try {
    const cursor = reset ? '' : (savedNextCursor || '');
    const page = await fetchJson(API.posts.bookmarks(cursor, 20), {
      headers: authHeaders(),
      redirectOnUnauthorized: true,
    });
    const incoming = Array.isArray(page?.items) ? page.items : [];
    const base = reset || !Array.isArray(savedPosts) ? [] : savedPosts;
    const seen = new Set(base.map(item => item?.id).filter(Boolean));
    savedPosts = [...base];
    for (const item of incoming) {
      if (item?.id && seen.has(item.id)) {
        continue;
      }
      if (item?.id) {
        seen.add(item.id);
      }
      savedPosts.push(item);
    }
    savedNextCursor = typeof page?.nextCursor === 'string' && page.nextCursor
      ? page.nextCursor
      : null;
  } catch (err) {
    if (reset && container && activeTab === 'saved') {
      renderFeedEmpty(container, err.message || 'Could not load saved posts.');
    } else if (!reset) {
      showToast(err.message || 'Could not load more saved posts.', { variant: 'error' });
    }
    return;
  } finally {
    loadingSaved = false;
    syncLoadMoreButton();
  }
  if (activeTab === 'saved') {
    renderPosts(savedPosts, 'No saved posts yet.');
  }
}

function renderPosts(posts, emptyHeading) {
  const container = document.getElementById('postsList');
  if (!container) {
    return;
  }
  container.replaceChildren();
  if (!posts || posts.length === 0) {
    renderFeedEmpty(container, emptyHeading);
    return;
  }
  const ownUsername = currentAccount?.username || '';
  const ctx = makeRendererContext({
    fetchJson,
    authHeaders,
    sanitize,
    formatWhen,
    isLoggedIn,
    canDelete: post => Boolean(currentAccount?.id) && post.accountId === currentAccount.id,
    canEdit: post => canEditFor({ id: currentAccount?.id })(post),
    currentUserName: ownUsername,
    onBookmarkChange: (postId, saved) => {
      if (!saved && Array.isArray(savedPosts)) {
        const hadNextCursor = Boolean(savedNextCursor);
        savedPosts = savedPosts.filter(item => item?.id !== postId);
        if (postId === savedNextCursor) {
          savedNextCursor = savedPosts.at(-1)?.id || null;
        }
        if (savedPosts.length === 0 && hadNextCursor && activeTab === 'saved' && !loadingSaved) {
          void loadSavedPosts({ reset: true });
          return;
        }
        if (activeTab === 'saved') {
          renderPosts(savedPosts, 'No saved posts yet.');
          syncLoadMoreButton();
        }
      } else if (saved) {
        savedPosts = null;
        savedNextCursor = null;
      }
    },
  });
  const fetchRootCached = async (rootId) => {
    if (!ROOT_CACHE[rootId]) {
      ROOT_CACHE[rootId] = await fetchJson(API.posts.byId(rootId));
    }
    return ROOT_CACHE[rootId];
  };
  ctx.fetchRoot = fetchRootCached;
  ctx.fetchParent = fetchRootCached;
  for (const post of posts) {
    const item = activeTab === 'saved' ? post : { ...post, username: post.username || ownUsername };
    container.appendChild(createFeedItem(item, ctx));
  }
  initLazyMedia(container);
}

async function renderActiveTab() {
  const feedPanel = document.getElementById('profileFeedPanel');
  const accountPanel = document.getElementById('profileAccountPanel');
  document.querySelectorAll('[data-profile-tab]').forEach(tab => {
    const selected = tab.dataset.profileTab === activeTab;
    tab.classList.toggle('is-active', selected);
    tab.setAttribute('aria-selected', String(selected));
  });
  syncLoadMoreButton();
  if (activeTab === 'account') {
    feedPanel?.classList.add('d-none');
    accountPanel?.classList.remove('d-none');
    return;
  }
  accountPanel?.classList.add('d-none');
  feedPanel?.classList.remove('d-none');
  if (activeTab === 'posts') {
    renderPosts(filterProfilePosts(currentPosts, 'posts'), 'No posts yet.');
  } else if (activeTab === 'replies') {
    renderPosts(filterProfilePosts(currentPosts, 'replies'), 'No replies yet.');
  } else if (activeTab === 'saved') {
    if (savedPosts === null) {
      await loadSavedPage({ reset: true });
    } else {
      renderPosts(savedPosts, 'No saved posts yet.');
      syncLoadMoreButton();
    }
  }
}

function wireTabs() {
  document.querySelectorAll('[data-profile-tab]').forEach(tab => {
    tab.addEventListener('click', () => {
      activeTab = tab.dataset.profileTab || 'posts';
      void renderActiveTab();
    });
  });
  document.getElementById('profileLoadMoreBtn')?.addEventListener('click', () => {
    void loadSavedPage({ reset: false });
  });
}

function wireEditProfile() {
  const toggleBtn = document.getElementById('editProfileToggleBtn');
  const panel = document.getElementById('profileEditPanel');
  const form = document.getElementById('profileEditForm');
  const bioInput = document.getElementById('editProfileBio');
  const bioCount = document.getElementById('editProfileBioCount');
  const locationInput = document.getElementById('editProfileLocation');
  const websiteInput = document.getElementById('editProfileWebsite');
  const saveBtn = document.getElementById('saveProfileBtn');
  const cancelBtn = document.getElementById('cancelProfileEditBtn');
  const statusEl = document.getElementById('profileEditStatus');
  if (!toggleBtn || !panel || !form) {
    return;
  }

  const updateBioCount = () => {
    if (bioCount && bioInput) {
      const len = [...(bioInput.value || '')].length;
      bioCount.textContent = `${len} / ${MAX_BIO_LENGTH}`;
    }
  };

  const setOpen = (open) => {
    panel.classList.toggle('d-none', !open);
    toggleBtn.setAttribute('aria-expanded', String(open));
    if (statusEl) {
      statusEl.textContent = '';
    }
    if (open && currentAccount) {
      if (bioInput) {
        bioInput.value = currentAccount.bio || '';
      }
      if (locationInput) {
        locationInput.value = currentAccount.location || '';
      }
      if (websiteInput) {
        websiteInput.value = currentAccount.website || '';
      }
      updateBioCount();
      bioInput?.focus();
    }
  };

  toggleBtn.addEventListener('click', () => {
    setOpen(panel.classList.contains('d-none'));
  });
  cancelBtn?.addEventListener('click', () => setOpen(false));
  bioInput?.addEventListener('input', updateBioCount);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (statusEl) {
      statusEl.textContent = '';
    }
    const payload = {
      bio: bioInput?.value ?? '',
      location: locationInput?.value ?? '',
      website: websiteInput?.value ?? '',
    };
    try {
      if (saveBtn) {
        saveBtn.disabled = true;
      }
      const updated = await fetchJson(API.accounts.selfProfile, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify(payload),
        redirectOnUnauthorized: true,
      });
      renderAccount(updated);
      setOpen(false);
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = err.message || 'Could not save profile.';
      }
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  initPostImageLightbox();

  if (!isLoggedIn()) {
    window.location.href = loginRedirectUrl();
    return;
  }
  const alert = alertBox();
  alert?.classList.add('d-none');
  wireTabs();
  wireEditProfile();
  try {
    const me = await fetchJson(API.accounts.me, {
      headers: authHeaders(),
      redirectOnUnauthorized: true,
    });
    renderAccount(me);
    await initializeFederationConsent();
    const posts = await fetchJson(`${API.posts.meFeed}?limit=50`, {
      headers: authHeaders(),
      redirectOnUnauthorized: true,
    });
    currentPosts = Array.isArray(posts) ? posts : [];
    const publicProfile = me?.username
      ? await fetchJson(API.accounts.profile(me.username), { headers: authHeaders() })
      : null;
    if (publicProfile?.joinedOn && !me.createdOn) {
      setMetadataRow(me.location, me.website, publicProfile.joinedOn);
    }
    renderStats(publicProfile, currentPosts);
    await renderActiveTab();
  } catch (err) {
    if (alert) {
      alert.textContent = err.message;
      alert.classList.remove('d-none');
    }
  }
  document.addEventListener('click', () => {
    document.querySelectorAll('.post-menu').forEach(menu => menu.classList.add('d-none'));
  });
});
