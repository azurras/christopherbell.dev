package dev.christopherbell.admin;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.christopherbell.admin.health.AdminTelemetry;
import dev.christopherbell.admin.health.AdminTelemetry.DatabaseHealthStatus;
import dev.christopherbell.admin.health.AdminTelemetry.DatabaseTelemetry;
import dev.christopherbell.admin.health.AdminTelemetry.JvmTelemetry;
import dev.christopherbell.admin.health.AdminTelemetry.StorageHealthStatus;
import dev.christopherbell.admin.health.AdminTelemetry.StorageTelemetry;
import dev.christopherbell.admin.health.AdminTelemetryController;
import dev.christopherbell.admin.health.AdminTelemetryService;
import dev.christopherbell.admin.health.PersistenceIdentity;
import dev.christopherbell.configuration.security.ControllerSliceMethodSecurityTestConfig;
import dev.christopherbell.libs.api.APIVersion;
import dev.christopherbell.libs.api.controller.ControllerExceptionHandler;
import dev.christopherbell.libs.cache.CacheStats;
import dev.christopherbell.permission.PermissionService;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(AdminTelemetryController.class)
@Import({ControllerExceptionHandler.class, ControllerSliceMethodSecurityTestConfig.class})
class AdminTelemetryControllerTest {
  private static final String TELEMETRY_URL = "/api/admin/telemetry" + APIVersion.V20260729;

  @Autowired private MockMvc mockMvc;
  @MockitoBean(name = "permissionService") private PermissionService permissionService;
  @MockitoBean private AdminTelemetryService adminTelemetryService;

  @Test
  @DisplayName("Runtime telemetry: anonymous -> 401 in MockMvc slice")
  void getTelemetry_whenAnonymous_returnsUnauthorized() throws Exception {
    mockMvc.perform(get(TELEMETRY_URL))
        .andExpect(status().isUnauthorized());

    verifyNoInteractions(adminTelemetryService);
  }

  @Test
  @DisplayName("Runtime telemetry: non-admin -> 403")
  @WithMockUser(authorities = {"USER"})
  void getTelemetry_whenNonAdmin_returnsForbidden() throws Exception {
    when(permissionService.hasAuthority("ADMIN")).thenReturn(false);

    mockMvc.perform(get(TELEMETRY_URL))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.success").value(false));

    verifyNoInteractions(adminTelemetryService);
  }

  @Test
  @DisplayName("Runtime telemetry: admin -> 200 with no-store and payload")
  @WithMockUser(authorities = {"ADMIN"})
  void getTelemetry_whenAdmin_returnsNoStoreSnapshot() throws Exception {
    var capturedAt = Instant.parse("2026-12-29T20:00:00Z");
    var snapshot = new AdminTelemetry(
        capturedAt,
        new JvmTelemetry(128_000_000L, 256_000_000L, 512_000_000L, 25.0, 90L, "25", true, 24, 8),
        List.of(CacheStats.of("canesHistory", 2, 10L, 2L, 1L, capturedAt)),
        new StorageTelemetry("C:\\app", 40_000_000_000L, 100_000_000_000L, 60_000_000_000L, 60.0,
            StorageHealthStatus.OK),
        new DatabaseTelemetry(DatabaseHealthStatus.UP, 3L,
            new PersistenceIdentity("mongodb", "test", "legacy")));
    when(permissionService.hasAuthority("ADMIN")).thenReturn(true);
    when(adminTelemetryService.captureSnapshot()).thenReturn(snapshot);

    mockMvc.perform(get(TELEMETRY_URL))
        .andExpect(status().isOk())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, containsString("no-store")))
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.jvm.virtualThreadsEnabled").value(true))
        .andExpect(jsonPath("$.payload.jvm.liveThreadCount").value(24))
        .andExpect(jsonPath("$.payload.caches[0].name").value("canesHistory"))
        .andExpect(jsonPath("$.payload.caches[0].hitRatePercent").value(83.3))
        .andExpect(jsonPath("$.payload.storage.status").value("OK"))
        .andExpect(jsonPath("$.payload.database.status").value("UP"))
        .andExpect(jsonPath("$.payload.database.latencyMs").value(3))
        .andExpect(jsonPath("$.payload.database.identity.database").value("test"));

    verify(adminTelemetryService).captureSnapshot();
  }
}
