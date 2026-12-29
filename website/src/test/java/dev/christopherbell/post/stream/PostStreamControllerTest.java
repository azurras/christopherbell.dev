package dev.christopherbell.post.stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.api.LoginTokensFixture;
import dev.christopherbell.configuration.ApplicationClockConfiguration;
import dev.christopherbell.configuration.security.BrowserAuthenticationCookies;
import dev.christopherbell.configuration.security.SecurityConfig;
import dev.christopherbell.configuration.security.browser.BrowserSessionService;
import dev.christopherbell.configuration.security.browser.InteractiveBrowserRequest;
import dev.christopherbell.libs.api.controller.ControllerExceptionHandler;
import dev.christopherbell.permission.PermissionService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@WebMvcTest(PostStreamController.class)
@Import({
    ControllerExceptionHandler.class,
    SecurityConfig.class,
    ApplicationClockConfiguration.class,
    LoginTokensFixture.TestConfigurationWithLoginTokens.class,
    BrowserAuthenticationCookies.class,
    InteractiveBrowserRequest.class
})
class PostStreamControllerTest {
  @Autowired private MockMvc mockMvc;
  @MockitoBean(name = "permissionService") private PermissionService permissionService;
  @MockitoBean private AccountRepository accountRepository;
  @MockitoBean private BrowserSessionService browserSessions;
  @MockitoBean private PostStreamService postStreamService;

  @Test
  void anonymousFeedStreamReturnsEventStreamWithNoBufferingHeaders() throws Exception {
    when(postStreamService.subscribe(anyString()))
        .thenReturn(new PostStreamService.SubscribeResult.Subscribed(new SseEmitter(60_000L)));

    mockMvc.perform(get("/api/posts/2026-07-29/stream")
            .accept(MediaType.TEXT_EVENT_STREAM)
            .with(request -> {
              request.setRemoteAddr("198.51.100.42");
              return request;
            }))
        .andExpect(status().isOk())
        .andExpect(request().asyncStarted())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
        .andExpect(header().string("X-Accel-Buffering", "no"));

    verify(postStreamService).subscribe("198.51.100.42");
  }

  @Test
  void resolvedClientIpAttributeTakesPrecedenceOverRemoteAddr() {
    when(postStreamService.subscribe("203.0.113.77"))
        .thenReturn(new PostStreamService.SubscribeResult.Subscribed(new SseEmitter(60_000L)));
    var request = new MockHttpServletRequest("GET", "/api/posts/2026-07-29/stream");
    request.setRemoteAddr("10.0.0.5");
    request.setAttribute(PostStreamController.CLIENT_IP_REQUEST_ATTRIBUTE, "203.0.113.77");

    var response = new PostStreamController(postStreamService).stream(request);

    assertThat(response.getStatusCode().value()).isEqualTo(200);
    verify(postStreamService).subscribe("203.0.113.77");
  }

  @Test
  void perClientLimitReturnsTooManyRequestsWithRetryAfter() throws Exception {
    when(postStreamService.subscribe(anyString()))
        .thenReturn(new PostStreamService.SubscribeResult.ClientLimitReached());

    mockMvc.perform(get("/api/posts/2026-07-29/stream")
            .accept(MediaType.TEXT_EVENT_STREAM))
        .andExpect(status().isTooManyRequests())
        .andExpect(header().string(HttpHeaders.RETRY_AFTER, "30"))
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
        .andExpect(header().string("X-Accel-Buffering", "no"));
  }

  @Test
  void fullCapacityReturnsServiceUnavailable() throws Exception {
    when(postStreamService.subscribe(anyString()))
        .thenReturn(new PostStreamService.SubscribeResult.GlobalLimitReached());

    mockMvc.perform(get("/api/posts/2026-07-29/stream")
            .accept(MediaType.TEXT_EVENT_STREAM))
        .andExpect(status().isServiceUnavailable())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
        .andExpect(header().string("X-Accel-Buffering", "no"));
  }
}
