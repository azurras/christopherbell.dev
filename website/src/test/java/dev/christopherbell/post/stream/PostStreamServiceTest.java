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

    assertThat(service.subscribe()).isEmpty();
    assertThat(service.activeEmitterCount()).isZero();
    assertThat(service.subscribe()).isPresent();
    assertThat(service.activeEmitterCount()).isEqualTo(1);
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

  private static final class RecordingEmitter extends SseEmitter {
    private final List<String> chunks = new ArrayList<>();

    RecordingEmitter(long timeoutMs) {
      super(timeoutMs);
    }

    @Override
    public synchronized void send(SseEventBuilder builder) {
      for (DataWithMediaType part : builder.build()) {
        chunks.add(String.valueOf(part.getData()));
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
