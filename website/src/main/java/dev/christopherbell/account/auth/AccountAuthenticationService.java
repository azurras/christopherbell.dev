package dev.christopherbell.account.auth;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.api.LoginThrottledEvent;
import dev.christopherbell.account.api.LoginTokens;
import dev.christopherbell.account.model.Account;
import dev.christopherbell.account.model.AccountLoginRequest;
import dev.christopherbell.account.model.AccountStatus;
import dev.christopherbell.libs.api.exception.InvalidTokenException;
import dev.christopherbell.libs.security.EmailSanitizer;
import dev.christopherbell.libs.security.PasswordUtil;
import java.security.NoSuchAlgorithmException;
import java.security.spec.InvalidKeySpecException;
import java.time.Clock;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.IncorrectResultSizeDataAccessException;
import org.springframework.stereotype.Service;

/**
 * Handles account authentication so login rules can evolve without expanding account CRUD.
 */
@Slf4j
@Service
public class AccountAuthenticationService {
  private static final String PUBLIC_REJECTION = "Login failed.";
  private static final String DUMMY_CURRENT_HASH = createDummyCurrentHash();
  private final AccountRepository accountRepository;
  private final AccountLoginStore accountLoginStore;
  private final AccountSessionRevoker sessionRevoker;
  private final LoginTokens loginTokens;
  private final Clock clock;
  private final LoginAttemptGuard loginAttemptGuard;
  private final ApplicationEventPublisher eventPublisher;

  @Autowired
  public AccountAuthenticationService(
      AccountRepository accountRepository,
      AccountLoginStore accountLoginStore,
      AccountSessionRevoker sessionRevoker,
      LoginTokens loginTokens,
      Clock clock,
      ApplicationEventPublisher eventPublisher) {
    this(
        accountRepository,
        accountLoginStore,
        sessionRevoker,
        loginTokens,
        clock,
        new LoginAttemptGuard(clock),
        eventPublisher);
  }

  public AccountAuthenticationService(
      AccountRepository accountRepository,
      AccountLoginStore accountLoginStore,
      AccountSessionRevoker sessionRevoker,
      LoginTokens loginTokens,
      Clock clock) {
    this(
        accountRepository,
        accountLoginStore,
        sessionRevoker,
        loginTokens,
        clock,
        new LoginAttemptGuard(clock),
        ignoredEvent -> {});
  }

  public AccountAuthenticationService(
      AccountRepository accountRepository,
      AccountLoginStore accountLoginStore,
      AccountSessionRevoker sessionRevoker,
      LoginTokens loginTokens,
      Clock clock,
      LoginAttemptGuard loginAttemptGuard) {
    this(
        accountRepository,
        accountLoginStore,
        sessionRevoker,
        loginTokens,
        clock,
        loginAttemptGuard,
        ignoredEvent -> {});
  }

  public AccountAuthenticationService(
      AccountRepository accountRepository,
      AccountLoginStore accountLoginStore,
      AccountSessionRevoker sessionRevoker,
      LoginTokens loginTokens,
      Clock clock,
      LoginAttemptGuard loginAttemptGuard,
      ApplicationEventPublisher eventPublisher) {
    this.accountRepository = accountRepository;
    this.accountLoginStore = accountLoginStore;
    this.sessionRevoker = sessionRevoker;
    this.loginTokens = loginTokens;
    this.clock = clock;
    this.loginAttemptGuard = loginAttemptGuard;
    this.eventPublisher = eventPublisher;
  }

  /**
   * Validates login information and returns a signed JWT for active accounts.
   */
  public String loginAccount(AccountLoginRequest accountLoginRequest)
      throws InvalidTokenException {
    try {
      var sanitizedEmail = EmailSanitizer.sanitize(accountLoginRequest.email());
      var password = accountLoginRequest.password();
      if (loginAttemptGuard.isLocked(sanitizedEmail)) {
        PasswordUtil.verifyPassword(password, null, DUMMY_CURRENT_HASH);
        log.info("Rejected account login category=throttled");
        eventPublisher.publishEvent(LoginThrottledEvent.throttledAt(clock.instant()));
        throw rejectedLogin();
      }
      var account = accountRepository
          .findByEmailIgnoreCase(sanitizedEmail)
          .orElse(null);
      var verified = account == null
          ? PasswordUtil.verifyPassword(password, null, DUMMY_CURRENT_HASH)
          : PasswordUtil.verifyPassword(
              password, account.getPasswordSalt(), account.getPasswordHash());
      if (account == null || !verified || account.getStatus() != AccountStatus.ACTIVE) {
        loginAttemptGuard.recordFailure(sanitizedEmail);
        log.info("Rejected account login category={}", rejectionCategory(account, verified));
        throw rejectedLogin();
      }

      boolean rehashRequired = PasswordUtil.needsRehash(
          account.getPasswordSalt(), account.getPasswordHash());
      var currentHash = rehashRequired
          ? PasswordUtil.upgradePassword(
              password, account.getPasswordSalt(), account.getPasswordHash())
          : account.getPasswordHash();
      var current = accountLoginStore.completeLogin(account, currentHash, clock.instant())
          .filter(updated -> updated.getStatus() == AccountStatus.ACTIVE)
          .orElseThrow(this::rejectedLogin);
      if (rehashRequired) {
        sessionRevoker.revokeAll(current.getId());
      }
      loginAttemptGuard.clear(sanitizedEmail);
      log.info("Successful login for account with id: {}", current.getId());
      return loginTokens.issueFor(current);
    } catch (NoSuchAlgorithmException | InvalidKeySpecException | IllegalArgumentException
        | IncorrectResultSizeDataAccessException failure) {
      log.warn("Rejected account login because credential verification failed safely.");
      throw rejectedLogin(failure);
    }
  }

  private String rejectionCategory(Account account, boolean verified) {
    if (account == null) {
      return "unknown-account";
    }
    if (!verified) {
      return "invalid-password";
    }
    return "inactive-account";
  }

  private InvalidTokenException rejectedLogin() {
    return new InvalidTokenException(PUBLIC_REJECTION);
  }

  private InvalidTokenException rejectedLogin(Exception cause) {
    return new InvalidTokenException(PUBLIC_REJECTION, cause);
  }

  private static String createDummyCurrentHash() {
    try {
      return PasswordUtil.hashPassword("not-a-real-account-password");
    } catch (NoSuchAlgorithmException | InvalidKeySpecException impossible) {
      throw new IllegalStateException("Password hashing is unavailable.", impossible);
    }
  }
}
