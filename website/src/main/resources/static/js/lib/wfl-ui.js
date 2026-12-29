import { sanitize } from './util.js';

const NAV_ITEMS = Object.freeze([
  { key: 'picks', href: '/wfl', label: 'Picks' },
  { key: 'top-liked', href: '/wfl/top-liked', label: 'Top 10 Liked' },
  { key: 'favorites', href: '/wfl/favorites', label: 'Favorites' },
]);

const EARTH_RADIUS_MILES = 3958.7613;

export const QUICK_RADIUS_OPTIONS = Object.freeze([1, 3, 5, 10]);
export const ALLOWED_RADIUS_OPTIONS = Object.freeze([1, 3, 5, 10, 15, 20]);
export const DEFAULT_RADIUS_MILES = 15;
export const PRICE_TIERS = Object.freeze(['$', '$$', '$$$']);
export const VETO_STORAGE_KEY = 'cbellWflVetoedIds:v1';

/** Returns cleared quick filters while preserving a valid preferred radius. */
export function resetQuickFilterState(
  preferredRadiusMiles = DEFAULT_RADIUS_MILES,
  allowedRadii = ALLOWED_RADIUS_OPTIONS,
) {
  const parsedRadius = Number.parseInt(String(preferredRadiusMiles ?? DEFAULT_RADIUS_MILES), 10);
  const restoredRadiusMiles = Array.isArray(allowedRadii) && allowedRadii.includes(parsedRadius)
    ? parsedRadius
    : DEFAULT_RADIUS_MILES;
  return Object.freeze({
    quickCuisine: '',
    quickPriceTier: '',
    selectedRadiusMiles: restoredRadiusMiles,
  });
}

export function wflSecondaryNavigation(active = 'picks') {
  return `
    <nav class="wfl-secondary-nav" aria-label="What's For Lunch navigation">
      ${NAV_ITEMS.map((item) => `
        <a class="${active === item.key ? 'active' : ''}" href="${item.href}">${item.label}</a>
      `).join('')}
    </nav>
  `;
}

export function restaurantAddressLine(address = {}, includeStreet2 = false) {
  return [
    address.street1,
    includeStreet2 ? address.street2 : null,
    address.city,
    address.state,
    address.postalCode,
  ].filter(Boolean).join(', ');
}

export function formatCuisine(value) {
  return String(value || '')
    .split(/([;,/|])/)
    .map(part => /^[;,/|]$/.test(part) ? `${part} ` : part
      .trim()
      .replace(/[_-]+/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join(' '))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

export function voteSummary(restaurant = {}) {
  const upVotes = Number.parseInt(String(restaurant.upVotes ?? 0), 10) || 0;
  const downVotes = Number.parseInt(String(restaurant.downVotes ?? 0), 10) || 0;
  const voteCount = Number.parseInt(String(restaurant.voteCount ?? 0), 10) || 0;
  const myVote = ['UP', 'DOWN'].includes(restaurant.myVote) ? restaurant.myVote : null;
  const approvalPercentage = voteCount > 0 ? Math.round(upVotes * 100 / voteCount) : null;
  return Object.freeze({
    upVotes,
    downVotes,
    voteCount,
    myVote,
    approvalPercentage,
    overall: voteCount > 0
      ? `${approvalPercentage}% liked · ${upVotes} up · ${downVotes} down`
      : 'No votes yet',
  });
}

function isFiniteCoordinate(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Great-circle distance in miles between two coordinate pairs, or null if either is incomplete. */
export function distanceMilesBetween(origin, destination) {
  if (!isFiniteCoordinate(origin?.latitude)
    || !isFiniteCoordinate(origin?.longitude)
    || !isFiniteCoordinate(destination?.latitude)
    || !isFiniteCoordinate(destination?.longitude)) {
    return null;
  }
  const toRadians = (degrees) => degrees * (Math.PI / 180);
  const deltaLat = toRadians(destination.latitude - origin.latitude);
  const deltaLon = toRadians(destination.longitude - origin.longitude);
  const lat1 = toRadians(origin.latitude);
  const lat2 = toRadians(destination.latitude);
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_MILES * c;
}

/** Splits a raw cuisine field into normalized token strings matching backend delimiter rules. */
export function cuisineTokens(rawCuisine) {
  if (!rawCuisine) {
    return [];
  }
  return Array.from(new Set(String(rawCuisine)
    .split(/[;,/|]+/)
    .map((part) => part.trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').toLowerCase())
    .filter(Boolean)));
}

/** Derives unique sorted cuisine chips from the unfiltered list of available restaurants. */
export function extractCuisineChips(restaurants) {
  const byValue = new Map();
  for (const restaurant of (Array.isArray(restaurants) ? restaurants : [])) {
    for (const token of cuisineTokens(restaurant?.cuisine)) {
      if (!byValue.has(token)) {
        byValue.set(token, formatCuisine(token));
      }
    }
  }
  return Array.from(byValue.entries())
    .sort((left, right) => left[1].localeCompare(right[1]))
    .map(([value, label]) => Object.freeze({ value, label }));
}

/** Normalizes optional price metadata (priceTier, priceLevel, or price) to $, $$, $$$, or null. */
export function normalizePriceTier(restaurant) {
  const raw = restaurant?.priceTier ?? restaurant?.priceLevel ?? restaurant?.price;
  if (raw === null || raw === undefined || raw === '') {
    return null;
  }
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 3) {
    return '$'.repeat(raw);
  }
  const text = String(raw).trim();
  if (PRICE_TIERS.includes(text)) {
    return text;
  }
  const numeric = Number.parseInt(text, 10);
  if (/^[1-3]$/.test(text) && numeric >= 1 && numeric <= 3) {
    return '$'.repeat(numeric);
  }
  return null;
}

/** Returns true when at least one restaurant in the list provides price-tier metadata. */
export function hasAnyPriceTier(restaurants) {
  return (Array.isArray(restaurants) ? restaurants : [])
    .some((restaurant) => normalizePriceTier(restaurant) !== null);
}

/** Determines whether vetoing is local-solo, host-shared, or disabled (archived/non-host). */
export function resolveVetoMode(activeSession) {
  if (!activeSession) {
    return 'solo';
  }
  if (activeSession.active !== false && activeSession.canChangeRestaurants === true) {
    return 'host';
  }
  return 'disabled';
}

/** Filters picks without silently dropping items that lack optional fields when filters are Any. */
export function filterRestaurants(restaurants, {
  cuisine = '',
  priceTier = '',
  maxDistanceMiles = null,
  origin = null,
  vetoedIds = [],
  applyClientFilters = true,
} = {}) {
  const items = Array.isArray(restaurants) ? restaurants : [];
  if (!applyClientFilters) {
    return items.slice();
  }
  const vetoSet = new Set(Array.from(vetoedIds || []).map(String).filter(Boolean));
  const targetCuisine = String(cuisine || '').trim().toLowerCase();
  const targetPrice = PRICE_TIERS.includes(priceTier) ? priceTier : '';
  const hasOrigin = isFiniteCoordinate(origin?.latitude) && isFiniteCoordinate(origin?.longitude);
  const limitMiles = typeof maxDistanceMiles === 'number' && Number.isFinite(maxDistanceMiles) && maxDistanceMiles > 0
    ? maxDistanceMiles
    : null;

  return items.filter((restaurant) => {
    const id = String(restaurant?.id || '');
    if (id && vetoSet.has(id)) {
      return false;
    }
    if (targetCuisine && !cuisineTokens(restaurant?.cuisine).includes(targetCuisine)) {
      return false;
    }
    if (targetPrice && normalizePriceTier(restaurant) !== targetPrice) {
      return false;
    }
    if (limitMiles !== null && hasOrigin) {
      const miles = distanceMilesBetween(origin, restaurant?.address);
      if (miles !== null && miles > limitMiles) {
        return false;
      }
    }
    return true;
  });
}

function defaultSessionStorage() {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** Reads unique vetoed restaurant IDs from sessionStorage, returning [] on missing or corrupt state. */
export function readVetoedIds(storage = defaultSessionStorage()) {
  if (!storage || typeof storage.getItem !== 'function') {
    return [];
  }
  try {
    const parsed = JSON.parse(storage.getItem(VETO_STORAGE_KEY) || '[]');
    if (!Array.isArray(parsed)) {
      return [];
    }
    return Array.from(new Set(parsed.map((id) => String(id ?? '').trim()).filter(Boolean)));
  } catch {
    return [];
  }
}

/** Writes unique vetoed restaurant IDs to sessionStorage without throwing on quota/security errors. */
export function writeVetoedIds(ids, storage = defaultSessionStorage()) {
  const normalized = Array.from(new Set((Array.isArray(ids) ? ids : [])
    .map((id) => String(id ?? '').trim())
    .filter(Boolean)));
  if (!storage || typeof storage.setItem !== 'function') {
    return normalized;
  }
  try {
    storage.setItem(VETO_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore sessionStorage quota or privacy-mode restrictions.
  }
  return normalized;
}

export function addVetoedId(id, storage = defaultSessionStorage()) {
  const normalizedId = String(id ?? '').trim();
  const current = readVetoedIds(storage);
  if (!normalizedId || current.includes(normalizedId)) {
    return current;
  }
  return writeVetoedIds([...current, normalizedId], storage);
}

export function clearVetoedIds(storage = defaultSessionStorage()) {
  if (storage && typeof storage.removeItem === 'function') {
    try {
      storage.removeItem(VETO_STORAGE_KEY);
    } catch {
      // Ignore storage removal errors.
    }
  }
  return [];
}

export function formatVetoCount(count) {
  const safeCount = Number.isInteger(count) && count > 0 ? count : 0;
  return `${safeCount} vetoed`;
}

/** Renders the calm session-scoped veto summary and one-click reset control. */
export function vetoBarMarkup(vetoedCount, { statusMessage = '' } = {}) {
  if (vetoedCount <= 0 && !statusMessage) {
    return '';
  }
  const countLabel = vetoedCount > 0
    ? `<span class="lunch-veto-count" aria-live="polite">${sanitize(formatVetoCount(vetoedCount))}</span>`
    : '';
  const resetButton = vetoedCount > 0
    ? '<button type="button" class="btn btn-outline-secondary btn-sm lunch-veto-reset">Reset vetoes</button>'
    : '';
  const note = statusMessage
    ? `<span class="lunch-veto-note" aria-live="polite">${sanitize(statusMessage)}</span>`
    : '';
  return `<div class="lunch-veto-bar">${countLabel}${resetButton}${note}</div>`;
}

/** Renders the quick decision filter bar above the picks without altering saved preferences. */
export function quickFilterBarMarkup({
  restaurants = [],
  selectedRadiusMiles = 15,
  quickCuisine = '',
  quickPriceTier = '',
  enabled = true,
} = {}) {
  if (!enabled) {
    return '';
  }
  const chips = extractCuisineChips(restaurants);
  const priceAvailable = hasAnyPriceTier(restaurants);
  const radiusButtons = QUICK_RADIUS_OPTIONS.map((miles) => {
    const active = selectedRadiusMiles === miles;
    return `<button type="button" class="lunch-chip${active ? ' active' : ''}" data-quick-radius="${miles}" aria-pressed="${active}">${miles} mi</button>`;
  }).join('');
  const cuisineButtons = [
    `<button type="button" class="lunch-chip${!quickCuisine ? ' active' : ''}" data-quick-cuisine="" aria-pressed="${!quickCuisine}">Any</button>`,
    ...chips.map((chip) => {
      const active = quickCuisine === chip.value;
      return `<button type="button" class="lunch-chip${active ? ' active' : ''}" data-quick-cuisine="${sanitize(chip.value)}" aria-pressed="${active}">${sanitize(chip.label)}</button>`;
    }),
  ].join('');
  const priceButtons = [
    `<button type="button" class="lunch-chip${!quickPriceTier ? ' active' : ''}" data-quick-price="" aria-pressed="${!quickPriceTier}">Any</button>`,
    ...PRICE_TIERS.map((tier) => {
      const active = quickPriceTier === tier;
      const disabledAttr = !priceAvailable && !active ? ' disabled title="Price tier data is unavailable for these picks"' : '';
      return `<button type="button" class="lunch-chip${active ? ' active' : ''}" data-quick-price="${sanitize(tier)}" aria-pressed="${active}"${disabledAttr}>${sanitize(tier)}</button>`;
    }),
  ].join('');
  const priceHint = priceAvailable
    ? ''
    : '<span class="lunch-quick-hint">Price unavailable for current picks</span>';

  return `
    <section class="lunch-quick-filters" aria-label="Quick decision filters">
      <div class="lunch-quick-group" role="group" aria-label="Distance filter">
        <span class="lunch-quick-label">Distance</span>
        <div class="lunch-chip-row">${radiusButtons}</div>
      </div>
      <div class="lunch-quick-group" role="group" aria-label="Cuisine filter">
        <span class="lunch-quick-label">Cuisine</span>
        <div class="lunch-chip-row">${cuisineButtons}</div>
      </div>
      <div class="lunch-quick-group" role="group" aria-label="Price tier filter">
        <span class="lunch-quick-label">Price</span>
        <div class="lunch-chip-row">${priceButtons}${priceHint}</div>
      </div>
    </section>
  `;
}
