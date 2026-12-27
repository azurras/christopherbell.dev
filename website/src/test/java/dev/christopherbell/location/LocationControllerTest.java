package dev.christopherbell.location;

import dev.christopherbell.configuration.security.ControllerSliceMethodSecurityTestConfig;
import dev.christopherbell.libs.api.controller.ControllerExceptionHandler;
import dev.christopherbell.location.model.ZipCoordinateImportResult;
import dev.christopherbell.location.zip.LocationController;
import dev.christopherbell.location.zip.ZipCoordinateService;
import dev.christopherbell.permission.PermissionService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(LocationController.class)
@Import({ControllerExceptionHandler.class, ControllerSliceMethodSecurityTestConfig.class})
@DisplayName("Location controller")
class LocationControllerTest {
  @Autowired private MockMvc mockMvc;
  @MockitoBean(name = "permissionService") private PermissionService permissionService;
  @MockitoBean private ZipCoordinateService zipCoordinateService;

  @Test
  @WithMockUser(authorities = {"USER"})
  void removedPublicZipLookupEndpointReturnsNotFound() throws Exception {
    mockMvc.perform(get("/api/location/zip/78701"))
        .andExpect(status().isNotFound());

    verifyNoInteractions(zipCoordinateService);
  }

  @Test
  @WithMockUser(authorities = {"ADMIN"})
  void adminCanImportCensusZipCoordinates() throws Exception {
    when(permissionService.hasAuthority(eq("ADMIN"))).thenReturn(true);
    when(zipCoordinateService.importCensusZipCoordinates())
        .thenReturn(ZipCoordinateImportResult.builder()
            .processed(3)
            .created(1)
            .updated(1)
            .unchanged(1)
            .deleted(1)
            .source("Census Gazetteer ZCTA")
            .sourceYear(2025)
            .build());

    mockMvc.perform(post("/api/location/zip/import/census")
            .with(csrf()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.processed").value(3))
        .andExpect(jsonPath("$.payload.created").value(1))
        .andExpect(jsonPath("$.payload.updated").value(1))
        .andExpect(jsonPath("$.payload.unchanged").value(1))
        .andExpect(jsonPath("$.payload.deleted").value(1));

    verify(zipCoordinateService).importCensusZipCoordinates();
  }
}
