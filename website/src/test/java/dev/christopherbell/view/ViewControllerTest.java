package dev.christopherbell.view;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.christopherbell.canesboxtracker.CanesBoxSyndicationService;
import dev.christopherbell.canesboxtracker.CanesBoxTrackerService;
import dev.christopherbell.canesboxtracker.CanesBoxTrackerService.CachedHistoryView;
import dev.christopherbell.canesboxtracker.CanesBoxTrackerService.HistoryView;
import dev.christopherbell.canesboxtracker.model.CanesBoxMetroPrice;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceConfidence;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceQuality;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceSource;
import dev.christopherbell.canesboxtracker.model.CanesBoxPriceStatus;
import dev.christopherbell.canesboxtracker.model.CanesBoxTrackerHistory;
import dev.christopherbell.canesboxtracker.model.CanesBoxWeeklyPriceDetail;
import dev.christopherbell.view.account.AccountViewController;
import dev.christopherbell.view.content.ContentViewController;
import dev.christopherbell.view.tools.ToolsViewController;
import dev.christopherbell.view.voidroutes.VoidViewController;
import dev.christopherbell.view.voidroutes.VoidPostSocialPreview;
import dev.christopherbell.view.voidroutes.VoidPostSocialPreviewService;
import dev.christopherbell.view.voidroutes.VoidUserSocialPreview;
import dev.christopherbell.view.voidroutes.VoidUserSocialPreviewService;
import dev.christopherbell.view.wfl.RestaurantProfilePage;
import dev.christopherbell.view.wfl.RestaurantProfilePageService;
import dev.christopherbell.view.wfl.WhatsForLunchViewController;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@WebMvcTest(controllers = {
    AccountViewController.class,
    ContentViewController.class,
    ToolsViewController.class,
    VoidViewController.class,
    WhatsForLunchViewController.class
})
@AutoConfigureMockMvc(addFilters = false)
@Import(CanesBoxSyndicationService.class)
public class ViewControllerTest {
  @Autowired private MockMvc mockMvc;
  @MockitoBean private VoidPostSocialPreviewService postPreviews;
  @MockitoBean private VoidUserSocialPreviewService userPreviews;
  @MockitoBean private RestaurantProfilePageService restaurantProfiles;
  @MockitoBean private CanesBoxTrackerService canesBoxTrackerService;

  @Test
  void surviveIsAnInteractiveJavaGameWithInstructionsAndAttribution() throws Exception {
    mockMvc.perform(get("/survive"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("id=\"surviveJoin\"")))
        .andExpect(content().string(containsString("Shared camp")))
        .andExpect(content().string(containsString("/js/survive.js")))
        .andExpect(content().string(containsString("github.com/azurras/survive")));
  }

  @ParameterizedTest
  @ValueSource(strings = {
      "/site-monitor",
      "/vin-decoder",
      "/zip-coordinates",
      "/blog",
      "/photos",
      "/photos/usage",
      "/thebell",
      "/thebell/tony",
      "/command-center",
      "/software-handoff-kit",
      "/software-handoff-kit/preview",
      "/software-handoff-kit/full",
      "/software-handoff-kit/extra",
      "/software-handoff-kit/preview/extra",
      "/shared",
      "/music"
  })
  void removedToolAndLegacyRoutesReturnNotFound(String path) throws Exception {
    mockMvc.perform(get(path)).andExpect(status().isNotFound());
  }

  @ParameterizedTest
  @ValueSource(strings = {
      "/login", "/signup", "/forgot-password", "/reset-password",
      "/profile", "/messages", "/notifications", "/report",
      "/back-office", "/void/login", "/void/signup"
  })
  void privateAuthenticationAndAdministrativeShellsRenderNoIndex(String route) throws Exception {
    mockMvc.perform(get(route))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString(
            "name=\"robots\" content=\"noindex,nofollow\"")));
  }

  @Test
  @DisplayName("Home introduces Christopher Bell and explains the four public destinations")
  void homePageRendersPublicTools() throws Exception {
    mockMvc.perform(get("/"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("summary_large_image")))
        .andExpect(content().string(containsString("href=\"/wfl\"")))
        .andExpect(content().string(containsString("href=\"/canes-box-tracker\"")))
        .andExpect(content().string(containsString("href=\"/survive\"")))
        .andExpect(content().string(containsString("href=\"/void\"")))
        .andExpect(content().string(not(containsString("href=\"/vin-decoder\""))))
        .andExpect(content().string(not(containsString("href=\"/zip-coordinates\""))))
        .andExpect(content().string(not(containsString("href=\"/site-monitor\""))))
        .andExpect(content().string(not(containsString("href=\"/back-office\""))))
        .andExpect(content().string(not(containsString("href=\"/command-center\""))))
        .andExpect(content().string(not(containsString("href=\"/shared\""))))
        .andExpect(content().string(not(containsString("href=\"/music\""))))
        .andExpect(content().string(not(containsString("Small tools"))))
        .andExpect(content().string(containsString("Christopher Bell</h1>")))
        .andExpect(content().string(containsString("Read and share posts")))
        .andExpect(content().string(containsString("Find a place to eat")))
        .andExpect(content().string(containsString("Track the price of a Box Combo")))
        .andExpect(content().string(containsString("Explore a shared island")))
        .andExpect(content().string(not(containsString("when nobody can decide"))))
        .andExpect(content().string(not(containsString("fight alongside other players"))))
        .andExpect(content().string(not(containsString("/js/home.js"))));
  }

  @Test
  @DisplayName("Void page renders permanent Void copy without expiration rules or sort dropdown")
  public void getVoidHomePage_rendersVoidSocialTitle() throws Exception {
    mockMvc
        .perform(get("/void"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("CB | Void")))
        .andExpect(content().string(containsString(">Void</h1>")))
        .andExpect(content().string(containsString("Sign in or create an account to post, reply, and like.")))
        .andExpect(content().string(not(containsString("Send a signal into the Void."))))
        .andExpect(content().string(not(containsString("Broadcast"))))
        .andExpect(content().string(not(containsString("Share something"))))
        .andExpect(content().string(not(containsString("Nothing lasts unless people care."))))
        .andExpect(content().string(not(containsString("Every thread starts with 24 hours."))))
        .andExpect(content().string(not(containsString("Each keep-alive adds 24 hours."))))
        .andExpect(content().string(not(containsString("id=\"feedSort\""))))
        .andExpect(content().string(not(containsString("Expiring Soon"))))
        .andExpect(content().string(containsString("href=\"/login?redirect=/void\"")))
        .andExpect(content().string(containsString("href=\"/signup?redirect=/void\"")))
        .andExpect(content().string(not(containsString("value=\"active\""))));
  }

  @Test
  @DisplayName("Explore bookmarks redirect permanently to Void without unrelated parameters")
  public void retiredExploreRedirectsToVoid() throws Exception {
    mockMvc.perform(get("/void/explore"))
        .andExpect(status().isPermanentRedirect())
        .andExpect(header().string("Location", "/void"))
        .andExpect(header().string("Cache-Control", containsString("no-store")));

    mockMvc.perform(get("/void/explore").param("q", " ", "ignored").param("next", "//example.org"))
        .andExpect(status().isPermanentRedirect())
        .andExpect(header().string("Location", "/void"));
  }

  @Test
  @DisplayName("Explore bookmarks preserve only the first search term as one encoded value")
  public void retiredExploreEncodesQueryOnce() throws Exception {
    mockMvc.perform(get("/void/explore").param("q", "#猫 C++ & tea", "ignored").param("page", "2"))
        .andExpect(status().isPermanentRedirect())
        .andExpect(header().string("Location", "/void?q=%23%E7%8C%AB+C%2B%2B+%26+tea"));
  }

  @Test
  @DisplayName("Void topic renders a canonical topic shell")
  public void getVoidTopicPage_normalizesTopicAndRejectsMalformedValues() throws Exception {
    mockMvc.perform(get("/void/topic/MUSIC"))
        .andExpect(status().isOk())
        .andExpect(header().string("Cache-Control", containsString("no-store")))
        .andExpect(content().string(containsString("data-topic=\"music\"")));

    mockMvc.perform(get("/void/topic/bad.topic"))
        .andExpect(status().isBadRequest());
  }

  @Test
  @DisplayName("What's For Lunch page renders social preview metadata")
  public void getWhatsForLunchPage_rendersSocialPreviewMetadata() throws Exception {
    mockMvc
        .perform(get("/wfl"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("CB | What's For Lunch?")))
        .andExpect(content().string(containsString("https://www.christopherbell.dev/wfl")));
  }

  @Test
  @DisplayName("WFL restaurant page renders complete public indexable content")
  void getWhatsForLunchRestaurantPageRendersPublicProfile() throws Exception {
    when(restaurantProfiles.pageFor("restaurant-123")).thenReturn(profilePage());

    mockMvc.perform(get("/wfl/restaurants/restaurant-123"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("CB | Taco Place")))
        .andExpect(content().string(containsString(
            "rel=\"canonical\" href=\"https://www.christopherbell.dev/wfl/restaurants/restaurant-123\"")))
        .andExpect(content().string(containsString("100 Main St, Austin, TX, 78701")))
        .andExpect(content().string(containsString("88% liked · 7 up · 1 down")))
        .andExpect(content().string(not(containsString("Aggregate rating"))))
        .andExpect(content().string(not(containsString("/5 from"))))
        .andExpect(content().string(containsString("href=\"/css/whats-for-lunch.css\"")))
        .andExpect(content().string(containsString(
            "void-shell-page lunch-page lunch-void-page restaurant-profile-page")))
        .andExpect(content().string(containsString(
            "<h1 id=\"restaurantTitle\">Taco Place</h1>")))
        .andExpect(content().string(containsString("512-555-0100")))
        .andExpect(content().string(containsString("https://example.com/menu")))
        .andExpect(content().string(containsString("type=\"application/ld+json\"")))
        .andExpect(content().string(containsString("\"@type\":\"Restaurant\"")))
        .andExpect(content().string(not(containsString("noindex"))))
        .andExpect(content().string(not(containsString("myVote"))))
        .andExpect(content().string(not(containsString("private-account"))));
  }

  @Test
  @DisplayName("WFL restaurant page renders the zero-vote public profile without an aggregate")
  void getWhatsForLunchRestaurantPageRendersNoVotesWithoutApprovalSummaryOrAggregate() throws Exception {
    when(restaurantProfiles.pageFor("restaurant-without-votes"))
        .thenReturn(profilePageWithoutVotes());

    mockMvc.perform(get("/wfl/restaurants/restaurant-without-votes"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("No votes yet")))
        .andExpect(content().string(not(containsString("% liked ·"))))
        .andExpect(content().string(not(containsString(" up ·"))))
        .andExpect(content().string(not(containsString(" down"))))
        .andExpect(content().string(not(containsString("aggregateRating"))));
  }

  private static RestaurantProfilePage profilePage() {
    return new RestaurantProfilePage(
        "restaurant-123",
        "/wfl/restaurants/restaurant-123",
        "https://www.christopherbell.dev/wfl/restaurants/restaurant-123",
        "CB | Taco Place",
        "Mexican restaurant in Austin, TX. Details and member approval from What's For Lunch.",
        "Taco Place",
        "Mexican",
        "Mexican restaurant in Austin, TX.",
        new RestaurantProfilePage.Address(
            "100 Main St", null, "Austin", "TX", "78701", "US", 30.2672, -97.7431),
        new RestaurantProfilePage.VoteSummary(7, 1, 8),
        "512-555-0100",
        "https://example.com/menu",
        "restaurant",
        "https://www.google.com/maps/search/?api=1&destination=30.2672%2C-97.7431",
        "{\"@context\":\"https://schema.org\",\"@type\":\"Restaurant\",\"name\":\"Taco Place\"}");
  }

  private static RestaurantProfilePage profilePageWithoutVotes() {
    var page = profilePage();
    return new RestaurantProfilePage(
        "restaurant-without-votes",
        "/wfl/restaurants/restaurant-without-votes",
        "https://www.christopherbell.dev/wfl/restaurants/restaurant-without-votes",
        page.title(),
        page.description(),
        page.name(),
        page.cuisine(),
        page.heroMetadata(),
        page.address(),
        null,
        page.phoneNumber(),
        page.website(),
        page.sourceType(),
        page.directionsUrl(),
        "{\"@context\":\"https://schema.org\",\"@type\":\"Restaurant\","
            + "\"name\":\"Taco Place\"}");
  }

  @Test
  void getWhatsForLunchRestaurantPageEscapesHtmlAndPreservesSafeJsonLd() throws Exception {
    var base = profilePage();
    when(restaurantProfiles.pageFor("hostile")).thenReturn(new RestaurantProfilePage(
        "hostile",
        "/wfl/restaurants/hostile",
        "https://www.christopherbell.dev/wfl/restaurants/hostile",
        "CB | Hostile Restaurant",
        base.description(),
        "</h1><script>alert(1)</script>",
        base.cuisine(),
        base.heroMetadata(),
        base.address(),
        base.votes(),
        base.phoneNumber(),
        base.website(),
        base.sourceType(),
        base.directionsUrl(),
        "{\"@context\":\"https://schema.org\",\"@type\":\"Restaurant\","
            + "\"name\":\"\\u003c/script\\u003e\"}"));

    mockMvc.perform(get("/wfl/restaurants/hostile"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString(
            "&lt;/h1&gt;&lt;script&gt;alert(1)&lt;/script&gt;")))
        .andExpect(content().string(containsString("\\u003c/script\\u003e")))
        .andExpect(content().string(not(containsString("</h1><script>alert(1)</script>"))));
  }

  @Test
  void unknownPublicRouteReturnsAContentFreeNoIndex404() throws Exception {
    mockMvc.perform(get("/definitely-not-a-real-page"))
        .andExpect(status().isNotFound())
        .andExpect(content().string(containsString("Page not found")))
        .andExpect(content().string(containsString("noindex,nofollow")))
        .andExpect(content().string(containsString("content=\"#1c211f\"")))
        .andExpect(content().string(containsString("/css/quiet.css")))
        .andExpect(content().string(containsString("quiet-page")))
        .andExpect(content().string(not(containsString("#0f1115"))))
        .andExpect(content().string(not(containsString("Whitelabel Error Page"))));
  }

  @Test
  void unknownApiRouteReturnsStructured404() throws Exception {
    mockMvc.perform(get("/api/definitely-not-a-real-resource"))
        .andExpect(status().isNotFound())
        .andExpect(content().contentTypeCompatibleWith("application/json"))
        .andExpect(content().string(containsString("RESOURCE_NOT_FOUND")))
        .andExpect(content().string(not(containsString("No static resource"))));
  }

  @Test
  void getWhatsForLunchRestaurantPage_whenMissing_returnsNoIndex404() throws Exception {
    when(restaurantProfiles.pageFor("missing-restaurant"))
        .thenThrow(new ResourceNotFoundException("SECRET_RESTAURANT"));

    mockMvc.perform(get("/wfl/restaurants/missing-restaurant"))
        .andExpect(status().isNotFound())
        .andExpect(content().string(containsString("Page not found")))
        .andExpect(content().string(containsString("noindex,nofollow")))
        .andExpect(content().string(not(containsString("application/ld+json"))))
        .andExpect(content().string(not(containsString("SECRET_RESTAURANT"))));
  }

  @Test
  @DisplayName("WFL favorites page renders the list app mount")
  public void getWhatsForLunchFavoritesPage_rendersListMount() throws Exception {
    mockMvc
        .perform(get("/wfl/favorites"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("CB | Favorite Restaurants")))
        .andExpect(content().string(containsString(
            "name=\"robots\" content=\"noindex,nofollow\"")))
        .andExpect(content().string(containsString(
            "rel=\"canonical\" href=\"https://www.christopherbell.dev/wfl/favorites\"")))
        .andExpect(content().string(containsString("data-list-mode=\"favorites\"")));
  }

  @Test
  @DisplayName("WFL top-liked page renders the canonical list app mount")
  public void getWhatsForLunchTopLikedPage_rendersListMount() throws Exception {
    mockMvc
        .perform(get("/wfl/top-liked"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("CB | Top 10 Liked Restaurants")))
        .andExpect(content().string(not(containsString("noindex,nofollow"))))
        .andExpect(content().string(containsString(
            "rel=\"canonical\" href=\"https://www.christopherbell.dev/wfl/top-liked\"")))
        .andExpect(content().string(containsString("data-list-mode=\"top-liked\"")));
  }

  @Test
  @DisplayName("WFL top-rated permanently redirects to the canonical top-liked page")
  public void getWhatsForLunchTopRatedPage_permanentlyRedirectsToTopLiked() throws Exception {
    mockMvc.perform(get("/wfl/top-rated"))
        .andExpect(status().isPermanentRedirect())
        .andExpect(header().string("Location", "/wfl/top-liked"));
  }

  @Test
  @DisplayName("Raising Canes Box Index tool renders the chart app mount")
  public void getCanesBoxTrackerPage_rendersTrackerMount() throws Exception {
    mockMvc
        .perform(get("/canes-box-tracker"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("CB | Raising Canes Box Index")))
        .andExpect(content().string(containsString(
            "rel=\"alternate\" type=\"application/atom+xml\" title=\"Raising Cane's Box Index\" href=\"https://www.christopherbell.dev/canes-box-tracker/feed.xml\"")))
        .andExpect(content().string(containsString("Metro Trend")))
        .andExpect(content().string(not(containsString("Chicken signal"))))
        .andExpect(content().string(not(containsString("One Metro Signal"))))
        .andExpect(content().string(containsString("id=\"canesBoxChart\"")));
  }

  @Test
  @DisplayName("Raising Canes Box Index renders live verified Open Graph metadata for national and ?metro=")
  public void getCanesBoxTrackerPage_rendersLiveVerifiedOpenGraphMetadata() throws Exception {
    CanesBoxMetroPrice austinPrev = new CanesBoxMetroPrice(
        "Austin", "Austin", "TX", "ref-1", "Austin #1", "100 Main St", "https://example.test",
        new BigDecimal("10.00"), new BigDecimal("10.00"), new BigDecimal("10.00"), 2, List.of(),
        "USD", CanesBoxPriceStatus.SUCCESS.name(), CanesBoxPriceSource.OFFICIAL_API.name(),
        CanesBoxPriceQuality.VERIFIED.name(), CanesBoxPriceConfidence.HIGH.name(),
        "h1", "The Box Combo", null, null,
        Instant.parse("2025-12-08T12:00:00Z"), Instant.parse("2025-12-08T12:00:00Z"), null);
    CanesBoxMetroPrice austinNow = new CanesBoxMetroPrice(
        "Austin", "Austin", "TX", "ref-1", "Austin #1", "100 Main St", "https://example.test",
        new BigDecimal("11.00"), new BigDecimal("11.00"), new BigDecimal("11.00"), 3, List.of(),
        "USD", CanesBoxPriceStatus.SUCCESS.name(), CanesBoxPriceSource.OFFICIAL_API.name(),
        CanesBoxPriceQuality.VERIFIED.name(), CanesBoxPriceConfidence.HIGH.name(),
        "h2", "The Box Combo", null, null,
        Instant.parse("2026-12-14T12:00:00Z"), Instant.parse("2026-12-14T12:00:00Z"), null);
    CanesBoxWeeklyPriceDetail priorWeek = new CanesBoxWeeklyPriceDetail(
        "2025-12-08", Instant.parse("2025-12-08T12:00:00Z"), new BigDecimal("11.00"),
        "USD", 1, 1, 1, 0, 0, List.of(austinPrev));
    CanesBoxWeeklyPriceDetail latestWeek = new CanesBoxWeeklyPriceDetail(
        "2026-12-14", Instant.parse("2026-12-14T12:00:00Z"), new BigDecimal("11.55"),
        "USD", 1, 1, 1, 0, 0, List.of(austinNow));
    when(canesBoxTrackerService.getCachedHistory(HistoryView.SUMMARY)).thenReturn(
        new CachedHistoryView(
            new CanesBoxTrackerHistory(latestWeek, List.of(priorWeek, latestWeek)),
            "W/\"live\""));

    mockMvc.perform(get("/canes-box-tracker"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString(
            "property=\"og:title\" content=\"CB | Raising Canes Box Index — $11.55\"")))
        .andExpect(content().string(containsString(
            "name=\"description\" content=\"Latest Box Combo avg $11.55 (+5.0% YoY) across 1 verified metro (3 stores). Week of 2026-12-14.\"")))
        .andExpect(content().string(containsString(
            "property=\"og:description\" content=\"Latest Box Combo avg $11.55 (+5.0% YoY) across 1 verified metro (3 stores). Week of 2026-12-14.\"")));

    mockMvc.perform(get("/canes-box-tracker").param("metro", "austin"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString(
            "<title>Austin | Raising Canes Box Index</title>")))
        .andExpect(content().string(containsString(
            "property=\"og:title\" content=\"CB | Austin Box Combo — $11.00\"")))
        .andExpect(content().string(containsString(
            "property=\"og:description\" content=\"Austin Box Combo avg $11.00 (+10.0% YoY) from 3 stores. Week of 2026-12-14.\"")))
        .andExpect(content().string(containsString(
            "property=\"og:url\" content=\"https://www.christopherbell.dev/canes-box-tracker?metro=Austin\"")));

    mockMvc.perform(get("/canes-box-tracker").param("metro", "Unknown"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString(
            "property=\"og:title\" content=\"CB | Unknown Box Combo Index\"")))
        .andExpect(content().string(containsString(
            "property=\"og:description\" content=\"Weekly verified Raising Canes Box Combo price trend for Unknown.\"")));

    mockMvc.perform(get("/canes-box-tracker").param("metro", "!!!"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString(
            "property=\"og:title\" content=\"CB | !!! Box Combo Index\"")))
        .andExpect(content().string(containsString(
            "property=\"og:description\" content=\"Weekly verified Raising Canes Box Combo price trend for !!!.\"")));
  }

  @Test
  @DisplayName("Raising Canes Box Index tool renders when requested with a trailing slash")
  public void getCanesBoxTrackerPageWithTrailingSlash_rendersTrackerMount() throws Exception {
    mockMvc
        .perform(get("/canes-box-tracker/"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("id=\"canesBoxChart\"")))
        .andExpect(content().string(containsString("content=\"https://www.christopherbell.dev/canes-box-tracker\"")));
  }

  @Test
  @DisplayName("Raising Canes Box Index renders sanitized dynamic Open Graph metadata for ?metro=")
  public void getCanesBoxTrackerPageWithMetro_rendersDynamicSanitizedPreviewTags() throws Exception {
    mockMvc
        .perform(get("/canes-box-tracker").param("metro", "Dallas-Fort Worth & More"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("<title>Dallas-Fort Worth &amp; More | Raising Canes Box Index</title>")))
        .andExpect(content().string(containsString("property=\"og:title\" content=\"CB | Dallas-Fort Worth &amp; More Box Combo Index\"")))
        .andExpect(content().string(containsString("property=\"og:url\" content=\"https://www.christopherbell.dev/canes-box-tracker?metro=Dallas-Fort%20Worth%20%26%20More\"")));

    String longEvil = "Austin\r\n<script>{x}</script>" + "A".repeat(100);
    mockMvc
        .perform(get("/canes-box-tracker").param("metro", longEvil))
        .andExpect(status().isOk())
        .andExpect(content().string(not(containsString("<script>{x}</script>"))))
        .andExpect(content().string(containsString("&lt;script&gt;{x}&lt;/script&gt;")));
  }

  @Test
  @DisplayName("Notifications page renders the notification list app mount")
  public void getNotificationsPage_rendersNotificationListMount() throws Exception {
    mockMvc
        .perform(get("/notifications"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("CB | Notifications")))
        .andExpect(content().string(containsString("id=\"notificationsPage\"")))
        .andExpect(content().string(containsString("/js/notifications.js")));
  }

  @Test
  @DisplayName("Back Office renders the lean admin workspace without Command Center")
  void getBackOfficePage_rendersLeanAdminWorkspace() throws Exception {
    mockMvc
        .perform(get("/back-office"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("id=\"backOfficeContent\"")))
        .andExpect(content().string(containsString("/js/back-office.js")))
        .andExpect(content().string(not(containsString("href=\"#command-center\""))))
        .andExpect(content().string(not(containsString("id=\"commandCenterRoot\""))))
        .andExpect(content().string(not(containsString("/js/command-center.js"))))
        .andExpect(content().string(not(containsString("vehicleVinForm"))))
        .andExpect(content().string(not(containsString("blog-load"))));
  }

  @Test
  @DisplayName("Public user page renders canonical username social URL")
  public void getPublicUserPage_rendersUsernameSocialUrl() throws Exception {
    when(userPreviews.preview("some_user")).thenReturn(new VoidUserSocialPreview(
        "CB | @some_user in the Void",
        "@some_user has 3 active posts and 4 replies in the Void.",
        "some_user",
        "3 posts · 4 replies"));

    mockMvc
        .perform(get("/u/some_user"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString("CB | @some_user in the Void")))
        .andExpect(content().string(containsString("3 active posts and 4 replies")))
        .andExpect(content().string(containsString("<h1 id=\"userHeroTitle\">@some_user</h1>")))
        .andExpect(content().string(containsString("https://www.christopherbell.dev/u/some_user")));
  }

  @Test
  void getPublicUserPage_usesResolvedUsernameForCanonicalUrl() throws Exception {
    when(userPreviews.preview("some!user")).thenReturn(new VoidUserSocialPreview(
        "CB | @someuser in the Void",
        "@someuser has 3 active posts and 4 replies in the Void.",
        "someuser",
        "3 posts · 4 replies"));

    mockMvc.perform(get("/u/some!user"))
        .andExpect(status().isOk())
        .andExpect(content().string(containsString(
            "rel=\"canonical\" href=\"https://www.christopherbell.dev/u/someuser\"")))
        .andExpect(content().string(not(containsString(
            "rel=\"canonical\" href=\"https://www.christopherbell.dev/u/some!user\""))));
  }

  @Test
  void getPublicUserPage_whenMissing_returnsNoIndex404() throws Exception {
    when(userPreviews.preview("missing-user"))
        .thenThrow(new ResourceNotFoundException("SECRET_ACCOUNT"));

    mockMvc.perform(get("/u/missing-user"))
        .andExpect(status().isNotFound())
        .andExpect(content().string(containsString("Page not found")))
        .andExpect(content().string(containsString("noindex,nofollow")))
        .andExpect(content().string(not(containsString("SECRET_ACCOUNT"))));
  }

  @Test
  @DisplayName("Post page renders canonical post social URL")
  public void getPostPage_rendersPostSocialUrl() throws Exception {
    when(postPreviews.preview("post-123"))
        .thenReturn(new VoidPostSocialPreview(
            "@alice in the Void",
            "Hello & goodbye <script>alert('no')</script> · Temporary thread."));

    mockMvc
        .perform(get("/p/post-123"))
        .andExpect(status().isOk())
        .andExpect(header().string("Cache-Control", containsString("no-store")))
        .andExpect(content().string(containsString("https://www.christopherbell.dev/p/post-123")))
        .andExpect(content().string(containsString("@alice in the Void")))
        .andExpect(content().string(containsString("Hello &amp; goodbye &lt;script&gt;")))
        .andExpect(content().string(containsString("class=\"thread-status-pill is-live d-none\" id=\"threadStatus\"")))
        .andExpect(content().string(containsString("id=\"replyComposerMeta\"")))
        .andExpect(content().string(not(containsString("Share a reply in this thread."))))
        .andExpect(content().string(not(containsString("Replies add 24 hours"))))
        .andExpect(content().string(not(containsString("<script>alert('no')</script>"))));
  }

  @Test
  @DisplayName("Missing post renders a content-free permanent vanished page")
  public void getPostPage_whenUnavailable_rendersContentFree404() throws Exception {
    when(postPreviews.preview("missing-post"))
        .thenThrow(new ResourceNotFoundException("SECRET_SENTINEL_POST_BODY"));

    mockMvc
        .perform(get("/p/missing-post"))
        .andExpect(status().isNotFound())
        .andExpect(header().string("Cache-Control", containsString("no-store")))
        .andExpect(content().string(containsString("Post not found")))
        .andExpect(content().string(containsString("This post is no longer available.")))
        .andExpect(content().string(not(containsString("Signal lost"))))
        .andExpect(content().string(not(containsString("vanished into the Void"))))
        .andExpect(content().string(not(containsString("Nothing lasts unless people care."))))
        .andExpect(content().string(containsString(
            "name=\"robots\" content=\"noindex,nofollow\"")))
        .andExpect(content().string(containsString("href=\"/void\"")))
        .andExpect(content().string(not(containsString("SECRET_SENTINEL_POST_BODY"))))
        .andExpect(content().string(not(containsString("/api/posts/"))));
  }
}
