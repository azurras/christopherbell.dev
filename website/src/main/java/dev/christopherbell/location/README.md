# Location

Owns reusable Location reference data and APIs.

## What Lives Here

- ZIP coordinate lookup API (`dev.christopherbell.location.api.ZipCoordinateLookup`), imports, parsing, and persistence under `zip`.
- Census ZIP Code Tabulation Area coordinate persistence in MongoDB.
- `zip.ZipCoordinateGazetteerReader`, which parses the bundled Census Gazetteer resource before imports mutate stored coordinates.
- `zip.ZipCoordinateService`, which validates ZIP and ZIP+4 lookup input and refreshes Census ZIP coordinate rows by ZIP key.
- `zip.LocationController`, which exposes only the admin-only Census import endpoint.

## ZIP Coordinates

- `POST /api/location/zip/import/census` is admin-only and refreshes Mongo rows from `location/2025_Gaz_zcta_national.txt`.
- The refresh reports processed, created, updated, unchanged, and deleted rows, plus source version, checksum, import time, and whether the run was a no-op.
- An unchanged dataset checksum skips all coordinate reads and writes. Stale deletes only target persisted Census rows.
- Internal consumers use `dev.christopherbell.location.api.ZipCoordinateLookup`.

## Consumers

What's For Lunch and Raising Canes Box Index use this service to resolve ZIP search origins.

## Update This Doc

Update this README when Location data sources, ZIP validation, import behavior, Location endpoints, or Location consumers change.
