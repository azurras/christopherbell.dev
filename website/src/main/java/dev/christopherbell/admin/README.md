# Admin

Owns back-office administration views, database readiness probes, and cross-feature admin operations.

## What Lives Here

- Admin activity recording and reads live under `activity`.
- Database connectivity and persistence identity readiness probes live under `health`.
- Admin-only runtime telemetry (`AdminTelemetry`, `AdminTelemetryService`, `AdminTelemetryController` at `GET /api/admin/telemetry/2026-07-29`, `Cache-Control: no-store`) also lives under `health`. It aggregates JVM metrics, `cbell-lib` `CacheStatsSource` snapshots, storage headroom, and backend-neutral database probes.
- Admin-facing DTOs under `model`.
- Cross-feature moderation/admin summaries, such as reports and recent operational state.
- Back Office work queues for reports and users.
- Back Office user moderation actions, including activation, suspension, and role promotion through the account update API.
- Back Office manages reports, users, moderation activity, and site operations.
  ADMIN accounts retain their role-based default access and the controls are checked but disabled; enabling write also enables read and removing read removes write.
- Back Office operations for Location Census ZIP coordinate imports, What's For Lunch imports/dedupe, and Raising Canes Box Index manual verification/collection.

## Update This Doc

Update this README when Back Office tabs, admin API payloads, readiness probes, or admin activity calculations change.
