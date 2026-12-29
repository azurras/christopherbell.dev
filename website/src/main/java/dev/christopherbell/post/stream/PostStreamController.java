package dev.christopherbell.post.stream;

import dev.christopherbell.libs.api.APIVersion;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** Public SSE endpoint broadcasting live Void feed changes. */
@RequiredArgsConstructor
@RequestMapping("/api/posts")
@RestController
public class PostStreamController {
  /** Populated by {@code SecurityConfig}'s filter chain using {@code ClientIpResolver}. */
  static final String CLIENT_IP_REQUEST_ATTRIBUTE = "dev.christopherbell.clientIp";
  private static final String CLIENT_LIMIT_RETRY_AFTER_SECONDS = "30";

  private final PostStreamService postStreamService;

  @GetMapping(value = APIVersion.V20260729 + "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
  public ResponseEntity<SseEmitter> stream(HttpServletRequest request) {
    String clientIp = resolvedClientIp(request);
    return switch (postStreamService.subscribe(clientIp)) {
      case PostStreamService.SubscribeResult.Subscribed subscribed ->
          ResponseEntity.ok().headers(streamHeaders()).body(subscribed.emitter());
      case PostStreamService.SubscribeResult.ClientLimitReached ignored ->
          ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
              .headers(streamHeaders())
              .header(HttpHeaders.RETRY_AFTER, CLIENT_LIMIT_RETRY_AFTER_SECONDS)
              .build();
      case PostStreamService.SubscribeResult.GlobalLimitReached ignored ->
          ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
              .headers(streamHeaders())
              .build();
    };
  }

  private static String resolvedClientIp(HttpServletRequest request) {
    Object attribute = request.getAttribute(CLIENT_IP_REQUEST_ATTRIBUTE);
    if (attribute instanceof String resolved && !resolved.isBlank()) {
      return resolved;
    }
    return request.getRemoteAddr();
  }

  private static HttpHeaders streamHeaders() {
    HttpHeaders headers = new HttpHeaders();
    headers.set(HttpHeaders.CACHE_CONTROL, "no-store");
    headers.set("X-Accel-Buffering", "no");
    return headers;
  }
}
