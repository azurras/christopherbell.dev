import { API } from './lib/api.js';
import { authHeaders, fetchJson, getAuthClaims, linkMentions, loginRedirectUrl, sanitize } from './lib/util.js';
import pubsub from './components/pubsub.js';
import { appendSafeHttpLink } from './lib/safe-http-link.js';
import { createRestaurantVoteMutation } from './lib/restaurant-vote-mutation.js';
import {
  clearAnonymousWflSession,
  readAnonymousWflSession,
  writeAnonymousWflSession,
} from './lib/wfl-anonymous-session.js';
import { wflFreshnessMarkup } from './lib/wfl-freshness.js';
import {
  addVetoedId,
  clearVetoedIds,
  distanceMilesBetween,
  extractCuisineChips,
  filterRestaurants,
  formatCuisine,
  hasAnyPriceTier,
  quickFilterBarMarkup,
  readVetoedIds,
  resetQuickFilterState,
  resolveVetoMode,
  restaurantAddressLine,
  vetoBarMarkup,
  voteSummary,
  wflSecondaryNavigation,
} from './lib/wfl-ui.js';

const mount = document.getElementById('whats-for-lunch');
const LOCATION_OPTIONS = {
  enableHighAccuracy: false,
  maximumAge: 5 * 60 * 1000,
  timeout: 10000,
};
const DEFAULT_RADIUS_MILES = 15;
const RADIUS_OPTIONS = [1, 3, 5, 10, 15, 20];
const MAX_VETO_RETRY_ATTEMPTS = 2;
const SESSION_POLL_INTERVAL_MS = 5000;
const MEMBER_SESSION_KEY_PREFIX = 'cbellWflMemberSession';
const CUISINE_FILTERS = [
  { label: 'Mexican', value: 'mexican' },
  { label: 'BBQ', value: 'barbecue' },
  { label: 'Pizza', value: 'pizza' },
  { label: 'Burgers', value: 'burger' },
  { label: 'Asian', value: 'asian' },
  { label: 'Chinese', value: 'chinese' },
  { label: 'Japanese', value: 'japanese' },
  { label: 'Thai', value: 'thai' },
  { label: 'Indian', value: 'indian' },
  { label: 'Mediterranean', value: 'mediterranean' },
  { label: 'Italian', value: 'italian' },
  { label: 'American', value: 'american' },
  { label: 'Coffee', value: 'coffee' },
  { label: 'Vegan', value: 'vegan' },
  { label: 'Vegetarian', value: 'vegetarian' },
  { label: 'Seafood', value: 'seafood' },
];
let isAdmin = false;
let isLoggedIn = false;
let currentLocation = null;
let currentZipCode = '';
let selectedCuisines = new Set();
let preferredRadiusMiles = DEFAULT_RADIUS_MILES;
let selectedRadiusMiles = DEFAULT_RADIUS_MILES;
let quickCuisine = '';
let quickPriceTier = '';
let vetoedIds = readVetoedIds();
let vetoStatusMessage = '';
let activeControlPanel = 'filters';
let currentPicks = [];
let activeSession = null;
let sessionPollId = null;
let sessionPollInFlight = false;
let dataFreshness = null;

function memberSessionKey() {
  const claims = getAuthClaims();
  const subject = String(claims?.sub || 'anonymous');
  return `${MEMBER_SESSION_KEY_PREFIX}:${subject}`;
}

function getStoredMemberSessionId() {
  return localStorage.getItem(memberSessionKey()) || '';
}

function storeMemberSessionId(sessionId) {
  if (sessionId) {
    localStorage.setItem(memberSessionKey(), sessionId);
  }
}

function clearStoredMemberSession() {
  localStorage.removeItem(memberSessionKey());
}

function storeAnonymousSession(restaurants) {
  writeAnonymousWflSession(restaurants, currentZipCode);
}

function clearStoredAnonymousSession() {
  clearAnonymousWflSession();
}

function hasCoordinate(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeZipCode(value) {
  const zipCode = String(value || '').trim();
  if (/^\d{5}$/.test(zipCode)) {
    return zipCode;
  }
  if (/^\d{5}-\d{4}$/.test(zipCode)) {
    return zipCode.slice(0, 5);
  }
  return '';
}

function locationControlsMarkup() {
  return `
    <div class="lunch-location-controls">
      <form class="lunch-zip-form">
        <label class="visually-hidden" for="lunch-zip-code">ZIP code</label>
        <input id="lunch-zip-code" class="form-control form-control-sm lunch-zip-input" inputmode="numeric" autocomplete="postal-code" placeholder="ZIP code" value="${sanitize(currentZipCode)}">
        <button type="submit" class="btn btn-outline-primary btn-sm">Use ZIP</button>
      </form>
      <button type="button" class="btn btn-outline-secondary btn-sm lunch-location-request">Use my location</button>
    </div>
  `;
}

function locationPanelMarkup() {
  const currentOrigin = currentZipCode
    ? `Using ZIP ${currentZipCode}.`
    : currentLocation
      ? 'Using your browser location.'
      : 'Enter a ZIP code or use browser location.';
  return `
    <section class="lunch-control-panel" aria-label="Lunch location">
      <div class="lunch-control-heading">
        <h2>Location</h2>
        <p>${sanitize(currentOrigin)}</p>
      </div>
      ${locationControlsMarkup()}
    </section>
  `;
}

function directionsUrl(restaurant) {
  if (!restaurant) {
    return '';
  }

  const params = new URLSearchParams({ api: '1', travelmode: 'driving' });
  if (currentLocation) {
    params.set('origin', `${currentLocation.latitude},${currentLocation.longitude}`);
  }
  const address = restaurant.address || {};
  if (hasCoordinate(address.latitude) && hasCoordinate(address.longitude)) {
    params.set('destination', `${address.latitude},${address.longitude}`);
  } else {
    const destination = [restaurant.name, restaurantAddressLine(address)]
      .filter(Boolean)
      .join(', ');
    if (!destination) {
      return '';
    }
    params.set('destination', destination);
  }

  return `https://www.google.com/maps/dir/?${params}`;
}

function restaurantCard(restaurant, index) {
  const id = restaurant.id || '';
  const restaurantHref = id ? `/wfl/restaurants/${encodeURIComponent(id)}` : '';
  const address = restaurantAddressLine(restaurant.address);
  const directions = directionsUrl(restaurant);
  const sessionVoters = activeSession?.votesByRestaurant?.[id] || [];
  const myVote = activeSession?.myVoteRestaurantId === id;
  const cuisine = restaurant.cuisine
    ? `<span class="lunch-cuisine">${sanitize(formatCuisine(restaurant.cuisine))}</span>`
    : '';
  const milesAway = distanceMilesBetween(currentLocation, restaurant.address);
  const distanceLabel = milesAway !== null
    ? `<span class="lunch-distance">${milesAway < 10 ? milesAway.toFixed(1) : Math.round(milesAway)} mi away</span>`
    : '';
  const vetoMode = resolveVetoMode(activeSession);
  const vetoButton = id && vetoMode !== 'disabled'
    ? `<button type="button" class="btn btn-outline-secondary btn-sm lunch-veto-button" data-restaurant-id="${sanitize(id)}">Veto / Spin again</button>`
    : '';
  const favoriteButton = isLoggedIn && id
    ? `<button type="button" class="btn ${restaurant.myFavorite ? 'btn-success' : 'btn-outline-success'} btn-sm lunch-favorite-toggle" data-restaurant-id="${sanitize(id)}" aria-pressed="${restaurant.myFavorite ? 'true' : 'false'}">
        <span aria-hidden="true">&hearts;</span> ${restaurant.myFavorite ? 'Favorited' : 'Favorite'}
      </button>`
    : '';
  const { myVote: restaurantVote, overall } = voteSummary(restaurant);
  const voteControls = isLoggedIn && id ? `<div class="lunch-vote-control" role="group"
    aria-label="Vote on ${sanitize(restaurant.name || 'restaurant')}">
  <button type="button" class="lunch-vote-button" data-restaurant-id="${sanitize(id)}"
    data-vote="UP" aria-label="Thumbs up" aria-pressed="${restaurantVote === 'UP'}">👍</button>
  <button type="button" class="lunch-vote-button" data-restaurant-id="${sanitize(id)}"
    data-vote="DOWN" aria-label="Thumbs down" aria-pressed="${restaurantVote === 'DOWN'}">👎</button>
</div>` : '';
  const voteSummaryMarkup = `<p class="lunch-vote-summary">${overall}</p>`;
  const website = restaurant.website
    ? `<span class="lunch-website-link" data-restaurant-index="${index}"></span>`
    : '';
  const phone = restaurant.phoneNumber
    ? `<a class="btn btn-outline-secondary btn-sm" href="tel:${sanitize(restaurant.phoneNumber)}">${sanitize(restaurant.phoneNumber)}</a>`
    : '';
  const directionsButton = directions
    ? `<a class="btn btn-primary btn-sm" href="${sanitize(directions)}" target="_blank" rel="noopener">Directions</a>`
    : '';
  const deleteButton = isAdmin && id
    ? `<button type="button" class="btn btn-outline-danger btn-sm lunch-pick-delete" data-restaurant-id="${sanitize(id)}">Delete</button>`
    : '';
  const voteButton = activeSession && id
    ? `<button type="button" class="btn ${myVote ? 'btn-success' : 'btn-outline-success'} btn-sm lunch-session-vote" data-restaurant-id="${sanitize(id)}" ${activeSession.active === false ? 'disabled' : ''}>${myVote ? 'Voted' : 'Vote'}</button>`
    : '';
  const voterText = activeSession
    ? `<p class="lunch-session-voters">${sessionVoters.length > 0
        ? `Votes: ${linkMentions(sessionVoters.map((username) => `@${username}`).join(', '))}`
        : 'No votes yet'}</p>`
    : '';

  return `
    <article class="lunch-pick" ${restaurantHref ? `data-restaurant-href="${sanitize(restaurantHref)}"` : ''}>
      <div class="lunch-pick-body">
        <div class="lunch-pick-header">
          <h2>${restaurantHref
            ? `<a href="${sanitize(restaurantHref)}">${sanitize(restaurant.name || 'Lunch spot')}</a>`
            : sanitize(restaurant.name || 'Lunch spot')}</h2>
          ${deleteButton}
        </div>
        <div class="lunch-pick-meta">${cuisine}${distanceLabel}</div>
        ${address ? `<p>${sanitize(address)}</p>` : ''}
        ${voteSummaryMarkup}
        ${voteControls}
        ${voterText}
        <div class="lunch-pick-actions">${favoriteButton}${voteButton}${vetoButton}${directionsButton}${website}${phone}</div>
      </div>
    </article>
  `;
}

function attachRestaurantWebsiteLinks(restaurants) {
  (Array.isArray(restaurants) ? restaurants : []).forEach((restaurant, index) => {
    const container = mount?.querySelector(`[data-restaurant-index="${index}"]`);
    appendSafeHttpLink(container, restaurant?.website, {
      className: 'btn btn-outline-primary btn-sm',
      label: 'Website',
    });
  });
}

function sessionMarkup() {
  if (!isLoggedIn) {
    const loginHref = loginRedirectUrl();
    return `
      <section class="lunch-session-panel" aria-label="Shared lunch session">
        <div>
          <h2>Vote with friends</h2>
          <p>Sign in to invite other members and vote on the same three lunch picks.</p>
        </div>
        <a class="btn btn-outline-primary btn-sm" href="${sanitize(loginHref)}">Sign in</a>
      </section>
    `;
  }

  if (activeSession) {
    const shareUrl = `${window.location.origin}/wfl?session=${encodeURIComponent(activeSession.id)}`;
    const participants = Array.isArray(activeSession.participantUsernames)
      ? activeSession.participantUsernames.map((username) => `@${username}`).join(', ')
      : '';
    const stateText = activeSession.active === false
      ? 'This session is archived. Its picks and votes are read-only until automatic deletion.'
      : `${linkMentions(participants || 'Session members')} can vote on these same three picks.`;
    return `
      <section class="lunch-session-panel" aria-label="Shared lunch session">
        <div>
          <h2>${activeSession.active === false ? 'Archived lunch session' : 'Shared lunch session'}</h2>
          <p>${stateText}</p>
          <input class="form-control form-control-sm lunch-session-link" value="${sanitize(shareUrl)}" readonly aria-label="Session link">
        </div>
        <button type="button" class="btn btn-outline-primary btn-sm lunch-session-copy">Copy link</button>
        <p class="lunch-session-status" aria-live="polite"></p>
      </section>
    `;
  }

  return `
    <section class="lunch-session-panel" aria-label="Start shared lunch session">
      <div>
        <h2>Vote with friends</h2>
        <p>Start a shareable session link for these three picks.</p>
      </div>
      <div class="lunch-session-tools">
        <p>Invite members by username, or share the link after starting.</p>
        <input class="form-control form-control-sm lunch-session-invitees" placeholder="username, anotheruser" aria-label="Invite usernames">
        <div class="lunch-session-actions">
          <button type="button" class="btn btn-primary btn-sm lunch-session-create" ${currentPicks.length === 3 ? '' : 'disabled'}>Create share link</button>
        </div>
        <p class="lunch-session-status" aria-live="polite"></p>
      </div>
    </section>
  `;
}

function filtersMarkup() {
  const saveButton = isLoggedIn
    ? '<button type="button" class="btn btn-outline-primary btn-sm lunch-filter-save">Save filters</button>'
    : `<a class="btn btn-outline-secondary btn-sm" href="${sanitize(loginRedirectUrl())}">Sign in to save</a>`;
  return `
    <section class="lunch-filters lunch-control-panel" aria-label="Food type filters">
      <div class="lunch-control-heading">
        <h2>Filters</h2>
        <p>Choose distance and food types.</p>
      </div>
      <label class="lunch-radius-control">
        <span>Distance</span>
        <select class="form-select form-select-sm lunch-radius-select" aria-label="Search radius">
          ${RADIUS_OPTIONS.map((radius) => `
            <option value="${radius}" ${preferredRadiusMiles === radius ? 'selected' : ''}>${radius} mile${radius === 1 ? '' : 's'}</option>
          `).join('')}
        </select>
      </label>
      <div class="lunch-filter-options">
        ${CUISINE_FILTERS.map((filter) => `
          <label class="lunch-filter">
            <input type="checkbox" value="${sanitize(filter.value)}" ${selectedCuisines.has(filter.value) ? 'checked' : ''}>
            <span>${sanitize(filter.label)}</span>
          </label>
        `).join('')}
      </div>
      <div class="lunch-filter-actions">
        <button type="button" class="btn btn-primary btn-sm lunch-location-refresh">Apply filters</button>
        <button type="button" class="btn btn-outline-secondary btn-sm lunch-filter-clear">Clear</button>
        ${saveButton}
      </div>
      <p class="lunch-filter-status" aria-live="polite"></p>
    </section>
  `;
}

function controlPanelLabel(key) {
  if (key === 'filters') {
    const count = selectedCuisines.size + (preferredRadiusMiles !== DEFAULT_RADIUS_MILES ? 1 : 0);
    return `Filters${count > 0 ? ` (${count})` : ''}`;
  }
  if (key === 'location') {
    return currentZipCode ? `Location: ${currentZipCode}` : 'Location';
  }
  return 'Lunch with Friends';
}

function controlTabMarkup(key) {
  const active = activeControlPanel === key;
  return `
    <button type="button" class="lunch-tool-tab ${active ? 'active' : ''}" data-panel="${key}" aria-selected="${active}">
      ${sanitize(controlPanelLabel(key))}
    </button>
  `;
}

function controlsMarkup() {
  const panels = {
    filters: filtersMarkup,
    location: locationPanelMarkup,
    session: sessionMarkup,
  };
  const panel = panels[activeControlPanel] || panels.filters;
  return `
    <section class="lunch-controls" aria-label="Lunch controls">
      <nav class="lunch-tools-nav" aria-label="Lunch tools">
        ${['filters', 'location', 'session'].map(controlTabMarkup).join('')}
      </nav>
      ${panel()}
    </section>
  `;
}

function renderControlsOnly() {
  const controls = mount.querySelector('.lunch-controls');
  if (controls) {
    controls.outerHTML = controlsMarkup();
  }
}

function selectedFilterLabel() {
  if (selectedCuisines.size === 0) {
    return '';
  }
  return ` Filtered by ${Array.from(selectedCuisines).join(', ')}.`;
}

function syncQuickFiltersToPicks(picks) {
  if (quickCuisine && !extractCuisineChips(picks).some((chip) => chip.value === quickCuisine)) {
    quickCuisine = '';
  }
  if (quickPriceTier && !hasAnyPriceTier(picks)) {
    quickPriceTier = '';
  }
}

function picksGridMarkup(visiblePicks, vetoMode) {
  if (visiblePicks.length > 0) {
    return `<div class="lunch-picks">${visiblePicks.map(restaurantCard).join('')}</div>`;
  }
  const allVetoed = vetoMode === 'solo'
    && currentPicks.length > 0
    && currentPicks.every((pick) => pick?.id && vetoedIds.includes(String(pick.id)));
  if (allVetoed) {
    return `
      <div class="lunch-empty lunch-veto-empty">
        <h2>You vetoed every pick in this draw.</h2>
        <p>Reset your session vetoes or spin for a fresh set.</p>
        <div class="lunch-empty-actions">
          <button type="button" class="btn btn-primary lunch-veto-reset">Reset vetoes</button>
          <button type="button" class="btn btn-outline-secondary lunch-location-refresh">Try 3 more</button>
        </div>
      </div>
    `;
  }
  return `
    <div class="lunch-empty lunch-filter-empty">
      <h2>No picks match these quick filters.</h2>
      <p>Choose Any cuisine or price tier, or widen the distance.</p>
      <div class="lunch-empty-actions">
        <button type="button" class="btn btn-outline-primary lunch-quick-reset">Show all picks</button>
      </div>
    </div>
  `;
}

function renderPicks(picks) {
  currentPicks = Array.isArray(picks) ? picks : [];
  vetoedIds = readVetoedIds();
  const vetoMode = resolveVetoMode(activeSession);
  const applyClientFilters = vetoMode === 'solo';
  if (applyClientFilters) {
    syncQuickFiltersToPicks(currentPicks);
  }
  const visiblePicks = filterRestaurants(currentPicks, {
    cuisine: quickCuisine,
    priceTier: quickPriceTier,
    maxDistanceMiles: currentLocation ? selectedRadiusMiles : null,
    origin: currentLocation,
    vetoedIds,
    applyClientFilters,
  });
  const suggestionLabel = visiblePicks.length === 1 ? 'suggestion' : 'suggestions';
  const toolbarText = activeSession
    ? `Showing ${visiblePicks.length} lunch ${suggestionLabel} in this session.`
    : `Showing ${visiblePicks.length} ${suggestionLabel} within ${selectedRadiusMiles} mile${selectedRadiusMiles === 1 ? '' : 's'}.${sanitize(selectedFilterLabel())}`;
  const vetoSummary = vetoMode !== 'disabled'
    ? vetoBarMarkup(vetoedIds.length, { statusMessage: vetoStatusMessage })
    : '';
  const quickFilters = quickFilterBarMarkup({
    restaurants: currentPicks,
    selectedRadiusMiles,
    quickCuisine,
    quickPriceTier,
    enabled: applyClientFilters,
  });
  mount.innerHTML = `
    ${wflSecondaryNavigation('picks')}
    ${wflFreshnessMarkup(dataFreshness)}
    <div class="lunch-toolbar">
      <div class="lunch-toolbar-copy">
        <p>${toolbarText}</p>
        <p class="lunch-weighting-note">Member approval influences the draw. Every eligible restaurant stays in the mix.</p>
        ${vetoSummary}
      </div>
      <button type="button" class="btn btn-primary lunch-location-refresh lunch-primary-refresh" ${!sessionRecoveryController.canRequestNearbyPicks() ? 'disabled title="Only the active session host can change the picks"' : ''}>Try 3 more</button>
    </div>
    ${quickFilters}
    ${controlsMarkup()}
    ${picksGridMarkup(visiblePicks, vetoMode)}
  `;
  attachRestaurantWebsiteLinks(visiblePicks);
}

function renderPicksLoading(message = 'Picking lunch...') {
  const loadingMarkup = `
    <div class="lunch-picks lunch-picks-loading" aria-live="polite" aria-busy="true">
      <div class="lunch-loading-state">
        <span class="lunch-loading-wheel" aria-hidden="true"></span>
        <p>${sanitize(message)}</p>
      </div>
    </div>
  `;
  const picksContainer = mount.querySelector('.lunch-picks');
  if (picksContainer) {
    picksContainer.outerHTML = loadingMarkup;
  } else if (mount) {
    mount.insertAdjacentHTML('beforeend', loadingMarkup);
  }
}

function renderEmpty() {
  mount.innerHTML = `
    ${wflSecondaryNavigation('picks')}
    ${wflFreshnessMarkup(dataFreshness)}
    <div class="lunch-empty">
      <h2>No nearby lunch picks</h2>
      <p>No restaurants matched within ${selectedRadiusMiles} mile${selectedRadiusMiles === 1 ? '' : 's'}.${sanitize(selectedFilterLabel())}</p>
      ${controlsMarkup()}
      <button type="button" class="btn btn-primary lunch-location-refresh lunch-primary-refresh">Try again</button>
    </div>
  `;
}

function renderLocationPrompt(message) {
  activeControlPanel = 'location';
  mount.innerHTML = `
    ${wflSecondaryNavigation('picks')}
    ${wflFreshnessMarkup(dataFreshness)}
    <div class="lunch-empty">
      <h2>Share your location</h2>
      <p>${sanitize(message || 'Use your browser location or enter a ZIP code to find nearby lunch spots.')}</p>
      ${controlsMarkup()}
    </div>
  `;
}

function renderError(error) {
  mount.innerHTML = `
    ${wflSecondaryNavigation('picks')}
    ${wflFreshnessMarkup(dataFreshness)}
    <div class="lunch-empty">
      <h2>Could not load lunch picks</h2>
      <p>${sanitize(error.message || 'Please try again later.')}</p>
      ${filtersMarkup()}
      <button type="button" class="btn btn-outline-primary lunch-location-refresh">Try again</button>
    </div>
  `;
}

function sessionRedirectPath(sessionId) {
  return `/wfl?session=${encodeURIComponent(sessionId)}`;
}

function authLink(path, sessionId) {
  return path === '/login'
    ? loginRedirectUrl(sessionRedirectPath(sessionId))
    : `${path}?redirect=${encodeURIComponent(sessionRedirectPath(sessionId))}`;
}

function renderSessionAuthPrompt(sessionId) {
  mount.innerHTML = `
    ${wflSecondaryNavigation('picks')}
    <div class="lunch-empty">
      <h2>Join this lunch session</h2>
      <p>Log in or create an account to join the shared picks and vote.</p>
      <div class="lunch-pick-actions">
        <a class="btn btn-primary" href="${sanitize(authLink('/login', sessionId))}">Log in</a>
        <a class="btn btn-outline-primary" href="${sanitize(authLink('/signup', sessionId))}">Create account</a>
      </div>
    </div>
  `;
}

function getCurrentLocation() {
  if (!navigator.geolocation) {
    return Promise.reject(new Error('This browser does not support location lookup.'));
  }

  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      }),
      () => reject(new Error('Location permission is needed to find nearby lunch spots.')),
      LOCATION_OPTIONS,
    );
  });
}

async function loadAdminState() {
  const claims = getAuthClaims();
  isLoggedIn = !!claims?.sub;
  const role = String(claims?.role || '');
  if (role) {
    localStorage.setItem('cbellRole', role);
  } else {
    localStorage.removeItem('cbellRole');
  }
  return role === 'ADMIN';
}

async function loadPreferences() {
  if (!isLoggedIn) {
    return;
  }

  try {
    const preferences = await fetchJson(API.whatsForLunch.preferences, {
      headers: authHeaders(),
    });
    selectedCuisines = new Set(Array.isArray(preferences?.cuisines) ? preferences.cuisines : []);
    preferredRadiusMiles = normalizeRadius(preferences?.radiusMiles);
    selectedRadiusMiles = preferredRadiusMiles;
  } catch {
    selectedCuisines = new Set();
    preferredRadiusMiles = DEFAULT_RADIUS_MILES;
    selectedRadiusMiles = DEFAULT_RADIUS_MILES;
  }
}

async function savePreferences() {
  if (!isLoggedIn) {
    return;
  }

  const status = mount.querySelector('.lunch-filter-status');
  const button = mount.querySelector('.lunch-filter-save');
  if (button) {
    button.disabled = true;
  }
  if (status) {
    status.textContent = 'Saving filters...';
  }
  try {
    const preferences = await fetchJson(API.whatsForLunch.preferences, {
      method: 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        cuisines: Array.from(selectedCuisines),
        radiusMiles: preferredRadiusMiles,
      }),
    });
    selectedCuisines = new Set(Array.isArray(preferences?.cuisines) ? preferences.cuisines : []);
    preferredRadiusMiles = normalizeRadius(preferences?.radiusMiles);
    selectedRadiusMiles = preferredRadiusMiles;
    if (status) {
      status.textContent = 'Filters saved.';
    }
  } catch (error) {
    if (status) {
      status.textContent = error.message || 'Could not save filters.';
    }
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

export function createSessionRecoveryController({
  getActiveSession,
  setActiveSession,
  clearStoredSession,
  stopPolling,
  loadSession,
  refreshSharedSession,
  loadSoloSession,
}) {
  function clearInactiveRestoredSession() {
    clearStoredSession();
    setActiveSession(null);
    stopPolling();
  }

  async function restoreStoredSession(sessionId) {
    if (!sessionId) {
      return false;
    }
    try {
      await loadSession(sessionId, { join: false, storeSession: true });
      const session = getActiveSession();
      if (session && session.active !== false) {
        return true;
      }
    } catch {
      // Stored sessions already fall back to normal initialization on lookup failure.
    }
    clearInactiveRestoredSession();
    return false;
  }

  async function loadExplicitSession(sessionId) {
    try {
      await loadSession(sessionId, { join: false, storeSession: true });
    } catch (error) {
      if (error?.status !== 404) {
        throw error;
      }
      await loadSession(sessionId, { join: true, storeSession: true });
    }
  }

  function canRequestNearbyPicks() {
    const session = getActiveSession();
    return !session || session.active === false || session.canChangeRestaurants === true;
  }

  async function requestNearbyPicks() {
    const session = getActiveSession();
    if (session && session.active !== false) {
      await refreshSharedSession();
      return;
    }
    return loadSoloSession({ forceNew: true });
  }

  return {
    canRequestNearbyPicks,
    loadExplicitSession,
    requestNearbyPicks,
    restoreStoredSession,
  };
}

const sessionRecoveryController = createSessionRecoveryController({
  getActiveSession: () => activeSession,
  setActiveSession: session => { activeSession = session; },
  clearStoredSession: clearStoredMemberSession,
  stopPolling: stopSessionPolling,
  loadSession,
  refreshSharedSession: refreshSharedSessionPicks,
  loadSoloSession,
});

async function loadNearbyPicks() {
  return sessionRecoveryController.requestNearbyPicks();
}

async function fetchNearbyPicks() {
  if (currentZipCode) {
    return fetchJson(API.whatsForLunch.nearbyByZip(
      currentZipCode,
      Array.from(selectedCuisines),
      selectedRadiusMiles,
      false,
    ), {
      headers: authHeaders(),
    });
  }

  if (!currentLocation) {
    currentLocation = await getCurrentLocation();
  }

  return fetchJson(API.whatsForLunch.nearby(
    currentLocation,
    Array.from(selectedCuisines),
    selectedRadiusMiles,
    false,
  ), {
    headers: authHeaders(),
  });
}

async function createSessionFromPicks(picks, invitedUsernames = []) {
  return fetchJson(API.whatsForLunch.sessions, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      restaurantIds: picks.map((pick) => pick.id).filter(Boolean),
      invitedUsernames,
    }),
  });
}

async function updateSessionRestaurants(picks) {
  if (!activeSession?.id) {
    return null;
  }
  return fetchJson(API.whatsForLunch.sessionRestaurants(activeSession.id), {
    method: 'PUT',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      restaurantIds: picks.map((pick) => pick.id).filter(Boolean),
      expectedRevision: activeSession.revision,
    }),
  });
}

async function loadStoredMemberSession() {
  return sessionRecoveryController.restoreStoredSession(getStoredMemberSessionId());
}

async function loadStoredAnonymousSession() {
  const stored = readAnonymousWflSession();
  if (!stored) {
    return false;
  }
  currentZipCode = '';
  currentLocation = null;
  activeSession = null;
  stopSessionPolling();
  try {
    const restaurants = await Promise.all(stored.restaurantIds.map((id) =>
      fetchJson(API.whatsForLunch.restaurant(id), { headers: authHeaders() })));
    renderPicks(restaurants);
    return true;
  } catch {
    clearStoredAnonymousSession();
    return false;
  }
}

async function fetchNonVetoedPicks({ requireCount = 0 } = {}) {
  const activeVetoes = new Set(readVetoedIds());
  let latestPicks = [];
  for (let attempt = 0; attempt <= MAX_VETO_RETRY_ATTEMPTS; attempt += 1) {
    const picks = await fetchNearbyPicks();
    latestPicks = Array.isArray(picks) ? picks : [];
    const remaining = latestPicks.filter((pick) => !pick?.id || !activeVetoes.has(String(pick.id)));
    if (requireCount > 0) {
      if (remaining.length >= requireCount) {
        return remaining.slice(0, requireCount);
      }
      continue;
    }
    if (remaining.length > 0 || activeVetoes.size === 0 || latestPicks.length === 0) {
      return remaining.length > 0 ? remaining : latestPicks;
    }
  }
  return requireCount > 0 ? [] : latestPicks;
}

async function loadSoloSession({ forceNew = false } = {}) {
  if (!mount) {
    return;
  }
  activeSession = null;
  stopSessionPolling();
  if (new URLSearchParams(window.location.search).has('session')) {
    window.history.replaceState({}, '', '/wfl');
  }
  if (forceNew) {
    clearStoredMemberSession();
    clearStoredAnonymousSession();
  } else if (isLoggedIn ? await loadStoredMemberSession() : await loadStoredAnonymousSession()) {
    return;
  } else if (!currentLocation && !currentZipCode) {
    renderLocationPrompt();
    return;
  }

  if (currentPicks.length > 0) {
    renderPicksLoading();
  } else {
    mount.innerHTML = '<div class="lunch-empty"><p>Picking lunch...</p></div>';
  }

  try {
    const picks = await fetchNonVetoedPicks();
    if (!Array.isArray(picks) || picks.length === 0) {
      renderEmpty();
      return;
    }
    if (isLoggedIn && picks.length === 3) {
      try {
        activeSession = await createSessionFromPicks(picks);
        storeMemberSessionId(activeSession.id);
        renderPicks(Array.isArray(activeSession?.restaurants) ? activeSession.restaurants : picks);
        return;
      } catch {
        clearStoredMemberSession();
        activeSession = null;
      }
    } else if (!isLoggedIn) {
      storeAnonymousSession(picks);
    }
    renderPicks(picks);
  } catch (error) {
    if (!currentLocation) {
      renderLocationPrompt(error.message);
      return;
    }
    renderError(error);
  }
}

async function loadSession(sessionId, { join = true, storeSession = false } = {}) {
  if (!mount) {
    return;
  }
  if (!isLoggedIn) {
    renderSessionAuthPrompt(sessionId);
    return;
  }
  mount.innerHTML = '<div class="lunch-empty"><p>Loading lunch session...</p></div>';
  try {
    activeSession = await fetchJson(
      join ? API.whatsForLunch.sessionJoin(sessionId) : API.whatsForLunch.session(sessionId),
      {
        method: join ? 'POST' : 'GET',
        headers: authHeaders(),
      },
    );
    if (storeSession || join) {
      storeMemberSessionId(activeSession.id);
    }
    startSessionPolling();
    renderPicks(Array.isArray(activeSession?.restaurants) ? activeSession.restaurants : []);
  } catch (error) {
    activeSession = null;
    stopSessionPolling();
    throw error;
  }
}

async function loadSharedSession(sessionId) {
  try {
    await sessionRecoveryController.loadExplicitSession(sessionId);
  } catch (error) {
    renderError(error);
  }
}

async function createSession() {
  const inviteInput = mount.querySelector('.lunch-session-invitees');
  const status = mount.querySelector('.lunch-session-status');
  const button = mount.querySelector('.lunch-session-create');
  const invitedUsernames = String(inviteInput?.value || '')
    .split(/[,\s]+/)
    .map((username) => username.trim())
    .filter(Boolean);
  if (button) {
    button.disabled = true;
  }
  if (status) {
    status.textContent = 'Starting session...';
  }
  try {
    activeSession = await createSessionFromPicks(currentPicks, invitedUsernames);
    storeMemberSessionId(activeSession.id);
    window.history.replaceState({}, '', `/wfl?session=${encodeURIComponent(activeSession.id)}`);
    startSessionPolling();
    renderPicks(Array.isArray(activeSession?.restaurants) ? activeSession.restaurants : currentPicks);
  } catch (error) {
    if (status) {
      status.textContent = error.message || 'Could not start session.';
    }
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

async function refreshSharedSessionPicks() {
  if (!activeSession) {
    return;
  }
  const button = mount.querySelector('.lunch-location-refresh');
  if (button) {
    button.disabled = true;
  }
  renderPicksLoading('Finding 3 more for everyone...');
  try {
    const picks = await fetchNonVetoedPicks({ requireCount: 3 });
    if (!Array.isArray(picks) || picks.length !== 3) {
      throw new Error('Not enough unvetoed nearby picks for a shared lunch session.');
    }
    activeSession = await updateSessionRestaurants(picks);
    vetoStatusMessage = '';
    renderPicks(Array.isArray(activeSession?.restaurants) ? activeSession.restaurants : picks);
  } catch (error) {
    mount.insertAdjacentHTML('afterbegin', `
      <div class="alert alert-danger" role="alert">${sanitize(error.message || 'Could not update the shared session.')}</div>
    `);
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

function startSessionPolling() {
  if (!activeSession?.id || activeSession.active === false || !isLoggedIn || sessionPollId) {
    return;
  }
  sessionPollId = window.setInterval(refreshActiveSession, SESSION_POLL_INTERVAL_MS);
}

function stopSessionPolling() {
  if (!sessionPollId) {
    return;
  }
  window.clearInterval(sessionPollId);
  sessionPollId = null;
}

function sessionRestaurantIds(session) {
  return Array.isArray(session?.restaurants)
    ? session.restaurants.map((restaurant) => restaurant.id).filter(Boolean).join('|')
    : '';
}

function sessionChanged(latest, current) {
  return latest?.lastUpdatedOn !== current?.lastUpdatedOn
    || sessionRestaurantIds(latest) !== sessionRestaurantIds(current);
}

async function refreshActiveSession() {
  if (!activeSession?.id || sessionPollInFlight) {
    return;
  }
  sessionPollInFlight = true;
  const sessionId = activeSession.id;
  try {
    const latest = await fetchJson(API.whatsForLunch.session(sessionId), {
      headers: authHeaders(),
    });
    if (activeSession?.id === sessionId && sessionChanged(latest, activeSession)) {
      activeSession = latest;
      renderPicks(Array.isArray(activeSession?.restaurants) ? activeSession.restaurants : currentPicks);
    }
  } catch {
    stopSessionPolling();
  } finally {
    sessionPollInFlight = false;
  }
}

async function loadLunchPicks() {
  if (!mount) {
    return;
  }
  try {
    dataFreshness = await fetchJson(API.whatsForLunch.freshness);
  } catch {
    dataFreshness = null;
  }
  isAdmin = await loadAdminState();
  if (isLoggedIn) {
    clearStoredAnonymousSession();
  }
  await loadPreferences();
  const sessionId = new URLSearchParams(window.location.search).get('session');
  if (sessionId) {
    await loadSharedSession(sessionId);
    return;
  }
  await loadSoloSession();
}

/** The nearest ancestor of the event target matching {@code selector}, or null. */
function closestTarget(event, selector) {
  return event.target instanceof Element ? event.target.closest(selector) : null;
}

async function refreshLocation(button) {
  if (button.matches('.lunch-location-request')) {
    currentZipCode = '';
    currentLocation = null;
    activeControlPanel = 'location';
  }
  await loadNearbyPicks();
}

async function clearFilters() {
  selectedCuisines = new Set();
  preferredRadiusMiles = DEFAULT_RADIUS_MILES;
  selectedRadiusMiles = DEFAULT_RADIUS_MILES;
  quickCuisine = '';
  quickPriceTier = '';
  await loadNearbyPicks();
}

async function applyQuickRadius(button) {
  const radius = normalizeRadius(button.dataset.quickRadius);
  selectedRadiusMiles = radius;
  if (!currentLocation && currentZipCode) {
    await loadNearbyPicks();
    return;
  }
  renderPicks(currentPicks);
}

function applyQuickCuisine(button) {
  quickCuisine = String(button.dataset.quickCuisine || '');
  renderPicks(currentPicks);
}

function applyQuickPrice(button) {
  quickPriceTier = String(button.dataset.quickPrice || '');
  renderPicks(currentPicks);
}

async function resetQuickFilters() {
  const previousRadiusMiles = selectedRadiusMiles;
  ({
    quickCuisine,
    quickPriceTier,
    selectedRadiusMiles,
  } = resetQuickFilterState(preferredRadiusMiles, RADIUS_OPTIONS));
  if (!currentLocation && currentZipCode && selectedRadiusMiles !== previousRadiusMiles) {
    await loadNearbyPicks();
    return;
  }
  renderPicks(currentPicks);
}

async function vetoRestaurant(button) {
  const restaurantId = String(button.dataset.restaurantId || '').trim();
  const vetoMode = resolveVetoMode(activeSession);
  if (!restaurantId || vetoMode === 'disabled') {
    return;
  }
  vetoedIds = addVetoedId(restaurantId);
  vetoStatusMessage = '';
  if (vetoMode === 'solo') {
    renderPicks(currentPicks);
    return;
  }
  if (!currentLocation && !currentZipCode) {
    vetoStatusMessage = 'Saved veto. Set a location or ZIP code to draw 3 replacement picks.';
    renderPicks(currentPicks);
    return;
  }
  button.disabled = true;
  try {
    const replacementPicks = await fetchNonVetoedPicks({ requireCount: 3 });
    if (replacementPicks.length === 3) {
      activeSession = await updateSessionRestaurants(replacementPicks);
      renderPicks(Array.isArray(activeSession?.restaurants) ? activeSession.restaurants : replacementPicks);
      return;
    }
    vetoStatusMessage = 'Not enough unvetoed spots nearby to replace the shared draw. Reset vetoes to unlock all picks.';
    renderPicks(currentPicks);
  } catch (error) {
    vetoStatusMessage = error.message || 'Could not replace the shared draw.';
    renderPicks(currentPicks);
  }
}

function resetVetoes() {
  vetoedIds = clearVetoedIds();
  vetoStatusMessage = '';
  renderPicks(currentPicks);
}

function showControlPanel(tab) {
  activeControlPanel = tab.dataset.panel || 'filters';
  renderControlsOnly();
}

async function copySessionLink(button) {
  const link = mount.querySelector('.lunch-session-link')?.value || window.location.href;
  const status = mount.querySelector('.lunch-session-status');
  button.textContent = 'Copy link';
  try {
    const clipboard = navigator.clipboard;
    if (typeof clipboard?.writeText !== 'function') {
      throw new Error('Clipboard API is unavailable.');
    }
    await clipboard.writeText(link);
    button.textContent = 'Copied';
    if (status) {
      status.textContent = 'Link copied.';
    }
  } catch {
    if (status) {
      status.textContent = 'Unable to copy link. Select and copy it manually.';
    }
  }
}

async function deleteRestaurant(button) {
  const restaurantId = button.dataset.restaurantId;
  if (!restaurantId) {
    return;
  }

  button.disabled = true;
  button.textContent = 'Deleting...';
  try {
    await fetchJson(API.whatsForLunch.deleteRestaurant(restaurantId), {
      method: 'DELETE',
      headers: authHeaders(),
    });
    await loadNearbyPicks();
  } catch (error) {
    button.disabled = false;
    button.textContent = 'Delete';
    mount.insertAdjacentHTML('afterbegin', `
      <div class="alert alert-danger" role="alert">${sanitize(error.message || 'Could not delete restaurant.')}</div>
    `);
  }
}

/** A click anywhere on a pick card opens its profile, unless the click was on a control. */
function openPickCard(event) {
  const card = closestTarget(event, '.lunch-pick');
  const control = closestTarget(event, 'a, button, input, select, label');
  const href = card?.dataset.restaurantHref;
  if (href && !control) {
    window.location.href = href;
  }
}

/** Click actions in priority order: the first selector the target sits inside wins. */
const CLICK_ACTIONS = [
  ['.lunch-location-refresh, .lunch-location-request', refreshLocation],
  ['.lunch-filter-clear', () => clearFilters()],
  ['.lunch-quick-reset', () => resetQuickFilters()],
  ['.lunch-veto-reset', () => resetVetoes()],
  ['.lunch-veto-button', vetoRestaurant],
  ['[data-quick-radius]', applyQuickRadius],
  ['[data-quick-cuisine]', applyQuickCuisine],
  ['[data-quick-price]', applyQuickPrice],
  ['.lunch-tool-tab', showControlPanel],
  ['.lunch-filter-save', () => savePreferences()],
  ['.lunch-session-create', () => createSession()],
  ['.lunch-session-copy', copySessionLink],
  ['.lunch-session-vote', (button) => voteForRestaurant(button.dataset.restaurantId)],
  ['.lunch-vote-button', (button) => setRestaurantVote(button.dataset.restaurantId, button.dataset.vote)],
  ['.lunch-favorite-toggle', (button) => toggleFavorite(button.dataset.restaurantId)],
  ['.lunch-pick-delete', deleteRestaurant],
];

mount?.addEventListener('click', async (event) => {
  for (const [selector, action] of CLICK_ACTIONS) {
    const element = closestTarget(event, selector);
    if (element) {
      await action(element);
      return;
    }
  }
  openPickCard(event);
});

mount?.addEventListener('submit', async (event) => {
  const form = event.target instanceof HTMLFormElement
    ? event.target.closest('.lunch-zip-form')
    : null;
  if (!form) {
    return;
  }

  event.preventDefault();
  const input = form.querySelector('.lunch-zip-input');
  const zipCode = normalizeZipCode(input?.value);
  if (!zipCode) {
    if (input instanceof HTMLInputElement) {
      input.setCustomValidity('Enter a valid 5-digit ZIP code.');
      input.reportValidity();
      input.setCustomValidity('');
    }
    return;
  }

  currentZipCode = zipCode;
  currentLocation = null;
  activeControlPanel = 'location';
  await loadNearbyPicks();
});

async function voteForRestaurant(restaurantId) {
  if (!activeSession || !restaurantId) {
    return;
  }
  const button = Array.from(mount.querySelectorAll('.lunch-session-vote'))
    .find((candidate) => candidate.dataset.restaurantId === restaurantId);
  if (button) {
    button.disabled = true;
  }
  try {
    activeSession = await fetchJson(API.whatsForLunch.sessionVote(activeSession.id), {
      method: 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ restaurantId }),
    });
    renderPicks(Array.isArray(activeSession?.restaurants) ? activeSession.restaurants : currentPicks);
  } catch (error) {
    mount.insertAdjacentHTML('afterbegin', `
      <div class="alert alert-danger" role="alert">${sanitize(error.message || 'Could not save vote.')}</div>
    `);
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

export function createPicksVoteController({
  mount,
  getCurrentPicks,
  setCurrentPicks,
  getActiveSession,
  setActiveSession,
  renderPicks,
  request = fetchJson,
  headers = authHeaders,
}) {
  const mutations = new Map();

  return async function setRestaurantVote(restaurantId, vote) {
    if (!restaurantId || !['UP', 'DOWN'].includes(vote)) {
      return;
    }
    let mutation = mutations.get(restaurantId);
    if (!mutation) {
      mutation = createRestaurantVoteMutation({
        buttons: () => Array.from(mount?.querySelectorAll?.('.lunch-vote-button') || [])
          .filter(button => button.dataset.restaurantId === restaurantId),
        apply: updatedRestaurant => {
          const updatedPicks = getCurrentPicks().map((restaurant) =>
            restaurant.id === restaurantId ? updatedRestaurant : restaurant);
          setCurrentPicks(updatedPicks);
          const activeSession = getActiveSession();
          if (activeSession?.restaurants) {
            setActiveSession({
              ...activeSession,
              restaurants: activeSession.restaurants.map((restaurant) =>
                restaurant.id === restaurantId ? updatedRestaurant : restaurant),
            });
          }
          renderPicks(updatedPicks);
        },
        showError: error => {
          mount?.insertAdjacentHTML('afterbegin', `
            <div class="alert alert-danger" role="alert">${sanitize(error.message || 'Could not save vote.')}</div>
          `);
        },
      });
      mutations.set(restaurantId, mutation);
    }
    await mutation(() => request(API.whatsForLunch.voteRestaurant, {
      method: 'PUT',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ restaurantId, vote }),
    }));
  };
}

const setRestaurantVote = createPicksVoteController({
  mount,
  getCurrentPicks: () => currentPicks,
  setCurrentPicks: picks => { currentPicks = picks; },
  getActiveSession: () => activeSession,
  setActiveSession: session => { activeSession = session; },
  renderPicks,
});

async function toggleFavorite(restaurantId) {
  if (!restaurantId) {
    return;
  }
  const restaurant = currentPicks.find((pick) => pick.id === restaurantId)
    || activeSession?.restaurants?.find((pick) => pick.id === restaurantId);
  const isFavorite = !!restaurant?.myFavorite;
  const button = Array.from(mount.querySelectorAll('.lunch-favorite-toggle'))
    .find((candidate) => candidate.dataset.restaurantId === restaurantId);
  if (button) {
    button.disabled = true;
  }
  try {
    const updatedRestaurant = await fetchJson(API.whatsForLunch.favoriteRestaurant, {
      method: isFavorite ? 'DELETE' : 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ restaurantId }),
    });
    currentPicks = currentPicks.map((pick) => pick.id === restaurantId ? updatedRestaurant : pick);
    if (activeSession?.restaurants) {
      activeSession = {
        ...activeSession,
        restaurants: activeSession.restaurants.map((pick) =>
          pick.id === restaurantId ? updatedRestaurant : pick),
      };
    }
    renderPicks(currentPicks);
  } catch (error) {
    mount.insertAdjacentHTML('afterbegin', `
      <div class="alert alert-danger" role="alert">${sanitize(error.message || 'Could not update favorite.')}</div>
    `);
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

mount?.addEventListener('change', (event) => {
  const radiusSelect = event.target instanceof HTMLSelectElement
    ? event.target.closest('.lunch-radius-select')
    : null;
  if (radiusSelect) {
    preferredRadiusMiles = normalizeRadius(radiusSelect.value);
    selectedRadiusMiles = preferredRadiusMiles;
    return;
  }

  const filterInput = event.target instanceof HTMLInputElement
    ? event.target.closest('.lunch-filter input[type="checkbox"]')
    : null;
  if (!filterInput) {
    return;
  }

  if (filterInput.checked) {
    selectedCuisines.add(filterInput.value);
  } else {
    selectedCuisines.delete(filterInput.value);
  }
});

function normalizeRadius(value) {
  const radius = Number.parseInt(String(value ?? DEFAULT_RADIUS_MILES), 10);
  return RADIUS_OPTIONS.includes(radius) ? radius : DEFAULT_RADIUS_MILES;
}

pubsub.subscribe('auth:login', clearStoredAnonymousSession);
pubsub.subscribe('auth:logout', clearStoredAnonymousSession);
loadLunchPicks();
