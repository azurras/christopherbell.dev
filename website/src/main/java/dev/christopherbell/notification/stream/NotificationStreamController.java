package dev.christopherbell.notification.stream;

import dev.christopherbell.libs.api.APIVersion;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Authenticated SSE endpoint delivering live notification updates for the signed-in account.
 *
 * <p>Reads the account id directly from Spring Security {@link Authentication} to avoid adding a
 * cross-area bytecode dependency from {@code notification} into {@code permission}.</p>
 */
@RequiredArgsConstructor
@RequestMapping("/api/notifications")
@RestController
public class NotificationStreamController {
  private final NotificationStreamService notificationStreamService;

  @GetMapping(value = APIVersion.V20260729 + "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('USER')")
  public ResponseEntity<SseEmitter> stream(Authentication authentication) {
    if (authentication == null || !authentication.isAuthenticated()
        || authentication.getName() == null || authentication.getName().isBlank()) {
      return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
          .headers(streamHeaders())
          .build();
    }
    return notificationStreamService.subscribe(authentication.getName())
        .map(emitter -> ResponseEntity.ok().headers(streamHeaders()).body(emitter))
        .orElseGet(() -> ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
            .headers(streamHeaders())
            .build());
  }

  private static HttpHeaders streamHeaders() {
    HttpHeaders headers = new HttpHeaders();
    headers.set(HttpHeaders.CACHE_CONTROL, "no-store");
    headers.set("X-Accel-Buffering", "no");
    return headers;
  }
}
