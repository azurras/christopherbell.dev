package dev.christopherbell.canesboxtracker.model;

import java.math.BigDecimal;

/**
 * Individual official Raising Cane's store price sampled within a metro run.
 */
public record CanesBoxStoreSample(
    String restaurantRef,
    String restaurantName,
    String address,
    BigDecimal price,
    Double distanceMiles,
    String sourceUrl
) {}
