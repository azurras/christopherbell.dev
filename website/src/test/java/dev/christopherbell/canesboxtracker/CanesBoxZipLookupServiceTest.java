package dev.christopherbell.canesboxtracker;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.canesboxtracker.model.CanesBoxStoreSample;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerProperties;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.api.exception.ServiceUnavailableException;
import dev.christopherbell.location.api.ZipCoordinateLookup;
import dev.christopherbell.location.api.ZipCoordinatePoint;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class CanesBoxZipLookupServiceTest {
  @Test
  void cachesResultsByNormalizedZipAndExpiresAfterTtl() throws Exception {
    var lookup = mock(ZipCoordinateLookup.class);
    var client = mock(CanesBoxPriceClient.class);
    var properties = new CanesBoxTrackerProperties();
    properties.setZipLookupCacheTtl(Duration.ofMinutes(15));
    properties.setZipLookupCacheMaxEntries(2);
    var now = new AtomicReference<>(Instant.parse("2026-12-26T16:00:00Z"));
    Clock mutableClock = new Clock() {
      @Override public ZoneId getZone() { return ZoneOffset.UTC; }
      @Override public Clock withZone(ZoneId zone) { return this; }
      @Override public Instant instant() { return now.get(); }
    };
    when(lookup.findCoordinateForZip("78701")).thenReturn(new ZipCoordinatePoint("78701", 30.27, -97.74));
    when(lookup.findCoordinateForZip("78701-1234")).thenReturn(new ZipCoordinatePoint("78701", 30.27, -97.74));
    when(client.fetchNearbyBoxComboPrices(30.27, -97.74)).thenReturn(List.of(
        new CanesBoxStoreSample("s1", "Store 1", "100 Main", new BigDecimal("12.99"), 1.2, "https://order.raisingcanes.com/location/s1/menu"),
        new CanesBoxStoreSample("s2", "Store 2", "200 Oak", new BigDecimal("13.50"), 2.4, "https://order.raisingcanes.com/location/s2/menu")));
    var service = new CanesBoxZipLookupService(lookup, client, properties, mutableClock);

    var first = service.lookupByZip("78701");
    var second = service.lookupByZip("78701-1234");
    now.set(now.get().plus(Duration.ofMinutes(16)));
    var third = service.lookupByZip("78701");

    assertFalse(first.cached());
    assertEquals(new BigDecimal("13.25"), first.averagePrice());
    assertEquals(new BigDecimal("12.99"), first.minPrice());
    assertEquals(new BigDecimal("13.50"), first.maxPrice());
    assertEquals(2, first.sampleCount());
    assertTrue(second.cached());
    assertFalse(third.cached());
    verify(client, times(2)).fetchNearbyBoxComboPrices(30.27, -97.74);
  }

  @Test
  void cachesZeroStoreResultAndEvictsOldestBeyondMaxEntries() throws Exception {
    var lookup = mock(ZipCoordinateLookup.class);
    var client = mock(CanesBoxPriceClient.class);
    var properties = new CanesBoxTrackerProperties();
    properties.setZipLookupCacheTtl(Duration.ofMinutes(15));
    properties.setZipLookupCacheMaxEntries(1);
    when(lookup.findCoordinateForZip("00001")).thenReturn(new ZipCoordinatePoint("00001", 10.0, 20.0));
    when(lookup.findCoordinateForZip("00002")).thenReturn(new ZipCoordinatePoint("00002", 11.0, 21.0));
    when(client.fetchNearbyBoxComboPrices(10.0, 20.0)).thenReturn(List.of());
    when(client.fetchNearbyBoxComboPrices(11.0, 21.0)).thenReturn(List.of());
    var service = new CanesBoxZipLookupService(
        lookup, client, properties, Clock.fixed(Instant.parse("2026-12-26T16:00:00Z"), ZoneOffset.UTC));

    var empty = service.lookupByZip("00001");
    assertEquals(0, empty.sampleCount());
    assertNull(empty.averagePrice());
    service.lookupByZip("00002");
    var evictedRefetch = service.lookupByZip("00001");

    assertFalse(evictedRefetch.cached());
    verify(client, times(2)).fetchNearbyBoxComboPrices(10.0, 20.0);
  }

  @Test
  void propagatesValidationAndNotFoundAndWrapsUpstreamFailuresWithoutCaching() throws Exception {
    var lookup = mock(ZipCoordinateLookup.class);
    var client = mock(CanesBoxPriceClient.class);
    var properties = new CanesBoxTrackerProperties();
    when(lookup.findCoordinateForZip("bad")).thenThrow(new InvalidRequestException("invalid"));
    when(lookup.findCoordinateForZip("99999")).thenThrow(new ResourceNotFoundException("missing"));
    when(lookup.findCoordinateForZip("78701")).thenReturn(new ZipCoordinatePoint("78701", 30.27, -97.74));
    when(client.fetchNearbyBoxComboPrices(30.27, -97.74))
        .thenThrow(new IOException("upstream down"))
        .thenReturn(List.of());
    var service = new CanesBoxZipLookupService(
        lookup, client, properties, Clock.fixed(Instant.parse("2026-12-26T16:00:00Z"), ZoneOffset.UTC));

    assertThrows(InvalidRequestException.class, () -> service.lookupByZip("bad"));
    assertThrows(ResourceNotFoundException.class, () -> service.lookupByZip("99999"));
    assertThrows(ServiceUnavailableException.class, () -> service.lookupByZip("78701"));
    var recovered = service.lookupByZip("78701");
    assertFalse(recovered.cached());
    verify(client, times(2)).fetchNearbyBoxComboPrices(30.27, -97.74);
  }
}
