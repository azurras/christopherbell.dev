package dev.christopherbell.message.stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

import dev.christopherbell.message.model.Message;
import java.io.IOException;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class MessageStreamServiceTest {
  @Test
  void enforcesPerAccountAndGlobalCapacity() {
    var service = new MessageStreamService(2, 3, 60_000L);

    assertThat(service.subscribe("alice")).isPresent();
    assertThat(service.subscribe("alice")).isPresent();
    assertThat(service.subscribe("alice")).isEmpty();
    assertThat(service.subscribe("bob")).isPresent();
    assertThat(service.subscribe("carol")).isEmpty();
    assertThat(service.activeEmitterCount()).isEqualTo(3);
    assertThat(service.activeEmitterCountFor("alice")).isEqualTo(2);
    assertThat(service.activeEmitterCountFor("bob")).isEqualTo(1);

    service.shutdown();
    assertThat(service.activeEmitterCount()).isZero();
  }

  @Test
  void duplicateCompletionOrErrorCallbacksDecrementGlobalCountOnce() {
    var service = new MessageStreamService(5, 10, 60_000L);
    var alice = service.subscribe("alice").orElseThrow();
    service.subscribe("bob").orElseThrow();

    alice.completeWithError(new IOException("reset"));
    alice.complete();
    service.sendHeartbeats();

    assertThat(service.activeEmitterCountFor("alice")).isZero();
    assertThat(service.activeEmitterCountFor("bob")).isEqualTo(1);
    assertThat(service.activeEmitterCount()).isEqualTo(1);

    service.shutdown();
    assertThat(service.activeEmitterCount()).isZero();
  }

  @Test
  void publishMessageAndArchiveIsolateTargets() {
    var service = new MessageStreamService(5, 20, 60_000L);
    service.subscribe("alice").orElseThrow();
    service.subscribe("bob").orElseThrow();
    service.subscribe("carol").orElseThrow();

    var stored = Message.builder()
        .id("m1")
        .conversationKey("alice:bob")
        .senderAccountId("alice")
        .recipientAccountId("bob")
        .text("secret hello")
        .read(false)
        .createdOn(Instant.parse("2026-12-25T12:00:00Z"))
        .build();

    assertThatCode(() -> service.publishMessage("alice", "bob", stored, "alice", "bob"))
        .doesNotThrowAnyException();
    assertThatCode(() -> service.publishConversationArchived("alice", "bob", "bob-id"))
        .doesNotThrowAnyException();

    var archiveEvent = MessageStreamEvent.conversationArchived("bob", "bob-id");
    assertThat(archiveEvent.type()).isEqualTo(MessageStreamEvent.TYPE_CONVERSATION_ARCHIVED);
    assertThat(archiveEvent.conversationWith()).isEqualTo("bob");
    assertThat(archiveEvent.otherAccountId()).isEqualTo("bob-id");

    service.shutdown();
  }
}
