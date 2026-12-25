package dev.christopherbell.notification.inbox;

import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.pagination.StableCursorCodec;
import dev.christopherbell.notification.NotificationRepository;
import dev.christopherbell.notification.model.Notification;
import dev.christopherbell.notification.model.NotificationDetail;
import dev.christopherbell.notification.stream.NotificationStreamService;
import dev.christopherbell.account.api.CurrentAccountPort;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;

/** Reads and updates the signed-in account's notification inbox. */
@RequiredArgsConstructor
@Service
public class NotificationInboxService {
  private static final int MAX_LIST_SIZE = 50;

  private final NotificationRepository notificationRepository;
  private final CurrentAccountPort permissionService;
  private final NotificationQueryPort notificationQueries;
  private final StableCursorCodec cursorCodec;
  private final NotificationStreamService notificationStreamService;

  /** Lists up to 50 of the signed-in account's notifications, newest first. */
  public List<NotificationDetail> listMyNotifications(int limit) {
    String signedInAccountId = permissionService.currentAccountId();
    int pageSize = Math.max(1, Math.min(limit, MAX_LIST_SIZE));
    Pageable newestFirst = PageRequest.of(0, pageSize, Sort.by(Sort.Direction.DESC, "createdOn"));
    return notificationRepository.findByAccountIdOrderByCreatedOnDesc(signedInAccountId, newestFirst)
        .stream()
        .map(NotificationDetail::from)
        .toList();
  }

  /**
   * Returns one stable newest-first page of the signed-in account's notifications.
   *
   * @param cursor the boundary from a previous page, or blank for the newest
   * @throws InvalidRequestException if the cursor is malformed
   */
  public NotificationPage myNotificationPage(String cursor, int size) throws InvalidRequestException {
    return notificationQueries.page(permissionService.currentAccountId(), cursorCodec.decode(cursor), size);
  }

  /** Atomically marks all of the signed-in account's notifications read. */
  public NotificationReadResult markAllRead() {
    String signedInAccountId = permissionService.currentAccountId();
    NotificationReadResult result = notificationQueries.markAllRead(signedInAccountId);
    try {
      notificationStreamService.publishReadAll(signedInAccountId);
    } catch (RuntimeException ignored) {
      // Best-effort live sync.
    }
    return result;
  }

  /** Counts the signed-in account's unread notifications. */
  public long countMyUnreadNotifications() {
    return notificationRepository.countByAccountIdAndReadFalse(permissionService.currentAccountId());
  }

  /**
   * Marks one of the signed-in account's notifications read.
   *
   * @throws InvalidRequestException if the id is blank
   * @throws ResourceNotFoundException if no notification has the id or it belongs to someone else
   */
  public NotificationDetail markRead(String notificationId)
      throws InvalidRequestException, ResourceNotFoundException {
    if (notificationId == null || notificationId.isBlank()) {
      throw new InvalidRequestException("Notification id cannot be null or blank.");
    }
    String signedInAccountId = permissionService.currentAccountId();
    Notification notification = notificationRepository.findById(notificationId)
        .filter(candidate -> signedInAccountId.equals(candidate.getAccountId()))
        .orElseThrow(() -> new ResourceNotFoundException(
            String.format("Notification with id %s not found.", notificationId)));
    boolean wasUnread = !Boolean.TRUE.equals(notification.getRead());
    notification.setRead(true);
    Notification saved = notificationRepository.save(notification);
    if (wasUnread) {
      try {
        long unreadCount = notificationRepository.countByAccountIdAndReadFalse(signedInAccountId);
        notificationStreamService.publishRead(signedInAccountId, notificationId, unreadCount);
      } catch (RuntimeException ignored) {
        // Best-effort live sync.
      }
    }
    return NotificationDetail.from(saved != null ? saved : notification);
  }
}
