package dev.christopherbell.configuration;

import java.util.Map;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.MapPropertySource;

/** Gives the backend master switch precedence over individual media feature settings. */
public final class DiskFeaturesApplicationContextInitializer
    implements ApplicationContextInitializer<ConfigurableApplicationContext> {
  @Override
  public void initialize(ConfigurableApplicationContext context) {
    var environment = context.getEnvironment();
    if (!environment.getProperty("app.disk-features.backend-enabled", Boolean.class, false)) {
      environment.getPropertySources().addFirst(new MapPropertySource("diskFeaturesDisabled",
          Map.of("app.music.enabled", false, "app.shared-folder.enabled", false)));
    }
  }
}
