package dev.christopherbell.notification.stream;

import dev.christopherbell.notification.model.NotificationDetail;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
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
 * In-memory bounded SSE broadcaster for authenticated per-account notifications.
 *
 * <p>Every callback removes its {@link EmitterSlot} at most once so duplicate timeout and
 * completion notifications never corrupt the global subscriber count.</p>
 */
@Service
public class NotificationStreamService {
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
  public NotificationStreamService() {
    this(DEFAULT_MAX_PER_ACCOUNT, DEFAULT_MAX_GLOBAL, DEFAULT_TIMEOUT_MS);
  }

  public NotificationStreamService(int maxPerAccount, int maxGlobal, long timeoutMs) {
    this.maxPerAccount = maxPerAccount;
    this.maxGlobal = maxGlobal;
    this.timeoutMs = timeoutMs;
  }

  /**
   * Registers one SSE subscriber for an authenticated account id.
   *
   * @return an initialized emitter, or empty when global capacity is full across other accounts
   */
  public Optional<SseEmitter> subscribe(String accountId) {
    if (accountId == null || accountId.isBlank()) {
      return Optional.empty();
    }
    SseEmitter emitter = createEmitter(timeoutMs);
    EmitterSlot slot = new EmitterSlot(accountId, emitter, new AtomicBoolean(false));
    if (!tryReserveSlot(accountId, slot)) {
      return Optional.empty();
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

  private boolean tryReserveSlot(String accountId, EmitterSlot slot) {
    boolean globalFull;
    boolean accountFull;
    synchronized (lock) {
      List<EmitterSlot> accountSlots = slotsByAccount.getOrDefault(accountId, List.of());
      globalFull = totalEmitters >= maxGlobal;
      accountFull = accountSlots.size() >= maxPerAccount;
      if (!globalFull && !accountFull) {
        slotsByAccount.computeIfAbsent(accountId, ignored -> new ArrayList<>()).add(slot);
        totalEmitters += 1;
        return true;
      }
    }
    // Probe outside the lock so stalled TCP writes never block other subscribers.
    probeAndPrune(globalFull ? snapshotAll() : snapshotAccount(accountId));
    EmitterSlot evicted = null;
    boolean reserved = false;
    synchronized (lock) {
      List<EmitterSlot> accountSlots = slotsByAccount.getOrDefault(accountId, List.of());
      if (accountSlots.size() >= maxPerAccount && !accountSlots.isEmpty()) {
        // Evict the oldest same-account slot when OS send buffers hide closed tabs on navigation.
        evicted = accountSlots.remove(0);
        evicted.removed().set(true);
        totalEmitters = Math.max(0, totalEmitters - 1);
        if (accountSlots.isEmpty()) {
          slotsByAccount.remove(accountId);
        }
      }
      int currentAccountCount = slotsByAccount.getOrDefault(accountId, List.of()).size();
      if (totalEmitters < maxGlobal && currentAccountCount < maxPerAccount) {
        slotsByAccount.computeIfAbsent(accountId, ignored -> new ArrayList<>()).add(slot);
        totalEmitters += 1;
        reserved = true;
      }
    }
    if (evicted != null) {
      closeEvicted(evicted.emitter());
    }
    return reserved;
  }

  private static void closeEvicted(SseEmitter emitter) {
    try {
      emitter.send(SseEmitter.event()
          .name(NotificationStreamEvent.TYPE_EVICTED)
          .data(NotificationStreamEvent.evicted(), MediaType.APPLICATION_JSON));
      completeSafely(emitter);
    } catch (IOException sendFailure) {
      completeAfterSendFailure(emitter, sendFailure);
    } catch (IllegalStateException alreadyClosed) {
      // Evicted emitter is already closed or unwritable.
      completeSafely(emitter);
    }
  }

  private void probeAndPrune(List<EmitterSlot> candidates) {
    for (EmitterSlot candidate : candidates) {
      try {
        candidate.emitter().send(SseEmitter.event().comment("keepalive"));
      } catch (IOException sendFailure) {
        remove(candidate);
        completeAfterSendFailure(candidate.emitter(), sendFailure);
      } catch (IllegalStateException alreadyClosed) {
        remove(candidate);
        completeSafely(candidate.emitter());
      }
    }
  }

  /** Pushes a newly persisted notification and authoritative unread count to the recipient. */
  public void publishCreated(
      String accountId, NotificationDetail notification, long unreadCount) {
    if (accountId == null || accountId.isBlank() || notification == null) {
      return;
    }
    sendToAccount(accountId, NotificationStreamEvent.created(notification, Math.max(0L, unreadCount)));
  }

  /** Pushes a read transition and authoritative unread count to the owning account. */
  public void publishRead(String accountId, String notificationId, long unreadCount) {
    if (accountId == null || accountId.isBlank() || notificationId == null
        || notificationId.isBlank()) {
      return;
    }
    sendToAccount(accountId, NotificationStreamEvent.read(notificationId, Math.max(0L, unreadCount)));
  }

  /** Pushes a mark-all-read event to the owning account's open tabs. */
  public void publishReadAll(String accountId) {
    if (accountId == null || accountId.isBlank()) {
      return;
    }
    sendToAccount(accountId, NotificationStreamEvent.readAll());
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

  SseEmitter createEmitter(long emitterTimeoutMs) {
    return new SseEmitter(emitterTimeoutMs);
  }

  private void sendToAccount(String accountId, NotificationStreamEvent event) {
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
