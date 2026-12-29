package dev.christopherbell.configuration;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.Validation;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;

class RateLimitPropertiesTest {
  @Test
  void rejectsNonPositiveBucketCountAtTheConfigurationBoundary() {
    var properties = new RateLimitProperties();
    properties.setMaxBuckets(0);

    try (var factory = Validation.buildDefaultValidatorFactory()) {
      assertThat(factory.getValidator().validate(properties))
          .anyMatch(violation -> "maxBuckets".equals(violation.getPropertyPath().toString()));
    }
  }

  @Test
  void rejectsNonPositiveRuleWindowAtTheConfigurationBoundary() {
    var properties = new RateLimitProperties();
    properties.getRules().getFirst().setWindow(Duration.ZERO);

    try (var factory = Validation.buildDefaultValidatorFactory()) {
      assertThat(factory.getValidator().validate(properties))
          .anyMatch(violation -> violation.getPropertyPath().toString().endsWith("window"));
    }
  }

  @Test
  void configuresCanesZipLookupRateLimitBeforeDefaultRules() {
    var properties = new RateLimitProperties();
    var rule = properties.getRules().stream()
        .filter(candidate -> "canes-zip-lookup".equals(candidate.getName()))
        .findFirst()
        .orElseThrow();

    assertThat(rule.getCapacity()).isEqualTo(20);
    assertThat(rule.getWindow()).isEqualTo(Duration.ofMinutes(1));
    assertThat(rule.getMethods()).containsExactly("GET");
    assertThat(rule.getPaths()).containsExactly("/api/canes-box-tracker/2026-06-04/nearby/zip/**");
  }

  @Test
  void configuresTighterUnauthenticatedRulesBeforeApiMutationsAndDefault() {
    var properties = new RateLimitProperties();
    var rules = properties.getRules();
    assertThat(properties.isRuleNamesUnique()).isTrue();

    assertRule(rules, "auth-mutations", 20, Duration.ofMinutes(1), List.of("POST"));
    assertRule(rules, "canes-zip-lookup", 20, Duration.ofMinutes(1), List.of("GET"));
    assertRule(rules, "survive-movement", 250, Duration.ofSeconds(5), List.of("POST"));
    assertRule(rules, "survive-join", 20, Duration.ofMinutes(1), List.of("POST"));
    assertRule(rules, "sse-streams", 30, Duration.ofMinutes(1), List.of("GET"));
    assertRule(rules, "wfl-public-lookups", 60, Duration.ofMinutes(1), List.of("GET"));
    assertRule(rules, "api-mutations", 300, Duration.ofMinutes(1),
        List.of("POST", "PUT", "PATCH", "DELETE"));
    assertRule(rules, "public-api-reads", 300, Duration.ofMinutes(1), List.of("GET"));
    assertRule(rules, "static-assets", 10_000, Duration.ofMinutes(1), List.of("GET"));
    assertRule(rules, "default", 10_000, Duration.ofMinutes(1), List.of());

    var names = rules.stream().map(RateLimitProperties.Rule::getName).toList();
    assertThat(names.indexOf("survive-join")).isLessThan(names.indexOf("api-mutations"));
    assertThat(names.indexOf("sse-streams")).isLessThan(names.indexOf("public-api-reads"));
    assertThat(names.indexOf("wfl-public-lookups")).isLessThan(names.indexOf("public-api-reads"));
    assertThat(names.indexOf("canes-zip-lookup")).isLessThan(names.indexOf("public-api-reads"));
    assertThat(names.indexOf("public-api-reads")).isLessThan(names.indexOf("static-assets"));
    assertThat(names.indexOf("static-assets")).isLessThan(names.indexOf("default"));
  }

  private static void assertRule(
      List<RateLimitProperties.Rule> rules,
      String name,
      long capacity,
      Duration window,
      List<String> methods) {
    var rule = rules.stream()
        .filter(candidate -> name.equals(candidate.getName()))
        .findFirst()
        .orElseThrow();
    assertThat(rule.getCapacity()).isEqualTo(capacity);
    assertThat(rule.getWindow()).isEqualTo(window);
    assertThat(rule.getMethods()).containsExactlyElementsOf(methods);
  }

  @Test
  void rejectsDuplicateRuleNamesAtTheConfigurationBoundary() {
    var properties = new RateLimitProperties();
    properties.setRules(List.of(
        new RateLimitProperties.Rule(
            "duplicate", 1, Duration.ofSeconds(1), List.of("GET"), List.of("/one")),
        new RateLimitProperties.Rule(
            "duplicate", 2, Duration.ofSeconds(2), List.of("POST"), List.of("/two"))));

    try (var factory = Validation.buildDefaultValidatorFactory()) {
      assertThat(factory.getValidator().validate(properties))
          .anyMatch(violation -> "ruleNamesUnique"
              .equals(violation.getPropertyPath().toString()));
    }
  }
}
