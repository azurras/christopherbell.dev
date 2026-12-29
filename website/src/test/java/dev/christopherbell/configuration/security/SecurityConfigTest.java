package dev.christopherbell.configuration.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.api.LoginTokensFixture;
import dev.christopherbell.configuration.ApplicationClockConfiguration;
import dev.christopherbell.configuration.security.browser.BrowserSessionActivityStore;
import dev.christopherbell.configuration.security.browser.BrowserSessionAuthenticationStore;
import dev.christopherbell.configuration.security.browser.BrowserSessionRepository;
import dev.christopherbell.configuration.security.browser.InteractiveBrowserRequest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.ResponseEntity;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@WebMvcTest(SecurityConfigTest.PublicProbeController.class)
@Import({
    SecurityConfig.class,
    ApplicationClockConfiguration.class,
    LoginTokensFixture.TestConfigurationWithLoginTokens.class,
    BrowserAuthenticationCookies.class,
    InteractiveBrowserRequest.class,
    SecurityConfigTest.PublicProbeController.class
})
class SecurityConfigTest {
  @Autowired private MockMvc mockMvc;
  @MockitoBean private AccountRepository accounts;
  @MockitoBean private BrowserSessionRepository browserSessions;
  @MockitoBean private BrowserSessionActivityStore browserSessionActivity;
  @MockitoBean private BrowserSessionAuthenticationStore browserSessionAuthentications;

  @Test
  void securityFilterChainEmitsTightenedContentSecurityPolicy() throws Exception {
    var mvcResult = mockMvc.perform(get("/robots.txt"))
        .andExpect(status().isOk())
        .andExpect(header().string("Cross-Origin-Opener-Policy", "same-origin"))
        .andExpect(header().string("Cross-Origin-Resource-Policy", "same-origin"))
        .andExpect(header().string("X-Permitted-Cross-Domain-Policies", "none"))
        .andReturn();
    var policy = mvcResult.getResponse().getHeader("Content-Security-Policy");

    assertThat(policy)
        .isNotNull()
        .contains("connect-src 'self'")
        .contains("style-src 'self' 'unsafe-inline'")
        .contains("style-src-elem 'self'")
        .contains("style-src-attr 'unsafe-inline'")
        .contains("frame-src 'self' https://www.youtube-nocookie.com https://open.spotify.com https://w.soundcloud.com")
        .contains("media-src 'none'")
        .contains("worker-src 'none'")
        .contains("img-src 'self' data: blob: https:")
        .contains("script-src 'self' https://static.cloudflareinsights.com")
        .doesNotContain("gateway.raisingcanes.com")
        .doesNotContain("order.raisingcanes.com")
        .doesNotContain("https://www.youtube.com")
        .doesNotContain("media-src 'self' blob:")
        .doesNotContain("worker-src 'self' blob:");
  }

  @Test
  void csrfCookieEmitsSameSiteLaxWhenIssued() throws Exception {
    var mvcResult = mockMvc.perform(get("/csrf-probe"))
        .andExpect(status().isOk())
        .andReturn();

    var xsrfCookie = mvcResult.getResponse().getCookie("XSRF-TOKEN");
    assertThat(xsrfCookie).isNotNull();
    assertThat(xsrfCookie.getAttribute("SameSite")).isEqualTo("Lax");
  }

  @RestController
  static class PublicProbeController {
    @GetMapping("/robots.txt")
    ResponseEntity<String> robots() {
      return ResponseEntity.ok("User-agent: *");
    }

    @GetMapping("/csrf-probe")
    ResponseEntity<String> csrfProbe(CsrfToken token) {
      return ResponseEntity.ok(token.getToken());
    }
  }
}
