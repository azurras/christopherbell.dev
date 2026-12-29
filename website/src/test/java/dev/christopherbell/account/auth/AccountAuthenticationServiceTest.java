package dev.christopherbell.account.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.api.LoginThrottledEvent;
import dev.christopherbell.account.api.LoginTokens;
import dev.christopherbell.account.model.AccountLoginRequest;
import dev.christopherbell.libs.api.exception.InvalidTokenException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;

class AccountAuthenticationServiceTest {
  private static final Instant NOW = Instant.parse("2026-12-28T20:00:00Z");

  @Test
  void loginAccount_whenThrottled_publishesSanitizedLoginThrottledEvent() {
    var accountRepository = mock(AccountRepository.class);
    var accountLoginStore = mock(AccountLoginStore.class);
    var sessionRevoker = mock(AccountSessionRevoker.class);
    var loginTokens = mock(LoginTokens.class);
    var eventPublisher = mock(ApplicationEventPublisher.class);
    var clock = Clock.fixed(NOW, ZoneOffset.UTC);
    var service = new AccountAuthenticationService(
        accountRepository,
        accountLoginStore,
        sessionRevoker,
        loginTokens,
        clock,
        new LoginAttemptGuard(clock),
        eventPublisher);

    when(accountRepository.findByEmailIgnoreCase("victim@example.test"))
        .thenReturn(Optional.empty());
    var attempt = new AccountLoginRequest("victim@example.test", "wrong-password");

    for (int i = 0; i < LoginAttemptGuard.DEFAULT_MAX_FAILURES; i++) {
      assertThrows(InvalidTokenException.class, () -> service.loginAccount(attempt));
    }
    verify(eventPublisher, never()).publishEvent(any());

    assertThrows(InvalidTokenException.class, () -> service.loginAccount(attempt));
    var captor = ArgumentCaptor.forClass(LoginThrottledEvent.class);
    verify(eventPublisher).publishEvent(captor.capture());
    assertEquals(NOW, captor.getValue().occurredOn());
    assertEquals("throttled", captor.getValue().category());
  }

  @Test
  void loginThrottledEvent_rejectsMissingTimestampOrNonGenericCategory() {
    assertThrows(NullPointerException.class, () -> LoginThrottledEvent.throttledAt(null));
    assertThrows(
        IllegalArgumentException.class,
        () -> new LoginThrottledEvent(NOW, "victim@example.test"));
  }
}
