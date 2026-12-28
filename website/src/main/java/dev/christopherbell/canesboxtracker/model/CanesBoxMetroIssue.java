package dev.christopherbell.canesboxtracker.model;

/**
 * Sanitized diagnostic summary for one degraded, provisional, excluded, or failed metro sample.
 *
 * @param metroName configured metro display name
 * @param state two-letter state code when configured
 * @param status raw fetch status ({@code SUCCESS} or {@code FAILED})
 * @param qualityStatus effective quality status ({@code PROVISIONAL} or {@code EXCLUDED})
 * @param sourceName source that produced the sample or failure
 * @param category coarse diagnostic clue such as {@code WAF_OR_FORBIDDEN} or {@code RATE_LIMITED}
 * @param reason sanitized failure or quality note with credentials and stack traces removed
 */
public record CanesBoxMetroIssue(
    String metroName,
    String state,
    String status,
    String qualityStatus,
    String sourceName,
    String category,
    String reason
) {}
