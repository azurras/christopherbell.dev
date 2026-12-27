package dev.christopherbell.location.zip;

import dev.christopherbell.libs.api.model.Response;
import dev.christopherbell.location.model.ZipCoordinateImportResult;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Administrative location reference-data APIs.
 */
@RequiredArgsConstructor
@RequestMapping("/api/location")
@RestController
public class LocationController {
  private final ZipCoordinateService zipCoordinateService;

  /**
   * Imports or refreshes the bundled Census ZIP coordinates.
   *
   * @return HTTP 200 with import counts
   */
  @PostMapping(value = "/zip/import/census", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<ZipCoordinateImportResult>> importCensusZipCoordinates() {
    ZipCoordinateImportResult importResult = zipCoordinateService.importCensusZipCoordinates();
    return ResponseEntity.ok(
        Response.<ZipCoordinateImportResult>builder()
            .payload(importResult)
            .success(true)
            .build());
  }
}
