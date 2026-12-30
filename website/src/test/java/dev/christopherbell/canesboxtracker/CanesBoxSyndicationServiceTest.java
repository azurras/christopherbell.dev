package dev.christopherbell.canesboxtracker;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import dev.christopherbell.canesboxtracker.CanesBoxSyndicationService.RenderedPayload;
import dev.christopherbell.canesboxtracker.api.CanesBoxPagePreview;
import dev.christopherbell.canesboxtracker.CanesBoxTrackerService.CachedHistoryView;
import dev.christopherbell.canesboxtracker.CanesBoxTrackerService.HistoryView;
import dev.christopherbell.canesboxtracker.model.CanesBoxMetroPrice;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceConfidence;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceQuality;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceSource;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceStatus;
import dev.christopherbell.canesboxtracker.model.CanesBoxStoreSample;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerHistory;
import dev.christopherbell.canesboxtracker.model.CanesBoxWeeklyPriceDetail;
import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NamedNodeMap;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

class CanesBoxSyndicationServiceTest {
  private static final String ATOM_NS = "http://www.w3.org/2005/Atom";
  private static final String SVG_NS = "http://www.w3.org/2000/svg";

  private CanesBoxTrackerService trackerService;
  private CanesBoxSyndicationService syndicationService;

  @BeforeEach
  void setUp() {
    trackerService = mock(CanesBoxTrackerService.class);
    syndicationService = new CanesBoxSyndicationService(trackerService);
  }

  @Test
  void atomFeedListsNewestFirstWithYoYMoversStoreCountsAndUnpricedWeeks() throws Exception {
    List<CanesBoxWeeklyPriceDetail> weeks = List.of(
        week("2025-12-08", "11.00", "2025-12-08T12:00:00Z", List.of(
            verifiedMetro("Austin", "10.50", 2, List.of()),
            verifiedMetro("Dallas", "11.50", 1, List.of()))),
        week("2026-12-07", null, "2026-12-07T12:00:00Z", List.of()),
        week("2026-12-14", "11.50", "2026-12-14T12:00:00Z", List.of(
            verifiedMetro("Austin", "11.00", 2, List.of()),
            verifiedMetro("Dallas", "11.40", 1, List.of()),
            verifiedMetro("Chicago", "12.00", 1, List.of()),
            verifiedMetro("Denver", "12.10", 1, List.of()),
            verifiedMetro("Miami", "12.20", 1, List.of()))),
        week("2026-12-21", "11.88", "2026-12-21T12:00:00Z", List.of(
            verifiedMetro("Austin", "11.75", 1, List.of(sample("s1"), sample("s2"), sample("s3"))),
            verifiedMetro("Dallas", "11.40", 1, List.of()),
            verifiedMetro("Chicago", "12.60", 2, List.of()),
            verifiedMetro("Denver", "11.85", 1, List.of()),
            verifiedMetro("Miami", "12.70", 1, List.of()))));
    stubHistory(new CanesBoxTrackerHistory(weeks.getLast(), weeks));

    RenderedPayload first = syndicationService.renderAtomFeed();
    RenderedPayload second = syndicationService.renderAtomFeed();

    assertThat(second.body()).isEqualTo(first.body());
    assertThat(second.etag()).isEqualTo(first.etag());
    assertThat(first.etag()).matches("^W/\"[0-9a-f]{32}\"$");

    Document document = parseXml(first.body());
    Element feed = document.getDocumentElement();
    assertThat(feed.getNamespaceURI()).isEqualTo(ATOM_NS);
    assertThat(feed.getLocalName()).isEqualTo("feed");
    assertThat(textOf(feed, "updated")).isEqualTo("2026-12-21T12:00:00Z");

    NodeList entries = feed.getElementsByTagNameNS(ATOM_NS, "entry");
    assertThat(entries.getLength()).isEqualTo(4);

    Element newest = (Element) entries.item(0);
    assertThat(textOf(newest, "id")).isEqualTo("https://www.christopherbell.dev/canes-box-tracker#week-2026-12-21");
    assertThat(textOf(newest, "title")).contains("Week of 2026-12-21: $11.88");
    // Store count uses max(sampleCount, storeSamples.size()): Austin=3, Dallas=1, Chicago=2, Denver=1, Miami=1 => 8
    // As-of-entry Dec 2026 avg = (11.50 + 11.88)/2 = 11.69 vs Dec 2025 avg = 11.00 => +6.3% YoY
    // Movers vs 2026-12-14: Austin +$0.75, Chicago +$0.60, Miami +$0.50 (Denver -$0.25 excluded by cap of 3)
    String newestSummary = textOf(newest, "summary");
    assertThat(newestSummary)
        .contains("National average: $11.88 (+6.3% YoY)")
        .contains("5 verified metros, 8 store samples")
        .contains("Top movers: Austin (+$0.75), Chicago (+$0.60), Miami (+$0.50).")
        .doesNotContain("Denver");

    Element unpriced = (Element) entries.item(2);
    assertThat(textOf(unpriced, "title")).contains("No verified price");
    assertThat(textOf(unpriced, "summary")).contains("No verified price for week of 2026-12-07");
  }

  @Test
  void atomFeedCapsOutputAt52NewestEntries() throws Exception {
    List<CanesBoxWeeklyPriceDetail> weeks = new ArrayList<>();
    LocalDate start = LocalDate.of(2025, 1, 6);
    for (int i = 0; i < 60; i++) {
      String weekDate = start.plusWeeks(i).toString();
      weeks.add(week(weekDate, "11.50", weekDate + "T12:00:00Z", List.of()));
    }
    stubHistory(new CanesBoxTrackerHistory(weeks.getLast(), weeks));

    Document document = parseXml(syndicationService.renderAtomFeed().body());
    NodeList entries = document.getDocumentElement().getElementsByTagNameNS(ATOM_NS, "entry");
    assertThat(entries.getLength()).isEqualTo(52);
    assertThat(textOf((Element) entries.item(0), "id"))
        .endsWith("#week-" + start.plusWeeks(59));
    assertThat(textOf((Element) entries.item(51), "id"))
        .endsWith("#week-" + start.plusWeeks(8));
  }

  @Test
  void atomFeedHandlesEmptyHistoryDeterministicallyAndEscapesHostileText() throws Exception {
    stubHistory(new CanesBoxTrackerHistory(null, List.of()));
    RenderedPayload emptyFirst = syndicationService.renderAtomFeed();
    RenderedPayload emptySecond = syndicationService.renderAtomFeed();
    assertThat(emptyFirst.etag()).isEqualTo(emptySecond.etag());
    Document emptyDoc = parseXml(emptyFirst.body());
    assertThat(textOf(emptyDoc.getDocumentElement(), "updated"))
        .isEqualTo(CanesBoxSyndicationService.EMPTY_FEED_UPDATED_ISO);

    List<CanesBoxWeeklyPriceDetail> hostileWeeks = List.of(
        week("2026-12-14", "11.00", null, List.of(
            verifiedMetro("A\u0000<&>\"'B\u0007", "11.00", 1, List.of()))),
        week("2026-12-21", "11.50", null, List.of(
            verifiedMetro("A\u0000<&>\"'B\u0007", "11.50", 1, List.of()))));
    stubHistory(new CanesBoxTrackerHistory(hostileWeeks.getLast(), hostileWeeks));

    RenderedPayload hostileFeed = syndicationService.renderAtomFeed();
    Document hostileDoc = parseXml(hostileFeed.body());
    Element entry = (Element) hostileDoc.getElementsByTagNameNS(ATOM_NS, "entry").item(0);
    assertThat(textOf(entry, "summary")).contains("A<&>\"'B (+$0.50)");
    assertThat(textOf(entry, "updated")).isEqualTo("2026-12-21T00:00:00Z");
  }

  @Test
  void badgeRendersNationalMetroYoYFallbackAndBlankQueries() throws Exception {
    List<CanesBoxWeeklyPriceDetail> weeks = List.of(
        week("2025-12-08", "11.00", "2025-12-08T12:00:00Z", List.of()),
        week("2026-12-14", "11.55", "2026-12-14T12:00:00Z", List.of(
            verifiedMetro("Austin", "11.29", 3, List.of()),
            excludedMetro("Miami", "9.99"))));
    stubHistory(new CanesBoxTrackerHistory(weeks.getLast(), weeks));

    RenderedPayload national = syndicationService.renderBadgeSvg(null);
    assertThat(national.etag()).matches("^W/\"[0-9a-f]{32}\"$");
    assertThat(syndicationService.renderBadgeSvg("   ").body()).isEqualTo(national.body());
    Document nationalDoc = parseXml(national.body());
    assertSafeSvgTree(nationalDoc);
    assertThat(national.body())
        .contains("Canes Box Index")
        .contains("$11.55 (+5.0% YoY)")
        .contains("#1c211f")
        .contains("#222825")
        .contains("#e58c6f");

    RenderedPayload metro = syndicationService.renderBadgeSvg("austin!");
    Document metroDoc = parseXml(metro.body());
    assertSafeSvgTree(metroDoc);
    assertThat(metro.body()).contains("Canes Index · Austin").contains("$11.29");
    assertThat(metro.etag()).isNotEqualTo(national.etag());

    RenderedPayload punctuationOnly = syndicationService.renderBadgeSvg("!!!");
    assertSafeSvgTree(parseXml(punctuationOnly.body()));
    assertThat(punctuationOnly.body()).contains("No data").doesNotContain("11.29");

    RenderedPayload excluded = syndicationService.renderBadgeSvg("Miami");
    assertSafeSvgTree(parseXml(excluded.body()));
    assertThat(excluded.body()).contains("No data").doesNotContain("9.99");
  }

  @Test
  void badgeUsesLowerAccentForNegativeYoYAndDynamicWidthForLongMetro() throws Exception {
    List<CanesBoxWeeklyPriceDetail> weeks = List.of(
        week("2025-12-08", "12.00", "2025-12-08T12:00:00Z", List.of()),
        week("2026-12-14", "11.40", "2026-12-14T12:00:00Z", List.of()));
    stubHistory(new CanesBoxTrackerHistory(weeks.getLast(), weeks));

    RenderedPayload lowerBadge = syndicationService.renderBadgeSvg(null);
    assertThat(lowerBadge.body()).contains("$11.40 (-5.0% YoY)").contains("#7fb08a");

    int shortWidth = Integer.parseInt(parseXml(lowerBadge.body()).getDocumentElement().getAttribute("width"));
    String longMetro = "W".repeat(120);
    Document longDoc = parseXml(syndicationService.renderBadgeSvg(longMetro).body());
    assertSafeSvgTree(longDoc);
    int longWidth = Integer.parseInt(longDoc.getDocumentElement().getAttribute("width"));
    assertThat(longWidth).isGreaterThan(shortWidth + 500);
    assertThat(longDoc.getDocumentElement().getTextContent()).contains("W".repeat(80));
    assertThat(longDoc.getDocumentElement().getTextContent()).doesNotContain("W".repeat(81));
  }

  @Test
  void badgeEscapesHostileMetroPayloadsWithZeroActiveElementsOrAttributes() throws Exception {
    stubHistory(new CanesBoxTrackerHistory(null, List.of()));
    List<String> payloads = List.of(
        "<script>alert(1)</script>",
        "url(javascript:alert(1))",
        "href=foo \"onmouseover=\"alert(1)",
        "Austin\u0000\u0007\r\n&<>\"'");

    for (String payload : payloads) {
      RenderedPayload badge = syndicationService.renderBadgeSvg(payload);
      assertThat(badge.body()).doesNotContain("<script");
      Document svgDoc = parseXml(badge.body());
      assertSafeSvgTree(svgDoc);
    }
  }

  @Test
  void pagePreviewMetadataReturnsLiveValuesAndSafeFallbacks() {
    List<CanesBoxWeeklyPriceDetail> weeks = List.of(
        week("2025-12-08", "11.00", "2025-12-08T12:00:00Z", List.of(
            verifiedMetro("Austin", "10.00", 2, List.of()))),
        week("2026-12-14", "11.55", "2026-12-14T12:00:00Z", List.of(
            verifiedMetro("Austin", "11.00", 3, List.of()),
            verifiedMetro("Dallas", "12.10", 1, List.of()))));
    stubHistory(new CanesBoxTrackerHistory(weeks.getLast(), weeks));

    CanesBoxPagePreview national = syndicationService.buildPagePreviewMetadata(null);
    assertThat(national.pageTitle()).isEqualTo("Raising Canes Box Index");
    assertThat(national.previewTitle()).isEqualTo("CB | Raising Canes Box Index \u2014 $11.55");
    assertThat(national.previewDescription())
        .isEqualTo("Latest Box Combo avg $11.55 (+5.0% YoY) across 2 verified metros (4 stores). Week of 2026-12-14.");
    assertThat(national.previewUrl()).isEqualTo(CanesBoxSyndicationService.CANONICAL_PAGE_URL);

    CanesBoxPagePreview austin = syndicationService.buildPagePreviewMetadata("austin!");
    assertThat(austin.pageTitle()).isEqualTo("Austin | Raising Canes Box Index");
    assertThat(austin.previewTitle()).isEqualTo("CB | Austin Box Combo \u2014 $11.00");
    assertThat(austin.previewDescription())
        .isEqualTo("Austin Box Combo avg $11.00 (+10.0% YoY) from 3 stores. Week of 2026-12-14.");
    assertThat(austin.previewUrl()).isEqualTo("https://www.christopherbell.dev/canes-box-tracker?metro=Austin");

    CanesBoxPagePreview dallas = syndicationService.buildPagePreviewMetadata("Dallas");
    assertThat(dallas.previewDescription())
        .isEqualTo("Dallas Box Combo avg $12.10 from 1 store. Week of 2026-12-14.");

    CanesBoxPagePreview punctuationOnly = syndicationService.buildPagePreviewMetadata("!!!");
    assertThat(punctuationOnly.previewTitle()).isEqualTo("CB | !!! Box Combo Index");
    assertThat(punctuationOnly.previewDescription())
        .isEqualTo("Weekly verified Raising Canes Box Combo price trend for !!!.");

    stubHistory(new CanesBoxTrackerHistory(null, List.of()));
    CanesBoxPagePreview emptyNational = syndicationService.buildPagePreviewMetadata("");
    assertThat(emptyNational.previewTitle()).isEqualTo("CB | Raising Canes Box Index");
    assertThat(emptyNational.previewDescription())
        .isEqualTo("Weekly average Box Combo prices across major Raising Canes metros.");
  }

  private void stubHistory(CanesBoxTrackerHistory history) {
    when(trackerService.getCachedHistory(HistoryView.SUMMARY))
        .thenReturn(new CachedHistoryView(history, "W/\"stub\""));
  }

  private static CanesBoxWeeklyPriceDetail week(
      String weekStartDate,
      String avgPrice,
      String collectedOn,
      List<CanesBoxMetroPrice> metros
  ) {
    int verifiedCount = (int) metros.stream()
        .filter(metro -> metro.hasCollectedPrice()
            && metro.effectiveQuality() == CanesBoxPriceQuality.VERIFIED)
        .count();
    return new CanesBoxWeeklyPriceDetail(
        weekStartDate,
        collectedOn == null ? null : Instant.parse(collectedOn),
        avgPrice == null ? null : new BigDecimal(avgPrice),
        "USD",
        verifiedCount,
        metros.size(),
        verifiedCount,
        0,
        metros.size() - verifiedCount,
        metros);
  }

  private static CanesBoxMetroPrice verifiedMetro(
      String metroName,
      String price,
      int sampleCount,
      List<CanesBoxStoreSample> samples
  ) {
    BigDecimal amount = new BigDecimal(price);
    return new CanesBoxMetroPrice(
        metroName, metroName, "TX", "ref-1", "Store 1", "100 Main St", "https://example.test",
        amount, amount, amount, sampleCount, samples, "USD",
        CanesBoxPriceStatus.SUCCESS.name(),
        CanesBoxPriceSource.OFFICIAL_API.name(),
        CanesBoxPriceQuality.VERIFIED.name(),
        CanesBoxPriceConfidence.HIGH.name(),
        "hash", "The Box Combo", null, null,
        Instant.parse("2026-12-14T12:00:00Z"),
        Instant.parse("2026-12-14T12:00:00Z"),
        null);
  }

  private static CanesBoxMetroPrice excludedMetro(String metroName, String price) {
    CanesBoxMetroPrice metro = verifiedMetro(metroName, price, 1, List.of());
    metro.exclude("rejected", Instant.parse("2026-12-14T12:00:00Z"));
    return metro;
  }

  private static CanesBoxStoreSample sample(String ref) {
    return new CanesBoxStoreSample(ref, "Store " + ref, "Addr", new BigDecimal("11.75"), 1.0, null);
  }

  private static Document parseXml(String xml) throws Exception {
    DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
    factory.setNamespaceAware(true);
    factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
    factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
    factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
    return factory.newDocumentBuilder()
        .parse(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)));
  }

  private static String textOf(Element parent, String localName) {
    NodeList nodes = parent.getElementsByTagNameNS(ATOM_NS, localName);
    assertThat(nodes.getLength()).isGreaterThan(0);
    return nodes.item(0).getTextContent();
  }

  private static void assertSafeSvgTree(Document document) {
    Element root = document.getDocumentElement();
    assertThat(root.getNamespaceURI()).isEqualTo(SVG_NS);
    assertThat(root.getLocalName()).isEqualTo("svg");
    assertThat(root.getAttribute("aria-labelledby")).isEqualTo("badge-title");
    NodeList titles = root.getElementsByTagNameNS(SVG_NS, "title");
    assertThat(titles.getLength()).isEqualTo(1);
    assertThat(((Element) titles.item(0)).getAttribute("id")).isEqualTo("badge-title");
    inspectNodeRecursively(root);
  }

  private static void inspectNodeRecursively(Node node) {
    if (node.getNodeType() == Node.ELEMENT_NODE) {
      String localName = node.getLocalName();
      assertThat(localName).isNotIn("script", "foreignObject", "iframe", "object", "embed", "style");
      NamedNodeMap attributes = node.getAttributes();
      for (int i = 0; i < attributes.getLength(); i++) {
        Node attr = attributes.item(i);
        String attrName = attr.getNodeName().toLowerCase();
        String attrValue = attr.getNodeValue().toLowerCase();
        assertThat(attrName).isNotIn("href", "xlink:href", "aria-label");
        assertThat(attrName).doesNotStartWith("on");
        assertThat(attrValue).doesNotContain("url(");
      }
    }
    NodeList children = node.getChildNodes();
    for (int i = 0; i < children.getLength(); i++) {
      inspectNodeRecursively(children.item(i));
    }
  }
}
