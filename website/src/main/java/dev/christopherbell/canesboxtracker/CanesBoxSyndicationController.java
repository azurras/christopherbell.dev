package dev.christopherbell.canesboxtracker;

import dev.christopherbell.canesboxtracker.CanesBoxSyndicationService.RenderedPayload;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Serves the public Raising Cane's Box Index Atom 1.0 feed and embeddable SVG badge.
 */
@RestController
public class CanesBoxSyndicationController {
  private static final MediaType ATOM_XML_UTF8 =
      MediaType.parseMediaType(CanesBoxSyndicationService.FEED_MEDIA_TYPE);
  private static final MediaType SVG_XML_UTF8 =
      MediaType.parseMediaType(CanesBoxSyndicationService.SVG_MEDIA_TYPE);
  private static final String NOSNIFF_HEADER = "X-Content-Type-Options";
  private static final String NOSNIFF_VALUE = "nosniff";

  private final CanesBoxSyndicationService syndicationService;

  /** Creates a controller backed by {@link CanesBoxSyndicationService}. */
  public CanesBoxSyndicationController(CanesBoxSyndicationService syndicationService) {
    this.syndicationService = syndicationService;
  }

  /**
   * Returns the weekly Raising Cane's Box Index Atom 1.0 feed with weak ETag revalidation.
   */
  @GetMapping(
      value = "/canes-box-tracker/feed.xml",
      produces = CanesBoxSyndicationService.FEED_MEDIA_TYPE
  )
  public ResponseEntity<String> getAtomFeed(
      @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch
  ) {
    return syndicationResponse(
        syndicationService.renderAtomFeed(),
        ATOM_XML_UTF8,
        ifNoneMatch,
        false);
  }

  /**
   * Returns a flat dark SVG badge for the national index or an optional {@code ?metro=} price.
   */
  @GetMapping(
      value = "/canes-box-tracker/badge.svg",
      produces = CanesBoxSyndicationService.SVG_MEDIA_TYPE
  )
  public ResponseEntity<String> getBadgeSvg(
      @RequestParam(name = "metro", required = false) String metro,
      @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch
  ) {
    return syndicationResponse(
        syndicationService.renderBadgeSvg(metro),
        SVG_XML_UTF8,
        ifNoneMatch,
        true);
  }

  private static ResponseEntity<String> syndicationResponse(
      RenderedPayload payload,
      MediaType contentType,
      String ifNoneMatch,
      boolean includeNosniff
  ) {
    boolean notModified = CanesBoxSyndicationService.matchesIfNoneMatch(ifNoneMatch, payload.etag());
    ResponseEntity.BodyBuilder builder = notModified
        ? ResponseEntity.status(HttpStatus.NOT_MODIFIED)
        : ResponseEntity.ok().contentType(contentType);
    builder.header(HttpHeaders.CACHE_CONTROL, CanesBoxSyndicationService.PUBLIC_CACHE_CONTROL)
        .header(HttpHeaders.VARY, HttpHeaders.ACCEPT_ENCODING)
        .eTag(payload.etag());
    if (includeNosniff) {
      builder.header(NOSNIFF_HEADER, NOSNIFF_VALUE);
    }
    return notModified ? builder.build() : builder.body(payload.body());
  }
}
