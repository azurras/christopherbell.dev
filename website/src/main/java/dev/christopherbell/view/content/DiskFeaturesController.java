package dev.christopherbell.view.content;

import org.springframework.core.env.Environment;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Publishes only the effective feature visibility needed by the browser. */
@RestController
public class DiskFeaturesController {
  private final Environment environment;

  public DiskFeaturesController(Environment environment) {
    this.environment = environment;
  }

  @GetMapping("/api/disk-features")
  public ResponseEntity<Availability> availability() {
    boolean visible = enabled("app.disk-features.backend-enabled")
        && enabled("app.disk-features.frontend-enabled");
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Availability(
        visible && enabled("app.music.enabled"), visible && enabled("app.shared-folder.enabled")));
  }

  private boolean enabled(String key) {
    return environment.getProperty(key, Boolean.class, false);
  }

  public record Availability(boolean music, boolean sharedFolder) {}
}
