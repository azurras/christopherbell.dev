package dev.christopherbell.location.api;

/**
 * Published coordinate point for a normalized 5-digit US ZIP code.
 */
public record ZipCoordinatePoint(String zipCode, double latitude, double longitude) {
}
