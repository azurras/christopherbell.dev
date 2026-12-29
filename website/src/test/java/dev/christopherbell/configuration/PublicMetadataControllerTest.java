package dev.christopherbell.configuration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class PublicMetadataControllerTest {
  private static final String INITIAL_SITEMAP = "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\"/>";
  private static final String UPDATED_SITEMAP =
      "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\"><url><loc>https://www.christopherbell.dev/</loc></url></urlset>";
  private static final String SHARD_XML =
      "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\"><url><loc>https://www.christopherbell.dev/void</loc></url></urlset>";

  private PublicSitemapService sitemaps;
  private PublicMetadataController controller;
  private MockMvc mockMvc;

  @BeforeEach
  void setUp() {
    sitemaps = mock(PublicSitemapService.class);
    when(sitemaps.renderRoot()).thenReturn(INITIAL_SITEMAP);
    when(sitemaps.renderShard(1)).thenReturn(Optional.of(SHARD_XML));
    when(sitemaps.renderShard(99)).thenReturn(Optional.empty());
    controller = new PublicMetadataController(sitemaps);
    mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
  }

  @Test
  void robotsReturnsDeterministicWeakEtagAndNoCache() throws Exception {
    byte[] expectedBytes = Files.readAllBytes(Path.of("src/main/resources/static/robots.txt"));
    String expectedTag = expectedWeakEtag(expectedBytes);

    mockMvc.perform(get("/robots.txt"))
        .andExpect(status().isOk())
        .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_PLAIN))
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache"))
        .andExpect(header().string(HttpHeaders.ETAG, expectedTag))
        .andExpect(content().bytes(expectedBytes));
  }

  @ParameterizedTest
  @ValueSource(strings = {"exact", "strong", "wildcard", "list"})
  void robotsReturnsNotModifiedWithMatchingHeadersAndEmptyBody(String headerMode) throws Exception {
    String weakTag = controller.robots().getHeaders().getETag();
    assertThat(weakTag).isNotNull().startsWith("W/\"");
    String strongTag = weakTag.substring(2);
    String ifNoneMatch = switch (headerMode) {
      case "exact" -> weakTag;
      case "strong" -> strongTag;
      case "wildcard" -> "*";
      case "list" -> "\"other\", " + weakTag + ", W/\"another\"";
      default -> throw new IllegalArgumentException("Unexpected headerMode: " + headerMode);
    };

    mockMvc.perform(get("/robots.txt").header(HttpHeaders.IF_NONE_MATCH, ifNoneMatch))
        .andExpect(status().isNotModified())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache"))
        .andExpect(header().string(HttpHeaders.ETAG, weakTag))
        .andExpect(content().string(""));
  }

  @Test
  void robotsReturnsFullBodyWhenIfNoneMatchDoesNotMatch() throws Exception {
    String weakTag = controller.robots().getHeaders().getETag();

    mockMvc.perform(get("/robots.txt").header(HttpHeaders.IF_NONE_MATCH, "\"deadbeef\""))
        .andExpect(status().isOk())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache"))
        .andExpect(header().string(HttpHeaders.ETAG, weakTag))
        .andExpect(content().string(containsString("User-agent: *")));
  }

  @Test
  void sitemapSupportsConditionalGetAndRotatesEtagWhenContentChanges() throws Exception {
    String initialTag = expectedWeakEtag(INITIAL_SITEMAP.getBytes(StandardCharsets.UTF_8));
    String updatedTag = expectedWeakEtag(UPDATED_SITEMAP.getBytes(StandardCharsets.UTF_8));

    mockMvc.perform(get("/sitemap.xml"))
        .andExpect(status().isOk())
        .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_XML))
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache"))
        .andExpect(header().string(HttpHeaders.ETAG, initialTag))
        .andExpect(content().string(INITIAL_SITEMAP));

    mockMvc.perform(get("/sitemap.xml").header(HttpHeaders.IF_NONE_MATCH, initialTag))
        .andExpect(status().isNotModified())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache"))
        .andExpect(header().string(HttpHeaders.ETAG, initialTag))
        .andExpect(content().string(""));

    when(sitemaps.renderRoot()).thenReturn(UPDATED_SITEMAP);

    mockMvc.perform(get("/sitemap.xml").header(HttpHeaders.IF_NONE_MATCH, initialTag))
        .andExpect(status().isOk())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache"))
        .andExpect(header().string(HttpHeaders.ETAG, updatedTag))
        .andExpect(content().string(UPDATED_SITEMAP));
  }

  @Test
  void sitemapShardSupportsConditionalGetAndReturnsNotFoundWhenAbsent() throws Exception {
    String shardTag = expectedWeakEtag(SHARD_XML.getBytes(StandardCharsets.UTF_8));

    mockMvc.perform(get("/sitemap-1.xml"))
        .andExpect(status().isOk())
        .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_XML))
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache"))
        .andExpect(header().string(HttpHeaders.ETAG, shardTag))
        .andExpect(content().string(SHARD_XML));

    mockMvc.perform(get("/sitemap-1.xml").header(HttpHeaders.IF_NONE_MATCH, shardTag))
        .andExpect(status().isNotModified())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache"))
        .andExpect(header().string(HttpHeaders.ETAG, shardTag))
        .andExpect(content().string(""));

    mockMvc.perform(get("/sitemap-99.xml"))
        .andExpect(status().isNotFound());
  }

  @Test
  void zeroArgMethodsRemainCompatibleAndIncludeEtags() {
    assertThat(controller.robots().getHeaders().getCacheControl()).isEqualTo("no-cache");
    assertThat(controller.robots().getHeaders().getETag()).startsWith("W/\"");
    assertThat(controller.sitemap().getHeaders().getCacheControl()).isEqualTo("no-cache");
    assertThat(controller.sitemap().getHeaders().getETag()).startsWith("W/\"");
    assertThat(controller.sitemapShard(1).getHeaders().getETag()).startsWith("W/\"");
    assertThat(controller.sitemapShard(99).getStatusCode().value()).isEqualTo(404);
  }

  private static String expectedWeakEtag(byte[] contentBytes) throws Exception {
    byte[] digestBytes = MessageDigest.getInstance("SHA-256").digest(contentBytes);
    return "W/\"" + HexFormat.of().formatHex(digestBytes) + "\"";
  }
}
