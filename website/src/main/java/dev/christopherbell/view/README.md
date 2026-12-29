# View

Owns server-side routing for HTML pages.

## What Lives Here

- Spring MVC routes that return Thymeleaf templates.
- `account` serves login, signup, password reset, and Void auth pages.
- `content` serves the home gateway (`/`), Back Office (`/back-office`), and `/report`.
- Back Office serves one data-free shell for administration. The page module verifies the administrator role before it loads private data, and private APIs enforce authorization independently.
- `content` serves `/shared` as a public, data-free shell.
- `tools` serves Raising Canes Box Index (`/canes-box-tracker`) and `/survive`.
- `voidroutes` serves Void, profile, messages, notifications, public user feeds, post pages, and `/void/topic/{topic}`.
- `/void/explore` permanently redirects to `/void` with the first `q` value if it is nonblank.
- `wfl` serves What's For Lunch, WFL restaurant profiles, favorites, and the canonical top-liked list; `/wfl/top-rated` permanently redirects to it.
- Dynamic public profile routes attach canonical social preview URLs for link unfurlers.
- Active `/p/{id}` pages derive bounded social metadata only after the post domain confirms the thread is still public.
- The shared frontend nav groups tool pages under the Tools dropdown.
- HTML templates use `templates/fragments/social-preview.html` for Open Graph, Twitter card, canonical URL, and description metadata.

## Update This Doc

Update this README when page routes, template names, public page access assumptions, or link preview metadata behavior change.
