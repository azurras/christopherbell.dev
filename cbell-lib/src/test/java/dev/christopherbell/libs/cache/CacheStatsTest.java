package dev.christopherbell.libs.cache;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class CacheStatsTest {
  @Test
  void computesZeroHitRateWhenNoLookupsOccurred() {
    var refreshedAt = Instant.parse("2026-12-29T19:00:00Z");

    var stats = CacheStats.of("canesHistory", 2, 0L, 0L, 1L, refreshedAt);

    assertThat(stats.name()).isEqualTo("canesHistory");
    assertThat(stats.entries()).isEqualTo(2);
    assertThat(stats.hits()).isZero();
    assertThat(stats.misses()).isZero();
    assertThat(stats.hitRatePercent()).isEqualTo(0.0);
    assertThat(stats.generation()).isEqualTo(1L);
    assertThat(stats.lastRefreshedAt()).isEqualTo(refreshedAt);
  }

  @ParameterizedTest(name = "{0} hits / {1} misses -> {2}%")
  @CsvSource({
      "1, 2, 33.3",
      "2, 1, 66.7",
      "3, 0, 100.0",
      "0, 5, 0.0",
      "7, 3, 70.0",
  })
  void roundsHitRatePercentToOneDecimalPlace(long hits, long misses, double expectedRate) {
    var stats = CacheStats.of("wflToday", 1, hits, misses, 0L, null);

    assertThat(stats.hitRatePercent()).isEqualTo(expectedRate);
  }

  @Test
  void handlesLargeCountersWithoutLongOverflow() {
    var stats = CacheStats.of("bigCache", 1, Long.MAX_VALUE, Long.MAX_VALUE, 0L, null);

    assertThat(stats.hitRatePercent()).isEqualTo(50.0);
  }

  @Test
  void rejectsInvalidFields() {
    assertThatThrownBy(() -> CacheStats.of("  ", 0, 0L, 0L, 0L, null))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> CacheStats.of("cache", -1, 0L, 0L, 0L, null))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> CacheStats.of("cache", 0, -1L, 0L, 0L, null))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> CacheStats.of("cache", 0, 0L, -1L, 0L, null))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> CacheStats.of("cache", 0, 0L, 0L, -1L, null))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> new CacheStats("cache", 0, 0L, 0L, 100.1, 0L, null))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> new CacheStats("cache", 0, 0L, 0L, Double.NaN, 0L, null))
        .isInstanceOf(IllegalArgumentException.class);
  }
}
