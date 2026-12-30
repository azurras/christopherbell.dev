package dev.christopherbell.post.preview;

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.christopherbell.configuration.security.ControllerSliceSecurityTestConfig;
import dev.christopherbell.libs.api.APIVersion;
import dev.christopherbell.libs.api.controller.ControllerExceptionHandler;
import dev.christopherbell.permission.PermissionService;
import dev.christopherbell.post.model.PostLinkPreview;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(PostLinkPreviewController.class)
@Import({ControllerExceptionHandler.class, ControllerSliceSecurityTestConfig.class})
class PostLinkPreviewControllerTest {
  private static final String ENDPOINT = "/api/posts" + APIVersion.V20260729 + "/link-preview";

  @Autowired private MockMvc mockMvc;
  @MockitoBean private PostLinkPreviewService postLinkPreviewService;
  @MockitoBean private PostLinkPreviewRateLimiter rateLimiter;
  @MockitoBean(name = "permissionService") private PermissionService permissionService;

  @Test
  void unauthenticatedRequestReturnsUnauthorized() throws Exception {
    mockMvc.perform(post(ENDPOINT)
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"text\":\"https://example.com/article\"}"))
        .andExpect(status().isUnauthorized());

    verifyNoInteractions(permissionService, postLinkPreviewService, rateLimiter);
  }

  @Test
  @WithMockUser(authorities = {"USER"})
  void invalidPayloadsReturnBadRequest() throws Exception {
    when(permissionService.hasAuthority("USER")).thenReturn(true);
    String tooLong = "x".repeat(281);

    for (String payload : List.of(
        "{}",
        "{\"text\":\"   \"}",
        "{\"text\":\"" + tooLong + "\"}")) {
      mockMvc.perform(post(ENDPOINT)
              .with(csrf())
              .contentType(MediaType.APPLICATION_JSON)
              .content(payload))
          .andExpect(status().isBadRequest())
          .andExpect(jsonPath("$.success").value(false));
    }

    verifyNoInteractions(postLinkPreviewService, rateLimiter);
  }

  @Test
  @WithMockUser(authorities = {"USER"})
  void authenticatedValidRequestReturnsNoStorePreviews() throws Exception {
    var text = "Check https://example.com/article";
    var preview = PostLinkPreview.builder()
        .url("https://example.com/article")
        .domain("example.com")
        .title("Example Article")
        .description("Summary")
        .imageUrl("https://example.com/card.jpg")
        .build();
    when(permissionService.hasAuthority("USER")).thenReturn(true);
    when(permissionService.currentAccountId()).thenReturn("acct-1");
    when(rateLimiter.tryAcquire("acct-1"))
        .thenReturn(new PostLinkPreviewRateLimiter.Decision.Allowed());
    when(postLinkPreviewService.resolveForText(text)).thenReturn(List.of(preview));

    mockMvc.perform(post(ENDPOINT)
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"text\":\"" + text + "\"}"))
        .andExpect(status().isOk())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload[0].url").value("https://example.com/article"))
        .andExpect(jsonPath("$.payload[0].domain").value("example.com"))
        .andExpect(jsonPath("$.payload[0].title").value("Example Article"))
        .andExpect(jsonPath("$.payload[0].imageUrl").value("https://example.com/card.jpg"));

    verify(postLinkPreviewService).resolveForText(text);
  }

  @Test
  @WithMockUser(authorities = {"USER"})
  void rateLimitedRequestReturnsTooManyRequestsWithRetryAfter() throws Exception {
    when(permissionService.hasAuthority("USER")).thenReturn(true);
    when(permissionService.currentAccountId()).thenReturn("acct-1");
    when(rateLimiter.tryAcquire("acct-1"))
        .thenReturn(new PostLinkPreviewRateLimiter.Decision.Limited(0L));

    mockMvc.perform(post(ENDPOINT)
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"text\":\"https://example.com/article\"}"))
        .andExpect(status().isTooManyRequests())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
        .andExpect(header().string(HttpHeaders.RETRY_AFTER, "1"))
        .andExpect(jsonPath("$.success").value(false))
        .andExpect(jsonPath("$.messages[0].code").value("RATE_LIMITED"));

    verifyNoInteractions(postLinkPreviewService);
  }
}
