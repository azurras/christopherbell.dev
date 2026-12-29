package dev.christopherbell.account.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class LoginAttemptGuardTest {
  @Test
  void locksNormalizedEmailAfterFiveFailuresAndUnlocksAfterFifteenMinutes() {
    var clock = new MutableClock(Instant.parse("2026-12-28T12:00:00Z"));
    var guard = new LoginAttemptGuard(clock);

    for (int attempt = 0; attempt < 4; attempt++) {
      guard.recordFailure("User@Example.com");
      assertThat(guard.isLocked("user@example.com")).isFalse();
    }
    guard.recordFailure("user@example.com");

    assertThat(guard.isLocked("USER@example.com")).isTrue();
    assertThat(guard.isLocked("other@example.com")).isFalse();

    // Failures during lockout do not extend the lockout window indefinitely.
    clock.advance(Duration.ofMinutes(10));
    guard.recordFailure("user@example.com");
    assertThat(guard.isLocked("user@example.com")).isTrue();

    clock.advance(Duration.ofMinutes(5));
    assertThat(guard.isLocked("user@example.com")).isFalse();
  }

  @Test
  void resetsCounterAfterFailureWindowExpiresAndClearsOnSuccess() {
    var clock = new MutableClock(Instant.parse("2026-12-28T12:00:00Z"));
    var guard = new LoginAttemptGuard(clock);

    guard.recordFailure("alice@example.com");
    guard.recordFailure("alice@example.com");
    guard.recordFailure("alice@example.com");
    guard.recordFailure("alice@example.com");
    clock.advance(Duration.ofMinutes(15));
    guard.recordFailure("alice@example.com");
    assertThat(guard.isLocked("alice@example.com")).isFalse();

    guard.clear("ALICE@example.com");
    assertThat(guard.trackedAccountCount()).isZero();
  }

  @Test
  void evictsExpiredAndOldestEntriesAtMaxCapacity() {
    var clock = new MutableClock(Instant.parse("2026-12-28T12:00:00Z"));
    var guard = new LoginAttemptGuard(
        clock, 2, 5, Duration.ofMinutes(15), Duration.ofMinutes(15));

    guard.recordFailure("first@example.com");
    guard.recordFailure("second@example.com");
    guard.recordFailure("third@example.com");

    assertThat(guard.trackedAccountCount()).isEqualTo(2);

    clock.advance(Duration.ofMinutes(16));
    guard.recordFailure("fourth@example.com");
    assertThat(guard.trackedAccountCount()).isEqualTo(1);
  }

  @Test
  void ignoresBlankOrNullKeysAndValidatesConstructorBounds() {
    var clock = Clock.fixed(Instant.parse("2026-12-28T12:00:00Z"), ZoneOffset.UTC);
    var guard = new LoginAttemptGuard(clock);
    guard.recordFailure(null);
    guard.recordFailure("   ");
    assertThat(guard.isLocked(null)).isFalse();
    assertThat(guard.isLocked("   ")).isFalse();
    assertThat(guard.trackedAccountCount()).isZero();

    assertThatThrownBy(() -> new LoginAttemptGuard(
        clock, 0, 5, Duration.ofMinutes(15), Duration.ofMinutes(15)))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> new LoginAttemptGuard(
        clock, 10, 0, Duration.ofMinutes(15), Duration.ofMinutes(15)))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> new LoginAttemptGuard(
        clock, 10, 5, Duration.ZERO, Duration.ofMinutes(15)))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> new LoginAttemptGuard(
        clock, 10, 5, Duration.ofMinutes(15), Duration.ofSeconds(-1)))
        .isInstanceOf(IllegalArgumentException.class);
  }

  private static final class MutableClock extends Clock {
    private Instant now;

    private MutableClock(Instant now) {
      this.now = now;
    }

    private void advance(Duration duration) {
      this.now = this.now.plus(duration);
    }

    @Override
    public ZoneId getZone() {
      return ZoneOffset.UTC;
    }

    @Override
    public Clock withZone(ZoneId zone) {
      return this;
    }

    @Override
    public Instant instant() {
      return now;
    }
  }
}
