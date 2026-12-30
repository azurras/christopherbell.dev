package dev.christopherbell.admin.health;

import static dev.christopherbell.libs.api.APIVersion.V20260729;

import dev.christopherbell.libs.api.model.Response;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Exposes admin-only live runtime telemetry for the Back Office Operations panel.
 */
@RequiredArgsConstructor
@RequestMapping("/api/admin/telemetry")
@RestController
public class AdminTelemetryController {
  private final AdminTelemetryService adminTelemetryService;

  @GetMapping(value = V20260729, produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<AdminTelemetry>> getTelemetry() {
    AdminTelemetry telemetry = adminTelemetryService.captureSnapshot();
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noStore())
        .body(Response.<AdminTelemetry>builder()
            .payload(telemetry)
            .success(true)
            .build());
  }
}
