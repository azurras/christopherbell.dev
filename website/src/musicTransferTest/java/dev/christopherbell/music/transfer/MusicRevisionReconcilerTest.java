package dev.christopherbell.music.transfer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.christopherbell.music.transfer.MusicTransferInventory.Entry;
import dev.christopherbell.music.transfer.MusicTransferInventory.Request;
import dev.christopherbell.music.transfer.MusicTransferInventory.Role;
import java.time.Instant;
import java.util.List;
import org.bson.BsonDocument;
import org.junit.jupiter.api.Test;

class MusicRevisionReconcilerTest {
  private static final String SOURCE = "a".repeat(64);
  private static final String DESTINATION = "b".repeat(64);
  private static final String CONTENT = "c".repeat(64);
  private static final String STALE = "d".repeat(64);
  private static final Request TRACK = new Request(Role.TRACK, "track-1", "song.mp3");
  private static final Request BACKUP = new Request(Role.BACKUP, "edit-1", "edit-1.backup.mp3");
  private static final Instant FENCE = Instant.parse("2026-12-03T00:00:00Z");

  @Test
  void movesCurrentReferencesButPreservesStaleEntriesAndAddsOnlyTheEligibleUndoAlias() {
    var catalog = row("music_track", "track-1", """
        {"path":"song.mp3","indexStatus":"READY","observedToken":"%s","durationSeconds":42.0,"favorite":true}
        """.formatted(SOURCE));
    var queue = row("music_runtime_state", "queue", """
        {"kind":"QUEUE","queue":{"entries":[
          {"trackId":"track-1","observedToken":"%s"},
          {"trackId":"track-1","observedToken":"%s"}]},"version":{"$numberLong":"7"}}
        """.formatted(SOURCE, STALE));
    var edit = row("music_metadata_edit", "edit-1", """
        {"trackId":"track-1","sourcePath":"song.mp3","status":"APPLIED",
         "expiresAt":{"$date":"2026-12-04T00:00:00Z"},"originalObservedToken":"%s",
         "replacementObservedToken":"%s","backupFileName":"edit-1.backup.mp3","backupSha256":"%s"}
        """.formatted(STALE, SOURCE, CONTENT));
    var before = List.of(catalog.toJson(), queue.toJson(), edit.toJson());

    var updates = MusicRevisionReconciler.preview(List.of(catalog, queue, edit),
        inventory(SOURCE, CONTENT, "source"), inventory(DESTINATION, CONTENT, "destination"), FENCE);

    assertThat(updates).hasSize(3);
    var catalogAfter = updates.get(0).after().getDocument("payload");
    assertThat(catalogAfter.getString("observedToken").getValue()).isEqualTo(DESTINATION);
    assertThat(catalogAfter.getBoolean("favorite").getValue()).isTrue();
    var editAfter = updates.get(2).after().getDocument("payload");
    assertThat(editAfter.getArray("priorReplacementTokens").get(0).asString().getValue())
        .isEqualTo(SOURCE);
    assertThat(editAfter.getString("originalObservedToken").getValue()).isEqualTo(STALE);
    var queueAfter = updates.get(1).after().getDocument("payload");
    assertThat(queueAfter.getInt64("version").getValue()).isEqualTo(8);
    var entries = queueAfter.getDocument("queue").getArray("entries");
    assertThat(entries.get(0).asDocument().getString("observedToken").getValue()).isEqualTo(DESTINATION);
    assertThat(entries.get(1).asDocument().getString("observedToken").getValue()).isEqualTo(STALE);
    assertThat(List.of(catalog.toJson(), queue.toJson(), edit.toJson())).isEqualTo(before);
  }

  @Test
  void rejectsAChangedCopyBeforePlanningAnyWrites() {
    assertThatThrownBy(() -> MusicRevisionReconciler.preview(List.of(),
        inventory(SOURCE, CONTENT, "source"), inventory(DESTINATION, STALE, "destination"), FENCE))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("different content");
  }

  @Test
  void rejectsAStaleQueueReferenceThatWouldMatchTheReturnVolume() {
    var catalog = row("music_track", "track-1", """
        {"path":"song.mp3","indexStatus":"READY","durationSeconds":42,"observedToken":"%s"}
        """.formatted(SOURCE));
    var queue = row("music_runtime_state", "queue", """
        {"kind":"QUEUE","queue":{"entries":[{"trackId":"track-1","observedToken":"%s"}]}}
        """.formatted(DESTINATION));
    var source = new MusicTransferInventory(List.of(new Entry(TRACK, 10, SOURCE, "left", CONTENT)));
    var destination = new MusicTransferInventory(
        List.of(new Entry(TRACK, 10, DESTINATION, "right", CONTENT)));

    assertThatThrownBy(() -> MusicRevisionReconciler.preview(
        List.of(catalog, queue), source, destination, FENCE))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("stale Music reference collides");
  }

  private static MusicTransferInventory inventory(String token, String checksum, String side) {
    return new MusicTransferInventory(List.of(
        new Entry(TRACK, 10, token, side + "-track", checksum),
        new Entry(BACKUP, 10, token, side + "-backup", CONTENT)));
  }

  private static BsonDocument row(String kind, String id, String payload) {
    return BsonDocument.parse("""
        {"_id":{"kind":"%s","legacyId":"%s"},"_kind":"%s","schemaVersion":1,"payload":%s}
        """.formatted(kind, id, kind, payload));
  }
}
