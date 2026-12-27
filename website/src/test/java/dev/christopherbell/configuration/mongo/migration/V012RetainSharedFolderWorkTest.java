package dev.christopherbell.configuration.mongo.migration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import org.bson.Document;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.index.IndexOperations;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.UpdateDefinition;

@ExtendWith(MockitoExtension.class)
class V012RetainSharedFolderWorkTest {
  private static final Instant NOW = Instant.parse("2026-07-29T12:00:00Z");
  private static final String EXPECTED_CHECKSUM =
      "20b57d9152f4ea8b78f3de3b808325d195a9a864a5ace222c66954066228396a";

  @Mock private MongoTemplate mongo;
  @Mock private IndexOperations uploadIndexes;
  @Mock private IndexOperations mediaIndexes;

  @Test
  void backfillsOnlyCompletedAndTerminalWorkWithRetainedIdentity() {
    when(mongo.indexOps("shared_folder_upload_sessions")).thenReturn(uploadIndexes);
    when(mongo.indexOps("shared_folder_media_jobs")).thenReturn(mediaIndexes);
    when(mongo.find(any(Query.class), eq(Document.class),
        eq("shared_folder_upload_sessions"))).thenReturn(
            List.of(new Document("_id", "upload-1").append("state", "COMPLETED")
                .append("updatedAt", NOW)), List.of());
    when(mongo.find(any(Query.class), eq(Document.class),
        eq("shared_folder_media_jobs"))).thenReturn(
            List.of(new Document("_id", "media-1").append("status", "FAILED")
                .append("updatedAt", NOW)), List.of());

    V012RetainSharedFolderWork migration =
        new V012RetainSharedFolderWork(Clock.fixed(NOW, ZoneOffset.UTC));
    migration.apply(mongo);

    assertThat(migration.id()).isEqualTo("012-retain-shared-folder-work");
    assertThat(migration.checksum()).isEqualTo(EXPECTED_CHECKSUM);
    verify(uploadIndexes).createIndex(any());
    verify(mediaIndexes, times(2)).createIndex(any());
    ArgumentCaptor<UpdateDefinition> upload = ArgumentCaptor.forClass(UpdateDefinition.class);
    verify(mongo).updateFirst(any(Query.class), upload.capture(),
        eq("shared_folder_upload_sessions"));
    assertThat(upload.getValue().getUpdateObject().toString())
        .contains("deleteAt=2026-08-05T12:00:00Z");
    ArgumentCaptor<UpdateDefinition> mediaUpdate = ArgumentCaptor.forClass(UpdateDefinition.class);
    verify(mongo).updateFirst(any(Query.class), mediaUpdate.capture(),
        eq("shared_folder_media_jobs"));
    assertThat(mediaUpdate.getValue().getUpdateObject().toString())
        .contains("cleanupAfter=2026-07-29T13:00:00Z", "artifactsCleaned=false", "$unset");
    verify(mongo, times(2)).updateFirst(any(Query.class), any(UpdateDefinition.class),
        eq("shared_folder_radio"));
  }

  @Test
  void rejectsUnsupportedTerminalMediaStatus() {
    when(mongo.indexOps("shared_folder_upload_sessions")).thenReturn(uploadIndexes);
    when(mongo.indexOps("shared_folder_media_jobs")).thenReturn(mediaIndexes);
    when(mongo.find(any(Query.class), eq(Document.class),
        eq("shared_folder_upload_sessions"))).thenReturn(List.of());
    when(mongo.find(any(Query.class), eq(Document.class),
        eq("shared_folder_media_jobs"))).thenReturn(
            List.of(new Document("_id", "media-2").append("status", "UNKNOWN")
                .append("updatedAt", NOW)));

    V012RetainSharedFolderWork migration =
        new V012RetainSharedFolderWork(Clock.fixed(NOW, ZoneOffset.UTC));

    assertThatThrownBy(() -> migration.apply(mongo))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("UNKNOWN");
  }
}
