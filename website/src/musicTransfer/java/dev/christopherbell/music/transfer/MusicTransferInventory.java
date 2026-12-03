package dev.christopherbell.music.transfer;

import dev.christopherbell.music.catalog.MusicFileRevision;
import dev.christopherbell.sharedfolder.fs.FencedFileFingerprint;
import java.io.IOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Immutable observations captured on one side of a stopped-writer transfer. */
record MusicTransferInventory(List<Entry> entries) {
  static final int MAX_ENTRIES = 100_000;

  MusicTransferInventory {
    entries = List.copyOf(entries);
    if (entries.size() > MAX_ENTRIES) {
      throw new IllegalArgumentException("Music inventory exceeds its record limit.");
    }
    Set<String> identities = new HashSet<>();
    Set<Request> requests = new HashSet<>();
    Set<String> paths = new HashSet<>();
    for (Entry entry : entries) {
      if (!requests.add(entry.request()) || !identities.add(entry.identity())
          || !paths.add(entry.request().role() + ":" + entry.request().relativePath())) {
        throw new IllegalArgumentException("Music inventory contains duplicate file identities.");
      }
    }
  }

  static MusicTransferInventory capture(Roots roots, List<Request> requests) throws IOException {
    if (requests.size() > MAX_ENTRIES) {
      throw new IllegalArgumentException("Music inventory exceeds its record limit.");
    }
    var result = new ArrayList<Entry>();
    for (Request request : requests) {
      var observed = FencedFileFingerprint.capture(roots.forRole(request.role()), request.relativePath());
      var revision = MusicFileRevision.observe(observed.attributes());
      result.add(new Entry(request, revision.size(), revision.token(),
          observed.identity(), observed.sha256()));
    }
    return new MusicTransferInventory(result);
  }

  enum Role { TRACK, BACKUP, ARTWORK }

  record Roots(Path tracks, Path backups, Path artwork) {
    Path forRole(Role role) {
      return switch (role) {
        case TRACK -> tracks;
        case BACKUP -> backups;
        case ARTWORK -> artwork;
      };
    }
  }

  record Request(Role role, String id, String relativePath) {
    Request {
      if (role == null || id == null || !id.matches("[A-Za-z0-9_-]{1,128}")
          || relativePath == null || relativePath.isBlank() || relativePath.length() > 4096) {
        throw new IllegalArgumentException("Music inventory request is invalid.");
      }
    }
  }

  record Entry(Request request, long size, String token, String identity, String sha256) {
    Entry {
      if (request == null || size < 0 || !isDigest(token) || !isDigest(sha256)
          || identity == null || identity.isBlank() || identity.length() > 256) {
        throw new IllegalArgumentException("Music inventory entry is invalid.");
      }
    }
  }

  static boolean isDigest(String value) {
    return value != null && value.matches("[a-f0-9]{64}");
  }
}
