package dev.christopherbell.configuration;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.context.support.GenericApplicationContext;
import org.springframework.mock.env.MockEnvironment;

class ProductionSettingsApplicationContextInitializerTest {
  private static final String VALID_JWT =
      "production-test-jwt-secret-that-is-long-enough-for-hs256";

  private final ProductionSettingsApplicationContextInitializer initializer =
      new ProductionSettingsApplicationContextInitializer();

  @Test
  void productionAggregatesMissingSettingsWithoutLeakingValues() {
    var context = context("prod", Map.of(
        "APP_JWT_SECRET", "short-secret-value",
        "APP_MAIL_ENABLED", "true"));

    assertThatThrownBy(() -> initializer.initialize(context))
        .hasMessageContaining("Invalid production configuration")
        .hasMessageContaining(
            "SPRING_MONGODB_URI", "APP_JWT_SECRET", "APP_MAIL_FROM", "RESEND_API_KEY")
        .hasMessageNotContaining("short-secret-value");
  }

  @Test
  void malformedCredentialBearingMongoUriIsReportedWithoutLeakingIt() {
    String unsafeUri = "mongodb://user:super-secret@[invalid";
    var context = validProductionContext(Map.of("SPRING_MONGODB_URI", unsafeUri));

    assertThatThrownBy(() -> initializer.initialize(context))
        .hasMessageContaining("SPRING_MONGODB_URI")
        .hasMessageNotContaining(unsafeUri)
        .hasMessageNotContaining("super-secret");
  }

  @Test
  void explicitMailDisableMakesMailCredentialsOptional() {
    var context = validProductionContext(Map.of("APP_MAIL_ENABLED", "false"));

    assertThatCode(() -> initializer.initialize(context)).doesNotThrowAnyException();
  }

  @Test
  void enabledMailAcceptsConfiguredSenderAndProviderKey() {
    var context = validProductionContext(Map.of(
        "APP_MAIL_ENABLED", "true",
        "APP_MAIL_FROM", "noreply@christopherbell.dev",
        "RESEND_API_KEY", "re_test"));

    assertThatCode(() -> initializer.initialize(context)).doesNotThrowAnyException();
  }

  @Test
  void invalidSenderAndMailSwitchJoinTheSameRedactedReport() {
    var context = validProductionContext(Map.of(
        "APP_MAIL_ENABLED", "sometimes",
        "APP_MAIL_FROM", "not-an-email",
        "RESEND_API_KEY", "re_test"));

    assertThatThrownBy(() -> initializer.initialize(context))
        .hasMessageContaining("APP_MAIL_ENABLED", "APP_MAIL_FROM")
        .hasMessageNotContaining("not-an-email")
        .hasMessageNotContaining("re_test");
  }

  @Test
  void enabledMailRequiresAValidSenderAndNonPlaceholderKey() {
    var context = validProductionContext(Map.of(
        "APP_MAIL_ENABLED", "true",
        "APP_MAIL_FROM", "not-an-email",
        "RESEND_API_KEY", "re_your_resend_api_key"));

    assertThatThrownBy(() -> initializer.initialize(context))
        .hasMessageContaining("APP_MAIL_FROM", "RESEND_API_KEY")
        .hasMessageNotContaining("not-an-email")
        .hasMessageNotContaining("re_your_resend_api_key");
  }

  @Test
  void nonProductionProfilesAreNotSubjectToProductionRequirements() {
    assertThatCode(() -> initializer.initialize(context("local", Map.of())))
        .doesNotThrowAnyException();
  }

  @Test
  void productionAcceptsMongoWithoutBackendSelector() {
    var context = context("prod", Map.of(
        "SPRING_MONGODB_URI", "mongodb://127.0.0.1:27017/christopherbell",
        "APP_JWT_SECRET", VALID_JWT,
        "APP_MAIL_ENABLED", "false"));

    assertThatCode(() -> initializer.initialize(context)).doesNotThrowAnyException();
  }

  @Test
  void productionRejectsMongoUriWithoutDatabaseName() {
    var context = validProductionContext(Map.of(
        "SPRING_MONGODB_URI", "mongodb://127.0.0.1:27017"));

    assertThatThrownBy(() -> initializer.initialize(context))
        .hasMessageContaining("SPRING_MONGODB_URI")
        .hasMessageContaining("database name");
  }

  @Test
  void productionRejectsMongoUriWithEmptyDatabaseName() {
    var context = validProductionContext(Map.of(
        "SPRING_MONGODB_URI", "mongodb://127.0.0.1:27017/"));

    assertThatThrownBy(() -> initializer.initialize(context))
        .hasMessageContaining("SPRING_MONGODB_URI")
        .hasMessageContaining("database name");
  }

  @Test
  void productionRejectsLocalDevelopmentJwtSecret() {
    var localDefault = validProductionContext(Map.of(
        "APP_JWT_SECRET", "local-development-jwt-secret-change-me-at-least-32-bytes"));
    assertThatThrownBy(() -> initializer.initialize(localDefault))
        .hasMessageContaining("APP_JWT_SECRET")
        .hasMessageNotContaining("local-development-jwt-secret");

    var variant = validProductionContext(Map.of(
        "APP_JWT_SECRET", "my-local-development-override-secret-longer-than-32"));
    assertThatThrownBy(() -> initializer.initialize(variant))
        .hasMessageContaining("APP_JWT_SECRET")
        .hasMessageNotContaining("my-local-development");
  }

  @Test
  void productionRejectsInsecureBrowserSecurityOverridesWithoutLeakingValues() {
    var insecureCookies = validProductionContext(Map.of(
        "app.browser-security.authentication-cookie-secure", "false"));
    assertThatThrownBy(() -> initializer.initialize(insecureCookies))
        .hasMessageContaining("app.browser-security.authentication-cookie-secure");

    var disabledHsts = validProductionContext(Map.of(
        "app.browser-security.hsts-enabled", "false"));
    assertThatThrownBy(() -> initializer.initialize(disabledHsts))
        .hasMessageContaining("app.browser-security.hsts-enabled");

    var httpBaseUrl = validProductionContext(Map.of(
        "app.browser-security.public-base-url", "http://insecure.internal:8080"));
    assertThatThrownBy(() -> initializer.initialize(httpBaseUrl))
        .hasMessageContaining("app.browser-security.public-base-url")
        .hasMessageNotContaining("insecure.internal");

    var envBaseUrl = validProductionContext(Map.of(
        "APP_PUBLIC_BASE_URL", "http://env-insecure.internal:8080"));
    assertThatThrownBy(() -> initializer.initialize(envBaseUrl))
        .hasMessageContaining("app.browser-security.public-base-url")
        .hasMessageNotContaining("env-insecure.internal");
  }

  @Test
  void productionRejectsWildcardTrustedProxyCidrsAndAcceptsLoopback() {
    for (var wildcard : new String[] {
        "0.0.0.0/0", "::/0", "0:0:0:0:0:0:0:0/0", "127.0.0.1/32, ::0/0"}) {
      var context = validProductionContext(Map.of("client-ip.trusted-proxies", wildcard));
      assertThatThrownBy(() -> initializer.initialize(context))
          .hasMessageContaining("client-ip.trusted-proxies")
          .hasMessageNotContaining(wildcard);
    }

    var envWildcard = validProductionContext(Map.of("CLIENT_IP_TRUSTED_PROXIES", "0.0.0.0/0"));
    assertThatThrownBy(() -> initializer.initialize(envWildcard))
        .hasMessageContaining("client-ip.trusted-proxies");

    var indexedWildcard = validProductionContext(Map.of("client-ip.trusted-proxies[0]", "::/0"));
    assertThatThrownBy(() -> initializer.initialize(indexedWildcard))
        .hasMessageContaining("client-ip.trusted-proxies");

    var safe = validProductionContext(Map.of(
        "app.browser-security.authentication-cookie-secure", "true",
        "app.browser-security.hsts-enabled", "true",
        "app.browser-security.public-base-url", "https://www.christopherbell.dev",
        "client-ip.trusted-proxies", "127.0.0.1/32,::1/128,0.0.0.0/99999999999"));
    assertThatCode(() -> initializer.initialize(safe)).doesNotThrowAnyException();
  }

  @Test
  void productionRequiresMongoSettings() {
    var missing = context("prod", Map.of(
        "APP_JWT_SECRET", VALID_JWT,
        "APP_MAIL_ENABLED", "false"));
    assertThatThrownBy(() -> initializer.initialize(missing))
        .hasMessageContaining("SPRING_MONGODB_URI");
  }

  private GenericApplicationContext validProductionContext(Map<String, String> overrides) {
    var values = new LinkedHashMap<String, String>();
    values.put("SPRING_MONGODB_URI", "mongodb://127.0.0.1:27017/christopherbell");
    values.put("APP_JWT_SECRET", VALID_JWT);
    values.put("APP_MAIL_ENABLED", "false");
    values.putAll(overrides);
    return context("prod", values);
  }

  private GenericApplicationContext context(String profile, Map<String, String> values) {
    var environment = new MockEnvironment();
    environment.setActiveProfiles(profile);
    values.forEach(environment::setProperty);
    var context = new GenericApplicationContext();
    context.setEnvironment(environment);
    return context;
  }
}
