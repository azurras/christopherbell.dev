package dev.christopherbell.configuration;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.context.support.GenericApplicationContext;
import org.springframework.mock.env.MockEnvironment;

class DiskFeaturesApplicationContextInitializerTest {
  @Test
  void disabledMasterOverridesBothIndividualFeatureFlags() {
    verifyFeatureFlags(false, false);
  }

  @Test
  void enabledMasterPreservesBothIndividualFeatureFlags() {
    verifyFeatureFlags(true, true);
  }

  private void verifyFeatureFlags(boolean masterEnabled, boolean expectedFeatureEnabled) {
    var environment = new MockEnvironment()
        .withProperty("app.disk-features.backend-enabled", Boolean.toString(masterEnabled))
        .withProperty("app.music.enabled", "true")
        .withProperty("app.shared-folder.enabled", "true");
    try (var context = new GenericApplicationContext()) {
      context.setEnvironment(environment);

      new DiskFeaturesApplicationContextInitializer().initialize(context);

      assertThat(environment.getProperty("app.music.enabled", Boolean.class))
          .isEqualTo(expectedFeatureEnabled);
      assertThat(environment.getProperty("app.shared-folder.enabled", Boolean.class))
          .isEqualTo(expectedFeatureEnabled);
    }
  }
}
