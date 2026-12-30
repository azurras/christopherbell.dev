package dev.christopherbell.post.stream;

import dev.christopherbell.post.feed.PostFeedItemAssembler;
import dev.christopherbell.post.model.Post;
import dev.christopherbell.post.model.PostFeedItem;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * In-memory bounded SSE broadcaster for public Void feed updates.
 *
 * <p>All locks guard only in-memory collection changes; network writes and emitter completion
 * happen outside locks so slow clients cannot block HTTP mutations or shutdown. Each callback
 * removes its {@link EmitterSlot} at most once so duplicate completion or timeout notifications
 * never corrupt subscriber counts.</p>
 */
@Slf4j
@Service
public class PostStreamService {
  static final int DEFAULT_MAX_EMITTERS = 200;
  static final int DEFAULT_MAX_EMITTERS_PER_CLIENT = 5;
  private static final String UNKNOWN_CLIENT_KEY = "unknown";
  private static final long DEFAULT_TIMEOUT_MS = 30 * 60 * 1000L;
  private static final long HEARTBEAT_DELAY_MS = 25_000L;

  private final PostFeedItemAssembler feedItems;
  private final int maxEmitters;
  private final int maxEmittersPerClient;
  private final long timeoutMs;
  private final Object lock = new Object();
  private final List<EmitterSlot> emitters = new ArrayList<>();
  private final Map<String, List<EmitterSlot>> emittersByClient = new HashMap<>();

  @Autowired
  public PostStreamService(PostFeedItemAssembler feedItems) {
    this(feedItems, DEFAULT_MAX_EMITTERS, DEFAULT_MAX_EMITTERS_PER_CLIENT, DEFAULT_TIMEOUT_MS);
  }

  public PostStreamService(PostFeedItemAssembler feedItems, int maxEmitters, long timeoutMs) {
    this(feedItems, maxEmitters, DEFAULT_MAX_EMITTERS_PER_CLIENT, timeoutMs);
  }

  public PostStreamService(
      PostFeedItemAssembler feedItems,
      int maxEmitters,
      int maxEmittersPerClient,
      long timeoutMs) {
    this.feedItems = feedItems;
    this.maxEmitters = maxEmitters;
    this.maxEmittersPerClient = maxEmittersPerClient;
    this.timeoutMs = timeoutMs;
  }

  /**
   * Registers one unscoped public feed stream subscriber if global capacity allows.
   *
   * @return an initialized emitter, or empty when the global subscriber cap is full
   */
  public Optional<SseEmitter> subscribe() {
    if (register(null) instanceof SubscribeResult.Subscribed subscribed) {
      return Optional.of(subscribed.emitter());
    }
    return Optional.empty();
  }

  /**
   * Registers one public feed stream subscriber scoped to a resolved client IP key.
   *
   * <p>The per-client limit is checked before the global limit so an abusive client receives
   * {@link SubscribeResult.ClientLimitReached} rather than reporting global exhaustion.</p>
   */
  public SubscribeResult subscribe(String clientKey) {
    return register(normalizeClientKey(clientKey));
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
    for (EmitterSlot slot : snapshot()) {
      try {
        slot.emitter().send(SseEmitter.event().comment("keepalive"));
      } catch (IOException sendFailure) {
        remove(slot);
        completeAfterSendFailure(slot.emitter(), sendFailure);
      } catch (IllegalStateException alreadyClosed) {
        remove(slot);
        completeSafely(slot.emitter());
      }
    }
  }

  /** Completes every active emitter outside locks so server shutdown finishes promptly. */
  @PreDestroy
  public void shutdown() {
    List<EmitterSlot> active;
    synchronized (lock) {
      active = new ArrayList<>(emitters);
      for (EmitterSlot slot : active) {
        slot.removed().set(true);
      }
      emitters.clear();
      emittersByClient.clear();
    }
    for (EmitterSlot slot : active) {
      completeSafely(slot.emitter());
    }
  }

  public int activeEmitterCount() {
    synchronized (lock) {
      return emitters.size();
    }
  }

  public int activeEmitterCountFor(String clientKey) {
    String key = normalizeClientKey(clientKey);
    synchronized (lock) {
      return emittersByClient.getOrDefault(key, List.of()).size();
    }
  }

  SseEmitter createEmitter(long emitterTimeoutMs) {
    return new SseEmitter(emitterTimeoutMs);
  }

  private SubscribeResult register(String clientKey) {
    SseEmitter emitter = createEmitter(timeoutMs);
    EmitterSlot slot = new EmitterSlot(clientKey, emitter, new AtomicBoolean(false));
    synchronized (lock) {
      if (clientKey != null) {
        List<EmitterSlot> clientSlots = emittersByClient.getOrDefault(clientKey, List.of());
        if (clientSlots.size() >= maxEmittersPerClient) {
          return new SubscribeResult.ClientLimitReached();
        }
      }
      if (emitters.size() >= maxEmitters) {
        return new SubscribeResult.GlobalLimitReached();
      }
      emitters.add(slot);
      if (clientKey != null) {
        emittersByClient.computeIfAbsent(clientKey, ignored -> new ArrayList<>()).add(slot);
      }
    }

    emitter.onCompletion(() -> remove(slot));
    emitter.onTimeout(() -> {
      remove(slot);
      completeSafely(emitter);
    });
    emitter.onError(ignored -> remove(slot));

    try {
      emitter.send(SseEmitter.event().comment("connected"));
    } catch (IOException sendFailure) {
      remove(slot);
      completeAfterSendFailure(emitter, sendFailure);
      return new SubscribeResult.GlobalLimitReached();
    } catch (IllegalStateException alreadyClosed) {
      remove(slot);
      completeSafely(emitter);
      return new SubscribeResult.GlobalLimitReached();
    }
    return new SubscribeResult.Subscribed(emitter);
  }

  private void broadcast(PostStreamEvent event) {
    for (EmitterSlot slot : snapshot()) {
      try {
        slot.emitter().send(
            SseEmitter.event().name(event.type()).data(event, MediaType.APPLICATION_JSON));
      } catch (IOException sendFailure) {
        remove(slot);
        completeAfterSendFailure(slot.emitter(), sendFailure);
      } catch (IllegalStateException alreadyClosed) {
        remove(slot);
        completeSafely(slot.emitter());
      }
    }
  }

  private boolean hasSubscribers() {
    synchronized (lock) {
      return !emitters.isEmpty();
    }
  }

  private List<EmitterSlot> snapshot() {
    synchronized (lock) {
      return new ArrayList<>(emitters);
    }
  }

  private void remove(EmitterSlot slot) {
    if (!slot.removed().compareAndSet(false, true)) {
      return;
    }
    synchronized (lock) {
      emitters.remove(slot);
      if (slot.clientKey() != null) {
        List<EmitterSlot> clientSlots = emittersByClient.get(slot.clientKey());
        if (clientSlots != null) {
          clientSlots.remove(slot);
          if (clientSlots.isEmpty()) {
            emittersByClient.remove(slot.clientKey());
          }
        }
      }
    }
  }

  private static String normalizeClientKey(String clientKey) {
    if (clientKey == null || clientKey.isBlank()) {
      return UNKNOWN_CLIENT_KEY;
    }
    return clientKey.trim();
  }

  private static void completeAfterSendFailure(SseEmitter emitter, IOException sendFailure) {
    Throwable disconnect = sendFailure instanceof AsyncRequestNotUsableException
        ? sendFailure
        : new AsyncRequestNotUsableException("SSE client disconnected", sendFailure);
    try {
      emitter.completeWithError(disconnect);
    } catch (IllegalStateException ignored) {
      // Emitter already completed or closed by the servlet container.
    }
  }

  private static void completeSafely(SseEmitter emitter) {
    try {
      emitter.complete();
    } catch (IllegalStateException ignored) {
      // Emitter already completed or closed by the servlet container.
    }
  }

  /** Distinct subscription outcomes for the public Void feed SSE stream. */
  public sealed interface SubscribeResult
      permits SubscribeResult.Subscribed,
          SubscribeResult.ClientLimitReached,
          SubscribeResult.GlobalLimitReached {
    record Subscribed(SseEmitter emitter) implements SubscribeResult {}

    record ClientLimitReached() implements SubscribeResult {}

    record GlobalLimitReached() implements SubscribeResult {}
  }

  private record EmitterSlot(String clientKey, SseEmitter emitter, AtomicBoolean removed) {}
}
