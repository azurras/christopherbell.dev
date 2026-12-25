package dev.christopherbell.whatsforlunch.restaurant.importing;

import dev.christopherbell.libs.lease.LeaseService;
import dev.christopherbell.account.api.CurrentAccountPort;
import dev.christopherbell.whatsforlunch.restaurant.RestaurantImportStateRepository;
import dev.christopherbell.whatsforlunch.restaurant.RestaurantService;
import dev.christopherbell.whatsforlunch.restaurant.config.WflProperties;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantImportResult;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantImportState;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class RestaurantImportWorkflowServiceTest {
  private static final Instant NOW = Instant.parse("2026-07-26T12:00:00Z");

  @Mock private LeaseService leases;
  @Mock private CurrentAccountPort permissionService;
  @Mock private RestaurantImportPreviewStore previews;
  @Mock private RestaurantImportStateRepository states;
  @Mock private RestaurantService restaurantService;

  private RestaurantImportWorkflowService workflow;

  @BeforeEach
  void setUp() {
    workflow = new RestaurantImportWorkflowService(
        Clock.fixed(NOW, ZoneOffset.UTC),
        leases,
        permissionService,
        previews,
        states,
        restaurantService,
        new WflProperties());
  }

  @Test
  void previewStoresOnlyBoundedMetadataForTheCurrentOperator() throws Exception {
    when(permissionService.currentAccountId()).thenReturn("operator-1");
    when(restaurantService.prepareConfiguredMetroImport()).thenReturn(snapshot("checksum-a"));

    var result = workflow.previewOpenStreetMapImport();

    assertEquals("checksum-a", result.checksum());
    assertEquals(2, result.counts().fetched());
    verify(previews).save(any(RestaurantImportPreviewDocument.class));
  }

  @Test
  void applyRejectsAStaleRemoteSnapshotBeforeWriting() throws Exception {
    when(permissionService.currentAccountId()).thenReturn("operator-1");
    when(leases.tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(NOW), any()))
        .thenReturn(true);
    when(previews.claim(eq("token-1"), eq("operator-1"), eq(NOW)))
        .thenReturn(Optional.of(preview("checksum-a")));
    when(restaurantService.prepareConfiguredMetroImport()).thenReturn(snapshot("checksum-b"));
    var failure = assertThrows(
        ResponseStatusException.class,
        () -> workflow.applyOpenStreetMapImport("token-1"));

    assertEquals(409, failure.getStatusCode().value());
    verify(restaurantService, never()).applyPreparedImport(any(), any());
    verify(leases).release(eq(RestaurantImportWorkflowService.LEASE_NAME), any());
    verify(states, times(2)).save(any());
  }

  @Test
  void contentionReturnsSkippedLockedWithoutFetchingOrWriting() throws Exception {
    when(permissionService.currentAccountId()).thenReturn("operator-1");
    when(leases.tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(NOW), any()))
        .thenReturn(false);

    var result = workflow.applyOpenStreetMapImport("token-1");

    assertEquals(RestaurantImportRunStatus.SKIPPED_LOCKED, result.status());
    verify(restaurantService, never()).prepareConfiguredMetroImport();
    verify(previews, never()).claim(any(), any(), any());
    verify(states).save(any());
  }

  @Test
  void successfulApplyPersistsCountsAndReleasesTheExactLeaseOwner() throws Exception {
    when(permissionService.currentAccountId()).thenReturn("operator-1");
    when(leases.tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(NOW), any()))
        .thenReturn(true);
    when(previews.claim(eq("token-1"), eq("operator-1"), eq(NOW)))
        .thenReturn(Optional.of(preview("checksum-a")));
    var snapshot = snapshot("checksum-a");
    when(restaurantService.prepareConfiguredMetroImport()).thenReturn(snapshot);
    when(leases.renew(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(NOW), any()))
        .thenReturn(true);
    when(restaurantService.applyPreparedImport(eq(snapshot), any())).thenReturn(result());

    var outcome = workflow.applyOpenStreetMapImport("token-1");

    assertEquals(RestaurantImportRunStatus.SUCCEEDED, outcome.status());
    assertEquals(1, outcome.result().imported());
    verify(states, times(2)).save(any());
    verify(leases).release(eq(RestaurantImportWorkflowService.LEASE_NAME), any());
  }

  @Test
  void interruptedApplyPersistsFailureAndReleasesLeaseBeforeRestoringInterrupt() throws Exception {
    var interruption = new InterruptedException("OpenStreetMap request interrupted");
    var wasInterruptedDuringFailedStateSave = new AtomicBoolean();
    var wasInterruptedDuringLeaseRelease = new AtomicBoolean();
    var savedFailure = new AtomicReference<RestaurantImportState>();
    var acquiredLeaseOwnerToken = new AtomicReference<String>();
    when(permissionService.currentAccountId()).thenReturn("operator-1");
    when(leases.tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(NOW), any()))
        .thenAnswer(invocation -> {
          acquiredLeaseOwnerToken.set(invocation.getArgument(1, String.class));
          return true;
        });
    when(previews.claim(eq("token-1"), eq("operator-1"), eq(NOW)))
        .thenReturn(Optional.of(preview("checksum-a")));
    when(restaurantService.prepareConfiguredMetroImport()).thenThrow(interruption);
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.empty());
    when(states.save(any())).thenAnswer(invocation -> {
      var savedState = invocation.getArgument(0, RestaurantImportState.class);
      if (savedState.getStatus() == RestaurantImportRunStatus.FAILED) {
        wasInterruptedDuringFailedStateSave.set(Thread.currentThread().isInterrupted());
        savedFailure.set(savedState);
      }
      return savedState;
    });
    when(leases.release(eq(RestaurantImportWorkflowService.LEASE_NAME), any())).thenAnswer(invocation -> {
      wasInterruptedDuringLeaseRelease.set(Thread.currentThread().isInterrupted());
      return true;
    });

    try {
      var propagatedInterruption = assertThrows(
          InterruptedException.class,
          () -> workflow.applyOpenStreetMapImport("token-1"));

      assertSame(interruption, propagatedInterruption);
      assertFalse(wasInterruptedDuringFailedStateSave.get());
      assertFalse(wasInterruptedDuringLeaseRelease.get());
      assertEquals(RestaurantImportRunStatus.FAILED, savedFailure.get().getStatus());
      assertEquals("INTERRUPTED", savedFailure.get().getLastErrorCategory());
      assertTrue(Thread.currentThread().isInterrupted());
      verify(leases).release(
          eq(RestaurantImportWorkflowService.LEASE_NAME), eq(acquiredLeaseOwnerToken.get()));
    } finally {
      Thread.interrupted();
    }
  }

  @Test
  void longApplyRenewsLeaseAgainBeforeLaterWrites() throws Exception {
    var advancingClock = mock(Clock.class);
    when(advancingClock.instant()).thenReturn(
        NOW,
        NOW,
        NOW.plusSeconds(61),
        NOW.plusSeconds(61),
        NOW.plusSeconds(62),
        NOW.plusSeconds(62));
    when(advancingClock.withZone(any())).thenReturn(advancingClock);
    when(advancingClock.getZone()).thenReturn(ZoneOffset.UTC);
    var advancingWorkflow = new RestaurantImportWorkflowService(
        advancingClock,
        leases,
        permissionService,
        previews,
        states,
        restaurantService,
        new WflProperties());
    when(permissionService.currentAccountId()).thenReturn("operator-1");
    when(leases.tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(NOW), any()))
        .thenReturn(true);
    when(previews.claim(eq("token-1"), eq("operator-1"), eq(NOW)))
        .thenReturn(Optional.of(preview("checksum-a")));
    var snapshot = snapshot("checksum-a");
    when(restaurantService.prepareConfiguredMetroImport()).thenReturn(snapshot);
    when(leases.renew(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), any(), any()))
        .thenReturn(true);
    when(restaurantService.applyPreparedImport(eq(snapshot), any())).thenAnswer(invocation -> {
      var guard = invocation.getArgument(1, RestaurantImportLeaseGuard.class);
      guard.verifyHeld();
      guard.verifyHeld();
      return result();
    });

    var outcome = advancingWorkflow.applyOpenStreetMapImport("token-1");

    assertEquals(RestaurantImportRunStatus.SUCCEEDED, outcome.status());
    verify(leases, times(2)).renew(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), any(), any());
  }

  @Test
  void publicFreshnessExcludesOperatorDetailsAndReportsConfiguredCoverage() {
    when(states.findById(eq(RestaurantImportWorkflowService.STATE_ID)))
        .thenReturn(Optional.of(RestaurantImportState.builder()
            .id(RestaurantImportWorkflowService.STATE_ID)
            .lastCompletedOn(NOW.minusSeconds(60))
            .actorAccountId("private-operator")
            .lastErrorCategory("private-error")
            .build()));

    var freshness = workflow.getPublicFreshness();

    assertEquals("OpenStreetMap", freshness.source());
    assertEquals(true, freshness.current());
    assertTrue(freshness.cityCoverage().contains("Austin, TX"));
  }

  @Test
  void startupRetriesWhenTheLatestMonthlyOccurrenceIsNewerThanTheLastSuccess() throws Exception {
    var now = Instant.parse("2026-09-16T12:00:00Z");
    var lastSuccess = RestaurantImportState.builder()
        .id(RestaurantImportWorkflowService.STATE_ID)
        .lastCompletedOn(Instant.parse("2026-08-02T22:44:50Z"))
        .lastCompletedMonth("2026-08")
        .build();
    var snapshot = snapshot("checksum-a");
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.of(lastSuccess));
    when(leases.tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(now), any()))
        .thenReturn(true);
    when(restaurantService.prepareConfiguredMetroImport()).thenReturn(snapshot);
    when(leases.renew(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(now), any()))
        .thenReturn(true);
    when(restaurantService.applyPreparedImport(eq(snapshot), any())).thenReturn(result());
    var startupWorkflow = new RestaurantImportWorkflowService(
        Clock.fixed(now, ZoneOffset.UTC),
        leases,
        permissionService,
        previews,
        states,
        restaurantService,
        new WflProperties());

    startupWorkflow.runMissedMonthlyOpenStreetMapImport();

    verify(restaurantService).applyPreparedImport(eq(snapshot), any());
    verify(leases).release(eq(RestaurantImportWorkflowService.LEASE_NAME), any());
  }

  @Test
  void startupDoesNotRepeatWhenTheLatestMonthlyOccurrenceAlreadyCompleted() throws Exception {
    var lastSuccess = RestaurantImportState.builder()
        .id(RestaurantImportWorkflowService.STATE_ID)
        .lastCompletedOn(Instant.parse("2026-08-16T12:00:00Z"))
        .lastCompletedMonth("2026-08")
        .build();
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.of(lastSuccess));
    var beforeNextOccurrence = new RestaurantImportWorkflowService(
        Clock.fixed(Instant.parse("2026-09-14T12:00:00Z"), ZoneOffset.UTC),
        leases,
        permissionService,
        previews,
        states,
        restaurantService,
        new WflProperties());

    beforeNextOccurrence.runMissedMonthlyOpenStreetMapImport();

    verify(leases, never()).tryAcquire(any(), any(), any(), any());
    verify(restaurantService, never()).prepareConfiguredMetroImport();
  }

  @Test
  void startupDoesNotRetryAnOverdueFailureAgainOnTheSameCentralCalendarDate() throws Exception {
    var now = Instant.parse("2026-09-16T03:30:00Z");
    var failedState = importState(
        Instant.parse("2026-08-02T22:44:50Z"),
        Instant.parse("2026-09-15T08:01:00Z"));
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.of(failedState));

    workflowAt(now, new WflProperties()).runMissedMonthlyOpenStreetMapImport();

    verify(leases, never()).tryAcquire(any(), any(), any(), any());
    verify(restaurantService, never()).prepareConfiguredMetroImport();
  }

  @Test
  void startupRetriesAnOverdueFailureOnTheNextCentralCalendarDate() throws Exception {
    var now = Instant.parse("2026-09-16T12:00:00Z");
    var failedState = importState(
        Instant.parse("2026-08-02T22:44:50Z"),
        Instant.parse("2026-09-15T08:01:00Z"));
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.of(failedState));
    when(leases.tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(now), any()))
        .thenReturn(false);

    workflowAt(now, new WflProperties()).runMissedMonthlyOpenStreetMapImport();

    verify(leases).tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(now), any());
    verify(restaurantService, never()).prepareConfiguredMetroImport();
  }

  @Test
  void startupDoesNothingWhenMonthlyImportIsDisabled() throws Exception {
    var disabledProperties = new WflProperties();
    disabledProperties.getRestaurantImport().getMonthly().setEnabled(false);
    var disabledWorkflow = new RestaurantImportWorkflowService(
        Clock.fixed(NOW, ZoneOffset.UTC),
        leases,
        permissionService,
        previews,
        states,
        restaurantService,
        disabledProperties);

    disabledWorkflow.runMissedMonthlyOpenStreetMapImport();

    verify(states, never()).findById(any());
    verify(leases, never()).tryAcquire(any(), any(), any(), any());
    verify(restaurantService, never()).prepareConfiguredMetroImport();
  }

  @Test
  void dailyRetryRunsAfterAnOverdueFailureOnTheNextCentralDay() throws Exception {
    var now = Instant.parse("2026-09-16T09:00:00Z");
    var failedState = importState(
        Instant.parse("2026-08-02T22:44:50Z"),
        Instant.parse("2026-09-15T08:01:00Z"));
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.of(failedState));
    when(leases.tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(now), any()))
        .thenReturn(false);
    var dailyWorkflow = workflowAt(now, new WflProperties());

    dailyWorkflow.retryFailedMonthlyOpenStreetMapImport();

    verify(leases).tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(now), any());
    verify(restaurantService, never()).prepareConfiguredMetroImport();
  }

  @Test
  void dailyRetryWaitsUntilTheMonthlyOccurrenceIsOverdue() {
    var now = Instant.parse("2026-09-15T07:59:00Z");
    var failedState = importState(
        Instant.parse("2026-08-16T12:00:00Z"),
        Instant.parse("2026-09-14T12:00:00Z"));
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.of(failedState));

    workflowAt(now, new WflProperties()).retryFailedMonthlyOpenStreetMapImport();

    verify(leases, never()).tryAcquire(any(), any(), any(), any());
  }

  @Test
  void dailyRetryDoesNotRunTwiceOnTheSameCentralCalendarDate() {
    var now = Instant.parse("2026-09-16T09:00:00Z");
    var failedState = importState(
        Instant.parse("2026-08-02T22:44:50Z"),
        Instant.parse("2026-09-16T08:30:00Z"));
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.of(failedState));

    workflowAt(now, new WflProperties()).retryFailedMonthlyOpenStreetMapImport();

    verify(leases, never()).tryAcquire(any(), any(), any(), any());
  }

  @Test
  void dailyRetryStopsAfterASuccessfulImport() {
    var now = Instant.parse("2026-09-16T09:00:00Z");
    var succeededState = importState(
        Instant.parse("2026-09-15T08:00:00Z"),
        Instant.parse("2026-09-14T12:00:00Z"));
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.of(succeededState));

    workflowAt(now, new WflProperties()).retryFailedMonthlyOpenStreetMapImport();

    verify(leases, never()).tryAcquire(any(), any(), any(), any());
  }

  @Test
  void dailyRetryUsesTheNextCronOccurrenceForLegacyMonthOnlyState() {
    var now = Instant.parse("2026-09-16T09:00:00Z");
    var failedState = RestaurantImportState.builder()
        .id(RestaurantImportWorkflowService.STATE_ID)
        .lastCompletedMonth("2026-08")
        .lastFailedOn(Instant.parse("2026-09-15T08:01:00Z"))
        .build();
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.of(failedState));
    when(leases.tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(now), any()))
        .thenReturn(false);

    workflowAt(now, new WflProperties()).retryFailedMonthlyOpenStreetMapImport();

    verify(leases).tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(now), any());
  }

  @Test
  void dailyRetryTreatsMalformedLegacyMonthAsMissingState() {
    var now = Instant.parse("2026-09-16T09:00:00Z");
    var failedState = RestaurantImportState.builder()
        .id(RestaurantImportWorkflowService.STATE_ID)
        .lastCompletedMonth("invalid-month")
        .lastFailedOn(Instant.parse("2026-09-15T08:01:00Z"))
        .build();
    when(states.findById(RestaurantImportWorkflowService.STATE_ID)).thenReturn(Optional.of(failedState));
    when(leases.tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(now), any()))
        .thenReturn(false);

    workflowAt(now, new WflProperties()).retryFailedMonthlyOpenStreetMapImport();

    verify(leases).tryAcquire(eq(RestaurantImportWorkflowService.LEASE_NAME), any(), eq(now), any());
  }

  @Test
  void dailyRetryRespectsTheMonthlyImportEnabledFlag() {
    var disabledProperties = new WflProperties();
    disabledProperties.getRestaurantImport().getMonthly().setEnabled(false);

    workflowAt(NOW, disabledProperties).retryFailedMonthlyOpenStreetMapImport();

    verify(states, never()).findById(any());
    verify(leases, never()).tryAcquire(any(), any(), any(), any());
  }

  private RestaurantImportWorkflowService workflowAt(Instant now, WflProperties properties) {
    return new RestaurantImportWorkflowService(
        Clock.fixed(now, ZoneOffset.UTC),
        leases,
        permissionService,
        previews,
        states,
        restaurantService,
        properties);
  }

  private RestaurantImportState importState(
      Instant lastCompletedOn,
      Instant lastFailedOn
  ) {
    return RestaurantImportState.builder()
        .id(RestaurantImportWorkflowService.STATE_ID)
        .lastCompletedOn(lastCompletedOn)
        .lastCompletedMonth("2026-08")
        .lastFailedOn(lastFailedOn)
        .build();
  }
  private RestaurantImportSnapshot snapshot(String checksum) {
    var counts = new RestaurantImportPreviewCounts(2, 1, 0, 0, 1, 0);
    return new RestaurantImportSnapshot(checksum, List.of(), counts, List.of("New Cafe"));
  }

  private RestaurantImportPreviewDocument preview(String checksum) {
    return RestaurantImportPreviewDocument.builder()
        .id("token-1")
        .actorAccountId("operator-1")
        .checksum(checksum)
        .createdOn(NOW.minusSeconds(1))
        .expiresOn(NOW.plusSeconds(60))
        .counts(new RestaurantImportPreviewCounts(2, 1, 0, 0, 1, 0))
        .build();
  }

  private RestaurantImportResult result() {
    return RestaurantImportResult.builder()
        .source("openstreetmap")
        .fetched(2)
        .imported(1)
        .updated(0)
        .skippedExisting(1)
        .skippedInvalid(0)
        .build();
  }
}
