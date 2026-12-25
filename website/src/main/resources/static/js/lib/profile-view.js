/**
 * Pure presentation helpers for member and public profile pages.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Format an ISO timestamp as "Mon YYYY", or empty string when missing/invalid. */
export function formatJoinedDate(isoString) {
  if (!isoString) {
    return '';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** Validate and normalize a user website URL to http/https with no userinfo. */
export function normalizeSafeWebsiteUrl(raw) {
  const value = String(raw ?? '').trim();
  if (!value) {
    return null;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || parsed.username || parsed.password) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Format a safe URL into a compact display label (hostname + trimmed path). */
export function formatWebsiteLabel(url) {
  const safe = normalizeSafeWebsiteUrl(url);
  if (!safe) {
    return '';
  }
  const parsed = new URL(safe);
  const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  const label = `${parsed.hostname}${path}`;
  return label.length > 42 ? `${label.slice(0, 41)}…` : label;
}

/** Filter a list of feed items for either the "posts" or "replies" profile tab. */
export function filterProfilePosts(posts, tab = 'posts') {
  const items = Array.isArray(posts) ? posts : [];
  if (tab === 'replies') {
    return items.filter(post => Boolean(post?.parentId) || Number(post?.level || 0) > 0);
  }
  if (tab === 'posts') {
    return items.filter(post => !post?.parentId && Number(post?.level || 0) === 0);
  }
  return items;
}

/** Derive 1-2 uppercase avatar initials from account detail or username. */
export function profileInitials(detail) {
  const fullName = [detail?.firstName, detail?.lastName].filter(Boolean).join(' ').trim();
  const source = fullName || String(detail?.username || '').trim();
  if (!source) {
    return '?';
  }
  return source
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() || '')
    .join('') || '?';
}
