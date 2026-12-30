package dev.christopherbell.canesboxtracker.api;

/**
 * Published API providing live Open Graph preview metadata for {@code /canes-box-tracker}.
 */
public interface CanesBoxPagePreviewProvider {
  /**
   * Builds live verified price preview metadata for the national index or an optional metro query.
   *
   * @param rawMetro optional {@code ?metro=} query value
   * @return sanitized preview metadata with fallback copy when data is absent
   */
  CanesBoxPagePreview buildPagePreviewMetadata(String rawMetro);
}
