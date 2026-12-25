package dev.christopherbell.post.stream;

import dev.christopherbell.libs.api.APIVersion;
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
  private final PostStreamService postStreamService;

  @GetMapping(value = APIVersion.V20260729 + "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
  public ResponseEntity<SseEmitter> stream() {
    return postStreamService.subscribe()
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
