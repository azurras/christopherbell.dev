package dev.christopherbell.admin.activity;

import dev.christopherbell.account.api.LoginThrottledEvent;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Records sanitized login-throttling events in Back Office Activity without storing any PII.
 */
@Slf4j
@RequiredArgsConstructor
@Component
public class LoginThrottledActivityListener {
  static final String ACTOR_ID = "system";
  static final String ACTOR_USERNAME = "system";
  static final String ACTION = "LOGIN_THROTTLED";
  static final String TARGET_TYPE = "security";
  static final String TARGET_ID = "login";
  static final String TARGET_LABEL = "Login throttle";

  private final AdminActivityService adminActivityService;

  @EventListener
  public void onLoginThrottled(LoginThrottledEvent event) {
    try {
      adminActivityService.recordForActor(
          ACTOR_ID,
          ACTOR_USERNAME,
          ACTION,
          TARGET_TYPE,
          TARGET_ID,
          TARGET_LABEL,
          "%s rejected a throttled login attempt.",
          Map.of(
              "category", event.category(),
              "occurredOn", event.occurredOn().toString(),
              "source", "account-auth"));
    } catch (RuntimeException failure) {
      log.warn("Could not persist login throttle activity entry ({}).",
          failure.getClass().getSimpleName());
    }
  }
}
