# christopherbell.dev

Personal website and application for Christopher Bell. The app is a Spring Boot
monolith with server-rendered Thymeleaf pages and browser-native JavaScript
served from Spring static resources.

This README is the root-level technical guide. A beginner should be able to use
it to run the app, understand the package layout, and know where to make common
changes.

## Tech Stack

- Java 25
- Spring Boot 4.1
- Gradle Wrapper
- MongoDB 8.3.2, or Docker with Compose
- Thymeleaf templates
- Vanilla JavaScript ES modules
- Bootstrap styles and local CSS

There is no npm build. There is no `package.json`. Do not run `npm install` for
this app.

## Project Layout

```text
.
|-- build.gradle.kts              # Root Gradle build configuration
|-- settings.gradle.kts           # Includes website and cbell-lib modules
|-- cbell-lib/                    # Shared Java library code
`-- website/                      # Spring Boot application
    |-- src/main/java/dev/christopherbell/
    |   |-- account/              # Signup, login, profiles, password reset
    |   |-- admin/                # Back Office activity and admin views
    |   |-- blog/                 # Config-backed blog content
    |   |-- canesboxtracker/      # Raising Canes Box Index weekly price tracker
    |   |-- configuration/        # Security, filters, app configuration
    |   |-- location/             # Imported ZIP coordinate reference data
    |   |-- message/              # Direct messages
    |   |-- notification/         # Notifications and mention alerts
    |   |-- photo/                # Photo gallery data
    |   |-- post/                 # Void posts, replies, likes, feeds
    |   |-- report/               # Post reporting and moderation
    |   |-- vehicle/              # VIN decoder and vehicle storage
    |   |-- view/                 # Page route controller
    |   `-- whatsforlunch/        # WFL restaurant import and suggestions
    `-- src/main/resources/
        |-- application.yml       # Default configuration
        |-- application-local.yml # Local profile overrides
        |-- static/               # CSS, JS, images
        `-- templates/            # Thymeleaf HTML templates
```

Most feature packages have their own `README.md`. Read the package README before
changing that feature, and update it when behavior or API contracts change.

AI coding agents should also read `AGENTS.md`. GitHub Copilot-style agents can
use `.github/copilot-instructions.md`, which points back to the same workflow.

## Modules

- `website` - the runnable Spring Boot web application.
- `cbell-lib` - reusable Java library code shared by the app.

The root Gradle build sets Java 25 for subprojects and enables JUnit Platform for
tests.

## Requirements

- Java 25 JDK
- MongoDB
- A shell that can run the Gradle wrapper

Optional for email/password reset work:

- Resend API key
- Verified sender domain

## Configuration

Spring loads configuration from:

- `website/src/main/resources/application.yml`
- `website/src/main/resources/application-local.yml`
- optional `.env` files from the repo root or `website/`
- environment variables

The default Spring profile is `local`.

Important local defaults:

- App port: `8081`
- Mongo database: `christopherbell`
- Mongo URI: `mongodb://localhost:27017`

Useful environment variables:

```bash
export SPRING_PROFILES_ACTIVE=local
export SPRING_MONGODB_URI=mongodb://localhost:27017
export APP_MAIL_ENABLED=false
export APP_JWT_SECRET=replace-with-at-least-32-random-characters
```

For local secrets, copy `.env.example` to `.env` and fill in values. Do not
commit `.env`.

## Run Locally

### Local MongoDB with Docker Compose

From the repository root, start the pinned MongoDB 8.3.2 service and wait for
Compose to report it healthy:

```bash
docker compose up -d mongodb
docker compose ps mongodb
```

The service listens only on `mongodb://localhost:27017` and stores data in the
`christopherbell_mongo_data` named volume. `docker compose stop mongodb` keeps
that data. To reset only this Compose project's local data, first confirm the
project and volume names, then run `docker compose down --volumes`.

### Isolated MongoDB for Candidate Verification (Windows)

Do not use the Compose volume for candidate verification. Start a fresh MongoDB
process with a unique temporary data directory, loopback binding, and an
OS-selected port. The candidate must use exactly profile `test` and database
`test`; that profile can pass V015 without a cutover ledger only while all
domain collections are empty and the remaining database state belongs to the
migration runner. Production and every other profile still require a genuine
`TARGET_ACTIVE` ledger.

`ops/local` automates this with PowerShell 7. Build the candidate, start it,
exercise it, then stop it:

```powershell
.\ops\local\Invoke-Gradle.ps1 :website:bootJar
$stateFile = Join-Path $env:TEMP 'christopherbell-candidate.json'
.\ops\local\Start-Candidate.ps1 -StateFile $stateFile
# Exercise the baseUrl recorded in the state file.
.\ops\local\Stop-Candidate.ps1 -StateFile $stateFile -LogDestination <evidence-folder>
```

`Start-Candidate.ps1` does the following:

- Finds `mongod.exe` on PATH or under the newest MongoDB Server install
  (`-MongodPath` overrides it).
- Starts it with a new `christopherbell-test-mongo-<guid>` data directory under
  the temp folder, bound to loopback on an OS-selected port. Ports 27017, 8080 and
  8081 are never used. It refuses a listener the launched process does not own.
- Starts `website\build\libs\website.jar` with exactly profile `test`, database
  `test`, a fresh JWT secret and a `cbell-jdk-<guid>` JDK socket directory.
  Those settings apply only to the candidate process; the calling shell's
  environment is restored.
- Waits for `/actuator/health/readiness` to report `UP`.
- Writes PIDs, ports, `baseUrl`, the database name, log paths and readiness to
  the state file. It writes the file even when startup fails, so the stop script
  can clean up.
- Accepts `-EnableFederationDiscovery`, which also enables federation discovery
  with a fresh key-encryption secret.
- Accepts `-WithTestAdministrator`, which creates one ADMIN account on startup
  through the test-profile `TestAdministratorBootstrap`, so admin routes and
  shared-folder grants can be exercised. The generated credentials go only to
  the candidate and to `test-administrator.json` inside the disposable MongoDB
  root, whose path the state file records. The stop script removes that file
  with the root.
- Accepts `-EnableSharedFolder`, which enables the shared folder with its
  shared and system roots inside the disposable root and a 1GB free-space floor,
  so shared-folder reads, grants and the recycle bin work locally.

`Stop-Candidate.ps1` does the following:

- Stops only the recorded process trees and reports whether their ports still
  have listeners.
- Optionally copies the candidate logs to `-LogDestination`.
- Removes only the two directories whose names and parents match what the start
  script generated.

Never point either script at a restored production database or an existing
production listener.

Database shape changes must be appended through the versioned migration runner;
never edit an applied migration ID or checksum. See the
[MongoDB migration runbook](docs/operations/mongodb-migrations.md).

With MongoDB running, start the app:

```bash
./gradlew :website:bootRun
```

Open:

```text
http://localhost:8081
```

For Windows PowerShell:

```powershell
.\gradlew.bat :website:bootRun
```

## Build

Build the application and run tests:

```bash
./gradlew :website:build
```

The runnable JAR is written under:

```text
website/build/libs/
```

Run a built JAR:

```bash
java -jar website/build/libs/<jar-name>.jar
```

## Test

Run the full test suite:

```bash
./gradlew test
```

> [!IMPORTANT]
> Every automated or manual test that accesses MongoDB must use the database
> named `test`. Never run tests against the local-development, staging,
> production, or any other database. Verify the active database configuration
> before starting a database-backed test.

Run only the website tests:

```bash
./gradlew :website:test
```

Run one test class:

```bash
./gradlew :website:test --tests dev.christopherbell.whatsforlunch.restaurant.RestaurantServiceTest
```

For quick JavaScript syntax checks, use Node directly. This is only a parser
check; it is not an npm workflow.

```bash
node --check website/src/main/resources/static/js/back-office.js
```

Run the browser-side JavaScript test suite through Gradle:

```bash
./gradlew :website:jsTest
```

This uses Node's built-in test runner against `website/src/test/js/*.test.js`.
Set `NODE_EXE=/path/to/node` when Node is not on `PATH`.

### Style Check

`check` runs Checkstyle (`config/checkstyle/checkstyle.xml`) on `website` and
`cbell-lib` main and test sources. It enforces the mechanical Chris Street Style
rules:

- braces on every `if`, `else`, `for` and `while` body;
- one statement per line;
- no star, redundant or unused imports;
- imported types instead of `java.`, `javax.` or `jakarta.` names written with
  their package.

Run it alone with `./gradlew checkstyleMain checkstyleTest`. Every Java source
is covered; fix a violation rather than suppressing it.

## Backend Architecture

`website` is one Spring Boot deployable organized as a modular monolith. Business
capabilities own their controllers, application/domain behavior, repositories,
persistence documents, and package documentation. `cbell-lib` contains only
domain-neutral behavior with multiple demonstrated consumers.

Capabilities migrate to closed Spring Modulith modules incrementally. A migrated
module exposes cross-module commands, queries, identifiers, result DTOs, semantic
failures, and non-critical events only through a named `api` package. Repositories,
Mongo documents, implementation services, mappers, and internal DTOs are never
module APIs. `permission` is account-owned. `view`, `admin`, and Spring bootstrap
may orchestrate module APIs; business modules may not depend on those layers.

Run the architecture gates with:

~~~shell
./gradlew :website:test --tests 'dev.christopherbell.architecture.*'
~~~

The checked-in ArchUnit store freezes legacy cross-area accesses. Normal test and
CI runs cannot create or update it. After a reviewed boundary repair, reduce the
store explicitly and inspect the diff before committing:

~~~shell
./gradlew :website:test \
  --tests dev.christopherbell.architecture.ModularMonolithArchitectureTest \
  '-Darchunit.freeze.store.default.allowStoreUpdate=true'
git diff -- website/src/test/resources/architecture-baseline
~~~

Accept only removed violations. Module diagrams and canvases are generated under
`website/build/spring-modulith-docs/` and are review artifacts, not tracked files.

## Frontend Architecture

Frontend files are plain browser assets. They are served directly by Spring from:

```text
website/src/main/resources/static
```

Important folders:

- `static/js/app.js` wires shared page behavior.
- `static/js/components/` contains reusable web components.
- `static/js/lib/` contains shared API paths, fetch helpers, feed rendering, and
  utilities.
- `static/js/*.js` page modules add behavior for individual pages.
- `static/css/main.css` contains application styling.

Templates live in:

```text
website/src/main/resources/templates
```

If you add a new page:

1. Add a Thymeleaf template in `templates/`.
2. Add a route in `ViewController` if needed.
3. Add a page script in `static/js/` if the page needs browser behavior.
4. Add shared API routes to `static/js/lib/api.js`.
5. Keep public/protected access rules aligned in `SecurityConfig`.

## Security

Authentication uses JWTs created by `PermissionService`. JWT signing uses the
stable `APP_JWT_SECRET` value so tokens remain valid across app restarts and
instances. Browsers receive the JWT only in an HttpOnly, SameSite cookie and
send the readable Spring CSRF cookie back as a header for mutations; explicit
bearer tokens remain available to non-browser API clients. API protection and
browser security headers are configured in `SecurityConfig`, with method-level
`@PreAuthorize` annotations enforcing feature permissions.

Browser login sends `X-CBELL-Browser-Session: cookie` to select the cookie-only
response. Existing API clients that omit the header continue to receive the JWT
payload for bearer authentication.

Public routes are listed in `SecurityConfig.PUBLIC_URLS`. Admin-only behavior
usually uses:

```java
@PreAuthorize("@permissionService.hasAuthority('ADMIN')")
```

When adding a public API endpoint, update both:

- `SecurityConfig.PUBLIC_URLS`
- the frontend API path in `static/js/lib/api.js`

## Main Features

- Accounts: signup, login, public profiles, follows, password reset.
- Void posts: posts, replies, likes, global feed, following feed, user feeds.
- Messages: user-to-user conversations.
- Notifications: unread counts, read state, mention notifications.
- Reports: users can report posts; admins resolve reports in Back Office.
- Back Office: admin queues and operations.
- Vehicles: VIN decoding, stored vehicles, NHTSA enrichment.
- Raising Canes Box Index: verified weekly Box Combo prices across configured metros.
- What's For Lunch: multi-metro restaurant import and nearby lunch suggestions.
- Photos and blog: content configured through application properties.

## Raising Canes Box Index

Raising Canes Box Index is a public Tool at `/canes-box-tracker`. A scheduled job
samples the configured store closest to each selected metro center once a week,
stores the per-metro results in MongoDB, and exposes chart history through
`GET /api/canes-box-tracker/2026-06-04/history`. The page shows a large percent
index comparing the latest verified weekly average with the previous verified
priced week.

Metro targets and the weekly schedule live under `canes-box-tracker` in
`application.yml`. The collector uses the official ordering API and admin
manual verification as reliable index sources. Public menu fallback URLs are
disabled by default because third-party menu pages can be stale; when enabled for
diagnostics, those matches stay provisional until an admin reviews them in Back
Office. Failed/rejected samples stay visible as excluded datapoints instead of
being averaged or fabricated. Public fallback prices below
`minimum-public-menu-price` are rejected as stale third-party menu data before
they appear on the tracker.

## What's For Lunch Data

WFL restaurant data is imported from OpenStreetMap through Overpass. The import
is leased across scheduled and admin triggers. Back Office requires a dry-run
preview and confirmation before applying a re-fetched, checksum-matched payload.
The default startup-validated coverage includes Austin, the San Francisco Bay
Area, New Orleans, and Dallas. Public WFL pages show source freshness and city
coverage without exposing operator or failure details.

The public WFL page asks for the browser location or a ZIP code and returns up
to three restaurant suggestions within the selected radius. Browser-location
searches use the provided coordinates; ZIP searches resolve the radius origin
from imported Location Census ZIP Code Tabulation Area coordinates. Both paths
still depend on saved restaurant coordinates, so run the import when local data
is empty or missing coordinates.

## Location ZIP Data

Location owns the reusable Census ZCTA coordinate reference data. Public lookups
use `GET /api/location/zip/{zipCode}` after an admin imports the bundled Census
dataset. The payload includes source and source year because the coordinates are
Census internal points, not USPS delivery geometry.

Import or refresh ZIP coordinates from Back Office or with:

```bash
curl -X POST \
  -H "Authorization: Bearer <admin-token>" \
  http://localhost:8081/api/location/zip/import/census
```

Admin preview endpoints (Back Office performs the corresponding confirmed apply calls):

```bash
curl -X POST \
  -H "Authorization: Bearer <admin-token>" \
  http://localhost:8081/api/whatsforlunch/restaurant/2026-07-26/import/openstreetmap/preview

curl \
  -H "Authorization: Bearer <admin-token>" \
  http://localhost:8081/api/whatsforlunch/restaurant/2026-07-26/dedupe-names/preview
```

## Common Development Tasks

Add or change an API endpoint:

1. Find the feature package under `website/src/main/java/dev/christopherbell`.
2. Update the controller and service.
3. Add or update request/response models under `model/`.
4. Update tests for the controller and service.
5. Add the frontend route in `static/js/lib/api.js` if browser code calls it.
6. Update the feature package README.

Add a field to a Mongo-backed model:

1. Update the entity in the feature `model/` package.
2. Update request/detail DTOs if the field is part of the API contract.
3. Update MapStruct mapper tests or service/controller tests.
4. Consider whether old documents need migration or default handling.

Change page behavior:

1. Find the template in `website/src/main/resources/templates`.
2. Find the page script in `website/src/main/resources/static/js`.
3. Keep reusable behavior in `static/js/lib` only if multiple pages need it.
4. Check browser syntax with `node --check`.

## Production

Use the [Linux runbook](docs/operations/linux-production.md) for the live site.
The [host release command](ops/production/linux/release.sh) checks main CI and the registry digest. A Linux system timer runs it without a signed-in operator.
Keep the retired Windows site, MongoDB and deployment task disabled.

### Historical Windows installation

The previous installation ran natively on Windows through the `MongoDB`,
`ChristopherBellDev`, and `cloudflared` Windows services. All three use
Automatic startup. WSL contains no website, database, proxy, tunnel, or
deployment dependency.

Production requires an explicit `SPRING_MONGODB_URI`; there is no localhost
fallback. Pre-refresh validation also requires a strong `APP_JWT_SECRET` and an
explicit mail policy. Use `APP_MAIL_ENABLED=true` with `RESEND_API_KEY` and
`APP_MAIL_FROM`, or `APP_MAIL_ENABLED=false` to intentionally disable delivery.
Startup applies immutable, leased MongoDB migrations before readiness. The
deployment candidate runs first against a verified backup restored into a
disposable database; it never starts against the live database. Back up before
migration releases; application rollback does not reverse data. See the
[MongoDB migration runbook](docs/operations/mongodb-migrations.md).

From an elevated PowerShell prompt, bootstrap and configure the runtime, then
install automatic deployment:

```powershell
.\prod.cmd install -CloudflareTokenPath C:\Secure\cloudflared-token.txt
# Edit C:\ProgramData\christopherbell.dev\config\deploy.json and app.env.
.\prod.cmd install -CloudflareTokenPath C:\Secure\cloudflared-token.txt
.\prod.cmd deploy
.\prod.cmd auto-install
.\prod.cmd verify-startup
```

The first `install` creates protected configuration examples and intentionally
stops until real paths, the smoke-account email, and secrets replace every
placeholder. On a fresh host, `CloudflareTokenPath` points to a temporary,
protected file containing only the rotated tunnel token; delete that file as
soon as installation succeeds. Existing cloudflared services do not require the
token again. `deploy` fetches the exact latest `origin/main` commit into a clean
detached Windows worktree, builds and tests it, backs up the live database,
restores that backup into a bounded disposable candidate database, and validates
the release on port 8081 against only that clone. Cutover stops the old writer
before the new release can run migrations against live data. Once the new
release is started, failures are forward-only: the website remains stopped and
unready for an operator to repair forward; deployment never restarts the prior
binary or automatically restores data. Candidate and production checks cover the
home, blog, WFL, Canes tracker, crawler metadata, ActivityPub NodeInfo, favicon,
liveness, and readiness routes. Protected `deploy.json` configuration lists both
`https://christopherbell.dev/` and `https://www.christopherbell.dev/` in
`publicUrls`; `publicUrl` remains the canonical `www` root. Existing protected
configurations that predate `publicUrls` derive the apex root from that canonical
`www` root in memory, so the first upgraded deployment does not require rewriting
the secret-bearing configuration file.

`auto-install` creates a hidden, noninteractive SYSTEM Scheduled Task that runs
at boot and once per minute. Each invocation checks the remote SHA once and
exits, so there is no persistent terminal process to interrupt or confirm.
Unchanged checks do not fetch, build, or restart the site. A changed SHA enters
the same locked deployment and forward-only cutover pipeline only after its
`CI Build` push run succeeded; until then `auto-status` reports `AWAITING_CI`,
or `CI_FAILED` for a red commit. No inbound webhook, GitHub runner, routine
administrator approval, or manual deployment command is required. An optional
`.\prod.cmd github-token-install -GitHubTokenPath <file>` records each attempt
as a GitHub `Production` deployment; see the
[Windows production runbook](docs/operations/windows-production.md#github-deployment-records).

Common operations:

```powershell
.\prod.cmd status
.\prod.cmd logs
.\prod.cmd releases
.\prod.cmd rollback
.\prod.cmd backup
.\prod.cmd mongo-inventory
.\prod.cmd auto-status
.\prod.cmd diagnostics
.\prod.cmd verify-startup
```

`auto-status` and `diagnostics` work without administrator rights. Standard
users and agents request `restart`, `backup`, `verify-startup`, `redeploy` or
`rollback` by merging a JSON file under [`ops/requests/`](ops/requests/README.md);
the SYSTEM poller runs each request once after CI passes and reports the result
in `diagnostics`. See
[Delegated Operations](docs/operations/windows-production.md#delegated-operations)
for what still needs an administrator.

`rollback` changes application release junctions only. Do not use it after an
incompatible migration has crossed the live migration boundary; repair forward
or perform an explicitly approved restore from the retained verified backup.

The `prod` Spring profile also enables Mission Control host integrations. It
sets `command-center.actions.mode=WINDOWS`, reads only the fixed WinSW service
log under `C:\ProgramData\christopherbell.dev\logs`, and invokes only the fixed
WinSW and Windows shutdown executables configured in `application-prod.yml`.
Local/default operation remains simulated. Before changing these paths, confirm
they still match the installed service layout; browser requests cannot supply or
override executable, service, or log paths.

Public crawler and availability contracts:

- `/robots.txt` and `/sitemap.xml` are public, deterministic, and revalidated.
- `/actuator/health/liveness` and `/actuator/health/readiness` are public and
  expose status without component details. The readiness group includes MongoDB.
- `/actuator/health` and component-specific health routes remain protected.
- `/actuator/info` is public and reports only build data; `build.version` names
  the running commit as `0.0.0-dev.<sha>`.
- Every response carries an `X-Request-Id` that matches the `requestId` field
  in the logs.
- Thymeleaf emits release-SHA-prefixed CSS, JavaScript, image, and favicon URLs;
  those responses use one-year immutable public caching, while direct
  unversioned paths use a bounded one-hour cache. Relative ES-module imports
  stay within the same versioned namespace.

### MongoDB Backups, Catalog, and Restores

Use the [Windows production runbook](docs/operations/windows-production.md) and
[MongoDB backup and restore runbook](docs/operations/mongodb-backup-restore.md).
Migration authoring and interrupted-start recovery are documented in the
[MongoDB migration runbook](docs/operations/mongodb-migrations.md).

Use the [MongoDB collection catalog][mongodb-collection-catalog] to understand
physical ownership and `prod.cmd mongo-inventory` for a metadata-only live
comparison.

[mongodb-collection-catalog]: docs/operations/mongodb-collection-catalog.md

## Troubleshooting

For production check the Linux runbook, guest readiness and public build revision.

Gradle on Windows fails with "A new daemon was started but could not be
connected to":

- Java 25 creates Unix-domain sockets for NIO pipes under `%TEMP%`, and some
  shells, such as sandboxed agent shells, cannot use them there.
- Run Gradle through `.\ops\local\Invoke-Gradle.ps1 <tasks>`. It sets
  `JAVA_TOOL_OPTIONS=-Djdk.net.unixdomain.tmpdir=<system-drive>\Temp\jdk-unix-sockets`
  for that Gradle run only. The daemon and its test JVMs inherit the setting.
- `GRADLE_OPTS` alone does not help, because it reaches only the Gradle client,
  not the daemon.

Static JS changes are not visible:

- Hard-refresh the browser.
- Restart `:website:bootRun` if template or server config changed.

## Repository Automation

Pull requests and main run the Java 25 build, browser tests and GitHub script
tests on Ubuntu. The image publisher waits for the build and Linux image checks.
CI caches Gradle and Pester 5.9.0, writes a test summary and retains failure
reports for 14 days. Browser tests write JUnit XML under
`website/build/test-results/jsTest/`.

GitHub Actions runs no Windows jobs. For changes to legacy Windows tools or
native filesystem support, run `.\gradlew.bat build` on Windows with Pester
5.9.0 to include the Windows Java, worker, installer and automation tests.

The `main` ruleset requires the `build`, `Analyze (java-kotlin)`,
`Analyze (javascript-typescript)`, `Analyze (actions)` and `dependency-review`
checks on a branch that is up to date with `main`. Renaming a workflow job or
the CodeQL matrix changes those check names, so update the ruleset in the same
change.

Dependabot does not update `gradle/verification-metadata.xml`. On a Dependabot
Gradle pull request, the Dependency Verification Metadata workflow regenerates
it with read-only permissions, lists the new components in its job summary and
uploads the file as an artifact. Review the components, then apply the file
with the commands in that summary; a person's push reruns the required checks.

Production Watch runs every 15 minutes and on demand. From outside the host it
checks readiness, `/`, `/blog` and `/actuator/info`, and whether `main` has gone more than 45 minutes without
going live, either after passing CI or because no CI run finished for it. If
GitHub never starts CI for a `main` commit, run **CI Build** on `main` from the
Actions tab; auto-deploy accepts that manual run. Failures open or update one `production-alert`
issue, and recovery closes it. GitHub disables scheduled workflows after 60
days without repository activity; re-enable it from the Actions tab if that
happens.

CodeQL analyzes Java changes and Dependency Review rejects newly introduced
high-or-critical vulnerable dependencies. Dependabot groups weekly Gradle and
GitHub Actions updates. Assigned, milestone, pinned, roadmap, security, and
codex active work is exempt from the documented stale windows. Because the
stale action cannot read GitHub pin metadata, apply the `pinned` label to every
pinned issue; the `roadmap` label protects roadmap work that does not use a
milestone.

### Disk-backed features

Music, Radio and Shared Folder ship with their backend and frontend switches
off. On Windows production, edit the protected config/app.env, using
ops/production/windows/config/app.env.example for the available settings.
Set APP_DISK_FEATURES_BACKEND_ENABLED=true to permit APIs and background jobs.
Set APP_DISK_FEATURES_FRONTEND_ENABLED=true to also show the browser pages and
controls. Set APP_MUSIC_ENABLED=true and APP_SHARED_FOLDER_ENABLED=true for the
features you want to run. A disabled backend takes precedence over both feature
settings and over browser visibility.

Set APP_SHARED_FOLDER_ROOT and APP_SHARED_FOLDER_SYSTEM_ROOT to distinct
absolute paths. The system root contains private state and shared-folder media
jobs. Music derives its library, artwork cache, media tools and metadata folders
from those roots by default. Override any of them with the corresponding
APP_MUSIC_*_ROOT variable in the example file.

Apply Windows changes with the supported prod.cmd deploy command. Deployment
stops and disables the media worker when the backend or Shared Folder is off.
When both are on, deployment provisions the configured roots and starts the
worker. Deployment also installs the pinned Music tools at the configured root.
Existing files stay in their configured folders. Local profiles use the
same keys in application.yml or environment overrides.
