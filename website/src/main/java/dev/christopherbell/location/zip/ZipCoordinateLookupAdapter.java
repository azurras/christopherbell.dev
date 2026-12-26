package dev.christopherbell.location.zip;

import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.location.api.ZipCoordinateLookup;
import dev.christopherbell.location.api.ZipCoordinatePoint;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

/**
 * Exposes {@link ZipCoordinateService} through the published location API contract.
 */
@RequiredArgsConstructor
@Component
public class ZipCoordinateLookupAdapter implements ZipCoordinateLookup {
  private final ZipCoordinateService zipCoordinateService;

  @Override
  public ZipCoordinatePoint findCoordinateForZip(String requestedZipCode)
      throws InvalidRequestException, ResourceNotFoundException {
    var detail = zipCoordinateService.findCoordinateForZip(requestedZipCode);
    return new ZipCoordinatePoint(detail.zipCode(), detail.latitude(), detail.longitude());
  }
}
