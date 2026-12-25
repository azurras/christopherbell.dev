package dev.christopherbell.post.discovery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.model.Account;
import dev.christopherbell.account.model.AccountStatus;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.pagination.StableCursorCodec;
import dev.christopherbell.permission.PermissionService;
import dev.christopherbell.post.feed.PostEngagementQueryRepository;
import dev.christopherbell.post.feed.PostFeedItemAssembler;
import dev.christopherbell.post.like.PostLikeStore;
import dev.christopherbell.post.model.Post;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.domain.PageRequest;

@ExtendWith(MockitoExtension.class)
class VoidDiscoveryServiceTest {
  private static final Instant NOW = Instant.parse("2026-07-29T04:00:00Z");

  @Mock private VoidDiscoveryQueryRepository queries;
  @Mock private AccountRepository accounts;
  @Mock private PostEngagementQueryRepository engagement;
  @Mock private PostLikeStore likes;
  @Mock private PermissionService permissions;
  private VoidDiscoveryService service;

  @BeforeEach
  void setUp() {
    service = new VoidDiscoveryService(
        queries,
        accounts,
        new StableCursorCodec(),
        Clock.fixed(NOW, ZoneOffset.UTC),
        permissions,
        new PostFeedItemAssembler(engagement, likes));
  }

  @Test
  void mapsBoundedPostPagesWithoutAuthentication() throws Exception {
    var post = Post.builder().id("p1").accountId("a1").text("hello").build();
    when(queries.newArrivals(Optional.empty(), 12, NOW))
        .thenReturn(new VoidDiscoveryPage<>(List.of(post), "next"));
    when(accounts.findAllById(eq(List.of("a1"))))
        .thenReturn(List.of(Account.builder().id("a1").username("artist").build()));
    when(engagement.replyCounts(List.of("p1"))).thenReturn(Map.of("p1", 2));
    when(likes.counts(List.of("p1"))).thenReturn(Map.of());
    when(likes.likedPostIds(null, List.of("p1"))).thenReturn(Set.of());

    var page = service.newArrivals("", 12);

    assertThat(page.items()).singleElement().satisfies(item -> {
      assertThat(item.id()).isEqualTo("p1");
      assertThat(item.username()).isEqualTo("artist");
      assertThat(item.replyCount()).isEqualTo(2);
      assertThat(item.liked()).isFalse();
    });
    assertThat(page.nextCursor()).isEqualTo("next");
  }

  @Test
  void rejectsMalformedCursorBeforeQueryingMongo() {
    assertThatThrownBy(() -> service.newArrivals("not-a-cursor", 12))
        .isInstanceOf(InvalidRequestException.class)
        .hasMessage("Invalid pagination cursor.");
  }

  @Test
  void canonicalizesSafeTopicsAndRejectsMalformedTopics() throws Exception {
    when(queries.topic(eq("music"), any(), eq(12), eq(NOW)))
        .thenReturn(new VoidDiscoveryPage<>(List.of(), null));

    service.topic("ＭＵＳＩＣ", "", 12);

    assertThatThrownBy(() -> service.topic("bad.topic", "", 12))
        .isInstanceOf(InvalidRequestException.class)
        .hasMessage("Invalid topic.");
  }

  @Test
  void searchReturnsPostsTopicsAndActivePeopleAndRejectsInvalidBounds() throws Exception {
    var post = Post.builder().id("p1").accountId("a1").text("hello #music").build();
    when(queries.searchPosts(eq("@art"), eq(Optional.empty()), eq(12), eq(NOW)))
        .thenReturn(new VoidDiscoveryPage<>(List.of(post), null));
    when(queries.searchTopics(eq("@art"), eq(6), eq(NOW)))
        .thenReturn(List.of(new VoidTopicSummary("art", "Art", NOW)));
    when(accounts.findAllById(eq(List.of("a1"))))
        .thenReturn(List.of(Account.builder().id("a1").username("artist").build()));
    when(accounts.findByUsernameStartingWithIgnoreCaseAndStatusOrderByUsernameAsc(
        eq("art"), eq(AccountStatus.ACTIVE), eq(PageRequest.of(0, 6))))
        .thenReturn(List.of(Account.builder().id("a1").username("artist").build()));
    when(engagement.replyCounts(List.of("p1"))).thenReturn(Map.of());
    when(likes.counts(List.of("p1"))).thenReturn(Map.of());
    when(likes.likedPostIds(null, List.of("p1"))).thenReturn(Set.of());

    var result = service.search(" @art ", "", 12);

    assertThat(result.query()).isEqualTo("@art");
    assertThat(result.posts()).hasSize(1);
    assertThat(result.topics()).singleElement().extracting(VoidTopicSummary::canonical).isEqualTo("art");
    assertThat(result.people()).singleElement().extracting(VoidPersonSuggestion::username).isEqualTo("artist");

    assertThatThrownBy(() -> service.search("   ", "", 12))
        .isInstanceOf(InvalidRequestException.class);
    assertThatThrownBy(() -> service.search("x".repeat(81), "", 12))
        .isInstanceOf(InvalidRequestException.class);
  }

  @Test
  void searchSkipsEmptyTopicAfterHashStripAndUnsafePeoplePrefix() throws Exception {
    when(queries.searchPosts(eq("#"), eq(Optional.empty()), eq(12), eq(NOW)))
        .thenReturn(new VoidDiscoveryPage<>(List.of(), null));

    var hashOnly = service.search("#", "", 12);
    assertThat(hashOnly.topics()).isEmpty();
    assertThat(hashOnly.people()).isEmpty();
  }
}
