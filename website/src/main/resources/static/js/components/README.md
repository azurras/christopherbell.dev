# Frontend Components

Owns reusable browser-side components shared across pages.

## What Lives Here

- `nav.js` renders the shared site navbar as a web component.
- The nav adapts to auth state, loads user/notification state, shows the three most recent notifications in the bell dropdown, routes WFL session invite notifications back to `/wfl?session=...`, presents the Void feed as the top-level `Void` destination, and exposes the alphabetized Tools dropdown for Raising Canes Box Index, Survive, and What's For Lunch (plus Back Office, Music, and Shared Folder when authorized and enabled).
- The notification bell and profile menu are mutually exclusive; opening one closes the other.
- The shared nav uses one flat `void-console-nav` bar branded `christopherbell.dev` with a `Dark` / `Light` / `System` theme toggle (`.theme-toggle-btn`, backed by `lib/theme.js` and `theme-init.js`).
- `pubsub.js` provides lightweight cross-component events, especially auth login/logout updates.
- `site-media-player.js` owns the persistent audio/video bar and navigation frame while media plays.

## Update This Doc

Update this README when shared component behavior, nav destinations, auth-state rendering, dropdown behavior, responsive layout rules, or pubsub events change.
