package dev.christopherbell.location.api;

import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;

/**
 * Published cross-area lookup contract for resolving US ZIP codes to coordinates.
 */
@FunctionalInterface
public interface ZipCoordinateLookup {
  /**
   * Resolves a 5-digit US ZIP or ZIP+4 code to its imported coordinate origin.
   */
  ZipCoordinatePoint findCoordinateForZip(String requestedZipCode)
      throws InvalidRequestException, ResourceNotFoundException;
}
