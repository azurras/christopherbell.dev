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
import java.util.List;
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

    var service = new PostStreamService(assembler, 2, 60_000L);
    var first = service.subscribe();
    var second = service.subscribe();
    var third = service.subscribe();

    assertThat(first).isPresent();
    assertThat(second).isPresent();
    assertThat(third).isEmpty();
    assertThat(service.activeEmitterCount()).isEqualTo(2);

    service.publishCreated(post, "alice");
    var updatedEvent = PostStreamEvent.postUpdated(post);
    assertThat(updatedEvent.type()).isEqualTo(PostStreamEvent.TYPE_UPDATED);
    assertThat(updatedEvent.postId()).isEqualTo("p1");

    var likedEvent = PostStreamEvent.postLiked(PostFeedItem.builder()
        .id("p1")
        .accountId("a1")
        .username("alice")
        .text("hello void")
        .rootId("p1")
        .likesCount(4)
        .liked(true)
        .createdOn(post.getCreatedOn())
        .build());
    assertThat(likedEvent.type()).isEqualTo(PostStreamEvent.TYPE_LIKED);
    assertThat(likedEvent.likesCount()).isEqualTo(4);
    assertThat(likedEvent.post()).isNull();

    var deletedEvent = PostStreamEvent.postDeleted(post);
    assertThat(deletedEvent.type()).isEqualTo(PostStreamEvent.TYPE_DELETED);
    assertThat(deletedEvent.postId()).isEqualTo("p1");
    assertThat(deletedEvent.rootId()).isEqualTo("p1");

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
  void deadEmitterOnInitialSendIsNotRetained() throws Exception {
    var assembler = mock(PostFeedItemAssembler.class);
    var service = new PostStreamService(assembler, 5, 60_000L);
    var subscribed = service.subscribe().orElseThrow();
    subscribed.completeWithError(new IOException("client disconnected"));
    service.sendHeartbeats();

    assertThat(service.activeEmitterCount()).isZero();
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
}
