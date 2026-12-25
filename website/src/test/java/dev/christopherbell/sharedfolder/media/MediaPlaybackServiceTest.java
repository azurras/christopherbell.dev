package dev.christopherbell.sharedfolder.media;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.account.model.Account;
import dev.christopherbell.sharedfolder.api.SharedFolderMediaProperties;
import dev.christopherbell.sharedfolder.api.SharedFolderProperties;
import dev.christopherbell.sharedfolder.audit.SharedFolderAuditRecorder;
import dev.christopherbell.sharedfolder.media.MediaSourceBoundary.MediaSourceSnapshot;
import dev.christopherbell.sharedfolder.security.SharedFolderAccessService;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;
import org.springframework.data.domain.SliceImpl;
import org.springframework.util.unit.DataSize;
import org.springframework.web.server.ResponseStatusException;

class MediaPlaybackServiceTest {
  private static final Instant NOW = Instant.parse("2026-07-21T12:00:00Z");

  @TempDir Path temp;
  private SharedFolderAccessService access;
  private MediaJobRepository jobs;
  private SharedFolderAuditRecorder audit;
  private MediaSourceBoundary sources;
  private MediaStorage storage;
  private MediaPlaybackService media;
  private Account account;
  private SharedFolderProperties folderProperties;
  private SharedFolderMediaProperties mediaProperties;

  @BeforeEach
  void setUp() throws Exception {
    Path shared = Files.createDirectory(temp.resolve("shared"));
    Path system = Files.createDirectory(temp.resolve("system"));
    folderProperties = new SharedFolderProperties(
        shared, system, DataSize.ofGigabytes(10), DataSize.ofMegabytes(8),
        DataSize.ofBytes(100), DataSize.ofGigabytes(250), Duration.ofDays(30),
        Duration.ofDays(180), true);
    mediaProperties = new SharedFolderMediaProperties(
        4, 2, Duration.ofMinutes(30), Duration.ofMillis(10), Duration.ofSeconds(1),
        DataSize.ofBytes(4), DataSize.ofBytes(100));
    access = mock(SharedFolderAccessService.class);
    jobs = mock(MediaJobRepository.class);
    audit = mock(SharedFolderAuditRecorder.class);
    sources = mock(MediaSourceBoundary.class);
    storage = new MediaStorage(folderProperties);
    storage.initialize();
    account = new Account();
    account.setId("account-1");
    when(access.requireRead()).thenReturn(account);
    when(jobs.countByStatusIn(any())).thenReturn(0L);
    when(jobs.countByOwnerIdAndStatusIn(any(), any())).thenReturn(0L);
    when(jobs.findByStatusIn(any())).thenReturn(List.of());
    when(jobs.findByStatusOrderByLastAccessedAtAscIdAsc(any(), any()))
        .thenReturn(new SliceImpl<>(List.of()));
    when(jobs.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
    media = new MediaPlaybackService(
        access, jobs, audit, sources, storage, folderProperties, mediaProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "job-1");
  }

  @Test
  void accountDeletionWaitsForWorkerCancellationBeforeRemovingPrivateArtifacts() throws Exception {
    var job = job("owned-job", "cache-key", MediaJobStatus.TRANSCODING);
    job.setOwnerId("account-1");
    job.setDescriptorPublished(true);
    when(jobs.findByOwnerIdOrderByIdAsc(
        "account-1", org.springframework.data.domain.PageRequest.of(0, 100)))
        .thenReturn(new SliceImpl<>(List.of(job)));
    when(jobs.cancelActive(
        "owned-job", "account-1", NOW, NOW.plus(Duration.ofMinutes(15)))).thenReturn(1L);
    var cancellationRequested = new AtomicBoolean();
    var statusReads = new AtomicInteger();
    var artifactsDeleted = new AtomicBoolean();
    var guardedStorage = new MediaStorage(folderProperties) {
      @Override
      public void requestCancellation(MediaJob current) {
        cancellationRequested.set(true);
      }

      @Override
      public Optional<MediaWorkerStatus> readStatus(MediaJob current, long maxOutputBytes) {
        assertThat(cancellationRequested).isTrue();
        return statusReads.incrementAndGet() < 2
            ? Optional.empty()
            : Optional.of(new MediaWorkerStatus(MediaJobStatus.CANCELED, 0, "canceled"));
      }

      @Override
      public void deleteJobArtifacts(MediaJob current) {
        assertThat(statusReads).hasValueGreaterThanOrEqualTo(2);
        artifactsDeleted.set(true);
      }
    };
    var deleting = new MediaPlaybackService(
        access, jobs, audit, sources, guardedStorage, folderProperties, mediaProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "job-1");

    deleting.deleteOwnedPrivateState("account-1");

    verify(jobs).cancelActive(
        "owned-job", "account-1", NOW, NOW.plus(Duration.ofMinutes(15)));
    verify(jobs).deleteById("owned-job");
    assertThat(artifactsDeleted).isTrue();
  }

  @Test
  void terminalCleanupDeletesArtifactsBeforeRedactionAndDiagnosticTtl() throws Exception {
    MediaJob failed = job("failed-job", "private-cache-key", MediaJobStatus.FAILED);
    failed.setActiveCacheKey("private-cache-key");
    failed.setReservedBytes(100);
    failed.setFailureCategory("worker_failed");
    failed.setCleanupAfter(NOW.minusSeconds(1));
    MediaStorage cleanupStorage = mock(MediaStorage.class);
    when(jobs.findByStatusInAndCleanupAfterLessThanEqualAndArtifactsCleanedFalseOrderByCleanupAfterAscIdAsc(
        any(), any(), any())).thenReturn(new SliceImpl<>(List.of(failed)));
    MediaPlaybackService cleanup = new MediaPlaybackService(
        access, jobs, audit, sources, cleanupStorage, folderProperties, mediaProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "unused");

    assertThat(cleanup.cleanupTerminalJobs()).isEqualTo(1);

    verify(cleanupStorage).deleteJobArtifacts(failed);
    assertThat(failed.isArtifactsCleaned()).isTrue();
    assertThat(failed.getDeleteAt()).isEqualTo(NOW.plus(Duration.ofDays(7)));
    assertThat(failed.getOwnerId()).isNull();
    assertThat(failed.getSourcePath()).isNull();
    assertThat(failed.getCacheKey()).isNull();
    assertThat(failed.getActiveCacheKey()).isNull();
    assertThat(failed.getReservedBytes()).isZero();
    assertThat(failed.getFailureCategory()).isEqualTo("worker_failed");
  }

  @Test
  void terminalCleanupFailureRetainsRetryableIdentityAndNeverArmsTtl() throws Exception {
    MediaJob failed = job("failed-job", "private-cache-key", MediaJobStatus.FAILED);
    failed.setReservedBytes(100);
    failed.setCleanupAfter(NOW.minusSeconds(1));
    MediaStorage cleanupStorage = mock(MediaStorage.class);
    doThrow(new IOException("locked")).when(cleanupStorage).deleteJobArtifacts(failed);
    when(jobs.findByStatusInAndCleanupAfterLessThanEqualAndArtifactsCleanedFalseOrderByCleanupAfterAscIdAsc(
        any(), any(), any())).thenReturn(new SliceImpl<>(List.of(failed)));
    MediaPlaybackService cleanup = new MediaPlaybackService(
        access, jobs, audit, sources, cleanupStorage, folderProperties, mediaProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "unused");

    assertThat(cleanup.cleanupTerminalJobs()).isZero();

    assertThat(failed.isArtifactsCleaned()).isFalse();
    assertThat(failed.getDeleteAt()).isNull();
    assertThat(failed.getOwnerId()).isEqualTo("account-1");
    assertThat(failed.getSourcePath()).isEqualTo("video/source.mkv");
    assertThat(failed.getReservedBytes()).isEqualTo(100);
  }

  @Test
  void accountDeletionPreservesPrivateArtifactsWhenWorkerDoesNotAcknowledgeCancellation()
      throws Exception {
    var job = job("owned-job", "cache-key", MediaJobStatus.TRANSCODING);
    job.setOwnerId("account-1");
    job.setDescriptorPublished(true);
    when(jobs.findByOwnerIdOrderByIdAsc(
        "account-1", org.springframework.data.domain.PageRequest.of(0, 100)))
        .thenReturn(new SliceImpl<>(List.of(job)));
    var cancellationRequested = new AtomicBoolean();
    var artifactsDeleted = new AtomicBoolean();
    var guardedStorage = new MediaStorage(folderProperties) {
      @Override
      public void requestCancellation(MediaJob current) {
        cancellationRequested.set(true);
      }

      @Override
      public Optional<MediaWorkerStatus> readStatus(MediaJob current, long maxOutputBytes) {
        assertThat(cancellationRequested).isTrue();
        return Optional.empty();
      }

      @Override
      public void deleteJobArtifacts(MediaJob current) {
        artifactsDeleted.set(true);
      }
    };
    var shortTimeoutProperties = new SharedFolderMediaProperties(
        4, 2, Duration.ofMinutes(30), Duration.ofMillis(1), Duration.ofMillis(10),
        DataSize.ofBytes(4), DataSize.ofBytes(100));
    var deleting = new MediaPlaybackService(
        access, jobs, audit, sources, guardedStorage, folderProperties, shortTimeoutProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "job-1");

    assertThatThrownBy(() -> deleting.deleteOwnedPrivateState("account-1"))
        .isInstanceOf(ResponseStatusException.class)
        .hasMessageContaining("temporarily unavailable")
        .hasRootCauseMessage("Timed out waiting for media worker cancellation.");

    verify(jobs, org.mockito.Mockito.never()).cancelActive(any(), any(), any(), any());
    verify(jobs, org.mockito.Mockito.never()).deleteById(any());
    assertThat(artifactsDeleted).isFalse();
  }

  @Test
  void directPlaybackIsOnlyABrowserProbeAndNeverClaimsCodecEvidence() {
    when(sources.resolve("audio/song.flac"))
        .thenReturn(source("audio/song.flac", 20, NOW.minusSeconds(1)));
    when(sources.resolve("video/source.mkv"))
        .thenReturn(source("video/source.mkv", 30, NOW.minusSeconds(2)));

    assertThat(media.playback("audio/song.flac").mode())
        .isEqualTo(MediaPlaybackMode.DIRECT_PROBE);
    assertThat(media.playback("video/source.mkv").mode())
        .isEqualTo(MediaPlaybackMode.DIRECT_PROBE);
    verify(access, org.mockito.Mockito.times(2)).requireRead();
  }

  @Test
  void maintenanceEvictsOnlyTheLeastRecentlyUsedReadyCacheAboveTheLimit() throws Exception {
    MediaJob old = job("old", "a".repeat(64), MediaJobStatus.READY);
    old.setLastAccessedAt(NOW.minusSeconds(20));
    MediaJob recent = job("recent", "b".repeat(64), MediaJobStatus.READY);
    recent.setLastAccessedAt(NOW.minusSeconds(10));
    storage.writeReadyForTest(old, new byte[4]);
    storage.writeReadyForTest(recent, new byte[4]);
    Path original = Files.writeString(folderProperties.root().resolve("original.mkv"), "keep");
    when(jobs.findByStatusOrderByLastAccessedAtAscIdAsc(
        org.mockito.ArgumentMatchers.eq(MediaJobStatus.READY), any()))
        .thenReturn(new SliceImpl<>(List.of(old, recent)));
    media = mediaWithCacheLimit(DataSize.ofBytes(5));

    media.evictReadyCache();

    assertThat(storage.readyLength(old, Long.MAX_VALUE)).isEmpty();
    assertThat(storage.readyLength(recent, Long.MAX_VALUE)).hasValue(4);
    assertThat(original).exists();
  }

  @Test
  void maintenancePreservesActiveCacheKeysAndReaderLeases() throws Exception {
    MediaJob protectedReady = job("protected-ready", "c".repeat(64), MediaJobStatus.READY);
    MediaJob disposable = job("disposable", "d".repeat(64), MediaJobStatus.READY);
    MediaJob active = job("active", protectedReady.getCacheKey(), MediaJobStatus.TRANSCODING);
    storage.writeReadyForTest(protectedReady, new byte[4]);
    storage.writeReadyForTest(disposable, new byte[4]);
    when(jobs.findByStatusIn(MediaJobStatus.active())).thenReturn(List.of(active));
    when(jobs.findByStatusOrderByLastAccessedAtAscIdAsc(
        org.mockito.ArgumentMatchers.eq(MediaJobStatus.READY), any()))
        .thenReturn(new SliceImpl<>(List.of(protectedReady, disposable)));
    media = mediaWithCacheLimit(DataSize.ofBytes(5));

    try (var lease = storage.acquireReadyLease(protectedReady)) {
      media.evictReadyCache();
    }

    assertThat(storage.readyLength(protectedReady, Long.MAX_VALUE)).hasValue(4);
    assertThat(storage.readyLength(disposable, Long.MAX_VALUE)).isEmpty();
  }

  @Test
  void fallbackCreatesOpaqueFixedProfileDescriptorWithoutArguments() throws Exception {
    MediaSourceSnapshot source = source("video/source.mkv", 30, NOW.minusSeconds(2));
    when(sources.resolve(source.relativePath())).thenReturn(source);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(any(), any()))
        .thenReturn(Optional.empty());

    MediaPlaybackDescriptor result =
        media.requestFallback(source.relativePath(), MediaOutputProfile.VIDEO_MP4);

    assertThat(result.status()).isEqualTo(MediaJobStatus.QUEUED);
    assertThat(result.jobId()).isEqualTo("job-1");
    var captor = org.mockito.ArgumentCaptor.forClass(MediaJob.class);
    verify(jobs, org.mockito.Mockito.times(2)).save(captor.capture());
    MediaJob saved = captor.getValue();
    assertThat(saved.getSourcePath()).isEqualTo("video/source.mkv");
    assertThat(saved.getProfile()).isEqualTo(MediaOutputProfile.VIDEO_MP4);
    assertThat(saved.getDeadline()).isEqualTo(NOW.plus(Duration.ofMinutes(30)));
    String descriptor = storage.readDescriptor("job-1");
    assertThat(descriptor)
        .contains("\"schemaVersion\":1", "\"profile\":\"VIDEO_MP4\"")
        .contains("\"cancellationPath\"")
        .contains(source.absolutePath().toString().replace("\\", "\\\\"))
        .doesNotContain("arguments", "ffmpeg", "ffprobe", "command");
  }

  @Test
  void fallbackUsesMongoStableDeadlinePrecision() {
    Instant preciseNow = Instant.parse("2026-07-21T12:00:00.123456789Z");
    MediaSourceSnapshot source = source("audio/source.m4a", 30, preciseNow.minusSeconds(2));
    when(sources.resolve(source.relativePath())).thenReturn(source);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(any(), any()))
        .thenReturn(Optional.empty());
    media = new MediaPlaybackService(
        access, jobs, audit, sources, storage, folderProperties, mediaProperties,
        Clock.fixed(preciseNow, ZoneOffset.UTC), () -> "job-precise");

    media.requestFallback(source.relativePath(), MediaOutputProfile.AUDIO_M4A);

    var captor = org.mockito.ArgumentCaptor.forClass(MediaJob.class);
    verify(jobs, org.mockito.Mockito.times(2)).save(captor.capture());
    assertThat(captor.getValue().getDeadline().getNano() % 1_000_000).isZero();
  }

  @Test
  void schedulerAcceptsItsOwnUnchangedDescriptor() {
    MediaSourceSnapshot source = source("audio/source.m4a", 30, NOW.minusSeconds(2));
    AtomicReference<MediaJob> published = new AtomicReference<>();
    when(sources.resolve(source.relativePath())).thenReturn(source);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(any(), any()))
        .thenReturn(Optional.empty());
    when(jobs.findFirstByDescriptorPublishedTrueAndStatusInOrderByCreatedAtAsc(
        MediaJobStatus.active())).thenAnswer(ignored -> Optional.ofNullable(published.get()));
    when(jobs.save(any())).thenAnswer(invocation -> {
      MediaJob saved = invocation.getArgument(0);
      if (saved.isDescriptorPublished()) {
        published.set(saved);
      }
      return saved;
    });

    media.requestFallback(source.relativePath(), MediaOutputProfile.AUDIO_M4A);
    media.promoteQueuedJob();

    assertThat(published.get().getStatus()).isEqualTo(MediaJobStatus.QUEUED);
    assertThat(published.get().getFailureCategory()).isNull();
  }

  @Test
  void cacheKeyChangesWithSourceMetadataAndProfileVersion() {
    MediaSourceSnapshot first = source("video/a.mkv", 10, NOW.minusSeconds(5));
    MediaSourceSnapshot changedSize = source("video/a.mkv", 11, NOW.minusSeconds(5));
    MediaSourceSnapshot changedTime = source("video/a.mkv", 10, NOW.minusSeconds(4));

    assertThat(MediaCacheKeys.forSource(first, MediaOutputProfile.VIDEO_MP4, 1))
        .isNotEqualTo(MediaCacheKeys.forSource(changedSize, MediaOutputProfile.VIDEO_MP4, 1))
        .isNotEqualTo(MediaCacheKeys.forSource(changedTime, MediaOutputProfile.VIDEO_MP4, 1));
    assertThat(MediaCacheKeys.forSource(first, MediaOutputProfile.VIDEO_MP4, 1))
        .isNotEqualTo(MediaCacheKeys.forSource(first, MediaOutputProfile.VIDEO_MP4, 2));
  }

  @Test
  void readyCacheIsReusedWithoutConsumingQueueCapacity() throws Exception {
    MediaSourceSnapshot source = source("audio/source.wav", 30, NOW.minusSeconds(2));
    when(sources.resolve(source.relativePath())).thenReturn(source);
    String key = MediaCacheKeys.forSource(source, MediaOutputProfile.AUDIO_M4A, 1);
    MediaJob ready = job("ready-1", key, MediaJobStatus.READY);
    ready.setSourcePath(source.relativePath());
    ready.setSourceSize(source.size());
    ready.setSourceModifiedAt(source.modifiedAt());
    ready.setProfile(MediaOutputProfile.AUDIO_M4A);
    storage.writeReadyForTest(ready, "ready-bytes".getBytes());
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(
        key, MediaJobStatus.READY)).thenReturn(Optional.of(ready));

    MediaPlaybackDescriptor result =
        media.requestFallback(source.relativePath(), MediaOutputProfile.AUDIO_M4A);

    assertThat(result.mode()).isEqualTo(MediaPlaybackMode.READY);
    assertThat(result.jobId()).isEqualTo("ready-1");
    verify(jobs).save(ready);
    assertThat(ready.getLastAccessedAt()).isEqualTo(NOW);
  }

  @Test
  void completedCacheIsVisibleToAnotherAuthorizedReader() throws Exception {
    MediaSourceSnapshot source = source("audio/source.wav", 30, NOW.minusSeconds(2));
    String key = MediaCacheKeys.forSource(source, MediaOutputProfile.AUDIO_M4A, 1);
    MediaJob ready = job("ready-1", key, MediaJobStatus.READY);
    ready.setSourcePath(source.relativePath());
    ready.setSourceSize(source.size());
    ready.setSourceModifiedAt(source.modifiedAt());
    ready.setProfile(MediaOutputProfile.AUDIO_M4A);
    storage.writeReadyForTest(ready, "ready-bytes".getBytes());
    when(sources.resolve(source.relativePath())).thenReturn(source);
    when(jobs.findById("ready-1")).thenReturn(Optional.of(ready));
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(
        key, MediaJobStatus.READY)).thenReturn(Optional.of(ready));

    account.setId("account-2");

    assertThat(media.job("ready-1").status()).isEqualTo(MediaJobStatus.READY);
    assertThat(media.requestFallback(source.relativePath(), MediaOutputProfile.AUDIO_M4A).jobId())
        .isEqualTo("ready-1");
  }

  @Test
  void activeCacheWorkIsReusedOnlyByItsOwner() {
    MediaSourceSnapshot source = source("video/source.mkv", 30, NOW.minusSeconds(2));
    String key = MediaCacheKeys.forSource(source, MediaOutputProfile.VIDEO_MP4, 1);
    MediaJob active = job("job-existing", key, MediaJobStatus.TRANSCODING);
    when(sources.resolve(source.relativePath())).thenReturn(source);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(
        key, MediaJobStatus.READY)).thenReturn(Optional.empty());
    when(jobs.findFirstByCacheKeyAndStatusInOrderByCreatedAtAsc(
        key, MediaJobStatus.active())).thenReturn(Optional.of(active));

    assertThat(media.requestFallback(source.relativePath(), MediaOutputProfile.VIDEO_MP4).jobId())
        .isEqualTo("job-existing");

    account.setId("account-2");
    assertStatus(HttpStatus.TOO_MANY_REQUESTS,
        () -> media.requestFallback(source.relativePath(), MediaOutputProfile.VIDEO_MP4));
  }

  @Test
  void admissionEvictsOldestReadyCacheToCoverAllActiveReservations() throws Exception {
    MediaStorage boundedStorage = mock(MediaStorage.class);
    MediaJob active = job("active", "c".repeat(64), MediaJobStatus.QUEUED);
    active.setReservedBytes(100);
    MediaJob oldest = job("oldest", "d".repeat(64), MediaJobStatus.READY);
    MediaJob newest = job("newest", "e".repeat(64), MediaJobStatus.READY);
    oldest.setLastAccessedAt(NOW.minusSeconds(20));
    newest.setLastAccessedAt(NOW.minusSeconds(10));
    AtomicBoolean oldestDeleted = new AtomicBoolean();
    when(boundedStorage.readyLength(any(), anyLong())).thenAnswer(invocation -> {
      MediaJob candidate = invocation.getArgument(0);
      return oldestDeleted.get() && candidate == oldest
          ? OptionalLong.empty() : OptionalLong.of(10);
    });
    when(boundedStorage.usableSpace()).thenAnswer(
        ignored -> oldestDeleted.get() ? 350L : 250L);
    when(boundedStorage.deleteReady(oldest)).thenAnswer(ignored -> {
      oldestDeleted.set(true);
      return true;
    });
    when(jobs.findByStatusIn(MediaJobStatus.active())).thenReturn(List.of(active));
    when(jobs.findByStatusOrderByLastAccessedAtAscIdAsc(any(), any()))
        .thenReturn(new SliceImpl<>(List.of(oldest, newest)));
    MediaSourceSnapshot source = source("video/new.mkv", 30, NOW.minusSeconds(2));
    when(sources.resolve(source.relativePath())).thenReturn(source);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(any(), any()))
        .thenReturn(Optional.empty());
    MediaPlaybackService bounded = new MediaPlaybackService(
        access, jobs, audit, sources, boundedStorage, folderProperties, mediaProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "job-new");

    assertThat(bounded.requestFallback(source.relativePath(), MediaOutputProfile.VIDEO_MP4).jobId())
        .isEqualTo("job-new");
    verify(boundedStorage).deleteReady(oldest);
    verify(boundedStorage, org.mockito.Mockito.never()).deleteReady(newest);
  }

  @Test
  void onlyOneWorkerDescriptorIsPublishedUntilTheActiveJobFinishes() throws Exception {
    AtomicInteger ids = new AtomicInteger();
    MediaPlaybackService sequential = new MediaPlaybackService(
        access, jobs, audit, sources, storage, folderProperties, mediaProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "job-" + ids.incrementAndGet());
    MediaSourceSnapshot first = source("video/first.mkv", 30, NOW.minusSeconds(2));
    MediaSourceSnapshot second = source("video/second.mkv", 40, NOW.minusSeconds(3));
    when(sources.resolve(first.relativePath())).thenReturn(first);
    when(sources.resolve(second.relativePath())).thenReturn(second);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(any(), any()))
        .thenReturn(Optional.empty());
    sequential.requestFallback(first.relativePath(), MediaOutputProfile.VIDEO_MP4);
    MediaJob published = job("job-1", "published", MediaJobStatus.QUEUED);
    published.setDescriptorPublished(true);
    when(jobs.findFirstByDescriptorPublishedTrueAndStatusInOrderByCreatedAtAsc(
        MediaJobStatus.active())).thenReturn(Optional.of(published));
    sequential.requestFallback(second.relativePath(), MediaOutputProfile.VIDEO_MP4);

    assertThat(storage.readDescriptor("job-1")).contains("\"jobId\":\"job-1\"");
    assertThatThrownBy(() -> storage.readDescriptor("job-2")).isInstanceOf(IOException.class);
  }

  @Test
  void concurrentAdmissionsPublishExactlyOneWorkerDescriptor() throws Exception {
    AtomicInteger ids = new AtomicInteger();
    AtomicReference<MediaJob> published = new AtomicReference<>();
    when(jobs.save(any())).thenAnswer(invocation -> {
      MediaJob saved = invocation.getArgument(0);
      if (saved.isDescriptorPublished() && !saved.getStatus().terminal()) {
        published.set(saved);
      }
      return saved;
    });
    when(jobs.findFirstByDescriptorPublishedTrueAndStatusInOrderByCreatedAtAsc(
        MediaJobStatus.active())).thenAnswer(ignored -> Optional.ofNullable(published.get()));
    MediaPlaybackService concurrent = new MediaPlaybackService(
        access, jobs, audit, sources, storage, folderProperties, mediaProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "job-" + ids.incrementAndGet());
    MediaSourceSnapshot first = source("video/first.mkv", 30, NOW.minusSeconds(2));
    MediaSourceSnapshot second = source("video/second.mkv", 40, NOW.minusSeconds(3));
    when(sources.resolve(first.relativePath())).thenReturn(first);
    when(sources.resolve(second.relativePath())).thenReturn(second);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(any(), any()))
        .thenReturn(Optional.empty());
    CountDownLatch waiting = new CountDownLatch(2);
    CountDownLatch start = new CountDownLatch(1);

    try (var executor = Executors.newFixedThreadPool(2)) {
      var firstAdmission = executor.submit(() -> {
        waiting.countDown();
        start.await();
        return concurrent.requestFallback(first.relativePath(), MediaOutputProfile.VIDEO_MP4);
      });
      var secondAdmission = executor.submit(() -> {
        waiting.countDown();
        start.await();
        return concurrent.requestFallback(second.relativePath(), MediaOutputProfile.VIDEO_MP4);
      });
      assertThat(waiting.await(10, TimeUnit.SECONDS)).isTrue();
      start.countDown();
      firstAdmission.get(10, TimeUnit.SECONDS);
      secondAdmission.get(10, TimeUnit.SECONDS);
    }

    try (var descriptors = Files.list(folderProperties.systemRoot().resolve(MediaStorage.JOBS))) {
      assertThat(descriptors.filter(path -> path.getFileName().toString().endsWith(".json")))
          .hasSize(1);
    }
  }

  @Test
  void cancellationAndAdmissionDoNotOverlapLifecycleDecisions() throws Exception {
    CountDownLatch cancellationEntered = new CountDownLatch(1);
    CountDownLatch admissionInsideLifecycle = new CountDownLatch(1);
    AtomicBoolean overlapped = new AtomicBoolean();
    MediaStorage coordinatedStorage = new MediaStorage(folderProperties) {
      @Override
      public void requestCancellation(MediaJob current) throws IOException {
        cancellationEntered.countDown();
        try {
          overlapped.set(admissionInsideLifecycle.await(500, TimeUnit.MILLISECONDS));
        } catch (InterruptedException exception) {
          Thread.currentThread().interrupt();
          throw new IOException("Cancellation coordination was interrupted", exception);
        }
        super.requestCancellation(current);
      }
    };
    coordinatedStorage.initialize();
    MediaPlaybackService concurrent = new MediaPlaybackService(
        access, jobs, audit, sources, coordinatedStorage, folderProperties, mediaProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "job-2");
    MediaJob first = job("job-1", "b".repeat(64), MediaJobStatus.QUEUED);
    first.setDescriptorPublished(true);
    when(jobs.findById("job-1")).thenReturn(Optional.of(first));
    when(jobs.cancelActive(
        "job-1", "account-1", NOW, NOW.plus(Duration.ofMinutes(15)))).thenReturn(1L);
    MediaSourceSnapshot second = source("video/second.mkv", 40, NOW.minusSeconds(3));
    when(sources.resolve(second.relativePath())).thenReturn(second);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(any(), any()))
        .thenAnswer(ignored -> {
          admissionInsideLifecycle.countDown();
          return Optional.empty();
        });

    try (var executor = Executors.newFixedThreadPool(2)) {
      var cancellation = executor.submit(() -> concurrent.cancel("job-1"));
      assertThat(cancellationEntered.await(10, TimeUnit.SECONDS)).isTrue();
      var admission = executor.submit(() ->
          concurrent.requestFallback(second.relativePath(), MediaOutputProfile.VIDEO_MP4));
      cancellation.get(10, TimeUnit.SECONDS);
      admission.get(10, TimeUnit.SECONDS);
    }

    assertThat(overlapped).isFalse();
  }

  @Test
  void admissionRejectsGlobalAndPerAccountQueueSaturation() {
    MediaSourceSnapshot source = source("video/source.mkv", 30, NOW.minusSeconds(2));
    when(sources.resolve(source.relativePath())).thenReturn(source);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(any(), any()))
        .thenReturn(Optional.empty());
    when(jobs.countByStatusIn(MediaJobStatus.active())).thenReturn(4L);

    assertStatus(HttpStatus.TOO_MANY_REQUESTS,
        () -> media.requestFallback(source.relativePath(), MediaOutputProfile.VIDEO_MP4));

    when(jobs.countByStatusIn(MediaJobStatus.active())).thenReturn(0L);
    when(jobs.countByOwnerIdAndStatusIn("account-1", MediaJobStatus.active())).thenReturn(2L);
    assertStatus(HttpStatus.TOO_MANY_REQUESTS,
        () -> media.requestFallback(source.relativePath(), MediaOutputProfile.VIDEO_MP4));
  }

  @Test
  void admissionRejectsInsufficientFreeSpaceBeforePersistingAJob() throws Exception {
    MediaSourceSnapshot source = source("video/source.mkv", 30, NOW.minusSeconds(2));
    when(sources.resolve(source.relativePath())).thenReturn(source);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(any(), any()))
        .thenReturn(Optional.empty());
    storage.setUsableSpaceForTest(99);

    assertStatus(HttpStatus.INSUFFICIENT_STORAGE,
        () -> media.requestFallback(source.relativePath(), MediaOutputProfile.VIDEO_MP4));
    verify(jobs, org.mockito.Mockito.never()).save(any());
  }

  @Test
  void ownerCanCancelQueuedJobAndOtherAccountCannotObserveIt() {
    MediaJob queued = job("job-1", "cache-1", MediaJobStatus.QUEUED);
    when(jobs.findById("job-1")).thenReturn(Optional.of(queued));
    when(jobs.cancelActive(
        "job-1", "account-1", NOW, NOW.plus(Duration.ofMinutes(15)))).thenReturn(1L);

    assertThat(media.cancel("job-1").status()).isEqualTo(MediaJobStatus.CANCELED);

    account.setId("account-2");
    assertStatus(HttpStatus.NOT_FOUND, () -> media.job("job-1"));
  }

  @Test
  void workerStatusIsValidatedAndReflectedInOwnedPolling() throws Exception {
    MediaJob queued = job("job-1", "a".repeat(64), MediaJobStatus.QUEUED);
    queued.setDescriptorPublished(true);
    when(jobs.findById("job-1")).thenReturn(Optional.of(queued));
    storage.writeStatusForTest(queued, MediaJobStatus.BUFFERING, 4, null);

    MediaPlaybackDescriptor response = media.job("job-1");

    assertThat(response.status()).isEqualTo(MediaJobStatus.BUFFERING);
    assertThat(queued.getOutputBytes()).isEqualTo(4);
    verify(jobs, atLeastOnce()).save(queued);
  }

  @Test
  void workerReadyPublishBecomesReusableCacheState() throws Exception {
    MediaSourceSnapshot source = source("video/source.mkv", 30, NOW.minusSeconds(2));
    String cacheKey = MediaCacheKeys.forSource(source, MediaOutputProfile.VIDEO_MP4, 1);
    MediaJob queued = job("job-1", cacheKey, MediaJobStatus.QUEUED);
    when(jobs.findById("job-1")).thenReturn(Optional.of(queued));
    storage.writeReadyForTest(queued, "ready".getBytes());
    storage.writeStatusForTest(queued, MediaJobStatus.READY, 5, null);

    assertThat(media.job("job-1").status()).isEqualTo(MediaJobStatus.READY);

    when(sources.resolve(source.relativePath())).thenReturn(source);
    when(jobs.findFirstByCacheKeyAndStatusOrderByUpdatedAtDesc(
        queued.getCacheKey(), MediaJobStatus.READY)).thenReturn(Optional.of(queued));
    assertThat(media.requestFallback(source.relativePath(), queued.getProfile()).mode())
        .isEqualTo(MediaPlaybackMode.READY);
  }

  @Test
  void workerReadyClaimIsIgnoredWhenActualOutputExceedsTheLimit() throws Exception {
    MediaJob queued = job("job-1", "f".repeat(64), MediaJobStatus.QUEUED);
    queued.setDescriptorPublished(true);
    when(jobs.findById("job-1")).thenReturn(Optional.of(queued));
    storage.writeReadyForTest(queued, new byte[101]);
    storage.writeStatusForTest(queued, MediaJobStatus.READY, 100, null);

    assertThat(media.job("job-1").status()).isEqualTo(MediaJobStatus.FAILED);
    assertThat(queued.getFailureCategory()).isEqualTo("output_limit");
  }

  @Test
  void readyTransitionPublishesTheNextQueuedWorkerDescriptor() throws Exception {
    MediaJob first = job("job-1", "1".repeat(64), MediaJobStatus.BUFFERING);
    first.setDescriptorPublished(true);
    MediaJob second = job("job-2", "2".repeat(64), MediaJobStatus.QUEUED);
    second.setSourcePath("video/second.mkv");
    MediaSourceSnapshot secondSource = source(
        second.getSourcePath(), second.getSourceSize(), second.getSourceModifiedAt());
    second.setCacheKey(MediaCacheKeys.forSource(
        secondSource, second.getProfile(), second.getProfileVersion()));
    when(jobs.findById("job-1")).thenReturn(Optional.of(first));
    when(jobs.findFirstByStatusAndDescriptorPublishedFalseOrderByCreatedAtAsc(
        MediaJobStatus.QUEUED)).thenReturn(Optional.of(second));
    when(sources.resolve(second.getSourcePath())).thenReturn(secondSource);
    storage.writeReadyForTest(first, "ready".getBytes());
    storage.writeStatusForTest(first, MediaJobStatus.READY, 5, null);

    assertThat(media.job("job-1").status()).isEqualTo(MediaJobStatus.READY);
    assertThat(storage.readDescriptor("job-2")).contains("\"jobId\":\"job-2\"");
    assertThat(second.isDescriptorPublished()).isTrue();
  }

  @Test
  void schedulerReconcilesAnUnattendedPublishedJobAndAdvancesTheQueue() throws Exception {
    MediaJob first = job("job-1", "3".repeat(64), MediaJobStatus.BUFFERING);
    first.setDescriptorPublished(true);
    MediaJob second = job("job-2", "4".repeat(64), MediaJobStatus.QUEUED);
    second.setSourcePath("video/second.mkv");
    MediaSourceSnapshot secondSource = source(
        second.getSourcePath(), second.getSourceSize(), second.getSourceModifiedAt());
    second.setCacheKey(MediaCacheKeys.forSource(
        secondSource, second.getProfile(), second.getProfileVersion()));
    when(jobs.findFirstByDescriptorPublishedTrueAndStatusInOrderByCreatedAtAsc(
        MediaJobStatus.active())).thenAnswer(ignored ->
            first.isDescriptorPublished() && !first.getStatus().terminal()
                ? Optional.of(first) : Optional.empty());
    when(jobs.findFirstByStatusAndDescriptorPublishedFalseOrderByCreatedAtAsc(
        MediaJobStatus.QUEUED)).thenReturn(Optional.of(second));
    when(sources.resolve(second.getSourcePath())).thenReturn(secondSource);
    storage.writeReadyForTest(first, "ready".getBytes());
    storage.writeStatusForTest(first, MediaJobStatus.READY, 5, null);

    media.promoteQueuedJob();

    assertThat(first.getStatus()).isEqualTo(MediaJobStatus.READY);
    assertThat(storage.readDescriptor("job-2")).contains("\"jobId\":\"job-2\"");
  }

  @Test
  void schedulerRepublishesACrashInterruptedDescriptor() throws Exception {
    MediaJob published = job("job-1", "5".repeat(64), MediaJobStatus.QUEUED);
    published.setDescriptorPublished(true);
    MediaSourceSnapshot source = source(
        published.getSourcePath(), published.getSourceSize(), published.getSourceModifiedAt());
    published.setCacheKey(MediaCacheKeys.forSource(
        source, published.getProfile(), published.getProfileVersion()));
    when(jobs.findFirstByDescriptorPublishedTrueAndStatusInOrderByCreatedAtAsc(
        MediaJobStatus.active())).thenReturn(Optional.of(published));
    when(sources.resolve(published.getSourcePath())).thenReturn(source);

    media.promoteQueuedJob();

    assertThat(storage.readDescriptor("job-1")).contains("\"jobId\":\"job-1\"");
  }

  @Test
  void schedulerRejectsAPartialDescriptorAndAdvancesTheQueue() throws Exception {
    MediaJob published = job("job-1", "6".repeat(64), MediaJobStatus.QUEUED);
    published.setDescriptorPublished(true);
    MediaJob next = job("job-2", "7".repeat(64), MediaJobStatus.QUEUED);
    next.setSourcePath("video/next.mkv");
    MediaSourceSnapshot publishedSource = source(
        published.getSourcePath(), published.getSourceSize(), published.getSourceModifiedAt());
    MediaSourceSnapshot nextSource = source(
        next.getSourcePath(), next.getSourceSize(), next.getSourceModifiedAt());
    published.setCacheKey(MediaCacheKeys.forSource(
        publishedSource, published.getProfile(), published.getProfileVersion()));
    next.setCacheKey(MediaCacheKeys.forSource(
        nextSource, next.getProfile(), next.getProfileVersion()));
    when(jobs.findFirstByDescriptorPublishedTrueAndStatusInOrderByCreatedAtAsc(
        MediaJobStatus.active())).thenAnswer(ignored ->
            published.getStatus().terminal() ? Optional.empty() : Optional.of(published));
    when(jobs.findFirstByStatusAndDescriptorPublishedFalseOrderByCreatedAtAsc(
        MediaJobStatus.QUEUED)).thenReturn(Optional.of(next));
    when(sources.resolve(published.getSourcePath())).thenReturn(publishedSource);
    when(sources.resolve(next.getSourcePath())).thenReturn(nextSource);
    Files.writeString(folderProperties.systemRoot().resolve(MediaStorage.JOBS)
        .resolve("job-1.json"), "{\"schemaVersion\":");

    media.promoteQueuedJob();

    assertThat(published.getStatus()).isEqualTo(MediaJobStatus.FAILED);
    assertThat(published.getFailureCategory()).isEqualTo("descriptor_invalid");
    assertThat(storage.readDescriptor("job-2")).contains("\"jobId\":\"job-2\"");
  }

  @Test
  void schedulerClassifiesOversizedDescriptorAsProtocolFailure() throws Exception {
    MediaJob published = job("job-1", "c".repeat(64), MediaJobStatus.QUEUED);
    published.setDescriptorPublished(true);
    MediaSourceSnapshot source = source(
        published.getSourcePath(), published.getSourceSize(), published.getSourceModifiedAt());
    published.setCacheKey(MediaCacheKeys.forSource(
        source, published.getProfile(), published.getProfileVersion()));
    when(jobs.findFirstByDescriptorPublishedTrueAndStatusInOrderByCreatedAtAsc(
        MediaJobStatus.active())).thenReturn(Optional.of(published));
    when(sources.resolve(published.getSourcePath())).thenReturn(source);
    Files.write(folderProperties.systemRoot().resolve(MediaStorage.JOBS).resolve("job-1.json"),
        new byte[65 * 1024]);

    media.promoteQueuedJob();

    assertThat(published.getStatus()).isEqualTo(MediaJobStatus.FAILED);
    assertThat(published.getFailureCategory()).isEqualTo("descriptor_invalid");
  }

  @Test
  void malformedAndOversizedWorkerStatusesBecomeDistinctTerminalFailures() throws Exception {
    MediaJob malformed = job("job-1", "8".repeat(64), MediaJobStatus.QUEUED);
    malformed.setDescriptorPublished(true);
    when(jobs.findById("job-1")).thenReturn(Optional.of(malformed));
    Files.writeString(folderProperties.systemRoot().resolve(MediaStorage.STATUS)
        .resolve("job-1.json"), "not-json");

    assertThat(media.job("job-1").status()).isEqualTo(MediaJobStatus.FAILED);
    assertThat(malformed.getFailureCategory()).isEqualTo("invalid_worker_status");

    MediaJob oversized = job("job-2", "9".repeat(64), MediaJobStatus.QUEUED);
    oversized.setDescriptorPublished(true);
    when(jobs.findById("job-2")).thenReturn(Optional.of(oversized));
    storage.writeStatusForTest(oversized, MediaJobStatus.BUFFERING, 101, null);

    assertThat(media.job("job-2").status()).isEqualTo(MediaJobStatus.FAILED);
    assertThat(oversized.getFailureCategory()).isEqualTo("output_limit");
  }

  @Test
  void oversizedWorkerStatusDocumentIsAProtocolFailure() throws Exception {
    MediaJob oversized = job("job-1", "d".repeat(64), MediaJobStatus.QUEUED);
    oversized.setDescriptorPublished(true);
    when(jobs.findById("job-1")).thenReturn(Optional.of(oversized));
    Files.write(folderProperties.systemRoot().resolve(MediaStorage.STATUS).resolve("job-1.json"),
        new byte[17 * 1024]);

    assertThat(media.job("job-1").status()).isEqualTo(MediaJobStatus.FAILED);
    assertThat(oversized.getFailureCategory()).isEqualTo("invalid_worker_status");
  }

  @Test
  void storageFailuresRetainTheirOriginalCause() throws Exception {
    MediaStorage failingStorage = mock(MediaStorage.class);
    MediaJob queued = job("job-1", "a".repeat(64), MediaJobStatus.QUEUED);
    when(jobs.findById("job-1")).thenReturn(Optional.of(queued));
    doThrow(new IOException("cancel marker unavailable"))
        .when(failingStorage).requestCancellation(queued);
    MediaPlaybackService failing = new MediaPlaybackService(
        access, jobs, audit, sources, failingStorage, folderProperties, mediaProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "unused");

    assertThatThrownBy(() -> failing.cancel("job-1"))
        .isInstanceOf(ResponseStatusException.class)
        .hasRootCauseMessage("cancel marker unavailable");
  }

  @Test
  void windowsCacheIdentityCollapsesPathCaseAliases() {
    MediaSourceSnapshot upper = source("Folder/Track.MKV", 10, NOW.minusSeconds(5));
    MediaSourceSnapshot lower = source("folder/track.mkv", 10, NOW.minusSeconds(5));

    if (File.separatorChar == '\\') {
      assertThat(MediaCacheKeys.forSource(upper, MediaOutputProfile.VIDEO_MP4, 1))
          .isEqualTo(MediaCacheKeys.forSource(lower, MediaOutputProfile.VIDEO_MP4, 1));
    } else {
      assertThat(MediaCacheKeys.forSource(upper, MediaOutputProfile.VIDEO_MP4, 1))
          .isNotEqualTo(MediaCacheKeys.forSource(lower, MediaOutputProfile.VIDEO_MP4, 1));
    }
  }

  @Test
  void readyJobUrlIsInvalidatedWhenTheSourceRevisionChanges() {
    MediaSourceSnapshot original = source("video/source.mkv", 30, NOW.minusSeconds(2));
    MediaJob ready = job("ready-1", MediaCacheKeys.forSource(
        original, MediaOutputProfile.VIDEO_MP4, 1), MediaJobStatus.READY);
    when(jobs.findById("ready-1")).thenReturn(Optional.of(ready));
    when(sources.resolve(ready.getSourcePath())).thenReturn(source(
        ready.getSourcePath(), ready.getSourceSize() + 1, ready.getSourceModifiedAt()));

    assertStatus(HttpStatus.NOT_FOUND, () -> media.job("ready-1"));
  }

  @Test
  void oneBadRequestIsAuditedWithoutCorruptingAnotherReadyJob() throws Exception {
    when(sources.resolve("bad.mkv"))
        .thenThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "missing"));
    MediaSourceSnapshot source = source("video/source.mkv", 30, NOW.minusSeconds(2));
    MediaJob ready = job("ready-1", MediaCacheKeys.forSource(
        source, MediaOutputProfile.VIDEO_MP4, 1), MediaJobStatus.READY);
    storage.writeReadyForTest(ready, "ready".getBytes());
    when(sources.resolve(ready.getSourcePath())).thenReturn(source);
    when(jobs.findById("ready-1")).thenReturn(Optional.of(ready));

    assertStatus(HttpStatus.NOT_FOUND,
        () -> media.requestFallback("bad.mkv", MediaOutputProfile.VIDEO_MP4));
    assertThat(media.job("ready-1").status()).isEqualTo(MediaJobStatus.READY);
    verify(audit).recordFailureOnce(any(), any(), any());
  }

  private MediaSourceSnapshot source(String relative, long size, Instant modifiedAt) {
    return new MediaSourceSnapshot(relative, temp.resolve("shared").resolve(relative), size, modifiedAt);
  }

  private MediaPlaybackService mediaWithCacheLimit(DataSize cacheLimit) {
    SharedFolderProperties bounded = new SharedFolderProperties(
        folderProperties.root(), folderProperties.systemRoot(), folderProperties.maxUpload(),
        folderProperties.uploadChunk(), folderProperties.minimumFreeSpace(), cacheLimit,
        folderProperties.recycleRetention(), folderProperties.auditRetention(), true);
    return new MediaPlaybackService(
        access, jobs, audit, sources, storage, bounded, mediaProperties,
        Clock.fixed(NOW, ZoneOffset.UTC), () -> "unused");
  }

  private MediaJob job(String id, String cacheKey, MediaJobStatus status) {
    MediaJob job = new MediaJob();
    job.setId(id);
    job.setOwnerId("account-1");
    job.setSourcePath("video/source.mkv");
    job.setSourceSize(30);
    job.setSourceModifiedAt(NOW.minusSeconds(2));
    job.setProfile(MediaOutputProfile.VIDEO_MP4);
    job.setProfileVersion(1);
    job.setCacheKey(cacheKey);
    job.setStatus(status);
    job.setCreatedAt(NOW);
    job.setUpdatedAt(NOW);
    job.setDeadline(NOW.plus(Duration.ofMinutes(30)));
    return job;
  }

  private void assertStatus(HttpStatus expected, org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
    assertThatThrownBy(call)
        .isInstanceOfSatisfying(ResponseStatusException.class,
            failure -> assertThat(failure.getStatusCode()).isEqualTo(expected));
  }
}
