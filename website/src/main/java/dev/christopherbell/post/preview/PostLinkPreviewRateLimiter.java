package dev.christopherbell.post.preview;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

/** Applies a bounded per-account fixed-window budget to live link preview lookups. */
@Service
public final class PostLinkPreviewRateLimiter {
  static final int DEFAULT_MAX_REQUESTS = 20;
  static final Duration DEFAULT_WINDOW = Duration.ofSeconds(60);
  static final int DEFAULT_MAX_TRACKED_ACCOUNTS = 10_000;
  private static final int MAX_ACCOUNT_ID_LENGTH = 128;

  private final Clock clock;
  private final int maxRequests;
  private final Duration window;
  private final int maxTrackedAccounts;
  private final Map<String, RateLimitWindow> windows = new LinkedHashMap<>(128, 0.75f, true);

  /** Outcome of checking the live link preview budget for one account. */
  public sealed interface Decision permits Decision.Allowed, Decision.Limited {
    /** Request may proceed to {@link PostLinkPreviewService}. */
    record Allowed() implements Decision {}

    /** Request exceeded the account window budget. */
    record Limited(long retryAfterSeconds) implements Decision {}
  }

  @Autowired
  public PostLinkPreviewRateLimiter(Clock clock) {
    this(clock, DEFAULT_MAX_REQUESTS, DEFAULT_WINDOW, DEFAULT_MAX_TRACKED_ACCOUNTS);
  }

  PostLinkPreviewRateLimiter(
      Clock clock,
      int maxRequests,
      Duration window,
      int maxTrackedAccounts
  ) {
    if (clock == null) {
      throw new IllegalArgumentException("clock must not be null");
    }
    if (maxRequests < 1) {
      throw new IllegalArgumentException("maxRequests must be positive");
    }
    if (window == null || window.isZero() || window.isNegative()) {
      throw new IllegalArgumentException("window must be positive");
    }
    if (maxTrackedAccounts < 1) {
      throw new IllegalArgumentException("maxTrackedAccounts must be positive");
    }
    this.clock = clock;
    this.maxRequests = maxRequests;
    this.window = window;
    this.maxTrackedAccounts = maxTrackedAccounts;
  }

  /** Consumes one live preview lookup slot for {@code accountId} or reports retry delay. */
  public synchronized Decision tryAcquire(String accountId) {
    String validatedAccountId = requireAccountId(accountId);
    Instant now = clock.instant();
    RateLimitWindow current = windows.get(validatedAccountId);
    if (current == null || !current.expiresOn(window).isAfter(now)) {
      evictIfFull(validatedAccountId, now);
      windows.put(validatedAccountId, new RateLimitWindow(now, 1));
      return new Decision.Allowed();
    }
    if (current.used() >= maxRequests) {
      return new Decision.Limited(retryAfterSeconds(now, current.expiresOn(window)));
    }
    windows.put(validatedAccountId, new RateLimitWindow(current.startedOn(), current.used() + 1));
    return new Decision.Allowed();
  }

  synchronized int trackedAccountCount() {
    return windows.size();
  }

  private void evictIfFull(String incomingAccountId, Instant now) {
    if (windows.containsKey(incomingAccountId) || windows.size() < maxTrackedAccounts) {
      return;
    }
    windows.entrySet().removeIf(entry -> !entry.getValue().expiresOn(window).isAfter(now));
    while (windows.size() >= maxTrackedAccounts) {
      var eldest = windows.entrySet().iterator();
      if (!eldest.hasNext()) {
        break;
      }
      eldest.next();
      eldest.remove();
    }
  }

  private static long retryAfterSeconds(Instant now, Instant expiresOn) {
    Duration remaining = Duration.between(now, expiresOn);
    if (remaining.isZero() || remaining.isNegative()) {
      return 1L;
    }
    long wholeSeconds = remaining.getSeconds();
    if (remaining.getNano() > 0) {
      wholeSeconds += 1L;
    }
    return Math.max(1L, wholeSeconds);
  }

  private static String requireAccountId(String accountId) {
    if (accountId == null
        || accountId.isBlank()
        || accountId.length() > MAX_ACCOUNT_ID_LENGTH
        || accountId.codePoints().anyMatch(Character::isISOControl)) {
      throw new AccessDeniedException("Account is unavailable.");
    }
    return accountId;
  }

  private record RateLimitWindow(Instant startedOn, int used) {
    Instant expiresOn(Duration window) {
      return startedOn.plus(window);
    }
  }
}
