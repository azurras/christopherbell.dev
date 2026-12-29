package dev.christopherbell.account.api;

import java.time.Instant;
import java.util.Objects;

/**
 * Published non-PII event emitted when login throttling rejects an attempt.
 *
 * <p>Only the timestamp and generic {@code "throttled"} category are allowed so raw emails,
 * passwords, hashes, and account identifiers cannot leak into activity logs.</p>
 */
public record LoginThrottledEvent(Instant occurredOn, String category) {
  public static final String CATEGORY_THROTTLED = "throttled";

  public LoginThrottledEvent {
    Objects.requireNonNull(occurredOn, "occurredOn");
    if (!CATEGORY_THROTTLED.equals(category)) {
      throw new IllegalArgumentException(
          "LoginThrottledEvent category must be '" + CATEGORY_THROTTLED + "'.");
    }
  }

  public static LoginThrottledEvent throttledAt(Instant occurredOn) {
    return new LoginThrottledEvent(occurredOn, CATEGORY_THROTTLED);
  }
}
