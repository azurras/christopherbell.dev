function discoveryPageUrl(path, cursor, size) {
  const params = new URLSearchParams({ size: String(size) });
  if (cursor) {
    params.set('cursor', String(cursor));
  }
  return `/api/posts/2026-07-28/discovery/${path}?${params}`;
}

/**
 * Centralized API routes (versioned URLs).
 *
 * Keep endpoints here to avoid repetition and make upgrades simple.
 */
export const API = {
  survive: {
    movement: '/api/survive/v1/movement',
    leaveIsland: '/api/survive/v1/movement/leave',
    game: '/api/survive/v1/game',
    actions: '/api/survive/v1/actions',
    gifts: '/api/survive/v1/gifts',
    trades: '/api/survive/v1/trades',
    tradeReply: '/api/survive/v1/trades/reply',
    party: '/api/survive/v1/party',
  },
  admin: {
    telemetry: '/api/admin/telemetry/2026-07-29',
    activity: '/api/admin/activity/2026-05-09',
    activityPage: ({ page = 0, size = 25, action = '', targetType = '', actor = '',
      from = '', to = '' } = {}) => {
      const params = new URLSearchParams({ page: String(page), size: String(size) });
      if (action) {
        params.set('action', String(action));
      }
      if (targetType) {
        params.set('targetType', String(targetType));
      }
      if (actor) {
        params.set('actor', String(actor));
      }
      if (from) {
        params.set('from', String(from));
      }
      if (to) {
        params.set('to', String(to));
      }
      return `/api/admin/activity/2026-07-26?${params}`;
    },
  },
  canesBoxTracker: {
    history: '/api/canes-box-tracker/2026-06-04/history',
    historySummary: '/api/canes-box-tracker/2026-06-04/history?view=summary',
    nearbyByZip: (zipCode) =>
      `/api/canes-box-tracker/2026-06-04/nearby/zip/${encodeURIComponent(zipCode)}`,
    health: '/api/canes-box-tracker/2026-06-04/admin/health',
    collect: '/api/canes-box-tracker/2026-06-04/collect',
    approveMetro: (weekStartDate, metroName) =>
      `/api/canes-box-tracker/2026-06-04/${encodeURIComponent(weekStartDate)}/metros/${encodeURIComponent(metroName)}/approve`,
    rejectMetro: (weekStartDate, metroName) =>
      `/api/canes-box-tracker/2026-06-04/${encodeURIComponent(weekStartDate)}/metros/${encodeURIComponent(metroName)}/reject`,
    manualPrice: '/api/canes-box-tracker/2026-06-04/manual-prices',
  },
  accounts: {
    base: '/api/accounts/2024-12-15',
    adminPage: ({ page = 0, size = 25, sort = 'createdOn', direction = 'desc',
      status = '', role = '', text = '' } = {}) => {
      const params = new URLSearchParams({
        page: String(page),
        size: String(size),
        sort: String(sort),
        direction: String(direction),
      });
      if (status) {
        params.set('status', String(status));
      }
      if (role) {
        params.set('role', String(role));
      }
      if (text) {
        params.set('text', String(text));
      }
      return `/api/accounts/2026-07-26/admin?${params}`;
    },
    login: '/api/accounts/2024-12-15/login',
    logout: '/api/accounts/2024-12-15/logout',
    revokeAllSessions: '/api/accounts/2026-07-29/sessions/revoke-all',
    create: '/api/accounts/2024-12-15/create',
    approve: (id) => `/api/accounts/2025-09-03/approve/${encodeURIComponent(id)}`,
    update: '/api/accounts/2025-09-14',
    passwordResetRequest: '/api/accounts/2024-12-15/password-reset/request',
    passwordResetConfirm: '/api/accounts/2024-12-15/password-reset/confirm',
    me: '/api/accounts/2025-09-03/me',
    selfProfile: '/api/accounts/2026-07-29/self/profile',
    profile: (username) => `/api/accounts/2025-09-14/profile/${encodeURIComponent(username)}`,
    follow: (username) => `/api/accounts/2025-09-14/profile/${encodeURIComponent(username)}/follow`,
    setTrust: (username) => `/api/accounts/2026-06-02/trust/${encodeURIComponent(username)}`,
    clearTrust: (username, type) => `/api/accounts/2026-06-02/trust/${encodeURIComponent(username)}/${encodeURIComponent(type)}`,
    search: (username, limit = 8) => {
      const params = new URLSearchParams({
        username: String(username || ''),
        limit: String(limit),
      });
      return `/api/accounts/2025-09-14/search?${params}`;
    },
  },
  reports: {
    create: '/api/reports/2025-09-03',
    list: '/api/reports/2025-09-03',
    page: (query = {}) => {
      const params = new URLSearchParams();
      params.set('page', String(query.page ?? 0));
      params.set('size', String(query.size ?? 25));
      for (const key of ['status', 'reportType', 'targetType', 'reporter', 'from', 'to']) {
        if (query[key]) {
          params.set(key, query[key]);
        }
      }
      return `/api/reports/2026-07-26?${params.toString()}`;
    },
    resolve: (id) => `/api/reports/2025-09-03/${encodeURIComponent(id)}/resolve`,
  },
  posts: {
    base: '/api/posts/2025-09-14',
    feedPage: '/api/posts/2026-07-26/feed',
    followingFeedPage: '/api/posts/2026-07-26/following/feed',
    userFeedPage: (username) => `/api/posts/2026-07-26/user/${encodeURIComponent(username)}/feed`,
    meFeedPage: '/api/posts/2026-07-26/me/feed',
    feed: '/api/posts/2025-09-14/feed',
    followingFeed: '/api/posts/2025-09-14/following/feed',
    userFeed: (username) => `/api/posts/2025-09-14/user/${encodeURIComponent(username)}/feed`,
    meFeed: '/api/posts/2025-09-14/me/feed',
    create: '/api/posts/2025-09-14/create',
    byId: (id) => `/api/posts/2025-09-14/${encodeURIComponent(id)}`,
    edit: (id) => `/api/posts/2026-07-26/${encodeURIComponent(id)}`,
    like: (id) => `/api/posts/2026-07-29/${encodeURIComponent(id)}/like`,
    bookmark: (id) => `/api/posts/2026-07-29/${encodeURIComponent(id)}/bookmark`,
    unbookmark: (id) => `/api/posts/2026-07-29/${encodeURIComponent(id)}/bookmark`,
    bookmarks: (cursor = '', size = 20) => {
      const params = new URLSearchParams({ size: String(size) });
      if (cursor) {
        params.set('cursor', String(cursor));
      }
      return `/api/posts/2026-07-29/bookmarks?${params}`;
    },
    linkPreview: '/api/posts/2026-07-29/link-preview',
    thread: (id) => `/api/posts/2025-09-14/${encodeURIComponent(id)}/thread`,
    byAccount: (accountId) => `/api/posts/2026-07-29/account/${encodeURIComponent(accountId)}`,
    stream: '/api/posts/2026-07-29/stream',
    hideThread: (id) => `/api/posts/2026-06-02/${encodeURIComponent(id)}/hide-thread`,
    unhideThread: (rootId) => `/api/posts/2026-06-02/${encodeURIComponent(rootId)}/hide-thread`,
    discovery: {
      new: (cursor = '', size = 12) => discoveryPageUrl('new', cursor, size),
      topics: (cursor = '', size = 12) => discoveryPageUrl('topics', cursor, size),
      people: '/api/posts/2026-07-28/discovery/people',
      topic: (topic, cursor = '', size = 12) => discoveryPageUrl(
        `topic/${encodeURIComponent(String(topic || ''))}`, cursor, size),
      search: (query, cursor = '', size = 12) => {
        const params = new URLSearchParams({ q: String(query || ''), size: String(size) });
        if (cursor) {
          params.set('cursor', String(cursor));
        }
        return `/api/posts/2026-07-28/discovery/search?${params}`;
      },
    },
  },
  notifications: {
    base: '/api/notifications/2025-09-14',
    page: (cursor, size = 25) => `/api/notifications/2026-07-26?size=${encodeURIComponent(size)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    markAllRead: '/api/notifications/2026-07-26/read-all',
    unreadCount: '/api/notifications/2025-09-14/unread-count',
    preferences: '/api/notifications/2025-09-14/preferences',
    markRead: (id) => `/api/notifications/2025-09-14/${encodeURIComponent(id)}/read`,
    stream: '/api/notifications/2026-07-29/stream',
  },
  location: {
    importCensusZipCoordinates: '/api/location/zip/import/census',
  },
  messages: {
    base: '/api/messages/2025-09-14',
    conversations: '/api/messages/2025-09-14/conversations',
    conversation: (username) => `/api/messages/2025-09-14/conversation/${encodeURIComponent(username)}`,
    conversationPage: (username, cursor = null, size = 50) => {
      const params = new URLSearchParams({ size: String(size) });
      if (cursor) {
        params.set('cursor', String(cursor));
      }
      return `/api/messages/2026-07-26/conversation/${encodeURIComponent(username)}?${params}`;
    },
    archiveConversation: (username) =>
      `/api/messages/2026-07-26/conversation/${encodeURIComponent(username)}/archive`,
    stream: '/api/messages/2026-07-29/stream',
    typing: (username) =>
      `/api/messages/2026-07-29/conversation/${encodeURIComponent(username)}/typing`,
  },
  whatsForLunch: {
    restaurants: '/api/whatsforlunch/restaurant/2025-09-12',
    inventory: ({ name = '', city = '', state = '', cursor = '', size = 25 } = {}) => {
      const params = new URLSearchParams({ size: String(size) });
      if (name.trim()) {
        params.set('name', name.trim());
      }
      if (city.trim()) {
        params.set('city', city.trim());
      }
      if (state.trim()) {
        params.set('state', state.trim());
      }
      if (cursor) {
        params.set('cursor', cursor);
      }
      return `/api/whatsforlunch/restaurant/2026-07-29/inventory?${params}`;
    },
    today: '/api/whatsforlunch/restaurant/2026-05-17/today',
    nearby: ({ latitude, longitude }, cuisines = [], radiusMiles = 15, useSavedPreferences = false) => {
      const params = new URLSearchParams({
        latitude: String(latitude),
        longitude: String(longitude),
        radiusMiles: String(radiusMiles),
        useSavedPreferences: String(useSavedPreferences),
      });
      cuisines.forEach((cuisine) => {
        if (cuisine) {
          params.append('cuisine', cuisine);
        }
      });
      return `/api/whatsforlunch/restaurant/2026-05-17/nearby?${params}`;
    },
    nearbyByZip: (zipCode, cuisines = [], radiusMiles = 15, useSavedPreferences = false) => {
      const params = new URLSearchParams({
        radiusMiles: String(radiusMiles),
        useSavedPreferences: String(useSavedPreferences),
      });
      cuisines.forEach((cuisine) => {
        if (cuisine) {
          params.append('cuisine', cuisine);
        }
      });
      return `/api/whatsforlunch/restaurant/2026-05-17/nearby/zip/${encodeURIComponent(zipCode)}?${params}`;
    },
    preferences: '/api/whatsforlunch/restaurant/2026-05-17/preferences',
    restaurant: (id) => `/api/whatsforlunch/restaurant/2026-05-17/profile/${encodeURIComponent(id)}`,
    sessions: '/api/whatsforlunch/restaurant/2026-05-17/sessions',
    session: (id) => `/api/whatsforlunch/restaurant/2026-05-17/sessions/${encodeURIComponent(id)}`,
    sessionJoin: (id) => `/api/whatsforlunch/restaurant/2026-05-17/sessions/${encodeURIComponent(id)}/join`,
    sessionVote: (id) => `/api/whatsforlunch/restaurant/2026-05-17/sessions/${encodeURIComponent(id)}/vote`,
    sessionRestaurants: (id) => `/api/whatsforlunch/restaurant/2026-05-17/sessions/${encodeURIComponent(id)}/restaurants`,
    voteRestaurant: '/api/whatsforlunch/restaurant/2026-05-17/vote',
    favorites: '/api/whatsforlunch/restaurant/2026-05-17/favorites',
    favoriteRestaurant: '/api/whatsforlunch/restaurant/2026-05-17/favorite',
    topLiked: (limit = 10) => `/api/whatsforlunch/restaurant/2026-05-17/top-liked?limit=${encodeURIComponent(limit)}`,
    deleteRestaurant: (id) => `/api/whatsforlunch/restaurant/2025-09-13/${encodeURIComponent(id)}`,
    deleteTodayPick: (id) => `/api/whatsforlunch/restaurant/2026-05-17/today/${encodeURIComponent(id)}`,
    importOpenStreetMapPreview: '/api/whatsforlunch/restaurant/2026-07-26/import/openstreetmap/preview',
    importOpenStreetMapApply: '/api/whatsforlunch/restaurant/2026-07-26/import/openstreetmap/apply',
    importOpenStreetMapStatus: '/api/whatsforlunch/restaurant/2026-07-26/import/openstreetmap/status',
    dedupeNamesPreview: '/api/whatsforlunch/restaurant/2026-07-26/dedupe-names/preview',
    dedupeNamesPreviewPage: (cursor = '', size = 25) => {
      const params = new URLSearchParams({ size: String(size) });
      if (cursor) {
        params.set('cursor', cursor);
      }
      return `/api/whatsforlunch/restaurant/2026-07-26/dedupe-names/preview?${params}`;
    },
    dedupeNamesApply: '/api/whatsforlunch/restaurant/2026-07-26/dedupe-names/apply',
    freshness: '/api/whatsforlunch/restaurant/2026-07-26/freshness',
  },
};
