package dev.christopherbell.configuration;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.christopherbell.configuration.security.SecurityConfig;
import java.lang.reflect.Method;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.web.util.matcher.RequestMatcher;

/**
 * Unit tests for public route rules that should not require authentication.
 */
class SecurityConfigTest {
  @Test
  void surviveExposesOnlyItsPageAndExactGameCommands() throws Exception {
    var matchers = publicMatchers();
    for (var path : List.of("/survive", "/survive/", "/api/survive/v1/game",
        "/licenses/survive-MIT.txt")) {
      assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", path))));
    }
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", "/licenses/survive-GPL-3.0.txt"))));
    for (var path : List.of("/api/survive/v1/game", "/api/survive/v1/actions")) {
      assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", path))));
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("DELETE", path))));
    }
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", "/survive"))));
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", "/api/survive/v1/actions"))));
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", "/api/survive/v1/reset-world"))));
  }

  @Test void headCanReadVersionedAssetsWithoutOpeningPrivateRoutes() throws Exception {
    var matchers = publicMatchers();
    for (var path : List.of("/fingerprint/js/app.js", "/fingerprint/css/main.css",
        "/fingerprint/images/logo.png", "/webjars/bootstrap/5.3.8/css/bootstrap.min.css")) {
      assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("HEAD", path))));
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", path))));
    }
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("HEAD", "/api/site-monitor/v1"))));
  }
  @Test
  void removedRoutesAndApisAreNotListedInPublicMatchers() throws Exception {
    var matchers = publicMatchers();
    for (var path : List.of(
        "/api/site-monitor/v1",
        "/api/location/zip/78701",
        "/api/blog/v1/posts",
        "/api/blog/v1/posts/post-1",
        "/api/photo/v1")) {
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", path))), path);
    }
    assertFalse(matchers.stream().anyMatch(
        matcher -> matcher.matches(request("POST", "/api/vehicles/2026-07-26/vin/decode/batch"))));
    assertFalse(matchers.stream().anyMatch(
        matcher -> matcher.matches(request("POST", "/api/vehicles/2026-05-09/vin/decode"))));
    for (var path : List.of("/software-handoff-kit", "/software-handoff-kit/preview")) {
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", path))));
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("PUT", path))));
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("DELETE", path))));
    }
  }

  @Test
  @DisplayName("Favicon is a public browser asset")
  void publicMatchers_whenFaviconRequested_matchesWithoutAuthentication() throws Exception {
    var request = new MockHttpServletRequest("GET", "/favicon.ico");
    request.setServletPath("/favicon.ico");

    assertTrue(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request)));
  }

  @Test
  void publicMatchers_exposeOnlyVoidFeedStreamAndKeepMessageStreamPrivate() throws Exception {
    var matchers = publicMatchers();
    var postStream = "/api/posts/2026-07-29/stream";
    var messageStream = "/api/messages/2026-07-29/stream";

    assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", postStream))));
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", postStream))));
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", messageStream))));
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", messageStream))));
  }

  @Test
  void publicMatchers_keepNotificationStreamAndTypingPrivate() throws Exception {
    var matchers = publicMatchers();
    var notificationStream = "/api/notifications/2026-07-29/stream";
    var typing = "/api/messages/2026-07-29/conversation/bob/typing";

    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", notificationStream))));
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", typing))));
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", typing))));
  }

  @Test
  void publicMatchers_allowGetDiscoverySearchAndRejectPost() throws Exception {
    var matchers = publicMatchers();
    var search = "/api/posts/2026-07-28/discovery/search";

    assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", search))));
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", search))));
  }

  @Test
  @DisplayName("WFL ZIP nearby endpoint is public")
  void publicMatchers_whenWflZipNearbyRequested_matchesWithoutAuthentication() throws Exception {
    var path = "/api/whatsforlunch/restaurant/2026-05-17/nearby/zip/78701";
    var request = new MockHttpServletRequest("GET", path);
    request.setServletPath(path);

    assertTrue(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request)));
  }

  @Test
  void publicMatchers_whenWflFreshnessRequested_matchesOnlyGetWithoutAuthentication()
      throws Exception {
    var path = "/api/whatsforlunch/restaurant/2026-07-26/freshness";

    assertTrue(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request("GET", path))));
    assertFalse(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request("POST", path))));
  }

  @Test
  void publicMatchers_whenWflTopLikedRequested_exposesOnlyPublicReads() throws Exception {
    var api = "/api/whatsforlunch/restaurant/2026-05-17/top-liked";
    var canonicalPage = "/wfl/top-liked";
    var legacyPage = "/wfl/top-rated";
    var vote = "/api/whatsforlunch/restaurant/2026-05-17/restaurant-1/vote";

    assertTrue(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request("GET", api))));
    assertFalse(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request("PUT", api))));
    assertTrue(publicMatchers().stream().anyMatch(
        matcher -> matcher.matches(request("GET", canonicalPage))));
    assertTrue(publicMatchers().stream().anyMatch(
        matcher -> matcher.matches(request("GET", legacyPage))));
    assertFalse(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request("PUT", vote))));
  }

  @Test
  @DisplayName("Cane's Box Tracker tool page is public")
  void publicMatchers_whenCanesBoxTrackerToolRequested_matchesWithoutAuthentication() throws Exception {
    var path = "/canes-box-tracker";
    var request = new MockHttpServletRequest("GET", path);
    request.setServletPath(path);

    assertTrue(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request)));
  }

  @Test
  @DisplayName("Cane's Box Tracker tool page is public with a trailing slash")
  void publicMatchers_whenCanesBoxTrackerToolTrailingSlashRequested_matchesWithoutAuthentication() throws Exception {
    var path = "/canes-box-tracker/";
    var request = new MockHttpServletRequest("GET", path);
    request.setServletPath(path);

    assertTrue(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request)));
  }

  @Test
  void publicMatchers_allowGetCanesFeedAndBadgeAndRejectMutations() throws Exception {
    var matchers = publicMatchers();
    for (var path : List.of("/canes-box-tracker/feed.xml", "/canes-box-tracker/badge.svg")) {
      assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", path))), path);
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", path))), path);
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("DELETE", path))), path);
    }
  }

  @Test
  void publicMatchers_allowGetCanesZipLookupAndRejectPost() throws Exception {
    var matchers = publicMatchers();
    var path = "/api/canes-box-tracker/2026-06-04/nearby/zip/78701";

    assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", path))));
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", path))));
  }

  @Test
  @DisplayName("Notifications page shell is public")
  void publicMatchers_whenNotificationsPageRequested_matchesWithoutAuthentication() throws Exception {
    var path = "/notifications";
    var request = new MockHttpServletRequest("GET", path);
    request.setServletPath(path);

    assertTrue(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request)));
  }

  @Test
  @DisplayName("Removed disk-feature API and worker paths require authentication before MVC 404")
  void publicMatchers_whenRemovedDiskFeaturesRequested_rejectsApiAndWorkerPaths() throws Exception {
    var diskFeatures = request("GET", "/api/disk-features");
    var musicAccess = request("GET", "/api/music/2026-07-28/access");
    var sharedEntries = request("GET", "/api/shared-folder/2026-07-17/entries");
    var worker = request("GET", "/shared-folder-auth-sw.js");

    assertFalse(publicMatchers().stream().anyMatch(matcher -> matcher.matches(diskFeatures)));
    assertFalse(publicMatchers().stream().anyMatch(matcher -> matcher.matches(musicAccess)));
    assertFalse(publicMatchers().stream().anyMatch(matcher -> matcher.matches(sharedEntries)));
    assertFalse(publicMatchers().stream().anyMatch(matcher -> matcher.matches(worker)));
  }

  @Test
  @DisplayName("Only legacy API login bypasses CSRF; browser cookie login does not")
  void csrfBypass_whenLoginModeChanges_matchesOnlyLegacyApiContract() {
    var legacyLogin = request("POST", "/api/accounts/2024-12-15/login");
    var browserLogin = request("POST", "/api/accounts/2024-12-15/login");
    browserLogin.addHeader("X-CBELL-Browser-Session", "cookie");
    var loginPage = request("GET", "/api/accounts/2024-12-15/login");
    var otherPost = request("POST", "/api/accounts/2024-12-15/create");

    assertTrue(SecurityConfig.isLegacyApiLogin(legacyLogin));
    assertFalse(SecurityConfig.isLegacyApiLogin(browserLogin));
    assertFalse(SecurityConfig.isLegacyApiLogin(loginPage));
    assertFalse(SecurityConfig.isLegacyApiLogin(otherPost));
  }

  @Test
  @DisplayName("Only the pinned Bootstrap WebJar is public")
  void publicContentMatchersAreGetOnly() throws Exception {
    var paths = List.of(
        "/webjars/bootstrap/5.3.8/css/bootstrap.min.css",
        "/webjars/bootstrap/5.3.8/js/bootstrap.bundle.min.js");

    for (var path : paths) {
      assertTrue(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request("GET", path))));
      assertFalse(publicMatchers().stream().anyMatch(matcher -> matcher.matches(request("POST", path))));
    }
    assertFalse(publicMatchers().stream().anyMatch(matcher ->
        matcher.matches(request("GET", "/webjars/bootstrap/5.3.3/css/bootstrap.min.css"))));
    assertFalse(publicMatchers().stream().anyMatch(matcher ->
        matcher.matches(request("GET", "/webjars/other/1.0.0/example.js"))));
  }

  @Test
  @DisplayName("Unknown HTML GETs reach the 404 renderer without opening protected namespaces")
  void unknownHtmlFallbackExcludesProtectedNamespacesAndMutations() throws Exception {
    var matchers = publicMatchers();

    assertTrue(matchers.stream().anyMatch(matcher ->
        matcher.matches(request("GET", "/definitely-not-a-real-page"))));
    assertTrue(matchers.stream().anyMatch(matcher ->
        matcher.matches(request("GET", "/not-a-real/page"))));
    assertFalse(matchers.stream().anyMatch(matcher ->
        matcher.matches(request("POST", "/definitely-not-a-real-page"))));
    for (var path : List.of(
        "/api/admin/secret",
        "/actuator/health",
        "/v3/api-docs",
        "/swagger-ui/index.html",
        "/ap/private",
        "/.well-known/private",
        "/nodeinfo/private")) {
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", path))));
    }

    var encodedApi = request("GET", "/%61pi/admin/secret");
    encodedApi.setServletPath("/api/admin/secret");
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(encodedApi)));

    var encodedActuator = request("GET", "/%61ctuator/health");
    encodedActuator.setServletPath("/actuator/health");
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(encodedActuator)));

    assertFalse(matchers.stream().anyMatch(matcher ->
        matcher.matches(request("GET", "/some%20unknown/page"))));

    var contextPathApi = request("GET", "/site/api/admin/secret");
    contextPathApi.setContextPath("/site");
    contextPathApi.setServletPath("/api/admin/secret");
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(contextPathApi)));
  }

  @Test
  @DisplayName("Removed federation discovery routes are not publicly accessible")
  void federationMatchersAreRemovedAndFailClosed() throws Exception {
    var paths = List.of(
        "/.well-known/webfinger",
        "/.well-known/nodeinfo",
        "/nodeinfo/2.1",
        "/ap/users/chris",
        "/ap/users/chris/outbox",
        "/ap/users/chris/followers",
        "/ap/users/chris/following");

    for (var path : paths) {
      assertFalse(publicMatchers().stream().anyMatch(
          matcher -> matcher.matches(request("GET", path))));
      assertFalse(publicMatchers().stream().anyMatch(
          matcher -> matcher.matches(request("POST", path))));
    }
    assertFalse(publicMatchers().stream().anyMatch(
        matcher -> matcher.matches(request("POST", "/ap/users/chris/inbox"))));
    assertFalse(publicMatchers().stream().anyMatch(
        matcher -> matcher.matches(request("POST", "/ap/inbox"))));
  }

  @Test
  void publicMatchersScopeRootAuthApisAndHtmlPagesByMethod() throws Exception {
    var matchers = publicMatchers();
    assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", "/"))));
    assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("HEAD", "/"))));
    assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", "/"))));

    for (var path : List.of(
        "/api/accounts/2024-12-15/login",
        "/api/accounts/2024-12-15/logout",
        "/api/accounts/2024-12-15/create",
        "/api/accounts/2024-12-15/password-reset/request",
        "/api/accounts/2024-12-15/password-reset/confirm")) {
      assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", path))), path);
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", path))), path);
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("DELETE", path))), path);
    }

    for (var path : List.of(
        "/login",
        "/signup",
        "/forgot-password",
        "/reset-password",
        "/void",
        "/void/explore",
        "/back-office",
        "/canes-box-tracker",
        "/canes-box-tracker/ny",
        "/wfl",
        "/wfl/favorites",
        "/wfl/top-liked",
        "/wfl/top-rated",
        "/wfl/restaurants/r1",
        "/profile",
        "/messages",
        "/notifications",
        "/report",
        "/u/alice",
        "/p/123")) {
      assertTrue(matchers.stream().anyMatch(matcher -> matcher.matches(request("GET", path))), path);
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("POST", path))), path);
      assertFalse(matchers.stream().anyMatch(matcher -> matcher.matches(request("DELETE", path))), path);
    }
  }

  @Test
  void publicMatchers_whenVoidBookmarksRequested_requiresAuthentication() throws Exception {
    assertFalse(publicMatchers().stream().anyMatch(
        matcher -> matcher.matches(request("GET", "/api/posts/2026-07-29/bookmarks"))));
    assertFalse(publicMatchers().stream().anyMatch(
        matcher -> matcher.matches(request("PUT", "/api/posts/2026-07-29/p1/bookmark"))));
    assertFalse(publicMatchers().stream().anyMatch(
        matcher -> matcher.matches(request("DELETE", "/api/posts/2026-07-29/p1/bookmark"))));
  }

  private MockHttpServletRequest request(String method, String path) {
    var request = new MockHttpServletRequest(method, path);
    request.setServletPath(path);
    return request;
  }

  @SuppressWarnings("unchecked")
  private List<RequestMatcher> publicMatchers() throws Exception {
    Method method = SecurityConfig.class.getDeclaredMethod("publicMatchersList");
    method.setAccessible(true);
    return (List<RequestMatcher>) method.invoke(new SecurityConfig());
  }
}
