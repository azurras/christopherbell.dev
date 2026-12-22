package dev.christopherbell.post.feed;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.post.like.PostLikeStore;
import dev.christopherbell.post.model.Post;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class PostFeedItemAssemblerTest {
  @Mock private PostEngagementQueryRepository engagement;
  @Mock private PostLikeStore likes;

  @ParameterizedTest
  @ValueSource(ints = {1, 50, 100})
  void assemblesEverySupportedPageSizeWithThreeBatchedQueries(int size) {
    var posts = IntStream.range(0, size)
        .mapToObj(index -> Post.builder()
            .id("p" + index)
            .accountId("a" + index)
            .createdOn(Instant.EPOCH)
            .build())
        .toList();
    var ids = posts.stream().map(Post::getId).toList();
    var usernames = posts.stream().collect(Collectors.toMap(
        Post::getAccountId,
        post -> "user-" + post.getAccountId()));
    when(engagement.replyCounts(ids)).thenReturn(Map.of("p0", 3));
    when(likes.counts(ids)).thenReturn(Map.of("p0", 2));
    when(likes.likedPostIds("viewer", ids)).thenReturn(Set.of("p0"));

    var items = new PostFeedItemAssembler(engagement, likes)
        .assemble(posts, usernames, "viewer");

    assertThat(items).hasSize(size);
    assertThat(items.get(0).replyCount()).isEqualTo(3);
    assertThat(items.get(0).likesCount()).isEqualTo(2);
    assertThat(items.get(0).liked()).isTrue();
    verify(engagement).replyCounts(ids);
    verify(likes).counts(ids);
    verify(likes).likedPostIds("viewer", ids);
  }

  @Test
  void stripsLegacyExpiresOnWhenExpirationIsDisabledAndKeepsItWhenEnabled() {
    var legacyExpiry = Instant.parse("2025-01-01T00:00:00Z");
    var post = Post.builder()
        .id("legacy-1")
        .accountId("author-1")
        .createdOn(Instant.parse("2024-12-31T00:00:00Z"))
        .expiresOn(legacyExpiry)
        .build();
    when(engagement.replyCounts(List.of("legacy-1"))).thenReturn(Map.of());
    when(likes.counts(List.of("legacy-1"))).thenReturn(Map.of());
    when(likes.likedPostIds("viewer", List.of("legacy-1"))).thenReturn(Set.of());

    var disabledItems = new PostFeedItemAssembler(engagement, likes, false)
        .assemble(List.of(post), Map.of("author-1", "alice"), "viewer");
    var enabledItems = new PostFeedItemAssembler(engagement, likes, true)
        .assemble(List.of(post), Map.of("author-1", "alice"), "viewer");

    assertThat(disabledItems.getFirst().expiresOn()).isNull();
    assertThat(enabledItems.getFirst().expiresOn()).isEqualTo(legacyExpiry);
  }
}
