package dev.christopherbell.notification.stream;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.christopherbell.notification.model.NotificationDetail;

/** Per-account notification Server-Sent Event payload with authoritative unread counts. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record NotificationStreamEvent(
    String type,
    String notificationId,
    NotificationDetail notification,
    Long unreadCount
) {
  public static final String TYPE_CREATED = "notification-created";
  public static final String TYPE_READ = "notification-read";
  public static final String TYPE_READ_ALL = "notifications-read-all";
  public static final String TYPE_EVICTED = "stream-evicted";

  public static NotificationStreamEvent created(NotificationDetail notification, long unreadCount) {
    return new NotificationStreamEvent(
        TYPE_CREATED,
        notification.id(),
        notification,
        unreadCount);
  }

  public static NotificationStreamEvent read(String notificationId, long unreadCount) {
    return new NotificationStreamEvent(TYPE_READ, notificationId, null, unreadCount);
  }

  public static NotificationStreamEvent readAll() {
    return new NotificationStreamEvent(TYPE_READ_ALL, null, null, 0L);
  }

  public static NotificationStreamEvent evicted() {
    return new NotificationStreamEvent(TYPE_EVICTED, null, null, null);
  }
}
