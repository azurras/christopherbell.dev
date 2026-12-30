package dev.christopherbell.post.stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import dev.christopherbell.post.feed.PostFeedItemAssembler;
import dev.christopherbell.post.model.Post;
import dev.christopherbell.post.model.PostFeedItem;
import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

class PostStreamServiceTest {
  @Test
  void subscribeEnforcesCapacityAndPublishesPublicEvents() {
    var assembler = mock(PostFeedItemAssembler.class);
    var post = Post.builder()
        .id("p1")
        .accountId("a1")
        .rootId("p1")
        .text("hello void")
        .likesCount(3)
        .createdOn(Instant.parse("2026-12-25T12:00:00Z"))
        .build();
    var publicItem = PostFeedItem.builder()
        .id("p1")
        .accountId("a1")
        .username("alice")
        .text("hello void")
        .rootId("p1")
        .likesCount(3)
        .liked(false)
        .createdOn(post.getCreatedOn())
        .build();
    when(assembler.single(post, "alice", null)).thenReturn(publicItem);

    var service = new PostStreamService(assembler, 2, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        return new RecordingEmitter(timeoutMs);
      }
    };
    var first = service.subscribe();
    var second = service.subscribe();
    var third = service.subscribe();

    assertThat(first).isPresent();
    assertThat(second).isPresent();
    assertThat(third).isEmpty();
    assertThat(service.activeEmitterCount()).isEqualTo(2);

    service.publishCreated(post, "alice");
    service.publishUpdated(post);
    service.publishLiked(PostFeedItem.builder()
        .id("p1")
        .accountId("a1")
        .username("alice")
        .text("hello void")
        .rootId("p1")
        .likesCount(4)
        .liked(true)
        .createdOn(post.getCreatedOn())
        .build());
    service.publishDeleted(post);

    for (var emitter : List.of(
        (RecordingEmitter) first.orElseThrow(),
        (RecordingEmitter) second.orElseThrow())) {
      assertThat(emitter.serialized()).anyMatch(chunk -> chunk.contains("type=post-created") && chunk.contains("liked=false"));
      assertThat(emitter.serialized()).anyMatch(chunk -> chunk.contains("type=post-updated"));
      assertThat(emitter.serialized()).anyMatch(chunk -> chunk.contains("type=post-liked") && chunk.contains("likesCount=4") && !chunk.contains("liked="));
      assertThat(emitter.serialized()).anyMatch(chunk -> chunk.contains("type=post-deleted"));
    }

    service.shutdown();
    assertThat(service.activeEmitterCount()).isZero();
  }

  @Test
  void subscribeByClientEnforcesPerClientCapBeforeGlobalCapAndCleansUpIdempotently() {
    var assembler = mock(PostFeedItemAssembler.class);
    var emitters = new ArrayList<RecordingEmitter>();
    var service = new PostStreamService(assembler, 3, 2, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        var emitter = new RecordingEmitter(timeoutMs);
        emitters.add(emitter);
        return emitter;
      }
    };

    var clientA1 = service.subscribe("198.51.100.1");
    var clientA2 = service.subscribe("198.51.100.1");
    var clientA3 = service.subscribe("198.51.100.1");
    var clientB1 = service.subscribe("198.51.100.2");
    var clientB2 = service.subscribe("198.51.100.2");
    var clientA4WhenGlobalFull = service.subscribe("198.51.100.1");

    assertThat(clientA1).isInstanceOf(PostStreamService.SubscribeResult.Subscribed.class);
    assertThat(clientA2).isInstanceOf(PostStreamService.SubscribeResult.Subscribed.class);
    assertThat(clientA3).isInstanceOf(PostStreamService.SubscribeResult.ClientLimitReached.class);
    assertThat(clientB1).isInstanceOf(PostStreamService.SubscribeResult.Subscribed.class);
    assertThat(clientB2).isInstanceOf(PostStreamService.SubscribeResult.GlobalLimitReached.class);
    assertThat(clientA4WhenGlobalFull)
        .isInstanceOf(PostStreamService.SubscribeResult.ClientLimitReached.class);
    assertThat(service.activeEmitterCount()).isEqualTo(3);
    assertThat(service.activeEmitterCountFor("198.51.100.1")).isEqualTo(2);
    assertThat(service.activeEmitterCountFor("198.51.100.2")).isEqualTo(1);

    // Duplicate timeout/completion callbacks must decrement exactly once.
    var first = emitters.getFirst();
    first.triggerTimeout();
    first.triggerCompletion();
    assertThat(service.activeEmitterCount()).isEqualTo(2);
    assertThat(service.activeEmitterCountFor("198.51.100.1")).isEqualTo(1);

    assertThat(service.subscribe("198.51.100.1"))
        .isInstanceOf(PostStreamService.SubscribeResult.Subscribed.class);
    service.shutdown();
    first.triggerCompletion();
    assertThat(service.activeEmitterCount()).isZero();
    assertThat(service.activeEmitterCountFor("198.51.100.1")).isZero();
    assertThat(service.activeEmitterCountFor("198.51.100.2")).isZero();
  }

  @Test
  void publishCreatedSwallowsAssemblerFailures() {
    var assembler = mock(PostFeedItemAssembler.class);
    when(assembler.single(any(Post.class), any(), isNull()))
        .thenThrow(new IllegalStateException("db hiccup"));

    var service = new PostStreamService(assembler, 5, 60_000L);
    assertThat(service.subscribe()).isPresent();
    var post = Post.builder().id("p1").accountId("a1").text("hello").build();

    assertThatCode(() -> service.publishCreated(post, "alice")).doesNotThrowAnyException();
    service.shutdown();
  }

  @Test
  void initialSendFailureRemovesEmitterImmediately() {
    var assembler = mock(PostFeedItemAssembler.class);
    var counter = new AtomicInteger();
    var service = new PostStreamService(assembler, 5, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        return counter.getAndIncrement() == 0
            ? new FailingInitEmitter(timeoutMs)
            : new RecordingEmitter(timeoutMs);
      }
    };

    assertThat(service.subscribe("198.51.100.5"))
        .isInstanceOf(PostStreamService.SubscribeResult.GlobalLimitReached.class);
    assertThat(service.activeEmitterCount()).isZero();
    assertThat(service.activeEmitterCountFor("198.51.100.5")).isZero();
    assertThat(service.subscribe("198.51.100.5"))
        .isInstanceOf(PostStreamService.SubscribeResult.Subscribed.class);
    assertThat(service.activeEmitterCount()).isEqualTo(1);
    assertThat(service.activeEmitterCountFor("198.51.100.5")).isEqualTo(1);
    service.shutdown();
  }

  @Test
  void postCreatedEventCarriesViewerNeutralItem() {
    var item = PostFeedItem.builder()
        .id("p2")
        .accountId("a1")
        .username("bob")
        .text("hi")
        .liked(false)
        .linkPreviews(List.of())
        .build();
    var event = PostStreamEvent.postCreated(item);
    assertThat(event.type()).isEqualTo(PostStreamEvent.TYPE_CREATED);
    assertThat(event.post().liked()).isFalse();
  }

  @Test
  void sendFailureCompletesWithAsyncRequestNotUsableInsteadOfFlushingComplete() {
    var assembler = mock(PostFeedItemAssembler.class);
    var created = new ArrayList<RecordingEmitter>();
    var service = new PostStreamService(assembler, 5, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        var emitter = new RecordingEmitter(timeoutMs);
        created.add(emitter);
        return emitter;
      }
    };
    service.subscribe("198.51.100.9");
    var emitter = created.getFirst();
    emitter.failNextSend();

    service.sendHeartbeats();

    assertThat(service.activeEmitterCount()).isZero();
    assertThat(emitter.completeCalls()).isZero();
    assertThat(emitter.completedWithError()).isInstanceOf(AsyncRequestNotUsableException.class);
  }

  private static final class RecordingEmitter extends SseEmitter {
    private final List<String> chunks = new ArrayList<>();
    private Runnable completionCallback;
    private Runnable timeoutCallback;
    private boolean failNext;
    private int completeCalls;
    private Throwable completedWithError;

    RecordingEmitter(long timeoutMs) {
      super(timeoutMs);
    }

    void failNextSend() {
      this.failNext = true;
    }

    int completeCalls() {
      return completeCalls;
    }

    Throwable completedWithError() {
      return completedWithError;
    }

    @Override
    public void complete() {
      completeCalls += 1;
    }

    @Override
    public void completeWithError(Throwable ex) {
      completedWithError = ex;
    }

    @Override
    public synchronized void onCompletion(Runnable callback) {
      this.completionCallback = callback;
    }

    @Override
    public synchronized void onTimeout(Runnable callback) {
      this.timeoutCallback = callback;
    }

    @Override
    public synchronized void send(SseEventBuilder builder) throws IOException {
      if (failNext) {
        throw new IOException("Connection reset");
      }
      for (DataWithMediaType part : builder.build()) {
        chunks.add(String.valueOf(part.getData()));
      }
    }

    void triggerCompletion() {
      if (completionCallback != null) {
        completionCallback.run();
      }
    }

    void triggerTimeout() {
      if (timeoutCallback != null) {
        timeoutCallback.run();
      }
    }

    List<String> serialized() {
      return chunks;
    }
  }

  private static final class FailingInitEmitter extends SseEmitter {
    FailingInitEmitter(long timeoutMs) {
      super(timeoutMs);
    }

    @Override
    public synchronized void send(SseEventBuilder builder) throws IOException {
      throw new IOException("initial write failed");
    }
  }
}
