# Frontend Components

Owns reusable browser-side components shared across pages.

## What Lives Here

- `nav.js` renders the shared site navbar as a web component.
- The nav adapts to auth state, loads user/notification state, shows the three
  most recent notifications in the bell dropdown, can request browser
  notifications while the site is open, routes WFL session invite notifications
  back to `/wfl?session=...`, presents the Void feed as the top-level `Void`
  destination, and exposes the alphabetized Tools dropdown for Raising Canes Box
  Index, VIN Decoder, What's For Lunch, and ZIP Coordinates. Shared Folder joins
  that dropdown only after the current-account response proves effective read access.
- The notification bell and profile menu are mutually exclusive; opening one
  closes the other so the nav never stacks those popups.
- The shared nav uses one flat `void-console-nav` bar branded
  `christopherbell.dev` with plain `Tools`, `Void`, `Explore`, and `Messages`
  links plus a `Dark` / `Light` / `System` theme toggle (`.theme-toggle-btn`,
  backed by `lib/theme.js` and `theme-init.js`). The nav switches between
  `navbar-dark` and `navbar-light` to match the resolved theme. On `/survive`,
  the toggle is omitted and `survive.css` keeps its dark slate bar.
- Dropdowns use Bootstrap when present and include vanilla fallbacks for pages that do not load Bootstrap JavaScript.
- Profile, user profile, and messages pages rely on defensive wrapping/stacking rules in `main.css` so long usernames, timestamps, buttons, and message text do not overlap.
- `pubsub.js` provides lightweight cross-component events, especially auth login/logout updates.
- `blog.js` reads the public versioned blog API once, unwraps the standard response envelope, and renders configured post text without unsupported tag filtering.
- `gallery.js` reads the public versioned photo API, unwraps `payload.images`, and uses description, name, then `Gallery photo` as the image-alt fallback order.
- `site-media-player.js` owns the persistent audio/video bar, adaptive custom controls,
  same-tab refresh restoration with gesture fallback, validated audio-tag presentation, and the
  same-origin navigation shell used while media plays.

## Update This Doc

Update this README when shared component behavior, nav destinations, auth-state rendering, dropdown behavior, responsive layout rules, or pubsub events change.
