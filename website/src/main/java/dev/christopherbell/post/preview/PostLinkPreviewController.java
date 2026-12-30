package dev.christopherbell.post.preview;

import dev.christopherbell.account.api.CurrentAccountPort;
import dev.christopherbell.libs.api.APIVersion;
import dev.christopherbell.libs.api.model.Message;
import dev.christopherbell.libs.api.model.Response;
import dev.christopherbell.post.model.PostLinkPreview;
import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Authenticated API for resolving live link previews in Void composer drafts. */
@RequiredArgsConstructor
@RequestMapping("/api/posts")
@RestController
public class PostLinkPreviewController {
  private static final String RATE_LIMITED_CODE = "RATE_LIMITED";
  private static final String RATE_LIMITED_DESCRIPTION =
      "Too many link preview requests. Please try again later.";

  private final CurrentAccountPort currentAccount;
  private final PostLinkPreviewService postLinkPreviewService;
  private final PostLinkPreviewRateLimiter rateLimiter;

  /**
   * Resolves preview metadata for HTTP and HTTPS URLs in draft post text.
   *
   * @param request validated draft text payload
   * @return HTTP 200 with {@link PostLinkPreview} entries, or HTTP 429 when rate limited
   */
  @PostMapping(
      value = APIVersion.V20260729 + "/link-preview",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('USER')")
  public ResponseEntity<Response<List<PostLinkPreview>>> resolvePreviews(
      @Valid @RequestBody PostLinkPreviewRequest request
  ) {
    String accountId = currentAccount.currentAccountId();
    return switch (rateLimiter.tryAcquire(accountId)) {
      case PostLinkPreviewRateLimiter.Decision.Allowed ignored -> ResponseEntity.ok()
          .cacheControl(CacheControl.noStore())
          .body(Response.<List<PostLinkPreview>>builder()
              .payload(postLinkPreviewService.resolveForText(request.text()))
              .success(true)
              .build());
      case PostLinkPreviewRateLimiter.Decision.Limited limited -> ResponseEntity
          .status(HttpStatus.TOO_MANY_REQUESTS)
          .cacheControl(CacheControl.noStore())
          .header(HttpHeaders.RETRY_AFTER, String.valueOf(Math.max(1L, limited.retryAfterSeconds())))
          .body(Response.<List<PostLinkPreview>>builder()
              .messages(List.of(Message.builder()
                  .code(RATE_LIMITED_CODE)
                  .description(RATE_LIMITED_DESCRIPTION)
                  .build()))
              .success(false)
              .build());
    };
  }
}
