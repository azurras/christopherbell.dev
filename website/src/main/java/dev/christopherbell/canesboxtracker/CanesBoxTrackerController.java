package dev.christopherbell.canesboxtracker;

import dev.christopherbell.canesboxtracker.model.CanesBoxCollectorHealth;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerHistory;
import dev.christopherbell.canesboxtracker.model.CanesBoxManualPriceRequest;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceReviewRequest;
import dev.christopherbell.canesboxtracker.model.CanesBoxWeeklyPriceDetail;
import dev.christopherbell.canesboxtracker.model.CanesBoxZipLookupResult;
import dev.christopherbell.libs.api.APIVersion;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.api.model.Response;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * API for Raising Canes Box Index price history and admin collection.
 */
@RequiredArgsConstructor
@RequestMapping("/api/canes-box-tracker" + APIVersion.V20260604)
@RestController
public class CanesBoxTrackerController {
  private static final String PUBLIC_CACHE_CONTROL =
      "public, max-age=60, stale-while-revalidate=300";

  private final CanesBoxTrackerService service;
  private final CanesBoxZipLookupService zipLookupService;

  /**
   * Gets stored weekly Box Combo price history with weak ETag revalidation.
   *
   * <p>Passing {@code view=summary} omits historical non-latest {@code storeSamples} arrays while
   * retaining {@code latest.storeSamples} and all weekly metro prices and counts.</p>
   */
  @GetMapping(value = "/history", produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<Response<CanesBoxTrackerHistory>> getHistory(
      @RequestParam(required = false) String view,
      @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch
  ) throws InvalidRequestException {
    CanesBoxTrackerService.HistoryView resolvedView =
        CanesBoxTrackerService.HistoryView.parse(view);
    CanesBoxTrackerService.CachedHistoryView cached = service.getCachedHistory(resolvedView);
    if (matchesIfNoneMatch(ifNoneMatch, cached.etag())) {
      return ResponseEntity.status(HttpStatus.NOT_MODIFIED)
          .header(HttpHeaders.CACHE_CONTROL, PUBLIC_CACHE_CONTROL)
          .eTag(cached.etag())
          .build();
    }
    return ResponseEntity.ok()
        .header(HttpHeaders.CACHE_CONTROL, PUBLIC_CACHE_CONTROL)
        .eTag(cached.etag())
        .body(Response.<CanesBoxTrackerHistory>builder()
            .payload(cached.history())
            .success(true)
            .build());
  }

  private static boolean matchesIfNoneMatch(String ifNoneMatchHeader, String currentEtag) {
    if (ifNoneMatchHeader == null || ifNoneMatchHeader.isBlank()
        || currentEtag == null || currentEtag.isBlank()) {
      return false;
    }
    String currentOpaqueTag = stripWeakPrefix(currentEtag.strip());
    for (String candidate : ifNoneMatchHeader.split(",")) {
      String trimmed = candidate.strip();
      if ("*".equals(trimmed)) {
        return true;
      }
      if (stripWeakPrefix(trimmed).equals(currentOpaqueTag)) {
        return true;
      }
    }
    return false;
  }

  private static String stripWeakPrefix(String entityTag) {
    if (entityTag.startsWith("W/")) {
      return entityTag.substring(2).strip();
    }
    return entityTag;
  }

  /**
   * Looks up live Box Combo prices at the nearest Raising Cane's stores for a US ZIP code.
   */
  @GetMapping(value = "/nearby/zip/{zipCode}", produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<Response<CanesBoxZipLookupResult>> getNearbyByZip(
      @PathVariable("zipCode") String zipCode
  ) throws InvalidRequestException, ResourceNotFoundException {
    return new ResponseEntity<>(
        Response.<CanesBoxZipLookupResult>builder()
            .payload(zipLookupService.lookupByZip(zipCode))
            .success(true)
            .build(),
        HttpStatus.OK);
  }

  /**
   * Returns sanitized collector health derived from the latest stored snapshot for admins.
   */
  @GetMapping(value = "/admin/health", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<CanesBoxCollectorHealth>> getCollectorHealth() {
    return new ResponseEntity<>(
        Response.<CanesBoxCollectorHealth>builder()
            .payload(service.getCollectorHealth())
            .success(true)
            .build(),
        HttpStatus.OK);
  }

  /**
   * Forces a current-week index collection for Back Office admins.
   */
  @PostMapping(value = "/collect", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<CanesBoxWeeklyPriceDetail>> collectCurrentWeek() {
    return new ResponseEntity<>(
        Response.<CanesBoxWeeklyPriceDetail>builder()
            .payload(service.collectCurrentWeekForAdmin())
            .success(true)
            .build(),
        HttpStatus.OK);
  }

  /**
   * Approves a provisional metro datapoint so it can count toward the index.
   */
  @PostMapping(value = "/{weekStartDate}/metros/{metroName}/approve", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<CanesBoxWeeklyPriceDetail>> approveMetroPrice(
      @PathVariable String weekStartDate,
      @PathVariable String metroName,
      @Valid @RequestBody CanesBoxPriceReviewRequest reviewRequest
  ) {
    return new ResponseEntity<>(
        Response.<CanesBoxWeeklyPriceDetail>builder()
            .payload(service.approveMetroPrice(weekStartDate, metroName, reviewRequest.note()))
            .success(true)
            .build(),
        HttpStatus.OK);
  }

  /**
   * Rejects a metro datapoint so it is visible as excluded but not averaged.
   */
  @PostMapping(value = "/{weekStartDate}/metros/{metroName}/reject", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<CanesBoxWeeklyPriceDetail>> rejectMetroPrice(
      @PathVariable String weekStartDate,
      @PathVariable String metroName,
      @Valid @RequestBody CanesBoxPriceReviewRequest reviewRequest
  ) {
    return new ResponseEntity<>(
        Response.<CanesBoxWeeklyPriceDetail>builder()
            .payload(service.rejectMetroPrice(weekStartDate, metroName, reviewRequest.note()))
            .success(true)
            .build(),
        HttpStatus.OK);
  }

  /**
   * Stores an admin-entered manually verified current-week price.
   */
  @PostMapping(value = "/manual-prices", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<CanesBoxWeeklyPriceDetail>> recordManualVerifiedPrice(
      @Valid @RequestBody CanesBoxManualPriceRequest manualPrice
  ) {
    return new ResponseEntity<>(
        Response.<CanesBoxWeeklyPriceDetail>builder()
            .payload(service.recordManualVerifiedPrice(
                manualPrice.metroName(),
                manualPrice.price(),
                manualPrice.sourceUrl(),
                manualPrice.note()))
            .success(true)
            .build(),
        HttpStatus.OK);
  }
}
