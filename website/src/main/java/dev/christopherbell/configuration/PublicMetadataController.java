package dev.christopherbell.configuration;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.ResponseBody;

/** Serves public crawler metadata with revalidation and deterministic weak ETags. */
@Controller
public class PublicMetadataController {
  private static final String ROBOTS_CLASSPATH = "static/robots.txt";
  private static final String WEAK_ETAG_PREFIX = "W/";

  private final PublicSitemapService sitemaps;
  private final CachedMetadata robotsMetadata;

  /** Creates a controller backed by the sitemap generator and preloaded robots policy. */
  public PublicMetadataController(PublicSitemapService sitemaps) {
    this.sitemaps = sitemaps;
    this.robotsMetadata = loadMetadataFromClasspath(ROBOTS_CLASSPATH);
  }

  /** Returns the maintained crawler policy without conditional request headers. */
  public ResponseEntity<Resource> robots() {
    return robots(null);
  }

  /** Returns the maintained crawler policy, or {@code 304} when {@code If-None-Match} matches. */
  @GetMapping(value = "/robots.txt", produces = MediaType.TEXT_PLAIN_VALUE)
  @ResponseBody
  public ResponseEntity<Resource> robots(
      @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch) {
    if (ifNoneMatchMatches(ifNoneMatch, robotsMetadata.weakEntityTag())) {
      return notModifiedResponse(robotsMetadata.weakEntityTag());
    }
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noCache())
        .eTag(robotsMetadata.weakEntityTag())
        .contentType(MediaType.TEXT_PLAIN)
        .body(new ByteArrayResource(robotsMetadata.contentBytes()));
  }

  /** Returns the canonical public-page sitemap without conditional request headers. */
  public ResponseEntity<String> sitemap() {
    return sitemap(null);
  }

  /** Returns the canonical public-page sitemap, or {@code 304} on a matching ETag. */
  @GetMapping(value = "/sitemap.xml", produces = MediaType.APPLICATION_XML_VALUE)
  @ResponseBody
  public ResponseEntity<String> sitemap(
      @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch) {
    return xmlResponseFor(sitemaps.renderRoot(), ifNoneMatch);
  }

  /** Returns one bounded sitemap shard without conditional request headers. */
  public ResponseEntity<String> sitemapShard(int page) {
    return sitemapShard(page, null);
  }

  /** Returns one bounded sitemap shard, {@code 304} on ETag match, or {@code 404} if absent. */
  @GetMapping(value = "/sitemap-{page}.xml", produces = MediaType.APPLICATION_XML_VALUE)
  @ResponseBody
  public ResponseEntity<String> sitemapShard(
      @PathVariable int page,
      @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch) {
    return sitemaps.renderShard(page)
        .map(shardXml -> xmlResponseFor(shardXml, ifNoneMatch))
        .orElseGet(() -> ResponseEntity.notFound().build());
  }

  private ResponseEntity<String> xmlResponseFor(String xmlBody, String ifNoneMatchHeader) {
    byte[] bodyBytes = xmlBody.getBytes(StandardCharsets.UTF_8);
    String weakEntityTag = weakEntityTagFor(bodyBytes);
    if (ifNoneMatchMatches(ifNoneMatchHeader, weakEntityTag)) {
      return notModifiedResponse(weakEntityTag);
    }
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noCache())
        .eTag(weakEntityTag)
        .contentType(MediaType.APPLICATION_XML)
        .body(xmlBody);
  }

  private static <T> ResponseEntity<T> notModifiedResponse(String weakEntityTag) {
    return ResponseEntity.status(HttpStatus.NOT_MODIFIED)
        .cacheControl(CacheControl.noCache())
        .eTag(weakEntityTag)
        .build();
  }

  private static CachedMetadata loadMetadataFromClasspath(String classpathLocation) {
    var resource = new ClassPathResource(classpathLocation);
    try {
      byte[] contentBytes = resource.getContentAsByteArray();
      return new CachedMetadata(contentBytes, weakEntityTagFor(contentBytes));
    } catch (IOException readFailure) {
      throw new UncheckedIOException("Cannot read public metadata resource " + classpathLocation, readFailure);
    }
  }

  private static String weakEntityTagFor(byte[] contentBytes) {
    try {
      var digest = MessageDigest.getInstance("SHA-256");
      byte[] digestBytes = digest.digest(contentBytes);
      return WEAK_ETAG_PREFIX + "\"" + HexFormat.of().formatHex(digestBytes) + "\"";
    } catch (NoSuchAlgorithmException missingAlgorithm) {
      throw new IllegalStateException("SHA-256 digest algorithm is unavailable.", missingAlgorithm);
    }
  }

  /** Evaluates RFC 9110 weak comparison for comma-separated {@code If-None-Match} tags. */
  private static boolean ifNoneMatchMatches(String ifNoneMatchHeader, String currentEntityTag) {
    if (ifNoneMatchHeader == null || ifNoneMatchHeader.isBlank()) {
      return false;
    }
    String trimmedHeader = ifNoneMatchHeader.trim();
    if ("*".equals(trimmedHeader)) {
      return true;
    }
    String normalizedCurrentTag = stripWeakPrefix(currentEntityTag);
    int tokenStart = 0;
    boolean insideQuotes = false;
    for (int index = 0; index <= trimmedHeader.length(); index++) {
      boolean atEnd = index == trimmedHeader.length();
      char currentChar = atEnd ? ',' : trimmedHeader.charAt(index);
      if (currentChar == '"') {
        insideQuotes = !insideQuotes;
      } else if (currentChar == ',' && !insideQuotes) {
        String candidateTag = trimmedHeader.substring(tokenStart, index).trim();
        if (stripWeakPrefix(candidateTag).equals(normalizedCurrentTag)) {
          return true;
        }
        tokenStart = index + 1;
      }
    }
    return false;
  }

  private static String stripWeakPrefix(String entityTag) {
    if (entityTag.startsWith(WEAK_ETAG_PREFIX)) {
      return entityTag.substring(WEAK_ETAG_PREFIX.length());
    }
    return entityTag;
  }

  private record CachedMetadata(byte[] contentBytes, String weakEntityTag) {}
}
