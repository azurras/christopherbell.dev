package dev.christopherbell.configuration.security.browser;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class InteractiveBrowserRequestTest {
  private final InteractiveBrowserRequest classifier = new InteractiveBrowserRequest();

  @Test
  void pageNavigationAndUserMutationsRenewTheSession() {
    var page = request("GET", "/void");
    page.addHeader("Accept", "text/html,application/xhtml+xml");

    assertTrue(classifier.matches(page));
    assertTrue(classifier.matches(request("POST", "/api/posts/2026-07-26")));
  }

  @Test
  void staticTrafficNeverRenewsTheSession() {
    assertFalse(classifier.matches(request("GET", "/js/app.js")));
    assertFalse(classifier.matches(request("GET", "/css/main.css")));
    assertFalse(classifier.matches(request("GET", "/favicon.ico")));
  }

  private MockHttpServletRequest request(String method, String path) {
    var request = new MockHttpServletRequest(method, path);
    request.setServletPath(path);
    return request;
  }
}
