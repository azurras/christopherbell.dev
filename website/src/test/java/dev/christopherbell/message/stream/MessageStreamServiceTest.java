package dev.christopherbell.message.stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

import dev.christopherbell.message.model.Message;
import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

class MessageStreamServiceTest {
  @Test
  void enforcesPerAccountGlobalCapacityAndInitialSendCleanup() {
    var count = new AtomicInteger();
    var service = new MessageStreamService(2, 3, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        return count.getAndIncrement() == 0
            ? new FailingInitEmitter(timeoutMs)
            : new RecordingEmitter(timeoutMs);
      }
    };

    assertThat(service.subscribe("alice")).isEmpty();
    assertThat(service.activeEmitterCount()).isZero();

    assertThat(service.subscribe("alice")).isPresent();
    assertThat(service.subscribe("alice")).isPresent();
    assertThat(service.subscribe("alice")).isEmpty();
    assertThat(service.subscribe("bob")).isPresent();
    assertThat(service.subscribe("carol")).isEmpty();
    assertThat(service.activeEmitterCount()).isEqualTo(3);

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
  void publishMessageReadTypingAndArchiveIsolateTargetsAndGuardBlankIds() {
    var created = new ArrayList<RecordingEmitter>();
    var service = new MessageStreamService(5, 20, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        var emitter = new RecordingEmitter(timeoutMs);
        created.add(emitter);
        return emitter;
      }
    };
    service.subscribe("alice-id").orElseThrow();
    service.subscribe("bob-id").orElseThrow();
    service.subscribe("carol-id").orElseThrow();
    var alice = created.get(0);
    var bob = created.get(1);
    var carol = created.get(2);

    var stored = Message.builder()
        .id("m1")
        .conversationKey("alice-id:bob-id")
        .senderAccountId("alice-id")
        .recipientAccountId("bob-id")
        .text("secret hello")
        .read(false)
        .createdOn(Instant.parse("2026-12-25T12:00:00Z"))
        .build();

    service.publishMessage("alice-id", "bob-id", stored, "alice", "bob");
    service.publishConversationRead(
        "alice-id", "bob", "bob-id", List.of("m1"), Instant.parse("2026-12-25T12:01:00Z"));
    service.publishTyping("bob-id", "alice", "alice-id");
    service.publishConversationArchived("alice-id", "bob", "bob-id");

    assertThat(alice.serialized()).anyMatch(c -> c.contains("type=message-received") && c.contains("mine=true"));
    assertThat(bob.serialized()).anyMatch(c -> c.contains("type=message-received") && c.contains("mine=false"));
    assertThat(alice.serialized()).anyMatch(c -> c.contains("type=conversation-read") && c.contains("m1"));
    assertThat(bob.serialized()).anyMatch(c -> c.contains("type=typing") && c.contains("conversationWith=alice"));
    assertThat(alice.serialized()).anyMatch(c -> c.contains("type=conversation-archived") && c.contains("bob-id"));
    assertThat(carol.serialized()).noneMatch(c -> c.contains("secret hello") || c.contains("type=conversation-") || c.contains("type=typing"));

    assertThatCode(() -> service.publishMessage(null, "bob-id", stored, "alice", "bob"))
        .doesNotThrowAnyException();
    assertThatCode(() -> service.publishMessage("alice-id", "  ", stored, "alice", "bob"))
        .doesNotThrowAnyException();

    service.shutdown();
  }

  @Test
  void sendFailureCompletesWithAsyncRequestNotUsableInsteadOfFlushingComplete() {
    var created = new ArrayList<RecordingEmitter>();
    var service = new MessageStreamService(5, 10, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        var emitter = new RecordingEmitter(timeoutMs);
        created.add(emitter);
        return emitter;
      }
    };
    service.subscribe("alice-id").orElseThrow();
    var alice = created.get(0);
    alice.failNextSend();

    service.sendHeartbeats();

    assertThat(service.activeEmitterCount()).isZero();
    assertThat(alice.completeCalls()).isZero();
    assertThat(alice.completedWithError()).isInstanceOf(AsyncRequestNotUsableException.class);
  }

  private static final class RecordingEmitter extends SseEmitter {
    private final List<String> chunks = new ArrayList<>();
    private boolean failNext;
    private int completeCalls;
    private Throwable completedWithError;

    RecordingEmitter(long timeoutMs) {
      super(timeoutMs);
    }

    void failNextSend() {
      this.failNext = true;
    }

    int completeCalls() {
      return completeCalls;
    }

    Throwable completedWithError() {
      return completedWithError;
    }

    @Override
    public void complete() {
      completeCalls += 1;
    }

    @Override
    public void completeWithError(Throwable ex) {
      completedWithError = ex;
    }

    @Override
    public synchronized void send(SseEventBuilder builder) throws IOException {
      if (failNext) {
        throw new IOException("Broken pipe");
      }
      for (DataWithMediaType part : builder.build()) {
        chunks.add(String.valueOf(part.getData()));
      }
    }

    List<String> serialized() {
      return chunks;
    }
  }

  private static final class FailingInitEmitter extends SseEmitter {
    FailingInitEmitter(long timeoutMs) {
      super(timeoutMs);
    }

    @Override
    public synchronized void send(SseEventBuilder builder) throws IOException {
      throw new IOException("initial write failed");
    }
  }
}
