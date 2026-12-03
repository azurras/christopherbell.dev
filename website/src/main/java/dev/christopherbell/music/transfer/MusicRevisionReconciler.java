package dev.christopherbell.music.transfer;

import dev.christopherbell.music.metadata.MusicMetadataEdit;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.bson.BsonArray;
import org.bson.BsonDocument;
import org.bson.BsonInt64;
import org.bson.BsonString;
import org.bson.BsonValue;

/** Calculates exact changes without modifying the supplied Mongo snapshot. */
final class MusicRevisionReconciler {
  private static final String TRACK = "music_track";
  private static final String EDIT = "music_metadata_edit";
  private static final String RUNTIME = "music_runtime_state";
  private static final String OBSERVED = "observedToken";
  private static final String PENDING = "pendingObservedToken";
  private static final String REPLACEMENT = "replacementObservedToken";
  private static final String ALIASES = "priorReplacementTokens";

  private MusicRevisionReconciler() {}

  static List<Change> preview(
      List<BsonDocument> documents, MusicTransferInventory source,
      MusicTransferInventory destination, Instant fencedAt) {
    Map<MusicTransferInventory.Request, Pair> pairs = pairInventory(source, destination);
    Map<String, Track> tracks = new HashMap<>();
    Set<MusicTransferInventory.Request> used = new HashSet<>();
    Set<String> portablePaths = new HashSet<>();
    List<Change> changes = new ArrayList<>();
    for (BsonDocument document : documents) {
      if (TRACK.equals(text(document, "_kind"))) {
        String id = id(document);
        BsonDocument payload = document.getDocument("payload");
        String path = required(payload, "path");
        if (!portablePaths.add(path.toLowerCase(Locale.ROOT))) {
          throw invalid("Catalog paths collide on the Windows filesystem.");
        }
        var key = new MusicTransferInventory.Request(MusicTransferInventory.Role.TRACK, id, path);
        var file = pairs.get(key);
        boolean missing = present(payload, "missingSince");
        if ((file == null && !missing) || (file != null && missing)) {
          throw invalid("Music inventory does not agree with catalog file presence.");
        }
        var track = new Track(path, text(payload, OBSERVED), file,
            !missing && "READY".equals(text(payload, "indexStatus")),
            trustedDuration(payload), payload.containsKey("excludedFromRadio")
                && payload.getBoolean("excludedFromRadio").getValue());
        if (tracks.putIfAbsent(id, track) != null) {
          throw invalid("A Music track identity is repeated.");
        }
        if (file != null) {
          used.add(key);
          String artwork = text(payload, "artworkRevision");
          if (artwork != null && track.ready()) {
            requireAsset(pairs, used, MusicTransferInventory.Role.ARTWORK, artwork,
                artwork + ".jpg", null);
          }
          BsonDocument updated = document.clone();
          moveToken(updated.getDocument("payload"), OBSERVED, file);
          moveToken(updated.getDocument("payload"), PENDING, file);
          addChange(changes, document, updated);
        }
      }
    }
    for (BsonDocument document : documents) {
      switch (required(document, "_kind")) {
        case EDIT -> edit(document, tracks, pairs, used, fencedAt, changes);
        case RUNTIME -> runtime(document, tracks, changes);
        default -> {
          // Historical and unrelated records stay byte-for-byte intact.
        }
      }
    }
    if (!used.equals(pairs.keySet())) {
      throw invalid("Music inventory contains assets outside the reconciliation.");
    }
    return List.copyOf(changes);
  }

  private static Map<MusicTransferInventory.Request, Pair> pairInventory(
      MusicTransferInventory source, MusicTransferInventory destination) {
    var target = destination.entries().stream().collect(
        Collectors.toMap(MusicTransferInventory.Entry::request, entry -> entry));
    if (source.entries().size() != target.size()) {
      throw invalid("Source and destination Music inventories have different scopes.");
    }
    var pairs = new HashMap<MusicTransferInventory.Request, Pair>();
    for (var original : source.entries()) {
      var copy = target.get(original.request());
      if (copy == null || copy.size() != original.size() || !copy.sha256().equals(original.sha256())) {
        throw invalid("A copied Music file is missing or has different content.");
      }
      pairs.put(original.request(), new Pair(original, copy));
    }
    return pairs;
  }

  private static void edit(
      BsonDocument document, Map<String, Track> tracks,
      Map<MusicTransferInventory.Request, Pair> pairs, Set<MusicTransferInventory.Request> used,
      Instant fencedAt, List<Change> changes) {
    BsonDocument payload = document.getDocument("payload");
    String status = required(payload, "status");
    if ("PREPARED".equals(status)) {
      throw invalid("A prepared Music edit needs source recovery before transfer.");
    }
    if (!"APPLIED".equals(status) && !"UNDONE".equals(status)) {
      throw invalid("A Music edit has an unrecognized status.");
    }
    if (!"APPLIED".equals(status)
        || payload.getDateTime("expiresAt").getValue() <= fencedAt.toEpochMilli()) {
      return;
    }
    Track track = tracks.get(required(payload, "trackId"));
    if (track == null || !track.stageable(payload, REPLACEMENT)) {
      if (track != null) {
        rejectCollision(payload, REPLACEMENT, track.file());
      }
      return;
    }
    if (!track.path().equals(required(payload, "sourcePath"))) {
      throw invalid("The eligible Music edit names a different catalog path.");
    }
    var checksum = required(payload, "backupSha256");
    if (!MusicTransferInventory.isDigest(checksum)) {
      throw invalid("The eligible Music edit has an invalid backup checksum.");
    }
    requireAsset(pairs, used, MusicTransferInventory.Role.BACKUP, id(document),
        required(payload, "backupFileName"), checksum);
    BsonDocument updated = document.clone();
    BsonDocument target = updated.getDocument("payload");
    String incoming = required(payload, REPLACEMENT);
    if (!moveToken(target, REPLACEMENT, track.file())) {
      return;
    }
    BsonArray aliases = target.getArray(ALIASES, new BsonArray());
    if (!aliases.contains(new BsonString(incoming))) {
      aliases.add(new BsonString(incoming));
    }
    if (aliases.size() > MusicMetadataEdit.MAX_PRIOR_REPLACEMENT_TOKENS
        || aliases.stream().anyMatch(value -> !value.isString()
        || !MusicTransferInventory.isDigest(value.asString().getValue()))
        || aliases.stream().distinct().count() != aliases.size()) {
      throw invalid("Music undo history exceeds its safe bound.");
    }
    target.put(ALIASES, aliases);
    addChange(changes, document, updated);
  }

  private static void runtime(
      BsonDocument document, Map<String, Track> tracks, List<Change> changes) {
    BsonDocument updated = document.clone();
    BsonDocument payload = updated.getDocument("payload");
    switch (required(payload, "kind")) {
      case "QUEUE" -> {
        for (BsonValue entry : payload.getDocument("queue").getArray("entries")) {
          moveRuntimeToken(entry.asDocument(), tracks, false);
        }
      }
      case "RADIO" -> {
        var radio = payload.getDocument("radio");
        moveRuntimeToken(radio, tracks, "RADIO".equals(required(radio, "source")));
      }
      default -> throw invalid("A Music runtime record has an unrecognized kind.");
    }
    addChange(changes, document, updated);
  }

  private static void moveRuntimeToken(
      BsonDocument entry, Map<String, Track> tracks, boolean automaticRadio) {
    Track track = tracks.get(required(entry, "trackId"));
    if (track == null) {
      return;
    }
    if (track.stageable(entry, OBSERVED) && track.trustedDuration()
        && (!automaticRadio || !track.excludedFromRadio())) {
      moveToken(entry, OBSERVED, track.file());
    } else {
      rejectCollision(entry, OBSERVED, track.file());
    }
  }

  private static boolean trustedDuration(BsonDocument track) {
    BsonValue stored = track.get("durationSeconds");
    if (stored == null || !stored.isNumber()) {
      return false;
    }
    double duration = stored.asNumber().doubleValue();
    return Double.isFinite(duration) && duration > 0 && duration <= 86_400;
  }

  private static boolean moveToken(BsonDocument payload, String key, Pair file) {
    rejectCollision(payload, key, file);
    if (!file.source().token().equals(text(payload, key))
        || file.source().token().equals(file.destination().token())) {
      return false;
    }
    payload.put(key, new BsonString(file.destination().token()));
    return true;
  }

  private static void rejectCollision(BsonDocument payload, String key, Pair file) {
    if (file != null && !file.source().token().equals(file.destination().token())
        && file.destination().token().equals(text(payload, key))) {
      throw invalid("A stale Music reference collides with a destination revision.");
    }
  }

  private static void addChange(List<Change> changes, BsonDocument before, BsonDocument after) {
    if (before.equals(after)) {
      return;
    }
    BsonDocument payload = after.getDocument("payload");
    if (present(payload, "version")) {
      long version = payload.getInt64("version").getValue();
      payload.put("version", new BsonInt64(Math.incrementExact(version)));
    }
    changes.add(new Change(before, after));
  }

  private static void requireAsset(
      Map<MusicTransferInventory.Request, Pair> pairs, Set<MusicTransferInventory.Request> used,
      MusicTransferInventory.Role role, String id, String path, String checksum) {
    var key = new MusicTransferInventory.Request(role, id, path);
    Pair asset = pairs.get(key);
    if (asset == null || checksum != null && !checksum.equals(asset.source().sha256())) {
      throw invalid("An eligible Music record has a missing or incorrect private file.");
    }
    used.add(key);
  }

  private static String id(BsonDocument document) {
    return required(document.getDocument("_id"), "legacyId");
  }

  private static boolean present(BsonDocument document, String key) {
    return document.containsKey(key) && !document.get(key).isNull();
  }

  private static String required(BsonDocument document, String key) {
    String value = text(document, key);
    if (value == null || value.isBlank()) {
      throw invalid("A Music transfer record is missing a required field.");
    }
    return value;
  }

  private static String text(BsonDocument document, String key) {
    return present(document, key) ? document.getString(key).getValue() : null;
  }

  private static IllegalArgumentException invalid(String message) {
    return new IllegalArgumentException(message);
  }

  record Change(BsonDocument before, BsonDocument after) {}

  private record Pair(MusicTransferInventory.Entry source, MusicTransferInventory.Entry destination) {}

  private record Track(String path, String observed, Pair file, boolean ready,
      boolean trustedDuration, boolean excludedFromRadio) {
    boolean stageable(BsonDocument reference, String field) {
      return ready && file != null && file.source().token().equals(observed)
          && observed.equals(text(reference, field));
    }
  }
}
