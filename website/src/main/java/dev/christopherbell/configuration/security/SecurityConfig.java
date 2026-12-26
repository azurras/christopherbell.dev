package dev.christopherbell.configuration.security;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.api.LoginTokens;
import dev.christopherbell.configuration.ClientIpProperties;
import dev.christopherbell.configuration.ClientIpResolver;
import dev.christopherbell.configuration.RateLimitProperties;
import dev.christopherbell.configuration.RequestSizeProperties;
import dev.christopherbell.sharedfolder.api.SharedFolderProperties;
import dev.christopherbell.configuration.filter.ApiErrorResponseWriter;
import dev.christopherbell.configuration.filter.RateLimitFilter;
import dev.christopherbell.configuration.filter.RequestSizeLimitFilter;
import dev.christopherbell.configuration.security.browser.BrowserSessionActivityStore;
import dev.christopherbell.configuration.security.browser.BrowserSessionAuthenticationStore;
import dev.christopherbell.configuration.security.browser.BrowserSessionRepository;
import dev.christopherbell.configuration.security.browser.BrowserSessionService;
import dev.christopherbell.configuration.security.browser.InteractiveBrowserRequest;
import dev.christopherbell.federation.discovery.FederationNoStoreFilter;
import dev.christopherbell.libs.api.APIVersion;
import dev.christopherbell.music.web.MusicNoStoreFilter;
import dev.christopherbell.sharedfolder.audit.SharedFolderAuditRecorder;
import dev.christopherbell.sharedfolder.web.SharedFolderNoStoreFilter;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Collectors;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.config.annotation.authentication.configuration.AuthenticationConfiguration;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.security.web.header.writers.StaticHeadersWriter;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import tools.jackson.databind.ObjectMapper;

/**
 * Spring Security configuration.
 *
 * <p>Defines public routes, enables method security, and wires custom filters
 * for JWT auth, rate limiting, and request size limits.</p>
 */
@Configuration
@EnableMethodSecurity
@EnableWebSecurity
@EnableConfigurationProperties({
    BrowserSecurityProperties.class, ClientIpProperties.class, RateLimitProperties.class,
    RequestSizeProperties.class, SharedFolderProperties.class})
public class SecurityConfig {

  private static final String CONTENT_SECURITY_POLICY = String.join("; ",
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "script-src 'self' https://static.cloudflareinsights.com",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https://gateway.raisingcanes.com https://order.raisingcanes.com",
      "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://open.spotify.com https://w.soundcloud.com",
      "frame-ancestors 'self'",
      "media-src 'self' blob:",
      "worker-src 'self' blob:",
      "form-action 'self'");
  private static final long HSTS_MAX_AGE_SECONDS = 31_536_000;
  private static final String PERMISSIONS_POLICY =
      "camera=(), geolocation=(), microphone=(), payment=(), usb=()";

  private static final String[] PUBLIC_URLS = {
      "/",
      "GET:/robots.txt",
      // Former offer URLs stay readable only to return empty410 Gone.
      "GET:/software-handoff-kit",
      "GET:/site-monitor",
      "GET:/survive",
      "GET:/survive/",
      "GET:/licenses/survive-MIT.txt",
      "GET:/api/survive/v1/game",
      "POST:/api/survive/v1/game",
      "POST:/api/survive/v1/actions",
      "POST:/api/survive/v1/gifts",
      "POST:/api/survive/v1/party",
      "POST:/api/survive/v1/trades",
      "POST:/api/survive/v1/trades/reply",
      "POST:/api/survive/v1/movement",
      "POST:/api/survive/v1/movement/leave",
      "GET:/software-handoff-kit/preview",
      "GET:/sitemap.xml",
      "GET:/sitemap-*.xml",
      "GET:/actuator/health/liveness",
      "GET:/actuator/health/readiness",
      // Build identity only; application.yml disables every host and runtime info contributor.
      "GET:/actuator/info",
      "GET:/.well-known/webfinger",
      "GET:/.well-known/nodeinfo",
      "GET:/nodeinfo/2.1",
      "GET:/ap/users/**",
      "/shared",
      "/music",
      "GET:/api/disk-features",
      "GET:/shared-folder-auth-sw.js",
      "GET:/api/music" + APIVersion.V20260728 + "/access",
      "/api/accounts" + APIVersion.V20241215 + "/login",
      "/api/accounts" + APIVersion.V20241215 + "/logout",
      "/api/accounts" + APIVersion.V20241215 + "/create",
      "/api/accounts" + APIVersion.V20241215 + "/password-reset/request",
      "/api/accounts" + APIVersion.V20241215 + "/password-reset/confirm",
      "GET:/api/accounts" + APIVersion.V20250914 + "/profile/**",
      "/favicon.ico",
      "GET:/manifest.webmanifest",
      "/profile",
      "/canes-box-tracker",
      "/canes-box-tracker/**",
      "/vin-decoder",
      "/zip-coordinates",
      // Public read-only post APIs (method-scoped)
      "GET:/api/blog/v1/posts",
      "GET:/api/blog/v1/posts/**",
      "GET:/api/photo/v1",
      "GET:/api/canes-box-tracker" + APIVersion.V20260604 + "/history",
      "GET:/api/canes-box-tracker" + APIVersion.V20260604 + "/nearby/zip/**",
      "POST:/api/vehicles" + APIVersion.V20260509 + "/vin/decode",
      "POST:/api/vehicles" + APIVersion.V20260726 + "/vin/decode/batch",
      "GET:/api/location/zip/**",
      "GET:/api/whatsforlunch/restaurant" + APIVersion.V20260517 + "/today",
      "GET:/api/whatsforlunch/restaurant" + APIVersion.V20260517 + "/nearby",
      "GET:/api/whatsforlunch/restaurant" + APIVersion.V20260517 + "/nearby/zip/**",
      "GET:/api/whatsforlunch/restaurant" + APIVersion.V20260517 + "/profile/**",
      "GET:/api/whatsforlunch/restaurant" + APIVersion.V20260517 + "/preferences",
      "GET:/api/whatsforlunch/restaurant" + APIVersion.V20260517 + "/top-liked",
      "GET:/api/whatsforlunch/restaurant" + APIVersion.V20260726 + "/freshness",
      "GET:/api/posts" + APIVersion.V20250914 + "/feed",
      "GET:/api/posts" + APIVersion.V20250914 + "/user/**",
      "GET:/api/posts" + APIVersion.V20260726 + "/feed",
      "GET:/api/posts" + APIVersion.V20260726 + "/user/**",
      "GET:/api/posts" + APIVersion.V20260728 + "/discovery/**",
      "GET:/api/posts" + APIVersion.V20250914 + "/*/thread",
      "GET:/api/posts" + APIVersion.V20260729 + "/stream",
      "/u/**",
      "/p/**",
      "/blog",
      "/css/**",
      "/images/**",
      "/js/**",
      "/vendor/**",
      "GET:/webjars/bootstrap/5.3.8/**",
      "GET:/{assetVersion}/css/**",
      "GET:/{assetVersion}/images/**",
      "GET:/{assetVersion}/js/**",
      "GET:/{assetVersion}/vendor/**",
      "GET:/{assetVersion}/favicon.ico",
      "/login",
      "/forgot-password",
      "/reset-password",
      "/messages",
      "/notifications",
      "/photos",
      "/photos/**",
      "/report",
      "/signup",
      "/thebell/**",
      "/void",
      "/void/**",
      "/back-office",
      "/command-center",
      "/wfl",
      "/wfl/favorites",
      "/wfl/top-liked",
      "/wfl/top-rated",
      "/wfl/restaurants/**"
  };

  /**
   * Builds the application {@link SecurityFilterChain}.
   *
   * @return the configured security filter chain
   * @throws Exception as declared by Spring Security's {@code HttpSecurity.build()}
   */
  @Bean
  public SecurityFilterChain securityFilterChain(HttpSecurity http,
      BrowserSecurityProperties browserSecurityProperties,
      RateLimitFilter rateLimitFilter,
      JwtAuthenticationFilter jwtAuthenticationFilter,
      RequestSizeLimitFilter requestSizeLimitFilter,
      SharedFolderNoStoreFilter sharedFolderNoStoreFilter,
      MusicNoStoreFilter musicNoStoreFilter,
      FederationNoStoreFilter federationNoStoreFilter) throws Exception {
    return http
        .csrf(csrf -> csrf
            .spa()
            .csrfTokenRepository(csrfTokenCookies(browserSecurityProperties))
            .ignoringRequestMatchers(
                SecurityConfig::hasExplicitBearerToken,
                SecurityConfig::isLegacyApiLogin))

        .headers(headers -> {
          headers.contentSecurityPolicy(csp -> csp.policyDirectives(CONTENT_SECURITY_POLICY));
          headers.frameOptions(frameOptions -> frameOptions.sameOrigin());
          headers.httpStrictTransportSecurity(hsts -> hsts
              .requestMatcher(request -> browserSecurityProperties.hstsEnabled())
              .includeSubDomains(true)
              .maxAgeInSeconds(HSTS_MAX_AGE_SECONDS));
          headers.addHeaderWriter(new StaticHeadersWriter("Permissions-Policy", PERMISSIONS_POLICY));
          headers.referrerPolicy(referrer -> referrer
              .policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN));
        })

        // Authorize the initial request once; servlet completion redispatches retain the filter chain.
        .authorizeHttpRequests(auth -> auth
            .dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR).permitAll()
            .requestMatchers(publicMatchers()).permitAll()
            .anyRequest().authenticated()
        )

        // Add rate limiting and JWT authentication filters
        .addFilterBefore(jwtAuthenticationFilter, AuthorizationFilter.class)
        .addFilterBefore(rateLimitFilter, JwtAuthenticationFilter.class)
        .addFilterBefore(requestSizeLimitFilter, RateLimitFilter.class)
        .addFilterBefore(sharedFolderNoStoreFilter, CsrfFilter.class)
        .addFilterBefore(musicNoStoreFilter, CsrfFilter.class)
        .addFilterBefore(federationNoStoreFilter, CsrfFilter.class)

        // Build the SecurityFilterChain
        .build();
  }

  /**
   * Configures the rate limiting filter bean.
   */
  @Bean
  public RateLimitFilter rateLimitFilter(
      ClientIpResolver clientIpResolver,
      RateLimitProperties rateLimitProperties,
      ApiErrorResponseWriter apiErrorResponseWriter,
      Clock clock
  ) {
    return new RateLimitFilter(
        clientIpResolver,
        rateLimitProperties,
        apiErrorResponseWriter,
        clock);
  }

  /**
   * Configures the trusted forwarding header client IP resolver.
   */
  @Bean
  public ClientIpResolver clientIpResolver(ClientIpProperties clientIpProperties) {
    return new ClientIpResolver(clientIpProperties);
  }

  /**
   * Configures the JWT authentication filter bean.
   */
  @Bean
  public JwtAuthenticationFilter jwtAuthenticationFilter(
      BrowserSessionService browserSessions,
      InteractiveBrowserRequest interactiveRequests,
      BrowserAuthenticationCookies browserCookies,
      AccountRepository accounts,
      LoginTokens loginTokens) {
    return new JwtAuthenticationFilter(
        publicMatchersList(),
        browserSessions,
        interactiveRequests,
        browserCookies,
        accounts,
        loginTokens);
  }

  @Bean
  public BrowserSessionService browserSessionService(
      BrowserSessionRepository browserSessions,
      BrowserSessionActivityStore activity,
      BrowserSessionAuthenticationStore authentications,
      AccountRepository accounts,
      LoginTokens loginTokens,
      Clock clock) {
    return new BrowserSessionService(
        browserSessions, activity, authentications, accounts, loginTokens, clock);
  }

  /**
   * Stores the CSRF token in a script-readable cookie whose Secure attribute follows configuration.
   *
   * <p>The proxy terminates TLS, so the default, which copies the request's scheme, never marks the
   * cookie Secure in production.</p>
   */
  private static CookieCsrfTokenRepository csrfTokenCookies(
      BrowserSecurityProperties browserSecurityProperties) {
    var csrfTokenCookies = CookieCsrfTokenRepository.withHttpOnlyFalse();
    csrfTokenCookies.setCookieCustomizer(cookie -> cookie
        .secure(browserSecurityProperties.authenticationCookieSecure()));
    return csrfTokenCookies;
  }

  /** Whether the request carries a non-blank bearer token, which exempts it from CSRF. */
  public static boolean hasExplicitBearerToken(HttpServletRequest request) {
    var authorization = request.getHeader(HttpHeaders.AUTHORIZATION);
    return authorization != null
        && authorization.startsWith("Bearer ")
        && !authorization.substring("Bearer ".length()).isBlank();
  }

  /** Keeps the established stateless login contract while browser cookie mode stays CSRF protected. */
  public static boolean isLegacyApiLogin(HttpServletRequest request) {
    var expectedPath = "/api/accounts" + APIVersion.V20241215 + "/login";
    var browserMode = request.getHeader("X-CBELL-Browser-Session");
    return "POST".equalsIgnoreCase(request.getMethod())
        && expectedPath.equals(request.getRequestURI())
        && !"cookie".equalsIgnoreCase(browserMode == null ? "" : browserMode.trim());
  }

  /**
   * Configures the request size limiting filter bean.
   */
  @Bean
  public RequestSizeLimitFilter requestSizeLimitFilter(
      RequestSizeProperties requestSizeProperties,
      SharedFolderProperties sharedFolderProperties,
      ApiErrorResponseWriter apiErrorResponseWriter
  ) {
    return new RequestSizeLimitFilter(
        requestSizeProperties,
        sharedFolderProperties.uploadChunk(),
        apiErrorResponseWriter);
  }

  /** Uses the configured JSON mapper for servlet-boundary API error envelopes. */
  @Bean
  public ApiErrorResponseWriter apiErrorResponseWriter(ObjectMapper objectMapper) {
    return new ApiErrorResponseWriter(objectMapper);
  }

  /** Applies no-store headers before authentication can return a protected shared-folder error. */
  @Bean
  public SharedFolderNoStoreFilter sharedFolderNoStoreFilter(
      ObjectProvider<SharedFolderAuditRecorder> auditRecorder) {
    SharedFolderAuditRecorder recorder = auditRecorder.getIfAvailable();
    return recorder == null
        ? new SharedFolderNoStoreFilter()
        : new SharedFolderNoStoreFilter(recorder);
  }

  /** Applies private no-store headers before Music authentication can return an error. */
  @Bean
  public MusicNoStoreFilter musicNoStoreFilter() {
    return new MusicNoStoreFilter();
  }

  /** Applies public no-store headers before federation discovery can return any response. */
  @Bean
  public FederationNoStoreFilter federationNoStoreFilter() {
    return new FederationNoStoreFilter();
  }

  /**
   * Exposes the Spring {@link AuthenticationManager}.
   *
   * @throws Exception as declared by Spring Security's {@code getAuthenticationManager()}
   */
  @Bean
  public AuthenticationManager authenticationManager(AuthenticationConfiguration configuration) throws Exception {
    return configuration.getAuthenticationManager();
  }

  /**
   * Helper to convert path patterns into {@link PathPatternRequestMatcher}s.
   */
  public static List<RequestMatcher> publicMatchersList() {
    List<RequestMatcher> matchers = Arrays.stream(PUBLIC_URLS)
        .map(SecurityConfig::toMatcher)
        .collect(Collectors.toCollection(ArrayList::new));
    matchers.add(new StaticAssetRequestMatcher());
    matchers.add(SecurityConfig::isPublicSinglePostGet);
    // Let unknown browser-page GETs reach MVC's content-free 404 renderer without
    // weakening protected API, management, documentation, or federation namespaces.
    matchers.add(SecurityConfig::isPublicHtmlFallback);
    return matchers;
  }

  /**
   * A GET of one post, {@code /api/posts/{version}/{postId}}: exactly one path segment after the
   * prefix, excluding the reserved {@code me} and {@code account...} paths.
   */
  static boolean isPublicSinglePostGet(HttpServletRequest request) {
    if (!"GET".equalsIgnoreCase(request.getMethod())) {
      return false;
    }
    var prefix = "/api/posts" + APIVersion.V20250914 + "/";
    var path = request.getRequestURI();
    if (!path.startsWith(prefix)) {
      return false;
    }
    var tail = path.substring(prefix.length());
    return !tail.isEmpty()
        && !tail.contains("/")
        && !"me".equals(tail)
        && !tail.startsWith("account");
  }

  static boolean isPublicHtmlFallback(HttpServletRequest request) {
    if (!"GET".equalsIgnoreCase(request.getMethod())) {
      return false;
    }
    // Require both request representations to be safe. Mock and default-servlet
    // mappings can have an empty servlet path, while the firewalled servlet path
    // is the decoded representation needed to catch encoded namespace aliases.
    var requestPath = request.getRequestURI();
    var servletPath = request.getServletPath();
    return requestPath != null
        && !requestPath.contains("%")
        && isSafePublicHtmlPath(requestPath)
        && (servletPath == null || servletPath.isEmpty() || isSafePublicHtmlPath(servletPath));
  }

  private static boolean isSafePublicHtmlPath(String path) {
    return !path.contains(".")
        && !path.equals("/api")
        && !path.startsWith("/api/")
        && !path.equals("/actuator")
        && !path.startsWith("/actuator/")
        && !path.equals("/v3")
        && !path.startsWith("/v3/")
        && !path.equals("/swagger-ui")
        && !path.startsWith("/swagger-ui/")
        && !path.equals("/ap")
        && !path.startsWith("/ap/")
        && !path.equals("/.well-known")
        && !path.startsWith("/.well-known/")
        && !path.equals("/nodeinfo")
        && !path.startsWith("/nodeinfo/");
  }

  public static RequestMatcher[] publicMatchers() {
    return publicMatchersList().toArray(new RequestMatcher[0]);
  }

  /** Turns a {@code "METHOD:/path"} or {@code "/path"} specification into a request matcher. */
  private static RequestMatcher toMatcher(String spec) {
    if (spec.contains(":")) {
      var parts = spec.split(":", 2);
      return PathPatternRequestMatcher.pathPattern(HttpMethod.valueOf(parts[0]), parts[1]);
    }
    return PathPatternRequestMatcher.pathPattern(spec);
  }
}
