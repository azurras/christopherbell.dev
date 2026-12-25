package dev.christopherbell.configuration;

import dev.christopherbell.sharedfolder.api.SharedFolderProperties;
import dev.christopherbell.sharedfolder.api.SharedFolderMediaProperties;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.env.PropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;
import org.springframework.util.unit.DataSize;

class SharedFolderPropertiesTest {
  private static final YamlPropertySourceLoader YAML_LOADER = new YamlPropertySourceLoader();

  @Test
  void bindsDefaultLimitsAndRetentionWindows() throws IOException {
    SharedFolderProperties properties = bindProfile(null);

    assertThat(properties.maxUpload()).isEqualTo(DataSize.ofGigabytes(10));
    assertThat(properties.uploadChunk()).isEqualTo(DataSize.ofMegabytes(8));
    assertThat(properties.minimumFreeSpace()).isEqualTo(DataSize.ofGigabytes(100));
    assertThat(properties.transcodeCacheLimit()).isEqualTo(DataSize.ofGigabytes(250));
    assertThat(properties.recycleRetention()).isEqualTo(Duration.ofDays(30));
    assertThat(properties.auditRetention()).isEqualTo(Duration.ofDays(180));
    assertThat(properties.enabled()).isFalse();
  }

  @Test
  void localAndTestProfilesUseBuildOwnedRoots() throws IOException {
    assertThat(bindProfile("local").root())
        .isEqualTo(Path.of("build/shared-folder/local/shared"));
    assertThat(bindProfile("local").systemRoot())
        .isEqualTo(Path.of("build/shared-folder/local/system"));
    assertThat(bindProfile("test").root())
        .isEqualTo(Path.of("build/shared-folder/test/shared"));
    assertThat(bindProfile("test").systemRoot())
        .isEqualTo(Path.of("build/shared-folder/test/system"));
  }

  @Test
  void productionProfileBindsConfiguredStorageRoots() throws IOException {
    StandardEnvironment environment = environment("prod");
    environment.getPropertySources().addFirst(new MapPropertySource("configuredFolders", Map.of(
        "APP_SHARED_FOLDER_ROOT", "custom/shared",
        "APP_SHARED_FOLDER_SYSTEM_ROOT", "custom/private")));
    SharedFolderProperties properties = Binder.get(environment)
        .bind("app.shared-folder", SharedFolderProperties.class).get();

    assertThat(properties.root()).isEqualTo(Path.of("custom/shared"));
    assertThat(properties.systemRoot()).isEqualTo(Path.of("custom/private"));
  }

  @Test
  void bindsBoundedMediaQueueAndProgressiveDeliveryDefaults() throws IOException {
    StandardEnvironment environment = environment(null);
    SharedFolderMediaProperties media = Binder.get(environment)
        .bind("app.shared-folder.media", SharedFolderMediaProperties.class)
        .orElseThrow(() -> new AssertionError("shared-folder media configuration was not bound"));

    assertThat(media.queueCapacity()).isEqualTo(8);
    assertThat(media.perAccountQueueCapacity()).isEqualTo(2);
    assertThat(media.jobTimeout()).isEqualTo(Duration.ofHours(2));
    assertThat(media.progressivePollInterval()).isEqualTo(Duration.ofMillis(250));
    assertThat(media.progressiveIdleTimeout()).isEqualTo(Duration.ofSeconds(30));
    assertThat(media.initialBuffer()).isEqualTo(DataSize.ofMegabytes(2));
    assertThat(media.maxOutput()).isEqualTo(DataSize.ofGigabytes(50));
  }

  private SharedFolderProperties bindProfile(String profile) throws IOException {
    StandardEnvironment environment = environment(profile);

    return Binder.get(environment)
        .bind("app.shared-folder", SharedFolderProperties.class)
        .orElseThrow(() -> new AssertionError("shared-folder configuration was not bound"));
  }

  private StandardEnvironment environment(String profile) throws IOException {
    StandardEnvironment environment = new StandardEnvironment();
    MutablePropertySources sources = environment.getPropertySources();
    addFirst(sources, load("application.yml"));
    if (profile != null) {
      addFirst(sources, load("application-" + profile + ".yml"));
    }

    return environment;
  }

  private List<PropertySource<?>> load(String resourceName) throws IOException {
    return YAML_LOADER.load(resourceName, new ClassPathResource(resourceName));
  }

  private void addFirst(MutablePropertySources sources, List<PropertySource<?>> propertySources) {
    for (int index = propertySources.size() - 1; index >= 0; index--) {
      sources.addFirst(propertySources.get(index));
    }
  }
}
