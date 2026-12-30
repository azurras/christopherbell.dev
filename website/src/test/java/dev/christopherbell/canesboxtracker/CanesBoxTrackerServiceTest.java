package dev.christopherbell.canesboxtracker;

import dev.christopherbell.canesboxtracker.model.CanesBoxCollectorHealthStatus;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceSource;
import dev.christopherbell.canesboxtracker.model.CanesBoxMetroPrice;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceSnapshot;
import dev.christopherbell.canesboxtracker.model.CanesBoxStoreSample;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerProperties;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.lease.CollectorLeaseGuard;
import dev.christopherbell.libs.lease.LeaseOwnershipLostException;
import dev.christopherbell.libs.lease.ScheduledCollectorCoordinator;
import dev.christopherbell.libs.lease.ScheduledCollectorRunStatus;
import java.lang.reflect.InvocationTargetException;
import java.time.Duration;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.ArgumentMatchers.eq;

@DisplayName("Raising Canes Box Index service")
class CanesBoxTrackerServiceTest {

  @Test
  void historyHandlesLegacyMetroPricesWithoutStoreSamplesSafely() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var dallas = target("Dallas-Fort Worth", "101");
    var collectedOn = Instant.parse("2026-09-21T12:00:00Z");
    var legacy = CanesBoxMetroPrice.success(dallas, new BigDecimal("12.99"), collectedOn);
    legacy.setStoreSamples(null);
    legacy.setMinPrice(null);
    legacy.setMaxPrice(null);
    legacy.setSampleCount(0);
    var snap = new CanesBoxPriceSnapshot();
    snap.setId("2026-09-21");
    snap.setWeekStartDate("2026-09-21");
    snap.setCollectedOn(collectedOn);
    snap.setMetroPrices(List.of(legacy));
    when(repository.findAllByOrderByWeekStartDateDesc()).thenReturn(List.of(snap));
    var service = service(
        repository, mock(CanesBoxPriceClient.class), properties(dallas), collectedOn, coordinatorThatRunsWork());

    var history = service.getHistory();

    assertEquals(1, history.weeks().size());
    assertNull(history.latest().metroPrices().get(0).getStoreSamples());
    assertEquals(new BigDecimal("12.99"), history.latest().averagePrice());
  }

  @Test
  void copyWithFailureReasonFiltersNullStoreSampleElements() {
    var dallas = target("Dallas-Fort Worth", "101");
    var price = CanesBoxMetroPrice.success(dallas, new BigDecimal("12.99"), Instant.parse("2026-09-21T12:00:00Z"));
    var sample = new CanesBoxStoreSample(
        "store-1", "Store 1", "123 Main", new BigDecimal("12.99"), 1.0, "https://order.raisingcanes.com/location/store-1/menu");
    var listWithNull = new ArrayList<CanesBoxStoreSample>();
    listWithNull.add(sample);
    listWithNull.add(null);
    price.setStoreSamples(listWithNull);

    var copy = price.copyWithFailureReason("safe");

    assertEquals(1, copy.getStoreSamples().size());
    assertEquals("store-1", copy.getStoreSamples().get(0).restaurantRef());
  }

  @Test
  void collectWeekRunsConcurrentlyAndPreservesConfiguredMetroOrder() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(inv -> inv.getArgument(0));
    var m1 = target("Alpha", "1");
    var m2 = target("Beta", "2");
    var m3 = target("Gamma", "3");
    var props = properties(m1, m2, m3);
    props.setCollectionConcurrency(3);
    var collectedOn = Instant.parse("2026-09-21T12:00:00Z");
    var client = (CanesBoxPriceClient) t -> {
      if ("Alpha".equals(t.getMetroName())) {
        try {
          Thread.sleep(60);
        } catch (InterruptedException e) {
          Thread.currentThread().interrupt();
        }
      }
      return CanesBoxMetroPrice.success(t, new BigDecimal("12.00"), collectedOn);
    };
    var service = service(repository, client, props, collectedOn, coordinatorThatRunsWork());

    var saved = service.collectWeek(LocalDate.parse("2026-09-21"));

    assertEquals(List.of("Alpha", "Beta", "Gamma"),
        saved.getMetroPrices().stream().map(CanesBoxMetroPrice::getMetroName).toList());
  }

  @Test
  void collectWeekRethrowsLeaseOwnershipLostWithoutSavingSnapshot() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var m1 = target("Alpha", "1");
    var m2 = target("Beta", "2");
    var props = properties(m1, m2);
    props.setCollectionConcurrency(2);
    var calls = new AtomicInteger();
    CollectorLeaseGuard guard = () -> {
      if (calls.incrementAndGet() >= 2) {
        throw new LeaseOwnershipLostException(CanesBoxTrackerService.LEASE_NAME);
      }
    };
    var service = new CanesBoxTrackerService(
        repository,
        t -> CanesBoxMetroPrice.success(t, new BigDecimal("12.00"), Instant.parse("2026-09-21T12:00:00Z")),
        props,
        Clock.fixed(Instant.parse("2026-09-21T12:00:00Z"), ZoneId.of("America/Chicago")),
        null);

    assertThrows(
        LeaseOwnershipLostException.class,
        () -> {
          try {
            var method = CanesBoxTrackerService.class.getDeclaredMethod(
                "collectWeek", LocalDate.class, CollectorLeaseGuard.class);
            method.setAccessible(true);
            method.invoke(service, LocalDate.parse("2026-09-21"), guard);
          } catch (InvocationTargetException wrapped) {
            if (wrapped.getCause() instanceof RuntimeException runtime) {
              throw runtime;
            }
            throw new RuntimeException(wrapped.getCause());
          } catch (ReflectiveOperationException e) {
            throw new RuntimeException(e);
          }
        });
    verify(repository, never()).save(any());
  }

  @Test
  void scheduledCollectionSkipsAllEffectsWhenDistributedLeaseIsContended() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var client = mock(CanesBoxPriceClient.class);
    var coordinator = mock(ScheduledCollectorCoordinator.class);
    when(coordinator.run(eq(CanesBoxTrackerService.LEASE_NAME), any(), any()))
        .thenReturn(new ScheduledCollectorCoordinator.Outcome<>(
            ScheduledCollectorRunStatus.SKIPPED_LOCKED, null));
    var service = new CanesBoxTrackerService(
        repository,
        client,
        properties(target("Dallas-Fort Worth", "101")),
        Clock.fixed(Instant.parse("2026-06-04T12:00:00Z"), ZoneId.of("America/Chicago")),
        coordinator);

    service.collectCurrentWeek();

    verifyNoInteractions(repository, client);
  }

  @Test
  void startupCollectsCurrentWeekWhenLatestCompleteSnapshotMissesAWeeklyOccurrence() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var coordinator = coordinatorThatRunsWork();
    var target = target("Dallas-Fort Worth", "101");
    var properties = properties(target);
    var lastCompleteWeek = completeSnapshot(
        "2026-09-07", Instant.parse("2026-09-07T11:00:00Z"), target);
    when(repository.findTop60ByOrderByWeekStartDateDesc()).thenReturn(List.of(lastCompleteWeek));
    when(repository.save(any(CanesBoxPriceSnapshot.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));
    var collectedOn = Instant.parse("2026-09-23T12:00:00Z");
    var client = (CanesBoxPriceClient) metro -> CanesBoxMetroPrice.success(
        metro, new BigDecimal("13.49"), collectedOn);
    var service = service(repository, client, properties, collectedOn, coordinator);

    publishApplicationReady(service);

    var saved = org.mockito.ArgumentCaptor.forClass(CanesBoxPriceSnapshot.class);
    verify(repository).save(saved.capture());
    assertEquals("2026-09-21", saved.getValue().getWeekStartDate());
    assertEquals(1, saved.getValue().getMetroPrices().size());
    assertEquals(new BigDecimal("13.49"), saved.getValue().getAveragePrice());
  }

  @Test
  void startupCollectsTheFirstWeeklySnapshotWhenNoHistoryExists() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    when(repository.findTop60ByOrderByWeekStartDateDesc()).thenReturn(List.of());
    when(repository.save(any(CanesBoxPriceSnapshot.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));
    var target = target("Dallas-Fort Worth", "101");
    var collectedOn = Instant.parse("2026-09-23T12:00:00Z");
    var client = (CanesBoxPriceClient) metro -> CanesBoxMetroPrice.success(
        metro, new BigDecimal("13.49"), collectedOn);
    var service = service(
        repository,
        client,
        properties(target),
        collectedOn,
        coordinatorThatRunsWork());

    publishApplicationReady(service);

    var saved = org.mockito.ArgumentCaptor.forClass(CanesBoxPriceSnapshot.class);
    verify(repository).save(saved.capture());
    assertEquals("2026-09-21", saved.getValue().getWeekStartDate());
    assertEquals(1, saved.getValue().getMetroPrices().size());
  }

  @Test
  void startupDoesNotCollectBeforeTheNextConfiguredWeeklyOccurrence() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var target = target("Dallas-Fort Worth", "101");
    when(repository.findTop60ByOrderByWeekStartDateDesc()).thenReturn(List.of(completeSnapshot(
        "2026-09-14", Instant.parse("2026-09-14T11:00:00Z"), target)));
    var client = mock(CanesBoxPriceClient.class);
    var service = service(
        repository,
        client,
        properties(target),
        Instant.parse("2026-09-21T10:59:00Z"),
        coordinatorThatRunsWork());

    publishApplicationReady(service);

    verify(repository, never()).save(any(CanesBoxPriceSnapshot.class));
    verifyNoInteractions(client);
  }

  @Test
  void startupDoesNotRepeatWhenThisWeeksCompleteSnapshotAlreadyExists() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var target = target("Dallas-Fort Worth", "101");
    when(repository.findTop60ByOrderByWeekStartDateDesc()).thenReturn(List.of(completeSnapshot(
        "2026-09-21", Instant.parse("2026-09-21T11:00:00Z"), target)));
    var client = mock(CanesBoxPriceClient.class);
    var service = service(
        repository,
        client,
        properties(target),
        Instant.parse("2026-09-23T12:00:00Z"),
        coordinatorThatRunsWork());

    publishApplicationReady(service);

    verify(repository, never()).save(any(CanesBoxPriceSnapshot.class));
    verifyNoInteractions(client);
  }

  @Test
  void incompleteManualSnapshotDoesNotHideAnOverdueWeeklyCollection() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var dallas = target("Dallas-Fort Worth", "101");
    var houston = target("Houston", "202");
    var properties = properties(dallas, houston);
    var partialManualWeek = completeSnapshot(
        "2026-09-21", Instant.parse("2026-09-22T12:00:00Z"), dallas);
    var lastCompleteWeek = completeSnapshot(
        "2026-09-07", Instant.parse("2026-09-07T11:00:00Z"), dallas, houston);
    when(repository.findTop60ByOrderByWeekStartDateDesc())
        .thenReturn(List.of(partialManualWeek, lastCompleteWeek));
    when(repository.save(any(CanesBoxPriceSnapshot.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));
    var collectedOn = Instant.parse("2026-09-23T12:00:00Z");
    var client = (CanesBoxPriceClient) target -> CanesBoxMetroPrice.success(
        target, new BigDecimal("13.49"), collectedOn);
    var service = service(
        repository, client, properties, collectedOn, coordinatorThatRunsWork());

    publishApplicationReady(service);

    var saved = org.mockito.ArgumentCaptor.forClass(CanesBoxPriceSnapshot.class);
    verify(repository).save(saved.capture());
    assertEquals("2026-09-21", saved.getValue().getWeekStartDate());
    assertEquals(2, saved.getValue().getMetroPrices().size());
  }

  @Test
  void duplicateMetroRowsDoNotMakeAWeeklySnapshotComplete() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    when(repository.save(any(CanesBoxPriceSnapshot.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));
    var dallas = target("Dallas-Fort Worth", "101");
    var houston = target("Houston", "202");
    var currentWeekWithDuplicate = completeSnapshot(
        "2026-09-21", Instant.parse("2026-09-21T11:00:00Z"), dallas, dallas);
    when(repository.findTop60ByOrderByWeekStartDateDesc())
        .thenReturn(List.of(currentWeekWithDuplicate));
    var collectedOn = Instant.parse("2026-09-23T12:00:00Z");
    var client = (CanesBoxPriceClient) metro -> CanesBoxMetroPrice.success(
        metro, new BigDecimal("13.49"), collectedOn);
    var service = service(
        repository,
        client,
        properties(dallas, houston),
        collectedOn,
        coordinatorThatRunsWork());

    publishApplicationReady(service);

    var saved = org.mockito.ArgumentCaptor.forClass(CanesBoxPriceSnapshot.class);
    verify(repository).save(saved.capture());
    assertEquals("2026-09-21", saved.getValue().getWeekStartDate());
    assertEquals(2, saved.getValue().getMetroPrices().size());
    assertEquals("Houston", saved.getValue().getMetroPrices().get(1).getMetroName());
  }

  @Test
  void startupSkipsCollectionWhenTheFeatureIsDisabled() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var properties = properties(target("Dallas-Fort Worth", "101"));
    properties.setEnabled(false);
    var service = service(
        repository,
        mock(CanesBoxPriceClient.class),
        properties,
        Instant.parse("2026-09-23T12:00:00Z"),
        coordinatorThatRunsWork());

    publishApplicationReady(service);

    verifyNoInteractions(repository);
  }

  @Test
  void startupSkipsCollectionInDeploySmokeProfile() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var service = service(
        repository,
        mock(CanesBoxPriceClient.class),
        properties(target("Dallas-Fort Worth", "101")),
        Instant.parse("2026-09-23T12:00:00Z"),
        coordinatorThatRunsWork());

    publishApplicationReady(service, "deploy-smoke");

    verifyNoInteractions(repository);
  }

  @Test
  void startupCatchUpFailureDoesNotEscapeApplicationReadyEvent() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var target = target("Dallas-Fort Worth", "101");
    when(repository.findTop60ByOrderByWeekStartDateDesc()).thenReturn(List.of(completeSnapshot(
        "2026-09-07", Instant.parse("2026-09-07T11:00:00Z"), target)));
    var coordinator = mock(ScheduledCollectorCoordinator.class);
    when(coordinator.run(eq(CanesBoxTrackerService.LEASE_NAME), any(), any()))
        .thenThrow(new IllegalStateException("storage unavailable"));
    var service = service(
        repository,
        mock(CanesBoxPriceClient.class),
        properties(target),
        Instant.parse("2026-09-23T12:00:00Z"),
        coordinator);

    assertDoesNotThrow(() -> publishApplicationReady(service));
  }

  @Test
  void collectWeekAveragesSuccessfulMetroPricesAndStoresFailures() throws Exception {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(invocation -> invocation.getArgument(0));
    var properties = properties(target("Dallas-Fort Worth", "101"), target("Houston", "202"), target("Phoenix", "303"));
    var client = new StubCanesBoxPriceClient(List.of(
        CanesBoxMetroPrice.success(properties.getMetros().get(0), new BigDecimal("12.99"), Instant.parse("2026-06-01T12:00:00Z")),
        CanesBoxMetroPrice.failure(properties.getMetros().get(1), "HTTP 403", Instant.parse("2026-06-01T12:00:00Z")),
        CanesBoxMetroPrice.success(properties.getMetros().get(2), new BigDecimal("13.49"), Instant.parse("2026-06-01T12:00:00Z"))
    ));
    var service = new CanesBoxTrackerService(
        repository,
        client,
        properties,
        Clock.fixed(Instant.parse("2026-06-04T12:00:00Z"), ZoneId.of("America/Chicago")));

    var snapshot = service.collectWeek(LocalDate.parse("2026-06-01"));

    assertEquals("2026-06-01", snapshot.getId());
    assertEquals(new BigDecimal("13.24"), snapshot.getAveragePrice());
    assertEquals(2, snapshot.getSuccessfulMetroCount());
    assertEquals(3, snapshot.getTotalMetroCount());
    assertEquals("SUCCESS", snapshot.getMetroPrices().get(0).getStatus());
    assertEquals("FAILED", snapshot.getMetroPrices().get(1).getStatus());
    assertNull(snapshot.getMetroPrices().get(1).getPrice());
    verify(repository).save(snapshot);
  }

  @Test
  void collectWeekOnlyAveragesVerifiedMetroPrices() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(invocation -> invocation.getArgument(0));
    var properties = properties(target("Dallas-Fort Worth", "101"), target("Houston", "202"));
    var client = new StubCanesBoxPriceClient(List.of(
        CanesBoxMetroPrice.success(properties.getMetros().get(0), new BigDecimal("12.99"), Instant.parse("2026-06-01T12:00:00Z"), CanesBoxPriceSource.OFFICIAL_API, "https://official.example/dallas"),
        CanesBoxMetroPrice.success(properties.getMetros().get(1), new BigDecimal("11.50"), Instant.parse("2026-06-01T12:00:00Z"), CanesBoxPriceSource.PUBLIC_MENU, "https://public.example/houston")
    ));
    var service = new CanesBoxTrackerService(
        repository,
        client,
        properties,
        Clock.fixed(Instant.parse("2026-06-04T12:00:00Z"), ZoneId.of("America/Chicago")));

    var snapshot = service.collectWeek(LocalDate.parse("2026-06-01"));

    assertEquals(new BigDecimal("12.99"), snapshot.getAveragePrice());
    assertEquals(1, snapshot.getVerifiedMetroCount());
    assertEquals(1, snapshot.getProvisionalMetroCount());
    assertEquals(0, snapshot.getExcludedMetroCount());
    assertEquals("VERIFIED", snapshot.getMetroPrices().get(0).getQualityStatus());
    assertEquals("PROVISIONAL", snapshot.getMetroPrices().get(1).getQualityStatus());
  }

  @Test
  void approveMetroPricePromotesProvisionalPriceAndRecalculatesAverage() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var target = target("Dallas-Fort Worth", "101");
    var snapshot = new CanesBoxPriceSnapshot();
    snapshot.setId("2026-06-01");
    snapshot.setWeekStartDate("2026-06-01");
    snapshot.setMetroPrices(List.of(
        CanesBoxMetroPrice.success(target, new BigDecimal("11.49"), Instant.parse("2026-06-01T12:00:00Z"), CanesBoxPriceSource.PUBLIC_MENU, "https://public.example/dallas")
    ));
    when(repository.findById("2026-06-01")).thenReturn(Optional.of(snapshot));
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(invocation -> invocation.getArgument(0));
    var service = new CanesBoxTrackerService(
        repository,
        targetPrice -> CanesBoxMetroPrice.failure(targetPrice, "unused", Instant.parse("2026-06-01T12:00:00Z")),
        properties(target),
        Clock.fixed(Instant.parse("2026-06-04T12:00:00Z"), ZoneId.of("America/Chicago")));

    var detail = service.approveMetroPrice("2026-06-01", "Dallas-Fort Worth", "Looks right.");

    assertEquals(new BigDecimal("11.49"), detail.averagePrice());
    assertEquals(1, detail.verifiedMetroCount());
    assertEquals(0, detail.provisionalMetroCount());
    assertEquals("VERIFIED", detail.metroPrices().get(0).getQualityStatus());
    assertEquals("Looks right.", detail.metroPrices().get(0).getReviewNote());
  }

  @Test
  void manualVerifiedPriceCreatesVerifiedDatapointForCurrentWeek() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var target = target("Dallas-Fort Worth", "101");
    when(repository.findById("2026-06-01")).thenReturn(Optional.empty());
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(invocation -> invocation.getArgument(0));
    var service = new CanesBoxTrackerService(
        repository,
        targetPrice -> CanesBoxMetroPrice.failure(targetPrice, "unused", Instant.parse("2026-06-01T12:00:00Z")),
        properties(target),
        Clock.fixed(Instant.parse("2026-06-04T12:00:00Z"), ZoneId.of("America/Chicago")));

    var detail = service.recordManualVerifiedPrice(
        "Dallas-Fort Worth",
        new BigDecimal("12.49"),
        "https://receipt.example/dallas",
        "Receipt checked.");

    assertEquals("2026-06-01", detail.weekStartDate());
    assertEquals(new BigDecimal("12.49"), detail.averagePrice());
    assertEquals(1, detail.verifiedMetroCount());
    assertEquals("MANUAL_VERIFIED", detail.metroPrices().get(0).getSourceName());
    assertEquals("VERIFIED", detail.metroPrices().get(0).getQualityStatus());
  }

  @Test
  void collectWeekStoresFailedMetroWhenClientThrows() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(invocation -> invocation.getArgument(0));
    var properties = properties(target("Dallas-Fort Worth", "101"));
    var service = new CanesBoxTrackerService(
        repository,
        target -> {
          throw new IllegalStateException("network blocked");
        },
        properties,
        Clock.fixed(Instant.parse("2026-06-04T12:00:00Z"), ZoneId.of("America/Chicago")));

    var snapshot = service.collectWeek(LocalDate.parse("2026-06-01"));

    assertNull(snapshot.getAveragePrice());
    assertEquals(0, snapshot.getSuccessfulMetroCount());
    assertEquals(1, snapshot.getTotalMetroCount());
    assertEquals("FAILED", snapshot.getMetroPrices().get(0).getStatus());
    assertEquals("network blocked", snapshot.getMetroPrices().get(0).getFailureReason());
  }

  @Test
  void historyReturnsRecentSnapshotsAscendingByWeek() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    when(repository.findAllByOrderByWeekStartDateDesc()).thenReturn(List.of(
        snapshot("2026-06-08", "13.25"),
        snapshot("2026-06-01", "12.95")
    ));
    var service = new CanesBoxTrackerService(
        repository,
        target -> CanesBoxMetroPrice.failure(target, "unused", Instant.parse("2026-06-01T12:00:00Z")),
        properties(target("Dallas-Fort Worth", "101")),
        Clock.fixed(Instant.parse("2026-06-09T12:00:00Z"), ZoneId.of("America/Chicago")));

    var history = service.getHistory();

    assertEquals(2, history.weeks().size());
    assertEquals("2026-06-01", history.weeks().get(0).weekStartDate());
    assertEquals(new BigDecimal("12.95"), history.weeks().get(0).averagePrice());
    assertEquals("2026-06-08", history.latest().weekStartDate());
  }

  @Test
  void historySanitizesLegacyNullFailureDetailsWithoutChangingStoredSamples() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var target = target("Dallas-Fort Worth", "101");
    var legacyFailure = CanesBoxMetroPrice.failure(
        target,
        "Official Cane's GraphQL API failed: null; null; public menu fallback is disabled.",
        Instant.parse("2026-06-01T12:00:00Z"));
    var officialFailure = CanesBoxMetroPrice.failure(
        target("Houston", "202"),
        "Official Cane's GraphQL API failed: HTTP 403; public menu fallback is disabled.",
        Instant.parse("2026-06-01T12:00:00Z"));
    var snapshot = new CanesBoxPriceSnapshot();
    snapshot.setId("2026-09-28");
    snapshot.setWeekStartDate("2026-09-28");
    snapshot.setTotalMetroCount(2);
    snapshot.setMetroPrices(List.of(legacyFailure, officialFailure));
    when(repository.findAllByOrderByWeekStartDateDesc()).thenReturn(List.of(snapshot));
    var service = new CanesBoxTrackerService(
        repository,
        candidate -> CanesBoxMetroPrice.failure(candidate, "unused", Instant.parse("2026-06-01T12:00:00Z")),
        properties(target, target("Houston", "202")),
        Clock.fixed(Instant.parse("2026-09-28T12:00:00Z"), ZoneId.of("America/Chicago")));

    var history = service.getHistory();

    var publicLegacyFailure = history.latest().metroPrices().get(0);
    assertEquals(
        "Official Cane's GraphQL API failed: details unavailable; details unavailable; public menu fallback is disabled.",
        publicLegacyFailure.getFailureReason());
    assertEquals(
        "Official Cane's GraphQL API failed: HTTP 403; public menu fallback is disabled.",
        history.latest().metroPrices().get(1).getFailureReason());
    assertNotSame(legacyFailure, publicLegacyFailure);
    assertEquals("Official Cane's GraphQL API failed: null; null; public menu fallback is disabled.",
        legacyFailure.getFailureReason());
    assertEquals("FAILED", publicLegacyFailure.getStatus());
    assertEquals("EXCLUDED", publicLegacyFailure.getQualityStatus());
    assertNull(publicLegacyFailure.getPrice());
    assertEquals(0, history.latest().verifiedMetroCount());
    assertEquals(2, history.latest().totalMetroCount());
    assertEquals(2, history.latest().excludedMetroCount());
    assertNull(history.latest().averagePrice());
    verify(repository, never()).save(any());
  }

  @Test
  void historyRecalculatesStoredSnapshotsWithMetroQualityData() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var target = target("Dallas-Fort Worth", "101");
    var snapshot = new CanesBoxPriceSnapshot();
    snapshot.setId("2026-06-01");
    snapshot.setWeekStartDate("2026-06-01");
    snapshot.setAveragePrice(new BigDecimal("11.49"));
    snapshot.setSuccessfulMetroCount(1);
    snapshot.setTotalMetroCount(1);
    snapshot.setMetroPrices(List.of(
        CanesBoxMetroPrice.success(target, new BigDecimal("11.49"), Instant.parse("2026-06-01T12:00:00Z"), CanesBoxPriceSource.PUBLIC_MENU, "https://public.example/dallas")
    ));
    when(repository.findAllByOrderByWeekStartDateDesc()).thenReturn(List.of(snapshot));
    var service = new CanesBoxTrackerService(
        repository,
        candidate -> CanesBoxMetroPrice.failure(candidate, "unused", Instant.parse("2026-06-01T12:00:00Z")),
        properties(target),
        Clock.fixed(Instant.parse("2026-06-09T12:00:00Z"), ZoneId.of("America/Chicago")));

    var history = service.getHistory();

    assertNull(history.latest().averagePrice());
    assertEquals(0, history.latest().verifiedMetroCount());
    assertEquals(1, history.latest().provisionalMetroCount());
  }

  @Test
  void historyExcludesStoredImplausiblyLowPublicMenuPrices() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var target = target("Dallas-Fort Worth", "101");
    var snapshot = new CanesBoxPriceSnapshot();
    snapshot.setId("2026-06-01");
    snapshot.setWeekStartDate("2026-06-01");
    snapshot.setAveragePrice(new BigDecimal("7.80"));
    snapshot.setSuccessfulMetroCount(1);
    snapshot.setTotalMetroCount(1);
    snapshot.setMetroPrices(List.of(
        CanesBoxMetroPrice.success(target, new BigDecimal("7.80"), Instant.parse("2026-06-01T12:00:00Z"), CanesBoxPriceSource.PUBLIC_MENU, "https://public.example/dallas")
    ));
    when(repository.findAllByOrderByWeekStartDateDesc()).thenReturn(List.of(snapshot));
    var service = new CanesBoxTrackerService(
        repository,
        candidate -> CanesBoxMetroPrice.failure(candidate, "unused", Instant.parse("2026-06-01T12:00:00Z")),
        properties(target),
        Clock.fixed(Instant.parse("2026-06-09T12:00:00Z"), ZoneId.of("America/Chicago")));

    var history = service.getHistory();

    var stalePrice = history.latest().metroPrices().get(0);
    assertNull(history.latest().averagePrice());
    assertEquals(0, history.latest().provisionalMetroCount());
    assertEquals(1, history.latest().excludedMetroCount());
    assertEquals("EXCLUDED", stalePrice.getQualityStatus());
    assertEquals("FAILED", stalePrice.getStatus());
    assertNull(stalePrice.getPrice());
    assertTrue(stalePrice.getFailureReason().contains("implausibly low"));
  }

  @Test
  void collectorHealthReturnsNoDataWhenNoSnapshotsExist() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    when(repository.findTop60ByOrderByWeekStartDateDesc()).thenReturn(List.of());
    var props = properties(target("Dallas-Fort Worth", "101"), target("Houston", "202"));
    props.setOfficialSamplesPerMetro(3);
    var service = new CanesBoxTrackerService(
        repository,
        mock(CanesBoxPriceClient.class),
        props,
        Clock.fixed(Instant.parse("2026-06-04T12:00:00Z"), ZoneId.of("America/Chicago")));

    var health = service.getCollectorHealth();

    assertEquals(CanesBoxCollectorHealthStatus.NO_DATA, health.status());
    assertNull(health.weekStartDate());
    assertNull(health.collectedOn());
    assertNull(health.storeYieldPercent());
    assertEquals(2, health.configuredMetroCount());
    assertEquals(6, health.targetStoreCount());
    assertEquals("NONE", health.lastRunSource());
    assertTrue(health.issues().isEmpty());
    verify(repository, never()).save(any());
  }

  @Test
  void collectorHealthReportsHealthyWithAccurateStoreYield() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var dallas = target("Dallas-Fort Worth", "101");
    var houston = target("Houston", "202");
    var collectedOn = Instant.parse("2026-06-04T12:00:00Z");
    var dallasPrice = CanesBoxMetroPrice.success(dallas, new BigDecimal("12.99"), collectedOn);
    dallasPrice.setSampleCount(2);
    dallasPrice.setStoreSamples(List.of(
        new CanesBoxStoreSample("1", "S1", "A1", new BigDecimal("12.99"), 1.0, "https://example.test/1"),
        new CanesBoxStoreSample("2", "S2", "A2", new BigDecimal("12.99"), 2.0, "https://example.test/2")));
    var houstonPrice = CanesBoxMetroPrice.success(houston, new BigDecimal("12.49"), collectedOn);
    houstonPrice.setSampleCount(3);
    var snap = new CanesBoxPriceSnapshot();
    snap.setId("2026-06-01");
    snap.setWeekStartDate("2026-06-01");
    snap.setCollectedOn(collectedOn);
    snap.setTotalMetroCount(2);
    snap.setMetroPrices(List.of(dallasPrice, houstonPrice));
    when(repository.findTop60ByOrderByWeekStartDateDesc()).thenReturn(List.of(snap));
    var props = properties(dallas, houston);
    props.setOfficialSamplesPerMetro(3);
    var service = new CanesBoxTrackerService(
        repository,
        mock(CanesBoxPriceClient.class),
        props,
        Clock.fixed(collectedOn, ZoneId.of("America/Chicago")));

    var health = service.getCollectorHealth();

    assertEquals(CanesBoxCollectorHealthStatus.HEALTHY, health.status());
    assertEquals(2, health.verifiedMetroCount());
    assertEquals(0, health.failedMetroCount());
    assertEquals(5, health.sampledStoreCount());
    assertEquals(6, health.targetStoreCount());
    assertEquals(new BigDecimal("83.3"), health.storeYieldPercent());
    assertEquals("SNAPSHOT", health.lastRunSource());
    assertNull(health.lastRunErrorCategory());
    assertTrue(health.issues().isEmpty());
    verify(repository, never()).save(any());
  }

  @Test
  void collectorHealthSanitizesSecretsAndCategorizesDegradedIssues() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var m1 = target("Austin", "1");
    var m2 = target("Dallas", "2");
    var m3 = target("Phoenix", "3");
    var m4 = target("Boston", "4");
    var m5 = target("Denver", "5");
    var collectedOn = Instant.parse("2026-06-04T12:00:00Z");
    var wafFailure = CanesBoxMetroPrice.failure(
        m3,
        "Official Cane's GraphQL API failed: HTTP 403 Bearer eyJhbGciOiJIUzI1NiJ9.secret "
            + "https://user:pass@gateway.example/api?token=abc123\n\tat dev.example.Client.call(Client.java:42)",
        collectedOn);
    var rateFailure = CanesBoxMetroPrice.failure(
        m4, "HTTP 429 rate limit exceeded apiKey=topsecret", collectedOn);
    var provisional = CanesBoxMetroPrice.success(
        m5, new BigDecimal("12.99"), collectedOn, CanesBoxPriceSource.PUBLIC_MENU, "https://public.example/denver");
    var snap = new CanesBoxPriceSnapshot();
    snap.setId("2026-06-01");
    snap.setWeekStartDate("2026-06-01");
    snap.setCollectedOn(collectedOn);
    snap.setTotalMetroCount(5);
    snap.setMetroPrices(List.of(
        CanesBoxMetroPrice.success(m1, new BigDecimal("12.99"), collectedOn),
        CanesBoxMetroPrice.success(m2, new BigDecimal("13.29"), collectedOn),
        wafFailure,
        rateFailure,
        provisional));
    when(repository.findTop60ByOrderByWeekStartDateDesc()).thenReturn(List.of(snap));
    var service = new CanesBoxTrackerService(
        repository,
        mock(CanesBoxPriceClient.class),
        properties(m1, m2, m3, m4, m5),
        Clock.fixed(collectedOn, ZoneId.of("America/Chicago")));

    var health = service.getCollectorHealth();

    assertEquals(CanesBoxCollectorHealthStatus.DEGRADED, health.status());
    assertEquals(2, health.failedMetroCount());
    assertEquals(1, health.provisionalMetroCount());
    assertEquals(3, health.issues().size());
    var phoenixIssue = health.issues().stream()
        .filter(issue -> "Phoenix".equals(issue.metroName())).findFirst().orElseThrow();
    assertEquals("WAF_OR_FORBIDDEN", phoenixIssue.category());
    assertFalse(phoenixIssue.reason().contains("eyJhbGciOiJIUzI1NiJ9"));
    assertFalse(phoenixIssue.reason().contains("user:pass"));
    assertFalse(phoenixIssue.reason().contains("abc123"));
    assertFalse(phoenixIssue.reason().contains("Client.java:42"));
    var bostonIssue = health.issues().stream()
        .filter(issue -> "Boston".equals(issue.metroName())).findFirst().orElseThrow();
    assertEquals("RATE_LIMITED", bostonIssue.category());
    assertFalse(bostonIssue.reason().contains("topsecret"));
    var denverIssue = health.issues().stream()
        .filter(issue -> "Denver".equals(issue.metroName())).findFirst().orElseThrow();
    assertEquals("PROVISIONAL", denverIssue.category());
    verify(repository, never()).save(any());
  }

  @Test
  void collectorHealthReturnsNeedsAttentionWhenMajorityFailOrNoneVerified() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var m1 = target("Austin", "1");
    var m2 = target("Dallas", "2");
    var m3 = target("Houston", "3");
    var collectedOn = Instant.parse("2026-06-04T12:00:00Z");
    var snap = new CanesBoxPriceSnapshot();
    snap.setId("2026-06-01");
    snap.setWeekStartDate("2026-06-01");
    snap.setCollectedOn(collectedOn);
    snap.setTotalMetroCount(3);
    snap.setMetroPrices(List.of(
        CanesBoxMetroPrice.success(m1, new BigDecimal("12.99"), collectedOn),
        CanesBoxMetroPrice.failure(m2, "Request timed out", collectedOn),
        CanesBoxMetroPrice.failure(m3, "Unexpected response missing field cost", collectedOn)));
    when(repository.findTop60ByOrderByWeekStartDateDesc()).thenReturn(List.of(snap));
    var service = new CanesBoxTrackerService(
        repository,
        mock(CanesBoxPriceClient.class),
        properties(m1, m2, m3),
        Clock.fixed(collectedOn, ZoneId.of("America/Chicago")));

    var health = service.getCollectorHealth();

    assertEquals(CanesBoxCollectorHealthStatus.NEEDS_ATTENTION, health.status());
    assertEquals(2, health.failedMetroCount());
    assertEquals(1, health.verifiedMetroCount());
    assertTrue(health.issues().stream().anyMatch(issue -> "TIMEOUT".equals(issue.category())));
    assertTrue(health.issues().stream().anyMatch(issue -> "SCHEMA_MISMATCH".equals(issue.category())));
    verify(repository, never()).save(any());
  }

  @Test
  void collectCurrentWeekForAdminUsesCurrentCollectionWeek() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(invocation -> invocation.getArgument(0));
    var properties = properties(target("Dallas-Fort Worth", "101"));
    var service = new CanesBoxTrackerService(
        repository,
        target -> CanesBoxMetroPrice.success(target, new BigDecimal("12.99"), Instant.parse("2026-06-04T12:00:00Z")),
        properties,
        Clock.fixed(Instant.parse("2026-06-04T12:00:00Z"), ZoneId.of("America/Chicago")));

    var detail = service.collectCurrentWeekForAdmin();

    assertEquals("2026-06-01", detail.weekStartDate());
    assertEquals(new BigDecimal("12.99"), detail.averagePrice());
    assertEquals(1, detail.successfulMetroCount());
    assertEquals(1, detail.totalMetroCount());
  }

  @Test
  void historyViewParseAcceptsValidValuesAndRejectsUnknown() throws Exception {
    assertEquals(CanesBoxTrackerService.HistoryView.FULL, CanesBoxTrackerService.HistoryView.parse(null));
    assertEquals(CanesBoxTrackerService.HistoryView.FULL, CanesBoxTrackerService.HistoryView.parse(""));
    assertEquals(CanesBoxTrackerService.HistoryView.FULL, CanesBoxTrackerService.HistoryView.parse("   "));
    assertEquals(CanesBoxTrackerService.HistoryView.FULL, CanesBoxTrackerService.HistoryView.parse("full"));
    assertEquals(CanesBoxTrackerService.HistoryView.FULL, CanesBoxTrackerService.HistoryView.parse(" FULL "));
    assertEquals(CanesBoxTrackerService.HistoryView.SUMMARY, CanesBoxTrackerService.HistoryView.parse("summary"));
    assertEquals(CanesBoxTrackerService.HistoryView.SUMMARY, CanesBoxTrackerService.HistoryView.parse(" SUMMARY "));
    assertThrows(InvalidRequestException.class, () -> CanesBoxTrackerService.HistoryView.parse("compact"));
  }

  @Test
  void cachedHistoryServesFullAndSummaryFromSingleReadWithWeakEtags() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var dallas = target("Dallas-Fort Worth", "101");
    var collectedOn = Instant.parse("2026-06-08T12:00:00Z");
    var earlier = snapshotWithSample("2026-06-01", dallas, new BigDecimal("12.49"), collectedOn.minusSeconds(604_800));
    var latest = snapshotWithSample("2026-06-08", dallas, new BigDecimal("12.99"), collectedOn);
    when(repository.findAllByOrderByWeekStartDateDesc()).thenReturn(List.of(latest, earlier));
    var service = service(
        repository, mock(CanesBoxPriceClient.class), properties(dallas), collectedOn, coordinatorThatRunsWork());

    var fullFirst = service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL);
    var fullSecond = service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL);
    var summary = service.getCachedHistory(CanesBoxTrackerService.HistoryView.SUMMARY);

    verify(repository, times(1)).findAllByOrderByWeekStartDateDesc();
    assertTrue(fullFirst.etag().startsWith("W/\""));
    assertTrue(fullFirst.etag().endsWith("\""));
    assertEquals(fullFirst.etag(), fullSecond.etag());
    assertTrue(summary.etag().startsWith("W/\""));
    assertNotEquals(fullFirst.etag(), summary.etag());

    // Full keeps storeSamples for both weeks; summary strips only earlier weeks.
    assertEquals(1, fullFirst.history().weeks().get(0).metroPrices().get(0).getStoreSamples().size());
    assertEquals(1, fullFirst.history().weeks().get(1).metroPrices().get(0).getStoreSamples().size());
    assertNull(summary.history().weeks().get(0).metroPrices().get(0).getStoreSamples());
    assertEquals(new BigDecimal("12.49"), summary.history().weeks().get(0).averagePrice());
    assertEquals(1, summary.history().weeks().get(0).metroPrices().get(0).getSampleCount());
    assertEquals(1, summary.history().weeks().get(1).metroPrices().get(0).getStoreSamples().size());
    assertEquals(1, summary.history().latest().metroPrices().get(0).getStoreSamples().size());
    assertNotSame(
        fullFirst.history().weeks().get(0).metroPrices().get(0),
        summary.history().weeks().get(0).metroPrices().get(0));
  }

  @Test
  void cachedHistoryHandlesEmptySnapshotList() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    when(repository.findAllByOrderByWeekStartDateDesc()).thenReturn(List.of());
    var service = service(
        repository,
        mock(CanesBoxPriceClient.class),
        properties(target("Dallas-Fort Worth", "101")),
        Instant.parse("2026-06-08T12:00:00Z"),
        coordinatorThatRunsWork());

    var summary = service.getCachedHistory(CanesBoxTrackerService.HistoryView.SUMMARY);
    var full = service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL);

    verify(repository, times(1)).findAllByOrderByWeekStartDateDesc();
    assertNull(summary.history().latest());
    assertTrue(summary.history().weeks().isEmpty());
    assertEquals(full.etag(), summary.etag());
  }

  @Test
  void everyCanesWritePathInvalidatesHistoryCacheAndChangesEtag() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var dallas = target("Dallas-Fort Worth", "101");
    var collectedOn = Instant.parse("2026-06-04T12:00:00Z");
    var stored = new ArrayList<CanesBoxPriceSnapshot>();
    stored.add(snapshotWithSample("2026-06-01", dallas, new BigDecimal("12.00"), collectedOn));
    when(repository.findAllByOrderByWeekStartDateDesc()).thenAnswer(inv -> List.copyOf(stored));
    when(repository.findById("2026-06-01")).thenAnswer(inv -> Optional.of(stored.get(0)));
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(inv -> {
      CanesBoxPriceSnapshot saved = inv.getArgument(0);
      stored.clear();
      stored.add(saved);
      return saved;
    });
    var nextPrice = new BigDecimal[]{new BigDecimal("12.10")};
    CanesBoxPriceClient client = metro -> CanesBoxMetroPrice.success(metro, nextPrice[0], collectedOn);
    var service = new CanesBoxTrackerService(
        repository,
        client,
        properties(dallas),
        Clock.fixed(collectedOn, ZoneId.of("America/Chicago")),
        coordinatorThatRunsWork());

    String etag0 = service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL).etag();

    service.collectWeek(LocalDate.parse("2026-06-01"));
    String etag1 = service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL).etag();
    assertNotEquals(etag0, etag1);

    nextPrice[0] = new BigDecimal("12.20");
    service.collectCurrentWeek();
    String etag2 = service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL).etag();
    assertNotEquals(etag1, etag2);

    nextPrice[0] = new BigDecimal("12.30");
    service.collectCurrentWeekForAdmin();
    String etag3 = service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL).etag();
    assertNotEquals(etag2, etag3);

    service.rejectMetroPrice("2026-06-01", "Dallas-Fort Worth", "bad sample");
    String etag4 = service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL).etag();
    assertNotEquals(etag3, etag4);

    service.approveMetroPrice("2026-06-01", "Dallas-Fort Worth", "verified");
    String etag5 = service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL).etag();
    assertNotEquals(etag4, etag5);

    service.recordManualVerifiedPrice("Dallas-Fort Worth", new BigDecimal("12.99"), "https://example.test/r", "manual");
    String etag6 = service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL).etag();
    assertNotEquals(etag5, etag6);

    verify(repository, times(7)).findAllByOrderByWeekStartDateDesc();
  }

  @Test
  void concurrentStaleReadDoesNotPoisonNewerCacheGeneration() throws Exception {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var dallas = target("Dallas-Fort Worth", "101");
    var collectedOn = Instant.parse("2026-06-04T12:00:00Z");
    var staleSnapshot = snapshotWithSample("2026-06-01", dallas, new BigDecimal("12.00"), collectedOn);
    var freshSnapshot = snapshotWithSample("2026-06-01", dallas, new BigDecimal("13.50"), collectedOn);
    var readStarted = new CountDownLatch(1);
    var allowStaleFinish = new CountDownLatch(1);
    var reads = new AtomicInteger();

    when(repository.findAllByOrderByWeekStartDateDesc()).thenAnswer(inv -> {
      if (reads.incrementAndGet() == 1) {
        readStarted.countDown();
        allowStaleFinish.await(5, TimeUnit.SECONDS);
        return List.of(staleSnapshot);
      }
      return List.of(freshSnapshot);
    });
    when(repository.findById("2026-06-01")).thenReturn(Optional.of(freshSnapshot));
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(inv -> inv.getArgument(0));
    var service = new CanesBoxTrackerService(
        repository,
        mock(CanesBoxPriceClient.class),
        properties(dallas),
        Clock.fixed(collectedOn, ZoneId.of("America/Chicago")),
        coordinatorThatRunsWork());

    try (var executor = Executors.newSingleThreadExecutor()) {
      var staleFuture = executor.submit(() -> service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL));
      assertTrue(readStarted.await(5, TimeUnit.SECONDS));

      service.approveMetroPrice("2026-06-01", "Dallas-Fort Worth", "newer write");
      allowStaleFinish.countDown();

      assertEquals(new BigDecimal("12.00"), staleFuture.get(5, TimeUnit.SECONDS).history().latest().averagePrice());
      assertEquals(new BigDecimal("13.50"),
          service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL).history().latest().averagePrice());
    }
  }

  private CanesBoxPriceSnapshot snapshotWithSample(
      String weekStartDate,
      CanesBoxTrackerProperties.MetroTarget target,
      BigDecimal price,
      Instant collectedOn
  ) {
    var metro = CanesBoxMetroPrice.success(target, price, collectedOn);
    metro.setSampleCount(1);
    metro.setStoreSamples(List.of(new CanesBoxStoreSample(
        target.getRestaurantRef(),
        target.getRestaurantName(),
        target.getAddress(),
        price,
        1.2,
        target.getSourceUrl())));
    var snap = new CanesBoxPriceSnapshot();
    snap.setId(weekStartDate);
    snap.setWeekStartDate(weekStartDate);
    snap.setCollectedOn(collectedOn);
    snap.setTotalMetroCount(1);
    snap.setMetroPrices(List.of(metro));
    return snap;
  }

  private CanesBoxTrackerProperties properties(CanesBoxTrackerProperties.MetroTarget... targets) {
    var properties = new CanesBoxTrackerProperties();
    properties.setEnabled(true);
    properties.setMetros(new ArrayList<>(List.of(targets)));
    return properties;
  }

  private ScheduledCollectorCoordinator coordinatorThatRunsWork() {
    var coordinator = mock(ScheduledCollectorCoordinator.class);
    when(coordinator.run(eq(CanesBoxTrackerService.LEASE_NAME), any(), any()))
        .thenAnswer(invocation -> {
          @SuppressWarnings("unchecked")
          var work = (ScheduledCollectorCoordinator.Work<CanesBoxPriceSnapshot>)
              invocation.getArgument(2);
          var snapshot = work.execute(CollectorLeaseGuard.NONE);
          return new ScheduledCollectorCoordinator.Outcome<>(
              ScheduledCollectorRunStatus.SUCCEEDED, snapshot);
        });
    return coordinator;
  }

  private CanesBoxTrackerService service(
      CanesBoxPriceSnapshotRepository repository,
      CanesBoxPriceClient client,
      CanesBoxTrackerProperties properties,
      Instant now,
      ScheduledCollectorCoordinator coordinator) {
    return new CanesBoxTrackerService(
        repository,
        client,
        properties,
        Clock.fixed(now, ZoneId.of("UTC")),
        coordinator);
  }

  private void publishApplicationReady(CanesBoxTrackerService service, String... activeProfiles) {
    try (var context = new AnnotationConfigApplicationContext()) {
      if (activeProfiles.length > 0) {
        context.getEnvironment().setActiveProfiles(activeProfiles);
      }
      context.registerBean(CanesBoxTrackerService.class, () -> service);
      context.refresh();
      context.publishEvent(new ApplicationReadyEvent(
          new SpringApplication(), new String[0], context, Duration.ZERO));
    }
  }

  private CanesBoxPriceSnapshot completeSnapshot(
      String weekStart,
      Instant collectedOn,
      CanesBoxTrackerProperties.MetroTarget... targets) {
    var snapshot = new CanesBoxPriceSnapshot();
    snapshot.setId(weekStart);
    snapshot.setWeekStartDate(weekStart);
    snapshot.setCollectedOn(collectedOn);
    snapshot.setMetroPrices(List.of(targets).stream()
        .map(target -> CanesBoxMetroPrice.success(target, new BigDecimal("12.99"), collectedOn))
        .toList());
    return snapshot;
  }

  private CanesBoxTrackerProperties.MetroTarget target(String metroName, String restaurantRef) {
    var target = new CanesBoxTrackerProperties.MetroTarget();
    target.setMetroName(metroName);
    target.setCity(metroName.split("-")[0]);
    target.setState("TX");
    target.setRestaurantRef(restaurantRef);
    target.setRestaurantName(metroName + " Cane's");
    target.setAddress("1 Main St");
    target.setSourceUrl("https://order.raisingcanes.com/location/" + restaurantRef);
    return target;
  }

  @Test
  void reportsHistoryCacheStatsAcrossMissHitAndInvalidation() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var dallas = target("Dallas-Fort Worth", "101");
    var collectedOn = Instant.parse("2026-09-21T12:00:00Z");
    var snap = completeSnapshot("2026-09-21", collectedOn, dallas);
    when(repository.findAllByOrderByWeekStartDateDesc()).thenReturn(List.of(snap));
    when(repository.findById("2026-09-21")).thenReturn(Optional.of(snap));
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(inv -> inv.getArgument(0));
    var service = service(
        repository, mock(CanesBoxPriceClient.class), properties(dallas), collectedOn, coordinatorThatRunsWork());

    var initial = service.cacheStats();
    assertEquals(1, initial.size());
    assertEquals("canesHistory", initial.getFirst().name());
    assertEquals(0, initial.getFirst().entries());
    assertEquals(0L, initial.getFirst().hits());
    assertEquals(0L, initial.getFirst().misses());
    assertEquals(0L, initial.getFirst().generation());
    assertNull(initial.getFirst().lastRefreshedAt());

    service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL);
    var afterFirstMiss = service.getHistoryCacheStats();
    assertEquals(2, afterFirstMiss.entries());
    assertEquals(0L, afterFirstMiss.hits());
    assertEquals(1L, afterFirstMiss.misses());
    assertEquals(0.0, afterFirstMiss.hitRatePercent());
    assertEquals(collectedOn, afterFirstMiss.lastRefreshedAt());

    service.getCachedHistory(CanesBoxTrackerService.HistoryView.SUMMARY);
    var afterHit = service.getHistoryCacheStats();
    assertEquals(2, afterHit.entries());
    assertEquals(1L, afterHit.hits());
    assertEquals(1L, afterHit.misses());
    assertEquals(50.0, afterHit.hitRatePercent());

    service.approveMetroPrice("2026-09-21", "Dallas-Fort Worth", "ok");
    var afterInvalidate = service.getHistoryCacheStats();
    assertEquals(0, afterInvalidate.entries());
    assertEquals(1L, afterInvalidate.generation());
    assertEquals(1L, afterInvalidate.hits());
    assertEquals(1L, afterInvalidate.misses());

    service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL);
    var afterRebuild = service.getHistoryCacheStats();
    assertEquals(2, afterRebuild.entries());
    assertEquals(1L, afterRebuild.hits());
    assertEquals(2L, afterRebuild.misses());
    assertEquals(33.3, afterRebuild.hitRatePercent());
    assertEquals(1L, afterRebuild.generation());
  }

  @Test
  void doesNotAdvanceLastRefreshedAtWhenStaleBuildIsInvalidatedConcurrently() {
    var repository = mock(CanesBoxPriceSnapshotRepository.class);
    var dallas = target("Dallas-Fort Worth", "101");
    var collectedOn = Instant.parse("2026-09-21T12:00:00Z");
    var snap = completeSnapshot("2026-09-21", collectedOn, dallas);
    var service = service(
        repository, mock(CanesBoxPriceClient.class), properties(dallas), collectedOn, coordinatorThatRunsWork());
    when(repository.findById("2026-09-21")).thenReturn(Optional.of(snap));
    when(repository.save(any(CanesBoxPriceSnapshot.class))).thenAnswer(inv -> inv.getArgument(0));
    when(repository.findAllByOrderByWeekStartDateDesc()).thenAnswer(inv -> {
      service.approveMetroPrice("2026-09-21", "Dallas-Fort Worth", "concurrent update");
      return List.of(snap);
    });

    service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL);

    var stats = service.getHistoryCacheStats();
    assertEquals(0, stats.entries());
    assertEquals(1L, stats.generation());
    assertEquals(1L, stats.misses());
    assertNull(stats.lastRefreshedAt());
  }

  private CanesBoxPriceSnapshot snapshot(String weekStartDate, String averagePrice) {
    var snapshot = new CanesBoxPriceSnapshot();
    snapshot.setId(weekStartDate);
    snapshot.setWeekStartDate(weekStartDate);
    snapshot.setAveragePrice(new BigDecimal(averagePrice));
    snapshot.setSuccessfulMetroCount(15);
    snapshot.setTotalMetroCount(15);
    snapshot.setMetroPrices(List.of());
    return snapshot;
  }

  private static class StubCanesBoxPriceClient implements CanesBoxPriceClient {
    private final List<CanesBoxMetroPrice> prices;
    private final AtomicInteger index = new AtomicInteger();

    StubCanesBoxPriceClient(List<CanesBoxMetroPrice> prices) {
      this.prices = prices;
    }

    @Override
    public CanesBoxMetroPrice fetchBoxComboPrice(CanesBoxTrackerProperties.MetroTarget target) {
      return prices.stream()
          .filter(price -> target.getMetroName().equals(price.getMetroName()))
          .findFirst()
          .orElseGet(() -> prices.get(index.getAndIncrement()));
    }
  }
}
