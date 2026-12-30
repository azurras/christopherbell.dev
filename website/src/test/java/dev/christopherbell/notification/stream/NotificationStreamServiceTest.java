package dev.christopherbell.notification.stream;

import static org.assertj.core.api.Assertions.assertThat;

import dev.christopherbell.notification.model.NotificationDetail;
import dev.christopherbell.notification.model.NotificationType;
import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

class NotificationStreamServiceTest {
  @Test
  void deliversCreatedReadAndReadAllOnlyToTargetAccount() {
    var created = new ArrayList<RecordingEmitter>();
    var service = new NotificationStreamService(5, 20, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        var emitter = new RecordingEmitter(timeoutMs);
        created.add(emitter);
        return emitter;
      }
    };
    service.subscribe("alice").orElseThrow();
    service.subscribe("bob").orElseThrow();
    var aliceEmitter = created.get(0);
    var bobEmitter = created.get(1);

    var detail = NotificationDetail.builder()
        .id("n1")
        .accountId("alice")
        .actorAccountId("bob")
        .actorUsername("bob")
        .notificationType(NotificationType.LIKE)
        .read(false)
        .createdOn(Instant.parse("2026-12-25T12:00:00Z"))
        .build();

    service.publishCreated("alice", detail, 3L);
    service.publishRead("alice", "n1", 2L);
    service.publishReadAll("alice");

    assertThat(aliceEmitter.serialized()).anyMatch(chunk -> chunk.contains("type=notification-created")
        && chunk.contains("unreadCount=3"));
    assertThat(aliceEmitter.serialized()).anyMatch(chunk -> chunk.contains("type=notification-read")
        && chunk.contains("unreadCount=2"));
    assertThat(aliceEmitter.serialized()).anyMatch(chunk -> chunk.contains("type=notifications-read-all")
        && chunk.contains("unreadCount=0"));
    assertThat(bobEmitter.serialized()).noneMatch(chunk -> chunk.contains("type=notification"));

    service.shutdown();
    assertThat(service.activeEmitterCount()).isZero();
  }

  @Test
  void enforcesGlobalCapEvictsOldestSameAccountAndCleansInitialSendFailure() {
    var created = new ArrayList<RecordingEmitter>();
    var count = new AtomicInteger();
    var service = new NotificationStreamService(2, 3, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        if (count.getAndIncrement() == 0) {
          return new FailingInitEmitter(timeoutMs);
        }
        var emitter = new RecordingEmitter(timeoutMs);
        created.add(emitter);
        return emitter;
      }
    };

    assertThat(service.subscribe("alice")).isEmpty();
    assertThat(service.activeEmitterCount()).isZero();
    assertThat(service.activeEmitterCountFor("alice")).isZero();

    assertThat(service.subscribe("alice")).isPresent();
    assertThat(service.subscribe("alice")).isPresent();
    // Third same-account subscribe evicts alice's oldest slot when probing sees writable buffers.
    assertThat(service.subscribe("alice")).isPresent();
    assertThat(service.activeEmitterCountFor("alice")).isEqualTo(2);
    assertThat(service.activeEmitterCount()).isEqualTo(2);
    service.publishReadAll("alice");
    assertThat(created.get(0).serialized()).anyMatch(chunk -> chunk.contains("type=stream-evicted"));
    assertThat(created.get(0).serialized()).noneMatch(chunk -> chunk.contains("notifications-read-all"));
    assertThat(created.get(1).serialized()).anyMatch(chunk -> chunk.contains("notifications-read-all"));
    assertThat(created.get(2).serialized()).anyMatch(chunk -> chunk.contains("notifications-read-all"));

    assertThat(service.subscribe("bob")).isPresent();
    assertThat(service.subscribe("carol")).isEmpty();
    assertThat(service.activeEmitterCount()).isEqualTo(3);

    service.shutdown();
    assertThat(service.activeEmitterCount()).isZero();
  }

  @Test
  void prunesDeadEmittersOnSubscribeForPerAccountAndGlobalCaps() {
    var created = new ArrayList<ToggleFailingEmitter>();
    var service = new NotificationStreamService(2, 2, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        var emitter = new ToggleFailingEmitter(timeoutMs);
        created.add(emitter);
        return emitter;
      }
    };

    assertThat(service.subscribe("alice")).isPresent();
    assertThat(service.subscribe("alice")).isPresent();
    // Fail the newer slot so dead-slot pruning is clearly distinguished from FIFO eviction.
    created.get(1).failNextSend();
    assertThat(service.subscribe("alice")).isPresent();
    assertThat(service.activeEmitterCountFor("alice")).isEqualTo(2);
    assertThat(service.activeEmitterCount()).isEqualTo(2);
    service.publishReadAll("alice");
    assertThat(created.get(0).serialized()).anyMatch(chunk -> chunk.contains("notifications-read-all"));
    assertThat(created.get(2).serialized()).anyMatch(chunk -> chunk.contains("notifications-read-all"));

    created.get(0).failNextSend();
    // Global cap is full for bob, so subscribe probes all slots and evicts alice's dead one.
    assertThat(service.subscribe("bob")).isPresent();
    assertThat(service.activeEmitterCountFor("alice")).isEqualTo(1);
    assertThat(service.activeEmitterCountFor("bob")).isEqualTo(1);
    assertThat(service.activeEmitterCount()).isEqualTo(2);

    service.shutdown();
    assertThat(service.activeEmitterCount()).isZero();
  }

  @Test
  void sendFailureCompletesWithAsyncRequestNotUsableInsteadOfFlushingComplete() {
    var created = new ArrayList<ToggleFailingEmitter>();
    var service = new NotificationStreamService(2, 2, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        var emitter = new ToggleFailingEmitter(timeoutMs);
        created.add(emitter);
        return emitter;
      }
    };

    service.subscribe("alice").orElseThrow();
    var emitter = created.get(0);
    emitter.failNextSend();

    service.publishReadAll("alice");

    assertThat(service.activeEmitterCount()).isZero();
    assertThat(emitter.completeCalls()).isZero();
    assertThat(emitter.completedWithError()).isInstanceOf(AsyncRequestNotUsableException.class);
  }

  @Test
  void evictionSendFailureCompletesWithAsyncRequestNotUsableInsteadOfFlushingComplete() {
    var created = new ArrayList<ToggleFailingEmitter>();
    var service = new NotificationStreamService(1, 5, 60_000L) {
      @Override
      SseEmitter createEmitter(long timeoutMs) {
        var emitter = new ToggleFailingEmitter(timeoutMs);
        created.add(emitter);
        return emitter;
      }
    };

    service.subscribe("alice").orElseThrow();
    var first = created.get(0);
    // Allow probe keepalive to succeed, then fail the eviction event write.
    first.failOnCall(3);
    service.subscribe("alice").orElseThrow();

    assertThat(first.completeCalls()).isZero();
    assertThat(first.completedWithError()).isInstanceOf(AsyncRequestNotUsableException.class);
    assertThat(service.activeEmitterCountFor("alice")).isEqualTo(1);
    service.shutdown();
  }

  private static final class ToggleFailingEmitter extends SseEmitter {
    private final List<String> chunks = new ArrayList<>();
    private boolean failNext;
    private int sendCount;
    private int failAtCall = -1;
    private int completeCalls;
    private Throwable completedWithError;

    ToggleFailingEmitter(long timeoutMs) {
      super(timeoutMs);
    }

    void failNextSend() {
      this.failNext = true;
    }

    void failOnCall(int callNumber) {
      this.failAtCall = callNumber;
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
      sendCount += 1;
      if (failNext || sendCount == failAtCall) {
        throw new IOException("client disconnected");
      }
      for (DataWithMediaType part : builder.build()) {
        chunks.add(String.valueOf(part.getData()));
      }
    }

    List<String> serialized() {
      return chunks;
    }
  }

  private static final class RecordingEmitter extends SseEmitter {
    private final List<String> chunks = new ArrayList<>();

    RecordingEmitter(long timeoutMs) {
      super(timeoutMs);
    }

    @Override
    public synchronized void send(SseEventBuilder builder) {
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
