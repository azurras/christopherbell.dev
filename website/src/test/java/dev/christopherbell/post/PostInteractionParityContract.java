package dev.christopherbell.post;

import static org.assertj.core.api.Assertions.assertThat;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.model.Account;
import dev.christopherbell.account.model.AccountStatus;
import dev.christopherbell.account.model.Role;
import dev.christopherbell.post.lifecycle.PostLifecycleService;
import dev.christopherbell.post.lifecycle.PostLifecycleStore;
import dev.christopherbell.post.like.PostLikeStore;
import dev.christopherbell.post.model.Post;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Shared like, counter, and delete behavior checks for MongoDB-backed post operations. */
interface PostInteractionParityContract {
  String ACCOUNT = "interaction-owner";
  String OTHER_ACCOUNT = "interaction-other";
  String ROOT = "interaction-root";
  String REPLY = "interaction-reply";
  Instant NOW = Instant.parse("2026-08-13T17:00:00Z");

  AccountRepository accounts();

  PostRepository posts();

  PostLikeStore likes();

  PostLifecycleStore lifecycle();

  dev.christopherbell.post.feed.PostFeedQueryPort feeds();

  @BeforeEach
  default void resetInteractionFixtures() {
    likes().deleteForPosts(List.of(ROOT, REPLY));
    posts().deleteById(REPLY);
    posts().deleteById(ROOT);
    for (var id : List.of(ACCOUNT, OTHER_ACCOUNT)) {
      if (accounts().findById(id).isEmpty()) {
        accounts().save(account(id));
      }
    }
    posts().save(post(ROOT, null, ROOT, 0, NOW));
    posts().save(post(REPLY, ROOT, ROOT, 1, NOW.plusSeconds(1)));
  }

  @Test
  default void likeTransitionsAggregateAndOrderIdentically() {
    assertThat(likes().like(ROOT, ACCOUNT, NOW).delta()).isOne();
    assertThat(likes().like(ROOT, ACCOUNT, NOW).delta()).isZero();
    assertThat(likes().like(REPLY, ACCOUNT, NOW.plusSeconds(1)).delta()).isOne();
    assertThat(likes().like(ROOT, OTHER_ACCOUNT, NOW.plusSeconds(2)).delta()).isOne();

    assertThat(likes().counts(List.of(ROOT, REPLY)))
        .containsEntry(ROOT, 2).containsEntry(REPLY, 1);
    assertThat(likes().likedPostIds(ACCOUNT, List.of(ROOT, REPLY)))
        .containsExactlyInAnyOrder(ROOT, REPLY);
    assertThat(likes().recentLikedPostIds(ACCOUNT)).startsWith(REPLY, ROOT);
    assertThat(likes().unlike(ROOT, ACCOUNT).delta()).isEqualTo(-1);
    assertThat(likes().unlike(ROOT, ACCOUNT).delta()).isZero();
  }

  @Test
  default void likeCountersTrackLastExtendedOnAndNeverGoBelowZero() {
    var changedOn = NOW.plusSeconds(10);
    assertThat(lifecycle().incrementCounter(ROOT, "likesCount", 1, changedOn, true))
        .get().extracting(Post::getLikesCount, Post::getLastExtendedOn)
        .containsExactly(1, changedOn);
    assertThat(lifecycle().incrementCounter(ROOT, "likesCount", -5, changedOn.plusSeconds(1), false))
        .get().extracting(Post::getLikesCount).isEqualTo(0);
  }

  @Test
  default void oppositeLikeDeltasCommuteWhenRemovalFinishesBeforeInsertionCounter() {
    var created = likes().like(ROOT, ACCOUNT, NOW);
    var removed = likes().unlike(ROOT, ACCOUNT);
    lifecycle().incrementCounter(ROOT, "likesCount", removed.delta(), NOW, false);
    lifecycle().incrementCounter(ROOT, "likesCount", created.delta(), NOW, true);
    var current = posts().findById(ROOT).orElseThrow();
    assertThat(current.getLikesCount()).isZero();
    assertThat(likes().counts(List.of(ROOT))).isEmpty();
  }

  @Test
  default void editingDoesNotReplaceAnEngagementWriteDuringPreviewResolution() throws Exception {
    var previews = org.mockito.Mockito.mock(dev.christopherbell.post.preview.PostLinkPreviewService.class);
    org.mockito.Mockito.when(previews.resolveForText("edited")).thenAnswer(invocation -> {
      lifecycle().incrementCounter(ROOT, "likesCount", 1, NOW, true);
      return List.of();
    });
    var service = editingService(previews);
    service.edit(ROOT, new dev.christopherbell.post.editing.PostEditRequest("edited"), ACCOUNT);
    var current = posts().findById(ROOT).orElseThrow();
    assertThat(current.getText()).isEqualTo("edited");
    assertThat(current.getLikesCount()).isOne();
    assertThat(current.getEditAudit()).hasSize(1);
  }

  @Test
  default void editingCannotRecreateAPostDeletedDuringPreviewResolution() {
    var previews = org.mockito.Mockito.mock(dev.christopherbell.post.preview.PostLinkPreviewService.class);
    org.mockito.Mockito.when(previews.resolveForText("edited")).thenAnswer(invocation -> {
      posts().deleteById(ROOT);
      return List.of();
    });
    var service = editingService(previews);
    org.junit.jupiter.api.Assertions.assertThrows(dev.christopherbell.libs.api.exception.ResourceNotFoundException.class, () -> service.edit(
        ROOT, new dev.christopherbell.post.editing.PostEditRequest("edited"), ACCOUNT));
    assertThat(posts().findById(ROOT)).isEmpty();
  }

  @Test
  default void postCommitReadFailurePreservesTheCommittedLikeAndCounter() {
    var observed = posts().findById(ROOT).orElseThrow();
    var repository = org.mockito.Mockito.spy(posts());
    org.mockito.Mockito.doReturn(Optional.of(observed))
        .doThrow(new IllegalStateException("Read failed after commit"))
        .when(repository).findById(ROOT);
    var clock = Clock.fixed(NOW.plusSeconds(2), ZoneOffset.UTC);
    var service = new dev.christopherbell.post.interaction.PostInteractionService(repository,
        accounts(), org.mockito.Mockito.mock(PostMapper.class),
        org.mockito.Mockito.mock(dev.christopherbell.notification.delivery.NotificationDeliveryService.class),
        new PostLifecycleService(repository, lifecycle(), clock),
        likes(), org.mockito.Mockito.mock(dev.christopherbell.post.feed.PostFeedItemAssembler.class),
        org.mockito.Mockito.mock(dev.christopherbell.post.abuse.NewAccountVoidMutationLimiter.class),
        org.mockito.Mockito.mock(dev.christopherbell.post.stream.PostStreamService.class), clock);

    org.junit.jupiter.api.Assertions.assertThrows(IllegalStateException.class,
        () -> service.setLiked(ROOT, ACCOUNT, true));

    assertThat(likes().exists(ROOT, ACCOUNT)).isTrue();
    var current = posts().findById(ROOT).orElseThrow();
    assertThat(current.getLikesCount()).isOne();
  }

  @Test
  default void failedLikeRollbackDoesNotRemoveANewerIncarnation() {
    var original = likes().like(ROOT, ACCOUNT, NOW);
    likes().unlike(ROOT, ACCOUNT);
    var replacement = likes().like(ROOT, ACCOUNT, NOW);
    assertThat(likes().undoCreatedLike(ROOT, ACCOUNT, original.creationToken())).isFalse();
    assertThat(likes().exists(ROOT, ACCOUNT)).isTrue();
    assertThat(likes().undoCreatedLike(ROOT, ACCOUNT, replacement.creationToken())).isTrue();
  }

  @Test
  default void deletePostTreeRemovesRootAndRepliesAndLikes() {
    likes().like(ROOT, ACCOUNT, NOW);
    likes().like(REPLY, ACCOUNT, NOW);
    var service = new PostLifecycleService(posts(), lifecycle(), Clock.fixed(NOW, ZoneOffset.UTC));
    service.deletePostTree(posts().findById(ROOT).orElseThrow());
    assertThat(posts().findById(ROOT)).isEmpty();
    assertThat(posts().findById(REPLY)).isEmpty();
    assertThat(likes().counts(List.of(ROOT, REPLY))).isEmpty();
  }

  private dev.christopherbell.post.editing.PostEditingService editingService(
      dev.christopherbell.post.preview.PostLinkPreviewService previews) {
    var clock = Clock.fixed(NOW.plusSeconds(2), ZoneOffset.UTC);
    return new dev.christopherbell.post.editing.PostEditingService(posts(),
        org.mockito.Mockito.mock(PostMapper.class), previews,
        new dev.christopherbell.post.editing.PostEditingProperties(Duration.ofMinutes(15), 10),
        org.mockito.Mockito.mock(dev.christopherbell.post.stream.PostStreamService.class), clock);
  }

  private static Account account(String id) {
    return Account.builder().id(id).createdOn(NOW).email(id + "@example.test")
        .passwordHash("hash").role(Role.USER).status(AccountStatus.ACTIVE).username(id).build();
  }

  private static Post post(
      String id, String parentId, String rootId, int level, Instant createdOn) {
    return Post.builder().id(id).accountId(ACCOUNT).text(id).parentId(parentId).rootId(rootId)
        .level(level).createdOn(createdOn)
        .likesCount(0).threadReplyLikesCount(0).threadReplyCount(0).build();
  }
}
