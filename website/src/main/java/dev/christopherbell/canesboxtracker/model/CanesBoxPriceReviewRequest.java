package dev.christopherbell.canesboxtracker.model;

import jakarta.validation.constraints.Size;

/**
 * Admin note captured when a provisional Box Index datapoint is reviewed.
 *
 * @param note why the datapoint was approved or rejected
 */
public record CanesBoxPriceReviewRequest(@Size(max = 500) String note) {}
