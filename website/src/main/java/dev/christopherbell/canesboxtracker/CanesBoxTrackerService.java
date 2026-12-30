package dev.christopherbell.canesboxtracker;

import dev.christopherbell.canesboxtracker.model.CanesBoxCollectorHealth;
import dev.christopherbell.canesboxtracker.model.CanesBoxCollectorHealthStatus;
import dev.christopherbell.canesboxtracker.model.CanesBoxMetroIssue;
import dev.christopherbell.canesboxtracker.model.CanesBoxMetroPrice;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceQuality;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceSnapshot;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceSource;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerHistory;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerProperties;
import dev.christopherbell.canesboxtracker.model.CanesBoxWeeklyPriceDetail;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.cache.CacheStats;
import dev.christopherbell.libs.cache.CacheStatsSource;
import dev.christopherbell.libs.lease.CollectorLeaseGuard;
import dev.christopherbell.libs.lease.LeaseOwnershipLostException;
import dev.christopherbell.libs.lease.ScheduledCollectorCoordinator;
import dev.christopherbell.libs.lease.ScheduledCollectorRunStatus;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Pattern;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.support.CronExpression;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.json.JsonMapper;

/**
 * Collects and exposes weekly Raising Canes Box Index price history.
 */
@Service
@Slf4j
public class CanesBoxTrackerService implements CacheStatsSource {
  public static final String LEASE_NAME = "canes-box-price-collection";
  private static final String HISTORY_CACHE_NAME = "canesHistory";
  private static final int HISTORY_CACHE_VIEW_COUNT = 2;
  private static final int AVERAGE_PRICE_SCALE = 2;
  private static final int YIELD_PERCENT_SCALE = 1;
  private static final int MAX_ISSUE_REASON_LENGTH = 240;
  private static final int ETAG_HEX_LENGTH = 32;
  private static final String PUBLIC_MISSING_DETAIL = "details unavailable";
  private static final JsonMapper ETAG_JSON_MAPPER = JsonMapper.builder()
      .configure(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY, true)
      .build();
  private static final Pattern STACK_FRAME_PATTERN = Pattern.compile("(?s)\\r?\\n\\s*at\\s+.*$");
  private static final Pattern AUTH_HEADER_PATTERN =
      Pattern.compile("(?i)\\b(Bearer|Basic)\\s+[A-Za-z0-9._~+/=-]+");
  private static final Pattern SECRET_PAIR_PATTERN =
      Pattern.compile("(?i)\\b(api[_-]?key|token|secret|password|cookie|authorization)\\s*([:=])\\s*[^\\s;,]+");
  private static final Pattern URL_USERINFO_PATTERN =
      Pattern.compile("(?i)(https?://)[^/@\\s]+@");
  private static final Pattern URL_QUERY_PATTERN =
      Pattern.compile("(?i)(https?://[^\\s?#]+)\\?[^\\s#]+");
  private static final Pattern WHITESPACE_PATTERN = Pattern.compile("\\s+");

  private final CanesBoxPriceSnapshotRepository repository;
  private final CanesBoxPriceClient priceClient;
  private final CanesBoxTrackerProperties properties;
  private final Clock clock;
  private final ScheduledCollectorCoordinator coordinator;
  private final Object historyCacheLock = new Object();
  private volatile HistoryCacheSnapshot cachedHistory;
  private long historyCacheGeneration;
  private final AtomicLong historyCacheHits = new AtomicLong();
  private final AtomicLong historyCacheMisses = new AtomicLong();
  private Instant historyCacheLastRefreshedAt;

  /**
   * Selects whether {@code /history} includes historical per-store samples.
   */
  public enum HistoryView {
    FULL,
    SUMMARY;

    /**
     * Parses a query parameter into a valid history view.
     *
     * <p>Null, blank, and {@code full} select {@link #FULL}; {@code summary} selects
     * {@link #SUMMARY}. Matching is trimmed and case-insensitive.</p>
     *
     * @param rawView optional {@code view} request parameter
     * @return validated view
     * @throws InvalidRequestException when the parameter names an unsupported view
     */
    public static HistoryView parse(String rawView) throws InvalidRequestException {
      if (rawView == null || rawView.isBlank()) {
        return FULL;
      }
      String normalized = rawView.strip().toLowerCase(Locale.ROOT);
      return switch (normalized) {
        case "full" -> FULL;
        case "summary" -> SUMMARY;
        default -> throw new InvalidRequestException(
            "Unsupported history view: " + rawView.strip() + ". Expected 'full' or 'summary'.");
      };
    }
  }

  /**
   * Cached history payload paired with its deterministic weak HTTP ETag.
   */
  public record CachedHistoryView(CanesBoxTrackerHistory history, String etag) {
  }

  private record HistoryCacheSnapshot(CachedHistoryView full, CachedHistoryView summary) {
  }

  /**
   * Creates the service without a collector lease, for tests that run collection directly.
   */
  public CanesBoxTrackerService(
      CanesBoxPriceSnapshotRepository repository,
      CanesBoxPriceClient priceClient,
      CanesBoxTrackerProperties properties,
      Clock clock
  ) {
    this(repository, priceClient, properties, clock, null);
  }

  @Autowired
  public CanesBoxTrackerService(
      CanesBoxPriceSnapshotRepository repository,
      CanesBoxPriceClient priceClient,
      CanesBoxTrackerProperties properties,
      Clock clock,
      ScheduledCollectorCoordinator coordinator
  ) {
    this.repository = repository;
    this.priceClient = priceClient;
    this.properties = properties;
    this.clock = clock;
    this.coordinator = coordinator;
  }

  /**
   * Runs the configured weekly collection, under the collector lease when one is configured.
   */
  @Scheduled(
      cron = "${canes-box-tracker.collection.cron}",
      zone = "${canes-box-tracker.collection.zone:America/Chicago}"
  )
  public void collectCurrentWeek() {
    if (!properties.isEnabled()) {
      return;
    }
    LocalDate weekStart = currentWeekStart();
    if (coordinator != null) {
      coordinator.run(LEASE_NAME, properties.getLeaseDuration(), leaseGuard -> {
        collectAndLogWeek(weekStart, leaseGuard);
        return null;
      });
      return;
    }
    collectAndLogWeek(weekStart, CollectorLeaseGuard.NONE);
  }

  /** Runs one startup catch-up when the last complete metro snapshot predates a due schedule. */
  @EventListener(
      value = ApplicationReadyEvent.class,
      condition = "!@environment.acceptsProfiles('deploy-smoke')")
  public void collectMissedWeeklyCollection() {
    if (!properties.isEnabled()) {
      return;
    }
    Optional<CanesBoxPriceSnapshot> latestCompleteSnapshot =
        repository.findTop60ByOrderByWeekStartDateDesc().stream()
            .filter(this::hasAllConfiguredMetroPrices)
            .findFirst();
    boolean collectionIsDue = latestCompleteSnapshot
        .map(snapshot -> isWeeklyCollectionOverdue(snapshot, clock.instant()))
        .orElse(true);
    if (!collectionIsDue) {
      return;
    }
    try {
      collectCurrentWeek();
    } catch (RuntimeException catchUpFailure) {
      log.warn(
          "Raising Canes Box Index startup catch-up failed; the next scheduled run will retry.",
          catchUpFailure);
    }
  }

  /**
   * Forces a current-week collection for an admin Back Office operation.
   *
   * @return chart/API detail for the saved snapshot
   * @throws ResponseStatusException 409 when another collection holds the lease
   */
  public CanesBoxWeeklyPriceDetail collectCurrentWeekForAdmin() {
    LocalDate weekStart = currentWeekStart();
    if (coordinator == null) {
      return detailOf(collectAndLogWeek(weekStart, CollectorLeaseGuard.NONE));
    }
    ScheduledCollectorCoordinator.Outcome<CanesBoxPriceSnapshot> leasedRun = coordinator.run(
        LEASE_NAME, properties.getLeaseDuration(), leaseGuard -> collectAndLogWeek(weekStart, leaseGuard));
    if (leasedRun.status() == ScheduledCollectorRunStatus.SKIPPED_LOCKED) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Price collection is already running");
    }
    return detailOf(leasedRun.value());
  }

  /**
   * Collects and saves one weekly snapshot without a lease.
   *
   * @param weekStartDate Monday date represented by this snapshot
   * @return saved snapshot
   */
  CanesBoxPriceSnapshot collectWeek(LocalDate weekStartDate) {
    return collectWeek(weekStartDate, CollectorLeaseGuard.NONE);
  }

  /** Approves one provisional metro price so it can count toward the public index. */
  public CanesBoxWeeklyPriceDetail approveMetroPrice(String weekStartDate, String metroName, String reviewNote) {
    CanesBoxPriceSnapshot snapshot = findSnapshot(weekStartDate);
    findMetroPrice(snapshot, metroName).verify(reviewNote, clock.instant());
    recalculateSnapshot(snapshot);
    CanesBoxPriceSnapshot savedSnapshot = repository.save(snapshot);
    invalidateHistoryCache();
    return detailOf(savedSnapshot);
  }

  /** Rejects one metro price so it shows as excluded and is never averaged. */
  public CanesBoxWeeklyPriceDetail rejectMetroPrice(String weekStartDate, String metroName, String reviewNote) {
    CanesBoxPriceSnapshot snapshot = findSnapshot(weekStartDate);
    findMetroPrice(snapshot, metroName).exclude(reviewNote, clock.instant());
    recalculateSnapshot(snapshot);
    CanesBoxPriceSnapshot savedSnapshot = repository.save(snapshot);
    invalidateHistoryCache();
    return detailOf(savedSnapshot);
  }

  /**
   * Records an admin-verified current-week price from a manually checked source, replacing any
   * existing price for the metro.
   *
   * @throws IllegalArgumentException if the metro is not configured
   */
  public CanesBoxWeeklyPriceDetail recordManualVerifiedPrice(
      String metroName, BigDecimal price, String sourceUrl, String reviewNote) {
    LocalDate weekStart = currentWeekStart();
    CanesBoxPriceSnapshot snapshot =
        repository.findById(weekStart.toString()).orElseGet(() -> newSnapshot(weekStart));
    CanesBoxTrackerProperties.MetroTarget target = properties.getMetros().stream()
        .filter(candidate -> metroMatches(candidate.getMetroName(), metroName))
        .findFirst()
        .orElseThrow(() -> new IllegalArgumentException("Metro is not configured: " + metroName));
    Instant recordedOn = clock.instant();
    CanesBoxMetroPrice manualPrice = CanesBoxMetroPrice.success(
        target, price, recordedOn, CanesBoxPriceSource.MANUAL_VERIFIED, sourceUrl);
    manualPrice.verify(reviewNote, recordedOn);
    List<CanesBoxMetroPrice> metroPrices = new ArrayList<>(snapshot.getMetroPrices());
    metroPrices.removeIf(existing -> metroMatches(existing.getMetroName(), target.getMetroName()));
    metroPrices.add(manualPrice);
    snapshot.setMetroPrices(metroPrices);
    recalculateSnapshot(snapshot);
    CanesBoxPriceSnapshot savedSnapshot = repository.save(snapshot);
    invalidateHistoryCache();
    return detailOf(savedSnapshot);
  }

  /** Returns chart-ready weekly history, oldest to newest, with the newest week as latest. */
  public CanesBoxTrackerHistory getHistory() {
    return getCachedHistory(HistoryView.FULL).history();
  }

  /**
   * Returns a cached history view and its deterministic weak HTTP ETag.
   *
   * <p>The {@link HistoryView#SUMMARY} view preserves {@code latest} (and the newest week in
   * {@code weeks}) including {@code storeSamples}, while omitting {@code storeSamples} from all
   * earlier historical weeks.</p>
   */
  public CachedHistoryView getCachedHistory(HistoryView view) {
    HistoryCacheSnapshot snapshot = loadOrBuildHistoryCache();
    return switch (view) {
      case FULL -> snapshot.full();
      case SUMMARY -> snapshot.summary();
    };
  }

  @Override
  public List<CacheStats> cacheStats() {
    return List.of(getHistoryCacheStats());
  }

  /** Returns a read-only telemetry snapshot for the Raising Canes history cache. */
  public CacheStats getHistoryCacheStats() {
    int entries;
    long generation;
    Instant lastRefreshedAt;
    synchronized (historyCacheLock) {
      entries = cachedHistory == null ? 0 : HISTORY_CACHE_VIEW_COUNT;
      generation = historyCacheGeneration;
      lastRefreshedAt = historyCacheLastRefreshedAt;
    }
    return CacheStats.of(
        HISTORY_CACHE_NAME,
        entries,
        historyCacheHits.get(),
        historyCacheMisses.get(),
        generation,
        lastRefreshedAt);
  }

  private void invalidateHistoryCache() {
    synchronized (historyCacheLock) {
      historyCacheGeneration++;
      cachedHistory = null;
    }
  }

  private HistoryCacheSnapshot loadOrBuildHistoryCache() {
    HistoryCacheSnapshot existing = cachedHistory;
    if (existing != null) {
      historyCacheHits.incrementAndGet();
      return existing;
    }
    long observedGeneration;
    synchronized (historyCacheLock) {
      if (cachedHistory != null) {
        historyCacheHits.incrementAndGet();
        return cachedHistory;
      }
      historyCacheMisses.incrementAndGet();
      observedGeneration = historyCacheGeneration;
    }
    HistoryCacheSnapshot built = buildHistoryCacheSnapshot();
    Instant refreshedAt = clock.instant();
    synchronized (historyCacheLock) {
      if (historyCacheGeneration == observedGeneration) {
        cachedHistory = built;
        historyCacheLastRefreshedAt = refreshedAt;
      }
    }
    return built;
  }

  private HistoryCacheSnapshot buildHistoryCacheSnapshot() {
    List<CanesBoxWeeklyPriceDetail> fullWeeks = repository.findAllByOrderByWeekStartDateDesc().stream()
        .map(this::detailOf)
        .sorted(Comparator.comparing(CanesBoxWeeklyPriceDetail::weekStartDate))
        .toList();
    CanesBoxWeeklyPriceDetail latestWeek = fullWeeks.isEmpty() ? null : fullWeeks.getLast();
    CanesBoxTrackerHistory fullHistory = new CanesBoxTrackerHistory(latestWeek, fullWeeks);

    List<CanesBoxWeeklyPriceDetail> summaryWeeks = buildSummaryWeeks(fullWeeks);
    CanesBoxWeeklyPriceDetail summaryLatest = summaryWeeks.isEmpty() ? null : summaryWeeks.getLast();
    CanesBoxTrackerHistory summaryHistory = new CanesBoxTrackerHistory(summaryLatest, summaryWeeks);

    return new HistoryCacheSnapshot(
        new CachedHistoryView(fullHistory, weakEtagFor(fullHistory)),
        new CachedHistoryView(summaryHistory, weakEtagFor(summaryHistory)));
  }

  private static List<CanesBoxWeeklyPriceDetail> buildSummaryWeeks(
      List<CanesBoxWeeklyPriceDetail> fullWeeks
  ) {
    if (fullWeeks.isEmpty()) {
      return List.of();
    }
    List<CanesBoxWeeklyPriceDetail> summaryWeeks = new ArrayList<>(fullWeeks.size());
    int latestIndex = fullWeeks.size() - 1;
    for (int index = 0; index < fullWeeks.size(); index++) {
      CanesBoxWeeklyPriceDetail week = fullWeeks.get(index);
      summaryWeeks.add(index == latestIndex ? week : copyWithoutStoreSamples(week));
    }
    return List.copyOf(summaryWeeks);
  }

  private static CanesBoxWeeklyPriceDetail copyWithoutStoreSamples(CanesBoxWeeklyPriceDetail week) {
    List<CanesBoxMetroPrice> slimMetros = week.metroPrices() == null
        ? List.of()
        : week.metroPrices().stream()
            .map(CanesBoxTrackerService::copyMetroWithoutStoreSamples)
            .toList();
    return new CanesBoxWeeklyPriceDetail(
        week.weekStartDate(),
        week.collectedOn(),
        week.averagePrice(),
        week.currency(),
        week.successfulMetroCount(),
        week.totalMetroCount(),
        week.verifiedMetroCount(),
        week.provisionalMetroCount(),
        week.excludedMetroCount(),
        slimMetros);
  }

  private static CanesBoxMetroPrice copyMetroWithoutStoreSamples(CanesBoxMetroPrice source) {
    CanesBoxMetroPrice copy = source.copyWithFailureReason(source.getFailureReason());
    copy.setStoreSamples(null);
    return copy;
  }

  private static String weakEtagFor(CanesBoxTrackerHistory history) {
    byte[] serializedBytes = ETAG_JSON_MAPPER.writeValueAsBytes(history);
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256").digest(serializedBytes);
      return "W/\"" + HexFormat.of().formatHex(digest).substring(0, ETAG_HEX_LENGTH) + "\"";
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException("SHA-256 is unavailable", impossible);
    }
  }

  /**
   * Computes read-only collector health metadata from the latest stored weekly snapshot.
   *
   * <p>Never modifies stored snapshots. Failure diagnostics are sanitized and categorized before
   * being returned to Back Office admins.</p>
   */
  public CanesBoxCollectorHealth getCollectorHealth() {
    int configuredMetroCount = properties.getMetros().size();
    int samplesPerMetro = Math.max(1, properties.getOfficialSamplesPerMetro());
    Optional<CanesBoxPriceSnapshot> latestSnapshot =
        repository.findTop60ByOrderByWeekStartDateDesc().stream()
            .filter(snapshot -> snapshot != null && snapshot.getWeekStartDate() != null)
            .max(Comparator.comparing(CanesBoxPriceSnapshot::getWeekStartDate));
    if (latestSnapshot.isEmpty()) {
      return new CanesBoxCollectorHealth(
          CanesBoxCollectorHealthStatus.NO_DATA,
          null,
          null,
          0,
          configuredMetroCount,
          0,
          0,
          0,
          0,
          0,
          0,
          configuredMetroCount * samplesPerMetro,
          null,
          "NONE",
          CanesBoxCollectorHealthStatus.NO_DATA.name(),
          null,
          null,
          null,
          List.of());
    }

    CanesBoxWeeklyPriceDetail latest = detailOf(latestSnapshot.get());
    List<CanesBoxMetroPrice> metroPrices = latest.metroPrices() == null ? List.of() : latest.metroPrices();
    int totalMetroCount = latest.totalMetroCount();
    int successfulMetroCount = latest.successfulMetroCount();
    int verifiedMetroCount = latest.verifiedMetroCount();
    int provisionalMetroCount = latest.provisionalMetroCount();
    int excludedMetroCount = latest.excludedMetroCount();
    int failedMetroCount = (int) metroPrices.stream()
        .filter(metroPrice -> !metroPrice.hasCollectedPrice())
        .count();
    int sampledStoreCount = metroPrices.stream()
        .filter(CanesBoxMetroPrice::hasCollectedPrice)
        .filter(metroPrice -> metroPrice.effectiveQuality() == CanesBoxPriceQuality.VERIFIED)
        .mapToInt(CanesBoxTrackerService::storeCountForVerifiedMetro)
        .sum();
    int targetStoreCount = totalMetroCount * samplesPerMetro;
    BigDecimal storeYieldPercent = targetStoreCount > 0
        ? BigDecimal.valueOf(sampledStoreCount)
            .multiply(BigDecimal.valueOf(100))
            .divide(BigDecimal.valueOf(targetStoreCount), YIELD_PERCENT_SCALE, RoundingMode.HALF_UP)
        : null;
    CanesBoxCollectorHealthStatus status = classifyHealthStatus(
        totalMetroCount, verifiedMetroCount, provisionalMetroCount, excludedMetroCount, failedMetroCount);
    List<CanesBoxMetroIssue> issues = metroPrices.stream()
        .filter(CanesBoxTrackerService::isIssueMetro)
        .map(CanesBoxTrackerService::toMetroIssue)
        .sorted(Comparator
            .comparingInt(CanesBoxTrackerService::issueSeverityRank)
            .thenComparing(CanesBoxMetroIssue::metroName, Comparator.nullsLast(String::compareToIgnoreCase)))
        .toList();
    String dominantErrorCategory = issues.isEmpty() ? null : issues.getFirst().category();
    Instant collectedOn = latest.collectedOn();

    return new CanesBoxCollectorHealth(
        status,
        latest.weekStartDate(),
        collectedOn,
        totalMetroCount,
        configuredMetroCount,
        successfulMetroCount,
        verifiedMetroCount,
        provisionalMetroCount,
        excludedMetroCount,
        failedMetroCount,
        sampledStoreCount,
        targetStoreCount,
        storeYieldPercent,
        "SNAPSHOT",
        status.name(),
        collectedOn,
        collectedOn,
        dominantErrorCategory,
        issues);
  }

  private static int storeCountForVerifiedMetro(CanesBoxMetroPrice metroPrice) {
    int sampleListSize = metroPrice.getStoreSamples() == null ? 0 : metroPrice.getStoreSamples().size();
    int reportedCount = Math.max(metroPrice.getSampleCount(), sampleListSize);
    return reportedCount > 0 ? reportedCount : 1;
  }

  private static CanesBoxCollectorHealthStatus classifyHealthStatus(
      int totalMetroCount,
      int verifiedMetroCount,
      int provisionalMetroCount,
      int excludedMetroCount,
      int failedMetroCount
  ) {
    if (totalMetroCount == 0) {
      return CanesBoxCollectorHealthStatus.NO_DATA;
    }
    if (verifiedMetroCount == 0 || failedMetroCount * 2 > totalMetroCount) {
      return CanesBoxCollectorHealthStatus.NEEDS_ATTENTION;
    }
    if (failedMetroCount > 0 || provisionalMetroCount > 0 || excludedMetroCount > 0) {
      return CanesBoxCollectorHealthStatus.DEGRADED;
    }
    return CanesBoxCollectorHealthStatus.HEALTHY;
  }

  private static boolean isIssueMetro(CanesBoxMetroPrice metroPrice) {
    if (!metroPrice.hasCollectedPrice()) {
      return true;
    }
    CanesBoxPriceQuality quality = metroPrice.effectiveQuality();
    return quality == CanesBoxPriceQuality.EXCLUDED || quality == CanesBoxPriceQuality.PROVISIONAL;
  }

  private static int issueSeverityRank(CanesBoxMetroIssue issue) {
    if (!"SUCCESS".equals(issue.status())) {
      return 0;
    }
    if ("EXCLUDED".equals(issue.qualityStatus())) {
      return 1;
    }
    return 2;
  }

  private static CanesBoxMetroIssue toMetroIssue(CanesBoxMetroPrice metroPrice) {
    CanesBoxPriceQuality quality = metroPrice.effectiveQuality();
    String sanitizedReason = sanitizeIssueReason(metroPrice.getFailureReason(), quality);
    String category = categorizeIssue(metroPrice, quality, sanitizedReason);
    return new CanesBoxMetroIssue(
        metroPrice.getMetroName(),
        metroPrice.getState(),
        metroPrice.getStatus(),
        quality.name(),
        metroPrice.getSourceName(),
        category,
        sanitizedReason);
  }

  private static String sanitizeIssueReason(String rawReason, CanesBoxPriceQuality quality) {
    if (rawReason == null || rawReason.isBlank()) {
      if (quality == CanesBoxPriceQuality.PROVISIONAL) {
        return "Awaiting admin verification.";
      }
      if (quality == CanesBoxPriceQuality.EXCLUDED) {
        return "Excluded from public index.";
      }
      return PUBLIC_MISSING_DETAIL;
    }
    String withoutNull = publicFailureReason(rawReason);
    String withoutTrace = STACK_FRAME_PATTERN.matcher(withoutNull).replaceAll("");
    String withoutUserinfo = URL_USERINFO_PATTERN.matcher(withoutTrace).replaceAll("$1");
    String withoutQuery = URL_QUERY_PATTERN.matcher(withoutUserinfo).replaceAll("$1");
    String withoutAuth = AUTH_HEADER_PATTERN.matcher(withoutQuery).replaceAll("$1 [redacted]");
    String withoutSecrets = SECRET_PAIR_PATTERN.matcher(withoutAuth).replaceAll("$1$2[redacted]");
    String collapsed = WHITESPACE_PATTERN.matcher(withoutSecrets).replaceAll(" ").trim();
    if (collapsed.isEmpty()) {
      return PUBLIC_MISSING_DETAIL;
    }
    if (collapsed.length() <= MAX_ISSUE_REASON_LENGTH) {
      return collapsed;
    }
    return collapsed.substring(0, MAX_ISSUE_REASON_LENGTH - 3) + "...";
  }

  private static String categorizeIssue(
      CanesBoxMetroPrice metroPrice,
      CanesBoxPriceQuality quality,
      String sanitizedReason
  ) {
    String lower = sanitizedReason.toLowerCase(Locale.ROOT);
    if (lower.contains("implausibl")) {
      return "IMPLAUSIBLE_PRICE";
    }
    if (lower.contains("403")
        || lower.contains("waf")
        || lower.contains("cloudflare")
        || lower.contains("akamai")
        || lower.contains("forbidden")
        || lower.contains("access denied")) {
      return "WAF_OR_FORBIDDEN";
    }
    if (lower.contains("429") || lower.contains("rate limit") || lower.contains("too many requests")) {
      return "RATE_LIMITED";
    }
    if (lower.contains("timeout") || lower.contains("timed out")) {
      return "TIMEOUT";
    }
    if (lower.contains("missing field")
        || lower.contains("invalid json")
        || lower.contains("schema")
        || lower.contains("deserializ")
        || lower.contains("unexpected response")
        || lower.contains("parse")) {
      return "SCHEMA_MISMATCH";
    }
    if (lower.contains("connection")
        || lower.contains("connect")
        || lower.contains("dns")
        || lower.contains("unknown host")
        || lower.contains("ssl")
        || lower.contains("io error")
        || lower.contains("unreachable")) {
      return "NETWORK";
    }
    if (quality == CanesBoxPriceQuality.PROVISIONAL) {
      return "PROVISIONAL";
    }
    if (quality == CanesBoxPriceQuality.EXCLUDED && metroPrice.hasCollectedPrice()) {
      return "EXCLUDED";
    }
    return "UPSTREAM_ERROR";
  }

  private boolean hasAllConfiguredMetroPrices(CanesBoxPriceSnapshot snapshot) {
    List<CanesBoxMetroPrice> metroPrices = snapshot.getMetroPrices();
    return metroPrices != null && properties.getMetros().stream().allMatch(target ->
        metroPrices.stream().anyMatch(metroPrice -> metroPrice != null
            && target.getMetroName().equals(metroPrice.getMetroName())));
  }

  private boolean isWeeklyCollectionOverdue(CanesBoxPriceSnapshot snapshot, Instant now) {
    if (snapshot.getCollectedOn() == null) {
      return true;
    }
    CronExpression collectionSchedule = CronExpression.parse(properties.getCollection().getCron());
    ZonedDateTime nextScheduledOn = collectionSchedule.next(snapshot.getCollectedOn().atZone(collectionZone()));
    return nextScheduledOn != null && !nextScheduledOn.toInstant().isAfter(now);
  }

  private CanesBoxPriceSnapshot collectAndLogWeek(LocalDate weekStart, CollectorLeaseGuard leaseGuard) {
    log.info("Raising Canes Box Index weekly collection started. Week: {}.", weekStart);
    CanesBoxPriceSnapshot snapshot = collectWeek(weekStart, leaseGuard);
    log.info(
        "Raising Canes Box Index weekly collection completed. Week: {}, successful metros: {}/{}, average price: {}.",
        snapshot.getWeekStartDate(),
        snapshot.getSuccessfulMetroCount(),
        snapshot.getTotalMetroCount(),
        snapshot.getAveragePrice());
    return snapshot;
  }

  /** Fetches every configured metro, checking the lease before each fetch and before saving. */
  private CanesBoxPriceSnapshot collectWeek(LocalDate weekStartDate, CollectorLeaseGuard leaseGuard) {
    List<CanesBoxTrackerProperties.MetroTarget> targets = properties.getMetros();
    int concurrency = Math.max(1, properties.getCollectionConcurrency());
    List<CanesBoxMetroPrice> metroPrices = concurrency == 1 || targets.size() <= 1
        ? collectSequentially(targets, leaseGuard)
        : collectConcurrently(targets, leaseGuard, Math.min(concurrency, targets.size()));
    CanesBoxPriceSnapshot snapshot = new CanesBoxPriceSnapshot();
    snapshot.setId(weekStartDate.toString());
    snapshot.setWeekStartDate(weekStartDate.toString());
    snapshot.setCollectedOn(clock.instant());
    snapshot.setMetroPrices(metroPrices);
    recalculateSnapshot(snapshot, metroPrices.size());
    leaseGuard.verifyHeld();
    CanesBoxPriceSnapshot savedSnapshot = repository.save(snapshot);
    invalidateHistoryCache();
    return savedSnapshot;
  }

  private List<CanesBoxMetroPrice> collectSequentially(
      List<CanesBoxTrackerProperties.MetroTarget> targets,
      CollectorLeaseGuard leaseGuard
  ) {
    List<CanesBoxMetroPrice> metroPrices = new ArrayList<>(targets.size());
    for (CanesBoxTrackerProperties.MetroTarget target : targets) {
      leaseGuard.verifyHeld();
      metroPrices.add(fetchMetroPrice(target));
    }
    return metroPrices;
  }

  private List<CanesBoxMetroPrice> collectConcurrently(
      List<CanesBoxTrackerProperties.MetroTarget> targets,
      CollectorLeaseGuard leaseGuard,
      int workerCount
  ) {
    ExecutorService executor = Executors.newFixedThreadPool(workerCount);
    List<Future<CanesBoxMetroPrice>> futures = new ArrayList<>(targets.size());
    try {
      for (CanesBoxTrackerProperties.MetroTarget target : targets) {
        leaseGuard.verifyHeld();
        futures.add(executor.submit(() -> {
          Thread.interrupted();
          leaseGuard.verifyHeld();
          try {
            return fetchMetroPrice(target);
          } finally {
            Thread.interrupted();
          }
        }));
      }
      List<CanesBoxMetroPrice> results = new ArrayList<>(futures.size());
      for (Future<CanesBoxMetroPrice> future : futures) {
        results.add(future.get());
      }
      return results;
    } catch (InterruptedException interrupted) {
      cancelAll(futures);
      Thread.currentThread().interrupt();
      throw new IllegalStateException("Raising Canes Box Index collection was interrupted.", interrupted);
    } catch (ExecutionException executionFailure) {
      cancelAll(futures);
      Throwable cause = executionFailure.getCause();
      if (cause instanceof LeaseOwnershipLostException leaseLost) {
        throw leaseLost;
      }
      if (cause instanceof Error error) {
        throw error;
      }
      if (cause instanceof RuntimeException runtime) {
        throw runtime;
      }
      throw new IllegalStateException("Raising Canes Box Index collection failed.", cause);
    } finally {
      executor.shutdownNow();
    }
  }

  private static void cancelAll(List<Future<CanesBoxMetroPrice>> futures) {
    for (Future<CanesBoxMetroPrice> future : futures) {
      future.cancel(true);
    }
  }

  /** Records any client failure as a failed metro price so one metro cannot stop the week. */
  private CanesBoxMetroPrice fetchMetroPrice(CanesBoxTrackerProperties.MetroTarget target) {
    try {
      return priceClient.fetchBoxComboPrice(target);
    } catch (RuntimeException fetchFailure) {
      log.warn("Raising Canes Box Index price fetch failed for {}.", target.getMetroName(), fetchFailure);
      return CanesBoxMetroPrice.failure(target, fetchFailure.getMessage(), clock.instant());
    }
  }

  private BigDecimal averagePriceOf(List<CanesBoxMetroPrice> verifiedPrices) {
    if (verifiedPrices.isEmpty()) {
      return null;
    }
    BigDecimal total = verifiedPrices.stream()
        .map(CanesBoxMetroPrice::getPrice)
        .reduce(BigDecimal.ZERO, BigDecimal::add);
    return total.divide(BigDecimal.valueOf(verifiedPrices.size()), AVERAGE_PRICE_SCALE, RoundingMode.HALF_UP);
  }

  private CanesBoxPriceSnapshot findSnapshot(String weekStartDate) {
    return repository.findById(weekStartDate)
        .orElseThrow(() -> new IllegalArgumentException(
            "Raising Canes Box Index week was not found: " + weekStartDate));
  }

  private CanesBoxMetroPrice findMetroPrice(CanesBoxPriceSnapshot snapshot, String metroName) {
    return snapshot.getMetroPrices().stream()
        .filter(metroPrice -> metroMatches(metroPrice.getMetroName(), metroName))
        .findFirst()
        .orElseThrow(() -> new IllegalArgumentException("Metro was not found in snapshot: " + metroName));
  }

  private CanesBoxPriceSnapshot newSnapshot(LocalDate weekStart) {
    CanesBoxPriceSnapshot snapshot = new CanesBoxPriceSnapshot();
    snapshot.setId(weekStart.toString());
    snapshot.setWeekStartDate(weekStart.toString());
    snapshot.setCollectedOn(clock.instant());
    snapshot.setTotalMetroCount(properties.getMetros().size());
    return snapshot;
  }

  private void recalculateSnapshot(CanesBoxPriceSnapshot snapshot) {
    recalculateSnapshot(snapshot, Math.max(snapshot.getTotalMetroCount(), properties.getMetros().size()));
  }

  /**
   * Re-applies the public-menu plausibility floor, then recomputes the snapshot's counts and the
   * average of verified prices.
   */
  private void recalculateSnapshot(CanesBoxPriceSnapshot snapshot, int totalMetroCount) {
    List<CanesBoxMetroPrice> metroPrices = snapshot.getMetroPrices();
    for (CanesBoxMetroPrice metroPrice : metroPrices) {
      excludeImplausiblePublicMenuPrice(metroPrice);
    }
    List<CanesBoxMetroPrice> collectedPrices = metroPrices.stream()
        .filter(CanesBoxMetroPrice::hasCollectedPrice)
        .toList();
    List<CanesBoxMetroPrice> verifiedPrices = collectedPrices.stream()
        .filter(metroPrice -> metroPrice.effectiveQuality() == CanesBoxPriceQuality.VERIFIED)
        .toList();
    snapshot.setTotalMetroCount(Math.max(totalMetroCount, metroPrices.size()));
    snapshot.setSuccessfulMetroCount(collectedPrices.size());
    snapshot.setVerifiedMetroCount(verifiedPrices.size());
    snapshot.setProvisionalMetroCount(countWithQuality(metroPrices, CanesBoxPriceQuality.PROVISIONAL));
    snapshot.setExcludedMetroCount(countWithQuality(metroPrices, CanesBoxPriceQuality.EXCLUDED));
    snapshot.setAveragePrice(averagePriceOf(verifiedPrices));
  }

  private static int countWithQuality(List<CanesBoxMetroPrice> metroPrices, CanesBoxPriceQuality quality) {
    return (int) metroPrices.stream()
        .filter(metroPrice -> metroPrice.effectiveQuality() == quality)
        .count();
  }

  private void excludeImplausiblePublicMenuPrice(CanesBoxMetroPrice metroPrice) {
    boolean isPublicMenuPrice =
        metroPrice.isFromSource(CanesBoxPriceSource.PUBLIC_MENU) && metroPrice.getPrice() != null;
    if (isPublicMenuPrice && metroPrice.getPrice().compareTo(properties.getMinimumPublicMenuPrice()) < 0) {
      metroPrice.excludeAsImplausible(
          "Public menu fallback price was implausibly low: " + metroPrice.getPrice());
    }
  }

  /** Whether two metro names match ignoring case and punctuation, or one is a prefix of the other. */
  private static boolean metroMatches(String storedMetroName, String requestedMetroName) {
    String normalizedStored = lettersAndDigitsOf(storedMetroName);
    String normalizedRequested = lettersAndDigitsOf(requestedMetroName);
    return normalizedStored.equals(normalizedRequested)
        || normalizedStored.startsWith(normalizedRequested)
        || normalizedRequested.startsWith(normalizedStored);
  }

  private static String lettersAndDigitsOf(String text) {
    return String.valueOf(text)
        .toLowerCase(Locale.ROOT)
        .replaceAll("[^a-z0-9]+", "");
  }

  /**
   * Builds the public week detail. Stored snapshots are recalculated in memory first, so current
   * plausibility and quality rules apply to old weeks; nothing is saved.
   */
  private CanesBoxWeeklyPriceDetail detailOf(CanesBoxPriceSnapshot snapshot) {
    if (!snapshot.getMetroPrices().isEmpty()) {
      recalculateSnapshot(snapshot);
    }
    return new CanesBoxWeeklyPriceDetail(
        snapshot.getWeekStartDate(),
        snapshot.getCollectedOn(),
        snapshot.getAveragePrice(),
        snapshot.getCurrency(),
        snapshot.getSuccessfulMetroCount(),
        snapshot.getTotalMetroCount(),
        snapshot.getVerifiedMetroCount(),
        snapshot.getProvisionalMetroCount(),
        snapshot.getExcludedMetroCount(),
        snapshot.getMetroPrices().stream()
            .map(metroPrice -> metroPrice.copyWithFailureReason(publicFailureReason(metroPrice.getFailureReason())))
            .toList());
  }

  /** Replaces a bare {@code null} left in legacy failure messages with readable text. */
  private static String publicFailureReason(String failureReason) {
    if (failureReason == null || failureReason.isBlank()) {
      return failureReason;
    }
    return failureReason.replaceAll("(?i)\\bnull\\b", PUBLIC_MISSING_DETAIL);
  }

  private ZoneId collectionZone() {
    return ZoneId.of(properties.getCollection().getZone());
  }

  private LocalDate currentWeekStart() {
    return LocalDate.now(clock.withZone(collectionZone()))
        .with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
  }
}
