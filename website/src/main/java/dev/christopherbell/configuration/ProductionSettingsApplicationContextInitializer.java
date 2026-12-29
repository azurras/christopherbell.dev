package dev.christopherbell.configuration;

import com.mongodb.ConnectionString;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

/** Rejects incomplete or unsafe production settings before the context is refreshed. */
public final class ProductionSettingsApplicationContextInitializer
    implements ApplicationContextInitializer<ConfigurableApplicationContext> {
  private static final Pattern EMAIL = Pattern.compile(
      "^[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}$", Pattern.CASE_INSENSITIVE);
  private static final int MIN_JWT_SECRET_LENGTH = 32;
  private static final String LOCAL_DEV_JWT_SECRET =
      "local-development-jwt-secret-change-me-at-least-32-bytes";
  private static final List<String> PLACEHOLDER_FRAGMENTS = List.of(
      "replace-with", "your_resend", "your-verified-domain", "example", "local-development");

  @Override
  public void initialize(ConfigurableApplicationContext context) {
    var environment = context.getEnvironment();
    if (!environment.acceptsProfiles(Profiles.of("prod"))) {
      return;
    }

    var violations = new ArrayList<String>();
    validatePersistence(environment, violations);
    validateJwt(environment, violations);
    validateBrowserSecurity(environment, violations);
    validateTrustedProxies(environment, violations);
    validateMail(environment, violations);
    if (!violations.isEmpty()) {
      throw new IllegalStateException(
          "Invalid production configuration:\n- " + String.join("\n- ", violations));
    }
  }

  private static void validatePersistence(Environment environment, List<String> violations) {
    validateMongo(environment, violations);
  }

  private static void validateMongo(Environment environment, List<String> violations) {
    var value = trimmed(environment, "SPRING_MONGODB_URI");
    if (value.isEmpty()) {
      violations.add("SPRING_MONGODB_URI is required.");
      return;
    }
    try {
      var connectionString = new ConnectionString(value);
      if (connectionString.getDatabase() == null || connectionString.getDatabase().isBlank()) {
        violations.add("SPRING_MONGODB_URI must specify a database name.");
      }
    } catch (RuntimeException unparseable) {
      violations.add("SPRING_MONGODB_URI must be a valid MongoDB connection string.");
    }
  }

  private static void validateJwt(Environment environment, List<String> violations) {
    var value = trimmed(environment, "APP_JWT_SECRET");
    if (value.length() < MIN_JWT_SECRET_LENGTH
        || value.equals(LOCAL_DEV_JWT_SECRET)
        || isPlaceholder(value)) {
      violations.add("APP_JWT_SECRET must be a non-placeholder value of at least 32 characters.");
    }
  }

  private static void validateBrowserSecurity(Environment environment, List<String> violations) {
    validateMustBeTrue(
        environment,
        "app.browser-security.authentication-cookie-secure",
        "APP_BROWSER_SECURITY_AUTHENTICATION_COOKIE_SECURE",
        violations);
    validateMustBeTrue(
        environment,
        "app.browser-security.hsts-enabled",
        "APP_BROWSER_SECURITY_HSTS_ENABLED",
        violations);
    var baseUrl = firstNonEmpty(
        environment, "app.browser-security.public-base-url", "APP_PUBLIC_BASE_URL");
    if (!baseUrl.isEmpty() && !baseUrl.toLowerCase(Locale.ROOT).startsWith("https://")) {
      violations.add("app.browser-security.public-base-url must use https:// in production.");
    }
  }

  private static void validateMustBeTrue(
      Environment environment,
      String propertyKey,
      String envKey,
      List<String> violations) {
    var value = firstNonEmpty(environment, propertyKey, envKey);
    if (!value.isEmpty() && !value.equalsIgnoreCase("true")) {
      violations.add(propertyKey + " must be true in production.");
    }
  }

  private static void validateTrustedProxies(Environment environment, List<String> violations) {
    var entries = new ArrayList<String>();
    collectCommaSeparated(trimmed(environment, "client-ip.trusted-proxies"), entries);
    collectCommaSeparated(trimmed(environment, "CLIENT_IP_TRUSTED_PROXIES"), entries);
    for (int index = 0; ; index++) {
      var indexed = trimmed(environment, "client-ip.trusted-proxies[" + index + "]");
      if (indexed.isEmpty()) {
        break;
      }
      entries.add(indexed);
    }
    for (var entry : entries) {
      if (isWildcardCidr(entry)) {
        violations.add("client-ip.trusted-proxies must not include wildcard CIDR entries.");
        return;
      }
    }
  }

  private static void collectCommaSeparated(String raw, List<String> target) {
    if (raw.isEmpty()) {
      return;
    }
    for (var part : raw.split(",", -1)) {
      var trimmedPart = part.trim();
      if (!trimmedPart.isEmpty()) {
        target.add(trimmedPart);
      }
    }
  }

  private static boolean isWildcardCidr(String entry) {
    int slash = entry.indexOf('/');
    if (slash < 0) {
      return false;
    }
    var prefix = entry.substring(slash + 1).trim();
    return prefix.matches("0+");
  }

  private static void validateMail(Environment environment, List<String> violations) {
    var switchValue = trimmed(environment, "APP_MAIL_ENABLED");
    var enabled = switchValue.isEmpty() || switchValue.equalsIgnoreCase("true");
    if (!switchValue.isEmpty()
        && !switchValue.equalsIgnoreCase("true")
        && !switchValue.equalsIgnoreCase("false")) {
      violations.add("APP_MAIL_ENABLED must be true or false.");
    }
    if (!enabled) {
      return;
    }

    var from = trimmed(environment, "APP_MAIL_FROM");
    if (!EMAIL.matcher(from).matches() || isPlaceholder(from)) {
      violations.add("APP_MAIL_FROM must be a valid non-placeholder email address.");
    }
    var key = trimmed(environment, "RESEND_API_KEY");
    if (key.isEmpty() || isPlaceholder(key)) {
      violations.add("RESEND_API_KEY must be a non-placeholder value.");
    }
  }

  private static String firstNonEmpty(Environment environment, String primary, String fallback) {
    var value = trimmed(environment, primary);
    return value.isEmpty() ? trimmed(environment, fallback) : value;
  }

  private static String trimmed(Environment environment, String key) {
    var value = environment.getProperty(key);
    return value == null ? "" : value.trim();
  }

  private static boolean isPlaceholder(String value) {
    var normalized = value.toLowerCase(Locale.ROOT);
    return PLACEHOLDER_FRAGMENTS.stream().anyMatch(normalized::contains);
  }
}
