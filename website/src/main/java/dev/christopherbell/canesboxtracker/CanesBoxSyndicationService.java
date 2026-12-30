package dev.christopherbell.canesboxtracker;

import dev.christopherbell.canesboxtracker.CanesBoxTrackerService.HistoryView;
import dev.christopherbell.canesboxtracker.api.CanesBoxPagePreview;
import dev.christopherbell.canesboxtracker.api.CanesBoxPagePreviewProvider;
import dev.christopherbell.canesboxtracker.model.CanesBoxMetroPrice;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceQuality;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerHistory;
import dev.christopherbell.canesboxtracker.model.CanesBoxWeeklyPriceDetail;
import java.io.StringWriter;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;
import javax.xml.stream.XMLOutputFactory;
import javax.xml.stream.XMLStreamException;
import javax.xml.stream.XMLStreamWriter;
import org.springframework.stereotype.Service;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * Renders public Atom 1.0 syndication feeds, flat dark SVG badges, and live Open Graph metadata
 * for the Raising Cane's Box Index by reading cached history without modifying collection state.
 */
@Service
public class CanesBoxSyndicationService implements CanesBoxPagePreviewProvider {
  public static final String CANONICAL_PAGE_URL = "https://www.christopherbell.dev/canes-box-tracker";
  public static final String FEED_URL = CANONICAL_PAGE_URL + "/feed.xml";
  public static final String FEED_MEDIA_TYPE = "application/atom+xml;charset=UTF-8";
  public static final String SVG_MEDIA_TYPE = "image/svg+xml;charset=UTF-8";
  public static final String PUBLIC_CACHE_CONTROL =
      "public, max-age=300, stale-while-revalidate=600";

  static final int MAX_FEED_ENTRIES = 52;
  static final int MAX_METRO_QUERY_LENGTH = 80;
  static final int MAX_METRO_MOVERS = 3;
  static final String EMPTY_FEED_UPDATED_ISO = "2026-01-01T00:00:00Z";

  private static final String ATOM_NAMESPACE = "http://www.w3.org/2005/Atom";
  private static final String SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  private static final String FEED_TITLE = "Raising Cane's Box Index";
  private static final String FEED_SUBTITLE =
      "Weekly average pre-tax Raising Cane's Box Combo prices across tracked U.S. metros.";
  private static final String DEFAULT_NATIONAL_DESCRIPTION =
      "Weekly average Box Combo prices across major Raising Canes metros.";
  private static final String BADGE_NATIONAL_LABEL = "Canes Box Index";
  private static final String BADGE_METRO_LABEL_PREFIX = "Canes Index \u00B7 ";
  private static final String NO_DATA_TEXT = "No data";
  private static final String NO_VERIFIED_PRICE_TEXT = "No verified price";
  private static final int ETAG_HEX_LENGTH = 32;
  private static final int PRICE_SCALE = 2;
  private static final int YOY_SCALE = 1;

  // Quiet dark palette aligned with PUBLICATION_THEMES.dark in canes-box-export.js.
  private static final String BADGE_BG_COLOR = "#1c211f";
  private static final String BADGE_LABEL_BG_COLOR = "#222825";
  private static final String BADGE_BORDER_COLOR = "#444a43";
  private static final String BADGE_LABEL_INK_COLOR = "#b5b8ad";
  private static final String BADGE_VALUE_INK_COLOR = "#edeadf";
  private static final String BADGE_ACCENT_HIGHER = "#e58c6f";
  private static final String BADGE_ACCENT_LOWER = "#7fb08a";
  private static final String BADGE_ACCENT_NEUTRAL = "#b5b8ad";
  private static final String BADGE_FONT_FAMILY =
      "'Segoe UI', system-ui, -apple-system, sans-serif";
  private static final int BADGE_HEIGHT_PX = 24;
  private static final int BADGE_ACCENT_WIDTH_PX = 3;
  private static final int BADGE_PADDING_X_PX = 10;
  private static final int BADGE_TEXT_SAFETY_PX = 4;

  private static final Pattern CONTROL_CHARS_PATTERN = Pattern.compile("[\\p{Cc}]+");
  private static final Pattern MULTI_SPACE_PATTERN = Pattern.compile("\\s{2,}");
  private static final Pattern NON_ALNUM_PATTERN = Pattern.compile("[^a-z0-9]+");

  private final CanesBoxTrackerService trackerService;

  /** Creates a syndication renderer backed by the read-only tracker history cache. */
  public CanesBoxSyndicationService(CanesBoxTrackerService trackerService) {
    this.trackerService = trackerService;
  }

  /** Rendered response payload paired with its deterministic weak SHA-256 ETag. */
  public record RenderedPayload(String body, String etag) {}

  private record MonthlyYearOverYear(BigDecimal percent, String latestMonth, String comparisonMonth) {}

  private record MetroMover(String metroName, BigDecimal delta) {}

  private record BadgeContent(String label, String value, String accentColor) {}

  /**
   * Renders up to 52 weekly index releases as a deterministic Atom 1.0 document, newest first.
   */
  public RenderedPayload renderAtomFeed() {
    CanesBoxTrackerHistory history = loadSummaryHistory();
    List<CanesBoxWeeklyPriceDetail> chronologicalWeeks = sortWeeksChronologically(history.weeks());
    List<CanesBoxWeeklyPriceDetail> newestFirstWeeks = chronologicalWeeks.reversed();
    int entryCount = Math.min(MAX_FEED_ENTRIES, newestFirstWeeks.size());
    List<CanesBoxWeeklyPriceDetail> feedEntries = newestFirstWeeks.subList(0, entryCount);
    String feedUpdated = feedEntries.isEmpty()
        ? EMPTY_FEED_UPDATED_ISO
        : entryUpdatedTimestampFor(feedEntries.getFirst());

    Map<String, Integer> chronologicalIndexByWeek = new HashMap<>(chronologicalWeeks.size());
    for (int index = 0; index < chronologicalWeeks.size(); index++) {
      chronologicalIndexByWeek.put(chronologicalWeeks.get(index).weekStartDate(), index);
    }

    StringWriter buffer = new StringWriter();
    XMLStreamWriter writer = null;
    try {
      writer = XMLOutputFactory.newFactory().createXMLStreamWriter(buffer);
      writer.writeStartDocument(StandardCharsets.UTF_8.name(), "1.0");
      writer.writeStartElement("feed");
      writer.writeDefaultNamespace(ATOM_NAMESPACE);

      writeElement(writer, "id", FEED_URL);
      writeElement(writer, "title", FEED_TITLE);
      writeElement(writer, "subtitle", FEED_SUBTITLE);
      writeLink(writer, "self", FEED_MEDIA_TYPE, FEED_URL);
      writeLink(writer, "alternate", "text/html", CANONICAL_PAGE_URL);
      writeElement(writer, "updated", feedUpdated);

      writer.writeStartElement("author");
      writeElement(writer, "name", "Christopher Bell");
      writer.writeEndElement();

      for (CanesBoxWeeklyPriceDetail week : feedEntries) {
        int weekIndex = chronologicalIndexByWeek.getOrDefault(week.weekStartDate(), -1);
        List<CanesBoxWeeklyPriceDetail> weeksThroughEntry =
            weekIndex >= 0 ? chronologicalWeeks.subList(0, weekIndex + 1) : List.of(week);
        CanesBoxWeeklyPriceDetail priorPricedWeek =
            findPriorPricedWeek(chronologicalWeeks, weekIndex);
        writeAtomEntry(writer, week, weeksThroughEntry, priorPricedWeek);
      }

      writer.writeEndElement();
      writer.writeEndDocument();
      writer.flush();
    } catch (XMLStreamException xmlFailure) {
      throw new IllegalStateException("Failed to render Raising Cane's Box Index Atom feed.", xmlFailure);
    } finally {
      closeQuietly(writer);
    }
    String xmlBody = buffer.toString();
    return new RenderedPayload(xmlBody, weakEtagFor(xmlBody));
  }

  /**
   * Renders a quiet flat dark SVG badge for the national index or an optional {@code ?metro=} query.
   */
  public RenderedPayload renderBadgeSvg(String rawMetro) {
    CanesBoxTrackerHistory history = loadSummaryHistory();
    String cleanMetro = sanitizeMetroQuery(rawMetro);
    BadgeContent badge = cleanMetro.isEmpty()
        ? buildNationalBadge(history)
        : buildMetroBadge(history, cleanMetro);

    int labelTextWidth = estimateTextWidthPx(badge.label());
    int valueTextWidth = estimateTextWidthPx(badge.value());
    int labelWidth = BADGE_ACCENT_WIDTH_PX + BADGE_PADDING_X_PX + labelTextWidth
        + BADGE_PADDING_X_PX + BADGE_TEXT_SAFETY_PX;
    int valueWidth = BADGE_PADDING_X_PX + valueTextWidth + BADGE_PADDING_X_PX + BADGE_TEXT_SAFETY_PX;
    int totalWidth = labelWidth + valueWidth;
    int labelTextX = BADGE_ACCENT_WIDTH_PX + BADGE_PADDING_X_PX + (labelTextWidth / 2) + 2;
    int valueTextX = labelWidth + BADGE_PADDING_X_PX + (valueTextWidth / 2) + 2;
    String accessibleLabel = badge.label() + ": " + badge.value();

    StringWriter buffer = new StringWriter();
    XMLStreamWriter writer = null;
    try {
      writer = XMLOutputFactory.newFactory().createXMLStreamWriter(buffer);
      writer.writeStartElement("svg");
      writer.writeDefaultNamespace(SVG_NAMESPACE);
      writer.writeAttribute("width", String.valueOf(totalWidth));
      writer.writeAttribute("height", String.valueOf(BADGE_HEIGHT_PX));
      writer.writeAttribute("viewBox", "0 0 " + totalWidth + " " + BADGE_HEIGHT_PX);
      writer.writeAttribute("role", "img");
      writer.writeAttribute("aria-labelledby", "badge-title");

      writer.writeStartElement("title");
      writer.writeAttribute("id", "badge-title");
      writer.writeCharacters(stripXmlIllegalControls(accessibleLabel));
      writer.writeEndElement();

      // Outer background and border.
      writer.writeEmptyElement("rect");
      writer.writeAttribute("x", "0.5");
      writer.writeAttribute("y", "0.5");
      writer.writeAttribute("width", String.valueOf(totalWidth - 1));
      writer.writeAttribute("height", String.valueOf(BADGE_HEIGHT_PX - 1));
      writer.writeAttribute("rx", "2");
      writer.writeAttribute("fill", BADGE_BG_COLOR);
      writer.writeAttribute("stroke", BADGE_BORDER_COLOR);
      writer.writeAttribute("stroke-width", "1");

      // Label segment fill.
      writer.writeEmptyElement("rect");
      writer.writeAttribute("x", "1");
      writer.writeAttribute("y", "1");
      writer.writeAttribute("width", String.valueOf(labelWidth - 1));
      writer.writeAttribute("height", String.valueOf(BADGE_HEIGHT_PX - 2));
      writer.writeAttribute("fill", BADGE_LABEL_BG_COLOR);

      // Left accent strip.
      writer.writeEmptyElement("rect");
      writer.writeAttribute("x", "1");
      writer.writeAttribute("y", "1");
      writer.writeAttribute("width", String.valueOf(BADGE_ACCENT_WIDTH_PX));
      writer.writeAttribute("height", String.valueOf(BADGE_HEIGHT_PX - 2));
      writer.writeAttribute("fill", badge.accentColor());

      // Divider between label and value segments.
      writer.writeEmptyElement("line");
      writer.writeAttribute("x1", String.valueOf(labelWidth));
      writer.writeAttribute("y1", "1");
      writer.writeAttribute("x2", String.valueOf(labelWidth));
      writer.writeAttribute("y2", String.valueOf(BADGE_HEIGHT_PX - 1));
      writer.writeAttribute("stroke", BADGE_BORDER_COLOR);
      writer.writeAttribute("stroke-width", "1");

      writeCenteredSvgText(writer, labelTextX, 16, BADGE_LABEL_INK_COLOR, "400", badge.label());
      writeCenteredSvgText(writer, valueTextX, 16, BADGE_VALUE_INK_COLOR, "600", badge.value());

      writer.writeEndElement();
      writer.flush();
    } catch (XMLStreamException xmlFailure) {
      throw new IllegalStateException("Failed to render Raising Cane's Box Index SVG badge.", xmlFailure);
    } finally {
      closeQuietly(writer);
    }
    String svgBody = buffer.toString();
    return new RenderedPayload(svgBody, weakEtagFor(svgBody));
  }

  @Override
  public CanesBoxPagePreview buildPagePreviewMetadata(String rawMetro) {
    CanesBoxTrackerHistory history = loadSummaryHistory();
    String cleanMetro = sanitizeMetroQuery(rawMetro);
    if (cleanMetro.isEmpty()) {
      return buildNationalPreviewMetadata(history);
    }
    return buildMetroPreviewMetadata(history, cleanMetro);
  }

  /**
   * Compares an HTTP {@code If-None-Match} header value against the current weak ETag using
   * RFC 9110 weak comparison.
   */
  public static boolean matchesIfNoneMatch(String ifNoneMatchHeader, String currentEtag) {
    if (ifNoneMatchHeader == null || ifNoneMatchHeader.isBlank()
        || currentEtag == null || currentEtag.isBlank()) {
      return false;
    }
    String currentOpaqueTag = stripWeakPrefix(currentEtag.strip());
    for (String candidate : ifNoneMatchHeader.split(",")) {
      String trimmed = candidate.strip();
      if ("*".equals(trimmed)) {
        return true;
      }
      if (stripWeakPrefix(trimmed).equals(currentOpaqueTag)) {
        return true;
      }
    }
    return false;
  }

  /** Sanitizes a raw {@code ?metro=} query value: strips control chars, trims, collapses spaces, caps length. */
  static String sanitizeMetroQuery(String rawMetro) {
    if (rawMetro == null) {
      return "";
    }
    String withoutControls = CONTROL_CHARS_PATTERN.matcher(rawMetro).replaceAll(" ").trim();
    String collapsed = MULTI_SPACE_PATTERN.matcher(withoutControls).replaceAll(" ");
    if (collapsed.length() > MAX_METRO_QUERY_LENGTH) {
      return collapsed.substring(0, MAX_METRO_QUERY_LENGTH).trim();
    }
    return collapsed;
  }

  /** Removes code points forbidden in XML 1.0 character data while preserving valid Unicode. */
  static String stripXmlIllegalControls(String text) {
    if (text == null || text.isEmpty()) {
      return "";
    }
    StringBuilder clean = new StringBuilder(text.length());
    text.codePoints().forEach(codePoint -> {
      if (isValidXmlCodePoint(codePoint)) {
        clean.appendCodePoint(codePoint);
      }
    });
    return clean.toString();
  }

  /** Computes a deterministic weak SHA-256 ETag over rendered UTF-8 bytes. */
  static String weakEtagFor(String renderedUtf8Content) {
    byte[] contentBytes = renderedUtf8Content.getBytes(StandardCharsets.UTF_8);
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256").digest(contentBytes);
      return "W/\"" + HexFormat.of().formatHex(digest).substring(0, ETAG_HEX_LENGTH) + "\"";
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException("SHA-256 is unavailable.", impossible);
    }
  }

  private CanesBoxTrackerHistory loadSummaryHistory() {
    CanesBoxTrackerService.CachedHistoryView cached =
        trackerService.getCachedHistory(HistoryView.SUMMARY);
    if (cached == null || cached.history() == null) {
      return new CanesBoxTrackerHistory(null, List.of());
    }
    return cached.history();
  }

  private BadgeContent buildNationalBadge(CanesBoxTrackerHistory history) {
    CanesBoxWeeklyPriceDetail latest = latestWeekFrom(history);
    if (latest == null || latest.averagePrice() == null) {
      return new BadgeContent(BADGE_NATIONAL_LABEL, NO_DATA_TEXT, BADGE_ACCENT_NEUTRAL);
    }
    Optional<MonthlyYearOverYear> yoy =
        computeMonthlyYearOverYear(sortWeeksChronologically(history.weeks()));
    String valueText = yoy
        .map(trend -> formatUsd(latest.averagePrice()) + " (" + formatSignedPercent(trend.percent()) + " YoY)")
        .orElseGet(() -> formatUsd(latest.averagePrice()));
    String accentColor = yoy
        .map(trend -> accentColorForTrend(trend.percent()))
        .orElse(BADGE_ACCENT_HIGHER);
    return new BadgeContent(BADGE_NATIONAL_LABEL, valueText, accentColor);
  }

  private BadgeContent buildMetroBadge(CanesBoxTrackerHistory history, String cleanMetro) {
    Optional<CanesBoxMetroPrice> matched = findVerifiedMetro(latestWeekFrom(history), cleanMetro);
    if (matched.isEmpty()) {
      return new BadgeContent(BADGE_METRO_LABEL_PREFIX + cleanMetro, NO_DATA_TEXT, BADGE_ACCENT_NEUTRAL);
    }
    CanesBoxMetroPrice metro = matched.get();
    String displayName = safeDisplayName(metro.getMetroName(), cleanMetro);
    return new BadgeContent(
        BADGE_METRO_LABEL_PREFIX + displayName,
        formatUsd(metro.getPrice()),
        BADGE_ACCENT_HIGHER);
  }

  private CanesBoxPagePreview buildNationalPreviewMetadata(CanesBoxTrackerHistory history) {
    CanesBoxWeeklyPriceDetail latest = latestWeekFrom(history);
    if (latest == null || latest.averagePrice() == null) {
      return new CanesBoxPagePreview(
          "Raising Canes Box Index",
          "CB | Raising Canes Box Index",
          DEFAULT_NATIONAL_DESCRIPTION,
          CANONICAL_PAGE_URL);
    }
    String formattedPrice = formatUsd(latest.averagePrice());
    Optional<MonthlyYearOverYear> yoy =
        computeMonthlyYearOverYear(sortWeeksChronologically(history.weeks()));
    String yoySegment = yoy
        .map(trend -> " (" + formatSignedPercent(trend.percent()) + " YoY)")
        .orElse("");
    int verifiedMetros = latest.verifiedMetroCount();
    int storeCount = totalVerifiedStoreCount(latest);
    String description = "Latest Box Combo avg " + formattedPrice + yoySegment
        + " across " + verifiedMetros + " " + pluralize(verifiedMetros, "verified metro", "verified metros")
        + " (" + storeCount + " " + pluralize(storeCount, "store", "stores") + "). Week of "
        + latest.weekStartDate() + ".";
    return new CanesBoxPagePreview(
        "Raising Canes Box Index",
        "CB | Raising Canes Box Index \u2014 " + formattedPrice,
        description,
        CANONICAL_PAGE_URL);
  }

  private CanesBoxPagePreview buildMetroPreviewMetadata(
      CanesBoxTrackerHistory history,
      String cleanMetro
  ) {
    CanesBoxWeeklyPriceDetail latest = latestWeekFrom(history);
    Optional<CanesBoxMetroPrice> matched = findVerifiedMetro(latest, cleanMetro);
    if (matched.isEmpty() || latest == null) {
      return new CanesBoxPagePreview(
          cleanMetro + " | Raising Canes Box Index",
          "CB | " + cleanMetro + " Box Combo Index",
          "Weekly verified Raising Canes Box Combo price trend for " + cleanMetro + ".",
          metroCanonicalUrl(cleanMetro));
    }
    CanesBoxMetroPrice metro = matched.get();
    String displayName = safeDisplayName(metro.getMetroName(), cleanMetro);
    String formattedPrice = formatUsd(metro.getPrice());
    Optional<MonthlyYearOverYear> metroYoy =
        computeMetroMonthlyYearOverYear(sortWeeksChronologically(history.weeks()), displayName);
    String yoySegment = metroYoy
        .map(trend -> " (" + formatSignedPercent(trend.percent()) + " YoY)")
        .orElse("");
    int storeCount = storeCountForVerifiedMetro(metro);
    String description = displayName + " Box Combo avg " + formattedPrice + yoySegment
        + " from " + storeCount + " " + pluralize(storeCount, "store", "stores")
        + ". Week of " + latest.weekStartDate() + ".";
    return new CanesBoxPagePreview(
        displayName + " | Raising Canes Box Index",
        "CB | " + displayName + " Box Combo \u2014 " + formattedPrice,
        description,
        metroCanonicalUrl(displayName));
  }

  private void writeAtomEntry(
      XMLStreamWriter writer,
      CanesBoxWeeklyPriceDetail week,
      List<CanesBoxWeeklyPriceDetail> weeksThroughEntry,
      CanesBoxWeeklyPriceDetail priorPricedWeek
  ) throws XMLStreamException {
    String weekDate = week.weekStartDate() == null ? "unknown" : week.weekStartDate();
    String updatedIso = entryUpdatedTimestampFor(week);
    String entryTitle = week.averagePrice() != null
        ? FEED_TITLE + " \u2014 Week of " + weekDate + ": " + formatUsd(week.averagePrice())
        : FEED_TITLE + " \u2014 Week of " + weekDate + ": " + NO_VERIFIED_PRICE_TEXT;
    String summaryText = buildEntrySummary(week, weekDate, weeksThroughEntry, priorPricedWeek);

    writer.writeStartElement("entry");
    writeElement(writer, "id", CANONICAL_PAGE_URL + "#week-" + weekDate);
    writeElement(writer, "title", entryTitle);
    writeLink(writer, "alternate", "text/html", CANONICAL_PAGE_URL);
    writeElement(writer, "updated", updatedIso);
    writeElement(writer, "published", updatedIso);
    writer.writeStartElement("summary");
    writer.writeAttribute("type", "text");
    writer.writeCharacters(stripXmlIllegalControls(summaryText));
    writer.writeEndElement();
    writer.writeEndElement();
  }

  private String buildEntrySummary(
      CanesBoxWeeklyPriceDetail week,
      String weekDate,
      List<CanesBoxWeeklyPriceDetail> weeksThroughEntry,
      CanesBoxWeeklyPriceDetail priorPricedWeek
  ) {
    int verifiedMetros = week.verifiedMetroCount();
    int storeCount = totalVerifiedStoreCount(week);
    if (week.averagePrice() == null) {
      return NO_VERIFIED_PRICE_TEXT + " for week of " + weekDate + ". "
          + verifiedMetros + " " + pluralize(verifiedMetros, "verified metro", "verified metros")
          + ", " + storeCount + " " + pluralize(storeCount, "store sample", "store samples") + ".";
    }
    StringBuilder summary = new StringBuilder();
    summary.append("National average: ").append(formatUsd(week.averagePrice()));
    computeMonthlyYearOverYear(weeksThroughEntry).ifPresent(trend ->
        summary.append(" (").append(formatSignedPercent(trend.percent())).append(" YoY)"));
    summary.append(". ")
        .append(verifiedMetros).append(' ')
        .append(pluralize(verifiedMetros, "verified metro", "verified metros"))
        .append(", ")
        .append(storeCount).append(' ')
        .append(pluralize(storeCount, "store sample", "store samples"))
        .append('.');

    List<MetroMover> movers = computeTopMetroMovers(week, priorPricedWeek);
    if (!movers.isEmpty()) {
      summary.append(" Top movers: ");
      for (int index = 0; index < movers.size(); index++) {
        if (index > 0) {
          summary.append(", ");
        }
        MetroMover mover = movers.get(index);
        summary.append(mover.metroName())
            .append(" (")
            .append(formatSignedUsd(mover.delta()))
            .append(')');
      }
      summary.append('.');
    }
    return summary.toString();
  }

  private static List<MetroMover> computeTopMetroMovers(
      CanesBoxWeeklyPriceDetail currentWeek,
      CanesBoxWeeklyPriceDetail priorPricedWeek
  ) {
    if (priorPricedWeek == null) {
      return List.of();
    }
    Map<String, CanesBoxMetroPrice> priorByKey = verifiedMetrosByKey(priorPricedWeek);
    if (priorByKey.isEmpty()) {
      return List.of();
    }
    List<MetroMover> movers = new ArrayList<>();
    for (CanesBoxMetroPrice currentMetro : safeMetroPrices(currentWeek)) {
      if (!isVerifiedCollectedMetro(currentMetro)) {
        continue;
      }
      String key = normalizeMetroKey(currentMetro.getMetroName());
      if (key.isEmpty()) {
        continue;
      }
      CanesBoxMetroPrice priorMetro = priorByKey.get(key);
      if (priorMetro == null) {
        continue;
      }
      BigDecimal delta = currentMetro.getPrice().subtract(priorMetro.getPrice())
          .setScale(PRICE_SCALE, RoundingMode.HALF_UP);
      if (delta.signum() == 0) {
        continue;
      }
      movers.add(new MetroMover(currentMetro.getMetroName(), delta));
    }
    movers.sort(Comparator
        .comparing((MetroMover mover) -> mover.delta().abs(), Comparator.reverseOrder())
        .thenComparing(MetroMover::metroName, String.CASE_INSENSITIVE_ORDER));
    return movers.size() <= MAX_METRO_MOVERS ? movers : movers.subList(0, MAX_METRO_MOVERS);
  }

  private static Optional<MonthlyYearOverYear> computeMetroMonthlyYearOverYear(
      List<CanesBoxWeeklyPriceDetail> chronologicalWeeks,
      String metroName
  ) {
    String targetKey = normalizeMetroKey(metroName);
    if (targetKey.isEmpty()) {
      return Optional.empty();
    }
    List<CanesBoxWeeklyPriceDetail> metroWeeks = new ArrayList<>();
    for (CanesBoxWeeklyPriceDetail week : chronologicalWeeks) {
      CanesBoxMetroPrice matched = verifiedMetrosByKey(week).get(targetKey);
      if (matched != null) {
        metroWeeks.add(new CanesBoxWeeklyPriceDetail(
            week.weekStartDate(),
            week.collectedOn(),
            matched.getPrice(),
            week.currency(),
            1,
            1,
            1,
            0,
            0,
            List.of(matched)));
      }
    }
    return computeMonthlyYearOverYear(metroWeeks);
  }

  /**
   * Computes calendar-month YoY change by averaging priced weeks per {@code YYYY-MM} month
   * and comparing the latest month that has a matching {@code (YYYY-1)-MM} prior-year month.
   */
  private static Optional<MonthlyYearOverYear> computeMonthlyYearOverYear(
      List<CanesBoxWeeklyPriceDetail> chronologicalWeeks
  ) {
    Map<String, BigDecimal> sumByMonth = new LinkedHashMap<>();
    Map<String, Integer> countByMonth = new HashMap<>();
    for (CanesBoxWeeklyPriceDetail week : chronologicalWeeks) {
      if (week.averagePrice() == null || week.weekStartDate() == null) {
        continue;
      }
      String monthKey = calendarMonthKeyOf(week.weekStartDate());
      if (monthKey == null) {
        continue;
      }
      sumByMonth.merge(monthKey, week.averagePrice(), BigDecimal::add);
      countByMonth.merge(monthKey, 1, Integer::sum);
    }
    List<String> orderedMonths = new ArrayList<>(sumByMonth.keySet());
    orderedMonths.sort(Comparator.reverseOrder());
    for (String currentMonth : orderedMonths) {
      int year = Integer.parseInt(currentMonth.substring(0, 4));
      String month = currentMonth.substring(5, 7);
      String priorYearMonth = (year - 1) + "-" + month;
      if (!sumByMonth.containsKey(priorYearMonth)) {
        continue;
      }
      BigDecimal currentAverage = sumByMonth.get(currentMonth)
          .divide(BigDecimal.valueOf(countByMonth.get(currentMonth)), 6, RoundingMode.HALF_UP);
      BigDecimal priorAverage = sumByMonth.get(priorYearMonth)
          .divide(BigDecimal.valueOf(countByMonth.get(priorYearMonth)), 6, RoundingMode.HALF_UP);
      if (priorAverage.signum() <= 0) {
        continue;
      }
      BigDecimal percent = currentAverage.subtract(priorAverage)
          .multiply(BigDecimal.valueOf(100))
          .divide(priorAverage, YOY_SCALE, RoundingMode.HALF_UP);
      if (percent.signum() == 0) {
        percent = BigDecimal.ZERO.setScale(YOY_SCALE, RoundingMode.HALF_UP);
      }
      return Optional.of(new MonthlyYearOverYear(percent, currentMonth, priorYearMonth));
    }
    return Optional.empty();
  }

  private static String calendarMonthKeyOf(String weekStartDate) {
    if (weekStartDate == null || weekStartDate.length() < 7) {
      return null;
    }
    String candidate = weekStartDate.substring(0, 7);
    try {
      LocalDate.parse(candidate + "-01");
      return candidate;
    } catch (DateTimeParseException invalidDate) {
      return null;
    }
  }

  private static CanesBoxWeeklyPriceDetail findPriorPricedWeek(
      List<CanesBoxWeeklyPriceDetail> chronologicalWeeks,
      int currentWeekIndex
  ) {
    for (int index = currentWeekIndex - 1; index >= 0; index--) {
      CanesBoxWeeklyPriceDetail candidate = chronologicalWeeks.get(index);
      if (candidate.averagePrice() != null) {
        return candidate;
      }
    }
    return null;
  }

  private static List<CanesBoxWeeklyPriceDetail> sortWeeksChronologically(
      List<CanesBoxWeeklyPriceDetail> rawWeeks
  ) {
    if (rawWeeks == null || rawWeeks.isEmpty()) {
      return List.of();
    }
    return rawWeeks.stream()
        .filter(week -> week != null && week.weekStartDate() != null && !week.weekStartDate().isBlank())
        .sorted(Comparator.comparing(CanesBoxWeeklyPriceDetail::weekStartDate))
        .toList();
  }

  private static CanesBoxWeeklyPriceDetail latestWeekFrom(CanesBoxTrackerHistory history) {
    if (history == null) {
      return null;
    }
    if (history.latest() != null) {
      return history.latest();
    }
    List<CanesBoxWeeklyPriceDetail> sorted = sortWeeksChronologically(history.weeks());
    return sorted.isEmpty() ? null : sorted.getLast();
  }

  private static Optional<CanesBoxMetroPrice> findVerifiedMetro(
      CanesBoxWeeklyPriceDetail week,
      String cleanMetro
  ) {
    String requestedKey = normalizeMetroKey(cleanMetro);
    if (requestedKey.isEmpty() || week == null) {
      return Optional.empty();
    }
    return Optional.ofNullable(verifiedMetrosByKey(week).get(requestedKey));
  }

  private static Map<String, CanesBoxMetroPrice> verifiedMetrosByKey(CanesBoxWeeklyPriceDetail week) {
    Map<String, CanesBoxMetroPrice> matched = new LinkedHashMap<>();
    for (CanesBoxMetroPrice metro : safeMetroPrices(week)) {
      if (!isVerifiedCollectedMetro(metro)) {
        continue;
      }
      String key = normalizeMetroKey(metro.getMetroName());
      if (!key.isEmpty()) {
        matched.putIfAbsent(key, metro);
      }
    }
    return matched;
  }

  private static boolean isVerifiedCollectedMetro(CanesBoxMetroPrice metro) {
    return metro != null
        && metro.hasCollectedPrice()
        && metro.effectiveQuality() == CanesBoxPriceQuality.VERIFIED;
  }

  private static List<CanesBoxMetroPrice> safeMetroPrices(CanesBoxWeeklyPriceDetail week) {
    if (week == null || week.metroPrices() == null) {
      return List.of();
    }
    return week.metroPrices();
  }

  private static int totalVerifiedStoreCount(CanesBoxWeeklyPriceDetail week) {
    return safeMetroPrices(week).stream()
        .filter(CanesBoxSyndicationService::isVerifiedCollectedMetro)
        .mapToInt(CanesBoxSyndicationService::storeCountForVerifiedMetro)
        .sum();
  }

  /** Matches {@code CanesBoxTrackerService.storeCountForVerifiedMetro} so backend counts stay consistent. */
  private static int storeCountForVerifiedMetro(CanesBoxMetroPrice metroPrice) {
    int sampleListSize = metroPrice.getStoreSamples() == null ? 0 : metroPrice.getStoreSamples().size();
    int reportedCount = Math.max(metroPrice.getSampleCount(), sampleListSize);
    return reportedCount > 0 ? reportedCount : 1;
  }

  private static String entryUpdatedTimestampFor(CanesBoxWeeklyPriceDetail week) {
    if (week.collectedOn() != null) {
      return week.collectedOn().toString();
    }
    String weekDate = week.weekStartDate();
    if (weekDate != null) {
      try {
        return LocalDate.parse(weekDate) + "T00:00:00Z";
      } catch (DateTimeParseException invalidDate) {
        return EMPTY_FEED_UPDATED_ISO;
      }
    }
    return EMPTY_FEED_UPDATED_ISO;
  }

  private static String normalizeMetroKey(String name) {
    if (name == null) {
      return "";
    }
    return NON_ALNUM_PATTERN.matcher(name.toLowerCase(Locale.ROOT)).replaceAll("");
  }

  private static String safeDisplayName(String canonicalName, String fallback) {
    String sanitized = sanitizeMetroQuery(canonicalName);
    return sanitized.isEmpty() ? fallback : sanitized;
  }

  private static String metroCanonicalUrl(String metroName) {
    return UriComponentsBuilder.fromUriString(CANONICAL_PAGE_URL)
        .queryParam("metro", metroName)
        .build()
        .encode()
        .toUriString();
  }

  private static String accentColorForTrend(BigDecimal yoyPercent) {
    if (yoyPercent.signum() > 0) {
      return BADGE_ACCENT_HIGHER;
    }
    if (yoyPercent.signum() < 0) {
      return BADGE_ACCENT_LOWER;
    }
    return BADGE_ACCENT_NEUTRAL;
  }

  private static String formatUsd(BigDecimal amount) {
    return "$" + amount.setScale(PRICE_SCALE, RoundingMode.HALF_UP).toPlainString();
  }

  private static String formatSignedUsd(BigDecimal delta) {
    BigDecimal rounded = delta.setScale(PRICE_SCALE, RoundingMode.HALF_UP);
    if (rounded.signum() > 0) {
      return "+$" + rounded.toPlainString();
    }
    if (rounded.signum() < 0) {
      return "-$" + rounded.abs().toPlainString();
    }
    return "$0.00";
  }

  private static String formatSignedPercent(BigDecimal percent) {
    BigDecimal rounded = percent.setScale(YOY_SCALE, RoundingMode.HALF_UP);
    if (rounded.signum() > 0) {
      return "+" + rounded.toPlainString() + "%";
    }
    return rounded.toPlainString() + "%";
  }

  private static String pluralize(int count, String singular, String plural) {
    return count == 1 ? singular : plural;
  }

  private static boolean isValidXmlCodePoint(int codePoint) {
    return codePoint == 0x9
        || codePoint == 0xA
        || codePoint == 0xD
        || (codePoint >= 0x20 && codePoint <= 0xD7FF)
        || (codePoint >= 0xE000 && codePoint <= 0xFFFD)
        || (codePoint >= 0x10000 && codePoint <= 0x10FFFF);
  }

  private static void writeElement(XMLStreamWriter writer, String localName, String text)
      throws XMLStreamException {
    writer.writeStartElement(localName);
    writer.writeCharacters(stripXmlIllegalControls(text));
    writer.writeEndElement();
  }

  private static void writeLink(XMLStreamWriter writer, String rel, String type, String href)
      throws XMLStreamException {
    writer.writeEmptyElement("link");
    writer.writeAttribute("rel", rel);
    writer.writeAttribute("type", type);
    writer.writeAttribute("href", href);
  }

  private static void writeCenteredSvgText(
      XMLStreamWriter writer,
      int x,
      int y,
      String fillColor,
      String fontWeight,
      String text
  ) throws XMLStreamException {
    writer.writeStartElement("text");
    writer.writeAttribute("x", String.valueOf(x));
    writer.writeAttribute("y", String.valueOf(y));
    writer.writeAttribute("text-anchor", "middle");
    writer.writeAttribute("fill", fillColor);
    writer.writeAttribute("font-family", BADGE_FONT_FAMILY);
    writer.writeAttribute("font-size", "11");
    writer.writeAttribute("font-weight", fontWeight);
    writer.writeCharacters(stripXmlIllegalControls(text));
    writer.writeEndElement();
  }

  /** Estimates rendered pixel width at 11px sans-serif with conservative per-class widths. */
  static int estimateTextWidthPx(String text) {
    String clean = stripXmlIllegalControls(text);
    double width = 0.0;
    for (int index = 0; index < clean.length(); index++) {
      char ch = clean.charAt(index);
      width += switch (ch) {
        case 'W', 'M', 'm', 'w', '%', '@', '\u2014' -> 9.0;
        case 'i', 'l', 'I', 'j', 't', 'f', 'r', '.', ',', ':', ';', '!', '|', '\'', '(', ')' -> 4.0;
        case ' ', '\u00B7' -> 3.8;
        default -> Character.isUpperCase(ch) ? 7.4 : 6.4;
      };
    }
    return (int) Math.ceil(width);
  }

  private static void closeQuietly(XMLStreamWriter writer) {
    if (writer == null) {
      return;
    }
    try {
      writer.close();
    } catch (XMLStreamException ignored) {
      // Closing a StringWriter-backed XMLStreamWriter cannot affect rendered output.
    }
  }

  private static String stripWeakPrefix(String entityTag) {
    if (entityTag.startsWith("W/")) {
      return entityTag.substring(2).strip();
    }
    return entityTag;
  }
}
