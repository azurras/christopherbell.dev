package dev.christopherbell.configuration.security;

import static org.junit.jupiter.api.Assertions.assertFalse;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class StaticAssetRequestMatcherTest {
  private final StaticAssetRequestMatcher matcher = new StaticAssetRequestMatcher();

  @Test
  @DisplayName("Bootstrap WebJar paths are not treated as public static assets")
  void bootstrapWebJarAssetsAreExcluded() {
    var paths = List.of(
        "/webjars/bootstrap/5.3.8/css/bootstrap.min.css",
        "/webjars/bootstrap/5.3.8/js/bootstrap.bundle.min.js",
        "/webjars/bootstrap/5.3.3/css/bootstrap.min.css",
        "/webjars/other/1.0.0/example.js");

    for (var path : paths) {
      assertFalse(matcher.matches(request("GET", path)));
      assertFalse(matcher.matches(request("HEAD", path)));
      assertFalse(matcher.matches(request("POST", path)));
    }
  }

  private static MockHttpServletRequest request(String method, String path) {
    return new MockHttpServletRequest(method, path);
  }
}
