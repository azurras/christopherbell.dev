import { activeImageUrl, imageFallbackMarkup } from './image-lightbox.js';
import { lazyIframeMarkup } from './lazy-media.js';
import { appendTextWithMentionLinks, loginRedirectUrl, trimUrlPunctuation } from './util.js';
import { promptDialog, showToast } from './ui-feedback.js';

const LIFESPAN_TICK_MS = 1000;
const EXPIRY_ANIMATION_MS = 560;
const WEB_URL_RE = /\bhttps?:\/\/[^\s<>()]+/gi;
const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const DIRECT_IMAGE_EXT_RE = /\.(jpe?g|png|gif|webp|avif)$/i;
const DIRECT_GIF_EXT_RE = /\.gif$/i;
const DIRECT_IMAGE_QUERY_KEYS = ['format', 'fm'];
const DIRECT_IMAGE_FORMATS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif']);
const SPOTIFY_TYPES = new Set(['track', 'album', 'playlist', 'episode', 'show']);
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com'
]);
let postMenuEscapeHandlerInitialized = false;

export function remainingLifespanMs(expiresOn, now = Date.now()) {
  if (!expiresOn) {
    return null;
  }
  const delta = new Date(expiresOn).getTime() - now;
  if (!Number.isFinite(delta)) {
    return null;
  }
  return Math.max(0, delta);
}

export function formatLifespanCountdown(expiresOn, now = Date.now()) {
  const remaining = remainingLifespanMs(expiresOn, now);
  if (remaining === null) {
    return '';
  }

  const totalSeconds = Math.max(0, Math.ceil(remaining / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const clock = [hours, minutes, seconds].map(value => String(value).padStart(2, '0')).join(':');
  return days > 0 ? `${days}d ${clock}` : clock;
}

export function linkPreviewCardMarkup(preview, sanitize) {
  if (!preview?.url || typeof sanitize !== 'function') {
    return '';
  }

  const domain = preview.domain || previewDomain(preview.url) || preview.url;
  const title = preview.title || domain;
  if (!title) {
    return '';
  }

  const imageUrl = activeImageUrl(preview.imageUrl);
  const image = imageUrl
    ? `<span class="post-link-preview-image"><img src="${sanitize(imageUrl)}" alt=""></span>`
    : '';
  const description = preview.description
    ? `<span class="post-link-preview-description">${sanitize(preview.description)}</span>`
    : '';
  return `<a class="post-link-preview${image ? '' : ' post-link-preview-no-image'}" href="${sanitize(preview.url)}" target="_blank" rel="noopener noreferrer">
    ${image}
    <span class="post-link-preview-copy">
      <span class="post-link-preview-domain">${sanitize(domain)}</span>
      <span class="post-link-preview-title">${sanitize(title)}</span>
      ${description}
    </span>
  </a>`;
}

/** Build a privacy-enhanced YouTube embed URL for supported video links. */
export function youtubeEmbedUrl(url) {
  try {
    const parsed = new URL(trimUrlPunctuation(url));
    const host = parsed.hostname.toLowerCase();
    let videoId = '';

    if (host === 'youtu.be') {
      videoId = parsed.pathname.split('/').filter(Boolean)[0] || '';
    } else if (YOUTUBE_HOSTS.has(host)) {
      const pathParts = parsed.pathname.split('/').filter(Boolean);
      if (parsed.pathname === '/watch') {
        videoId = parsed.searchParams.get('v') || '';
      } else if (['embed', 'shorts', 'live'].includes(pathParts[0])) {
        videoId = pathParts[1] || '';
      }
    }

    return YOUTUBE_VIDEO_ID_RE.test(videoId)
      ? `https://www.youtube-nocookie.com/embed/${videoId}`
      : '';
  } catch (_) {
    return '';
  }
}

/** Extract distinct YouTube embeds from post text and stored link previews. */
export function youtubeEmbedUrlsForPost(post) {
  const urls = new Set();
  for (const url of urlsFromText(post?.text)) {
    const embedUrl = youtubeEmbedUrl(url);
    if (embedUrl) {
      urls.add(embedUrl);
    }
  }
  for (const preview of post?.linkPreviews || []) {
    const embedUrl = youtubeEmbedUrl(preview?.url);
    if (embedUrl) {
      urls.add(embedUrl);
    }
  }
  return [...urls];
}

/** Return a direct image URL for supported image links. */
export function directImageUrl(url) {
  try {
    const trimmed = trimUrlPunctuation(url);
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return '';
    }
    if (DIRECT_IMAGE_EXT_RE.test(parsed.pathname)) {
      return parsed.href;
    }
    return hasImageQueryFormat(parsed) ? parsed.href : '';
  } catch (_) {
    return '';
  }
}

/** Return a direct animated GIF URL when the link clearly points at GIF media. */
export function directGifUrl(url) {
  try {
    const trimmed = trimUrlPunctuation(url);
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return '';
    }
    if (DIRECT_GIF_EXT_RE.test(parsed.pathname)) {
      return parsed.href;
    }
    return hasGifQueryFormat(parsed) ? parsed.href : '';
  } catch (_) {
    return '';
  }
}

function hasImageQueryFormat(parsed) {
  return DIRECT_IMAGE_QUERY_KEYS
    .map(key => parsed.searchParams.get(key))
    .filter(Boolean)
    .some(value => DIRECT_IMAGE_FORMATS.has(value.toLowerCase()));
}

function hasGifQueryFormat(parsed) {
  return DIRECT_IMAGE_QUERY_KEYS
    .map(key => parsed.searchParams.get(key))
    .filter(Boolean)
    .some(value => value.toLowerCase() === 'gif');
}

/** Build a Spotify iframe URL for allowlisted Spotify content links. */
export function spotifyEmbedUrl(url) {
  try {
    const parsed = new URL(trimUrlPunctuation(url));
    if (parsed.hostname.toLowerCase() !== 'open.spotify.com') {
      return '';
    }
    const [type, id] = parsed.pathname.split('/').filter(Boolean);
    if (!SPOTIFY_TYPES.has(type) || !id) {
      return '';
    }
    return `https://open.spotify.com/embed/${type}/${id}`;
  } catch (_) {
    return '';
  }
}

/** Build a SoundCloud widget iframe URL for public SoundCloud links. */
export function soundCloudEmbedUrl(url) {
  try {
    const trimmed = trimUrlPunctuation(url);
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!['soundcloud.com', 'www.soundcloud.com'].includes(host)) {
      return '';
    }
    return `https://w.soundcloud.com/player/?url=${encodeURIComponent(trimmed)}`;
  } catch (_) {
    return '';
  }
}

/** Return first-party card data for GitHub repository, issue, and pull request links. */
export function githubCardDetail(url) {
  try {
    const parsed = new URL(trimUrlPunctuation(url));
    if (parsed.hostname.toLowerCase() !== 'github.com') {
      return null;
    }
    const [owner, repo, kind, number] = parsed.pathname.split('/').filter(Boolean);
    if (!owner || !repo) {
      return null;
    }

    let label = 'Repository';
    let suffix = '';
    if (kind === 'issues' && number) {
      label = `Issue #${number}`;
      suffix = `/issues/${number}`;
    } else if (kind === 'pull' && number) {
      label = `Pull request #${number}`;
      suffix = `/pull/${number}`;
    } else if (kind) {
      return null;
    }

    return {
      href: `https://github.com/${owner}/${repo}${suffix}`,
      owner,
      repo,
      label,
      title: `${owner}/${repo}`
    };
  } catch (_) {
    return null;
  }
}

function richEmbedForUrl(url) {
  const youtube = youtubeEmbedUrl(url);
  if (youtube) {
    return { type: 'youtube', key: `youtube:${youtube}`, sourceUrl: trimUrlPunctuation(url), src: youtube };
  }

  const gif = directGifUrl(url);
  if (gif) {
    return { type: 'gif', key: `gif:${gif}`, sourceUrl: trimUrlPunctuation(url), src: gif };
  }

  const image = directImageUrl(url);
  if (image) {
    return { type: 'image', key: `image:${image}`, sourceUrl: trimUrlPunctuation(url), src: image };
  }

  const spotify = spotifyEmbedUrl(url);
  if (spotify) {
    return { type: 'spotify', key: `spotify:${spotify}`, sourceUrl: trimUrlPunctuation(url), src: spotify };
  }

  const soundcloud = soundCloudEmbedUrl(url);
  if (soundcloud) {
    return { type: 'soundcloud', key: `soundcloud:${soundcloud}`, sourceUrl: trimUrlPunctuation(url), src: soundcloud };
  }

  const github = githubCardDetail(url);
  if (github) {
    return { type: 'github', key: `github:${github.href}`, sourceUrl: trimUrlPunctuation(url), ...github };
  }

  return null;
}

/** Extract rich embeds from post text and stored link previews. */
export function richEmbedsForPost(post) {
  const embeds = [];
  const seen = new Set();
  const urls = [
    ...urlsFromText(post?.text),
    ...(post?.linkPreviews || []).map(preview => preview?.url).filter(Boolean)
  ];

  for (const url of urls) {
    const embed = richEmbedForUrl(url);
    if (!embed || seen.has(embed.key)) {
      continue;
    }
    seen.add(embed.key);
    embeds.push(embed);
  }

  return embeds;
}

export function richEmbedMarkupForPost(post, sanitize) {
  if (typeof sanitize !== 'function') {
    return '';
  }

  const embeds = richEmbedsForPost(post);
  const imageEmbeds = embeds.filter(embed => embed.type === 'image' || embed.type === 'gif');
  const imageMarkup = imageEmbeds.length
    ? `<div class="post-rich-embeds-images" data-image-count="${imageEmbeds.length}">
      ${imageEmbeds.map(embed => {
        const isGif = embed.type === 'gif';
        return `<button type="button" class="post-rich-image-trigger${isGif ? ' post-rich-gif-trigger' : ''}" data-post-image-src="${sanitize(embed.src)}">
        <img class="post-rich-image" src="${sanitize(embed.src)}" alt="${isGif ? 'Animated GIF' : 'Post image'}" loading="lazy">
        ${isGif ? '<span class="post-rich-gif-badge">GIF</span>' : ''}
      </button>`;
      }).join('')}
    </div>`
    : '';

  const providerMarkup = embeds
    .filter(embed => embed.type !== 'image' && embed.type !== 'gif')
    .map((embed, index) => {
      if (embed.type === 'github') {
        return `<a class="post-rich-embed post-rich-card-github" href="${sanitize(embed.href)}" target="_blank" rel="noopener noreferrer">
          <span class="post-rich-provider">GitHub</span>
          <span class="post-rich-title">${sanitize(embed.title)}</span>
          <span class="post-rich-detail">${sanitize(embed.label)}</span>
        </a>`;
      }

      const provider = embed.type === 'youtube'
        ? 'YouTube'
        : embed.type === 'spotify'
          ? 'Spotify'
          : 'SoundCloud';
      const allow = embed.type === 'youtube'
        ? 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share'
        : 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';

      return `<div class="post-rich-embed post-rich-embed-${embed.type}">
      ${lazyIframeMarkup({
        className: 'post-rich-iframe',
        src: embed.src,
        title: `${provider} embed ${index + 1}`,
        allow
      }, sanitize)}
      </div>`;
    })
    .join('');
  const markup = `${imageMarkup}${providerMarkup}`;
  return markup ? `<div class="post-rich-embeds">${markup}</div>` : '';
}

function hasRichEmbedForPreview(preview) {
  return !!richEmbedForUrl(preview?.url);
}

function urlsFromText(text) {
  const urls = [];
  WEB_URL_RE.lastIndex = 0;
  let match;
  while ((match = WEB_URL_RE.exec(String(text ?? ''))) !== null) {
    const url = trimUrlPunctuation(match[0]);
    if (url) {
      urls.push(url);
    }
  }
  return urls;
}

function previewDomain(url) {
  try {
    return new URL(url).hostname;
  } catch (_) {
    return '';
  }
}

const COLLAPSE_AT = 180;

function isRecent(post) {
  const value = post.createdOn || post.lastUpdatedOn;
  if (!value) {
    return false;
  }
  return Date.now() - new Date(value).getTime() < 10 * 60 * 1000;
}

export function expiresSoon(post, now = Date.now()) {
  if (!post.expiresOn) {
    return false;
  }
  const delta = new Date(post.expiresOn).getTime() - now;
  return delta > 0 && delta <= 12 * 60 * 60 * 1000;
}

/** Returns the complete accessible presentation for one post-like / keep-alive state. */
export function keepAlivePresentation(keptAlive, count, { expirationEnabled = false } = {}) {
  const selected = keptAlive === true;
  const safeCount = Number.isSafeInteger(count) && count >= 0 ? count : 0;
  if (expirationEnabled) {
    return {
      ariaLabel: selected
        ? 'Remove keep alive and 24 hours'
        : 'Keep alive and add 24 hours',
      count: safeCount,
      countAriaLabel: `${safeCount} keep-alives`,
      label: selected ? 'Kept alive' : 'Keep alive · +24h',
      selected
    };
  }
  return {
    ariaLabel: selected ? 'Remove like' : 'Like post',
    count: safeCount,
    countAriaLabel: `${safeCount} ${safeCount === 1 ? 'like' : 'likes'}`,
    label: selected ? 'Liked' : 'Like',
    selected
  };
}

export function postStatusChips(post, liked) {
  const chips = [];
  if (liked && post.expiresOn) {
    chips.push(['kept-alive', 'Kept alive']);
  }
  if (post.editedOn) {
    chips.push(['edited', 'Edited']);
  }
  if (expiresSoon(post)) {
    chips.push(['expires', 'Expires soon']);
  }
  return chips.map(([type, label]) => `<span class="post-chip post-chip-${type}">${label}</span>`).join('');
}

function postActionIconSvg(body, filled = false) {
  return `<svg class="post-action-icon" viewBox="0 0 24 24" width="16" height="16" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function replyIconSvg() {
  return postActionIconSvg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>');
}

function heartIconSvg(filled = false) {
  return postActionIconSvg('<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>', filled);
}

function bookmarkIconSvg(filled = false) {
  return postActionIconSvg('<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>', filled);
}

function moreIconSvg() {
  return postActionIconSvg('<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"></circle><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"></circle><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"></circle>');
}

function postPermalink(postId, origin = window.location.origin) {
  return `${origin}/p/${encodeURIComponent(postId)}`;
}

/** Shares a canonical post link, falling back to clipboard or a copy prompt dialog. */
export async function sharePost(postId, browser = window, promptFn = promptDialog) {
  const url = postPermalink(postId, browser.location.origin);
  const navigatorApi = browser.navigator || {};
  if (typeof navigatorApi.share === 'function') {
    try {
      await navigatorApi.share({ title: 'Void post', url });
      return 'shared';
    } catch (error) {
      if (error?.name === 'AbortError') {
        return 'cancelled';
      }
      throw error;
    }
  }
  if (typeof navigatorApi.clipboard?.writeText === 'function') {
    await navigatorApi.clipboard.writeText(url);
    return 'copied';
  }
  await promptFn({
    title: 'Copy post link',
    message: 'Copy this URL:',
    defaultValue: url,
    confirmLabel: 'Done',
  });
  return 'prompted';
}

function renderKeepAlivePresentation(button, presentation, { expirationEnabled = false } = {}) {
  button.dataset.keptAlive = String(presentation.selected);
  button.classList.toggle('is-kept-alive', presentation.selected);
  button.setAttribute('aria-label', presentation.ariaLabel);
  button.setAttribute('title', presentation.label);
  const label = button.querySelector('.keep-alive-label');
  const count = button.querySelector('.keep-alive-count');
  if (label) {
    label.textContent = presentation.label;
    label.classList.toggle('visually-hidden', !expirationEnabled);
  }
  if (count) {
    count.textContent = presentation.count;
    count.setAttribute('aria-label', presentation.countAriaLabel);
  }
}

function expireFeedItem(item, post, ctx) {
  if (item.dataset.expiring === 'true') {
    return null;
  }
  item.dataset.expiring = 'true';
  item.classList.add('post-item-expiring');

  return window.setTimeout(() => {
    if (typeof ctx.onExpire === 'function') {
      ctx.onExpire(post, item);
      return;
    }
    item.remove();
  }, EXPIRY_ANIMATION_MS);
}

function startLifespanTimer(item, post, ctx) {
  let label = item.querySelector('[data-post-lifespan]');
  let expiresOn = post.expiresOn || null;
  let intervalId = null;
  let expiryTimeoutId = null;
  let wasConnected = item.isConnected;

  const ensureLabel = () => {
    if (label) {
      return label;
    }
    const author = item.querySelector('.post-author');
    if (!author) {
      return null;
    }

    label = document.createElement('span');
    label.className = 'post-lifespan';
    label.setAttribute('data-post-lifespan', '');
    label.setAttribute('aria-label', 'Post lifespan remaining');
    author.appendChild(label);
    return label;
  };

  const stop = () => {
    if (intervalId !== null) {
      window.clearInterval(intervalId);
      intervalId = null;
    }
  };

  const cancelExpiry = () => {
    if (expiryTimeoutId === null) {
      return;
    }
    window.clearTimeout(expiryTimeoutId);
    expiryTimeoutId = null;
    delete item.dataset.expiring;
    item.classList.remove('post-item-expiring');
  };

  const tick = () => {
    if (item.isConnected) {
      wasConnected = true;
    } else if (wasConnected) {
      stop();
      return false;
    }

    const remaining = remainingLifespanMs(expiresOn);
    if (remaining === null) {
      if (label) {
        label.textContent = '';
        label.classList.add('d-none');
      }
      stop();
      return false;
    }

    const currentLabel = ensureLabel();
    if (!currentLabel) {
      stop();
      return false;
    }

    currentLabel.classList.remove('d-none');
    currentLabel.textContent = formatLifespanCountdown(expiresOn);
    currentLabel.classList.toggle('is-ending', remaining <= 60 * 60 * 1000);

    if (remaining === 0) {
      stop();
      if (expiryTimeoutId === null) {
        expiryTimeoutId = expireFeedItem(item, post, ctx);
      }
      return false;
    }

    return true;
  };

  if (tick()) {
    intervalId = window.setInterval(tick, LIFESPAN_TICK_MS);
  }

  return {
    update(nextExpiresOn) {
      if (!nextExpiresOn) {
        return;
      }

      const remaining = remainingLifespanMs(nextExpiresOn);
      expiresOn = nextExpiresOn;
      post.expiresOn = nextExpiresOn;
      if (remaining !== null && remaining > 0) {
        cancelExpiry();
      }
      if (tick() && intervalId === null) {
        intervalId = window.setInterval(tick, LIFESPAN_TICK_MS);
      }
    },
    stop
  };
}

/**
 * Create a DOM element representing a post in a feed.
 *
 * The caller supplies minimal callbacks to keep this module focused on
 * rendering and simple event wiring.
 *
 * @param {object} post feed item ({ id, username, accountId, text, createdOn, lastUpdatedOn, expiresOn, level, rootId, likesCount, liked })
 * @param {object} ctx  context with small helpers:
 *  - sanitize(text): string
 *  - formatWhen(iso): string
 *  - isLoggedIn(): boolean
 *  - canDelete(post): boolean
 *  - onLike(postId): Promise<{likesCount:number, liked:boolean, expiresOn?:string}>
 *  - onDelete(postId): Promise<void>
 *  - onExpire(post, item): void (optional)
 *  - fetchRoot(rootId): Promise<{username:string, text:string}>
 * @returns {HTMLElement}
 */
export function createFeedItem(post, ctx) {
  ensurePostMenuEscapeHandler();
  const sanitizeText = ctx.sanitize;
  const when = ctx.formatWhen(post.createdOn || post.lastUpdatedOn);
  const handle = post.username ? `@${sanitizeText(post.username)}` : '@user';
  const avatarInitial = (post.username || 'U')[0].toUpperCase();
  const liked = !!post.liked;
  const bookmarked = !!post.bookmarked;
  const likes = post.likesCount || 0;
  const keepAlive = keepAlivePresentation(liked, likes, { expirationEnabled: Boolean(post.expiresOn) });
  const repliesCount = post.replyCount || 0;
  const shouldCollapse = (post.text || '').length > COLLAPSE_AT;
  const previewMarkup = (post.linkPreviews || [])
    .filter(preview => !hasRichEmbedForPreview(preview))
    .map(preview => linkPreviewCardMarkup(preview, sanitizeText))
    .filter(Boolean)
    .join('');
  const richEmbedMarkup = richEmbedMarkupForPost(post, sanitizeText);

  const item = document.createElement('div');
  item.className = `post-item${isRecent(post) ? ' post-item-new' : ''}`;
  item.dataset.postId = post.id || '';
  item.innerHTML = `
    <div class="post-accent" aria-hidden="true"></div>
    <div class="post-shell">
      <div class="post-avatar flex-shrink-0">
        <span class="post-avatar-text">${avatarInitial}</span>
      </div>
      <div class="post-content">
        <div class="post-header">
          <div class="post-author">
            <a href="/u/${encodeURIComponent(post.username || '')}" class="post-handle">${handle}</a>
            <small>${when}</small>
            ${post.expiresOn ? '<span class="post-lifespan" data-post-lifespan aria-label="Post lifespan remaining"></span>' : ''}
          </div>
          <div class="post-meta">
            <div class="post-chips">${postStatusChips(post, liked)}</div>
            <button class="post-menu-btn" type="button" data-post="${post.id}" aria-label="More actions">
              ${moreIconSvg()}
            </button>
            <div class="post-menu d-none">
              <button class="post-share-btn" type="button" data-post="${post.id}">Share</button>
              <button class="post-report-btn" type="button" data-post="${post.id}">Report</button>
              ${ctx.isLoggedIn() && typeof ctx.onHideThread === 'function' ? `<button class="post-hide-thread-btn" type="button" data-post="${post.id}">Hide thread</button>` : ''}
              ${ctx.canEdit(post) ? `<button class="post-edit-btn" type="button" data-post="${post.id}">Edit</button>` : ''}
              ${ctx.canDelete(post) ? `<button class="post-delete-btn danger" type="button" data-post="${post.id}">Delete</button>` : ''}
            </div>
          </div>
        </div>
        ${post.level && post.level > 0 && post.parentId && !ctx.suppressParentContext ? `<div class="parent-context inline-context">
          <div class="context-label">Replying to <a href="/u/" data-parent-handle="${post.parentId}">@user</a></div>
          <p data-parent="${post.parentId}">Loading context…</p>
          <a href="/p/${encodeURIComponent(post.parentId)}">View parent</a>
        </div>` : ''}
        <div class="post-text-wrap ${shouldCollapse ? 'is-collapsed' : ''}">
          <p class="post-text post-body"></p>
        </div>
        ${shouldCollapse ? '<button class="post-expand-btn" type="button">Show more</button>' : ''}
        ${richEmbedMarkup}
        ${previewMarkup ? `<div class="post-link-previews">${previewMarkup}</div>` : ''}
        <div class="post-actions">
          <button class="post-action post-reply-btn" type="button" data-post="${post.id}" aria-label="Reply">
            ${replyIconSvg()}
            <span class="reply-count">${repliesCount}</span>
          </button>
          <button class="post-action post-keep-alive-btn ${keepAlive.selected ? 'is-kept-alive' : ''}" type="button" data-post="${post.id}" data-kept-alive="${keepAlive.selected}" aria-label="${keepAlive.ariaLabel}" title="${keepAlive.label}">
            ${heartIconSvg(liked)}
            <span class="keep-alive-label${post.expiresOn ? '' : ' visually-hidden'}">${keepAlive.label}</span>
            <span class="keep-alive-count" aria-label="${keepAlive.countAriaLabel}">${keepAlive.count}</span>
            <span class="keep-alive-feedback" aria-live="polite"></span>
          </button>
          <button class="post-action post-bookmark-btn ${bookmarked ? 'is-bookmarked' : ''}" type="button" data-post="${post.id}" aria-pressed="${bookmarked}" aria-label="${bookmarked ? 'Remove bookmark' : 'Bookmark post'}" title="${bookmarked ? 'Saved' : 'Save'}">
            ${bookmarkIconSvg(bookmarked)}
          </button>
        </div>
        <div class="reply-composer d-none">
          <textarea class="form-control reply-text" rows="2" maxlength="280" placeholder="Write a reply..."></textarea>
          <div class="reply-composer-actions">
            <button class="btn btn-sm btn-outline-secondary reply-cancel" type="button">Cancel</button>
            <button class="btn btn-sm btn-dark reply-submit" type="button">Reply</button>
          </div>
        </div>
        <div class="replies d-none"></div>
      </div>
    </div>
  `;

  const body = item.querySelector('.post-text');
  if (body) {
    appendTextWithMentionLinks(body, post.text);
  }
  for (const image of item.querySelectorAll('.post-rich-image')) {
    image.addEventListener('error', () => {
      const src = image.getAttribute('src') || '';
      const wrapper = document.createElement('div');
      wrapper.innerHTML = imageFallbackMarkup(src);
      image.closest('.post-rich-image-trigger')?.replaceWith(wrapper.firstElementChild);
    }, { once: true });
  }
  const lifespanTimer = startLifespanTimer(item, post, ctx);
  const expandBtn = item.querySelector('.post-expand-btn');
  expandBtn?.addEventListener('click', () => {
    const wrap = item.querySelector('.post-text-wrap');
    const collapsed = wrap?.classList.toggle('is-collapsed');
    expandBtn.textContent = collapsed ? 'Show more' : 'Show less';
  });

  // Make the whole item (except action bar and existing links/buttons) navigate to the post
  item.addEventListener('click', (e) => {
    const target = e.target;
    // Ignore clicks on bottom actions, menus, composers, inline editors, or any anchor/button
    if (target.closest('.post-actions') || target.closest('.post-menu') ||
        target.closest('.reply-composer') || target.closest('.post-edit-form') ||
        target.closest('.post-delete-confirm') || target.closest('a') || target.closest('button')) {
      return;
    }
    window.location.href = `/p/${encodeURIComponent(post.id)}`;
  });

  // Keep the compatibility Like API behind the visible Keep alive contract.
  const keepAliveBtn = item.querySelector('.post-keep-alive-btn');
  if (keepAliveBtn) {
    keepAliveBtn.addEventListener('click', async () => {
      if (!ctx.isLoggedIn()) { window.location.href = loginRedirectUrl(); return; }
      const wasLiked = keepAliveBtn.dataset.keptAlive === 'true';
      post.liked = !wasLiked;
      try {
        const updated = await ctx.onLike(post.id, wasLiked);
        post.liked = !!updated.liked;
        post.likesCount = updated.likesCount;
        if (updated.expiresOn !== undefined) {
          post.expiresOn = updated.expiresOn;
        }
        const hasExpiration = Boolean(updated.expiresOn);
        const presentation = keepAlivePresentation(!!updated.liked, updated.likesCount, { expirationEnabled: hasExpiration });
        renderKeepAlivePresentation(keepAliveBtn, presentation, { expirationEnabled: hasExpiration });
        keepAliveBtn.classList.add('keep-alive-pulse');
        setTimeout(() => keepAliveBtn.classList.remove('keep-alive-pulse'), 420);
        const icon = keepAliveBtn.querySelector('.post-action-icon');
        if (icon) {
          icon.setAttribute('fill', presentation.selected ? 'currentColor' : 'none');
        }
        if (updated.expiresOn) {
          lifespanTimer.update(updated.expiresOn);
        }
        const feedback = keepAliveBtn.querySelector('.keep-alive-feedback');
        if (feedback) {
          feedback.textContent = hasExpiration && presentation.selected ? '+24h' : '';
          if (hasExpiration && presentation.selected) {
            setTimeout(() => { feedback.textContent = ''; }, 1200);
          }
        }
      } catch (err) {
        post.liked = wasLiked;
        showToast(err.message || 'Could not update like.', { variant: 'error' });
      }
    });
  }

  // Wire bookmark toggle with optimistic state and rollback on failure
  const bookmarkBtn = item.querySelector('.post-bookmark-btn');
  if (bookmarkBtn && typeof ctx.onBookmark === 'function') {
    bookmarkBtn.addEventListener('click', async () => {
      if (!ctx.isLoggedIn()) { window.location.href = loginRedirectUrl(); return; }
      const previous = bookmarkBtn.getAttribute('aria-pressed') === 'true';
      const next = !previous;
      const applyBookmarkUi = (saved) => {
        bookmarkBtn.setAttribute('aria-pressed', String(saved));
        bookmarkBtn.setAttribute('aria-label', saved ? 'Remove bookmark' : 'Bookmark post');
        bookmarkBtn.setAttribute('title', saved ? 'Saved' : 'Save');
        bookmarkBtn.classList.toggle('is-bookmarked', saved);
        const icon = bookmarkBtn.querySelector('.post-action-icon');
        if (icon) {
          icon.setAttribute('fill', saved ? 'currentColor' : 'none');
        }
      };
      bookmarkBtn.disabled = true;
      applyBookmarkUi(next);
      try {
        await ctx.onBookmark(post.id, previous);
        post.bookmarked = next;
        if (typeof ctx.onBookmarkChange === 'function') {
          ctx.onBookmarkChange(post.id, next);
        }
      } catch (err) {
        applyBookmarkUi(previous);
        showToast(err.message || 'Could not update bookmark.', { variant: 'error' });
      } finally {
        bookmarkBtn.disabled = false;
      }
    });
  }

  // Wire reply inline composer
  const replyBtn = item.querySelector('.post-reply-btn');
  const replyBox = item.querySelector('.reply-composer');
  const replyText = item.querySelector('.reply-text');
  const replySubmit = item.querySelector('.reply-submit');
  const replyCancel = item.querySelector('.reply-cancel');
  if (replyBtn && replyBox && replyText && replySubmit && replyCancel) {
    replyBtn.addEventListener('click', () => {
      if (!ctx.isLoggedIn()) { window.location.href = loginRedirectUrl(); return; }
      if (typeof ctx.onReplyTrigger === 'function') {
        ctx.onReplyTrigger(post);
        return;
      }
      replyBox.classList.toggle('d-none');
      if (!replyBox.classList.contains('d-none')) {
        setTimeout(() => replyText.focus(), 0);
      }
    });
    replyCancel.addEventListener('click', () => {
      replyText.value = '';
      replyBox.classList.add('d-none');
    });
    replySubmit.addEventListener('click', async () => {
      if (!ctx.isLoggedIn()) { window.location.href = loginRedirectUrl(); return; }
      const text = (replyText.value || '').trim();
      if (!text) {
        return;
      }
      try {
        replySubmit.disabled = true;
        if (typeof ctx.onReply === 'function') {
          await ctx.onReply(post.id, text);
        } else {
          // Fallback: navigate to full post view
          window.location.href = `/p/${encodeURIComponent(post.id)}`;
          return;
        }
        replyText.value = '';
        replyBox.classList.add('d-none');
        // Increment reply count in action bar
        const rc = item.querySelector('.reply-count');
        if (rc) {
          const curr = parseInt(rc.textContent || '0', 10) || 0;
          rc.textContent = String(curr + 1);
        }
        // Append a minimal inline reply row
        const replies = item.querySelector('.replies');
        if (replies) {
          const who = ctx.currentUserName ? `@${sanitizeText(ctx.currentUserName)}` : 'You';
          const whenStr = ctx.formatWhen(new Date().toISOString());
          const row = document.createElement('div');
          row.className = 'inline-reply';
          row.innerHTML = `
            <div class="inline-reply-body">
                <div class="inline-reply-meta"><span>${who}</span> · ${whenStr}</div>
                <div class="post-body"></div>
            </div>`;
          const replyBody = row.querySelector('.post-body');
          if (replyBody) {
            appendTextWithMentionLinks(replyBody, text);
          }
          replies.appendChild(row);
          replies.classList.remove('d-none');
        }
        // Quick inline toast
        const toast = document.createElement('div');
        toast.className = 'feed-toast';
        toast.textContent = 'Reply posted';
        replyBox.parentElement?.insertBefore(toast, replyBox.nextSibling);
        setTimeout(() => toast.remove(), 2000);
      } catch (err) {
        showToast(err.message || 'Could not post reply.', { variant: 'error' });
      } finally {
        replySubmit.disabled = false;
      }
    });
  }

  // Wire menu toggle, share, report, edit, hide, and delete
  const menuBtn = item.querySelector('.post-menu-btn');
  const menu = item.querySelector('.post-menu');
  if (menuBtn && menu) {
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      menu.classList.toggle('d-none');
    });
    const reportBtn = item.querySelector('.post-report-btn');
    reportBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      menu.classList.add('d-none');
      window.location.href = `/report?postId=${encodeURIComponent(post.id)}`;
    });
    const shareBtn = item.querySelector('.post-share-btn');
    shareBtn?.addEventListener('click', async (e) => {
      e.stopPropagation();
      menu.classList.add('d-none');
      try {
        const outcome = await sharePost(post.id);
        if (outcome === 'copied') {
          shareBtn.textContent = 'Copied';
          setTimeout(() => { shareBtn.textContent = 'Share'; }, 1200);
        }
      } catch (error) {
        showToast(error.message || 'Could not share this post.', { variant: 'error' });
      }
    });
    const closeInlinePanels = () => {
      item.querySelector('.post-edit-form')?.remove();
      item.querySelector('.post-delete-confirm')?.remove();
      item.querySelector('.post-text-wrap')?.classList.remove('d-none');
      item.querySelector('.post-expand-btn')?.classList.remove('d-none');
    };
    const del = item.querySelector('.post-delete-btn');
    del?.addEventListener('click', (e) => {
      e.stopPropagation();
      menu.classList.add('d-none');
      if (item.querySelector('.post-delete-confirm')) {
        return;
      }
      closeInlinePanels();
      const bar = document.createElement('div');
      bar.className = 'post-delete-confirm';
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', 'Confirm post deletion');

      const promptLabel = document.createElement('span');
      promptLabel.className = 'post-delete-confirm-label';
      promptLabel.textContent = 'Delete this post?';

      const errorEl = document.createElement('span');
      errorEl.className = 'post-edit-error d-none';
      errorEl.setAttribute('role', 'alert');

      const btnGroup = document.createElement('div');
      btnGroup.className = 'd-flex gap-2';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-sm btn-outline-secondary post-delete-cancel';
      cancelBtn.textContent = 'Cancel';

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'btn btn-sm btn-outline-danger post-delete-confirm-btn';
      confirmBtn.textContent = 'Delete';

      cancelBtn.addEventListener('click', (evt) => {
        evt.stopPropagation();
        bar.remove();
      });
      confirmBtn.addEventListener('click', async (evt) => {
        evt.stopPropagation();
        errorEl.classList.add('d-none');
        confirmBtn.disabled = true;
        cancelBtn.disabled = true;
        try {
          await ctx.onDelete(post.id);
          item.remove();
        } catch (err) {
          errorEl.textContent = err?.message || 'Could not delete post.';
          errorEl.classList.remove('d-none');
          confirmBtn.disabled = false;
          cancelBtn.disabled = false;
        }
      });

      btnGroup.append(cancelBtn, confirmBtn);
      bar.append(promptLabel, errorEl, btnGroup);
      const actions = item.querySelector('.post-actions');
      actions?.parentElement?.insertBefore(bar, actions);
    });
    const edit = item.querySelector('.post-edit-btn');
    edit?.addEventListener('click', (e) => {
      e.stopPropagation();
      menu.classList.add('d-none');
      if (item.querySelector('.post-edit-form')) {
        return;
      }
      closeInlinePanels();
      const textWrap = item.querySelector('.post-text-wrap');
      const expandButton = item.querySelector('.post-expand-btn');
      textWrap?.classList.add('d-none');
      expandButton?.classList.add('d-none');

      const form = document.createElement('div');
      form.className = 'post-edit-form';

      const textarea = document.createElement('textarea');
      textarea.className = 'form-control post-edit-text';
      textarea.rows = 3;
      textarea.maxLength = 280;
      textarea.setAttribute('aria-label', 'Edit post text');
      textarea.value = post.text || '';

      const errorEl = document.createElement('p');
      errorEl.className = 'post-edit-error d-none';
      errorEl.setAttribute('role', 'alert');

      const footer = document.createElement('div');
      footer.className = 'post-edit-actions';

      const counter = document.createElement('small');
      counter.className = 'composer-count';
      counter.textContent = `${textarea.value.length} / 280`;

      const btnGroup = document.createElement('div');
      btnGroup.className = 'd-flex gap-2';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-sm btn-outline-secondary post-edit-cancel';
      cancelBtn.textContent = 'Cancel';

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn btn-sm btn-dark post-edit-save';
      saveBtn.textContent = 'Save';

      const closeEditor = () => {
        form.remove();
        textWrap?.classList.remove('d-none');
        expandButton?.classList.remove('d-none');
      };

      const saveEdit = async () => {
        if (saveBtn.disabled) {
          return;
        }
        const nextText = textarea.value.trim();
        if (!nextText) {
          errorEl.textContent = 'Post text cannot be empty.';
          errorEl.classList.remove('d-none');
          return;
        }
        if (nextText === (post.text || '')) {
          closeEditor();
          return;
        }
        errorEl.classList.add('d-none');
        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        edit.disabled = true;
        try {
          const updated = await ctx.onEdit(post.id, nextText);
          if (!updated || typeof updated.text !== 'string') {
            throw new Error('Could not update post.');
          }
          post.text = updated.text;
          post.editedOn = updated.editedOn ?? post.editedOn ?? new Date().toISOString();
          const bodyEl = item.querySelector('.post-text');
          if (bodyEl) {
            appendTextWithMentionLinks(bodyEl, post.text);
          }
          const chipsEl = item.querySelector('.post-chips');
          if (chipsEl) {
            chipsEl.innerHTML = postStatusChips(post, !!post.liked);
          }
          if (textWrap && post.text.length <= COLLAPSE_AT) {
            textWrap.classList.remove('is-collapsed');
            expandButton?.remove();
          }
          form.remove();
          textWrap?.classList.remove('d-none');
          if (post.text.length > COLLAPSE_AT) {
            expandButton?.classList.remove('d-none');
          }
        } catch (err) {
          errorEl.textContent = err?.message || 'Could not update post.';
          errorEl.classList.remove('d-none');
        } finally {
          saveBtn.disabled = false;
          cancelBtn.disabled = false;
          edit.disabled = false;
        }
      };

      textarea.addEventListener('input', () => {
        counter.textContent = `${textarea.value.length} / 280`;
      });
      textarea.addEventListener('keydown', (evt) => {
        if (evt.key === 'Escape') {
          evt.preventDefault();
          evt.stopPropagation();
          closeEditor();
        } else if ((evt.metaKey || evt.ctrlKey) && evt.key === 'Enter') {
          evt.preventDefault();
          void saveEdit();
        }
      });
      cancelBtn.addEventListener('click', (evt) => {
        evt.stopPropagation();
        closeEditor();
      });
      saveBtn.addEventListener('click', (evt) => {
        evt.stopPropagation();
        void saveEdit();
      });

      btnGroup.append(cancelBtn, saveBtn);
      footer.append(counter, btnGroup);
      form.append(textarea, errorEl, footer);
      textWrap?.parentElement?.insertBefore(form, textWrap.nextSibling);
      setTimeout(() => textarea.focus(), 0);
    });
    const hideThreadBtn = item.querySelector('.post-hide-thread-btn');
    hideThreadBtn?.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (typeof ctx.onHideThread !== 'function') {
        return;
      }
      menu.classList.add('d-none');
      try {
        hideThreadBtn.disabled = true;
        await ctx.onHideThread(post.id);
        item.remove();
      } catch (err) {
        hideThreadBtn.disabled = false;
        showToast(err.message || 'Could not hide thread.', { variant: 'error' });
      }
    });
  }

  // Fill parent context
  const fetchContext = ctx.fetchParent || ctx.fetchRoot;
  if (post.level && post.level > 0 && post.parentId && fetchContext && !ctx.suppressParentContext) {
    const ctxEl = item.querySelector(`[data-parent="${post.parentId}"]`);
    const handleEl = item.querySelector(`[data-parent-handle="${post.parentId}"]`);
    if (ctxEl) {
      (async () => {
        try {
          const parent = await fetchContext(post.parentId);
          const parentHandle = parent.username ? `@${sanitizeText(parent.username)}` : '@user';
          if (handleEl) {
            handleEl.textContent = parentHandle;
            handleEl.setAttribute('href', `/u/${encodeURIComponent(parent.username || '')}`);
          }
          appendTextWithMentionLinks(ctxEl, parent.text || '');
        } catch (e) {
          ctxEl.textContent = 'Context unavailable';
        }
      })();
    }
  }

  return item;
}

function ensurePostMenuEscapeHandler() {
  if (postMenuEscapeHandlerInitialized || typeof document === 'undefined') {
    return;
  }
  postMenuEscapeHandlerInitialized = true;
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') {
      return;
    }
    document.querySelectorAll('.post-menu').forEach(menu => menu.classList.add('d-none'));
  });
}
