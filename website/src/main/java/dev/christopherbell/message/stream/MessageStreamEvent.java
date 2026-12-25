package dev.christopherbell.message.stream;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.christopherbell.message.model.MessageDetail;
import java.time.Instant;
import java.util.List;

/** Per-account direct-message Server-Sent Event payload. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record MessageStreamEvent(
    String type,
    String conversationWith,
    String otherAccountId,
    MessageDetail message,
    List<String> messageIds,
    Instant readAt
) {
  public static final String TYPE_MESSAGE_RECEIVED = "message-received";
  public static final String TYPE_CONVERSATION_ARCHIVED = "conversation-archived";
  public static final String TYPE_CONVERSATION_READ = "conversation-read";
  public static final String TYPE_TYPING = "typing";

  public static MessageStreamEvent messageReceived(String conversationWith, MessageDetail message) {
    return new MessageStreamEvent(TYPE_MESSAGE_RECEIVED, conversationWith, null, message, null, null);
  }

  public static MessageStreamEvent conversationArchived(
      String otherUsername, String otherAccountId) {
    return new MessageStreamEvent(
        TYPE_CONVERSATION_ARCHIVED, otherUsername, otherAccountId, null, null, null);
  }

  public static MessageStreamEvent conversationRead(
      String conversationWith, String otherAccountId, List<String> messageIds, Instant readAt) {
    return new MessageStreamEvent(
        TYPE_CONVERSATION_READ, conversationWith, otherAccountId, null, messageIds, readAt);
  }

  public static MessageStreamEvent typing(String conversationWith, String otherAccountId) {
    return new MessageStreamEvent(TYPE_TYPING, conversationWith, otherAccountId, null, null, null);
  }
}
