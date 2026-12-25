package dev.christopherbell.post.stream;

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
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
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
    when(postStreamService.subscribe()).thenReturn(Optional.of(new SseEmitter(60_000L)));

    mockMvc.perform(get("/api/posts/2026-07-29/stream")
            .accept(MediaType.TEXT_EVENT_STREAM))
        .andExpect(status().isOk())
        .andExpect(request().asyncStarted())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
        .andExpect(header().string("X-Accel-Buffering", "no"));
  }

  @Test
  void fullCapacityReturnsServiceUnavailable() throws Exception {
    when(postStreamService.subscribe()).thenReturn(Optional.empty());

    mockMvc.perform(get("/api/posts/2026-07-29/stream")
            .accept(MediaType.TEXT_EVENT_STREAM))
        .andExpect(status().isServiceUnavailable())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
        .andExpect(header().string("X-Accel-Buffering", "no"));
  }
}
