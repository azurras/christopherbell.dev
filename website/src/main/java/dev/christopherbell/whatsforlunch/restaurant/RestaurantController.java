package dev.christopherbell.whatsforlunch.restaurant;

import dev.christopherbell.libs.api.APIVersion;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceExistsException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.api.model.Response;
import dev.christopherbell.permission.PermissionService;
import dev.christopherbell.whatsforlunch.restaurant.importing.RestaurantDataFreshness;
import dev.christopherbell.whatsforlunch.restaurant.importing.RestaurantImportApplyRequest;
import dev.christopherbell.whatsforlunch.restaurant.importing.RestaurantImportPreviewResponse;
import dev.christopherbell.whatsforlunch.restaurant.importing.RestaurantImportRunDetail;
import dev.christopherbell.whatsforlunch.restaurant.importing.RestaurantImportWorkflowService;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantCreateRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantDedupeApplyRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantDedupePreview;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantDedupeResult;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantDetail;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantFavoriteRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantImportState;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantInventoryPage;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantUpdateRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantVoteRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.RestaurantVoteSetRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.WhatsForLunchPreferenceDetail;
import dev.christopherbell.whatsforlunch.restaurant.model.WhatsForLunchPreferenceRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.WhatsForLunchSessionCreateRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.WhatsForLunchSessionDetail;
import dev.christopherbell.whatsforlunch.restaurant.model.WhatsForLunchSessionRestaurantsRequest;
import dev.christopherbell.whatsforlunch.restaurant.model.WhatsForLunchSessionVoteRequest;
import dev.christopherbell.whatsforlunch.restaurant.session.WhatsForLunchSessionService;
import jakarta.validation.Valid;
import java.io.IOException;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST controller for restaurant management under {@code /api/whatsforlunch/restaurant}.
 */
@RequiredArgsConstructor
@RequestMapping("/api/whatsforlunch/restaurant")
@RestController
public class RestaurantController {
  private static final String PUBLIC_CACHE_CONTROL =
      "public, max-age=60, stale-while-revalidate=300";
  private static final String PUBLIC_VARY = "Authorization, Cookie";

  private final PermissionService permissionService;
  private final RestaurantService restaurantService;
  private final RestaurantImportWorkflowService restaurantImportWorkflowService;
  private final WhatsForLunchSessionService whatsForLunchSessionService;

  /**
   * Creates a new restaurant.
   *
   * @param request create request payload
   * @return HTTP 201 with the created restaurant
   */
  @PostMapping(
      value = APIVersion.V20250912,
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<RestaurantDetail>> createRestaurant(
      @Valid @RequestBody RestaurantCreateRequest request
  ) throws InvalidRequestException, ResourceExistsException {
    var response = restaurantService.createRestaurant(request);
    return new ResponseEntity<>(
        Response.<RestaurantDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.CREATED);
  }

  /**
   * Deletes an existing restaurant.
   *
   * @param id the restaurant ID to delete
   * @return HTTP 200 with the deleted restaurant
   */
  @DeleteMapping(
      value = APIVersion.V20250913 + "/{id}",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<RestaurantDetail>> deleteRestaurantById(
      @PathVariable String id
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = restaurantService.deleteRestaurantById(id);
    return new ResponseEntity<>(
        Response.<RestaurantDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Retrieves a restaurant by ID.
   *
   * @param id the restaurant ID
   * @return HTTP 200 with the matching restaurant
   */
  @GetMapping(value = APIVersion.V20250912 + "/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<RestaurantDetail>> getRestaurantById(
      @PathVariable String id
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = restaurantService.getRestaurantById(id);
    return new ResponseEntity<>(
        Response.<RestaurantDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Lists all restaurants.
   *
   * @return HTTP 200 with all restaurants
   */
  @GetMapping(value = APIVersion.V20250912, produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<List<RestaurantDetail>>> getRestaurants() {
    var response = restaurantService.getRestaurants();
    return new ResponseEntity<>(
        Response.<List<RestaurantDetail>>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /** Returns one bounded searchable admin inventory page. */
  @GetMapping(value = APIVersion.V20260729 + "/inventory", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<RestaurantInventoryPage>> getRestaurantInventory(
      @RequestParam(required = false) String name,
      @RequestParam(required = false) String city,
      @RequestParam(required = false) String state,
      @RequestParam(required = false) String cursor,
      @RequestParam(defaultValue = "25") int size
  ) {
    var response = restaurantService.getRestaurantInventory(name, city, state, cursor, size);
    return ResponseEntity.ok(Response.<RestaurantInventoryPage>builder()
        .payload(response)
        .success(true)
        .build());
  }

  /**
   * Gets today's public lunch picks.
   *
   * <p>Anonymous callers receive public cache headers, {@code Vary: Authorization, Cookie}, and a
   * weak {@code ETag}. Authenticated callers ignore {@code If-None-Match} and receive
   * {@code Cache-Control: no-store}.</p>
   *
   * @return HTTP 200 (or 304 for matching anonymous ETag) with up to three metro picks
   */
  @GetMapping(value = APIVersion.V20260517 + "/today", produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<Response<List<RestaurantDetail>>> getTodaysLunchPicks(
      @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch
  ) {
    return buildPublicOrPrivateListResponse(
        restaurantService.getCachedTodaysLunchPicks(), ifNoneMatch);
  }

  /**
   * Gets fresh public lunch picks near a user's browser-provided location.
   *
   * @param latitude user latitude
   * @param longitude user longitude
   * @return HTTP 200 with up to three nearby restaurant picks
   */
  @GetMapping(value = APIVersion.V20260517 + "/nearby", produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<Response<List<RestaurantDetail>>> getNearbyLunchPicks(
      @RequestParam double latitude,
      @RequestParam double longitude,
      @RequestParam(value = "radiusMiles", required = false) Integer radiusMiles,
      @RequestParam(value = "cuisine", required = false) List<String> cuisines,
      @RequestParam(value = "useSavedPreferences", required = false, defaultValue = "true")
      boolean useSavedPreferences
  ) throws InvalidRequestException {
    var response = restaurantService.getNearbyLunchPicks(
        latitude,
        longitude,
        radiusMiles,
        cuisines,
        useSavedPreferences);
    return new ResponseEntity<>(
        Response.<List<RestaurantDetail>>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Gets fresh public lunch picks near a user-provided ZIP code.
   *
   * @param zipCode user ZIP code
   * @return HTTP 200 with up to three nearby restaurant picks
   */
  @GetMapping(value = APIVersion.V20260517 + "/nearby/zip/{zipCode}", produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<Response<List<RestaurantDetail>>> getNearbyLunchPicksByZipCode(
      @PathVariable String zipCode,
      @RequestParam(value = "radiusMiles", required = false) Integer radiusMiles,
      @RequestParam(value = "cuisine", required = false) List<String> cuisines,
      @RequestParam(value = "useSavedPreferences", required = false, defaultValue = "true")
      boolean useSavedPreferences
  ) throws InvalidRequestException {
    var response = restaurantService.getNearbyLunchPicksByZipCode(
        zipCode,
        radiusMiles,
        cuisines,
        useSavedPreferences);
    return new ResponseEntity<>(
        Response.<List<RestaurantDetail>>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Retrieves a public restaurant profile by ID.
   *
   * @param id the restaurant ID
   * @return HTTP 200 with the matching restaurant
   */
  @GetMapping(value = APIVersion.V20260517 + "/profile/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<Response<RestaurantDetail>> getPublicRestaurantById(
      @PathVariable String id
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = restaurantService.getRestaurantById(id);
    return new ResponseEntity<>(
        Response.<RestaurantDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Lists top-liked public WFL restaurants.
   *
   * <p>Anonymous callers receive public cache headers, {@code Vary: Authorization, Cookie}, and a
   * weak {@code ETag}. Authenticated callers ignore {@code If-None-Match} and receive
   * {@code Cache-Control: no-store}.</p>
   *
   * @param limit maximum number of restaurants to return
   * @return HTTP 200 (or 304 for matching anonymous ETag) with restaurants sorted by approval
   */
  @GetMapping(value = APIVersion.V20260517 + "/top-liked", produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<Response<List<RestaurantDetail>>> getTopLikedRestaurants(
      @RequestParam(required = false) Integer limit,
      @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch
  ) {
    return buildPublicOrPrivateListResponse(
        restaurantService.getCachedTopLikedRestaurants(limit), ifNoneMatch);
  }

  private static ResponseEntity<Response<List<RestaurantDetail>>> buildPublicOrPrivateListResponse(
      RestaurantService.CachedRestaurantList result,
      String ifNoneMatch
  ) {
    if (!result.cacheable()) {
      return ResponseEntity.ok()
          .header(HttpHeaders.CACHE_CONTROL, "no-store")
          .body(Response.<List<RestaurantDetail>>builder()
              .payload(result.restaurants())
              .success(true)
              .build());
    }
    if (matchesIfNoneMatch(ifNoneMatch, result.etag())) {
      return ResponseEntity.status(HttpStatus.NOT_MODIFIED)
          .header(HttpHeaders.CACHE_CONTROL, PUBLIC_CACHE_CONTROL)
          .header(HttpHeaders.VARY, PUBLIC_VARY)
          .eTag(result.etag())
          .build();
    }
    return ResponseEntity.ok()
        .header(HttpHeaders.CACHE_CONTROL, PUBLIC_CACHE_CONTROL)
        .header(HttpHeaders.VARY, PUBLIC_VARY)
        .eTag(result.etag())
        .body(Response.<List<RestaurantDetail>>builder()
            .payload(result.restaurants())
            .success(true)
            .build());
  }

  private static boolean matchesIfNoneMatch(String ifNoneMatchHeader, String currentEtag) {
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

  private static String stripWeakPrefix(String entityTag) {
    if (entityTag.startsWith("W/")) {
      return entityTag.substring(2).strip();
    }
    return entityTag;
  }

  /**
   * Gets saved WFL filters for a signed-in user or defaults for anonymous visitors.
   *
   * @return HTTP 200 with saved or default cuisine filters
  */
  @GetMapping(value = APIVersion.V20260517 + "/preferences", produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<Response<WhatsForLunchPreferenceDetail>> getMyPreferences() {
    var response = restaurantService.getPreferencesForCurrentViewer();
    return new ResponseEntity<>(
        Response.<WhatsForLunchPreferenceDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Saves the signed-in user's WFL filters.
   *
   * @param request selected cuisine filters
   * @return HTTP 200 with the saved filters
   */
  @PutMapping(
      value = APIVersion.V20260517 + "/preferences",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<WhatsForLunchPreferenceDetail>> updateMyPreferences(
      @Valid @RequestBody WhatsForLunchPreferenceRequest request
  ) throws InvalidRequestException {
    var response = restaurantService.updateMyPreferences(request);
    return new ResponseEntity<>(
        Response.<WhatsForLunchPreferenceDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Sets the signed-in user's binary vote for a restaurant.
   *
   * @param id restaurant id
   * @param request vote payload
   * @return HTTP 200 with the restaurant's updated public vote totals
   */
  @PutMapping(
      value = APIVersion.V20260517 + "/{id}/vote",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<RestaurantDetail>> voteRestaurant(
      @PathVariable String id,
      @RequestBody RestaurantVoteRequest request
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = restaurantService.voteRestaurant(id, request);
    return new ResponseEntity<>(
        Response.<RestaurantDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Sets the signed-in user's binary vote without putting provider ids in the path.
   *
   * @param request restaurant id and vote payload
   * @return HTTP 200 with the restaurant's updated public vote totals
   */
  @PutMapping(
      value = APIVersion.V20260517 + "/vote",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<RestaurantDetail>> voteRestaurant(
      @RequestBody RestaurantVoteSetRequest request
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = restaurantService.voteRestaurant(
        request == null ? null : request.restaurantId(),
        new RestaurantVoteRequest(request == null ? null : request.vote()));
    return new ResponseEntity<>(
        Response.<RestaurantDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Lists the signed-in user's favorite restaurants.
   *
   * @return HTTP 200 with favorite restaurants
   */
  @GetMapping(value = APIVersion.V20260517 + "/favorites", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<List<RestaurantDetail>>> getMyFavoriteRestaurants() {
    var response = restaurantService.getMyFavoriteRestaurants();
    return new ResponseEntity<>(
        Response.<List<RestaurantDetail>>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Favorites a restaurant for the signed-in user.
   *
   * @param request restaurant id payload
   * @return HTTP 200 with the updated restaurant detail
   */
  @PutMapping(
      value = APIVersion.V20260517 + "/favorite",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<RestaurantDetail>> favoriteRestaurant(
      @Valid @RequestBody RestaurantFavoriteRequest request
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = restaurantService.favoriteRestaurant(request);
    return new ResponseEntity<>(
        Response.<RestaurantDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Removes a restaurant favorite for the signed-in user.
   *
   * @param request restaurant id payload
   * @return HTTP 200 with the updated restaurant detail
   */
  @DeleteMapping(
      value = APIVersion.V20260517 + "/favorite",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<RestaurantDetail>> unfavoriteRestaurant(
      @Valid @RequestBody RestaurantFavoriteRequest request
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = restaurantService.unfavoriteRestaurant(request);
    return new ResponseEntity<>(
        Response.<RestaurantDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Creates a shared WFL voting session from the current three restaurant picks.
   *
   * @param request session restaurant ids and invited usernames
   * @return HTTP 201 with the created session
   */
  @PostMapping(
      value = APIVersion.V20260517 + "/sessions",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<WhatsForLunchSessionDetail>> createSession(
      @Valid @RequestBody WhatsForLunchSessionCreateRequest request
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = whatsForLunchSessionService.createSession(request);
    return new ResponseEntity<>(
        Response.<WhatsForLunchSessionDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.CREATED);
  }

  /**
   * Lists recent shared WFL sessions for the signed-in user.
   *
   * @param limit maximum number of sessions to return
   * @return HTTP 200 with recent sessions
  */
  @GetMapping(value = APIVersion.V20260517 + "/sessions", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<List<WhatsForLunchSessionDetail>>> getMySessions(
      @RequestParam(value = "limit", required = false, defaultValue = "10") int limit
  ) throws ResourceNotFoundException {
    var response = whatsForLunchSessionService.getMySessions(limit);
    return new ResponseEntity<>(
        Response.<List<WhatsForLunchSessionDetail>>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Gets a shared WFL session when the caller is a participant.
   *
   * @param sessionId session id
   * @return HTTP 200 with the session
  */
  @GetMapping(value = APIVersion.V20260517 + "/sessions/{sessionId}", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<WhatsForLunchSessionDetail>> getSession(
      @PathVariable String sessionId
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = whatsForLunchSessionService.getSession(sessionId);
    return new ResponseEntity<>(
        Response.<WhatsForLunchSessionDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Joins a shared WFL session from a link.
   *
   * @param sessionId session id
   * @return HTTP 200 with the joined session
  */
  @PostMapping(value = APIVersion.V20260517 + "/sessions/{sessionId}/join", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<WhatsForLunchSessionDetail>> joinSession(
      @PathVariable String sessionId
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = whatsForLunchSessionService.joinSession(sessionId);
    return new ResponseEntity<>(
        Response.<WhatsForLunchSessionDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Casts or updates the caller's vote in a shared WFL session.
   *
   * @param sessionId session id
   * @param request selected restaurant id
   * @return HTTP 200 with the updated session
   */
  @PutMapping(
      value = APIVersion.V20260517 + "/sessions/{sessionId}/vote",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<WhatsForLunchSessionDetail>> voteInSession(
      @PathVariable String sessionId,
      @Valid @RequestBody WhatsForLunchSessionVoteRequest request
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = whatsForLunchSessionService.vote(sessionId, request);
    return new ResponseEntity<>(
        Response.<WhatsForLunchSessionDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Replaces the restaurants in a shared WFL session.
   *
   * @param sessionId session id
   * @param request selected restaurant ids
   * @return HTTP 200 with the updated session
   */
  @PutMapping(
      value = APIVersion.V20260517 + "/sessions/{sessionId}/restaurants",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("isAuthenticated()")
  public ResponseEntity<Response<WhatsForLunchSessionDetail>> updateSessionRestaurants(
      @PathVariable String sessionId,
      @Valid @RequestBody WhatsForLunchSessionRestaurantsRequest request
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = whatsForLunchSessionService.updateRestaurants(sessionId, request);
    return new ResponseEntity<>(
        Response.<WhatsForLunchSessionDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Deletes a restaurant from today's lunch picks and replaces it when possible.
   *
   * @param id the restaurant ID to delete
   * @return HTTP 200 with today's updated lunch picks
   */
  @DeleteMapping(value = APIVersion.V20260517 + "/today/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<List<RestaurantDetail>>> deleteRestaurantFromTodaysLunchPicks(
      @PathVariable String id
  ) throws InvalidRequestException, ResourceNotFoundException {
    var response = restaurantService.deleteRestaurantFromTodaysLunchPicks(id);
    return new ResponseEntity<>(
        Response.<List<RestaurantDetail>>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /**
   * Previews an OpenStreetMap import of the configured metros without changing any restaurant.
   *
   * @return HTTP 200 with the preview token, checksum and change counts
   */
  @PostMapping(
      value = APIVersion.V20260726 + "/import/openstreetmap/preview",
      produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<RestaurantImportPreviewResponse>> previewOpenStreetMapRestaurants()
      throws IOException, InterruptedException, InvalidRequestException {
    var response = restaurantImportWorkflowService.previewOpenStreetMapImport();
    return new ResponseEntity<>(
        Response.<RestaurantImportPreviewResponse>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /** Applies a reviewed OpenStreetMap import preview. */
  @PostMapping(
      value = APIVersion.V20260726 + "/import/openstreetmap/apply",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<RestaurantImportRunDetail>> applyOpenStreetMapRestaurants(
      @Valid @RequestBody RestaurantImportApplyRequest request
  ) throws IOException, InterruptedException, InvalidRequestException {
    var response = restaurantImportWorkflowService.applyOpenStreetMapImport(
        request == null ? null : request.token());
    return ResponseEntity.ok(Response.<RestaurantImportRunDetail>builder()
        .payload(response)
        .success(true)
        .build());
  }

  /** Returns durable status for the most recent OpenStreetMap import attempt. */
  @GetMapping(
      value = APIVersion.V20260726 + "/import/openstreetmap/status",
      produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<RestaurantImportState>> getOpenStreetMapImportStatus() {
    // An import that has never run is reported as a null payload in the JSON contract.
    var response = restaurantImportWorkflowService.getStatus().orElse(null);
    return ResponseEntity.ok(Response.<RestaurantImportState>builder()
        .payload(response)
        .success(true)
        .build());
  }

  /** Returns public restaurant source freshness and configured city coverage. */
  @GetMapping(value = APIVersion.V20260726 + "/freshness", produces = MediaType.APPLICATION_JSON_VALUE)
  public ResponseEntity<Response<RestaurantDataFreshness>> getRestaurantDataFreshness() {
    return ResponseEntity.ok(Response.<RestaurantDataFreshness>builder()
        .payload(restaurantImportWorkflowService.getPublicFreshness())
        .success(true)
        .build());
  }

  /**
   * Removes duplicate restaurant names, keeping one stable survivor per group.
   *
   * @return HTTP 200 with cleanup counts
   */
  @GetMapping(value = APIVersion.V20260726 + "/dedupe-names/preview", produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<RestaurantDedupePreview>> previewDuplicateNamedRestaurants(
      @RequestParam(required = false) String cursor,
      @RequestParam(defaultValue = "25") int size
  ) {
    var response = cursor == null && size == 25
        ? restaurantService.previewDuplicateNamedRestaurants()
        : restaurantService.previewDuplicateNamedRestaurants(cursor, size);
    return new ResponseEntity<>(
        Response.<RestaurantDedupePreview>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.OK);
  }

  /** Applies exact duplicate groups that still match a reviewed preview. */
  @PostMapping(
      value = APIVersion.V20260726 + "/dedupe-names/apply",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE)
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<RestaurantDedupeResult>> applyDuplicateNamedRestaurants(
      @Valid @RequestBody RestaurantDedupeApplyRequest request
  ) {
    var response = restaurantService.applyDuplicateNamedRestaurants(request);
    return ResponseEntity.ok(Response.<RestaurantDedupeResult>builder()
        .payload(response)
        .success(true)
        .build());
  }

  /**
   * Updates an existing restaurant.
   *
   * @return HTTP 202 with the updated restaurant
   */
  @PutMapping(
      value = APIVersion.V20250913,
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE
  )
  @PreAuthorize("@permissionService.hasAuthority('ADMIN')")
  public ResponseEntity<Response<RestaurantDetail>> updateRestaurantById(
      @Valid @RequestBody RestaurantUpdateRequest request
  ) throws InvalidRequestException, ResourceExistsException, ResourceNotFoundException {
    var response = restaurantService.updateRestaurant(request);
    return new ResponseEntity<>(
        Response.<RestaurantDetail>builder()
            .payload(response)
            .success(true)
            .build(), HttpStatus.ACCEPTED);
  }
}
