# Music

Owns the private music catalog, playlists, metadata edits, queue/radio state, playback, and access
auditing.

## Update This Doc

Update this README when music ownership, adapter boundaries, or cutover verification behavior
changes.

Catalog scans and metadata edits refresh track metadata without replacing stored listener preferences.
Favorites and radio exclusions are initialized on first insertion and subsequently changed only by the
preference compare-and-set operation. Delayed successful probes, failed probes, and missing-file
marks preserve preferences accepted after their original catalog read.

## Linux Website Image

Build the website with the Docker target music to include the pinned Linux FFmpeg and FFprobe
packages. The default image stays available for deployments with Music disabled. The music target
enables tool verification but keeps existing Music and disk-feature settings.

Use the default ffmpeg and ffprobe command names with this target. The app verifies both executables
and their dependency manifest before enabling Music. The Linux image permits local media inputs
through the supported demuxers. Keep original tracks, metadata stage files and backup files on one
filesystem so metadata edits can use an atomic replacement.
