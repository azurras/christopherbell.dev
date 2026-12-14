package dev.christopherbell.music.metadata;

import java.time.Instant;
import java.util.List;
import org.springframework.data.annotation.Id;
import org.springframework.data.annotation.PersistenceCreator;
import org.springframework.data.annotation.Version;
import org.springframework.data.mongodb.core.index.Indexed;

/** Private checksum-bound backup and audit record for one applied metadata edit. */
public record MusicMetadataEdit(
    @Id String id,
    @Indexed String trackId,
    String sourcePath,
    String backupFileName,
    String backupSha256,
    String originalObservedToken,
    String replacementObservedToken,
    String originalAudioCodec,
    double originalDurationSeconds,
    String editedByAccountId,
    Instant createdAt,
    @Indexed Instant expiresAt,
    Status status,
    Instant undoneAt,
    @Version Long version,
    List<String> priorReplacementTokens) {

  public static final int MAX_PRIOR_REPLACEMENT_TOKENS = 8;

  @PersistenceCreator
  public MusicMetadataEdit {
    priorReplacementTokens = priorReplacementTokens == null
        ? List.of() : List.copyOf(priorReplacementTokens);
    if (priorReplacementTokens.size() > MAX_PRIOR_REPLACEMENT_TOKENS
        || priorReplacementTokens.stream().anyMatch(token -> !token.matches("[a-f0-9]{64}"))
        || priorReplacementTokens.stream().distinct().count() != priorReplacementTokens.size()) {
      throw new IllegalArgumentException("Music edit has invalid prior replacement tokens.");
    }
  }

  public MusicMetadataEdit(
      String id, String trackId, String sourcePath, String backupFileName, String backupSha256,
      String originalObservedToken, String replacementObservedToken, String originalAudioCodec,
      double originalDurationSeconds, String editedByAccountId, Instant createdAt, Instant expiresAt,
      Status status, Instant undoneAt, Long version) {
    this(id, trackId, sourcePath, backupFileName, backupSha256, originalObservedToken,
        replacementObservedToken, originalAudioCodec, originalDurationSeconds, editedByAccountId,
        createdAt, expiresAt, status, undoneAt, version, List.of());
  }

  boolean acceptsUndoToken(String requestedToken) {
    return requestedToken != null && (requestedToken.equals(replacementObservedToken)
        || priorReplacementTokens.contains(requestedToken));
  }

  public enum Status {
    PREPARED,
    APPLIED,
    UNDONE
  }

  public MusicMetadataEdit applied(String replacementToken) {
    return new MusicMetadataEdit(
        id, trackId, sourcePath, backupFileName, backupSha256, originalObservedToken,
        replacementToken, originalAudioCodec, originalDurationSeconds, editedByAccountId,
        createdAt, expiresAt, Status.APPLIED, null, version, priorReplacementTokens);
  }

  public MusicMetadataEdit undone(Instant now) {
    return new MusicMetadataEdit(
        id, trackId, sourcePath, backupFileName, backupSha256, originalObservedToken,
        replacementObservedToken, originalAudioCodec, originalDurationSeconds, editedByAccountId,
        createdAt, expiresAt, Status.UNDONE, now, version, priorReplacementTokens);
  }
}
