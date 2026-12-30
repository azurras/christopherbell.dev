package dev.christopherbell.whatsforlunch.restaurant;

import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceExistsException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.api.exception.ServiceUnavailableException;
import dev.christopherbell.libs.lease.CollectorLeaseGuard;
import dev.christopherbell.libs.lease.LeaseOwnershipLostException;
import dev.christopherbell.libs.lease.ScheduledCollectorCoordinator;
import dev.christopherbell.location.model.ZipCoordinateDetail;
import dev.christopherbell.location.zip.ZipCoordinateService;
import dev.christopherbell.account.api.CurrentAccountPort;
import dev.christopherbell.whatsforlunch.restaurant.config.WflProperties;
import dev.christopherbell.whatsforlunch.restaurant.favorite.RestaurantFavoriteRepository;
import dev.christopherbell.whatsforlunch.restaurant.importing.RestaurantImportLeaseGuard;
import dev.christopherbell.whatsforlunch.restaurant.importing.RestaurantImportPreviewCounts;
import dev.christopherbell.whatsforlunch.restaurant.importing.RestaurantImportSnapshot;
import dev.christopherbell.whatsforlunch.restaurant.model.DailyLunchPicks;
import dev.christopherbell.whatsforlunch.restaurant.model.Restaurant;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantDedupeApplyRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantDedupeConfirmation;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantDetail;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantFavorite;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantFavoriteRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantUpdateRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantVote;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantVoteRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantVoteValue;
import dev.christopherbell.whatsforlunch.restaurant.model.WhatsForLunchPreference;
import dev.christopherbell.whatsforlunch.restaurant.model.WhatsForLunchPreferenceRequest;
import dev.christopherbell.whatsforlunch.restaurant.preference.WhatsForLunchPreferenceRepository;
import dev.christopherbell.whatsforlunch.restaurant.selection.ApprovalWeightedRestaurantSelector;
import dev.christopherbell.whatsforlunch.restaurant.vote.RestaurantVoteQueryRepository;
import dev.christopherbell.whatsforlunch.restaurant.vote.RestaurantVoteRepository;
import dev.christopherbell.whatsforlunch.restaurant.vote.RestaurantVoteSummary;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNotSame;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * Unit tests for {@link RestaurantService}.
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("RestaurantService unit tests")
public class RestaurantServiceTest {
  @Mock private Clock clock;
  @Mock private DailyLunchPicksRepository dailyLunchPicksRepository;
  @Mock private OpenStreetMapRestaurantClient openStreetMapRestaurantClient;
  @Mock private CurrentAccountPort permissionService;
  @Mock private ScheduledCollectorCoordinator scheduledCollectors;
  @Mock private RestaurantMapper restaurantMapper;
  @Mock private RestaurantFavoriteRepository restaurantFavoriteRepository;
  @Mock private RestaurantDuplicateQueryRepository restaurantDuplicateQueries;
  @Mock private RestaurantInventoryQueryRepository restaurantInventoryQueries;
  @Mock private RestaurantVoteRepository restaurantVoteRepository;
  @Mock private RestaurantVoteQueryRepository restaurantVoteQueryRepository;
  @Mock private ApprovalWeightedRestaurantSelector restaurantSelector;
  @Mock private RestaurantRepository restaurantRepository;
  @Mock private WhatsForLunchPreferenceRepository whatsForLunchPreferenceRepository;
  @Mock private ZipCoordinateService zipCoordinateService;
  @Spy private WflProperties wflProperties = new WflProperties();
  @InjectMocks private RestaurantService restaurantService;

  @BeforeEach
  void setUpWeightedSelectionDefaults() {
    // The service reads today's date from the application clock; tests that need a fixed time override this.
    lenient().when(clock.instant()).thenAnswer(invocation -> Instant.now());
    lenient().when(restaurantVoteQueryRepository.summariesForRestaurants(any()))
        .thenReturn(List.of());
    lenient().when(restaurantSelector.select(any(), any(), anyInt()))
        .thenAnswer(invocation -> {
          List<Restaurant> candidates = invocation.getArgument(0);
          int requestedCount = invocation.getArgument(2);
          return candidates.stream().limit(requestedCount).toList();
        });
  }

  @Test
  @DisplayName("Maps request -> entity, saves, maps to detail, returns detail")
  public void testCreateRestaurant_whenValidRequest_ReturnsRestaurantDetail() throws Exception {
    var request = RestaurantStub.getRestaurantCreateRequestStub();
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var saved = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var detail = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID);

    when(restaurantMapper.toRestaurant(eq(request))).thenReturn(restaurant);
    when(restaurantRepository.findByNormalizedName(eq("pflugerville taco house"))).thenReturn(Optional.empty());
    when(restaurantRepository.findAll()).thenReturn(List.of());
    when(restaurantRepository.save(eq(restaurant))).thenReturn(saved);
    when(restaurantMapper.toRestaurantDetail(eq(saved))).thenReturn(detail);

    var result = restaurantService.createRestaurant(request);

    assertSame(detail, result, "Expected the mapped detail to be returned");
    assertEquals("pflugerville taco house", restaurant.getNormalizedName());
    verify(restaurantMapper).toRestaurant(eq(request));
    verify(restaurantRepository).findByNormalizedName(eq("pflugerville taco house"));
    verify(restaurantRepository).findAll();
    verify(restaurantRepository).save(eq(restaurant));
    verify(restaurantMapper).toRestaurantDetail(eq(saved));
    verifyNoMoreInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Create assigns a generated id before saving when mapper leaves id blank")
  void createRestaurant_whenMapperLeavesIdBlank_assignsGeneratedId() throws Exception {
    var request = RestaurantStub.getRestaurantCreateRequestStub();
    var restaurant = RestaurantStub.getRestaurantStub(null);
    var detail = RestaurantStub.getRestaurantDetailStub("generated-id");

    when(restaurantMapper.toRestaurant(eq(request))).thenReturn(restaurant);
    when(restaurantRepository.findByNormalizedName(eq("pflugerville taco house"))).thenReturn(Optional.empty());
    when(restaurantRepository.findAll()).thenReturn(List.of());
    when(restaurantRepository.save(eq(restaurant))).thenReturn(restaurant);
    when(restaurantMapper.toRestaurantDetail(eq(restaurant))).thenReturn(detail);

    var result = restaurantService.createRestaurant(request);

    assertSame(detail, result);
    assertTrue(restaurant.getId() != null && !restaurant.getId().isBlank());
    verify(restaurantRepository).save(eq(restaurant));
  }

  @Test
  @DisplayName("Create rejects a non-HTTP(S) restaurant website before persistence")
  void createRestaurant_whenWebsiteIsUnsafe_rejectsWithoutSaving() {
    var request = RestaurantStub.getRestaurantCreateRequestStub();
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    restaurant.setWebsite("javascript:alert(1)");
    when(restaurantMapper.toRestaurant(eq(request))).thenReturn(restaurant);

    var exception = assertThrows(InvalidRequestException.class, () -> restaurantService.createRestaurant(request));

    assertEquals("Restaurant website must be an absolute HTTP(S) URL.", exception.getMessage());
    verify(restaurantMapper).toRestaurant(request);
    verifyNoInteractions(restaurantRepository);
  }

  @Test
  @DisplayName("Restaurant reads suppress unsafe websites persisted before URL validation")
  void getRestaurants_whenLegacyWebsiteIsUnsafe_omitsTheWebsite() {
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var detail = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID);
    detail.setWebsite("javascript:alert(1)");
    when(restaurantRepository.findAll(any(Pageable.class)))
        .thenReturn(new PageImpl<>(List.of(restaurant)));
    when(restaurantMapper.toRestaurantDetail(restaurant)).thenReturn(detail);

    var result = restaurantService.getRestaurants();

    assertEquals(1, result.size());
    assertNull(result.getFirst().getWebsite());
  }

  @Test
  @DisplayName("Prepared imports skip unsafe websites without persisting the candidate")
  void applyPreparedImport_whenWebsiteIsUnsafe_skipsCandidateWithoutSaving() throws Exception {
    var imported = RestaurantStub.getRestaurantStub("osm:node:unsafe-website");
    imported.setWebsite("javascript:alert(1)");
    var snapshot = new RestaurantImportSnapshot(
        "checksum",
        List.of(imported),
        new RestaurantImportPreviewCounts(1, 0, 0, 0, 0, 1),
        List.of());
    var guard = mock(RestaurantImportLeaseGuard.class);

    var result = restaurantService.applyPreparedImport(snapshot, guard);

    assertEquals(1, result.skippedInvalid());
    verify(restaurantRepository, never()).save(imported);
  }

  @Test
  @DisplayName("Create: duplicate normalized name -> throws ResourceExistsException")
  public void testCreateRestaurant_whenNormalizedNameExists_ThrowsResourceExistsException() {
    var request = RestaurantStub.getRestaurantCreateRequestStub();
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var existing = RestaurantStub.getRestaurantStub(RestaurantStub.ID_2);
    existing.setNormalizedName("pflugerville taco house");

    when(restaurantMapper.toRestaurant(eq(request))).thenReturn(restaurant);
    when(restaurantRepository.findByNormalizedName(eq("pflugerville taco house")))
        .thenReturn(Optional.of(existing));

    var ex = assertThrows(ResourceExistsException.class, () -> restaurantService.createRestaurant(request));

    assertTrue(ex.getMessage().contains("already exists"));
    verify(restaurantMapper).toRestaurant(eq(request));
    verify(restaurantRepository).findByNormalizedName(eq("pflugerville taco house"));
    verify(restaurantRepository, never()).save(eq(restaurant));
  }

  @Test
  @DisplayName("Translates DuplicateKeyException into ResourceExistsException")
  public void testCreateRestaurant_whenDuplicateKey_ThrowsResourceExistsException() {
    var request = RestaurantStub.getRestaurantCreateRequestStub();
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);

    when(restaurantMapper.toRestaurant(eq(request))).thenReturn(restaurant);
    when(restaurantRepository.findByNormalizedName(eq("pflugerville taco house"))).thenReturn(Optional.empty());
    when(restaurantRepository.findAll()).thenReturn(List.of());
    when(restaurantRepository.save(eq(restaurant))).thenThrow(DuplicateKeyException.class);

    var ex = assertThrows(ResourceExistsException.class, () -> restaurantService.createRestaurant(request));
    assertTrue(ex.getMessage().contains("already exists"));

    verify(restaurantMapper).toRestaurant(eq(request));
    verify(restaurantRepository).findByNormalizedName(eq("pflugerville taco house"));
    verify(restaurantRepository).findAll();
    verify(restaurantRepository).save(eq(restaurant));
    verifyNoMoreInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Translates create persistence failure into ServiceUnavailableException")
  public void createRestaurantWhenDataAccessFailsPreservesCauseInNamedException() {
    var request = RestaurantStub.getRestaurantCreateRequestStub();
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);

    when(restaurantMapper.toRestaurant(eq(request))).thenReturn(restaurant);
    when(restaurantRepository.findByNormalizedName(eq("pflugerville taco house"))).thenReturn(Optional.empty());
    when(restaurantRepository.findAll()).thenReturn(List.of());
    var failure = new DataAccessResourceFailureException("database-secret");
    when(restaurantRepository.save(eq(restaurant))).thenThrow(failure);

    var exception = assertThrows(
        ServiceUnavailableException.class,
        () -> restaurantService.createRestaurant(request));
    assertSame(failure, exception.getCause());

    verify(restaurantMapper).toRestaurant(eq(request));
    verify(restaurantRepository).findByNormalizedName(eq("pflugerville taco house"));
    verify(restaurantRepository).findAll();
    verify(restaurantRepository).save(eq(restaurant));
    verifyNoMoreInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Translates delete persistence failure into ServiceUnavailableException")
  void deleteRestaurantWhenDataAccessFailsPreservesCauseInNamedException() {
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var failure = new DataAccessResourceFailureException("database-secret");
    when(restaurantRepository.findById(RestaurantStub.ID)).thenReturn(Optional.of(restaurant));
    doThrow(failure).when(restaurantRepository).delete(restaurant);

    var exception = assertThrows(
        ServiceUnavailableException.class,
        () -> restaurantService.deleteRestaurantById(RestaurantStub.ID));

    assertSame(failure, exception.getCause());
  }

  @Test
  @DisplayName("Translates lunch-pick delete failure into ServiceUnavailableException")
  void deleteLunchPickWhenDataAccessFailsPreservesCauseInNamedException() {
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var failure = new DataAccessResourceFailureException("database-secret");
    when(restaurantRepository.findById(RestaurantStub.ID)).thenReturn(Optional.of(restaurant));
    doThrow(failure).when(restaurantRepository).delete(restaurant);

    var exception = assertThrows(
        ServiceUnavailableException.class,
        () -> restaurantService.deleteRestaurantFromTodaysLunchPicks(RestaurantStub.ID));

    assertSame(failure, exception.getCause());
  }

  @Test
  @DisplayName("Translates update persistence failure into ServiceUnavailableException")
  void updateRestaurantWhenDataAccessFailsPreservesCauseInNamedException() {
    var request = RestaurantUpdateRequest.builder()
        .id(RestaurantStub.ID)
        .name(RestaurantStub.NAME)
        .address(RestaurantStub.getAddressStub())
        .phoneNumber(RestaurantStub.PHONE_NUMBER)
        .website(RestaurantStub.WEBSITE)
        .build();
    var existing = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var update = RestaurantStub.getRestaurantStub(null);
    var failure = new DataAccessResourceFailureException("database-secret");
    when(restaurantRepository.findById(RestaurantStub.ID)).thenReturn(Optional.of(existing));
    when(restaurantMapper.toRestaurant(request)).thenReturn(update);
    when(restaurantRepository.findByNormalizedName("pflugerville taco house"))
        .thenReturn(Optional.empty());
    when(restaurantRepository.findAll()).thenReturn(List.of());
    when(restaurantRepository.save(update)).thenThrow(failure);

    var exception = assertThrows(
        ServiceUnavailableException.class,
        () -> restaurantService.updateRestaurant(request));

    assertSame(failure, exception.getCause());
  }

  @Test
  @DisplayName("Returns mapped list when repository returns restaurants")
  public void testGetRestaurants_whenSomeExist_ReturnsMappedList() {
    var restaurant1 = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var restaurant2 = RestaurantStub.getRestaurantStub(RestaurantStub.ID_2);
    var restaurantDetail1 = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID);
    var restaurantDetail2 = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID_2);

    when(restaurantRepository.findAll(any(Pageable.class)))
        .thenReturn(new PageImpl<>(List.of(restaurant1, restaurant2)));
    when(restaurantMapper.toRestaurantDetail(eq(restaurant1))).thenReturn(restaurantDetail1);
    when(restaurantMapper.toRestaurantDetail(eq(restaurant2))).thenReturn(restaurantDetail2);

    var result = restaurantService.getRestaurants();

    assertEquals(2, result.size());
    assertTrue(result.containsAll(List.of(restaurantDetail1, restaurantDetail2)));

    verify(restaurantRepository).findAll(argThat((Pageable page) -> page.getPageSize() == 100));
    verify(restaurantMapper).toRestaurantDetail(eq(restaurant1));
    verify(restaurantMapper).toRestaurantDetail(eq(restaurant2));
    verifyNoMoreInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Returns empty list when repository returns empty list")
  public void testGetRestaurants_whenNoneExist_ReturnsEmptyList() {
    when(restaurantRepository.findAll(any(Pageable.class)))
        .thenReturn(new PageImpl<>(List.of()));

    var result = restaurantService.getRestaurants();

    assertNotNull(result);
    assertTrue(result.isEmpty());

    verify(restaurantRepository).findAll(argThat((Pageable page) -> page.getPageSize() == 100));
    verifyNoMoreInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Nearby lunch picks: returns three restaurants within fifteen miles")
  public void testGetNearbyLunchPicks_ReturnsNearbyRestaurants() throws Exception {
    var austin = nearbyRestaurant("austin", "Austin Bistro", 30.2672, -97.7431);
    var eastAustin = nearbyRestaurant("east-austin", "East Austin Cafe", 30.2634, -97.6981);
    var southAustin = nearbyRestaurant("south-austin", "South Austin Diner", 30.2270, -97.7697);
    var dallas = nearbyRestaurant("dallas", "Dallas Lunch", 32.7767, -96.7970);
    var austinDetail = RestaurantStub.getRestaurantDetailStub("austin");
    var eastAustinDetail = RestaurantStub.getRestaurantDetailStub("east-austin");
    var southAustinDetail = RestaurantStub.getRestaurantDetailStub("south-austin");

    stubCoordinateCandidates(List.of(austin, eastAustin, southAustin, dallas));
    when(restaurantMapper.toRestaurantDetail(eq(austin))).thenReturn(austinDetail);
    when(restaurantMapper.toRestaurantDetail(eq(eastAustin))).thenReturn(eastAustinDetail);
    when(restaurantMapper.toRestaurantDetail(eq(southAustin))).thenReturn(southAustinDetail);

    var result = restaurantService.getNearbyLunchPicks(30.2672, -97.7431);
    var ids = result.stream().map(RestaurantDetail::getId).toList();

    assertEquals(3, result.size());
    assertTrue(ids.containsAll(List.of("austin", "east-austin", "south-austin")));
    verify(restaurantRepository).findByCoordinateBounds(anyDouble(), anyDouble(), anyDouble(), anyDouble());
  }

  @Test
  @DisplayName("Nearby lunch picks: returns the weighted selector's choice")
  void nearbyLunchPicksReturnTheWeightedSelectorsChoice() throws Exception {
    var low = nearbyRestaurant("low", "Low", 30.2672, -97.7431);
    var neutral = nearbyRestaurant("neutral", "Neutral", 30.2673, -97.7432);
    var high = nearbyRestaurant("high", "High", 30.2674, -97.7433);
    var extra = nearbyRestaurant("extra", "Extra", 30.2675, -97.7434);
    var highDetail = RestaurantStub.getRestaurantDetailStub("high");
    var neutralDetail = RestaurantStub.getRestaurantDetailStub("neutral");
    var extraDetail = RestaurantStub.getRestaurantDetailStub("extra");
    var summaries = List.of(
        new RestaurantVoteSummary("low", 0, 20, 20),
        new RestaurantVoteSummary("high", 20, 0, 20));

    stubCoordinateCandidates(List.of(low, neutral, high, extra));
    when(restaurantVoteQueryRepository.summariesForRestaurants(
        List.of("low", "neutral", "high", "extra"))).thenReturn(summaries);
    when(restaurantSelector.select(
        List.of(low, neutral, high, extra),
        Map.of("low", summaries.get(0), "high", summaries.get(1)),
        3))
        .thenReturn(List.of(high, neutral, extra));
    when(restaurantMapper.toRestaurantDetail(high)).thenReturn(highDetail);
    when(restaurantMapper.toRestaurantDetail(neutral)).thenReturn(neutralDetail);
    when(restaurantMapper.toRestaurantDetail(extra)).thenReturn(extraDetail);

    assertThat(restaurantService.getNearbyLunchPicks(30.2672, -97.7431))
        .containsExactly(highDetail, neutralDetail, extraDetail);
  }

  @Test
  @DisplayName("Nearby lunch picks: load coordinate candidates from repository bounds")
  public void testGetNearbyLunchPicks_queriesCoordinateBoundsInsteadOfWholeCollection() throws Exception {
    when(restaurantRepository.findByCoordinateBounds(
        anyDouble(),
        anyDouble(),
        anyDouble(),
        anyDouble()))
        .thenReturn(List.of());

    restaurantService.getNearbyLunchPicks(30.2672, -97.7431, 15, List.of(), false);

    verify(restaurantRepository).findByCoordinateBounds(
        anyDouble(),
        anyDouble(),
        anyDouble(),
        anyDouble());
    verify(restaurantRepository, never()).findAll();
  }

  @Test
  @DisplayName("Nearby lunch picks: explicit cuisine filters limit candidates")
  public void testGetNearbyLunchPicks_whenCuisineFiltersProvided_ReturnsMatchingRestaurants()
      throws Exception {
    var tacos = nearbyRestaurant("tacos", "Austin Tacos", 30.2672, -97.7431);
    tacos.setCuisine("mexican;tex-mex");
    var sushi = nearbyRestaurant("sushi", "Austin Sushi", 30.2673, -97.7432);
    sushi.setCuisine("japanese");
    var tacoDetail = RestaurantStub.getRestaurantDetailStub("tacos");

    stubCoordinateCandidates(List.of(tacos, sushi));
    when(restaurantMapper.toRestaurantDetail(eq(tacos))).thenReturn(tacoDetail);

    var result = restaurantService.getNearbyLunchPicks(30.2672, -97.7431, 15, List.of("Mexican"), false);

    assertEquals(List.of(tacoDetail), result);
    verify(restaurantRepository).findByCoordinateBounds(anyDouble(), anyDouble(), anyDouble(), anyDouble());
    verify(restaurantMapper).toRestaurantDetail(eq(tacos));
    verifyNoInteractions(whatsForLunchPreferenceRepository);
  }

  @Test
  @DisplayName("Nearby lunch picks: saved cuisine filters are used when request has none")
  public void testGetNearbyLunchPicks_whenNoCuisineProvided_UsesSavedPreferences()
      throws Exception {
    var tacos = nearbyRestaurant("tacos", "Austin Tacos", 30.2672, -97.7431);
    tacos.setCuisine("mexican");
    var sushi = nearbyRestaurant("sushi", "Austin Sushi", 30.2673, -97.7432);
    sushi.setCuisine("japanese");
    var sushiDetail = RestaurantStub.getRestaurantDetailStub("sushi");

    when(permissionService.currentAccountId()).thenReturn("account-1");
    when(whatsForLunchPreferenceRepository.findById(eq("account-1")))
        .thenReturn(Optional.of(WhatsForLunchPreference.builder()
            .accountId("account-1")
            .cuisines(List.of("japanese"))
            .radiusMiles(15)
            .build()));
    stubCoordinateCandidates(List.of(tacos, sushi));
    when(restaurantMapper.toRestaurantDetail(eq(sushi))).thenReturn(sushiDetail);

    var result = restaurantService.getNearbyLunchPicks(30.2672, -97.7431, List.of());

    assertEquals(List.of(sushiDetail), result);
    verify(permissionService, times(2)).currentAccountId();
    verify(whatsForLunchPreferenceRepository).findById(eq("account-1"));
  }

  @Test
  @DisplayName("Nearby lunch picks: saved filters can be bypassed")
  public void testGetNearbyLunchPicks_whenSavedPreferencesDisabled_DoesNotLoadPreferences()
      throws Exception {
    var tacos = nearbyRestaurant("tacos", "Austin Tacos", 30.2672, -97.7431);
    tacos.setCuisine("mexican");
    var tacoDetail = RestaurantStub.getRestaurantDetailStub("tacos");

    stubCoordinateCandidates(List.of(tacos));
    when(restaurantMapper.toRestaurantDetail(eq(tacos))).thenReturn(tacoDetail);

    var result = restaurantService.getNearbyLunchPicks(30.2672, -97.7431, null, List.of(), false);

    assertEquals(List.of(tacoDetail), result);
    verifyNoInteractions(whatsForLunchPreferenceRepository);
  }

  @Test
  @DisplayName("Nearby lunch picks: selected radius limits candidates")
  public void testGetNearbyLunchPicks_whenRadiusProvided_UsesRequestedRadius()
      throws Exception {
    var close = nearbyRestaurant("close", "Close Tacos", 30.2672, -97.7431);
    var farther = nearbyRestaurant("farther", "Farther Tacos", 30.4423, -97.6200);
    var closeDetail = RestaurantStub.getRestaurantDetailStub("close");

    stubCoordinateCandidates(List.of(close, farther));
    when(restaurantMapper.toRestaurantDetail(eq(close))).thenReturn(closeDetail);

    var result = restaurantService.getNearbyLunchPicks(30.2672, -97.7431, 1, List.of(), false);

    assertEquals(List.of(closeDetail), result);
    verifyNoInteractions(whatsForLunchPreferenceRepository);
  }

  @Test
  @DisplayName("Nearby lunch picks: ZIP code uses the ZIP coordinate origin")
  public void testGetNearbyLunchPicksByZipCode_whenZipCoordinatesResolve_ReturnsNearbyRestaurants()
      throws Exception {
    var zipCenter = nearbyRestaurant("zip-center", "Downtown Tacos", 30.2672, -97.7431);
    var nearby = nearbyRestaurant("nearby", "Nearby Noodles", 30.2680, -97.7440);
    var dallas = nearbyRestaurant("dallas", "Dallas Lunch", 32.7767, -96.7970);
    var zipDetail = RestaurantStub.getRestaurantDetailStub("zip-center");
    var nearbyDetail = RestaurantStub.getRestaurantDetailStub("nearby");

    when(zipCoordinateService.findCoordinateForZip(eq("78701")))
        .thenReturn(zipCoordinate("78701", 30.2672, -97.7431));
    stubCoordinateCandidates(List.of(zipCenter, nearby, dallas));
    when(restaurantMapper.toRestaurantDetail(eq(zipCenter))).thenReturn(zipDetail);
    when(restaurantMapper.toRestaurantDetail(eq(nearby))).thenReturn(nearbyDetail);

    var result = restaurantService.getNearbyLunchPicksByZipCode("78701", 15, List.of(), false);
    var ids = result.stream().map(RestaurantDetail::getId).toList();

    assertEquals(2, result.size());
    assertTrue(ids.containsAll(List.of("zip-center", "nearby")));
    verify(zipCoordinateService).findCoordinateForZip(eq("78701"));
    verifyNoInteractions(whatsForLunchPreferenceRepository);
  }

  @Test
  @DisplayName("Nearby lunch picks: ZIP origin resolves before nearby candidates")
  public void testGetNearbyLunchPicksByZipCode_resolvesZipOriginBeforeNearbyCandidates() throws Exception {
    var zipCenter = nearbyRestaurant("zip-center", "Downtown Tacos", 30.2672, -97.7431);

    when(zipCoordinateService.findCoordinateForZip(eq("78701")))
        .thenReturn(zipCoordinate("78701", 30.2672, -97.7431));
    when(restaurantRepository.findByCoordinateBounds(
        anyDouble(),
        anyDouble(),
        anyDouble(),
        anyDouble()))
        .thenReturn(List.of(zipCenter));
    when(restaurantMapper.toRestaurantDetail(eq(zipCenter)))
        .thenReturn(RestaurantStub.getRestaurantDetailStub("zip-center"));

    restaurantService.getNearbyLunchPicksByZipCode("78701", 15, List.of(), false);

    verify(zipCoordinateService).findCoordinateForZip(eq("78701"));
    verify(restaurantRepository).findByCoordinateBounds(
        anyDouble(),
        anyDouble(),
        anyDouble(),
        anyDouble());
    verify(restaurantRepository, never()).findAll();
  }

  @Test
  @DisplayName("Nearby lunch picks: unknown ZIP coordinate origins are rejected")
  public void testGetNearbyLunchPicksByZipCode_whenZipCoordinatesDoNotResolve_throws()
      throws Exception {
    when(zipCoordinateService.findCoordinateForZip(eq("78701")))
        .thenThrow(new ResourceNotFoundException("ZIP coordinate not found."));

    var ex = assertThrows(
        InvalidRequestException.class,
        () -> restaurantService.getNearbyLunchPicksByZipCode("78701", 15, List.of(), false));

    assertTrue(ex.getMessage().contains("ZIP code"));
    verify(zipCoordinateService).findCoordinateForZip(eq("78701"));
    verify(restaurantRepository, never()).findByCoordinateBounds(
        anyDouble(),
        anyDouble(),
        anyDouble(),
        anyDouble());
  }

  @Test
  @DisplayName("Nearby lunch picks: saved radius is used when request radius is missing")
  public void testGetNearbyLunchPicks_whenNoRadiusProvided_UsesSavedRadius()
      throws Exception {
    var close = nearbyRestaurant("close", "Close Tacos", 30.2672, -97.7431);
    var farther = nearbyRestaurant("farther", "Farther Tacos", 30.4423, -97.6200);
    var closeDetail = RestaurantStub.getRestaurantDetailStub("close");

    when(permissionService.currentAccountId()).thenReturn("account-1");
    when(whatsForLunchPreferenceRepository.findById(eq("account-1")))
        .thenReturn(Optional.of(WhatsForLunchPreference.builder()
            .accountId("account-1")
            .cuisines(List.of())
            .radiusMiles(1)
            .build()));
    stubCoordinateCandidates(List.of(close, farther));
    when(restaurantMapper.toRestaurantDetail(eq(close))).thenReturn(closeDetail);

    var result = restaurantService.getNearbyLunchPicks(30.2672, -97.7431, List.of());

    assertEquals(List.of(closeDetail), result);
    verify(permissionService, times(2)).currentAccountId();
    verify(whatsForLunchPreferenceRepository).findById(eq("account-1"));
  }

  @Test
  @DisplayName("Nearby lunch picks: 3-mile radius is accepted")
  public void testGetNearbyLunchPicks_whenThreeMileRadiusProvided_UsesThreeMiles()
      throws Exception {
    var withinThree = nearbyRestaurant("r-2mi", "Two Mile Ramen", 30.2961, -97.7431);
    var outsideThree = nearbyRestaurant("r-4mi", "Four Mile BBQ", 30.3251, -97.7431);
    var expectedDetail = RestaurantStub.getRestaurantDetailStub("r-2mi");

    stubCoordinateCandidates(List.of(withinThree, outsideThree));
    when(restaurantMapper.toRestaurantDetail(eq(withinThree))).thenReturn(expectedDetail);

    var picks = restaurantService.getNearbyLunchPicks(30.2672, -97.7431, 3, List.of(), false);

    assertEquals(List.of(expectedDetail), picks);
  }

  @Test
  @DisplayName("Nearby lunch picks: invalid radius is rejected")
  public void testGetNearbyLunchPicks_whenRadiusInvalid_ThrowsInvalidRequestException() {
    var exception = assertThrows(
        InvalidRequestException.class,
        () -> restaurantService.getNearbyLunchPicks(30.2672, -97.7431, 2, List.of(), false));

    assertEquals("Radius must be one of: 1, 3, 5, 10, 15, or 20 miles.", exception.getMessage());
    verifyNoInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Preferences: returns saved filters for current user")
  public void testGetMyPreferences_whenSavedPreferencesExist_ReturnsCuisines() {
    when(permissionService.currentAccountId()).thenReturn("account-1");
    when(whatsForLunchPreferenceRepository.findById(eq("account-1")))
        .thenReturn(Optional.of(WhatsForLunchPreference.builder()
            .accountId("account-1")
            .cuisines(List.of("mexican", "thai"))
            .radiusMiles(10)
            .build()));

    var result = restaurantService.getMyPreferences();

    assertEquals(List.of("mexican", "thai"), result.cuisines());
    assertEquals(10, result.radiusMiles());
    verify(permissionService).currentAccountId();
    verify(whatsForLunchPreferenceRepository).findById(eq("account-1"));
  }

  @Test
  @DisplayName("Preferences: current viewer gets defaults when anonymous")
  public void testGetPreferencesForCurrentViewer_whenAnonymous_ReturnsDefaults() {
    when(permissionService.currentAccountId()).thenThrow(IllegalStateException.class);

    var result = restaurantService.getPreferencesForCurrentViewer();

    assertEquals(List.of(), result.cuisines());
    assertEquals(15, result.radiusMiles());
    verify(permissionService).currentAccountId();
    verifyNoInteractions(whatsForLunchPreferenceRepository);
  }

  @Test
  @DisplayName("Preferences: unexpected identity failure remains visible")
  void getPreferencesForCurrentViewer_whenIdentityResolutionHasUnexpectedFailure_propagatesFailure() {
    var identityFailure = new IllegalArgumentException("invalid identity state");
    when(permissionService.currentAccountId()).thenThrow(identityFailure);

    var thrown = assertThrows(
        IllegalArgumentException.class,
        restaurantService::getPreferencesForCurrentViewer);

    assertEquals(identityFailure, thrown);
    verifyNoInteractions(whatsForLunchPreferenceRepository);
  }

  @Test
  @DisplayName("Preferences: current viewer gets saved filters when authenticated")
  public void testGetPreferencesForCurrentViewer_whenAuthenticated_ReturnsSavedFilters() {
    when(permissionService.currentAccountId()).thenReturn("account-1");
    when(whatsForLunchPreferenceRepository.findById(eq("account-1")))
        .thenReturn(Optional.of(WhatsForLunchPreference.builder()
            .accountId("account-1")
            .cuisines(List.of("kebab"))
            .radiusMiles(5)
            .build()));

    var result = restaurantService.getPreferencesForCurrentViewer();

    assertEquals(List.of("kebab"), result.cuisines());
    assertEquals(5, result.radiusMiles());
    verify(permissionService).currentAccountId();
    verify(whatsForLunchPreferenceRepository).findById(eq("account-1"));
  }

  @Test
  @DisplayName("Preferences: save normalizes and deduplicates filters")
  public void testUpdateMyPreferences_NormalizesAndSavesCuisines() throws Exception {
    when(permissionService.currentAccountId()).thenReturn("account-1");
    when(whatsForLunchPreferenceRepository.save(any(WhatsForLunchPreference.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));

    var result = restaurantService.updateMyPreferences(
        new WhatsForLunchPreferenceRequest(List.of(" Mexican ", "mexican", "BBQ, Thai"), 20));

    assertEquals(List.of("mexican", "bbq", "thai"), result.cuisines());
    assertEquals(20, result.radiusMiles());
    verify(whatsForLunchPreferenceRepository).save(argThat(preference ->
        "account-1".equals(preference.getAccountId())
            && preference.getCuisines().equals(List.of("mexican", "bbq", "thai"))
            && Integer.valueOf(20).equals(preference.getRadiusMiles())));
  }

  @Test
  @DisplayName("Preferences: rejects too many cuisine filters")
  public void testUpdateMyPreferences_whenTooManyFilters_ThrowsInvalidRequestException() {
    var cuisines = IntStream.range(0, 21)
        .mapToObj(index -> "cuisine-" + index)
        .toList();
    when(permissionService.currentAccountId()).thenReturn("account-1");

    assertThrows(
        InvalidRequestException.class,
        () -> restaurantService.updateMyPreferences(new WhatsForLunchPreferenceRequest(cuisines, 15)));

    verifyNoInteractions(whatsForLunchPreferenceRepository);
  }

  @Test
  @DisplayName("Preferences: rejects unsupported radius")
  public void testUpdateMyPreferences_whenRadiusInvalid_ThrowsInvalidRequestException() {
    when(permissionService.currentAccountId()).thenReturn("account-1");

    var exception = assertThrows(
        InvalidRequestException.class,
        () -> restaurantService.updateMyPreferences(
            new WhatsForLunchPreferenceRequest(List.of("mexican"), 2)));

    assertEquals("Radius must be one of: 1, 3, 5, 10, 15, or 20 miles.", exception.getMessage());
    verifyNoInteractions(whatsForLunchPreferenceRepository);
  }

  @Test
  @DisplayName("Votes: saves a binary vote and returns aggregate totals")
  public void testVoteRestaurant_whenValidVote_savesVoteAndReturnsTotals() throws Exception {
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var detail = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID);
    var now = Instant.parse("2026-05-19T12:00:00Z");
    when(clock.instant()).thenReturn(now);
    when(permissionService.currentAccountId()).thenReturn("account-1");
    when(restaurantRepository.findById(eq(RestaurantStub.ID))).thenReturn(Optional.of(restaurant));
    when(restaurantVoteRepository.findByRestaurantIdAndAccountId(eq(RestaurantStub.ID), eq("account-1")))
        .thenReturn(Optional.empty());
    when(restaurantVoteRepository.save(any(RestaurantVote.class))).thenAnswer(invocation -> invocation.getArgument(0));
    when(restaurantMapper.toRestaurantDetail(eq(restaurant))).thenReturn(detail);
    when(restaurantVoteRepository.findByRestaurantIdIn(eq(List.of(RestaurantStub.ID))))
        .thenReturn(List.of(
            RestaurantVote.builder().restaurantId(RestaurantStub.ID).accountId("account-1").vote(RestaurantVoteValue.UP).build(),
            RestaurantVote.builder().restaurantId(RestaurantStub.ID).accountId("account-2").vote(RestaurantVoteValue.DOWN).build()));

    var result = restaurantService.voteRestaurant(RestaurantStub.ID, new RestaurantVoteRequest("UP"));

    assertEquals(1, result.getUpVotes());
    assertEquals(1, result.getDownVotes());
    assertEquals(2, result.getVoteCount());
    assertEquals(RestaurantVoteValue.UP, result.getMyVote());
    verify(restaurantVoteRepository).save(argThat(vote ->
        RestaurantStub.ID.equals(vote.getRestaurantId())
            && "account-1".equals(vote.getAccountId())
            && RestaurantVoteValue.UP.equals(vote.getVote())));
  }

  @Test
  @DisplayName("Votes: rejects numeric votes")
  public void testVoteRestaurant_whenNumericVote_ThrowsInvalidRequestException() {
    assertThrows(
        InvalidRequestException.class,
        () -> restaurantService.voteRestaurant(RestaurantStub.ID, new RestaurantVoteRequest(3.5)));

    verifyNoInteractions(restaurantRepository, restaurantVoteRepository);
  }

  @Test
  @DisplayName("Votes: rejects unknown strings")
  public void testVoteRestaurant_whenVoteIsUnknown_ThrowsInvalidRequestException() {
    assertThrows(
        InvalidRequestException.class,
        () -> restaurantService.voteRestaurant(RestaurantStub.ID, new RestaurantVoteRequest("MAYBE")));

    verifyNoInteractions(restaurantRepository, restaurantVoteRepository);
  }

  @Test
  @DisplayName("Favorites: saves favorite and returns restaurant marked as favorite")
  public void testFavoriteRestaurant_whenValid_savesFavoriteAndReturnsFavoriteDetail() throws Exception {
    var now = Instant.parse("2026-05-20T10:00:00Z");
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var detail = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID);
    var favorite = RestaurantFavorite.builder()
        .restaurantId(RestaurantStub.ID)
        .accountId("account-1")
        .createdOn(now)
        .build();

    when(clock.instant()).thenReturn(now);
    when(permissionService.currentAccountId()).thenReturn("account-1");
    when(restaurantRepository.findById(eq(RestaurantStub.ID))).thenReturn(Optional.of(restaurant));
    when(restaurantFavoriteRepository.findByRestaurantIdAndAccountId(eq(RestaurantStub.ID), eq("account-1")))
        .thenReturn(Optional.empty());
    when(restaurantMapper.toRestaurantDetail(eq(restaurant))).thenReturn(detail);
    when(restaurantFavoriteRepository.findByRestaurantIdInAndAccountId(eq(List.of(RestaurantStub.ID)), eq("account-1")))
        .thenReturn(List.of(favorite));

    var result = restaurantService.favoriteRestaurant(new RestaurantFavoriteRequest(RestaurantStub.ID));

    assertEquals(true, result.getMyFavorite());
    verify(restaurantFavoriteRepository).save(argThat(saved ->
        RestaurantStub.ID.equals(saved.getRestaurantId()) && "account-1".equals(saved.getAccountId())));
  }

  @Test
  @DisplayName("Favorites: deletes favorite and returns restaurant marked as not favorite")
  public void testUnfavoriteRestaurant_whenValid_deletesFavoriteAndReturnsNonFavoriteDetail() throws Exception {
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var detail = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID);

    when(permissionService.currentAccountId()).thenReturn("account-1");
    when(restaurantRepository.findById(eq(RestaurantStub.ID))).thenReturn(Optional.of(restaurant));
    when(restaurantMapper.toRestaurantDetail(eq(restaurant))).thenReturn(detail);
    when(restaurantFavoriteRepository.findByRestaurantIdInAndAccountId(eq(List.of(RestaurantStub.ID)), eq("account-1")))
        .thenReturn(List.of());

    var result = restaurantService.unfavoriteRestaurant(new RestaurantFavoriteRequest(RestaurantStub.ID));

    assertEquals(false, result.getMyFavorite());
    verify(restaurantFavoriteRepository).deleteByRestaurantIdAndAccountId(eq(RestaurantStub.ID), eq("account-1"));
  }

  @Test
  @DisplayName("Favorites: lists current user's restaurants newest favorite first")
  public void testGetMyFavoriteRestaurants_returnsFavoritesInFavoriteOrder() {
    var first = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var second = RestaurantStub.getRestaurantStub(RestaurantStub.ID_2);
    var firstDetail = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID);
    var secondDetail = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID_2);
    var favorites = List.of(
        RestaurantFavorite.builder().restaurantId(RestaurantStub.ID_2).accountId("account-1").build(),
        RestaurantFavorite.builder().restaurantId(RestaurantStub.ID).accountId("account-1").build());

    when(permissionService.currentAccountId()).thenReturn("account-1");
    when(restaurantFavoriteRepository.findByAccountIdOrderByCreatedOnDesc(eq("account-1")))
        .thenReturn(favorites);
    when(restaurantRepository.findAllById(eq(List.of(RestaurantStub.ID_2, RestaurantStub.ID))))
        .thenReturn(List.of(first, second));
    when(restaurantMapper.toRestaurantDetail(eq(second))).thenReturn(secondDetail);
    when(restaurantMapper.toRestaurantDetail(eq(first))).thenReturn(firstDetail);
    when(restaurantFavoriteRepository.findByRestaurantIdInAndAccountId(
        eq(List.of(RestaurantStub.ID_2, RestaurantStub.ID)), eq("account-1")))
        .thenReturn(favorites);

    var result = restaurantService.getMyFavoriteRestaurants();

    assertEquals(List.of(secondDetail, firstDetail), result);
    assertEquals(true, result.get(0).getMyFavorite());
    assertEquals(true, result.get(1).getMyFavorite());
  }

  @Test
  @DisplayName("Top liked: excludes restaurants without votes and sorts by approval then count")
  public void testGetTopLikedRestaurants_sortsByApprovalThenCount() {
    var fiveWithTwoRatings = RestaurantStub.getRestaurantStub("five-two");
    var fiveWithOneRating = RestaurantStub.getRestaurantStub("five-one");
    var fourStar = RestaurantStub.getRestaurantStub("four-star");
    var fiveWithTwoRatingsDetail = RestaurantStub.getRestaurantDetailStub("five-two");
    var fiveWithOneRatingDetail = RestaurantStub.getRestaurantDetailStub("five-one");
    var fourStarDetail = RestaurantStub.getRestaurantDetailStub("four-star");
    var votes = List.of(
        RestaurantVote.builder().restaurantId("five-one").accountId("account-1").vote(RestaurantVoteValue.UP).build(),
        RestaurantVote.builder().restaurantId("five-two").accountId("account-1").vote(RestaurantVoteValue.UP).build(),
        RestaurantVote.builder().restaurantId("five-two").accountId("account-2").vote(RestaurantVoteValue.UP).build(),
        RestaurantVote.builder().restaurantId("four-star").accountId("account-1").vote(RestaurantVoteValue.DOWN).build());

    when(restaurantVoteQueryRepository.topLiked(eq(10))).thenReturn(List.of(
        new RestaurantVoteSummary("five-two", 2, 0, 2),
        new RestaurantVoteSummary("five-one", 1, 0, 1),
        new RestaurantVoteSummary("four-star", 0, 1, 1)));
    when(restaurantRepository.findAllById(eq(List.of("five-two", "five-one", "four-star"))))
        .thenReturn(List.of(fiveWithOneRating, fourStar, fiveWithTwoRatings));
    when(restaurantMapper.toRestaurantDetail(eq(fiveWithTwoRatings))).thenReturn(fiveWithTwoRatingsDetail);
    when(restaurantMapper.toRestaurantDetail(eq(fiveWithOneRating))).thenReturn(fiveWithOneRatingDetail);
    when(restaurantMapper.toRestaurantDetail(eq(fourStar))).thenReturn(fourStarDetail);
    when(restaurantVoteRepository.findByRestaurantIdIn(eq(List.of("five-two", "five-one", "four-star"))))
        .thenReturn(votes);

    var result = restaurantService.getTopLikedRestaurants(10);

    assertEquals(List.of(fiveWithTwoRatingsDetail, fiveWithOneRatingDetail, fourStarDetail), result);
    assertEquals(2, result.get(0).getUpVotes());
    assertEquals(0, result.get(0).getDownVotes());
    verify(restaurantVoteQueryRepository).topLiked(eq(10));
  }

  @Test
  @DisplayName("Nearby lunch picks: rejects invalid coordinates")
  public void testGetNearbyLunchPicks_whenCoordinatesInvalid_ThrowsInvalidRequestException() {
    assertThrows(InvalidRequestException.class, () -> restaurantService.getNearbyLunchPicks(91.0, -97.7431));
    verifyNoInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Today picks: returns existing daily picks in stored order")
  public void testGetTodaysLunchPicks_whenExistingPick_ReturnsStoredOrder() {
    var restaurant1 = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var restaurant2 = RestaurantStub.getRestaurantStub(RestaurantStub.ID_2);
    var detail1 = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID);
    var detail2 = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID_2);
    var today = LocalDate.now(ZoneId.of("America/Chicago")).toString();
    var pick = DailyLunchPicks.builder()
        .id(today)
        .pickDate(today)
        .restaurantIds(List.of(RestaurantStub.ID_2, RestaurantStub.ID))
        .build();

    when(dailyLunchPicksRepository.findById(eq(today))).thenReturn(Optional.of(pick));
    when(restaurantRepository.findAllById(eq(List.of(RestaurantStub.ID_2, RestaurantStub.ID))))
        .thenReturn(List.of(restaurant1, restaurant2));
    when(restaurantMapper.toRestaurantDetail(eq(restaurant2))).thenReturn(detail2);
    when(restaurantMapper.toRestaurantDetail(eq(restaurant1))).thenReturn(detail1);

    var result = restaurantService.getTodaysLunchPicks();

    assertEquals(List.of(detail2, detail1), result);
    verify(dailyLunchPicksRepository).findById(eq(today));
    verify(restaurantRepository).findAllById(eq(List.of(RestaurantStub.ID_2, RestaurantStub.ID)));
    verify(restaurantMapper).toRestaurantDetail(eq(restaurant2));
    verify(restaurantMapper).toRestaurantDetail(eq(restaurant1));
  }

  @Test
  @DisplayName("Delete today's lunch pick: preserves survivors and uses weighted replacements")
  void deleteTodaysLunchPickPreservesSurvivorsAndUsesWeightedReplacements()
      throws Exception {
    var deleted = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var kept = RestaurantStub.getRestaurantStub(RestaurantStub.ID_2);
    var first = RestaurantStub.getRestaurantStub("first");
    var second = RestaurantStub.getRestaurantStub("second");
    var third = RestaurantStub.getRestaurantStub("third");
    List.of(kept, first, second, third)
        .forEach(restaurant -> restaurant.getAddress().setCity("Austin"));
    var keptDetail = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID_2);
    var thirdDetail = RestaurantStub.getRestaurantDetailStub("third");
    var firstDetail = RestaurantStub.getRestaurantDetailStub("first");
    var today = LocalDate.now(ZoneId.of("America/Chicago")).toString();
    var existingPick = DailyLunchPicks.builder()
        .id(today)
        .pickDate(today)
        .restaurantIds(List.of(RestaurantStub.ID, RestaurantStub.ID_2))
        .build();

    when(restaurantRepository.findById(RestaurantStub.ID)).thenReturn(Optional.of(deleted));
    when(dailyLunchPicksRepository.findById(today)).thenReturn(Optional.of(existingPick));
    when(restaurantRepository.findAllById(List.of(RestaurantStub.ID_2))).thenReturn(List.of(kept));
    when(restaurantRepository.findAll()).thenReturn(List.of(kept, first, second, third));
    when(restaurantSelector.select(List.of(first, second, third), Map.of(), 2))
        .thenReturn(List.of(third, first));
    when(dailyLunchPicksRepository.save(any(DailyLunchPicks.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));
    when(restaurantRepository.findAllById(
        List.of(RestaurantStub.ID_2, "third", "first")))
        .thenReturn(List.of(kept, third, first));
    when(restaurantMapper.toRestaurantDetail(kept)).thenReturn(keptDetail);
    when(restaurantMapper.toRestaurantDetail(third)).thenReturn(thirdDetail);
    when(restaurantMapper.toRestaurantDetail(first)).thenReturn(firstDetail);

    var result = restaurantService.deleteRestaurantFromTodaysLunchPicks(RestaurantStub.ID);

    assertThat(result).containsExactly(keptDetail, thirdDetail, firstDetail);
    verify(restaurantRepository).delete(deleted);
  }

  @Test
  @DisplayName("Refresh daily picks: selects up to three supported metro restaurants")
  public void testRefreshDailyLunchPicks_SelectsSupportedMetroRestaurants() {
    var austin = RestaurantStub.getRestaurantStub("austin");
    austin.getAddress().setCity("Austin");
    var pflugerville = RestaurantStub.getRestaurantStub("pflugerville");
    pflugerville.getAddress().setCity("Pflugerville");
    var roundRock = RestaurantStub.getRestaurantStub("round-rock");
    roundRock.getAddress().setCity("Round Rock");
    var miami = RestaurantStub.getRestaurantStub("miami");
    miami.getAddress().setCity("Miami");
    var oklahoma = RestaurantStub.getRestaurantStub("oklahoma");
    oklahoma.getAddress().setState("OK");

    when(restaurantRepository.findAll())
        .thenReturn(List.of(austin, pflugerville, roundRock, miami, oklahoma));
    when(dailyLunchPicksRepository.save(any(DailyLunchPicks.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));

    var pick = restaurantService.refreshDailyLunchPicks(LocalDate.of(2026, 5, 17));

    assertEquals("2026-05-17", pick.getId());
    assertEquals(3, pick.getRestaurantIds().size());
    assertTrue(pick.getRestaurantIds().containsAll(List.of("austin", "pflugerville", "round-rock")));
    verify(restaurantRepository).findAll();
    verify(dailyLunchPicksRepository).save(any(DailyLunchPicks.class));
  }

  @Test
  @DisplayName("Refresh daily picks: persists the weighted selector's order")
  void refreshDailyLunchPicksPersistsTheWeightedSelectorsOrder() {
    var first = RestaurantStub.getRestaurantStub("first");
    var second = RestaurantStub.getRestaurantStub("second");
    var third = RestaurantStub.getRestaurantStub("third");
    var fourth = RestaurantStub.getRestaurantStub("fourth");
    List.of(first, second, third, fourth)
        .forEach(restaurant -> restaurant.getAddress().setCity("Austin"));
    var summaries = List.of(
        new RestaurantVoteSummary("first", 0, 20, 20),
        new RestaurantVoteSummary("fourth", 20, 0, 20));

    when(restaurantRepository.findAll())
        .thenReturn(List.of(first, second, third, fourth));
    when(restaurantVoteQueryRepository.summariesForRestaurants(
        List.of("first", "second", "third", "fourth"))).thenReturn(summaries);
    when(restaurantSelector.select(
        List.of(first, second, third, fourth),
        Map.of("first", summaries.get(0), "fourth", summaries.get(1)),
        3))
        .thenReturn(List.of(fourth, second, third));
    when(dailyLunchPicksRepository.save(any(DailyLunchPicks.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));

    var pick = restaurantService.refreshDailyLunchPicks(LocalDate.of(2026, 8, 2));

    assertThat(pick.getRestaurantIds())
        .containsExactly("fourth", "second", "third");
  }

  @Test
  @DisplayName("Scheduled daily picks: lock contention performs no restaurant or pick work")
  void setRestaurantOfTheDay_whenLeaseIsContended_skipsWithoutSideEffects() {
    wflProperties.getRestaurantOfTheDay().setEnabled(true);
    when(scheduledCollectors.run(
        eq("wfl-daily-picks"), eq(Duration.ofMinutes(10)), any()))
        .thenReturn(null);

    restaurantService.setRestaurantOfTheDay();

    verifyNoInteractions(restaurantRepository, dailyLunchPicksRepository);
  }

  @Test
  @DisplayName("Scheduled daily picks: lost ownership prevents the pick write")
  void setRestaurantOfTheDay_whenOwnershipIsLost_doesNotSaveThePick() throws Exception {
    wflProperties.getRestaurantOfTheDay().setEnabled(true);
    var guard = mock(CollectorLeaseGuard.class);
    doThrow(new LeaseOwnershipLostException("wfl-daily-picks"))
        .when(guard).verifyHeld();
    when(scheduledCollectors.run(
        eq("wfl-daily-picks"), eq(Duration.ofMinutes(10)), any()))
        .thenAnswer(invocation -> {
          ScheduledCollectorCoordinator.Work<?> work = invocation.getArgument(2);
          return work.execute(guard);
        });
    when(restaurantRepository.findAll()).thenReturn(List.of());

    assertThrows(
        LeaseOwnershipLostException.class,
        () -> restaurantService.setRestaurantOfTheDay());

    verify(dailyLunchPicksRepository, never()).save(any());
  }

  @Test
  @DisplayName("Refresh daily picks: includes fast-food restaurants without a ranking penalty")
  public void testRefreshDailyLunchPicks_IncludesFastFoodRestaurants() {
    var bistro = RestaurantStub.getRestaurantStub("bistro");
    bistro.setName("Austin Bistro");
    bistro.getAddress().setCity("Austin");
    var diner = RestaurantStub.getRestaurantStub("diner");
    diner.setName("Austin Diner");
    diner.getAddress().setCity("Austin");
    var fastFood = RestaurantStub.getRestaurantStub("fast-food");
    fastFood.setName("Taco Bell");
    fastFood.getAddress().setCity("Austin");
    fastFood.setSourceAmenity("fast_food");

    when(restaurantRepository.findAll()).thenReturn(List.of(fastFood, bistro, diner));
    when(dailyLunchPicksRepository.save(any(DailyLunchPicks.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));

    var pick = restaurantService.refreshDailyLunchPicks(LocalDate.of(2026, 5, 17));

    assertEquals(3, pick.getRestaurantIds().size());
    assertTrue(pick.getRestaurantIds().containsAll(List.of("fast-food", "bistro", "diner")));
    verify(restaurantRepository).findAll();
    verify(dailyLunchPicksRepository).save(any(DailyLunchPicks.class));
  }

  @Test
  @DisplayName("OpenStreetMap import: saves new restaurants and skips existing")
  public void testImportConfiguredMetroRestaurantsFromOpenStreetMap_SavesNewAndSkipsExisting()
      throws Exception {
    var existing = RestaurantStub.getRestaurantStub("osm:node:1");
    existing.setNormalizedName("pflugerville taco house");
    var newRestaurant = RestaurantStub.getRestaurantStub("osm:node:2");
    var invalid = Restaurant.builder().id("osm:node:3").build();

    when(openStreetMapRestaurantClient.getConfiguredMetroRestaurants())
        .thenReturn(List.of(existing, newRestaurant, invalid));
    when(restaurantRepository.findById(eq("osm:node:1"))).thenReturn(Optional.of(existing));
    when(restaurantRepository.findById(eq("osm:node:2"))).thenReturn(Optional.empty());
    when(restaurantRepository.findByNormalizedName(eq("pflugerville taco house")))
        .thenReturn(Optional.empty());
    when(restaurantRepository.findAll()).thenReturn(List.of());
    when(restaurantRepository.save(eq(newRestaurant))).thenReturn(newRestaurant);

    var result = restaurantService.importConfiguredMetroRestaurantsFromOpenStreetMap();

    assertEquals("openstreetmap", result.source());
    assertEquals(3, result.fetched());
    assertEquals(1, result.imported());
    assertEquals(0, result.updated());
    assertEquals(1, result.skippedExisting());
    assertEquals(1, result.skippedInvalid());
    verify(openStreetMapRestaurantClient).getConfiguredMetroRestaurants();
    verify(restaurantRepository, times(2)).findById(eq("osm:node:1"));
    verify(restaurantRepository, times(2)).findById(eq("osm:node:2"));
    verify(restaurantRepository, times(2)).findByNormalizedName(eq("pflugerville taco house"));
    verify(restaurantRepository, times(2)).findAll();
    verify(restaurantRepository).save(eq(newRestaurant));
  }

  @Test
  @DisplayName("OpenStreetMap import: skips candidates without supported real locations")
  void testPreparedImport_whenLocationIsUnsupportedOrCoordinatesMissing_skipsInvalid()
      throws Exception {
    var placeholder = RestaurantStub.getRestaurantStub("osm:node:location-1");
    placeholder.getAddress().setCity("Imported Metro");
    var wrongState = RestaurantStub.getRestaurantStub("osm:node:location-2");
    wrongState.getAddress().setState("CA");
    var missingCoordinates = RestaurantStub.getRestaurantStub("osm:node:location-3");
    missingCoordinates.getAddress().setLatitude(null);
    var wrongCountry = RestaurantStub.getRestaurantStub("osm:node:location-4");
    wrongCountry.getAddress().setCountry("CA");

    when(openStreetMapRestaurantClient.getConfiguredMetroRestaurants())
        .thenReturn(List.of(placeholder, wrongState, missingCoordinates, wrongCountry));

    var snapshot = restaurantService.prepareConfiguredMetroImport();
    var result = restaurantService.applyPreparedImport(snapshot, RestaurantImportLeaseGuard.NONE);

    assertEquals(4, snapshot.counts().fetched());
    assertEquals(4, snapshot.counts().invalid());
    assertEquals(0, snapshot.counts().created());
    assertEquals(0, snapshot.counts().updated());
    assertEquals(4, result.fetched());
    assertEquals(4, result.skippedInvalid());
    assertEquals(0, result.imported());
    assertEquals(0, result.updated());
    verifyNoInteractions(restaurantRepository);
  }

  @Test
  @DisplayName("OpenStreetMap import: accepts expanded coverage and rejects wrong rectangle")
  void testPreparedImport_whenCoverageAndCoordinatesDisagree_skipsOnlyMismatch()
      throws Exception {
    var livermore = RestaurantStub.getRestaurantStub("osm:node:livermore");
    livermore.setName("Livermore Bistro");
    livermore.getAddress().setCity("Livermore");
    livermore.getAddress().setState("CA");
    livermore.getAddress().setLatitude(37.6819);
    livermore.getAddress().setLongitude(-121.7680);
    var misplaced = RestaurantStub.getRestaurantStub("osm:node:misplaced");
    misplaced.setName("Misplaced Austin");
    misplaced.getAddress().setCity("Austin");
    misplaced.getAddress().setState("TX");
    misplaced.getAddress().setLatitude(32.7767);
    misplaced.getAddress().setLongitude(-96.7970);

    when(openStreetMapRestaurantClient.getConfiguredMetroRestaurants())
        .thenReturn(List.of(livermore, misplaced));
    when(restaurantRepository.findById(eq(livermore.getId()))).thenReturn(Optional.empty());
    when(restaurantRepository.findByNormalizedName(eq("livermore bistro")))
        .thenReturn(Optional.empty());
    when(restaurantRepository.findAll()).thenReturn(List.of());
    when(restaurantRepository.save(eq(livermore))).thenReturn(livermore);

    var snapshot = restaurantService.prepareConfiguredMetroImport();
    var result = restaurantService.applyPreparedImport(snapshot, RestaurantImportLeaseGuard.NONE);

    assertEquals(1, snapshot.counts().created());
    assertEquals(1, snapshot.counts().invalid());
    assertEquals(1, result.imported());
    assertEquals(1, result.skippedInvalid());
    verify(restaurantRepository).save(eq(livermore));
    verify(restaurantRepository, never()).save(eq(misplaced));
  }

  @Test
  @DisplayName("OpenStreetMap import: updates existing same-name same-address restaurants")
  public void testImportConfiguredMetroRestaurantsFromOpenStreetMap_UpdatesSameNameSameAddress()
      throws Exception {
    var imported = RestaurantStub.getRestaurantStub("osm:node:9");
    imported.setPhoneNumber("512-555-9999");
    imported.setWebsite("https://updated.example.com");
    imported.setCuisine("tex-mex");
    imported.setSourceAmenity("restaurant");
    imported.getAddress().setPostalCode("78701");
    var existing = RestaurantStub.getRestaurantStub("manual-1");
    existing.setNormalizedName("pflugerville taco house");
    existing.setPhoneNumber(null);
    existing.setWebsite("https://old.example.com");
    existing.setCuisine(null);
    existing.setSourceAmenity(null);
    existing.getAddress().setPostalCode(null);

    when(openStreetMapRestaurantClient.getConfiguredMetroRestaurants()).thenReturn(List.of(imported));
    when(restaurantRepository.findById(eq("osm:node:9"))).thenReturn(Optional.empty());
    when(restaurantRepository.findByNormalizedName(eq("pflugerville taco house")))
        .thenReturn(Optional.of(existing));
    when(restaurantRepository.save(eq(existing))).thenReturn(existing);

    var result = restaurantService.importConfiguredMetroRestaurantsFromOpenStreetMap();

    assertEquals(0, result.imported());
    assertEquals(1, result.updated());
    assertEquals(0, result.skippedExisting());
    assertEquals("512-555-9999", existing.getPhoneNumber());
    assertEquals("https://updated.example.com", existing.getWebsite());
    assertEquals("tex-mex", existing.getCuisine());
    assertEquals("restaurant", existing.getSourceAmenity());
    assertEquals("78701", existing.getAddress().getPostalCode());
    verify(restaurantRepository).save(eq(existing));
    verify(restaurantRepository, never()).save(eq(imported));
  }

  @Test
  @DisplayName("OpenStreetMap import: skips duplicate restaurant names with different addresses")
  public void testImportConfiguredMetroRestaurantsFromOpenStreetMap_SkipsDuplicateNamesWithDifferentAddress()
      throws Exception {
    var duplicate = RestaurantStub.getRestaurantStub("osm:node:9");
    var existing = RestaurantStub.getRestaurantStub("manual-1");
    existing.setNormalizedName("pflugerville taco house");
    existing.getAddress().setStreet1("200 Different St");

    when(openStreetMapRestaurantClient.getConfiguredMetroRestaurants()).thenReturn(List.of(duplicate));
    when(restaurantRepository.findById(eq("osm:node:9"))).thenReturn(Optional.empty());
    when(restaurantRepository.findByNormalizedName(eq("pflugerville taco house")))
        .thenReturn(Optional.of(existing));

    var result = restaurantService.importConfiguredMetroRestaurantsFromOpenStreetMap();

    assertEquals(0, result.imported());
    assertEquals(0, result.updated());
    assertEquals(1, result.skippedExisting());
    verify(restaurantRepository, never()).save(eq(duplicate));
  }

  @Test
  @DisplayName("OpenStreetMap import: skips an ID rename owned by another restaurant")
  public void testPreparedImport_whenIdRenameCollidesWithAnotherOwner_skipsAndContinues()
      throws Exception {
    var persistedById = RestaurantStub.getRestaurantStub("osm:node:8178213204");
    persistedById.setName("China Villa");
    persistedById.setNormalizedName("china villa");
    persistedById.setDedupeKey("china villa");
    persistedById.getAddress().setCity("Fremont");
    persistedById.getAddress().setState("CA");
    persistedById.getAddress().setLatitude(37.5483);
    persistedById.getAddress().setLongitude(-121.9886);

    var importedRename = RestaurantStub.getRestaurantStub("osm:node:8178213204");
    importedRename.setName("Aama's Kitchen");
    importedRename.getAddress().setCity("Fremont");
    importedRename.getAddress().setState("CA");
    importedRename.getAddress().setLatitude(37.5483);
    importedRename.getAddress().setLongitude(-121.9886);

    var normalizedNameOwner = RestaurantStub.getRestaurantStub("osm:node:13485126044");
    normalizedNameOwner.setName("Aama's Kitchen");
    normalizedNameOwner.setNormalizedName("aama's kitchen");
    normalizedNameOwner.setDedupeKey("aama's kitchen");
    normalizedNameOwner.getAddress().setCity("Hayward");
    normalizedNameOwner.getAddress().setState("CA");
    normalizedNameOwner.getAddress().setLatitude(37.6688);
    normalizedNameOwner.getAddress().setLongitude(-122.0808);

    var laterCandidate = RestaurantStub.getRestaurantStub("osm:node:99999999999");
    laterCandidate.setName("Later Candidate Cafe");

    when(openStreetMapRestaurantClient.getConfiguredMetroRestaurants())
        .thenReturn(List.of(importedRename, laterCandidate));
    when(restaurantRepository.findById(eq(importedRename.getId())))
        .thenReturn(Optional.of(persistedById));
    when(restaurantRepository.findByNormalizedName(eq("aama's kitchen")))
        .thenReturn(Optional.of(normalizedNameOwner));
    when(restaurantRepository.findById(eq(laterCandidate.getId()))).thenReturn(Optional.empty());
    when(restaurantRepository.findByNormalizedName(eq("later candidate cafe")))
        .thenReturn(Optional.empty());
    when(restaurantRepository.findAll()).thenReturn(List.of());
    when(restaurantRepository.save(any(Restaurant.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));

    var snapshot = restaurantService.prepareConfiguredMetroImport();
    var result = restaurantService.applyPreparedImport(snapshot, RestaurantImportLeaseGuard.NONE);

    assertEquals(2, snapshot.counts().fetched());
    assertEquals(1, snapshot.counts().created());
    assertEquals(0, snapshot.counts().updated());
    assertEquals(1, snapshot.counts().unchanged());
    assertEquals(2, result.fetched());
    assertEquals(1, result.imported());
    assertEquals(0, result.updated());
    assertEquals(1, result.skippedExisting());
    assertEquals("China Villa", persistedById.getName());
    assertEquals("china villa", persistedById.getNormalizedName());
    assertEquals("Aama's Kitchen", normalizedNameOwner.getName());
    verify(restaurantRepository, never()).save(eq(persistedById));
    verify(restaurantRepository, never()).save(eq(normalizedNameOwner));
    verify(restaurantRepository).save(eq(laterCandidate));
  }

  @Test
  @DisplayName("Prepared import: a unique race skips its candidate and saves the later candidate")
  public void testApplyPreparedImport_whenUniqueRaceOccurs_continuesWithLaterCandidate()
      throws Exception {
    var raced = RestaurantStub.getRestaurantStub("osm:node:race-loser");
    raced.setName("Race Winner Cafe");
    var later = RestaurantStub.getRestaurantStub("osm:node:later");
    later.setName("Later Candidate Cafe");
    when(restaurantRepository.findById(any(String.class))).thenReturn(Optional.empty());
    when(restaurantRepository.findByNormalizedName(any(String.class))).thenReturn(Optional.empty());
    when(restaurantRepository.save(eq(raced)))
        .thenThrow(new DuplicateKeyException("normalized name was concurrently claimed"));
    when(restaurantRepository.save(eq(later))).thenReturn(later);
    var snapshot = new RestaurantImportSnapshot(
        "checksum",
        List.of(raced, later),
        new RestaurantImportPreviewCounts(2, 2, 0, 0, 0, 0),
        List.of());

    var result = restaurantService.applyPreparedImport(
        snapshot, RestaurantImportLeaseGuard.NONE);

    assertEquals(1, result.imported());
    assertEquals(1, result.skippedExisting());
    verify(restaurantRepository).save(raced);
    verify(restaurantRepository).save(later);
  }

  @Test
  @DisplayName("Prepared import verifies lease before each write and after completion")
  public void testApplyPreparedImport_verifiesLeaseThroughoutMutation() throws Exception {
    var imported = RestaurantStub.getRestaurantStub("osm:node:lease");
    var guard = mock(RestaurantImportLeaseGuard.class);
    when(restaurantRepository.findById(eq(imported.getId()))).thenReturn(Optional.empty());
    when(restaurantRepository.findByNormalizedName(eq("pflugerville taco house")))
        .thenReturn(Optional.empty());
    when(restaurantRepository.findAll()).thenReturn(List.of());
    var snapshot = new RestaurantImportSnapshot(
        "checksum",
        List.of(imported),
        new RestaurantImportPreviewCounts(1, 1, 0, 0, 0, 0),
        List.of());

    restaurantService.applyPreparedImport(snapshot, guard);

    verify(guard, times(2)).verifyHeld();
    verify(restaurantRepository).save(eq(imported));
  }

  @Test
  @DisplayName("Dedupe preview: selects stable survivor without deleting")
  public void testPreviewDuplicateNamedRestaurants_selectsStableSurvivorWithoutDeleting() {
    var laterId = RestaurantStub.getRestaurantStub("b-id");
    var stableId = RestaurantStub.getRestaurantStub("a-id");
    laterId.setDedupeKey("pflugerville taco house");
    stableId.setDedupeKey("pflugerville taco house");
    when(restaurantDuplicateQueries.find(null, 25)).thenReturn(
        new RestaurantDuplicateQueryRepository.Page(
            List.of("pflugerville taco house"), null, List.of(laterId, stableId)));

    var preview = restaurantService.previewDuplicateNamedRestaurants();

    assertEquals(1, preview.groups().size());
    assertEquals("a-id", preview.groups().getFirst().survivorId());
    assertEquals(List.of("a-id", "b-id"), preview.groups().getFirst().memberIds());
    assertTrue(!preview.groups().getFirst().version().isBlank());
    verify(restaurantRepository, never()).deleteAll(any());
  }

  @Test
  @DisplayName("Dedupe apply: validates all group versions before deleting")
  public void testApplyDuplicateNamedRestaurants_whenAnyGroupIsStale_DeletesNothing() {
    var first = RestaurantStub.getRestaurantStub("a-id");
    var second = RestaurantStub.getRestaurantStub("b-id");
    first.setDedupeKey("pflugerville taco house");
    second.setDedupeKey("pflugerville taco house");
    when(restaurantRepository.findByDedupeKeyIn(List.of("pflugerville taco house")))
        .thenReturn(List.of(first, second));
    var request = new RestaurantDedupeApplyRequest(List.of(
        new RestaurantDedupeConfirmation(
            "pflugerville taco house", "stale-version", "a-id", List.of("a-id", "b-id"))));

    var failure = assertThrows(
        ResponseStatusException.class,
        () -> restaurantService.applyDuplicateNamedRestaurants(request));

    assertEquals(409, failure.getStatusCode().value());
    verify(restaurantRepository, never()).deleteAll(any());
  }

  @Test
  @DisplayName("Dedupe names: keeps a stable survivor and deletes duplicate names")
  public void testRemoveDuplicateNamedRestaurants_keepsStableSurvivorAndDeletesDuplicates() {
    var dallas = RestaurantStub.getRestaurantStub("b-dallas-id");
    dallas.getAddress().setCity("Dallas");
    var sanFrancisco = RestaurantStub.getRestaurantStub("a-san-francisco-id");
    sanFrancisco.getAddress().setCity("San Francisco");
    var newOrleans = RestaurantStub.getRestaurantStub("c-new-orleans-id");
    newOrleans.getAddress().setCity("New Orleans");
    var unique = RestaurantStub.getRestaurantStub("unique-id");
    unique.setName("Unique Lunch");
    for (var duplicate : List.of(dallas, sanFrancisco, newOrleans)) {
      duplicate.setDedupeKey("pflugerville taco house");
    }
    unique.setDedupeKey("unique lunch");
    when(restaurantDuplicateQueries.find(null, 100)).thenReturn(
        new RestaurantDuplicateQueryRepository.Page(
            List.of("pflugerville taco house"), null,
            List.of(dallas, sanFrancisco, newOrleans)));
    when(restaurantRepository.save(eq(sanFrancisco))).thenReturn(sanFrancisco);

    var result = restaurantService.removeDuplicateNamedRestaurants();

    assertEquals(1, result.duplicateGroups());
    assertEquals(2, result.deleted());
    assertEquals(1, result.updatedSurvivors());
    assertEquals(List.of("a-san-francisco-id"), result.keptRestaurantIds());
    assertTrue(result.deletedRestaurantIds().containsAll(List.of("b-dallas-id", "c-new-orleans-id")));
    assertEquals("pflugerville taco house", sanFrancisco.getNormalizedName());
    verify(restaurantDuplicateQueries).find(null, 100);
    verify(restaurantRepository).deleteAll(eq(List.of(dallas, newOrleans)));
    verify(restaurantRepository).save(eq(sanFrancisco));
  }

  @Test
  @DisplayName("Dedupe names: does nothing when names are unique")
  public void testRemoveDuplicateNamedRestaurants_whenNoDuplicates_doesNothing() {
    var one = RestaurantStub.getRestaurantStub("one");
    one.setName("One Lunch");
    var two = RestaurantStub.getRestaurantStub("two");
    two.setName("Two Lunch");

    when(restaurantDuplicateQueries.find(null, 100)).thenReturn(
        new RestaurantDuplicateQueryRepository.Page(List.of(), null, List.of()));

    var result = restaurantService.removeDuplicateNamedRestaurants();

    assertEquals(0, result.duplicateGroups());
    assertEquals(0, result.deleted());
    assertEquals(0, result.updatedSurvivors());
    verify(restaurantDuplicateQueries).find(null, 100);
    verifyNoInteractions(restaurantRepository);
  }

  @Test
  @DisplayName("Throws InvalidRequestException when id is null")
  public void testGetRestaurantById_whenIdNull_ThrowsInvalidRequestException() {
    assertThrows(InvalidRequestException.class, () -> restaurantService.getRestaurantById(null));
    verifyNoInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Throws InvalidRequestException when id is blank")
  public void testGetRestaurantById_whenIdBlank_ThrowsInvalidRequestException() {
    assertThrows(InvalidRequestException.class, () -> restaurantService.getRestaurantById("   "));
    verifyNoInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Returns vote-enriched detail when entity is found")
  public void testGetRestaurantById_whenFound_ReturnsRestaurantDetail() throws Exception {
    var restaurant = RestaurantStub.getRestaurantStub(RestaurantStub.ID);
    var restaurantDetail = RestaurantStub.getRestaurantDetailStub(RestaurantStub.ID);


    when(restaurantRepository.findById(eq(RestaurantStub.ID))).thenReturn(Optional.of(restaurant));
    when(restaurantMapper.toRestaurantDetail(eq(restaurant))).thenReturn(restaurantDetail);

    var result = restaurantService.getRestaurantById(RestaurantStub.ID);

    assertSame(restaurantDetail, result);
    assertEquals(0, result.getUpVotes());
    assertEquals(0, result.getDownVotes());
    assertEquals(0, result.getVoteCount());

    verify(restaurantRepository).findById(eq(RestaurantStub.ID));
    verify(restaurantMapper).toRestaurantDetail(eq(restaurant));
    verifyNoMoreInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Throws ResourceNotFoundException when entity is not found")
  public void testGetRestaurantById_whenNotFound_ThrowsResourceNotFoundException() {

    when(restaurantRepository.findById(eq(RestaurantStub.ID))).thenReturn(Optional.empty());

    var ex = assertThrows(ResourceNotFoundException.class, () -> restaurantService.getRestaurantById(RestaurantStub.ID));
    assertTrue(ex.getMessage().contains(RestaurantStub.ID));

    verify(restaurantRepository).findById(eq(RestaurantStub.ID));
    verifyNoMoreInteractions(restaurantMapper, restaurantRepository);
  }

  @Test
  @DisplayName("Today picks cache hits on same date without scanning restaurants and refreshes on date rollover")
  void todaysLunchPicksCachesByDateAndSkipsFindAllWhenPickCountSatisfied() {
    var baseTime = Instant.parse("2026-06-04T17:00:00Z");
    var nextDayTime = Instant.parse("2026-06-05T17:00:00Z");
    var day1 = "2026-06-04";
    var day2 = "2026-06-05";
    var r1 = RestaurantStub.getRestaurantStub("r1");
    var r2 = RestaurantStub.getRestaurantStub("r2");
    var r3 = RestaurantStub.getRestaurantStub("r3");
    var d1 = RestaurantStub.getRestaurantDetailStub("r1");
    var d2 = RestaurantStub.getRestaurantDetailStub("r2");
    var d3 = RestaurantStub.getRestaurantDetailStub("r3");
    when(clock.instant()).thenReturn(baseTime);
    when(dailyLunchPicksRepository.findById(day1)).thenReturn(Optional.of(
        DailyLunchPicks.builder().id(day1).pickDate(day1).restaurantIds(List.of("r1", "r2", "r3")).build()));
    when(dailyLunchPicksRepository.findById(day2)).thenReturn(Optional.of(
        DailyLunchPicks.builder().id(day2).pickDate(day2).restaurantIds(List.of("r2", "r3", "r1")).build()));
    when(restaurantRepository.findAllById(List.of("r1", "r2", "r3"))).thenReturn(List.of(r1, r2, r3));
    when(restaurantRepository.findAllById(List.of("r2", "r3", "r1"))).thenReturn(List.of(r2, r3, r1));
    when(restaurantMapper.toRestaurantDetail(r1)).thenReturn(d1);
    when(restaurantMapper.toRestaurantDetail(r2)).thenReturn(d2);
    when(restaurantMapper.toRestaurantDetail(r3)).thenReturn(d3);

    var first = restaurantService.getCachedTodaysLunchPicks();
    var second = restaurantService.getCachedTodaysLunchPicks();
    assertTrue(first.cacheable());
    assertTrue(first.etag().startsWith("W/\""));
    assertEquals(first.etag(), second.etag());
    assertNotSame(first.restaurants().get(0), second.restaurants().get(0));
    verify(dailyLunchPicksRepository, times(1)).findById(day1);
    verify(restaurantRepository, never()).findAll();

    when(clock.instant()).thenReturn(nextDayTime);
    var rolled = restaurantService.getCachedTodaysLunchPicks();
    assertNotEquals(first.etag(), rolled.etag());
    verify(dailyLunchPicksRepository, times(1)).findById(day2);
  }

  @Test
  @DisplayName("Cold start today picks caches immediately on first call")
  void todaysLunchPicksColdStartPopulatesCacheOnFirstCall() {
    var now = Instant.parse("2026-06-04T17:00:00Z");
    var today = "2026-06-04";
    var r1 = RestaurantStub.getRestaurantStub("r1");
    r1.getAddress().setCity("Austin");
    r1.getAddress().setState("TX");
    var d1 = RestaurantStub.getRestaurantDetailStub("r1");
    when(clock.instant()).thenReturn(now);
    when(dailyLunchPicksRepository.findById(today)).thenReturn(Optional.empty());
    when(restaurantRepository.findAll()).thenReturn(List.of(r1));
    when(dailyLunchPicksRepository.save(any(DailyLunchPicks.class)))
        .thenAnswer(inv -> inv.getArgument(0));
    when(restaurantRepository.findAllById(List.of("r1"))).thenReturn(List.of(r1));
    when(restaurantMapper.toRestaurantDetail(r1)).thenReturn(d1);

    var first = restaurantService.getCachedTodaysLunchPicks();
    var second = restaurantService.getCachedTodaysLunchPicks();

    assertEquals(first.etag(), second.etag());
    verify(dailyLunchPicksRepository, times(1)).findById(today);
    verify(dailyLunchPicksRepository, times(1)).save(any(DailyLunchPicks.class));
  }

  @Test
  @DisplayName("Top liked clamps limits, caps cache size at 50, expires after 60s, and keeps deterministic ETags")
  void topLikedCachesWithClampingTtlAndBound() {
    var start = Instant.parse("2026-06-04T17:00:00Z");
    var r1 = RestaurantStub.getRestaurantStub("r1");
    var d1 = RestaurantStub.getRestaurantDetailStub("r1");
    when(clock.instant()).thenReturn(start);
    when(restaurantVoteQueryRepository.topLiked(anyInt()))
        .thenReturn(List.of(new RestaurantVoteSummary("r1", 3, 0, 3)));
    when(restaurantRepository.findAllById(List.of("r1"))).thenReturn(List.of(r1));
    when(restaurantMapper.toRestaurantDetail(r1)).thenReturn(d1);

    var zero = restaurantService.getCachedTopLikedRestaurants(0);
    var one = restaurantService.getCachedTopLikedRestaurants(1);
    var huge = restaurantService.getCachedTopLikedRestaurants(999);
    var fifty = restaurantService.getCachedTopLikedRestaurants(50);
    var defaultFirst = restaurantService.getCachedTopLikedRestaurants(null);
    var defaultSecond = restaurantService.getCachedTopLikedRestaurants(10);

    assertEquals(zero.etag(), one.etag());
    assertEquals(huge.etag(), fifty.etag());
    assertEquals(defaultFirst.etag(), defaultSecond.etag());
    verify(restaurantVoteQueryRepository, times(1)).topLiked(1);
    verify(restaurantVoteQueryRepository, times(1)).topLiked(50);
    verify(restaurantVoteQueryRepository, times(1)).topLiked(10);

    // Fill all 50 keys; cache remains bounded at 50 entries.
    for (int limit = 1; limit <= 50; limit++) {
      restaurantService.getCachedTopLikedRestaurants(limit);
    }
    restaurantService.getCachedTopLikedRestaurants(10);
    verify(restaurantVoteQueryRepository, times(1)).topLiked(10);

    // Advance clock past 60s TTL -> recomputes.
    when(clock.instant()).thenReturn(start.plusSeconds(61));
    restaurantService.getCachedTopLikedRestaurants(10);
    verify(restaurantVoteQueryRepository, times(2)).topLiked(10);
  }

  @Test
  @DisplayName("Defensive copies isolate caller mutations and personalized overlays from shared cache")
  void cachedPublicListsIsolatePersonalizationAndMutations() {
    var now = Instant.parse("2026-06-04T17:00:00Z");
    var today = "2026-06-04";
    var r1 = RestaurantStub.getRestaurantStub("r1");
    var d1 = RestaurantStub.getRestaurantDetailStub("r1");
    when(clock.instant()).thenReturn(now);
    when(dailyLunchPicksRepository.findById(today)).thenReturn(Optional.of(
        DailyLunchPicks.builder().id(today).pickDate(today).restaurantIds(List.of("r1", "r2", "r3")).build()));
    when(restaurantRepository.findAllById(List.of("r1", "r2", "r3"))).thenReturn(List.of(r1));
    when(restaurantMapper.toRestaurantDetail(r1)).thenReturn(d1);
    when(restaurantVoteRepository.findByRestaurantIdIn(List.of("r1"))).thenReturn(List.of(
        RestaurantVote.builder().restaurantId("r1").accountId("user-a").vote(RestaurantVoteValue.UP).build(),
        RestaurantVote.builder().restaurantId("r1").accountId("user-b").vote(RestaurantVoteValue.DOWN).build()));
    when(restaurantFavoriteRepository.findByRestaurantIdInAndAccountId(List.of("r1"), "user-a"))
        .thenReturn(List.of(RestaurantFavorite.builder().restaurantId("r1").accountId("user-a").build()));
    when(restaurantFavoriteRepository.findByRestaurantIdInAndAccountId(List.of("r1"), "user-b"))
        .thenReturn(List.of());

    // Anonymous call caches public view and caller mutation must not leak.
    when(permissionService.currentAccountIdOptional()).thenReturn(Optional.empty());
    var anonFirst = restaurantService.getCachedTodaysLunchPicks();
    assertTrue(anonFirst.cacheable());
    assertNull(anonFirst.restaurants().get(0).getMyVote());
    assertFalse(anonFirst.restaurants().get(0).getMyFavorite());
    anonFirst.restaurants().get(0).setMyFavorite(true);
    anonFirst.restaurants().get(0).setMyVote(RestaurantVoteValue.DOWN);

    // User A gets UP + favorite=true, non-cacheable.
    when(permissionService.currentAccountIdOptional()).thenReturn(Optional.of("user-a"));
    var userA = restaurantService.getCachedTodaysLunchPicks();
    assertFalse(userA.cacheable());
    assertNull(userA.etag());
    assertEquals(RestaurantVoteValue.UP, userA.restaurants().get(0).getMyVote());
    assertTrue(userA.restaurants().get(0).getMyFavorite());

    // User B gets DOWN + favorite=false, non-cacheable.
    when(permissionService.currentAccountIdOptional()).thenReturn(Optional.of("user-b"));
    var userB = restaurantService.getCachedTodaysLunchPicks();
    assertFalse(userB.cacheable());
    assertNull(userB.etag());
    assertEquals(RestaurantVoteValue.DOWN, userB.restaurants().get(0).getMyVote());
    assertFalse(userB.restaurants().get(0).getMyFavorite());

    // Anonymous again still gets clean unpersonalized view with zero extra pick DB reads.
    when(permissionService.currentAccountIdOptional()).thenReturn(Optional.empty());
    var anonSecond = restaurantService.getCachedTodaysLunchPicks();
    assertTrue(anonSecond.cacheable());
    assertNull(anonSecond.restaurants().get(0).getMyVote());
    assertFalse(anonSecond.restaurants().get(0).getMyFavorite());
    verify(dailyLunchPicksRepository, times(1)).findById(today);
  }

  @Test
  @DisplayName("Vote and partial import failure invalidate both public read caches")
  void writesAndPartialLoopFailuresInvalidatePublicReadCaches() throws Exception {
    var now = Instant.parse("2026-06-04T17:00:00Z");
    var today = "2026-06-04";
    var r1 = RestaurantStub.getRestaurantStub("r1");
    var r2 = RestaurantStub.getRestaurantStub("r2");
    r1.getAddress().setCity("Austin");
    r1.getAddress().setState("TX");
    r1.getAddress().setCountry("US");
    r1.getAddress().setLatitude(30.2672);
    r1.getAddress().setLongitude(-97.7431);
    r2.getAddress().setCity("Austin");
    r2.getAddress().setState("TX");
    r2.getAddress().setCountry("US");
    r2.getAddress().setLatitude(30.2672);
    r2.getAddress().setLongitude(-97.7431);
    r2.setName("Second Spot");
    var d1 = RestaurantStub.getRestaurantDetailStub("r1");

    when(clock.instant()).thenReturn(now);
    when(dailyLunchPicksRepository.findById(today)).thenReturn(Optional.of(
        DailyLunchPicks.builder().id(today).pickDate(today).restaurantIds(List.of("r1", "r2", "r3")).build()));
    when(restaurantRepository.findAllById(List.of("r1", "r2", "r3"))).thenReturn(List.of(r1));
    when(restaurantRepository.findAllById(List.of("r1"))).thenReturn(List.of(r1));
    when(restaurantMapper.toRestaurantDetail(r1)).thenReturn(d1);
    when(restaurantVoteQueryRepository.topLiked(10))
        .thenReturn(List.of(new RestaurantVoteSummary("r1", 1, 0, 1)));
    when(restaurantRepository.findById("r1")).thenReturn(Optional.of(r1));
    when(restaurantVoteRepository.findByRestaurantIdAndAccountId("r1", "user-a"))
        .thenReturn(Optional.empty());
    when(restaurantRepository.save(any(Restaurant.class))).thenAnswer(inv -> inv.getArgument(0));

    // Warm both caches.
    restaurantService.getCachedTodaysLunchPicks();
    restaurantService.getCachedTopLikedRestaurants(10);
    verify(dailyLunchPicksRepository, times(1)).findById(today);
    verify(restaurantVoteQueryRepository, times(1)).topLiked(10);

    // Vote invalidates both caches.
    when(permissionService.currentAccountId()).thenReturn("user-a");
    restaurantService.voteRestaurant("r1", new RestaurantVoteRequest("UP"));
    when(permissionService.currentAccountIdOptional()).thenReturn(Optional.empty());
    restaurantService.getCachedTodaysLunchPicks();
    restaurantService.getCachedTopLikedRestaurants(10);
    verify(dailyLunchPicksRepository, times(2)).findById(today);
    verify(restaurantVoteQueryRepository, times(2)).topLiked(10);

    // Partial import loop failure still invalidates both caches via finally.
    r1.setCuisine("tacos");
    var importedNew = RestaurantStub.getRestaurantStub("r1");
    importedNew.setName("Updated Spot");
    importedNew.getAddress().setCity("Austin");
    importedNew.getAddress().setState("TX");
    importedNew.getAddress().setCountry("US");
    importedNew.getAddress().setLatitude(30.2672);
    importedNew.getAddress().setLongitude(-97.7431);
    var snapshot = new RestaurantImportSnapshot(
        "checksum",
        List.of(importedNew, r2),
        new RestaurantImportPreviewCounts(2, 0, 2, 0, 0, 0),
        List.of());
    var guardCalls = new AtomicInteger();
    RestaurantImportLeaseGuard failingOnSecond = () -> {
      if (guardCalls.incrementAndGet() >= 2) {
        throw new LeaseOwnershipLostException("wfl-import");
      }
    };
    lenient().when(restaurantRepository.findByNormalizedName(any())).thenReturn(Optional.empty());
    lenient().when(restaurantRepository.findAll()).thenReturn(List.of());
    assertThrows(
        LeaseOwnershipLostException.class,
        () -> restaurantService.applyPreparedImport(snapshot, failingOnSecond));

    restaurantService.getCachedTodaysLunchPicks();
    restaurantService.getCachedTopLikedRestaurants(10);
    verify(dailyLunchPicksRepository, times(3)).findById(today);
    verify(restaurantVoteQueryRepository, times(3)).topLiked(10);
  }

  @Test
  void reportsTodayAndTopLikedCacheStatsAcrossMissHitRolloverTtlAndInvalidation() throws Exception {
    var baseTime = Instant.parse("2026-09-20T15:00:00Z");
    var currentInstant = new AtomicReference<>(baseTime);
    when(clock.instant()).thenAnswer(inv -> currentInstant.get());
    when(permissionService.currentAccountIdOptional()).thenReturn(Optional.empty());
    when(permissionService.currentAccountId()).thenReturn("user-a");

    var r1 = RestaurantStub.getRestaurantStub("r1");
    r1.setName("Alpha");
    r1.getAddress().setCity("Austin");
    r1.getAddress().setState("TX");
    r1.getAddress().setCountry("US");
    var today = LocalDate.ofInstant(baseTime, ZoneId.of("America/Chicago")).toString();
    var tomorrow = LocalDate.ofInstant(baseTime.plus(Duration.ofDays(1)), ZoneId.of("America/Chicago")).toString();
    when(dailyLunchPicksRepository.findById(today)).thenReturn(Optional.of(
        DailyLunchPicks.builder().id(today).pickDate(today).restaurantIds(List.of("r1")).build()));
    when(dailyLunchPicksRepository.findById(tomorrow)).thenReturn(Optional.of(
        DailyLunchPicks.builder().id(tomorrow).pickDate(tomorrow).restaurantIds(List.of("r1")).build()));
    when(restaurantRepository.findAllById(List.of("r1"))).thenReturn(List.of(r1));
    when(restaurantRepository.findAll()).thenReturn(List.of(r1));
    when(restaurantRepository.findById("r1")).thenReturn(Optional.of(r1));
    when(restaurantVoteQueryRepository.topLiked(10))
        .thenReturn(List.of(new RestaurantVoteSummary("r1", 1, 0, 1)));
    when(restaurantVoteRepository.findByRestaurantIdAndAccountId("r1", "user-a"))
        .thenReturn(Optional.empty());
    lenient().when(wflProperties.getRestaurantOfTheDay()).thenReturn(new WflProperties.RestaurantOfTheDay());
    lenient().when(restaurantMapper.toRestaurantDetail(any(Restaurant.class)))
        .thenAnswer(inv -> RestaurantStub.getRestaurantDetailStub(((Restaurant) inv.getArgument(0)).getId()));

    // Initial state reports both caches empty.
    var initial = restaurantService.cacheStats();
    assertThat(initial).extracting("name").containsExactly("wflToday", "wflTopLiked");
    assertEquals(0, restaurantService.getTodayPicksCacheStats().entries());
    assertEquals(0, restaurantService.getTopLikedCacheStats().entries());

    // Miss then hit for both caches.
    restaurantService.getCachedTodaysLunchPicks();
    restaurantService.getCachedTodaysLunchPicks();
    restaurantService.getCachedTopLikedRestaurants(10);
    restaurantService.getCachedTopLikedRestaurants(10);

    var todayAfterHit = restaurantService.getTodayPicksCacheStats();
    assertEquals(1, todayAfterHit.entries());
    assertEquals(1L, todayAfterHit.hits());
    assertEquals(1L, todayAfterHit.misses());
    assertEquals(50.0, todayAfterHit.hitRatePercent());
    assertEquals(baseTime, todayAfterHit.lastRefreshedAt());

    var topLikedAfterHit = restaurantService.getTopLikedCacheStats();
    assertEquals(1, topLikedAfterHit.entries());
    assertEquals(1L, topLikedAfterHit.hits());
    assertEquals(1L, topLikedAfterHit.misses());
    assertEquals(50.0, topLikedAfterHit.hitRatePercent());
    assertEquals(baseTime, topLikedAfterHit.lastRefreshedAt());

    // TTL expiry on topLiked triggers a miss while today stays cached.
    var afterTtl = baseTime.plus(Duration.ofSeconds(61));
    currentInstant.set(afterTtl);
    restaurantService.getCachedTopLikedRestaurants(10);
    assertEquals(2L, restaurantService.getTopLikedCacheStats().misses());
    assertEquals(afterTtl, restaurantService.getTopLikedCacheStats().lastRefreshedAt());

    // Date rollover on today triggers a miss.
    var nextDay = baseTime.plus(Duration.ofDays(1));
    currentInstant.set(nextDay);
    restaurantService.getCachedTodaysLunchPicks();
    assertEquals(2L, restaurantService.getTodayPicksCacheStats().misses());
    assertEquals(nextDay, restaurantService.getTodayPicksCacheStats().lastRefreshedAt());

    // Mutation bumps generation and clears entries on both caches.
    restaurantService.voteRestaurant("r1", new RestaurantVoteRequest("UP"));
    assertEquals(0, restaurantService.getTodayPicksCacheStats().entries());
    assertEquals(1L, restaurantService.getTodayPicksCacheStats().generation());
    assertEquals(0, restaurantService.getTopLikedCacheStats().entries());
    assertEquals(1L, restaurantService.getTopLikedCacheStats().generation());
  }

  private void stubCoordinateCandidates(List<Restaurant> restaurants) {
    when(restaurantRepository.findByCoordinateBounds(
        anyDouble(),
        anyDouble(),
        anyDouble(),
        anyDouble()))
        .thenReturn(restaurants);
  }

  private ZipCoordinateDetail zipCoordinate(String zipCode, double latitude, double longitude) {
    return ZipCoordinateDetail.builder()
        .zipCode(zipCode)
        .latitude(latitude)
        .longitude(longitude)
        .source("Census Gazetteer ZCTA")
        .sourceYear(2025)
        .build();
  }

  private Restaurant nearbyRestaurant(String id, String name, double latitude, double longitude) {
    var restaurant = RestaurantStub.getRestaurantStub(id);
    restaurant.setName(name);
    restaurant.getAddress().setLatitude(latitude);
    restaurant.getAddress().setLongitude(longitude);
    return restaurant;
  }
}
