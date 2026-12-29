package dev.christopherbell.account.auth;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

/**
 * Thread-safe bounded in-memory throttle for failed login attempts per normalized email.
 *
 * <p>Never logs raw email addresses or passwords; callers own anti-enumeration timing and
 * generic public rejection messages.</p>
 */
public final class LoginAttemptGuard {
  public static final int DEFAULT_MAX_TRACKED_ACCOUNTS = 10_000;
  public static final int DEFAULT_MAX_FAILURES = 5;
  public static final Duration DEFAULT_FAILURE_WINDOW = Duration.ofMinutes(15);
  public static final Duration DEFAULT_LOCKOUT_DURATION = Duration.ofMinutes(15);

  private final Clock clock;
  private final int maxTrackedAccounts;
  private final int maxFailures;
  private final Duration failureWindow;
  private final Duration lockoutDuration;
  private final Object lock = new Object();
  private final Map<String, AttemptState> attempts = new LinkedHashMap<>();

  public LoginAttemptGuard(Clock clock) {
    this(
        clock,
        DEFAULT_MAX_TRACKED_ACCOUNTS,
        DEFAULT_MAX_FAILURES,
        DEFAULT_FAILURE_WINDOW,
        DEFAULT_LOCKOUT_DURATION);
  }

  public LoginAttemptGuard(
      Clock clock,
      int maxTrackedAccounts,
      int maxFailures,
      Duration failureWindow,
      Duration lockoutDuration) {
    this.clock = Objects.requireNonNull(clock, "clock");
    if (maxTrackedAccounts < 1) {
      throw new IllegalArgumentException("maxTrackedAccounts must be positive.");
    }
    if (maxFailures < 1) {
      throw new IllegalArgumentException("maxFailures must be positive.");
    }
    Objects.requireNonNull(failureWindow, "failureWindow");
    Objects.requireNonNull(lockoutDuration, "lockoutDuration");
    if (failureWindow.isZero() || failureWindow.isNegative()) {
      throw new IllegalArgumentException("failureWindow must be positive.");
    }
    if (lockoutDuration.isZero() || lockoutDuration.isNegative()) {
      throw new IllegalArgumentException("lockoutDuration must be positive.");
    }
    this.maxTrackedAccounts = maxTrackedAccounts;
    this.maxFailures = maxFailures;
    this.failureWindow = failureWindow;
    this.lockoutDuration = lockoutDuration;
  }

  /** Returns whether the normalized account key is currently locked out. */
  public boolean isLocked(String normalizedEmail) {
    String key = normalizeKey(normalizedEmail);
    if (key == null) {
      return false;
    }
    Instant now = clock.instant();
    synchronized (lock) {
      AttemptState state = attempts.get(key);
      if (state == null) {
        return false;
      }
      if (state.isExpiredAt(now)) {
        attempts.remove(key);
        return false;
      }
      return state.isLockedAt(now);
    }
  }

  /** Records one failed login attempt and activates lockout once the failure threshold is met. */
  public void recordFailure(String normalizedEmail) {
    String key = normalizeKey(normalizedEmail);
    if (key == null) {
      return;
    }
    Instant now = clock.instant();
    synchronized (lock) {
      AttemptState existing = attempts.get(key);
      if (existing != null && !existing.isExpiredAt(now)) {
        if (existing.isLockedAt(now)) {
          return;
        }
        int nextFailures = existing.failures() + 1;
        Instant lockedUntil = nextFailures >= maxFailures ? now.plus(lockoutDuration) : null;
        attempts.remove(key);
        attempts.put(key, new AttemptState(nextFailures, existing.windowExpiresAt(), lockedUntil));
        return;
      }
      if (existing != null) {
        attempts.remove(key);
      }
      makeRoomLocked(now);
      Instant lockedUntil = maxFailures == 1 ? now.plus(lockoutDuration) : null;
      attempts.put(key, new AttemptState(1, now.plus(failureWindow), lockedUntil));
    }
  }

  /** Clears failure and lockout state after a successful active login. */
  public void clear(String normalizedEmail) {
    String key = normalizeKey(normalizedEmail);
    if (key == null) {
      return;
    }
    synchronized (lock) {
      attempts.remove(key);
    }
  }

  int trackedAccountCount() {
    synchronized (lock) {
      return attempts.size();
    }
  }

  private void makeRoomLocked(Instant now) {
    if (attempts.size() < maxTrackedAccounts) {
      return;
    }
    Iterator<Map.Entry<String, AttemptState>> iterator = attempts.entrySet().iterator();
    while (iterator.hasNext()) {
      if (iterator.next().getValue().isExpiredAt(now)) {
        iterator.remove();
      }
    }
    if (attempts.size() >= maxTrackedAccounts) {
      Iterator<String> oldest = attempts.keySet().iterator();
      if (oldest.hasNext()) {
        oldest.next();
        oldest.remove();
      }
    }
  }

  private static String normalizeKey(String email) {
    if (email == null) {
      return null;
    }
    String trimmed = email.trim().toLowerCase(Locale.ROOT);
    return trimmed.isEmpty() ? null : trimmed;
  }

  private record AttemptState(int failures, Instant windowExpiresAt, Instant lockedUntil) {
    boolean isLockedAt(Instant now) {
      return lockedUntil != null && now.isBefore(lockedUntil);
    }

    boolean isExpiredAt(Instant now) {
      if (lockedUntil != null) {
        return !now.isBefore(lockedUntil);
      }
      return !now.isBefore(windowExpiresAt);
    }
  }
}
