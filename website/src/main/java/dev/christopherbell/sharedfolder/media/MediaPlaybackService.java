package dev.christopherbell.sharedfolder.media;

import dev.christopherbell.account.model.Account;
import dev.christopherbell.sharedfolder.api.SharedFolderMediaProperties;
import dev.christopherbell.sharedfolder.api.SharedFolderProperties;
import dev.christopherbell.sharedfolder.audit.SharedFolderAuditRecorder;
import dev.christopherbell.sharedfolder.media.MediaSourceBoundary.MediaSourceSnapshot;
import dev.christopherbell.sharedfolder.security.SharedFolderAccessService;
import java.io.IOException;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Authorizes, admits, owns, reconciles, and safely schedules shared-folder media work. */
@Service
public class MediaPlaybackService {
  public static final int PROFILE_VERSION = 1;
  private static final int CACHE_PAGE_SIZE = 200;
  private static final int PRIVATE_DELETION_PAGE_SIZE = 100;
  private static final int TERMINAL_CLEANUP_PAGE_SIZE = 100;
  private static final List<MediaJobStatus> CLEANUP_STATUSES = List.of(
      MediaJobStatus.FAILED,
      MediaJobStatus.CANCELED,
      MediaJobStatus.INSUFFICIENT_SPACE,
      MediaJobStatus.TIMED_OUT);

  private final SharedFolderAccessService access;
  private final MediaJobRepository jobs;
  private final SharedFolderAuditRecorder audit;
  private final MediaSourceBoundary sources;
  private final MediaStorage storage;
  private final SharedFolderProperties folderProperties;
  private final SharedFolderMediaProperties properties;
  private final Clock clock;
  private final Supplier<String> ids;
  /**
   * Serializes admission and lifecycle transitions that establish the single published descriptor.
   * The critical section performs only bounded Mongo queries/documents and verified private-root
   * metadata or marker operations; it never waits for the worker or invokes a media process.
   */
  private final Object admissionLock = new Object();

  @Autowired
  public MediaPlaybackService(
      SharedFolderAccessService access,
      MediaJobRepository jobs,
      SharedFolderAuditRecorder audit,
      MediaSourceBoundary sources,
      MediaStorage storage,
      SharedFolderProperties folderProperties,
      SharedFolderMediaProperties properties,
      Clock clock) {
    this(access, jobs, audit, sources, storage, folderProperties, properties, clock,
        () -> UUID.randomUUID().toString());
  }

  MediaPlaybackService(
      SharedFolderAccessService access,
      MediaJobRepository jobs,
      SharedFolderAuditRecorder audit,
      MediaSourceBoundary sources,
      MediaStorage storage,
      SharedFolderProperties folderProperties,
      SharedFolderMediaProperties properties,
      Clock clock,
      Supplier<String> ids) {
    this.access = access;
    this.jobs = jobs;
    this.audit = audit;
    this.sources = sources;
    this.storage = storage;
    this.folderProperties = folderProperties;
    this.properties = properties;
    this.clock = clock;
    this.ids = ids;
  }

  /** Validates a direct browser probe without claiming extension-derived codec compatibility. */
  public MediaPlaybackDescriptor playback(String path) {
    Account account = access.requireRead();
    MediaSourceSnapshot source = sources.resolve(path);
    audit.recordFor(account, "MEDIA_DIRECT_PROBE", path, source.size(), "accepted", null);
    return MediaPlaybackDescriptor.directProbe();
  }

  /** Creates one fixed-profile worker job, reuses active work, or returns a shared ready cache. */
  public MediaPlaybackDescriptor requestFallback(String path, MediaOutputProfile profile) {
    String safePath = path == null ? "invalid-path" : path;
    try {
      Account account = access.requireRead();
      if (profile == null) {
        throw badRequest("A fixed media output profile is required");
      }
      MediaSourceSnapshot source = sources.resolve(path);
      String cacheKey = MediaCacheKeys.forSource(source, profile, PROFILE_VERSION);
      synchronized (admissionLock) {
        var cacheHit = readyCache(cacheKey);
        if (cacheHit.isPresent()) {
          MediaJob ready = cacheHit.orElseThrow();
          ready.setLastAccessedAt(clock.instant());
          ready.setUpdatedAt(clock.instant());
          jobs.save(ready);
          audit.recordFor(account, "MEDIA_CACHE_HIT", path, source.size(), "accepted", null);
          return MediaPlaybackDescriptor.from(ready);
        }
        var activeJob = jobs.findFirstByCacheKeyAndStatusInOrderByCreatedAtAsc(
            cacheKey, MediaJobStatus.active());
        if (activeJob.isPresent()) {
          return activeJob
              .filter(job -> Objects.equals(job.getOwnerId(), account.getId()))
              .map(MediaPlaybackDescriptor::from)
              .orElseThrow(() -> new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                  "This media is already being prepared. Try again shortly."));
        }

        requireCapacity(account.getId());
        long reservedBeforeAdmission = activeReservations();
        long reservation = properties.maxOutput().toBytes();
        evictCache(reservedBeforeAdmission, reservation, Set.of());
        requireDiskReserve(reservedBeforeAdmission, reservation);
        Instant now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        MediaJob job = new MediaJob();
        job.setId(ids.get());
        job.setOwnerId(account.getId());
        job.setSourcePath(source.relativePath());
        job.setSourceSize(source.size());
        job.setSourceModifiedAt(source.modifiedAt());
        job.setProfile(profile);
        job.setProfileVersion(PROFILE_VERSION);
        job.setCacheKey(cacheKey);
        job.setActiveCacheKey(cacheKey);
        job.setStatus(MediaJobStatus.QUEUED);
        job.setReservedBytes(reservation);
        job.setDeadline(now.plus(properties.jobTimeout()));
        job.setCreatedAt(now);
        job.setUpdatedAt(now);
        job.setLastAccessedAt(now);
        try {
          jobs.save(job);
        } catch (DuplicateKeyException duplicate) {
          MediaJob winner = jobs.findFirstByCacheKeyAndStatusInOrderByCreatedAtAsc(
              cacheKey, MediaJobStatus.active()).orElseThrow(() -> duplicate);
          if (Objects.equals(winner.getOwnerId(), account.getId())) {
            return MediaPlaybackDescriptor.from(winner);
          }
          throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
              "This media is already being prepared. Try again shortly.");
        }
        publishIfIdleLocked(job, source);
        audit.recordFor(account, "MEDIA_QUEUED", path, source.size(), "accepted", null);
        return MediaPlaybackDescriptor.from(job);
      }
    } catch (RuntimeException failure) {
      audit.recordFailureOnce("MEDIA_QUEUE_REJECTED", safePath, failure);
      throw failure;
    }
  }

  public MediaPlaybackDescriptor job(String id) {
    Account account = access.requireRead();
    return MediaPlaybackDescriptor.from(refreshWorkerState(visible(id, account.getId())));
  }

  public MediaPlaybackDescriptor cancel(String id) {
    Account account = access.requireRead();
    synchronized (admissionLock) {
      MediaJob job = owned(id, account.getId());
      if (!job.getStatus().terminal()) {
        try {
          storage.requestCancellation(job);
        } catch (IOException failure) {
          throw unavailable(failure);
        }
        Instant now = clock.instant();
        Instant cleanupAfter = now.plus(properties.cleanupDelay(MediaJobStatus.CANCELED));
        if (jobs.cancelActive(id, account.getId(), now, cleanupAfter) != 1) {
          job = owned(id, account.getId());
        } else {
          job.setStatus(MediaJobStatus.CANCELED);
          job.setActiveCacheKey(null);
          job.setDescriptorPublished(false);
          job.setUpdatedAt(now);
          applyTerminalRetention(job, MediaJobStatus.CANCELED, now);
          audit.recordFor(account, "MEDIA_CANCELED", job.getSourcePath(), job.getOutputBytes(),
              "accepted", null);
          publishNextIfIdleLocked();
        }
      }
      return MediaPlaybackDescriptor.from(job);
    }
  }

  /** Cancels and removes private worker metadata owned by a deleted account. */
  public void deleteOwnedPrivateState(String ownerId) {
    if (ownerId == null || ownerId.isBlank()) {
      throw unavailable();
    }
    while (true) {
      var page = jobs.findByOwnerIdOrderByIdAsc(
          ownerId, PageRequest.of(0, PRIVATE_DELETION_PAGE_SIZE));
      for (var job : page) {
        try {
          if (!job.getStatus().terminal()) {
            if (job.isDescriptorPublished()) {
              storage.requestCancellation(job);
              awaitWorkerTerminal(job);
            }
            Instant now = clock.instant();
            jobs.cancelActive(job.getId(), ownerId, now,
                now.plus(properties.cleanupDelay(MediaJobStatus.CANCELED)));
          }
          storage.deleteJobArtifacts(job);
          jobs.deleteById(job.getId());
        } catch (IOException | RuntimeException failure) {
          throw unavailable(failure);
        }
      }
      if (!page.hasNext()) {
        return;
      }
    }
  }

  private void awaitWorkerTerminal(MediaJob job) throws IOException {
    long timeoutNanos = properties.progressiveIdleTimeout().toNanos();
    long started = System.nanoTime();
    while (System.nanoTime() - started < timeoutNanos) {
      var status = storage.readStatus(job, properties.maxOutput().toBytes());
      if (status.filter(worker -> worker.status().terminal()).isPresent()) {
        return;
      }
      try {
        Thread.sleep(Math.max(1L, properties.progressivePollInterval().toMillis()));
      } catch (InterruptedException interrupted) {
        Thread.currentThread().interrupt();
        throw new IOException("Interrupted while waiting for media worker cancellation.", interrupted);
      }
    }
    throw new IOException("Timed out waiting for media worker cancellation.");
  }

  public MediaJob requireVisibleJob(String id) {
    Account account = access.requireRead();
    return refreshWorkerState(visible(id, account.getId()));
  }

  /** Reconciles one already-authorized job from a strict status document and actual output size. */
  MediaJob refreshWorkerState(MediaJob job) {
    synchronized (admissionLock) {
      return refreshWorkerStateLocked(job);
    }
  }

  private MediaJob refreshWorkerStateLocked(MediaJob job) {
    Instant now = clock.instant();
    if (job.getStatus() == MediaJobStatus.READY) {
      requireCurrentReadySource(job);
      return job;
    }
    if (!job.getStatus().terminal() && !job.getDeadline().isAfter(now)) {
      terminal(job, MediaJobStatus.TIMED_OUT, "timeout", now);
      audit.recordSystem("MEDIA_TIMED_OUT", job.getSourcePath(), job.getOutputBytes(),
          "rejected", "timeout");
      publishNextIfIdleLocked();
      return job;
    }
    var status = readWorkerStatus(job);
    if (status.isEmpty() || status.get().status() == job.getStatus()
        || !validTransition(job.getStatus(), status.get().status())
        || (MediaJobStatus.processing().contains(status.get().status())
            && !job.isDescriptorPublished())
        || status.get().status() == MediaJobStatus.READY
            && !readyMatchesOrRejectOversized(job, status.get().outputBytes())) {
      return job;
    }
    job.setStatus(status.get().status());
    job.setOutputBytes(status.get().outputBytes());
    job.setFailureCategory(status.get().failureCategory());
    job.setUpdatedAt(now);
    if (job.getStatus().terminal()) {
      job.setActiveCacheKey(null);
      job.setDescriptorPublished(false);
      if (job.getStatus() == MediaJobStatus.READY) {
        job.setLastAccessedAt(now);
        job.setCleanupAfter(null);
        job.setDeleteAt(null);
      } else {
        applyTerminalRetention(job, job.getStatus(), now);
      }
    }
    jobs.save(job);
    String action = switch (job.getStatus()) {
      case INSPECTING -> "MEDIA_INSPECTING";
      case TRANSCODING -> "MEDIA_TRANSCODING";
      case BUFFERING -> "MEDIA_BUFFERING";
      case READY -> "MEDIA_READY";
      case CANCELED -> "MEDIA_CANCELED";
      case INSUFFICIENT_SPACE -> "MEDIA_SPACE_REJECTED";
      case TIMED_OUT -> "MEDIA_TIMED_OUT";
      case FAILED -> "MEDIA_FAILED";
      case QUEUED -> "MEDIA_QUEUED";
    };
    audit.recordSystem(action, job.getSourcePath(), job.getOutputBytes(),
        job.getStatus() == MediaJobStatus.READY ? "accepted" : "progress",
        job.getFailureCategory());
    if (job.getStatus().terminal()) {
      if (job.getStatus() == MediaJobStatus.READY) {
        evictCache(activeReservations(), 0, Set.of(job.getCacheKey()));
      }
      publishNextIfIdleLocked();
    }
    return job;
  }

  /** Restart-safe scheduler publishes at most one queued descriptor at a time. */
  @Scheduled(fixedDelayString = "${app.shared-folder.media.admission-poll:PT5S}")
  public void promoteQueuedJob() {
    if (!storage.isEnabled()) {
      return;
    }
    synchronized (admissionLock) {
      var published = publishedActiveJob();
      if (published.isEmpty()) {
        publishNextIfIdleLocked();
        return;
      }
      MediaJob refreshed = refreshWorkerStateLocked(published.orElseThrow());
      if (refreshed.getStatus().terminal()) {
        return;
      }
      try {
        MediaSourceSnapshot source = requireCurrentSourceRevision(refreshed);
        storage.writeDescriptor(descriptor(refreshed, source));
      } catch (ResponseStatusException failure) {
        if (failure.getStatusCode() != HttpStatus.NOT_FOUND) {
          throw failure;
        }
        rejectChangedSource(refreshed);
        publishNextIfIdleLocked();
      } catch (MediaStorage.MediaDescriptorProtocolException failure) {
        rejectProtocolFailure(refreshed, "descriptor_invalid");
        publishNextIfIdleLocked();
      } catch (IOException failure) {
        terminal(refreshed, MediaJobStatus.FAILED, "storage_unavailable", clock.instant());
        audit.recordSystemFailure("MEDIA_PUBLISH_FAILED", refreshed.getSourcePath(), null,
            unavailable(failure));
        publishNextIfIdleLocked();
      }
    }
  }

  /** Evicts only unleased READY derivatives until cache and reserve bounds are satisfied. */
  public void evictReadyCache() {
    synchronized (admissionLock) {
      evictCache(activeReservations(), 0, Set.of());
    }
  }

  /** Reconciles the published worker descriptor without waiting for worker progress. */
  public void reconcileWorkerStatuses() {
    promoteQueuedJob();
  }

  private void publishNextIfIdleLocked() {
    if (publishedActiveJob().isPresent()) {
      return;
    }
    while (true) {
      var queued = jobs.findFirstByStatusAndDescriptorPublishedFalseOrderByCreatedAtAsc(
          MediaJobStatus.QUEUED);
      if (queued.isEmpty()) {
        return;
      }
      MediaJob next = queued.orElseThrow();
      try {
        MediaSourceSnapshot source = requireCurrentSourceRevision(next);
        publish(next, source);
        return;
      } catch (ResponseStatusException failure) {
        if (failure.getStatusCode() != HttpStatus.NOT_FOUND) {
          throw failure;
        }
        rejectChangedSource(next);
      } catch (MediaStorage.MediaDescriptorProtocolException failure) {
        rejectProtocolFailure(next, "descriptor_invalid");
      } catch (IOException failure) {
        terminal(next, MediaJobStatus.FAILED, "storage_unavailable", clock.instant());
        audit.recordSystemFailure("MEDIA_PUBLISH_FAILED", next.getSourcePath(), null,
            unavailable(failure));
      }
    }
  }

  private void publishIfIdleLocked(MediaJob job, MediaSourceSnapshot source) {
    if (publishedActiveJob().isEmpty()) {
      try {
        publish(job, source);
      } catch (MediaStorage.MediaDescriptorProtocolException failure) {
        rejectProtocolFailure(job, "descriptor_invalid");
        throw unavailable(failure);
      } catch (IOException failure) {
        terminal(job, MediaJobStatus.FAILED, "storage_unavailable", clock.instant());
        throw unavailable(failure);
      }
    }
  }

  private void publish(MediaJob job, MediaSourceSnapshot source) throws IOException {
    job.setDescriptorPublished(true);
    job.setUpdatedAt(clock.instant());
    jobs.save(job);
    storage.writeDescriptor(descriptor(job, source));
  }

  private Optional<MediaJob> publishedActiveJob() {
    return jobs.findFirstByDescriptorPublishedTrueAndStatusInOrderByCreatedAtAsc(
        MediaJobStatus.active());
  }

  private MediaSourceSnapshot requireCurrentSourceRevision(MediaJob job) {
    MediaSourceSnapshot source = sources.resolve(job.getSourcePath());
    String currentKey = MediaCacheKeys.forSource(
        source, job.getProfile(), job.getProfileVersion());
    if (!currentKey.equals(job.getCacheKey())) {
      throw notFound();
    }
    return source;
  }

  private void requireCurrentReadySource(MediaJob job) {
    requireCurrentSourceRevision(job);
    if (!readyMatchesOrRejectOversized(job, job.getOutputBytes())
        && job.getStatus() != MediaJobStatus.FAILED) {
      throw unavailable();
    }
  }

  /**
   * The newest READY derivative for cacheKey whose stored output still matches, or empty. Checking
   * the match also rejects an oversized derivative, so it is never served again.
   */
  private Optional<MediaJob> readyCache(String cacheKey) {
    return jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(cacheKey, MediaJobStatus.READY)
        .filter(ready -> readyMatchesOrRejectOversized(ready, ready.getOutputBytes()));
  }

  private Optional<MediaStorage.MediaWorkerStatus> readWorkerStatus(MediaJob job) {
    try {
      return storage.readStatus(job, properties.maxOutput().toBytes());
    } catch (MediaStorage.MediaOutputLimitException failure) {
      rejectProtocolFailure(job, "output_limit");
      publishNextIfIdleLocked();
      return Optional.empty();
    } catch (MediaStorage.MediaWorkerProtocolException failure) {
      rejectProtocolFailure(job, "invalid_worker_status");
      publishNextIfIdleLocked();
      return Optional.empty();
    } catch (IOException failure) {
      throw unavailable(failure);
    }
  }

  private boolean readyMatchesOrRejectOversized(MediaJob job, long expectedBytes) {
    try {
      return storage.readyMatches(job, expectedBytes, properties.maxOutput().toBytes());
    } catch (MediaStorage.MediaOutputLimitException failure) {
      boolean wasActive = MediaJobStatus.active().contains(job.getStatus());
      terminal(job, MediaJobStatus.FAILED, "output_limit", clock.instant());
      audit.recordSystem("MEDIA_FAILED", job.getSourcePath(), job.getOutputBytes(),
          "rejected", "output_limit");
      if (wasActive) {
        publishNextIfIdleLocked();
      }
      return false;
    } catch (IOException failure) {
      throw unavailable(failure);
    }
  }

  private void rejectChangedSource(MediaJob job) {
    terminal(job, MediaJobStatus.FAILED, "source_changed", clock.instant());
    audit.recordSystem("MEDIA_FAILED", job.getSourcePath(), job.getOutputBytes(),
        "rejected", "source_changed");
  }

  private void rejectProtocolFailure(MediaJob job, String failureCategory) {
    terminal(job, MediaJobStatus.FAILED, failureCategory, clock.instant());
    audit.recordSystem("MEDIA_FAILED", job.getSourcePath(), job.getOutputBytes(),
        "rejected", failureCategory);
  }

  private void requireCapacity(String ownerId) {
    if (jobs.countByStatusIn(MediaJobStatus.active()) >= properties.queueCapacity()
        || jobs.countByOwnerIdAndStatusIn(ownerId, MediaJobStatus.active())
            >= properties.perAccountQueueCapacity()) {
      throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
          "The media queue is full. Try again later.");
    }
  }

  private long activeReservations() {
    try {
      long total = 0;
      for (MediaJob active : jobs.findByStatusIn(MediaJobStatus.active())) {
        total = Math.addExact(total, active.getReservedBytes());
      }
      return total;
    } catch (ArithmeticException exception) {
      throw insufficientStorage(exception);
    }
  }

  private void requireDiskReserve(long activeReservations, long newReservation) {
    try {
      long required = Math.addExact(folderProperties.minimumFreeSpace().toBytes(),
          Math.addExact(activeReservations, newReservation));
      if (storage.usableSpace() < required) {
        throw insufficientStorage();
      }
    } catch (ArithmeticException exception) {
      throw insufficientStorage(exception);
    } catch (IOException failure) {
      throw unavailable(failure);
    }
  }

  /** Evicts oldest completed caches by persisted access time before reserve admission. */
  private void evictCache(
      long activeReservations, long newReservation, Set<String> additionallyProtected) {
    try {
      Set<String> protectedKeys = new HashSet<>(additionallyProtected);
      jobs.findByStatusIn(MediaJobStatus.active()).stream().map(MediaJob::getCacheKey)
          .filter(Objects::nonNull).forEach(protectedKeys::add);
      long total = cacheBytes();
      long requiredFree = Math.addExact(folderProperties.minimumFreeSpace().toBytes(),
          Math.addExact(activeReservations, newReservation));
      int page = 0;
      boolean more;
      do {
        var slice = jobs.findByStatusOrderByLastAccessedAtAscIdAsc(
            MediaJobStatus.READY, PageRequest.of(page, CACHE_PAGE_SIZE));
        boolean deleted = false;
        for (MediaJob candidate : slice.getContent()) {
          var length = storage.readyLength(candidate, Long.MAX_VALUE);
          if (length.isEmpty() || protectedKeys.contains(candidate.getCacheKey())
              || storage.isBeingRead(candidate.getCacheKey())) {
            continue;
          }
          if (total <= folderProperties.transcodeCacheLimit().toBytes()
              && storage.usableSpace() >= requiredFree) {
            return;
          }
          if (storage.deleteReady(candidate)) {
            total = Math.max(0, total - length.getAsLong());
            deleted = true;
          }
        }
        more = slice.hasNext();
        if (!deleted) {
          page++;
        }
      } while (more);
    } catch (ArithmeticException failure) {
      throw insufficientStorage(failure);
    } catch (IOException failure) {
      throw unavailable(failure);
    }
  }

  private long cacheBytes() throws IOException {
    long total = 0;
    int page = 0;
    boolean more;
    do {
      var slice = jobs.findByStatusOrderByLastAccessedAtAscIdAsc(
          MediaJobStatus.READY, PageRequest.of(page++, CACHE_PAGE_SIZE));
      for (MediaJob ready : slice.getContent()) {
        long readyBytes = storage.readyLength(ready, Long.MAX_VALUE).orElse(0);
        if (readyBytes > 0) {
          total = Math.addExact(total, readyBytes);
        }
      }
      more = slice.hasNext();
    } while (more);
    return total;
  }

  /** Deletes a bounded due page, then redacts identity and arms diagnostic TTL. */
  public int cleanupTerminalJobs() {
    Instant now = clock.instant();
    var due = jobs
        .findByStatusInAndCleanupAfterLessThanEqualAndArtifactsCleanedFalseOrderByCleanupAfterAscIdAsc(
            CLEANUP_STATUSES, now, PageRequest.of(0, TERMINAL_CLEANUP_PAGE_SIZE));
    int cleaned = 0;
    for (MediaJob job : due.getContent()) {
      if (!CLEANUP_STATUSES.contains(job.getStatus()) || job.isArtifactsCleaned()
          || job.getCleanupAfter() == null || job.getCleanupAfter().isAfter(now)) {
        continue;
      }
      try {
        storage.deleteJobArtifacts(job);
        redactCleanedJob(job, now);
        jobs.save(job);
        cleaned++;
      } catch (IOException | RuntimeException failure) {
        try {
          audit.recordSystem(
              "MEDIA_CLEANUP_DEFERRED", job.getId(), job.getOutputBytes(),
              "rejected", "artifact_cleanup");
        } catch (RuntimeException ignored) {
          // Retention remains retryable even when its best-effort audit also degrades.
        }
      }
    }
    return cleaned;
  }

  private void redactCleanedJob(MediaJob job, Instant now) {
    job.setOwnerId(null);
    job.setSourcePath(null);
    job.setSourceSize(0);
    job.setSourceModifiedAt(null);
    job.setCacheKey(null);
    job.setActiveCacheKey(null);
    job.setReservedBytes(0);
    job.setDescriptorPublished(false);
    job.setDeadline(null);
    job.setCleanupAfter(null);
    job.setArtifactsCleaned(true);
    job.setDeleteAt(now.plus(properties.diagnosticRetention()));
    job.setUpdatedAt(now);
  }

  private void terminal(
      MediaJob job, MediaJobStatus status, String failureCategory, Instant now) {
    job.setStatus(status);
    job.setFailureCategory(failureCategory);
    job.setActiveCacheKey(null);
    job.setDescriptorPublished(false);
    job.setUpdatedAt(now);
    applyTerminalRetention(job, status, now);
    jobs.save(job);
  }

  private void applyTerminalRetention(MediaJob job, MediaJobStatus status, Instant now) {
    if (!CLEANUP_STATUSES.contains(status)) {
      return;
    }
    if (job.getCleanupAfter() == null) {
      job.setCleanupAfter(now.plus(properties.cleanupDelay(status)));
    }
    job.setArtifactsCleaned(false);
    job.setDeleteAt(null);
  }

  private boolean validTransition(MediaJobStatus from, MediaJobStatus to) {
    if (from.terminal()) {
      return false;
    }
    return switch (from) {
      case QUEUED -> to != MediaJobStatus.QUEUED;
      case INSPECTING -> to != MediaJobStatus.QUEUED && to != MediaJobStatus.INSPECTING;
      case TRANSCODING -> to == MediaJobStatus.BUFFERING || to.terminal();
      case BUFFERING -> to.terminal();
      default -> false;
    };
  }

  private MediaJob visible(String id, String accountId) {
    if (id == null || id.isBlank()) {
      throw notFound();
    }
    return jobs.findById(id)
        .filter(job -> accountId.equals(job.getOwnerId()) || job.getStatus() == MediaJobStatus.READY)
        .orElseThrow(this::notFound);
  }

  private MediaJob owned(String id, String ownerId) {
    if (id == null || id.isBlank()) {
      throw notFound();
    }
    return jobs.findById(id).filter(job -> ownerId.equals(job.getOwnerId()))
        .orElseThrow(this::notFound);
  }

  private MediaWorkerJobDescriptor descriptor(MediaJob job, MediaSourceSnapshot source)
      throws IOException {
    return new MediaWorkerJobDescriptor(
        1, job.getId(), job.getCacheKey(), source.absolutePath(), storage.partialPath(job),
        storage.readyPath(job), storage.statusPath(job), storage.cancellationPath(job),
        source.size(), source.modifiedAt(), job.getProfile(), job.getDeadline(),
        properties.maxOutput().toBytes(), properties.initialBuffer().toBytes());
  }

  private ResponseStatusException badRequest(String message) {
    return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
  }

  private ResponseStatusException notFound() {
    return new ResponseStatusException(HttpStatus.NOT_FOUND, "Media job was not found");
  }

  private ResponseStatusException unavailable() {
    return unavailable(null);
  }

  private ResponseStatusException unavailable(Throwable cause) {
    return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
        "Media conversion is temporarily unavailable", cause);
  }

  private ResponseStatusException insufficientStorage() {
    return insufficientStorage(null);
  }

  private ResponseStatusException insufficientStorage(Throwable cause) {
    return new ResponseStatusException(HttpStatus.INSUFFICIENT_STORAGE,
        "Media conversion is paused to preserve disk space.", cause);
  }
}
