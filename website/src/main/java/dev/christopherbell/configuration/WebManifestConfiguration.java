package dev.christopherbell.configuration;

import org.springframework.boot.web.server.MimeMappings;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.boot.web.server.servlet.ConfigurableServletWebServerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Configures servlet MIME mappings required by static browser assets. */
@Configuration(proxyBeanMethods = false)
public class WebManifestConfiguration {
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
}
