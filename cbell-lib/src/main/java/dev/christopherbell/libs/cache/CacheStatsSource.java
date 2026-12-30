package dev.christopherbell.libs.cache;

import java.util.List;

/**
 * Exposes read-only cache telemetry snapshots without coupling callers to feature internals.
 */
@FunctionalInterface
public interface CacheStatsSource {
  /** Returns snapshots for each in-memory cache owned by this source. */
  List<CacheStats> cacheStats();
}
