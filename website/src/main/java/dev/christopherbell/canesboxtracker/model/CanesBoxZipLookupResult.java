package dev.christopherbell.canesboxtracker.model;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

/**
 * Live Box Combo lookup result for stores near a US ZIP code.
 */
public record CanesBoxZipLookupResult(
    String zipCode,
    double latitude,
    double longitude,
    BigDecimal averagePrice,
    BigDecimal minPrice,
    BigDecimal maxPrice,
    int sampleCount,
    Instant fetchedOn,
    boolean cached,
    List<CanesBoxStoreSample> stores
) {
}
