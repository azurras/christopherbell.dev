package dev.christopherbell.configuration;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.dataformat.yaml.YAMLFactory;
import dev.christopherbell.configuration.filter.VersionedStaticAssetCacheFilter;
import dev.christopherbell.configuration.security.SecurityConfig;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.web.util.matcher.RequestMatcher;

class PublicDeliveryConfigurationTest {
  private static final Path RESOURCES = Path.of("src/main/resources");
  private static final ObjectMapper YAML = new ObjectMapper(new YAMLFactory());
  private static final Pattern LOCAL_ASSET_TAG = Pattern.compile(
      "<(?:link|script|img)\\b[^>]*(?<attribute>href|src)=\\\"(?<path>/(?:css|js|images)/[^\\\"]+)\\\"[^>]*>",
      Pattern.CASE_INSENSITIVE | Pattern.DOTALL);

  @Test
  void publicMetadataResourcesAreCanonicalAndParseable() throws Exception {
    var robots = Files.readString(RESOURCES.resolve("static/robots.txt"));
    assertThat(robots)
        .contains("User-agent: *", "Allow: /")
        .contains("Sitemap: https://www.christopherbell.dev/sitemap.xml");

    assertThat(RESOURCES.resolve("static/sitemap.xml")).doesNotExist();
  }

  @Test
  void publicMetadataOverridesTheLongLivedAssetCache() {
    var sitemaps = org.mockito.Mockito.mock(PublicSitemapService.class);
    org.mockito.Mockito.when(sitemaps.renderRoot()).thenReturn("<urlset/>");
    var controller = new PublicMetadataController(sitemaps);

    assertThat(controller.robots().getHeaders().getCacheControl()).isEqualTo("no-cache");
    assertThat(controller.sitemap().getHeaders().getCacheControl()).isEqualTo("no-cache");
    assertThat(isPublic("GET", "/sitemap-2.xml")).isTrue();
  }

  @Test
  void healthGroupsAreDetailFreeAndOnlyProbePathsArePublic() throws Exception {
    var configuration = applicationConfiguration();
    assertThat(configuration.at("/management/endpoints/web/exposure/include").asText())
        .isEqualTo("health,info");
    assertThat(configuration.at("/management/endpoint/health/show-details").asText())
        .isEqualTo("when-authorized");
    assertThat(configuration.at("/management/endpoint/health/roles").asText())
        .isEqualTo("ADMIN");
    assertThat(configuration.at("/management/endpoint/health/probes/enabled").asBoolean())
        .isTrue();
    assertThat(configuration.at("/management/endpoint/health/group/readiness/include").asText())
        .isEqualTo("readinessState,database");

    assertThat(isPublic("GET", "/actuator/health/liveness")).isTrue();
    assertThat(isPublic("GET", "/actuator/health/readiness")).isTrue();
    assertThat(isPublic("GET", "/actuator/health")).isFalse();
    assertThat(isPublic("GET", "/actuator/health/database")).isFalse();
  }

  @Test
  void infoIsPublicAndPublishesOnlyBuildIdentity() throws Exception {
    var configuration = applicationConfiguration();

    assertThat(List.of("env", "java", "os", "process", "ssl"))
        .allSatisfy(contributor -> assertThat(
            configuration.at("/management/info/" + contributor + "/enabled").asText())
            .isEqualTo("false"));
    assertThat(isPublic("GET", "/actuator/info")).isTrue();
    assertThat(isPublic("POST", "/actuator/info")).isFalse();
    assertThat(isPublic("GET", "/actuator/env")).isFalse();
  }

  @Test
  void productionWritesRollingStructuredJsonLogsBesideTheServiceLog() throws Exception {
    var configuration = YAML.readTree(RESOURCES.resolve("application-prod.yml").toFile());

    assertThat(configuration.at("/logging/file/name").asText())
        .isEqualTo("C:/ProgramData/christopherbell.dev/logs/application.json.log");
    assertThat(configuration.at("/logging/structured/format/file").asText()).isEqualTo("ecs");
    assertThat(configuration.at("/logging/structured/format/console").isMissingNode()).isTrue();
    assertThat(configuration.at("/logging/logback/rollingpolicy/max-file-size").asText())
        .isEqualTo("10MB");
    assertThat(configuration.at("/logging/logback/rollingpolicy/max-history").asInt())
        .isEqualTo(14);
    assertThat(configuration.at("/logging/logback/rollingpolicy/total-size-cap").asText())
        .isEqualTo("256MB");
  }

  @Test
  void consoleLogsCarryTheRequestCorrelationId() throws Exception {
    assertThat(applicationConfiguration().at("/logging/pattern/correlation").asText())
        .isEqualTo("[%X{requestId:-}] ");
  }

  @Test
  void virtualThreadsAndOriginCompressionAreConfiguredWithoutBufferingSse() throws Exception {
    var configuration = applicationConfiguration();

    assertThat(configuration.at("/spring/threads/virtual/enabled").asBoolean()).isTrue();
    assertThat(configuration.at("/server/compression/enabled").asBoolean()).isTrue();
    assertThat(configuration.at("/server/compression/min-response-size").asText()).isEqualTo("1KB");
    var mimeTypes = configuration.at("/server/compression/mime-types").asText();
    assertThat(List.of(mimeTypes.split(","))).containsExactly(
        "application/json",
        "text/html",
        "text/xml",
        "text/plain",
        "text/css",
        "text/javascript",
        "application/javascript",
        "image/svg+xml",
        "application/xml",
        "application/vnd.spring-boot.actuator.v3+json");
    assertThat(mimeTypes).doesNotContain("text/event-stream");
  }

  @Test
  void obsoleteMusicVendorAssetsAreRemoved() {
    var vendorDir = RESOURCES.resolve("static/vendor");

    assertThat(vendorDir.resolve("jsmediatags-3.9.7.min.js")).doesNotExist();
    assertThat(vendorDir.resolve("jsmediatags-3.9.7.LICENSE.md")).doesNotExist();
    assertThat(vendorDir.resolve("README.md")).doesNotExist();
  }

  @Test
  void staticAssetsUseContentScopedImmutableCaching() throws Exception {
    var configuration = applicationConfiguration();
    assertThat(configuration.at("/spring/web/resources/cache/cachecontrol/max-age").asText())
        .isEqualTo("1h");
    assertThat(configuration.at("/spring/web/resources/cache/cachecontrol/cache-public").asBoolean())
        .isTrue();
    assertThat(configuration.at("/spring/web/resources/cache/cachecontrol/immutable").isMissingNode())
        .isTrue();
    assertThat(configuration.at("/spring/web/resources/chain/strategy/fixed/enabled").asBoolean())
        .isTrue();
    assertThat(configuration.at("/spring/web/resources/chain/strategy/fixed/version").asText())
        .isEqualTo("${ASSET_VERSION:@staticAssetFingerprint@}");
    assertThat(configuration.at("/spring/web/resources/chain/strategy/fixed/paths").asText())
        .isEqualTo("/css/**,/js/**,/images/**,/vendor/**,/favicon.ico");
    assertThat(isPublic("GET", "/release-sha/css/main.css")).isTrue();
    assertThat(isPublic("GET", "/release-sha/js/app.js")).isTrue();
    assertThat(isPublic("GET", "/release-sha/images/previews/site.png")).isTrue();
    assertThat(isPublic("GET", "/vendor/jsmediatags-3.9.7.min.js")).isTrue();
    assertThat(isPublic("GET", "/release-sha/vendor/jsmediatags-3.9.7.min.js")).isTrue();
    assertThat(isPublic("GET", "/release-sha/favicon.ico")).isTrue();
    assertThat(isPublic("POST", "/release-sha/js/app.js")).isFalse();
  }

  @Test
  void packagedConfigurationEmbedsStaticAssetFingerprintAsFallback() throws Exception {
    try (var packagedConfiguration = getClass().getResourceAsStream("/application.yml")) {
      assertThat(packagedConfiguration).isNotNull();
      var configuration = YAML.readTree(packagedConfiguration);

      assertThat(configuration.at("/spring/web/resources/chain/strategy/fixed/version").asText())
          .matches("\\$\\{ASSET_VERSION:[0-9a-f]{20}}");
    }
  }

  @Test
  void onlyVersionedAssetsReceiveTheLongLivedImmutableDirective() throws Exception {
    var filter = new VersionedStaticAssetCacheFilter();
    var versionedResponse = filterResponse(filter, "GET", "/release-sha/js/app.js");
    var versionedVendorResponse = filterResponse(
        filter, "GET", "/release-sha/vendor/jsmediatags-3.9.7.min.js");
    var unversionedResponse = filterResponse(filter, "GET", "/js/app.js");

    assertThat(versionedResponse.getHeader("Cache-Control"))
        .isEqualTo("max-age=31536000, public, immutable");
    assertThat(versionedVendorResponse.getHeader("Cache-Control"))
        .isEqualTo("max-age=31536000, public, immutable");
    assertThat(unversionedResponse.getHeader("Cache-Control"))
        .isEqualTo("max-age=3600, public");
  }

  @Test
  void everyTemplateLocalAssetUsesAThymeleafVersionedUrl() throws IOException {
    try (Stream<Path> paths = Files.walk(RESOURCES.resolve("templates"))) {
      var missingVersionedUrl = paths
          .filter(path -> path.toString().endsWith(".html"))
          .flatMap(this::unversionedAssetTags)
          .toList();

      assertThat(missingVersionedUrl).isEmpty();
    }
  }

  private Stream<String> unversionedAssetTags(Path path) {
    try {
      var content = Files.readString(path);
      var matcher = LOCAL_ASSET_TAG.matcher(content);
      var failures = Stream.<String>builder();
      while (matcher.find()) {
        var attribute = matcher.group("attribute").toLowerCase();
        var assetPath = matcher.group("path");
        var tag = matcher.group();
        if (!tag.contains("th:" + attribute + "=\"@{" + assetPath + "}\"")) {
          failures.add(path + ": " + tag.replaceAll("\\s+", " "));
        }
      }
      return failures.build();
    } catch (IOException error) {
      throw new IllegalStateException("Cannot inspect template " + path, error);
    }
  }

  private JsonNode applicationConfiguration() throws IOException {
    return YAML.readTree(RESOURCES.resolve("application.yml").toFile());
  }

  private MockHttpServletResponse filterResponse(
      VersionedStaticAssetCacheFilter filter, String method, String path) throws Exception {
    var request = new MockHttpServletRequest(method, path);
    request.setServletPath(path);
    var response = new MockHttpServletResponse();
    filter.doFilter(request, response, (ignoredRequest, downstreamResponse) ->
        ((HttpServletResponse) downstreamResponse)
            .setHeader("Cache-Control", "max-age=3600, public"));
    return response;
  }

  private boolean isPublic(String method, String path) {
    var request = new MockHttpServletRequest(method, path);
    request.setServletPath(path);
    return publicMatchers().stream().anyMatch(matcher -> matcher.matches(request));
  }

  private List<RequestMatcher> publicMatchers() {
    return SecurityConfig.publicMatchersList();
  }
}
