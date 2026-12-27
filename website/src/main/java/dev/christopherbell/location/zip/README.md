# Location ZIP

Owns internal ZIP coordinate lookup and admin Census Gazetteer imports.

## What Lives Here

- `LocationController` exposes the admin-only Census import endpoint (`POST /api/location/zip/import/census`).
- `ZipCoordinateService` validates ZIP input, maps stored coordinates, and refreshes imported Census rows.
- `ZipCoordinateLookupAdapter` implements `dev.christopherbell.location.api.ZipCoordinateLookup`.
- `ZipCoordinateGazetteerReader` parses the bundled Census Gazetteer text file before database mutation.
- `ZipCoordinateRepository` owns MongoDB access for ZIP coordinate documents.

## Update This Doc

Update this README when ZIP lookup rules, import source parsing, endpoint behavior, or persistence rules change.
