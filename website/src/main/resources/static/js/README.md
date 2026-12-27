# JavaScript

Owns browser-side behavior for server-rendered pages.

## What Lives Here

- `survive.js` renders the Java-owned shared survival world and serializes commands; it owns no game rules. See the `survive` Java package README for the API and lifetime contract.
- The viewport vitals card shows an accepted partner's HP and TP from the same game snapshot. Invitations, ended parties and older snapshots without vitals clear the partner row.
- `adventurer.json` bakes the sculpted brow, nose, jaw and swept-back hair into every adventurer animation frame. The face shares its edge vertices across cheeks and neck. `survive-authored-actors.js` softens the lighting over that skin chart. `survive-world-materials.js` paints those features on the mirrored face chart when staging the shared actor atlas. Keep the paint and shade coordinates paired with `adventurer.json` and `authored-actors.jpg` when changing those assets.
- The same asset bakes tapered shoulder shells over smaller plates and a wider boot forefoot. The plate rims and boot welt sample painted colors in the atlas gutter. Keep the gutter swatches paired with the baked UVs.
- Two beveled chest plates fit over the torso, and a leather belt follows the front and back with a brass clasp. The pose data attaches these layers to the underlying armor in each clip.

- Nearby fighters briefly recoil after a confirmed combat health decrease. The world retains
  the receipt time across identical pulses, clears it with lost presence, and tolerates missing
  health on older servers. The renderer overlays recoil on the current strike or stance and
  suppresses it with reduced motion. Damage between polls can coalesce into one visible response.

- Page entry modules such as `home-feed.js`, `messages.js`, `profile.js`,
  `post.js`, `user-feed.js`, `vin-decoder.js`, `zip-coordinates.js`, and
  `whats-for-lunch.js`.
- `app.js`, which wires shared page chrome and auth-aware behavior.
- `components`, which contains reusable web components and cross-page UI pieces,
  including the auth-aware nav where Messages stays visible and routes signed-out
  users through login with a return target.
- `lib`, which contains shared API, feed, composer, infinite-scroll, and utility
  helpers.
- `auth`, which contains login, signup, forgot-password, and reset-password page
  scripts.

## How It Works

- Templates load one page entry module after `app.js`.
- Page modules should own DOM selectors for that page and delegate reusable work
  to `lib` or `components`.
- The homepage tool cards render in Thymeleaf. The shared nav shows
  tools based on the current account capabilities on every route.
- Shared modules should not assume a specific page exists. They should accept
  selectors, callbacks, or small context objects from page modules.
- `messages.js` renders the `/messages` Signal Bridge interactions: conversation
  list state, selected private thread, safe message body rendering, character
  counter, send action, unread-first conversation rows, a handle-based
  conversation starter that avoids password-manager username heuristics,
  debounced username autocomplete against the account search API, and login
  redirect. A selection-generation guard prevents late history responses from
  replacing the conversation that is currently selected. Archive and send
  completions use the same selection guard. Sending clears only the submitted
  draft when its text and input generation are unchanged, preserving newer typing.
- `notifications.js` renders the `/notifications` Signal Log page for signed-in
  users, showing notification category settings, the full notification list, and
  routing each item through the same mark-read behavior used by the nav dropdown.
- `components/nav.js` loads notification preferences with the compact
  notification list so browser alerts skip categories the user has disabled.
- Public profile pages render API-provided activity stats through
  `lib/profile-stats.js` so counts do not depend on how many feed cards have
  been loaded in the browser.
- The Void feed toolbar keeps the primary feed filter surface to `All` and
  `Following`. When `posts.expiration.enabled` is `false` (default), the main
  feed sorts by newest and omits the `Expiring Soon` selector. When enabled,
  Newest and Expiring Soon sorts use time only, never keep-alive or reply totals.
  Profile and thread pages handle personal post and reply views.
- `void-discovery.js` renders the public `/void/explore` and `/void/topic/{topic}`
  surfaces. By default Explore renders New arrivals, Topics, and People; Fading
  soon and Recently revived appear only when `posts.expiration.enabled` is `true`.
  Panels load independently so one failed request cannot blank the page; topic and
  account values are inserted as text, and every panel owns its retry, empty, and
  pagination state.
- Shared feed cards present the Like mutation as `Like` / `Liked` for permanent
  posts (`expiresOn` absent). When server-returned `expiresOn` is present, cards
  present Keep alive and show `+24h` after a server-confirmed mutation. Cards share
  a canonical post URL through the native share sheet or clipboard fallback.
- `home-feed.js` wires the signed-in Void composer preview mount. The preview is
  rendered client-side from draft text and does not store preview-only data.
  Infinite-feed load failures appear in the page alert, clear an empty feed's
  loading skeleton, and remain retryable. The shared infinite-scroll helper
  rejects malformed non-null cursors before changing pagination state.
- `user-feed.js` reports infinite-feed request failures in its accessible alert;
  later scroll or reload attempts can retry the failed page.
- API calls go through `lib/api.js` so auth headers, response parsing, and
  endpoint paths stay consistent.
- `lib/util.js` owns shared `@username` mention and HTTP/HTTPS URL linking;
  page modules should use it before rendering user-authored text so profile and
  external links behave consistently.
- `whats-for-lunch.js` lets visitors choose browser geolocation or a ZIP code,
  keeps cuisine and radius filters hidden behind an obvious toggle by default,
  keeps "Try 3 more" as the primary page action, groups filters, location, and
  Lunch with Friends tools into a secondary tabbed control area, loads three restaurants
  from the WFL nearby API, preserves anonymous picks for at most 30 minutes as
  restaurant IDs plus an optional ZIP (never coordinates or full restaurant
  payloads), saves filters for signed-in users, creates
  shareable voting sessions for logged-in users, polls active sessions for
  restaurant/vote changes, links vote usernames to public profiles, lets session-link visitors join after authentication,
  lets signed-in users set `UP` or `DOWN` restaurant votes with accessible thumb
  controls, lets signed-in users favorite restaurants, links cards to restaurant profile pages, replaces
  the card list with a loading wheel while "Try 3 more" fetches new picks, shows
  explicitly opened archived shared sessions as read-only, discards archived
  sessions restored implicitly from saved browser state, starts fresh picks when
  selection controls are used from an archive, permits only the host to request
  new picks in an active shared session, and only re-queries when the user clicks
  "Try 3 more", applies filters, changes
  ZIP/location, or an admin deletes a restaurant.
- Restaurant profiles render their complete public content and validated
  HTTP(S) website links on the server. `restaurant-profile.js` makes no
  anonymous detail request; for signed-in visitors it progressively adds only
  personal vote and favorite controls, with failures isolated to that panel.
- `zip-coordinates.js` renders the Tools ZIP coordinate lookup page around
  `GET /api/location/zip/{zipCode}`, including ZIP normalization, inline errors,
  result fields, and copyable API/curl output. Clipboard failures are reported
  in the page alert region.
- `vin-decoder.js` validates VIN length and allowed characters in the browser
  before sending a decode request, then renders summary, JSON, and curl output.
  Its JSON/curl copy controls report clipboard failures in the page alert region.
- `canes-box-tracker.js` renders the Tools Raising Canes Box Index page around
  the public history API, including month-over-month and year-over-year percent
  indexes, verified latest average price, data-quality counts, metro sample
  source/Central-time collection date, clickable metro trend selection, a
  copyable official GraphQL API `curl` for the selected tracked store, and
  lightweight inline SVG trend charts for both the overall index and selected
  metros. The national chart redraws when its container changes width and keeps
  keyboard focus on the same data point. Copy failures, including unavailable Clipboard API access, appear in
  the page alert region.
- `post.js` renders the `/p/{id}` Spectral Thread page. It loads the selected
  post and thread data, fills root/parent context echoes, applies selected-post
  detail styling through the shared feed renderer, renders the nested Signal
  Rail and previous/next thread links through `lib/thread-navigation.js`, wires
  newest-reply jumping and collapsible reply branches, wires the compact reply
  composer, and renders replies as a timeline.
- Feed-rendering pages initialize `lib/image-lightbox.js` so direct image and
  animated GIF links open in a shared preview dialog and broken external images
  fall back to a source link instead of leaving empty space. Preview images and
  fallback source links activate only for absolute HTTP(S) values; malformed,
  relative, protocol-relative, and other-scheme values stay non-clickable.
- Feed-rendering pages initialize `lib/lazy-media.js` after rendering post
  cards so rich iframes defer their `src` until they are near the viewport.
- `wfl-list.js` renders the WFL secondary pages for favorites and the public Top
  10 Liked list, whose server order is approval percentage, vote count, then
  stable restaurant ID. Signed-in members receive accessible binary vote
  controls on both lists. Each card owns its pending/error state and ignores
  stale responses from earlier clicks; anonymous Top Liked uses only the public
  list response and never fetches per-restaurant details.
- `user-feed.js` renders public profiles and exposes signed-in mute/block
  actions for other users.
- `back-office.js` gates the Back Office to admins, renders report/user queues
  with repeat-report context, supports user status changes/role
  promotion and shared-folder capability controls, and exposes practical admin operations such as Location Census ZIP
  coordinate import, paged/searchable WFL inventory and duplicate previews,
  WFL import, Raising Canes Box Index collection and
  datapoint review, and vehicle VIN maintenance.
- `command-center.js` verifies the account role before it reveals the Command
  Center section in Back Office. The bookmark scroll waits for both page modules.
  The module renders protected host metrics, explicit
  stale/unavailable states, 15-minute sparklines, delayed logs, and challenged
  fixed recovery actions. It polls at five seconds with bounded backoff, pauses
  while the tab is hidden, serializes overlapping requests, and uses abortable
  generations so stale snapshot or log responses cannot overwrite newer state.
- Command-center log filters invalidate the cursor generation; literal search is
  debounced, pause suppresses log reads, and clear affects only visible rows.
  Logs are appended with DOM `textContent`, copied from visible row text, and
  never rendered as HTML. Server reset responses replace the visible tail.
- The native action dialog obtains a fresh challenge before opening and clears
  the password, confirmation phrase, required phrase, status, and challenge on
  every close or cancel path. Only restart site, restart computer, and shut down
  computer are challenge buttons; cancellation appears only for a cancellable
  pending machine action.
- `lib/command-center.js` owns pure metric formatting, unavailable semantics,
  polling/backoff decisions, cursor-generation decisions, text-only log copying,
  dialog clearing, and countdown helpers. Any 401 or 403 tears down and hides
  the console, including replies from stale requests. Back Office owns page denial.
- `shared-folder.js` owns the Shared Folder shell: it redirects visitors without a browser session marker,
  checks the current account's effective shared read capability, renders relative-path breadcrumbs
  and accessible button controls, copies same-origin `/shared?path=` links with actionable
  live-status feedback when the Clipboard API is unavailable or rejects the write, starts native
  attachment downloads and hands audio/video selections to the site-wide player without Blob buffering,
  and inserts text previews only
  with `textContent`. Before assigning a protected native URL it waits for the root-scoped
  shared-folder service worker to control the page; 401 redirects to login and 403/revocation is
  shown inline. The worker handles only the exact versioned shared-folder API prefix and forwards the original
  cookie-authenticated request with its `Range` and credentials mode intact and
  `cache: 'no-store'`; it never receives, stores, or attaches a bearer token.
  Folder navigation replaces only the breadcrumbs, toolbar, and entry list. Its semantic global-search form validates the
  recursive response before rendering, labels each result with its parent path as text, reports server-side result caps,
  cancels stale requests, and restores the active folder when cleared. Browser history restores folders without a page
  reload, and a navigation generation guard prevents slower stale responses from replacing the
  latest folder.
  Text and native-stream 401/403 responses use one actionable
  access-loss handler. Its root bootstrap script is intentionally public for exact anonymous
  `GET /shared-folder-auth-sw.js` so installation can happen before login; all
  shared-folder API requests stay protected. Write-capable users can create folders, rename, move,
  explicitly replace, and delete entries with observed tokens. The same module owns resumable
  8 MiB chunk uploads, SHA-256 chunk digests, progress, cancel, drag/drop, explicit replacement,
  and refresh recovery from non-secret local session metadata; terminal sessions clear that local
  record. The shared nav adds Shared Folder to the alphabetized Tools menu only after the
  current-account API reports effective read access.
- `components/site-media-player.js` owns the single audio/video element in the top document. It
  renders accessible adaptive controls in a fixed bottom bar, shows video pixels there, and reuses
  the existing authenticated direct-stream and progressive transcoding paths. It stores only the
  current file descriptor, timestamp, play state, speed, mute state, and volume in same-tab
  `sessionStorage`; it never stores a token or prepared stream URL. Refresh restores and seeks the
  secure source before attempting to continue playback. If autoplay policy blocks that attempt,
  the next page gesture resumes it without losing the saved playing intent. Audio tags provide an
  optional title, artist, album, embedded cover, and Media Session presentation; missing or invalid
  tags leave the filename and music-note fallback intact. Radio completion immediately syncs and
  starts the server-selected next track; close, item completion, logout, malformed state, and
  access loss clear the record. While media is active, ordinary
  same-origin link clicks load a full-page content frame above the original document, so existing
  server-rendered pages and their scripts keep working without replacing the player. The top URL,
  title, Back/Forward history, logout, and access-revocation behavior remain synchronized. External,
  download, new-tab, modifier, hash-only, and API links retain browser-owned behavior.
- `music.js` and `lib/music.js` own the access-aware `/music` hub. They validate catalog, queue,
  and playlist responses before rendering; expose catalog playback, the global station and queue,
  favorites, radio exclusions, shared playlists/history, and writer-only metadata editing with
  undo; fetch All Music, Favorites, and playlists as stable 50-track server pages with full-result
  totals and facets; and delegate every track to the existing top-document media owner. Catalog
  page changes replace only result DOM and never constrain the server-owned radio pool or replace
  the active media node. The player expands on
  `/music` and compacts on other routes by changing presentation only, so the active media node is
  never replaced during navigation.

## Design Notes

- Keep page modules thin. If two pages need the same behavior, move the behavior
  into `lib` or `components` instead of copying it.
- Avoid broad global state. Prefer module-local state and explicit callbacks.
- Keep browser alerts out of new shared code when practical; page modules should
  render errors into page-specific alert containers.
- Browser-side regression tests live under `website/src/test/js` and run through
  `./gradlew :website:jsTest` without adding an npm workflow.

## Update This Doc

Update this README when browser module ownership, shared entry behavior, or
frontend directory structure changes.

## Website Monitor

`site-monitor.js` owns the private pilot workspace at `/site-monitor`, using
`API.siteMonitor` and shared auth/CSRF fetch helpers. Remote labels and observations
are escaped, mutation controls retain disabled states after failures, and reports
use protected plain-text attachment routes. The public shell explains pilot caps,
bounded coverage, dashboard-only results and deferred billing/email delivery.

### Survive island

`survive-main-menu.js` manages the two Main Menu pages and remembers the cursor on each.
Left and Right change pages from the category list. Up and Down browse the active window.
Confirm enters a category or advances from a carried item to its available commands.
Cancel backs out one level, including the item drop confirmation. The controller uses the
same navigation as the keyboard. The page arrows also support the mouse.
Each category has a Back button that returns the cursor to its row. In Items,
Confirm on a stack moves to its first available command and Cancel from a command
returns to the stack. Confirming a drop still requires a separate decision.

The North Gate ruin uses a continuous arch behind its face stones. Recessed joints
and staggered wall courses give the masonry visible depth without adding a texture
or changing the opening over the trail.

The North Gate stream uses the terrain's bed depth to shade its water. The
shallows show stone beneath the surface, ripples flow along the channel, and a
shadow dims the water under the bridge's planks and timber supports. The
material reuses the island's stone texture.

Woodland trees use continuous bark across bent trunk rings. The roots sink into
the terrain, with greener bark at the base and exposed root ridges on broadleaf
trees. Branch heights and spread vary deterministically with each tree.
Pines use shallow, tapering tiers with a painted needle bough. Broadleaf crowns
and underbrush use the leaf cutout. Both regions share one foliage atlas and
the same scenery buffer.

The desktop Main Menu switches between the browser-filling game and the site
page view without resetting the session.
The North Gate waystation uses roof courses and a cloth pennant to mark the
staffed building. The keeper wears a mantle and cap distinct from the player.
At night, the waystation lantern lights the entrance with a warm pool of light.
Cool ambient lighting and horizon haze distinguish night from dusk across the
terrain and water.
The North Gate road has grouped verge plants outside the walking line.
Enemy counter animation follows a confirmed hit or spent guard in the combat
snapshot. The player's attack pose stays separate, and reduced motion disables
the counter lunge.
Engaged players use a ready stance and carry their weapon in hand between
confirmed actions. Disengaging restores the idle pose and stowed weapon.

Items lists carried resources and packed weapons, supports sorting, and keeps
the selected item across refreshes. Use Food sends the existing Eat action.
Equipment → Main uses the same confirmed action
path as field commands to equip or remove gear. Polls preserve the weapon
buttons while the pack is unchanged.

Movement responses can include a claimed roaming animal. Party members in range
can Engage it through Commands. Other players can select and Check the claim,
and Hunt considers only free animals. Participants read the shared health from
their game snapshots.
The island resolves a body click against the last rendered frame using a
one-pixel depth buffer allocated on the first pick. Scenery and nearer actors
occlude targets. Dragging or cancelling a pointer gesture leaves selection alone.
Tab and Shift+Tab wrap through visible targets. Escape on the canvas clears the
field selection and lets the next Tab move keyboard focus out of the viewport.
F8 selects the closest creature or NPC with a visible field label. L, keypad *
or a left-stick click locks the camera to the selected actor, including from
Commands. The player can walk up to it and Engage with the same camera lock.
Unlock to cycle again. Losing the actor or pressing Home releases the lock.
The combat snapshot identifies the animal before the next movement reply, so
the roaming label and body give way to one combat marker and model.
Commands uses the weapon skill name returned by the game snapshot. Impact
opening and closing messages use the existing chat event stream.
The Waystation Keeper uses the same field targeting controls as creatures.
The island exposes Talk within the server-supplied range, and assignment
progress appears in chat.

The Main Menu Party window sends invitation and membership commands through the
same request path as game actions. Its roster and chat notices come from the
requesting survivor's snapshot. Polls preserve the selected invite recipient.

`survive-world-model.js` owns display-only landmark filtering, camera projection and
movement prediction. The sky dome has its own material so its lower hemisphere uses the same horizon color as the upper sky. `survive-world-art.js` generates terrain, layered tree
crowns, underbrush and actor
meshes. `survive-world-materials.js` loads original grass, path, mossy stone,
bark and foliage images from `static/images/survive` into WebGL textures.
`survive-authored-actors.js` samples textured adventurer and wildlife animation
clips and attaches tools to the sampled hand. It bakes smooth adventurer shading
once on load and preserves hard edges between steeply angled faces.
`survive-world-actors.js` supplies
the fallback models. `survive-world-props.js`
builds the shelters, boats and resource-site props used by the same renderer.
The fishing bank groups textured rocks, driftwood and bent reeds around the dock,
leaving the central approach open. These props share the static scenery buffer.
Sand extends below the ocean surface and darkens near the waterline.
`survive-three-renderer.js` is the default renderer for Survive using self-hosted vendored Three.js `0.169.0` (`js/vendor/three.module.min.js`, MIT license in `js/vendor/three-MIT.txt`). It configures `PCFSoftShadowMap`, `ACESFilmicToneMapping`, `SRGBColorSpace`, West Ronfaure phase lighting, `FogExp2`, a custom half-res bloom pass with direct-render fallback, `cameraMatrix` projection parity, and occluded `THREE.Raycaster` picking. `survive-three-scenery.js` builds the `terrainHeight`-based `-82..82` m terrain with steep-slope rocky cliffs, distant ridge ring, painterly sky dome, instanced Ronfaure pines, oaks, swaying grass, beveled North Gate arch, Waystation, bridge, campfire, docks, and animated water. `survive-three-actors.js` drives shadow-casting normal-lit actors from baked JSON clips and painted atlas (`paintAdventurerFace`, `paintAdventurerGear`), weapons, fishing line/bobber, shelters, boats, target ring/chevron, `THREE.Points` motes, and radial strike flashes. `survive-world-renderer.js` remains intact for legacy unit tests.
`survive-audio.js` synthesizes procedural Web Audio SFX (`cursor`, `confirm`, `cancel`, `lock`, `attack`, `weaponSkill`, `hit`, `victory`, `gather`, `bite`) and phase ambience, persists mute state in `localStorage` under `survive.audio.muted`, cleans up on `dispose()`, and no-ops safely when `AudioContext` is unavailable.
After uploading the scenery it keeps the GPU buffer and its vertex count.
Renderer initialization rebuilds the scenery when a new context is needed.
The starting campfire uses one camera-facing quad for soft flames and embers.
Local firelight falls off around the pit, and reduced motion freezes the effect.
`survive-dynamic-mesh.js` reuses typed vertex and GPU buffer capacity across frames.
`survive-world.js` owns scoped keyboard and controller movement, camera input,
sequenced presence pulses, timeout/backoff, player labels and frame/listener cleanup.
Nearby survivors render their confirmed main weapon, engagement and guard stance
from the presence response. Standing combat poses stay visible with reduced motion.
Equipment and weapon item details display the server-provided automatic attack delay.
Fishing projects a line and bite cue on the water and offers Reel In during the
server-timed window. The bobber remains visible when reduced motion is enabled.
The connection label uses the island-wide online count, independent of nearby poses.
Recent confirmed strikes animate once per attacker revision. Reduced motion
keeps the standing combat poses and suppresses strike playback.
The local attack animation uses the owner's confirmed cue, so an ally's hit
does not make the local adventurer swing.
`survive.js` still serializes durable survival commands. New presence uses the API
constants in `lib/api.js`; it never computes survival rewards. The SVG scene remains
the fallback for unavailable/lost WebGL. Labels use text nodes, never HTML.

`survive-world-feedback.js` renders the current enemy name, health and marker. Its heading distinguishes an available Engage from active automatic attacks.
The Chat log is the only surface for command results. Roaming animals interpolate
between server poses and approach the player visually on engagement.
`survive-action-pose.js` maps confirmed commands to timed body and tool poses.
Landed enemy counters add upper-body recoil to the local adventurer without
moving their feet. Blocked counters and reduced motion leave the body steady.
A confirmed victory keeps the defeated target visible briefly at the point of
contact. The target ring clears immediately, and reduced motion skips the fall.
Walking and action poses respect reduced motion.

The world target menu shows Check and the server-allowed combat commands for the
selected animal. The page refreshes at the next reported attack deadline during
engagement and on return to a visible tab. The server owns attacks, TP, and outcomes.

Survive's Main Menu opens with minus on the focused island or with its on-screen
control. Enter opens the contextual Commands window. Arrow keys move between
entries and Escape returns focus to the island. The read-only map shows landmarks
and the survivor's position. The date and time appear inside the viewport.

`survive-log.js` appends the shared world journal oldest first to the in-world
Chat log, using the server's event revision so repeated polls add nothing and
identical outcomes still appear separately. It classifies each line with
`classifySurviveLogLine` and assigns `data-kind` (`combat-out`, `combat-in`,
`heal`, `party`, or `system`). Check and command errors add local
lines. The log holds up to 60 lines and follows new entries only when already at
the bottom. Plus or Expand opens a taller scrollback window.

`survive-controller.js` uses browser device signals for the phone-only gate.
Phones require the game shell to be the fullscreen element, native WebGL, and a
connected standard Gamepad API mapping. The left stick drives movement, the
right stick turns the camera, and the D-pad and face buttons reuse menu controls.
Leaving fullscreen or disconnecting stops phone input and movement pulses.
Desktop and laptop browsers support the same controller mapping alongside
keyboard and mouse in ordinary windows at any viewport width.

In the Survive viewport, Escape and controller B close the focused Main Menu panel
one level at a time and return focus to the row that opened it.

While the Survive item list has focus, controller D-pad Up and Down browse
items and update their details. At either end, the next press moves focus to
the neighboring menu control.

Arrow keys move between available buttons and summaries within the active
Survive menu panel, including the Main weapon picker.

Shared enemies use the attention leader's survivor ID to face that fighter's
interpolated pose. If the ally's pose is outside the visible area, the enemy
keeps its encounter heading.

Shared combat uses the acknowledged enemy position for both fighters.
Personal encounters retain the local approach animation.

Check stays available on a selected target during automatic combat. It reports
the enemy's current health and threat description in the chat log.

The Items panel confirms a permanent discard and shows the camp pack upgrade.
The server owns the pack capacity and validates the selected item.

The Survive camp menu lets players offer, review, and counter trades for supplies or packed weapons. Trade terms arrive through the normal survivor snapshot, and trade feedback goes to the participant's in-world chat log, including expiry or a partner leaving the camp roster.

The Trade menu uses the server-confirmed range flags in the survivor snapshot to filter recipients and to show when an open trade partner is out of range.
