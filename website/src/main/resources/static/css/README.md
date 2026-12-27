# CSS

Owns site styling for server-rendered pages and frontend components.

## What Lives Here

- `survive.css` owns the desktop play view, responsive shared-world adventure, double-beveled translucent sapphire-indigo FFXI windows, animated menu cursors, floating text-shadowed nameplates, indigo Target Window, HP/TP gauge bars, color-coded chat log lines, sound toggle, survivor stats, camp, and Items list.
- The viewport vitals card uses the same responsive bounds for its optional party row.

- `main.css` is the primary shared stylesheet for `--cb-*` tokens, Bootstrap overrides,
  the dark minimalist site shell, navbar, command palette, auth, shared label/pill/empty-state
  primitives, WFL list vote controls, and responsive layout (`<= 45,000` bytes LF).
- `quiet.css` follows `main.css` on the homepage, Void feed and Box Index. It owns their
  navigation layout, theme overrides, paper texture and homepage directory. The bell and
  misty ridges use local masks so their ink follows the selected theme.
- `void.css` owns Void feed, composer, autocomplete, bookmark, post card, link preview,
  rich embed, thread, skeleton, and keyboard shortcut modal styles using `--cb-*` tokens.
- `profile.css` owns `/profile` and `/u/{username}` shell, card, chip, stat, detail grid,
  federation, and trust styles using `--cb-*` tokens.
- `back-office.css` owns the Back Office workspace, queues, metrics, activity audit, and
  detail drawer styles.
- `messages.css` owns the Messages Signal Bridge and Notifications center views.
- `tools.css` owns the public VIN Decoder, ZIP Coordinates, Raising Canes Box Index, and
  Website Monitor styles.
- `void-discovery.css` owns the public Void Explore and topic discovery surfaces using `--cb-*` tokens.
- `whats-for-lunch.css` owns the `/wfl` decision console, `/wfl/list` secondary nav and legacy
  lunch layout rules, accessible binary vote controls, and public restaurant-profile presentation
  using `--cb-*` tokens; `.wfl-list-card .lunch-vote-*` remains in `main.css`.
- `command-center.css` owns the Command Center controls within Back Office using `--cb-*` tokens.
  `main.css` supplies the shared page shell.
- `shared-folder.css` owns the authenticated Shared Folder explorer using `--cb-*` tokens.
- `site-media-player.css` owns the persistent site media player and navigation
  frame using `--cb-*` tokens; its loader adds the stylesheet only when the player runtime is needed.
- `music.css` owns the three-pane desktop and stacked mobile Music hub using `--cb-*` tokens,
  including its track, playlist, queue, filter, numbered pagination, dialog, and notification surfaces.
- `thebell.css` styles the archived The Bell pages.

## How It Works

- Current templates should use `main.css`; feature pages add their dedicated
  stylesheet when their class family is not shared site-wide.
- `main.css` imports the pinned, application-served Bootstrap 5.3.8 WebJar once; current templates must not add a second Bootstrap stylesheet or a Bootstrap CDN URL.
- Shared components and page modules rely on stable class names in `main.css`.
- The shared nav uses `.void-console-nav` classes for one flat dark `navbar-dark` bar
  branded `christopherbell.dev`, plain nav links (`Tools`, `Void`, `Explore`,
  `Messages`), clean auth actions, dark dropdowns, and notification/profile menu
  styling. The `Signal Online` status strip, blinking dot, and boxed brand mark
  were removed.
- The homepage uses `.home-tools` and `.home-tool-*` classes for its quiet
  two-column typographic directory listing `/void` alongside the six public tools
  without icon boxes or decorative arrows.
- `survive.css` explicitly overrides `body.survive-page`, its minimal navbar, its
  light mobile `.navbar-toggler-icon`, and its footer back to dark slate so the
  FFXI game interface remains visually isolated from the light site theme.
- The Void feed composer uses `.composer-preview-*` classes for the live draft
  preview, including mention links, clickable URLs, and shared rich media embeds.
- Void survival messaging uses `.void-rules`; feed cards use
  `.post-keep-alive-btn`, `.keep-alive-count`, and `.keep-alive-feedback` for the
  server-confirmed 24-hour extension state on desktop and mobile.
- Messages uses `.void-messages-*` classes in `messages.css` for the Signal Bridge
  layout: conversation rail, private thread panel, directional message
  bubbles, unread conversation highlighting, recipient suggestion listbox, and
  responsive one-column behavior.
- Notifications uses `.notification-center-*` and `.notification-settings*`
  classes in `messages.css` for the full Signal Log page and category preference panel. The nav
  bell keeps only the three most recent notifications and uses the compact
  notification dropdown rules near the shared nav styles.
- WFL Favorites and Top Liked retain their shared list classes in `main.css`,
  including wrapping, visible-focus binary controls scoped to list cards.
  Picks and restaurant profiles use `.lunch-void-*`, `.lunch-vote-*`, and scoped
  rules from `whats-for-lunch.css`; long vote totals wrap instead of widening
  mobile cards, without changing neighboring pages.
- ZIP Coordinates and Website Monitor use `.zip-coordinate-*` classes in `tools.css` for their
  lookup shell, result grid, and copyable endpoint output.
- Raising Canes Box Index uses `.canes-box-*` classes in `tools.css` for its
  public Tool shell, red/green month-over-month and year-over-year index cards,
  latest-price summary, responsive data-quality summary grids, chart panels,
  selected-metro trend panel, official API curl verification block, and
  clickable metro sample table.
- The `.command-*` classes in `command-center.css` style the initially hidden
  Command Center controls, the responsive telemetry grid, explicit
  available/stale/unavailable states, 15-minute sparklines, alert strip, delayed
  text log console, pending-action countdown, native accessible challenge dialog,
  and visually separate danger zone. Its responsive rules preserve readable log
  controls and action targets on narrow screens.
- Void-related templates opt into `void-shell-page`; `main.css` defines shared
  `--cb-*` dark minimalist default tokens (`#0f1115` canvas, `#161a20` surfaces,
  `#1e232b` subtle surfaces, `#f3f4f6` ink, `#262c36` borders, `#4fd1c5` accent,
  `#0f766e` solid button fill) plus `:root[data-theme="light"]:not(:has(body.survive-page))`
  light minimalist overrides (`#fafafa`, `#ffffff`, `#111827`, `#0f766e`).
  Every split feature stylesheet consumes these `--cb-*` tokens so the theme toggle
  updates the entire site cleanly while `/survive` stays dark.
- Bare-body templates (`error/404.html`, `photo/usage.html`, `void/login.html`,
  `void/sign_up.html`) inherit the dark minimalist `body` canvas and ink from
  `main.css`.
- Shared Void controls have explicit `:focus-visible` outlines so feed actions,
  menus, rich image triggers, thread controls, notification buttons, and avatar
  controls remain keyboard-visible.
- The `/p/{id}` post detail page adds the `void-thread-*` class family for the
  Spectral Thread layout: a centered single-column shell, sticky topbar, muted
  root/parent context echoes, selected-post hierarchy, nested Signal Rail,
  previous/next thread jump links, newest-reply and expand-all controls,
  collapsible reply branch controls, compact reply composer, and reply timeline
  connector. Mobile rules intentionally restore the avatar column and connector
  for this page after the broader feed mobile rules hide them elsewhere.
- Public profile cards use `.profile-trust-status` for mute/block feedback
  inside the same Void shell treatment as the rest of the profile page.
- The shared-folder portal uses `.shared-folder-*` classes in `shared-folder.css`
  for its keyboard-visible entry and
  mutation controls, two-column listing/preview surface, bounded text preview, upload picker,
  drag/drop state, progress/cancel controls, and single-column mobile layout below 768px.
- The site-wide media surface uses `.site-media-player-*` in
  `site-media-player.css` for its fixed audio/video controls and
  `.site-player-content-*` for the full-viewport navigation frame above it. A measured CSS custom
  property keeps framed pages clear of the player as audio/video height changes on desktop and mobile.
  Its `data-presentation` state enlarges the same player on `/music` and returns it to the compact
  site-wide bar elsewhere.
- Responsive rules live near the related component styles when possible. Broad
  page-level breakpoints are kept at the end of `main.css`.

## Design Notes

- Prefer stable grid/flex dimensions over content-driven alignment for repeated
  UI such as home tiles, post cards, message rows, and profile stat cards.
- Keep card radius at or below 8px unless an existing legacy page has its own
  visual language.
- Avoid one-off page overrides when a shared component rule can solve the same
  issue cleanly.

## Update This Doc

Update this README when stylesheet ownership, responsive layout strategy, shared
class contracts, or legacy stylesheet usage changes.

The Survive stylesheet also owns the responsive third-person WebGL viewport, projected
player and landmark labels, contextual actions, the read-only map, and the game calendar.
The projected fishing cue uses the passive label treatment and leaves input on the Commands window.
The canvas is focusable with visible focus; keyboard input is scoped to that canvas.
The viewport shows the enemy health display, a selectable target marker and the
contextual combat buttons. Command outcomes appear in the Chat log. Text controls
remain available when WebGL is inactive.
The world uses one column. The Main Menu, vertical Commands window, event log,
and HP/TP display sit over the canvas. The Main Menu and log flow normally in
the text fallback.
The Chat log keeps its header in view while the event lines scroll. Its expanded
mode opens over the viewport and uses the same event list as the compact window.
Wildlife labels distinguish hostile and passive animals by wording and color.
On phones the play shell hides the game until fullscreen and controller setup
are complete. Fullscreen uses the available viewport for the canvas and leaves
the existing HUD and game menus in view.

The Survive viewport vitals panel shows enemy attention during shared combat,
using the private enmity leader from the survivor snapshot.

The Survive Main Menu styles its page arrows and focused cursor inside the category window.
Its panel headings stay visible while scrolling. The item inspector groups the
selected stack, its description and the actions available for that stack.
It keeps its category list visible while the selected panel
opens beside it in the desktop world view. Narrow viewports and page view show
the same panel beneath its category.
