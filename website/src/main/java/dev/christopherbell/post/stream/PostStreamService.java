package dev.christopherbell.post.stream;

import dev.christopherbell.post.feed.PostFeedItemAssembler;
import dev.christopherbell.post.model.Post;
import dev.christopherbell.post.model.PostFeedItem;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * In-memory bounded SSE broadcaster for public Void feed updates.
 *
 * <p>All locks guard only in-memory list changes; network writes and emitter completion happen
 * outside locks so slow clients cannot block HTTP mutations or shutdown.</p>
 */
@Slf4j
@Service
public class PostStreamService {
  private static final int DEFAULT_MAX_EMITTERS = 200;
  private static final long DEFAULT_TIMEOUT_MS = 30 * 60 * 1000L;
  private static final long HEARTBEAT_DELAY_MS = 25_000L;

  private final PostFeedItemAssembler feedItems;
  private final int maxEmitters;
  private final long timeoutMs;
  private final Object lock = new Object();
  private final List<SseEmitter> emitters = new ArrayList<>();

  @Autowired
  public PostStreamService(PostFeedItemAssembler feedItems) {
    this(feedItems, DEFAULT_MAX_EMITTERS, DEFAULT_TIMEOUT_MS);
  }

  public PostStreamService(PostFeedItemAssembler feedItems, int maxEmitters, long timeoutMs) {
    this.feedItems = feedItems;
    this.maxEmitters = maxEmitters;
    this.timeoutMs = timeoutMs;
  }

  /**
   * Registers one public feed stream subscriber if capacity allows.
   *
   * @return an initialized emitter, or empty when the global subscriber cap is full
   */
  public Optional<SseEmitter> subscribe() {
    SseEmitter emitter = createEmitter(timeoutMs);
    synchronized (lock) {
      if (emitters.size() >= maxEmitters) {
        return Optional.empty();
      }
      emitters.add(emitter);
    }

    emitter.onCompletion(() -> remove(emitter));
    emitter.onTimeout(() -> {
      remove(emitter);
      completeSafely(emitter);
    });
    emitter.onError(ignored -> remove(emitter));

    try {
      emitter.send(SseEmitter.event().comment("connected"));
    } catch (IOException | IllegalStateException sendFailure) {
      remove(emitter);
      completeSafely(emitter);
      return Optional.empty();
    }
    return Optional.of(emitter);
  }

  /** Broadcasts a newly saved post or reply with viewer-neutral {@code liked=false}. */
  public void publishCreated(Post savedPost, String authorUsername) {
    if (savedPost == null || !hasSubscribers()) {
      return;
    }
    try {
      PostFeedItem publicItem = feedItems.single(savedPost, authorUsername, null);
      broadcast(PostStreamEvent.postCreated(publicItem));
    } catch (RuntimeException assemblyFailure) {
      log.debug("Skipped post-created SSE broadcast for post {}: {}",
          savedPost.getId(), assemblyFailure.getMessage());
    }
  }

  /** Broadcasts updated text, edit timestamp, link previews, and unchanged topics. */
  public void publishUpdated(Post savedPost) {
    if (savedPost == null || !hasSubscribers()) {
      return;
    }
    broadcast(PostStreamEvent.postUpdated(savedPost));
  }

  /** Broadcasts aggregate like and lifespan metadata without viewer-specific {@code liked}. */
  public void publishLiked(PostFeedItem updatedItem) {
    if (updatedItem == null || !hasSubscribers()) {
      return;
    }
    broadcast(PostStreamEvent.postLiked(updatedItem));
  }

  /** Broadcasts deletion of a post or reply along with its thread identifiers. */
  public void publishDeleted(Post deletedPost) {
    if (deletedPost == null || !hasSubscribers()) {
      return;
    }
    broadcast(PostStreamEvent.postDeleted(deletedPost));
  }

  /** Sends a lightweight SSE comment heartbeat to keep proxies open and prune dead clients. */
  @Scheduled(fixedDelay = HEARTBEAT_DELAY_MS)
  public void sendHeartbeats() {
    for (SseEmitter emitter : snapshot()) {
      try {
        emitter.send(SseEmitter.event().comment("keepalive"));
      } catch (IOException | IllegalStateException sendFailure) {
        remove(emitter);
        completeSafely(emitter);
      }
    }
  }

  /** Completes every active emitter outside locks so server shutdown finishes promptly. */
  @PreDestroy
  public void shutdown() {
    List<SseEmitter> active;
    synchronized (lock) {
      active = new ArrayList<>(emitters);
      emitters.clear();
    }
    for (SseEmitter emitter : active) {
      completeSafely(emitter);
    }
  }

  public int activeEmitterCount() {
    synchronized (lock) {
      return emitters.size();
    }
  }

  SseEmitter createEmitter(long emitterTimeoutMs) {
    return new SseEmitter(emitterTimeoutMs);
  }

  private void broadcast(PostStreamEvent event) {
    for (SseEmitter emitter : snapshot()) {
      try {
        emitter.send(SseEmitter.event().name(event.type()).data(event, MediaType.APPLICATION_JSON));
      } catch (IOException | IllegalStateException sendFailure) {
        remove(emitter);
        completeSafely(emitter);
      }
    }
  }

  private boolean hasSubscribers() {
    synchronized (lock) {
      return !emitters.isEmpty();
    }
  }

  private List<SseEmitter> snapshot() {
    synchronized (lock) {
      return new ArrayList<>(emitters);
    }
  }

  private void remove(SseEmitter emitter) {
    synchronized (lock) {
      emitters.remove(emitter);
    }
  }

  private static void completeSafely(SseEmitter emitter) {
    try {
      emitter.complete();
    } catch (IllegalStateException ignored) {
      // Emitter already completed or closed by the servlet container.
    }
  }
}
