package dev.christopherbell.configuration;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.web.server.MimeMappings;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.boot.web.server.servlet.ConfigurableServletWebServerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Rejects media requests before controllers can begin disk-backed operations. */
@Configuration(proxyBeanMethods = false)
public class DiskFeaturesWebConfiguration implements WebMvcConfigurer {
  private final Environment environment;

  public DiskFeaturesWebConfiguration(Environment environment) {
    this.environment = environment;
  }

  /** Maps {@code .webmanifest} static files to {@code application/manifest+json}. */
  @Bean
  public WebServerFactoryCustomizer<ConfigurableServletWebServerFactory>
      webManifestMimeTypeCustomizer() {
    return factory -> {
      MimeMappings mappings = new MimeMappings(MimeMappings.DEFAULT);
      mappings.add("webmanifest", "application/manifest+json");
      factory.setMimeMappings(mappings);
    };
  }

  @Override
  public void addInterceptors(InterceptorRegistry registry) {
    boolean backendEnabled =
        environment.getProperty("app.disk-features.backend-enabled", Boolean.class, false);
    boolean frontendEnabled =
        environment.getProperty("app.disk-features.frontend-enabled", Boolean.class, false);
    boolean musicEnabled = backendEnabled
        && environment.getProperty("app.music.enabled", Boolean.class, false);
    boolean sharedFolderEnabled = backendEnabled
        && environment.getProperty("app.shared-folder.enabled", Boolean.class, false);
    if (!musicEnabled) {
      registry.addInterceptor(new DisabledDiskFeature()).addPathPatterns("/api/music/**");
    }
    if (!sharedFolderEnabled) {
      registry.addInterceptor(new DisabledDiskFeature()).addPathPatterns("/api/shared-folder/**");
    }
    if (!musicEnabled || !frontendEnabled) {
      registry.addInterceptor(new DisabledDiskFeature()).addPathPatterns("/music");
    }
    if (!sharedFolderEnabled || !frontendEnabled) {
      registry.addInterceptor(new DisabledDiskFeature()).addPathPatterns("/shared");
    }
  }

  private static final class DisabledDiskFeature implements HandlerInterceptor {
    @Override
    public boolean preHandle(
        HttpServletRequest request, HttpServletResponse response, Object handler) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND);
    }
  }
}
