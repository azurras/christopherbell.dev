package dev.christopherbell.post.preview;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.springframework.security.access.AccessDeniedException;

class PostLinkPreviewRateLimiterTest {
  @Test
  void allowsRequestsUpToBudgetAndReportsRetryAfterWhenExceeded() {
    var clock = new MutableClock(Instant.parse("2026-12-29T12:00:00Z"));
    var limiter = new PostLinkPreviewRateLimiter(clock, 2, Duration.ofSeconds(60), 10);

    assertThat(limiter.tryAcquire("acct-1"))
        .isEqualTo(new PostLinkPreviewRateLimiter.Decision.Allowed());
    clock.advance(Duration.ofMillis(200));
    assertThat(limiter.tryAcquire("acct-1"))
        .isEqualTo(new PostLinkPreviewRateLimiter.Decision.Allowed());
    assertThat(limiter.tryAcquire("acct-1"))
        .isEqualTo(new PostLinkPreviewRateLimiter.Decision.Limited(60L));

    clock.advance(Duration.ofSeconds(59).plusMillis(700));
    assertThat(limiter.tryAcquire("acct-1"))
        .isEqualTo(new PostLinkPreviewRateLimiter.Decision.Limited(1L));

    clock.advance(Duration.ofMillis(100));
    assertThat(limiter.tryAcquire("acct-1"))
        .isEqualTo(new PostLinkPreviewRateLimiter.Decision.Allowed());
  }

  @Test
  void isolatesBudgetsPerAccountAndEvictsWhenFull() {
    var clock = new MutableClock(Instant.parse("2026-12-29T12:00:00Z"));
    var limiter = new PostLinkPreviewRateLimiter(clock, 1, Duration.ofSeconds(60), 2);

    assertThat(limiter.tryAcquire("acct-1"))
        .isEqualTo(new PostLinkPreviewRateLimiter.Decision.Allowed());
    assertThat(limiter.tryAcquire("acct-2"))
        .isEqualTo(new PostLinkPreviewRateLimiter.Decision.Allowed());
    assertThat(limiter.tryAcquire("acct-1"))
        .isInstanceOf(PostLinkPreviewRateLimiter.Decision.Limited.class);
    assertThat(limiter.trackedAccountCount()).isEqualTo(2);

    assertThat(limiter.tryAcquire("acct-3"))
        .isEqualTo(new PostLinkPreviewRateLimiter.Decision.Allowed());
    assertThat(limiter.trackedAccountCount()).isEqualTo(2);
    assertThat(limiter.tryAcquire("acct-2"))
        .isEqualTo(new PostLinkPreviewRateLimiter.Decision.Allowed());
  }

  @Test
  void rejectsBlankOrControlCharacterAccountIds() {
    var clock = new MutableClock(Instant.parse("2026-12-29T12:00:00Z"));
    var limiter = new PostLinkPreviewRateLimiter(clock);

    assertThatThrownBy(() -> limiter.tryAcquire(null)).isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> limiter.tryAcquire("   ")).isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> limiter.tryAcquire("acct\n1")).isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> limiter.tryAcquire("a".repeat(129)))
        .isInstanceOf(AccessDeniedException.class);
  }

  private static final class MutableClock extends Clock {
    private Instant instant;
    private final ZoneId zone;

    private MutableClock(Instant initial) {
      this(initial, ZoneOffset.UTC);
    }

    private MutableClock(Instant initial, ZoneId zone) {
      this.instant = initial;
      this.zone = zone;
    }

    void advance(Duration duration) {
      instant = instant.plus(duration);
    }

    @Override
    public ZoneId getZone() {
      return zone;
    }

    @Override
    public Clock withZone(ZoneId targetZone) {
      return new MutableClock(instant, targetZone);
    }

    @Override
    public Instant instant() {
      return instant;
    }
  }
}
