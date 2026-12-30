package dev.christopherbell.admin.health;

import dev.christopherbell.libs.cache.CacheStats;
import java.time.Instant;
import java.util.List;

/**
 * Immutable admin-only runtime telemetry snapshot returned by Back Office Operations.
 */
public record AdminTelemetry(
    Instant capturedAt,
    JvmTelemetry jvm,
    List<CacheStats> caches,
    StorageTelemetry storage,
    DatabaseTelemetry database
) {
  public AdminTelemetry {
    caches = caches == null ? List.of() : List.copyOf(caches);
  }

  /** Storage health classification based on rounded used percentage. */
  public enum StorageHealthStatus {
    OK,
    WARN,
    CRITICAL,
    UNAVAILABLE
  }

  /** Database health classification for the active persistence probe. */
  public enum DatabaseHealthStatus {
    UP,
    DOWN
  }

  /** JVM memory, uptime, thread, and runtime capacity metrics. */
  public record JvmTelemetry(
      long heapUsedBytes,
      long heapCommittedBytes,
      long heapMaxBytes,
      double heapUsedPercent,
      long uptimeSeconds,
      String javaVersion,
      boolean virtualThreadsEnabled,
      int liveThreadCount,
      int availableProcessors
  ) {
  }

  /** Filesystem headroom metrics for the configured telemetry storage path. */
  public record StorageTelemetry(
      String path,
      long usableBytes,
      long totalBytes,
      long usedBytes,
      double usedPercent,
      StorageHealthStatus status
  ) {
  }

  /** Active persistence probe status, latency, and safe identity details. */
  public record DatabaseTelemetry(
      DatabaseHealthStatus status,
      long latencyMs,
      PersistenceIdentity identity
  ) {
  }
}
