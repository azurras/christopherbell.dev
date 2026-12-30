package dev.christopherbell.admin.health;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import dev.christopherbell.admin.health.AdminTelemetry.DatabaseHealthStatus;
import dev.christopherbell.admin.health.AdminTelemetry.StorageHealthStatus;
import dev.christopherbell.libs.cache.CacheStats;
import dev.christopherbell.libs.cache.CacheStatsSource;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class AdminTelemetryServiceTest {
  private static final Instant NOW = Instant.parse("2026-12-29T20:00:00Z");
  private static final Clock FIXED_CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);

  @TempDir Path tempDir;

  @Test
  void capturesJvmSortedCachesStorageAndHealthyDatabase() {
    CacheStatsSource firstSource = () -> List.of(
        CacheStats.of("wflTopLiked", 2, 8L, 2L, 1L, NOW),
        CacheStats.of("wflToday", 1, 5L, 1L, 0L, NOW));
    CacheStatsSource secondSource = () -> List.of(
        CacheStats.of("canesHistory", 2, 4L, 1L, 3L, NOW));
    var databaseProbe = mock(DatabaseConnectivityProbe.class);
    var identityProbe = mock(PersistenceIdentityProbe.class);
    var identity = new PersistenceIdentity("mongodb", "test", "legacy");
    when(databaseProbe.ping(Duration.ofSeconds(2))).thenReturn(true);
    when(identityProbe.identity(Duration.ofSeconds(2))).thenReturn(identity);

    var service = new AdminTelemetryService(
        FIXED_CLOCK,
        List.of(firstSource, secondSource),
        databaseProbe,
        identityProbe,
        true,
        tempDir.toString());

    var snapshot = service.captureSnapshot();

    assertThat(snapshot.capturedAt()).isEqualTo(NOW);
    assertThat(snapshot.jvm().virtualThreadsEnabled()).isTrue();
    assertThat(snapshot.jvm().availableProcessors()).isGreaterThan(0);
    assertThat(snapshot.jvm().liveThreadCount()).isGreaterThan(0);
    assertThat(snapshot.jvm().heapUsedPercent()).isBetween(0.0, 100.0);
    assertThat(snapshot.caches())
        .extracting(CacheStats::name)
        .containsExactly("canesHistory", "wflToday", "wflTopLiked");
    assertThat(snapshot.storage().path()).isEqualTo(tempDir.toAbsolutePath().normalize().toString());
    assertThat(snapshot.storage().status()).isNotEqualTo(StorageHealthStatus.UNAVAILABLE);
    assertThat(snapshot.storage().totalBytes()).isGreaterThan(0L);
    assertThat(snapshot.database().status()).isEqualTo(DatabaseHealthStatus.UP);
    assertThat(snapshot.database().latencyMs()).isGreaterThanOrEqualTo(0L);
    assertThat(snapshot.database().identity()).isEqualTo(identity);
  }

  @Test
  void returnsUnavailableStorageWhenConfiguredPathDoesNotExist() {
    var databaseProbe = mock(DatabaseConnectivityProbe.class);
    var identityProbe = mock(PersistenceIdentityProbe.class);
    when(databaseProbe.ping(any())).thenReturn(true);
    when(identityProbe.identity(any())).thenReturn(new PersistenceIdentity("mongodb", "test", "legacy"));
    var missingPath = tempDir.resolve("does-not-exist").toString();

    var service = new AdminTelemetryService(
        FIXED_CLOCK, List.of(), databaseProbe, identityProbe, false, missingPath);

    var storage = service.captureSnapshot().storage();

    assertThat(storage.status()).isEqualTo(StorageHealthStatus.UNAVAILABLE);
    assertThat(storage.totalBytes()).isZero();
    assertThat(storage.usableBytes()).isZero();
    assertThat(storage.usedBytes()).isZero();
    assertThat(storage.usedPercent()).isEqualTo(0.0);
  }

  @Test
  void returnsDownDatabaseWithoutCallingIdentityWhenPingReturnsFalse() {
    var databaseProbe = mock(DatabaseConnectivityProbe.class);
    var identityProbe = mock(PersistenceIdentityProbe.class);
    when(databaseProbe.ping(Duration.ofSeconds(2))).thenReturn(false);

    var service = new AdminTelemetryService(
        FIXED_CLOCK, List.of(), databaseProbe, identityProbe, true, tempDir.toString());

    var database = service.captureSnapshot().database();

    assertThat(database.status()).isEqualTo(DatabaseHealthStatus.DOWN);
    assertThat(database.identity()).isNull();
    verifyNoInteractions(identityProbe);
  }

  @Test
  void returnsDownDatabaseWhenPingThrowsRuntimeException() {
    var databaseProbe = mock(DatabaseConnectivityProbe.class);
    var identityProbe = mock(PersistenceIdentityProbe.class);
    when(databaseProbe.ping(Duration.ofSeconds(2)))
        .thenThrow(new IllegalStateException("sensitive connection error"));

    var service = new AdminTelemetryService(
        FIXED_CLOCK, List.of(), databaseProbe, identityProbe, true, tempDir.toString());

    var database = service.captureSnapshot().database();

    assertThat(database.status()).isEqualTo(DatabaseHealthStatus.DOWN);
    assertThat(database.identity()).isNull();
    verifyNoInteractions(identityProbe);
  }

  @Test
  void returnsDownDatabaseWhenIdentityProbeThrowsRuntimeException() {
    var databaseProbe = mock(DatabaseConnectivityProbe.class);
    var identityProbe = mock(PersistenceIdentityProbe.class);
    when(databaseProbe.ping(Duration.ofSeconds(2))).thenReturn(true);
    when(identityProbe.identity(Duration.ofSeconds(2)))
        .thenThrow(new IllegalStateException("identity timeout"));

    var service = new AdminTelemetryService(
        FIXED_CLOCK, List.of(), databaseProbe, identityProbe, true, tempDir.toString());

    var database = service.captureSnapshot().database();

    assertThat(database.status()).isEqualTo(DatabaseHealthStatus.DOWN);
    assertThat(database.identity()).isNull();
  }

  @ParameterizedTest(name = "{0}% -> {1}")
  @CsvSource({
      "0.0, OK",
      "74.9, OK",
      "75.0, WARN",
      "84.9, WARN",
      "85.0, CRITICAL",
      "100.0, CRITICAL",
  })
  void classifiesStorageStatusUsingRoundedThresholds(
      double roundedUsedPercent,
      StorageHealthStatus expectedStatus
  ) {
    assertThat(AdminTelemetryService.classifyStorageStatus(roundedUsedPercent))
        .isEqualTo(expectedStatus);
  }

  @Test
  void roundsBoundaryPercentageBeforeThresholdComparison() {
    double rounded = AdminTelemetryService.calculateUsedPercent(7496L, 10000L);

    assertThat(rounded).isEqualTo(75.0);
    assertThat(AdminTelemetryService.classifyStorageStatus(rounded))
        .isEqualTo(StorageHealthStatus.WARN);
    assertThat(AdminTelemetryService.calculateUsedPercent(100L, 0L)).isEqualTo(0.0);
    assertThat(AdminTelemetryService.calculateUsedPercent(-5L, 100L)).isEqualTo(0.0);
  }
}
