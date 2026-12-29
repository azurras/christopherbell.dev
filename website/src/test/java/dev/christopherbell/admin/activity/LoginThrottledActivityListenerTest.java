package dev.christopherbell.admin.activity;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.account.api.LoginThrottledEvent;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class LoginThrottledActivityListenerTest {
  private static final Instant OCCURRED_ON = Instant.parse("2026-12-28T20:05:00Z");

  @Test
  @SuppressWarnings("unchecked")
  void onLoginThrottled_persistsSanitizedActivityWithoutPii() {
    var activityService = mock(AdminActivityService.class);
    var listener = new LoginThrottledActivityListener(activityService);

    listener.onLoginThrottled(LoginThrottledEvent.throttledAt(OCCURRED_ON));

    var messageCaptor = ArgumentCaptor.forClass(String.class);
    var metadataCaptor = ArgumentCaptor.forClass(Map.class);
    verify(activityService).recordForActor(
        org.mockito.ArgumentMatchers.eq("system"),
        org.mockito.ArgumentMatchers.eq("system"),
        org.mockito.ArgumentMatchers.eq("LOGIN_THROTTLED"),
        org.mockito.ArgumentMatchers.eq("security"),
        org.mockito.ArgumentMatchers.eq("login"),
        org.mockito.ArgumentMatchers.eq("Login throttle"),
        messageCaptor.capture(),
        metadataCaptor.capture());

    var metadata = (Map<String, String>) metadataCaptor.getValue();
    assertEquals("throttled", metadata.get("category"));
    assertEquals(OCCURRED_ON.toString(), metadata.get("occurredOn"));
    assertEquals("account-auth", metadata.get("source"));
    assertFalse(messageCaptor.getValue().contains("@"));
  }

  @Test
  void onLoginThrottled_swallowsPersistenceFailureSafely() {
    var activityService = mock(AdminActivityService.class);
    var listener = new LoginThrottledActivityListener(activityService);
    when(activityService.recordForActor(
        anyString(), anyString(), anyString(), anyString(),
        anyString(), anyString(), anyString(), anyMap()))
        .thenThrow(new IllegalStateException("database unavailable"));

    assertDoesNotThrow(() -> listener.onLoginThrottled(LoginThrottledEvent.throttledAt(OCCURRED_ON)));
  }
}
