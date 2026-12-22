# Frontend Library

Owns reusable browser-side modules that are not tied to one page.

## What Lives Here

- `api.js` defines API paths, including grouped admin-facing routes used by the
  Back Office, account username search used by Messages autocomplete, account
  trust routes, hidden-thread routes, and public Tool APIs such as Raising Canes
  Box Index history.
- `util.js` owns auth storage helpers, request headers, JSON response handling,
  formatting, sanitizing, shared mention/URL linking, and small DOM utilities.
- `safe-http-link.js` validates absolute credential-free HTTP(S) URLs and creates
  external anchors through DOM properties.
- `wfl-anonymous-session.js` owns the 30-minute versioned anonymous WFL record.
  It stores only up to three restaurant IDs and an optional ZIP, migrates the
  legacy full-payload key, and clears expired or malformed values.
- `wfl-ui.js` normalizes public `upVotes`, `downVotes`, and `voteCount`, then
  renders the rounded approval summary and optional signed-in `myVote` state.
- `shared-folder-streaming.js` defines the exact shared-folder API scope, request cloning that
  preserves `Range` while attaching the per-client JWT in the service worker, worker readiness,
  logout/401 token cleanup, and actionable 401/403 streaming states. Worker forwarding uses
  `cache: 'no-store'`; it never places bearer data in a URL. Its root worker script is installed
  through the exact public `GET /shared-folder-auth-sw.js` bootstrap route, not through a public
  shared-folder API prefix.
- `shared-folder-worker-runtime.js` is the worker's per-request authorization boundary. When a
  worker restart has lost a per-client token, it uses a bounded one-shot message-port handshake
  with only the initiating controlled client, keeps a successful reply only in the worker map,
  and returns/notifies a controlled 401 if recovery fails rather than sending an unauthenticated
  shared-folder request. It uses no URL or persistent-storage token channel.
- `site-media-player.js` validates the same-tab non-secret resume record, owns transport helpers
  for seeking, speed, mute, time display, gesture-gated continuation, and validated audio-tag
  presentation, and keeps persistent navigation restricted to the exact same origin.
- `composer.js` initializes reusable post composer behavior.
- `composer-preview.js` turns draft post text into a live, sanitized preview
  using the same mention linking and rich embed rendering as feed cards.
- `feed-context.js` builds the context object used by feed rendering, including
  the current page's hide-thread action.
- `feed-render.js` renders post cards, mention/external links, stored rich link
  previews, allowlisted rich media/cards, grouped direct image embeds, shared
  lifespan countdowns, expiry removal motion, likes, replies, menus, and inline
  reply composers.
- `image-lightbox.js` owns the shared post-image preview dialog and broken-image
  fallback markup used by feed-rendering pages.
- `infinite.js` owns reusable cursor-based infinite scrolling, reports failed
  page requests through its error callback, leaves failed pages retryable, and
  notifies consumers after each valid successful page response. Malformed page
  data and repeated cursors are reported as retryable failures.
- `lazy-media.js` owns deferred iframe markup and viewport-based activation for
  rich media embeds.
- `notifications.js` owns notification display text, notification routing, recent
  dropdown limiting, browser-notification selection helpers, and pure helpers
  for rendering/reading notification category toggles.
- `profile-stats.js` normalizes safe public profile activity counts before page
  modules render them.
- `thread-navigation.js` builds the post-detail Signal Rail model and markup
  from the full thread payload without depending on page DOM state.
- `util.js` contains small formatting and escaping helpers.

## How It Works

- Page modules compose these helpers instead of importing from each other.
- Shared helpers receive callbacks for page-specific actions, which keeps
  dependency direction from page -> library.
- Feed rendering is intentionally centralized so post cards behave the same on
  home, profile, user feed, and thread pages.
- Feed card menus show the hide-thread action only when the page context
  provides the callback and the visitor is signed in.
- Browser notification helpers accept the saved preference response. Missing
  preferences mean all categories are enabled, matching backend defaults.

## Design Notes

- Keep helper modules small and dependency-light. If a module starts needing page
  selectors, move that code back into a page entry module.
- Prefer explicit context objects over hidden imports for behavior that varies by
  page, such as delete permissions or reply handlers.
- Shared modules should be safe to import on any page.
- `getAuthToken` is a compatibility shim that reads only the non-secret
  `CBELL_AUTH_STATE` cookie marker. The browser JWT remains in the HttpOnly
  `CBELL_AUTH` cookie and is never exposed to JavaScript.
- `getAuthClaims` exposes only cached, non-authoritative UI metadata. Server
  endpoints must still enforce authentication and permissions.
- `hasAuthenticatedSession` verifies the readable marker against a protected
  account endpoint before an auth page redirects, and clears stale UI state.
- `authHeaders` accepts optional extra headers and echoes the readable
  `XSRF-TOKEN` cookie as `X-XSRF-TOKEN`; browser authentication is carried by
  same-origin cookies.
- `fetchJson` sends same-origin credentials and automatically attaches the CSRF
  header for unsafe methods.
- `fetchJson` clears stale auth state on `401` but only redirects when the caller
  passes `redirectOnUnauthorized: true`. Public tools and nav background fetches
  should not opt into redirects.
- `currentRedirectTarget`, `safeRedirectTarget`, and `loginRedirectUrl` preserve
  the page a visitor was trying to use before authentication. They only allow
  same-origin paths and fall back to `/` from auth pages to avoid redirect loops.
- `linkMentions` and `appendTextWithMentionLinks` escape user-authored text,
  convert valid `@username` mentions into `/u/{username}` profile links, and
  make HTTP/HTTPS URLs clickable external links.
- Composer previews are browser-only renderings of the current draft. They do
  not create stored preview metadata; submit still sends only the trimmed text.
- Shared lifespan timers run only when server-returned `expiresOn` is present.
  Permanent posts (`expiresOn` absent) omit timers, expiry animations, `+24h`
  feedback, and `Kept alive` chips, and render `Like` / `Liked` labels. When
  expiration is active, like handlers retarget countdowns from the updated feed
  item instead of applying browser-side extension math.
- Shared feed chips only label posts as `Expires soon` during their final
  12 hours.
- Shared feed rendering detects allowlisted rich URLs in post text and stored
  link previews, deduplicates them, and renders richer UI while keeping the
  original text URL clickable. Supported rich providers are YouTube
  `youtube-nocookie.com` embeds, direct image URLs with an image extension or
  explicit image-format query such as `format=jpg` or `fm=webp`, direct animated
  GIF URLs such as `.gif`, `format=gif`, or `fm=gif`, Spotify embeds, SoundCloud
  widget embeds, and first-party GitHub repository/issue/pull-request cards.
- Direct image and animated GIF rich embeds render as a grouped image grid. GIFs
  keep browser-native animation through `<img>` and receive a visible `GIF`
  badge. Page modules that render feed cards should call
  `initPostImageLightbox()` once so image triggers open the shared dialog and
  image load failures can show the fallback source link.
- Rich iframe embeds render with `data-src` first. Page modules that render feed
  cards should call `initLazyMedia(root)` after cards are appended so iframes
  activate near the viewport, with an immediate fallback when
  `IntersectionObserver` is unavailable.
- Thread navigation helpers accept the already-loaded thread feed items and
  return previous/next links plus a sanitized nested Signal Rail. They also
  expose newest-reply and collapsed-branch helpers so page modules can add
  thread controls without rebuilding thread maps inline.
- `back-office-activity.js` validates stable audit pages, filter controls,
  required moderation reasons, and the allowlisted role/status/resolution
  summary rendered by Back Office.

## Update This Doc

Update this README when shared frontend helper responsibilities, feed rendering
contracts, API helper behavior, or infinite-scroll behavior changes.
