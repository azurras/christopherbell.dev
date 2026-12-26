package dev.christopherbell.canesboxtracker;

import dev.christopherbell.canesboxtracker.model.CanesBoxStoreSample;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerProperties;
import dev.christopherbell.canesboxtracker.model.CanesBoxZipLookupResult;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.api.exception.ServiceUnavailableException;
import dev.christopherbell.location.api.ZipCoordinateLookup;
import java.io.IOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;

/**
 * Resolves live Raising Cane's Box Combo prices near a US ZIP code with bounded TTL caching.
 */
@Service
public class CanesBoxZipLookupService {
  private final ZipCoordinateLookup zipCoordinateLookup;
  private final CanesBoxPriceClient priceClient;
  private final CanesBoxTrackerProperties properties;
  private final Clock clock;
  private final Map<String, CachedEntry> cache;

  public CanesBoxZipLookupService(
      ZipCoordinateLookup zipCoordinateLookup,
      CanesBoxPriceClient priceClient,
      CanesBoxTrackerProperties properties,
      Clock clock
  ) {
    this.zipCoordinateLookup = zipCoordinateLookup;
    this.priceClient = priceClient;
    this.properties = properties;
    this.clock = clock;
    int maxEntries = Math.max(1, properties.getZipLookupCacheMaxEntries());
    this.cache = new LinkedHashMap<>(16, 0.75f, true) {
      @Override
      protected boolean removeEldestEntry(Map.Entry<String, CachedEntry> eldest) {
        return size() > maxEntries;
      }
    };
  }

  /**
   * Returns live or TTL-cached Box Combo prices for the nearest stores around a ZIP code.
   */
  public CanesBoxZipLookupResult lookupByZip(String requestedZipCode)
      throws InvalidRequestException, ResourceNotFoundException {
    var point = zipCoordinateLookup.findCoordinateForZip(requestedZipCode);
    var zipKey = point.zipCode();
    var now = clock.instant();
    var cached = getFresh(zipKey, now);
    if (cached != null) {
      return cached;
    }

    List<CanesBoxStoreSample> stores;
    try {
      stores = List.copyOf(priceClient.fetchNearbyBoxComboPrices(point.latitude(), point.longitude()));
    } catch (InterruptedException interrupted) {
      Thread.currentThread().interrupt();
      throw new ServiceUnavailableException(
          "Live Raising Cane's price lookup was interrupted.", interrupted);
    } catch (IOException | RuntimeException failure) {
      throw new ServiceUnavailableException(
          "Live Raising Cane's price lookup is temporarily unavailable.", failure);
    }

    var result = buildResult(zipKey, point.latitude(), point.longitude(), stores, now);
    putCached(zipKey, result, now);
    return result;
  }

  private CanesBoxZipLookupResult getFresh(String zipKey, Instant now) {
    synchronized (cache) {
      var entry = cache.get(zipKey);
      if (entry == null) {
        return null;
      }
      if (!entry.expiresAt().isAfter(now)) {
        cache.remove(zipKey);
        return null;
      }
      var r = entry.result();
      return new CanesBoxZipLookupResult(
          r.zipCode(), r.latitude(), r.longitude(), r.averagePrice(), r.minPrice(),
          r.maxPrice(), r.sampleCount(), r.fetchedOn(), true, r.stores());
    }
  }

  private void putCached(String zipKey, CanesBoxZipLookupResult result, Instant now) {
    var expiresAt = now.plus(properties.getZipLookupCacheTtl());
    synchronized (cache) {
      cache.put(zipKey, new CachedEntry(result, expiresAt));
    }
  }

  private static CanesBoxZipLookupResult buildResult(
      String zipCode,
      double latitude,
      double longitude,
      List<CanesBoxStoreSample> stores,
      Instant fetchedOn
  ) {
    if (stores.isEmpty()) {
      return new CanesBoxZipLookupResult(
          zipCode, latitude, longitude, null, null, null, 0, fetchedOn, false, List.of());
    }
    var average = stores.stream()
        .map(CanesBoxStoreSample::price)
        .reduce(BigDecimal.ZERO, BigDecimal::add)
        .divide(BigDecimal.valueOf(stores.size()), 2, RoundingMode.HALF_UP);
    var min = stores.stream().map(CanesBoxStoreSample::price).min(BigDecimal::compareTo).orElse(average);
    var max = stores.stream().map(CanesBoxStoreSample::price).max(BigDecimal::compareTo).orElse(average);
    return new CanesBoxZipLookupResult(
        zipCode, latitude, longitude, average, min, max, stores.size(), fetchedOn, false, stores);
  }

  private record CachedEntry(CanesBoxZipLookupResult result, Instant expiresAt) {
  }
}
