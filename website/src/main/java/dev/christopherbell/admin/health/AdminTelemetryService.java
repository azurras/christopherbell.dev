package dev.christopherbell.admin.health;

import dev.christopherbell.admin.health.AdminTelemetry.DatabaseHealthStatus;
import dev.christopherbell.admin.health.AdminTelemetry.DatabaseTelemetry;
import dev.christopherbell.admin.health.AdminTelemetry.JvmTelemetry;
import dev.christopherbell.admin.health.AdminTelemetry.StorageHealthStatus;
import dev.christopherbell.admin.health.AdminTelemetry.StorageTelemetry;
import dev.christopherbell.libs.cache.CacheStats;
import dev.christopherbell.libs.cache.CacheStatsSource;
import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.lang.management.MemoryUsage;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.file.FileStore;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.TimeUnit;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Aggregates read-only runtime telemetry for Back Office administrators.
 */
@Service
@Slf4j
public class AdminTelemetryService {
  private static final Duration PROBE_TIMEOUT = Duration.ofSeconds(2);
  private static final double STORAGE_WARN_THRESHOLD_PERCENT = 75.0;
  private static final double STORAGE_CRITICAL_THRESHOLD_PERCENT = 85.0;
  private static final double MIN_PERCENT = 0.0;
  private static final double MAX_PERCENT = 100.0;
  private static final int PERCENT_SCALE = 1;
  private static final String DEFAULT_JAVA_VERSION = "unknown";

  private final Clock clock;
  private final List<CacheStatsSource> cacheStatsSources;
  private final DatabaseConnectivityProbe databaseProbe;
  private final PersistenceIdentityProbe identityProbe;
  private final boolean virtualThreadsEnabled;
  private final String storagePath;

  /**
   * Builds the telemetry service from Spring-managed probes and configuration properties.
   */
  @Autowired
  public AdminTelemetryService(
      Clock clock,
      List<CacheStatsSource> cacheStatsSources,
      DatabaseConnectivityProbe databaseProbe,
      PersistenceIdentityProbe identityProbe,
      @Value("${spring.threads.virtual.enabled:false}") boolean virtualThreadsEnabled,
      @Value("${app.telemetry.storage-path:.}") String storagePath
  ) {
    this.clock = clock;
    this.cacheStatsSources = cacheStatsSources == null ? List.of() : List.copyOf(cacheStatsSources);
    this.databaseProbe = databaseProbe;
    this.identityProbe = identityProbe;
    this.virtualThreadsEnabled = virtualThreadsEnabled;
    this.storagePath = (storagePath == null || storagePath.isBlank()) ? "." : storagePath;
  }

  /** Captures one live snapshot across JVM, caches, storage, and persistence health. */
  public AdminTelemetry captureSnapshot() {
    Instant capturedAt = clock.instant();
    return new AdminTelemetry(
        capturedAt,
        captureJvmTelemetry(),
        captureCacheStats(),
        captureStorageTelemetry(storagePath),
        captureDatabaseTelemetry());
  }

  static double calculateUsedPercent(long usedBytes, long totalBytes) {
    if (totalBytes <= 0L || usedBytes <= 0L) {
      return MIN_PERCENT;
    }
    BigDecimal rawPercent = BigDecimal.valueOf(usedBytes)
        .multiply(BigDecimal.valueOf(100))
        .divide(BigDecimal.valueOf(totalBytes), PERCENT_SCALE, RoundingMode.HALF_UP);
    return Math.min(MAX_PERCENT, Math.max(MIN_PERCENT, rawPercent.doubleValue()));
  }

  static StorageHealthStatus classifyStorageStatus(double roundedUsedPercent) {
    if (roundedUsedPercent >= STORAGE_CRITICAL_THRESHOLD_PERCENT) {
      return StorageHealthStatus.CRITICAL;
    }
    if (roundedUsedPercent >= STORAGE_WARN_THRESHOLD_PERCENT) {
      return StorageHealthStatus.WARN;
    }
    return StorageHealthStatus.OK;
  }

  private JvmTelemetry captureJvmTelemetry() {
    MemoryUsage heapUsage = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();
    long heapUsedBytes = Math.max(0L, heapUsage.getUsed());
    long heapCommittedBytes = Math.max(0L, heapUsage.getCommitted());
    long heapMaxBytes = heapUsage.getMax();
    double heapUsedPercent = heapMaxBytes > 0L
        ? calculateUsedPercent(heapUsedBytes, heapMaxBytes)
        : MIN_PERCENT;
    long uptimeMillis = Math.max(0L, ManagementFactory.getRuntimeMXBean().getUptime());
    long uptimeSeconds = TimeUnit.MILLISECONDS.toSeconds(uptimeMillis);
    String javaVersion = System.getProperty("java.version", DEFAULT_JAVA_VERSION);
    int liveThreadCount = ManagementFactory.getThreadMXBean().getThreadCount();
    int availableProcessors = Runtime.getRuntime().availableProcessors();
    return new JvmTelemetry(
        heapUsedBytes,
        heapCommittedBytes,
        heapMaxBytes,
        heapUsedPercent,
        uptimeSeconds,
        javaVersion,
        virtualThreadsEnabled,
        liveThreadCount,
        availableProcessors);
  }

  private List<CacheStats> captureCacheStats() {
    List<CacheStats> collected = new ArrayList<>();
    for (CacheStatsSource source : cacheStatsSources) {
      if (source == null) {
        continue;
      }
      List<CacheStats> stats = source.cacheStats();
      if (stats != null) {
        collected.addAll(stats);
      }
    }
    collected.sort(Comparator.comparing(CacheStats::name));
    return List.copyOf(collected);
  }

  private StorageTelemetry captureStorageTelemetry(String rawPath) {
    String displayPath = rawPath == null || rawPath.isBlank() ? "." : rawPath.strip();
    try {
      Path normalizedPath = Path.of(displayPath).toAbsolutePath().normalize();
      displayPath = normalizedPath.toString();
      FileStore fileStore = Files.getFileStore(normalizedPath);
      long totalBytes = fileStore.getTotalSpace();
      long usableBytes = Math.max(0L, fileStore.getUsableSpace());
      if (totalBytes <= 0L) {
        return new StorageTelemetry(
            displayPath, 0L, 0L, 0L, MIN_PERCENT, StorageHealthStatus.UNAVAILABLE);
      }
      long usedBytes = Math.max(0L, totalBytes - usableBytes);
      double usedPercent = calculateUsedPercent(usedBytes, totalBytes);
      StorageHealthStatus status = classifyStorageStatus(usedPercent);
      return new StorageTelemetry(displayPath, usableBytes, totalBytes, usedBytes, usedPercent, status);
    } catch (IOException | SecurityException | InvalidPathException storageFailure) {
      log.warn("Unable to read telemetry storage metrics for configured path.", storageFailure);
      return new StorageTelemetry(
          displayPath, 0L, 0L, 0L, MIN_PERCENT, StorageHealthStatus.UNAVAILABLE);
    }
  }

  private DatabaseTelemetry captureDatabaseTelemetry() {
    long startNanos = System.nanoTime();
    boolean pingSucceeded;
    try {
      pingSucceeded = databaseProbe.ping(PROBE_TIMEOUT);
    } catch (RuntimeException pingFailure) {
      log.warn("Telemetry database ping probe failed unexpectedly.", pingFailure);
      long elapsedMs = elapsedMillisSince(startNanos);
      return new DatabaseTelemetry(DatabaseHealthStatus.DOWN, elapsedMs, null);
    }
    long elapsedMs = elapsedMillisSince(startNanos);
    if (!pingSucceeded) {
      return new DatabaseTelemetry(DatabaseHealthStatus.DOWN, elapsedMs, null);
    }
    try {
      PersistenceIdentity identity = identityProbe.identity(PROBE_TIMEOUT);
      return new DatabaseTelemetry(DatabaseHealthStatus.UP, elapsedMs, identity);
    } catch (RuntimeException identityFailure) {
      log.warn("Telemetry persistence identity probe failed.", identityFailure);
      return new DatabaseTelemetry(DatabaseHealthStatus.DOWN, elapsedMs, null);
    }
  }

  private static long elapsedMillisSince(long startNanos) {
    return Math.max(0L, TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startNanos));
  }
}
