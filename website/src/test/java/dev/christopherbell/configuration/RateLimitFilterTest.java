package dev.christopherbell.configuration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import dev.christopherbell.configuration.filter.ApiErrorResponseWriter;
import dev.christopherbell.configuration.filter.RateLimitFilter;
import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket4j;
import io.github.bucket4j.Bucket;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import tools.jackson.databind.ObjectMapper;

public class RateLimitFilterTest {

  @Test
  void configuredLiteralWhitespaceAndPercentRemainPathData() throws Exception {
    for (String[] paths : List.of(
        new String[]{"/api/ name /login", "/api/%20name%20/login"},
        new String[]{"/api/%/login", "/api/%25/login"})) {
      var properties = new RateLimitProperties();
      properties.setRules(List.of(rule("literal", 1, Duration.ofMinutes(1), List.of("POST"),
          List.of(paths[0]))));
      var response = new MockHttpServletResponse();
      new RateLimitFilter(new ClientIpResolver(new ClientIpProperties()), properties)
          .doFilter(request("POST", paths[1]), response, mock(FilterChain.class));
      assertThat(response.getHeader("X-RateLimit-Limit")).isEqualTo("1");
    }
  }

  @Test
  void configuredAntPatternsKeepSupportingNonterminalDoubleWildcards() throws Exception {
    var properties = new RateLimitProperties();
    properties.setRules(List.of(rule("custom-auth", 1, Duration.ofMinutes(1), List.of("POST"),
        List.of("/api/accounts/**/login"))));
    var filter = new RateLimitFilter(new ClientIpResolver(new ClientIpProperties()), properties);
    var first = new MockHttpServletResponse();
    filter.doFilter(request("POST", "/%61pi/accounts/2024-12-15/login"), first, mock(FilterChain.class));
    var second = new MockHttpServletResponse();
    filter.doFilter(request("POST", "/api/accounts/2024-12-15/login"), second, mock(FilterChain.class));
    assertThat(first.getHeader("X-RateLimit-Limit")).isEqualTo("1");
    assertThat(second.getStatus()).isEqualTo(429);
  }

  @Test
  void encodedAndLiteralEndpointsShareTheSensitiveBucket() throws Exception {
    for (String encodedPath : List.of(
        "/%61pi/accounts/2024-12-15/login",
        "/api/accounts/2024-12-15/lo%67in")) {
      var properties = new RateLimitProperties();
      properties.getRules().stream().filter(rule -> "auth-mutations".equals(rule.getName()))
          .findFirst().orElseThrow().setCapacity(1);
      var filter = new RateLimitFilter(new ClientIpResolver(new ClientIpProperties()), properties);
      var chain = mock(FilterChain.class);
      var first = new MockHttpServletResponse();
      filter.doFilter(request("POST", encodedPath), first, chain);
      var denied = new MockHttpServletResponse();

      filter.doFilter(request("POST", "/api/accounts/2024-12-15/login"), denied, chain);

      assertThat(first.getHeader("X-RateLimit-Limit")).isEqualTo("1");
      assertThat(denied.getStatus()).isEqualTo(429);
      verify(chain).doFilter(any(HttpServletRequest.class), any(HttpServletResponse.class));
    }
  }

  @Test
  void encodedSeparatorsRemainInsideTheirOriginalPathSegment() throws Exception {
    var properties = new RateLimitProperties();
    var filter = new RateLimitFilter(new ClientIpResolver(new ClientIpProperties()), properties);
    var response = new MockHttpServletResponse();

    filter.doFilter(request("POST", "/api%2Faccounts/2024-12-15/login"),
        response, mock(FilterChain.class));

    assertThat(response.getHeader("X-RateLimit-Limit")).isEqualTo("10000");
  }

  @Test
  void malformedEncodedPathIsRejectedBeforeTheHandler() throws Exception {
    var filter = new RateLimitFilter(
        new ClientIpResolver(new ClientIpProperties()), new RateLimitProperties());
    var chain = mock(FilterChain.class);
    var response = new MockHttpServletResponse();

    filter.doFilter(request("POST", "/api/accounts/2024-12-15/lo%GGin"), response, chain);

    assertThat(response.getStatus()).isEqualTo(400);
    verify(chain, times(0)).doFilter(any(HttpServletRequest.class), any(HttpServletResponse.class));
  }

  @Test
  void exhaustedBucketReturnsStandardEnvelopeAndRateLimitGuidance() throws Exception {
    var properties = new RateLimitProperties();
    properties.setRules(List.of(rule(
        "test", 1, Duration.ofSeconds(30), List.of("POST"), List.of("/api/test"))));
    var filter = new RateLimitFilter(
        new ClientIpResolver(new ClientIpProperties()),
        properties,
        new ApiErrorResponseWriter(new ObjectMapper()),
        Clock.fixed(Instant.parse("2026-07-25T12:00:00Z"), ZoneOffset.UTC));
    var request = request("POST", "/api/test");
    var chain = mock(FilterChain.class);
    var allowed = new MockHttpServletResponse();
    filter.doFilter(request, allowed, chain);
    var denied = new MockHttpServletResponse();

    filter.doFilter(request, denied, chain);

    assertThat(allowed.getHeader("X-RateLimit-Limit")).isEqualTo("1");
    assertThat(allowed.getHeader("X-RateLimit-Remaining")).isEqualTo("0");
    assertThat(allowed.getHeader("X-RateLimit-Reset")).isEqualTo("1784980830");
    assertThat(denied.getStatus()).isEqualTo(429);
    assertThat(denied.getHeader("Retry-After")).isEqualTo("30");
    assertThat(denied.getHeader("X-RateLimit-Limit")).isEqualTo("1");
    assertThat(denied.getHeader("X-RateLimit-Remaining")).isEqualTo("0");
    assertThat(denied.getHeader("X-RateLimit-Reset")).isEqualTo("1784980830");
    assertThat(denied.getContentAsString())
        .contains("\"success\":false", "RATE_LIMITED");
  }

  @Test
  void fractionalRetryDelayRoundsUpToTheNextSecond() throws Exception {
    var properties = new RateLimitProperties();
    properties.setRules(List.of(rule(
        "test", 1, Duration.ofMillis(1500), List.of("POST"), List.of("/api/test"))));
    var filter = new RateLimitFilter(
        new ClientIpResolver(new ClientIpProperties()),
        properties,
        new ApiErrorResponseWriter(new ObjectMapper()),
        Clock.fixed(Instant.parse("2026-07-25T12:00:00Z"), ZoneOffset.UTC));
    var request = request("POST", "/api/test");
    filter.doFilter(request, new MockHttpServletResponse(), mock(FilterChain.class));
    var denied = new MockHttpServletResponse();

    filter.doFilter(request, denied, mock(FilterChain.class));

    assertThat(denied.getHeader("Retry-After")).isEqualTo("2");
    assertThat(denied.getHeader("X-RateLimit-Reset")).isEqualTo("1784980802");
  }

  @Test
  public void testDifferentIpSeparateBuckets() throws ServletException, IOException {
    Supplier<Bucket> supplier = () -> Bucket4j.builder()
        .addLimit(Bandwidth.simple(1, Duration.ofMinutes(1)))
        .build();
    RateLimitFilter filter = new RateLimitFilter(supplier, new ClientIpResolver(new ClientIpProperties()));
    FilterChain chain = mock(FilterChain.class);

    MockHttpServletRequest request1 = new MockHttpServletRequest();
    request1.setRemoteAddr("1.1.1.1");
    filter.doFilter(request1, new MockHttpServletResponse(), chain);

    MockHttpServletRequest request2 = new MockHttpServletRequest();
    request2.setRemoteAddr("2.2.2.2");
    filter.doFilter(request2, new MockHttpServletResponse(), chain);

    verify(chain, times(2))
        .doFilter(any(HttpServletRequest.class), any(HttpServletResponse.class));
  }

  @Test
  public void spoofedForwardedForFromUntrustedRemoteUsesSameBucket()
      throws ServletException, IOException {
    Supplier<Bucket> supplier = () -> Bucket4j.builder()
        .addLimit(Bandwidth.simple(1, Duration.ofMinutes(1)))
        .build();
    RateLimitFilter filter = new RateLimitFilter(supplier, new ClientIpResolver(new ClientIpProperties()));
    FilterChain chain = mock(FilterChain.class);

    MockHttpServletRequest request1 = new MockHttpServletRequest();
    request1.setRemoteAddr("10.0.0.20");
    request1.addHeader("X-Forwarded-For", "203.0.113.10");
    filter.doFilter(request1, new MockHttpServletResponse(), chain);

    MockHttpServletRequest request2 = new MockHttpServletRequest();
    request2.setRemoteAddr("10.0.0.20");
    request2.addHeader("X-Forwarded-For", "203.0.113.11");
    MockHttpServletResponse response2 = new MockHttpServletResponse();
    filter.doFilter(request2, response2, chain);

    assertEquals(429, response2.getStatus());
    verify(chain, times(1))
        .doFilter(any(HttpServletRequest.class), any(HttpServletResponse.class));
  }

  @Test
  public void configuredEndpointGroupsUseSeparateBuckets()
      throws ServletException, IOException {
    var properties = new RateLimitProperties();
    properties.setRules(List.of(
        rule("auth", 1, List.of("POST"), List.of("/api/accounts/*/login")),
        rule("default", 2, List.of(), List.of("/**"))));
    RateLimitFilter filter = new RateLimitFilter(
        new ClientIpResolver(new ClientIpProperties()),
        properties);
    FilterChain chain = mock(FilterChain.class);

    filter.doFilter(request("POST", "/api/accounts/2024-12-15/login"), new MockHttpServletResponse(), chain);
    var deniedAuthResponse = new MockHttpServletResponse();
    filter.doFilter(request("POST", "/api/accounts/2024-12-15/login"), deniedAuthResponse, chain);
    var defaultResponse = new MockHttpServletResponse();
    filter.doFilter(request("GET", "/css/app.css"), defaultResponse, chain);

    assertEquals(429, deniedAuthResponse.getStatus());
    assertEquals(200, defaultResponse.getStatus());
    verify(chain, times(2))
        .doFilter(any(HttpServletRequest.class), any(HttpServletResponse.class));
  }

  @Test
  public void stricterRuleOnlyAppliesToMatchingMethodAndPath()
      throws ServletException, IOException {
    var properties = new RateLimitProperties();
    properties.setRules(List.of(
        rule("vin-decode", 1, List.of("POST"), List.of("/api/vehicles/*/vin/decode")),
        rule("default", 10, List.of(), List.of("/**"))));
    RateLimitFilter filter = new RateLimitFilter(
        new ClientIpResolver(new ClientIpProperties()),
        properties);
    FilterChain chain = mock(FilterChain.class);

    filter.doFilter(request("GET", "/api/vehicles/2026-05-09/vin/decode"), new MockHttpServletResponse(), chain);
    filter.doFilter(request("POST", "/api/vehicles/2026-05-09/vin/decode"), new MockHttpServletResponse(), chain);
    var deniedVinResponse = new MockHttpServletResponse();
    filter.doFilter(request("POST", "/api/vehicles/2026-05-09/vin/decode"), deniedVinResponse, chain);

    assertEquals(429, deniedVinResponse.getStatus());
    verify(chain, times(2))
        .doFilter(any(HttpServletRequest.class), any(HttpServletResponse.class));
  }

  @Test
  void surgeOfSurviveMovementLeavesRoomForActionsAndLeaving() throws Exception {
    var properties = new RateLimitProperties();
    for (var rule : properties.getRules()) {
      if ("survive-movement".equals(rule.getName())) {
        assertEquals(250, rule.getCapacity());
        assertEquals(Duration.ofSeconds(5), rule.getWindow());
        assertEquals(List.of("POST"), rule.getMethods());
        rule.setCapacity(1);
        rule.setWindow(Duration.ofMinutes(1));
      } else if ("api-mutations".equals(rule.getName())) {
        rule.setCapacity(2);
      }
    }
    var filter = new RateLimitFilter(new ClientIpResolver(new ClientIpProperties()), properties);
    var chain = mock(FilterChain.class);
    var firstMove = new MockHttpServletResponse();
    var throttledMove = new MockHttpServletResponse();
    var action = new MockHttpServletResponse();
    var leave = new MockHttpServletResponse();
    var nestedMovement = new MockHttpServletResponse();

    filter.doFilter(request("POST", "/api/survive/v1/movement"), firstMove, chain);
    filter.doFilter(request("POST", "/api/survive/v1/movement"), throttledMove, chain);
    filter.doFilter(request("POST", "/api/survive/v1/actions"), action, chain);
    filter.doFilter(request("POST", "/api/survive/v1/movement/leave"), leave, chain);
    filter.doFilter(request("POST", "/api/survive/v1/movement/other"), nestedMovement, chain);

    assertEquals(200, firstMove.getStatus());
    assertEquals(429, throttledMove.getStatus());
    assertEquals(200, action.getStatus());
    assertEquals(200, leave.getStatus());
    assertEquals("2", nestedMovement.getHeader("X-RateLimit-Limit"));
    assertEquals(429, nestedMovement.getStatus());
  }

  @Test
  void newPublicRulesUseDedicatedBucketsWithoutShadowingSpecificLimits() throws Exception {
    assertUsesDedicatedBucket("POST", "/api/survive/v1/game", "survive-join");
    assertUsesDedicatedBucket("GET", "/api/posts/2026-07-29/stream", "sse-streams");
    assertUsesDedicatedBucket("GET", "/api/messages/2026-07-29/stream", "sse-streams");
    assertUsesDedicatedBucket("GET", "/api/notifications/2026-07-29/stream", "sse-streams");
    assertUsesDedicatedBucket(
        "GET", "/api/whatsforlunch/restaurant/2026-05-17/nearby", "wfl-public-lookups");
    assertUsesDedicatedBucket(
        "GET", "/api/whatsforlunch/restaurant/2026-05-17/nearby/zip/78701", "wfl-public-lookups");
    assertUsesDedicatedBucket(
        "GET", "/api/whatsforlunch/restaurant/2026-05-17/today", "wfl-public-lookups");
    assertUsesDedicatedBucket(
        "GET", "/api/whatsforlunch/restaurant/2026-05-17/top-liked", "wfl-public-lookups");
    assertUsesDedicatedBucket(
        "GET", "/api/whatsforlunch/restaurant/2026-05-17/profile/abc", "wfl-public-lookups");
    assertUsesDedicatedBucket("GET", "/api/posts/2026-07-26/feed", "public-api-reads");
    assertReadDoesNotUseDedicatedBucket(
        "GET", "/api/canes-box-tracker/2026-06-04/nearby/zip/78701", "public-api-reads");
    assertReadDoesNotUseDedicatedBucket(
        "GET", "/api/posts/2026-07-29/stream", "public-api-reads");
    assertReadDoesNotUseDedicatedBucket(
        "GET", "/api/whatsforlunch/restaurant/2026-05-17/today", "public-api-reads");
  }

  @Test
  void trustedProxyClientsReceiveIndependentBuckets() throws Exception {
    var clientIp = new ClientIpProperties();
    clientIp.setTrustedProxies(List.of("10.0.0.10"));
    Supplier<Bucket> supplier = () -> Bucket4j.builder()
        .addLimit(Bandwidth.simple(1, Duration.ofMinutes(1)))
        .build();
    RateLimitFilter filter = new RateLimitFilter(supplier, new ClientIpResolver(clientIp));
    FilterChain chain = mock(FilterChain.class);

    var first = request("POST", "/api/ordinary/2026-07-17/action");
    first.setRemoteAddr("10.0.0.10");
    first.addHeader("X-Forwarded-For", "203.0.113.10");
    filter.doFilter(first, new MockHttpServletResponse(), chain);
    var second = request("POST", "/api/ordinary/2026-07-17/action");
    second.setRemoteAddr("10.0.0.10");
    second.addHeader("X-Forwarded-For", "203.0.113.11");
    var response = new MockHttpServletResponse();
    filter.doFilter(second, response, chain);

    assertEquals(200, response.getStatus());
    verify(chain, times(2))
        .doFilter(any(HttpServletRequest.class), any(HttpServletResponse.class));
  }

  private int indexOf(List<RateLimitProperties.Rule> rules, String name) {
    for (int index = 0; index < rules.size(); index++) {
      if (name.equals(rules.get(index).getName())) {
        return index;
      }
    }
    return Integer.MAX_VALUE;
  }

  private RateLimitProperties.Rule rule(
      String name,
      long capacity,
      List<String> methods,
      List<String> paths
  ) {
    return new RateLimitProperties.Rule(name, capacity, Duration.ofMinutes(1), methods, paths);
  }

  private RateLimitProperties.Rule rule(
      String name,
      long capacity,
      Duration window,
      List<String> methods,
      List<String> paths
  ) {
    return new RateLimitProperties.Rule(name, capacity, window, methods, paths);
  }

  private void assertUsesDedicatedBucket(String method, String path, String ruleName)
      throws Exception {
    RateLimitProperties properties = new RateLimitProperties();
    properties.getRules().forEach(rule -> {
      if (ruleName.equals(rule.getName())) {
        rule.setCapacity(1);
      }
    });
    RateLimitFilter filter = new RateLimitFilter(
        new ClientIpResolver(new ClientIpProperties()), properties);
    FilterChain chain = mock(FilterChain.class);

    filter.doFilter(request(method, path), new MockHttpServletResponse(), chain);
    MockHttpServletResponse denied = new MockHttpServletResponse();
    filter.doFilter(request(method, path), denied, chain);

    assertEquals(429, denied.getStatus());
    assertThat(denied.getContentType()).startsWith("application/json");
    assertThat(denied.getContentAsString())
        .contains("\"success\":false", "RATE_LIMITED");
    verify(chain).doFilter(any(HttpServletRequest.class), any(HttpServletResponse.class));
  }

  private void assertReadDoesNotUseDedicatedBucket(String method, String path, String ruleName)
      throws Exception {
    RateLimitProperties properties = new RateLimitProperties();
    properties.getRules().forEach(rule -> {
      if (ruleName.equals(rule.getName())) {
        rule.setCapacity(1);
      }
    });
    RateLimitFilter filter = new RateLimitFilter(
        new ClientIpResolver(new ClientIpProperties()), properties);
    FilterChain chain = mock(FilterChain.class);

    filter.doFilter(request(method, path), new MockHttpServletResponse(), chain);
    MockHttpServletResponse second = new MockHttpServletResponse();
    filter.doFilter(request(method, path), second, chain);

    assertEquals(200, second.getStatus());
    verify(chain, times(2))
        .doFilter(any(HttpServletRequest.class), any(HttpServletResponse.class));
  }

  private MockHttpServletRequest request(String method, String path) {
    var request = new MockHttpServletRequest(method, path);
    request.setRemoteAddr("1.1.1.1");
    return request;
  }
}
