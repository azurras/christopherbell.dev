package dev.christopherbell.notification;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.model.Account;
import dev.christopherbell.notification.delivery.NotificationDeliveryService;
import dev.christopherbell.notification.model.Notification;
import dev.christopherbell.notification.model.NotificationType;
import dev.christopherbell.notification.preference.NotificationPreferenceService;
import dev.christopherbell.post.model.Post;
import dev.christopherbell.whatsforlunch.restaurant.model.WhatsForLunchSession;
import java.util.Optional;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import dev.christopherbell.notification.delivery.NotificationDeliveryPermit;
import dev.christopherbell.notification.delivery.NotificationEventIdentity;
import dev.christopherbell.notification.delivery.NotificationFanoutGuard;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class NotificationDeliveryServiceTest {
  @Mock private NotificationRepository notificationRepository;
  @Mock private AccountRepository accountRepository;
  @Mock private NotificationPreferenceService notificationPreferenceService;
  @Mock private NotificationFanoutGuard fanoutGuard;

  @Test
  @DisplayName("Mention notifications are created for existing mentioned users")
  void testCreateMentionNotifications_whenMentionedUserExists_savesNotification() {
    var service = service();
    var actor = Account.builder().id("actor").username("writer").build();
    var mentioned = Account.builder().id("mentioned").username("reader").build();
    var post = Post.builder().id("post-1").text("hello @Reader").build();

    when(accountRepository.findByUsernameIgnoreCase("Reader")).thenReturn(Optional.of(mentioned));
    when(notificationPreferenceService.shouldDeliver("mentioned", NotificationType.MENTION)).thenReturn(true);

    service.createMentionNotifications(post, actor);

    var captor = ArgumentCaptor.forClass(Notification.class);
    verify(notificationRepository).save(captor.capture());
    var notification = captor.getValue();
    assertEquals("mentioned", notification.getAccountId());
    assertEquals("actor", notification.getActorAccountId());
    assertEquals("writer", notification.getActorUsername());
    assertEquals("post-1", notification.getPostId());
    assertEquals("hello @Reader", notification.getPostText());
    assertEquals(NotificationType.MENTION, notification.getNotificationType());
    assertEquals(false, notification.getRead());
  }

  @Test
  @DisplayName("Mention notifications skip duplicate and self mentions")
  void testCreateMentionNotifications_whenDuplicateAndSelfMention_skipsExtraNotifications() {
    var service = service();
    var actor = Account.builder().id("actor").username("writer").build();
    var post = Post.builder().id("post-1").text("@writer @writer").build();

    when(accountRepository.findByUsernameIgnoreCase("writer")).thenReturn(Optional.of(actor));

    service.createMentionNotifications(post, actor);

    verify(accountRepository).findByUsernameIgnoreCase("writer");
    verify(notificationRepository, never()).save(any(Notification.class));
  }

  @Test
  @DisplayName("WFL session invite notifications link to the shared session")
  void testCreateWhatsForLunchSessionInvite_savesSessionNotification() {
    var service = service();
    var actor = Account.builder().id("actor").username("owner").build();
    var recipient = Account.builder().id("recipient").username("friend").build();
    var session = WhatsForLunchSession.builder().id("session-1").build();
    when(notificationPreferenceService.shouldDeliver("recipient", NotificationType.WFL_SESSION)).thenReturn(true);

    service.createWhatsForLunchSessionInvite(session, actor, recipient);

    var captor = ArgumentCaptor.forClass(Notification.class);
    verify(notificationRepository).save(captor.capture());
    var notification = captor.getValue();
    assertEquals("recipient", notification.getAccountId());
    assertEquals("actor", notification.getActorAccountId());
    assertEquals("owner", notification.getActorUsername());
    assertEquals("session-1", notification.getWhatsForLunchSessionId());
    assertEquals(NotificationType.WFL_SESSION, notification.getNotificationType());
    assertEquals(false, notification.getRead());
  }

  @Test
  @DisplayName("Post like notifications route back to the liked post")
  void testCreatePostLikeNotification_savesPostOwnerNotification() {
    var service = service();
    var actor = Account.builder().id("actor").username("liker").build();
    var recipient = Account.builder().id("recipient").username("writer").build();
    var post = Post.builder().id("post-1").accountId("recipient").text("hello void").build();
    when(notificationPreferenceService.shouldDeliver("recipient", NotificationType.LIKE)).thenReturn(true);

    service.createPostLikeNotification(post, actor, recipient);

    var captor = ArgumentCaptor.forClass(Notification.class);
    verify(notificationRepository).save(captor.capture());
    var notification = captor.getValue();
    assertEquals("recipient", notification.getAccountId());
    assertEquals("actor", notification.getActorAccountId());
    assertEquals("liker", notification.getActorUsername());
    assertEquals("post-1", notification.getPostId());
    assertEquals("hello void", notification.getPostText());
    assertEquals(NotificationType.LIKE, notification.getNotificationType());
    assertEquals(false, notification.getRead());
  }

  @Test
  @DisplayName("Post like notifications skip self likes")
  void testCreatePostLikeNotification_whenSelfLike_skipsNotification() {
    var service = service();
    var actor = Account.builder().id("actor").username("writer").build();
    var post = Post.builder().id("post-1").accountId("actor").text("hello void").build();

    service.createPostLikeNotification(post, actor, actor);

    verify(notificationRepository, never()).save(any(Notification.class));
  }

  @Test
  @DisplayName("Post comment notifications route to the new reply")
  void testCreatePostCommentNotification_savesParentOwnerNotification() {
    var service = service();
    var actor = Account.builder().id("actor").username("replier").build();
    var recipient = Account.builder().id("recipient").username("writer").build();
    var reply = Post.builder().id("reply-1").parentId("post-1").accountId("actor").text("reply text").build();
    when(notificationPreferenceService.shouldDeliver("recipient", NotificationType.COMMENT)).thenReturn(true);

    service.createPostCommentNotification(reply, actor, recipient);

    var captor = ArgumentCaptor.forClass(Notification.class);
    verify(notificationRepository).save(captor.capture());
    var notification = captor.getValue();
    assertEquals("recipient", notification.getAccountId());
    assertEquals("actor", notification.getActorAccountId());
    assertEquals("replier", notification.getActorUsername());
    assertEquals("reply-1", notification.getPostId());
    assertEquals("reply text", notification.getPostText());
    assertEquals(NotificationType.COMMENT, notification.getNotificationType());
    assertEquals(false, notification.getRead());
  }

  @Test
  @DisplayName("Post comment notifications skip self replies")
  void testCreatePostCommentNotification_whenSelfReply_skipsNotification() {
    var service = service();
    var actor = Account.builder().id("actor").username("writer").build();
    var reply = Post.builder().id("reply-1").parentId("post-1").accountId("actor").text("reply text").build();

    service.createPostCommentNotification(reply, actor, actor);

    verify(notificationRepository, never()).save(any(Notification.class));
  }

  @Test
  @DisplayName("Post like notifications skip when recipient disabled likes")
  void testCreatePostLikeNotification_whenLikesDisabled_skipsNotification() {
    var service = service();
    var actor = Account.builder().id("actor").username("liker").build();
    var recipient = Account.builder().id("recipient").username("writer").build();
    var post = Post.builder().id("post-1").accountId("recipient").text("hello void").build();
    when(notificationPreferenceService.shouldDeliver("recipient", NotificationType.LIKE)).thenReturn(false);

    service.createPostLikeNotification(post, actor, recipient);

    verify(notificationRepository, never()).save(any(Notification.class));
  }

  private NotificationDeliveryService service() {
    org.mockito.Mockito.lenient()
        .when(fanoutGuard.tryAcquire(any(NotificationEventIdentity.class), any(Instant.class)))
        .thenReturn(Optional.of(new NotificationDeliveryPermit("claim", "rate")));
    return new NotificationDeliveryService(
        notificationRepository,
        accountRepository,
        notificationPreferenceService,
        fanoutGuard,
        org.mockito.Mockito.mock(dev.christopherbell.notification.stream.NotificationStreamService.class),
        Clock.fixed(Instant.parse("2026-07-26T12:00:00Z"), ZoneOffset.UTC));
  }

  @Test
  @DisplayName("Stream publish failure does not fail notification delivery or release permit")
  void delivery_whenStreamFails_doesNotReleasePermit() {
    var failingStream = org.mockito.Mockito.mock(
        dev.christopherbell.notification.stream.NotificationStreamService.class);
    org.mockito.Mockito.doThrow(new IllegalStateException("stream broken"))
        .when(failingStream).publishCreated(any(), any(), org.mockito.ArgumentMatchers.anyLong());
    var permit = new NotificationDeliveryPermit("claim", "rate");
    when(notificationPreferenceService.shouldDeliver("recipient", NotificationType.LIKE))
        .thenReturn(true);
    when(fanoutGuard.tryAcquire(any(NotificationEventIdentity.class), any(Instant.class)))
        .thenReturn(Optional.of(permit));
    var service = new NotificationDeliveryService(
        notificationRepository,
        accountRepository,
        notificationPreferenceService,
        fanoutGuard,
        failingStream,
        Clock.fixed(Instant.parse("2026-07-26T12:00:00Z"), ZoneOffset.UTC));
    var actor = Account.builder().id("actor").username("liker").build();
    var recipient = Account.builder().id("recipient").username("writer").build();
    var post = Post.builder().id("post-1").accountId("recipient").text("hello").build();

    service.createPostLikeNotification(post, actor, recipient);

    verify(notificationRepository).save(any(Notification.class));
    verify(fanoutGuard, never()).release(permit);
  }

  @Test
  @DisplayName("Notification persistence failure releases its dedupe permit for retry")
  void delivery_whenPersistenceFails_releasesPermit() {
    var service = service();
    var actor = Account.builder().id("actor").username("liker").build();
    var recipient = Account.builder().id("recipient").username("writer").build();
    var post = Post.builder().id("post-1").accountId("recipient").text("hello").build();
    var permit = new NotificationDeliveryPermit("claim", "rate");
    when(notificationPreferenceService.shouldDeliver("recipient", NotificationType.LIKE))
        .thenReturn(true);
    when(fanoutGuard.tryAcquire(any(NotificationEventIdentity.class), any(Instant.class)))
        .thenReturn(Optional.of(permit));
    when(notificationRepository.save(any(Notification.class)))
        .thenThrow(new IllegalStateException("mongo unavailable"));

    assertThrows(IllegalStateException.class, () ->
        service.createPostLikeNotification(post, actor, recipient));

    verify(fanoutGuard).release(permit);
  }
}
