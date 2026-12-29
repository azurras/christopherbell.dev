package dev.christopherbell.canesboxtracker;

import dev.christopherbell.canesboxtracker.model.CanesBoxCollectorHealth;
import dev.christopherbell.canesboxtracker.model.CanesBoxCollectorHealthStatus;
import dev.christopherbell.canesboxtracker.model.CanesBoxMetroIssue;
import dev.christopherbell.canesboxtracker.model.CanesBoxStoreSample;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerHistory;
import dev.christopherbell.canesboxtracker.model.CanesBoxWeeklyPriceDetail;
import dev.christopherbell.canesboxtracker.model.CanesBoxZipLookupResult;
import dev.christopherbell.configuration.security.ControllerSliceMethodSecurityTestConfig;
import dev.christopherbell.libs.api.controller.ControllerExceptionHandler;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.api.exception.ServiceUnavailableException;
import dev.christopherbell.permission.PermissionService;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(CanesBoxTrackerController.class)
@Import({ControllerExceptionHandler.class, ControllerSliceMethodSecurityTestConfig.class})
@DisplayName("Raising Canes Box Index controller")
class CanesBoxTrackerControllerTest {
  @Autowired private MockMvc mockMvc;
  @MockitoBean(name = "permissionService") private PermissionService permissionService;
  @MockitoBean private CanesBoxTrackerService service;
  @MockitoBean private CanesBoxZipLookupService zipLookupService;

  @Test
  void publicNearbyZipLookupReturnsStoresAndMapsErrors() throws Exception {
    var result = new CanesBoxZipLookupResult(
        "78701",
        30.27,
        -97.74,
        new BigDecimal("12.99"),
        new BigDecimal("12.99"),
        new BigDecimal("12.99"),
        1,
        Instant.parse("2026-12-26T16:00:00Z"),
        false,
        List.of(new CanesBoxStoreSample(
            "store-1", "Raising Cane's #1", "100 Main St", new BigDecimal("12.99"), 1.5,
            "https://order.raisingcanes.com/location/store-1/menu")));
    when(zipLookupService.lookupByZip("78701")).thenReturn(result);
    when(zipLookupService.lookupByZip("bad")).thenThrow(new InvalidRequestException("invalid zip"));
    when(zipLookupService.lookupByZip("99999")).thenThrow(new ResourceNotFoundException("not found"));
    when(zipLookupService.lookupByZip("78702"))
        .thenThrow(new ServiceUnavailableException("down", new RuntimeException("boom")));

    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/nearby/zip/78701"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.zipCode").value("78701"))
        .andExpect(jsonPath("$.payload.sampleCount").value(1))
        .andExpect(jsonPath("$.payload.stores[0].restaurantRef").value("store-1"));
    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/nearby/zip/bad"))
        .andExpect(status().isBadRequest());
    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/nearby/zip/99999"))
        .andExpect(status().isNotFound());
    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/nearby/zip/78702"))
        .andExpect(status().isServiceUnavailable());
  }

  @Test
  void publicHistoryReturnsWeeklyPriceHistory() throws Exception {
    var latest = new CanesBoxWeeklyPriceDetail(
        "2026-06-01",
        Instant.parse("2026-06-04T12:00:00Z"),
        new BigDecimal("13.24"),
        "USD",
        14,
        15,
        14,
        0,
        1,
        List.of());
    var cached = new CanesBoxTrackerService.CachedHistoryView(
        new CanesBoxTrackerHistory(latest, List.of(latest)),
        "W/\"0123456789abcdef0123456789abcdef\"");
    when(service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL)).thenReturn(cached);

    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/history"))
        .andExpect(status().isOk())
        .andExpect(header().string("ETag", cached.etag()))
        .andExpect(header().string("Cache-Control", "public, max-age=60, stale-while-revalidate=300"))
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.latest.weekStartDate").value("2026-06-01"))
        .andExpect(jsonPath("$.payload.latest.averagePrice").value(13.24))
        .andExpect(jsonPath("$.payload.latest.successfulMetroCount").value(14))
        .andExpect(jsonPath("$.payload.latest.verifiedMetroCount").value(14))
        .andExpect(jsonPath("$.payload.weeks[0].currency").value("USD"));
  }

  @Test
  void publicHistorySupportsSummaryViewConditional304AndRejectsUnknownView() throws Exception {
    var latest = detail("2026-06-08");
    var summaryTag = "W/\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"";
    var summary = new CanesBoxTrackerService.CachedHistoryView(
        new CanesBoxTrackerHistory(latest, List.of(latest)), summaryTag);
    when(service.getCachedHistory(CanesBoxTrackerService.HistoryView.SUMMARY)).thenReturn(summary);
    when(service.getCachedHistory(CanesBoxTrackerService.HistoryView.FULL)).thenReturn(
        new CanesBoxTrackerService.CachedHistoryView(
            new CanesBoxTrackerHistory(latest, List.of(latest)),
            "W/\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\""));

    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/history").param("view", "SUMMARY"))
        .andExpect(status().isOk())
        .andExpect(header().string("ETag", summaryTag))
        .andExpect(header().string("Cache-Control", "public, max-age=60, stale-while-revalidate=300"));
    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/history").param("view", ""))
        .andExpect(status().isOk())
        .andExpect(header().string("ETag", "W/\"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\""));
    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/history").param("view", "full"))
        .andExpect(status().isOk());

    for (String headerValue : List.of(
        summaryTag,
        "\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"",
        "\"other\", " + summaryTag,
        "*")) {
      mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/history")
              .param("view", "summary")
              .header("If-None-Match", headerValue))
          .andExpect(status().isNotModified())
          .andExpect(header().string("ETag", summaryTag))
          .andExpect(header().string("Cache-Control", "public, max-age=60, stale-while-revalidate=300"))
          .andExpect(content().string(""));
    }

    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/history")
            .param("view", "summary")
            .header("If-None-Match", "W/\"different\""))
        .andExpect(status().isOk())
        .andExpect(header().string("ETag", summaryTag));

    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/history").param("view", "bogus"))
        .andExpect(status().isBadRequest());
  }

  @Test
  @WithMockUser
  void adminHealthReturnsSanitizedCollectorHealthForAdmins() throws Exception {
    var health = new CanesBoxCollectorHealth(
        CanesBoxCollectorHealthStatus.DEGRADED,
        "2026-06-01",
        Instant.parse("2026-06-04T12:00:00Z"),
        50,
        50,
        48,
        47,
        1,
        2,
        2,
        141,
        150,
        new BigDecimal("94.0"),
        "SNAPSHOT",
        "DEGRADED",
        Instant.parse("2026-06-04T12:00:00Z"),
        Instant.parse("2026-06-04T12:00:00Z"),
        "WAF_OR_FORBIDDEN",
        List.of(new CanesBoxMetroIssue(
            "Phoenix", "AZ", "FAILED", "EXCLUDED", "NONE", "WAF_OR_FORBIDDEN",
            "HTTP 403 forbidden")));
    when(permissionService.hasAuthority("ADMIN")).thenReturn(true);
    when(service.getCollectorHealth()).thenReturn(health);

    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/admin/health"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.status").value("DEGRADED"))
        .andExpect(jsonPath("$.payload.weekStartDate").value("2026-06-01"))
        .andExpect(jsonPath("$.payload.sampledStoreCount").value(141))
        .andExpect(jsonPath("$.payload.targetStoreCount").value(150))
        .andExpect(jsonPath("$.payload.storeYieldPercent").value(94.0))
        .andExpect(jsonPath("$.payload.lastRunSource").value("SNAPSHOT"))
        .andExpect(jsonPath("$.payload.issues[0].category").value("WAF_OR_FORBIDDEN"));
  }

  @Test
  @WithMockUser
  void adminHealthRejectsNonAdmins() throws Exception {
    when(permissionService.hasAuthority("ADMIN")).thenReturn(false);

    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/admin/health"))
        .andExpect(status().isForbidden());
  }

  @Test
  void adminHealthRejectsUnauthenticatedRequests() throws Exception {
    mockMvc.perform(get("/api/canes-box-tracker/2026-06-04/admin/health"))
        .andExpect(status().isUnauthorized());
  }

  @Test
  @WithMockUser
  void adminCollectPullsNewBoxIndexSnapshot() throws Exception {
    var detail = new CanesBoxWeeklyPriceDetail(
        "2026-06-01",
        Instant.parse("2026-06-04T12:00:00Z"),
        new BigDecimal("13.24"),
        "USD",
        14,
        15,
        14,
        0,
        1,
        List.of());
    when(permissionService.hasAuthority("ADMIN")).thenReturn(true);
    when(service.collectCurrentWeekForAdmin()).thenReturn(detail);

    mockMvc.perform(post("/api/canes-box-tracker/2026-06-04/collect")
            .with(csrf()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.weekStartDate").value("2026-06-01"))
        .andExpect(jsonPath("$.payload.averagePrice").value(13.24))
        .andExpect(jsonPath("$.payload.successfulMetroCount").value(14))
        .andExpect(jsonPath("$.payload.verifiedMetroCount").value(14))
        .andExpect(jsonPath("$.payload.totalMetroCount").value(15));
  }

  @Test
  @WithMockUser
  void adminCollectRejectsNonAdmins() throws Exception {
    when(permissionService.hasAuthority("ADMIN")).thenReturn(false);

    mockMvc.perform(post("/api/canes-box-tracker/2026-06-04/collect")
            .with(csrf()))
        .andExpect(status().isForbidden());
  }

  @Test
  @WithMockUser
  void adminApprovePromotesProvisionalMetroPrice() throws Exception {
    var detail = detail("2026-06-01");
    when(permissionService.hasAuthority("ADMIN")).thenReturn(true);
    when(service.approveMetroPrice(eq("2026-06-01"), eq("Dallas-Fort Worth"), eq("Receipt checked.")))
        .thenReturn(detail);

    mockMvc.perform(post("/api/canes-box-tracker/2026-06-04/2026-06-01/metros/Dallas-Fort Worth/approve")
            .with(csrf())
            .contentType("application/json")
            .content("{\"note\":\"Receipt checked.\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.payload.weekStartDate").value("2026-06-01"))
        .andExpect(jsonPath("$.payload.verifiedMetroCount").value(14));
  }

  @Test
  @WithMockUser
  void adminRejectExcludesMetroPrice() throws Exception {
    var detail = detail("2026-06-01");
    when(permissionService.hasAuthority("ADMIN")).thenReturn(true);
    when(service.rejectMetroPrice(eq("2026-06-01"), eq("Dallas-Fort Worth"), eq("Stale menu.")))
        .thenReturn(detail);

    mockMvc.perform(post("/api/canes-box-tracker/2026-06-04/2026-06-01/metros/Dallas-Fort Worth/reject")
            .with(csrf())
            .contentType("application/json")
            .content("{\"note\":\"Stale menu.\"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.payload.weekStartDate").value("2026-06-01"));
  }

  @Test
  @WithMockUser
  void adminManualPriceCreatesVerifiedDatapoint() throws Exception {
    var detail = detail("2026-06-01");
    when(permissionService.hasAuthority("ADMIN")).thenReturn(true);
    when(service.recordManualVerifiedPrice(eq("Dallas-Fort Worth"), any(BigDecimal.class), eq("https://receipt.example/dallas"), eq("Receipt checked.")))
        .thenReturn(detail);

    mockMvc.perform(post("/api/canes-box-tracker/2026-06-04/manual-prices")
            .with(csrf())
            .contentType("application/json")
            .content("""
                {
                  "metroName": "Dallas-Fort Worth",
                  "price": 12.49,
                  "sourceUrl": "https://receipt.example/dallas",
                  "note": "Receipt checked."
                }
                """))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.payload.weekStartDate").value("2026-06-01"))
        .andExpect(jsonPath("$.payload.averagePrice").value(13.24));
  }

  @Test
  @WithMockUser
  void adminManualPriceRejectsInvalidPayloadBeforeService() throws Exception {
    when(permissionService.hasAuthority("ADMIN")).thenReturn(true);

    mockMvc.perform(post("/api/canes-box-tracker/2026-06-04/manual-prices")
            .with(csrf())
            .contentType("application/json")
            .content("""
                {
                  "metroName": "",
                  "price": -1.00,
                  "sourceUrl": ""
                }
                """))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.success").value(false));

    verify(service, never()).recordManualVerifiedPrice(any(), any(), any(), any());
  }

  @Test
  @WithMockUser
  void adminApproveRejectsOversizedNoteBeforeService() throws Exception {
    when(permissionService.hasAuthority("ADMIN")).thenReturn(true);
    var note = "n".repeat(501);

    mockMvc.perform(post("/api/canes-box-tracker/2026-06-04/2026-06-01/metros/Dallas-Fort Worth/approve")
            .with(csrf())
            .contentType("application/json")
            .content("{\"note\":\"" + note + "\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.success").value(false));

    verify(service, never()).approveMetroPrice(any(), any(), any());
  }

  private CanesBoxWeeklyPriceDetail detail(String weekStartDate) {
    return new CanesBoxWeeklyPriceDetail(
        weekStartDate,
        Instant.parse("2026-06-04T12:00:00Z"),
        new BigDecimal("13.24"),
        "USD",
        14,
        15,
        14,
        0,
        1,
        List.of());
  }
}
