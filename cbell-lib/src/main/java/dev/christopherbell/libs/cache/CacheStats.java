package dev.christopherbell.libs.cache;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;

/**
 * Immutable read-only snapshot of an in-memory cache's size, hit rate, and refresh state.
 */
public record CacheStats(
    String name,
    int entries,
    long hits,
    long misses,
    double hitRatePercent,
    long generation,
    Instant lastRefreshedAt
) {
  private static final int HIT_RATE_SCALE = 1;
  private static final double MIN_PERCENT = 0.0;
  private static final double MAX_PERCENT = 100.0;

  public CacheStats {
    if (name == null || name.isBlank()) {
      throw new IllegalArgumentException("Cache name must not be blank.");
    }
    if (entries < 0) {
      throw new IllegalArgumentException("Cache entries must not be negative.");
    }
    if (hits < 0) {
      throw new IllegalArgumentException("Cache hits must not be negative.");
    }
    if (misses < 0) {
      throw new IllegalArgumentException("Cache misses must not be negative.");
    }
    if (generation < 0) {
      throw new IllegalArgumentException("Cache generation must not be negative.");
    }
    if (!Double.isFinite(hitRatePercent)
        || hitRatePercent < MIN_PERCENT
        || hitRatePercent > MAX_PERCENT) {
      throw new IllegalArgumentException("Cache hit rate percent must be between 0.0 and 100.0.");
    }
  }

  /**
   * Builds a {@link CacheStats} snapshot with {@code hitRatePercent} computed from hits and misses.
   *
   * <p>Returns {@code 0.0} when no lookups have occurred, and otherwise rounds to one decimal place
   * using {@link RoundingMode#HALF_UP}.</p>
   */
  public static CacheStats of(
      String name,
      int entries,
      long hits,
      long misses,
      long generation,
      Instant lastRefreshedAt
  ) {
    if (hits < 0 || misses < 0) {
      throw new IllegalArgumentException("Cache hit and miss counts must not be negative.");
    }
    double hitRatePercent = computeHitRatePercent(hits, misses);
    return new CacheStats(name, entries, hits, misses, hitRatePercent, generation, lastRefreshedAt);
  }

  private static double computeHitRatePercent(long hits, long misses) {
    BigDecimal totalLookups = BigDecimal.valueOf(hits).add(BigDecimal.valueOf(misses));
    if (totalLookups.signum() == 0) {
      return MIN_PERCENT;
    }
    BigDecimal percent = BigDecimal.valueOf(hits)
        .multiply(BigDecimal.valueOf(100))
        .divide(totalLookups, HIT_RATE_SCALE, RoundingMode.HALF_UP);
    return Math.min(MAX_PERCENT, Math.max(MIN_PERCENT, percent.doubleValue()));
  }
}
