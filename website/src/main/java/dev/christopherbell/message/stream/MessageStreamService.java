package dev.christopherbell.message.stream;

import dev.christopherbell.message.model.Message;
import dev.christopherbell.message.model.MessageDetail;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * In-memory bounded SSE broadcaster keyed strictly by authenticated account id.
 *
 * <p>Every callback removes its {@link EmitterSlot} at most once so duplicate timeout and
 * completion notifications never corrupt the global subscriber count.</p>
 */
@Service
public class MessageStreamService {
  private static final int DEFAULT_MAX_PER_ACCOUNT = 5;
  private static final int DEFAULT_MAX_GLOBAL = 200;
  private static final long DEFAULT_TIMEOUT_MS = 30 * 60 * 1000L;
  private static final long HEARTBEAT_DELAY_MS = 25_000L;

  private final int maxPerAccount;
  private final int maxGlobal;
  private final long timeoutMs;
  private final Object lock = new Object();
  private final Map<String, List<EmitterSlot>> slotsByAccount = new HashMap<>();
  private int totalEmitters;

  @Autowired
  public MessageStreamService() {
    this(DEFAULT_MAX_PER_ACCOUNT, DEFAULT_MAX_GLOBAL, DEFAULT_TIMEOUT_MS);
  }

  public MessageStreamService(int maxPerAccount, int maxGlobal, long timeoutMs) {
    this.maxPerAccount = maxPerAccount;
    this.maxGlobal = maxGlobal;
    this.timeoutMs = timeoutMs;
  }

  /**
   * Registers one SSE subscriber for an authenticated account id.
   *
   * @return an initialized emitter, or empty when per-account or global capacity is full
   */
  public Optional<SseEmitter> subscribe(String accountId) {
    if (accountId == null || accountId.isBlank()) {
      return Optional.empty();
    }
    SseEmitter emitter = createEmitter(timeoutMs);
    EmitterSlot slot = new EmitterSlot(accountId, emitter, new AtomicBoolean(false));
    synchronized (lock) {
      List<EmitterSlot> accountSlots = slotsByAccount.getOrDefault(accountId, List.of());
      if (totalEmitters >= maxGlobal || accountSlots.size() >= maxPerAccount) {
        return Optional.empty();
      }
      slotsByAccount.computeIfAbsent(accountId, ignored -> new ArrayList<>()).add(slot);
      totalEmitters += 1;
    }

    emitter.onCompletion(() -> remove(slot));
    emitter.onTimeout(() -> {
      remove(slot);
      completeSafely(emitter);
    });
    emitter.onError(ignored -> remove(slot));

    try {
      emitter.send(SseEmitter.event().comment("connected"));
    } catch (IOException sendFailure) {
      remove(slot);
      completeAfterSendFailure(emitter, sendFailure);
      return Optional.empty();
    } catch (IllegalStateException alreadyClosed) {
      remove(slot);
      completeSafely(emitter);
      return Optional.empty();
    }
    return Optional.of(emitter);
  }

  /** Delivers a stored direct message exclusively to sender ({@code mine=true}) and recipient. */
  public void publishMessage(
      String senderAccountId,
      String recipientAccountId,
      Message storedMessage,
      String senderUsername,
      String recipientUsername) {
    if (storedMessage == null) {
      return;
    }
    if (senderAccountId != null && !senderAccountId.isBlank()) {
      MessageDetail senderView =
          MessageDetail.from(storedMessage, senderAccountId, senderUsername, recipientUsername);
      sendToAccount(senderAccountId, MessageStreamEvent.messageReceived(recipientUsername, senderView));
    }

    if (recipientAccountId != null && !recipientAccountId.isBlank()) {
      MessageDetail recipientView =
          MessageDetail.from(storedMessage, recipientAccountId, senderUsername, recipientUsername);
      sendToAccount(
          recipientAccountId, MessageStreamEvent.messageReceived(senderUsername, recipientView));
    }
  }

  /** Notifies only the archiving account's active tabs that a conversation was archived. */
  public void publishConversationArchived(
      String accountId, String otherUsername, String otherAccountId) {
    sendToAccount(accountId, MessageStreamEvent.conversationArchived(otherUsername, otherAccountId));
  }

  /** Notifies the sender that the recipient has read specific incoming messages. */
  public void publishConversationRead(
      String senderAccountId,
      String readerUsername,
      String readerAccountId,
      List<String> messageIds,
      Instant readAt) {
    if (messageIds == null || messageIds.isEmpty()) {
      return;
    }
    sendToAccount(
        senderAccountId,
        MessageStreamEvent.conversationRead(readerUsername, readerAccountId, List.copyOf(messageIds), readAt));
  }

  /** Sends an ephemeral typing indicator exclusively to the recipient account. */
  public void publishTyping(
      String recipientAccountId, String senderUsername, String senderAccountId) {
    sendToAccount(
        recipientAccountId, MessageStreamEvent.typing(senderUsername, senderAccountId));
  }

  SseEmitter createEmitter(long emitterTimeoutMs) {
    return new SseEmitter(emitterTimeoutMs);
  }

  /** Sends periodic keepalive comments and prunes disconnected emitters. */
  @Scheduled(fixedDelay = HEARTBEAT_DELAY_MS)
  public void sendHeartbeats() {
    for (EmitterSlot slot : snapshotAll()) {
      try {
        slot.emitter().send(SseEmitter.event().comment("keepalive"));
      } catch (IOException sendFailure) {
        remove(slot);
        completeAfterSendFailure(slot.emitter(), sendFailure);
      } catch (IllegalStateException alreadyClosed) {
        remove(slot);
        completeSafely(slot.emitter());
      }
    }
  }

  /** Completes every active emitter outside locks so server shutdown finishes promptly. */
  @PreDestroy
  public void shutdown() {
    List<EmitterSlot> active;
    synchronized (lock) {
      active = new ArrayList<>();
      for (List<EmitterSlot> accountSlots : slotsByAccount.values()) {
        active.addAll(accountSlots);
      }
      slotsByAccount.clear();
      totalEmitters = 0;
    }
    for (EmitterSlot slot : active) {
      completeSafely(slot.emitter());
    }
  }

  public int activeEmitterCount() {
    synchronized (lock) {
      return totalEmitters;
    }
  }

  public int activeEmitterCountFor(String accountId) {
    synchronized (lock) {
      return slotsByAccount.getOrDefault(accountId, List.of()).size();
    }
  }

  private void sendToAccount(String accountId, MessageStreamEvent event) {
    if (accountId == null || accountId.isBlank()) {
      return;
    }
    for (EmitterSlot slot : snapshotAccount(accountId)) {
      try {
        slot.emitter().send(
            SseEmitter.event().name(event.type()).data(event, MediaType.APPLICATION_JSON));
      } catch (IOException sendFailure) {
        remove(slot);
        completeAfterSendFailure(slot.emitter(), sendFailure);
      } catch (IllegalStateException alreadyClosed) {
        remove(slot);
        completeSafely(slot.emitter());
      }
    }
  }

  private List<EmitterSlot> snapshotAccount(String accountId) {
    synchronized (lock) {
      List<EmitterSlot> accountSlots = slotsByAccount.get(accountId);
      return accountSlots == null ? List.of() : new ArrayList<>(accountSlots);
    }
  }

  private List<EmitterSlot> snapshotAll() {
    synchronized (lock) {
      List<EmitterSlot> all = new ArrayList<>(totalEmitters);
      for (List<EmitterSlot> accountSlots : slotsByAccount.values()) {
        all.addAll(accountSlots);
      }
      return all;
    }
  }

  private void remove(EmitterSlot slot) {
    if (!slot.removed().compareAndSet(false, true)) {
      return;
    }
    synchronized (lock) {
      List<EmitterSlot> accountSlots = slotsByAccount.get(slot.accountId());
      if (accountSlots != null && accountSlots.remove(slot)) {
        totalEmitters = Math.max(0, totalEmitters - 1);
        if (accountSlots.isEmpty()) {
          slotsByAccount.remove(slot.accountId());
        }
      }
    }
  }

  private static void completeAfterSendFailure(SseEmitter emitter, IOException sendFailure) {
    Throwable disconnect = sendFailure instanceof AsyncRequestNotUsableException
        ? sendFailure
        : new AsyncRequestNotUsableException("SSE client disconnected", sendFailure);
    try {
      emitter.completeWithError(disconnect);
    } catch (IllegalStateException ignored) {
      // Emitter already completed or closed by the servlet container.
    }
  }

  private static void completeSafely(SseEmitter emitter) {
    try {
      emitter.complete();
    } catch (IllegalStateException ignored) {
      // Emitter already completed or closed by the servlet container.
    }
  }

  private record EmitterSlot(String accountId, SseEmitter emitter, AtomicBoolean removed) {}
}
