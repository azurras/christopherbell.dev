package dev.christopherbell.message.stream;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.christopherbell.message.model.MessageDetail;

/** Per-account direct-message Server-Sent Event payload. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record MessageStreamEvent(
    String type,
    String conversationWith,
    String otherAccountId,
    MessageDetail message
) {
  public static final String TYPE_MESSAGE_RECEIVED = "message-received";
  public static final String TYPE_CONVERSATION_ARCHIVED = "conversation-archived";

  public static MessageStreamEvent messageReceived(String conversationWith, MessageDetail message) {
    return new MessageStreamEvent(TYPE_MESSAGE_RECEIVED, conversationWith, null, message);
  }

  public static MessageStreamEvent conversationArchived(
      String otherUsername, String otherAccountId) {
    return new MessageStreamEvent(
        TYPE_CONVERSATION_ARCHIVED, otherUsername, otherAccountId, null);
  }
}
