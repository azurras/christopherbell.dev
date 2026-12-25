package dev.christopherbell.account;

import static org.hamcrest.Matchers.allOf;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import dev.christopherbell.account.deletion.AccountDeletionResult;
import dev.christopherbell.account.deletion.AccountDeletionStatus;
import dev.christopherbell.account.model.AccountLoginRequest;
import dev.christopherbell.account.model.AccountPasswordResetConfirmRequest;
import dev.christopherbell.account.model.AccountPasswordResetRequest;
import dev.christopherbell.account.model.AccountPermission;
import dev.christopherbell.account.model.AccountStatus;
import dev.christopherbell.account.model.Role;
import dev.christopherbell.account.model.dto.AccountCreateRequest;
import dev.christopherbell.account.model.dto.AccountDetail;
import dev.christopherbell.account.model.dto.AccountProfile;
import dev.christopherbell.account.model.dto.AccountProfileUpdateRequest;
import dev.christopherbell.account.model.dto.AccountUpdateRequest;
import dev.christopherbell.account.model.dto.AccountUsernameSuggestion;
import dev.christopherbell.account.model.dto.FederationConsentStatus;
import dev.christopherbell.account.model.dto.MusicPermissionUpdate;
import dev.christopherbell.account.model.dto.SharedFolderPermissionUpdate;
import dev.christopherbell.configuration.security.BrowserAuthenticationCookies;
import dev.christopherbell.configuration.security.BrowserSecurityProperties;
import dev.christopherbell.configuration.security.ControllerSliceSecurityTestConfig;
import dev.christopherbell.configuration.security.browser.BrowserSessionService;
import dev.christopherbell.libs.api.APIVersion;
import dev.christopherbell.libs.api.controller.ControllerExceptionHandler;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceExistsException;
import java.time.Instant;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.test.TestUtil;
import dev.christopherbell.permission.PermissionService;
import dev.christopherbell.sharedfolder.audit.SharedFolderAuditRecorder;
import dev.christopherbell.sharedfolder.web.SharedFolderNoStoreFilter;
import jakarta.servlet.http.Cookie;
import java.net.URI;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.servlet.mvc.method.annotation.ExceptionHandlerExceptionResolver;

@WebMvcTest(AccountController.class)
@Import({
    ControllerExceptionHandler.class,
    BrowserAuthenticationCookies.class,
    ControllerSliceSecurityTestConfig.class,
    SharedFolderNoStoreFilter.class,
    AccountControllerTest.MethodSecurityTestConfig.class
})
public class AccountControllerTest {
  @Autowired private MockMvc mockMvc;
  @MockitoBean(name = "permissionService") private PermissionService permissionService;
  @MockitoBean private AccountService accountService;
  @MockitoBean private AdminAccountQueryService adminAccountQueryService;
  @MockitoBean private BrowserSecurityProperties browserSecurityProperties;
  @MockitoBean private BrowserSessionService browserSessions;
  @MockitoBean private SharedFolderAuditRecorder sharedFolderAudit;

  @BeforeEach
  void allowMethodSecuredControllerCalls() {
    when(permissionService.hasAuthority(anyString())).thenReturn(true);
    when(browserSecurityProperties.publicBaseUrl())
        .thenReturn(URI.create("http://localhost"));
  }

  @Test
  @DisplayName("Admin account list returns validated page metadata")
  @WithMockUser(authorities = {"ADMIN"})
  void getAdminAccounts_returnsPagedResult() throws Exception {
    var detail = AccountDetail.builder().id("account-1").username("alpha").build();
    var page = new AdminAccountPage(
        List.of(detail), 1, 20, 21L, 2, "username", "ASC");
    var query = AdminAccountQuery.from(1, 20, "username", "asc", "ACTIVE", "USER", "alpha");
    when(adminAccountQueryService.getAccounts(eq(query))).thenReturn(page);

    mockMvc.perform(get("/api/accounts/2026-07-26/admin")
            .param("page", "1")
            .param("size", "20")
            .param("sort", "username")
            .param("direction", "asc")
            .param("status", "ACTIVE")
            .param("role", "USER")
            .param("text", "alpha")
            .accept(MediaType.APPLICATION_JSON))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.items[0].username").value("alpha"))
        .andExpect(jsonPath("$.payload.page").value(1))
        .andExpect(jsonPath("$.payload.totalElements").value(21))
        .andExpect(jsonPath("$.payload.sort").value("username"))
        .andExpect(jsonPath("$.payload.direction").value("ASC"));

    verify(adminAccountQueryService).getAccounts(eq(query));
  }

  @Test
  @DisplayName("Shared folder permissions: ADMIN can grant read and write")
  @WithMockUser(authorities = {"ADMIN"})
  public void updateSharedFolderPermissions_whenAdmin_ReturnsUpdatedDetail() throws Exception {
    var request = new SharedFolderPermissionUpdate(true, true);
    var detail = AccountDetail.builder()
        .id("acc-42")
        .permissions(Set.of(
            AccountPermission.SHARED_FOLDER_READ,
            AccountPermission.SHARED_FOLDER_WRITE))
        .build();
    when(accountService.updateSharedFolderPermissions(eq("acc-42"), eq(request))).thenReturn(detail);

    mockMvc
        .perform(patch("/api/accounts/2026-07-17/{accountId}/shared-folder-permissions", "acc-42")
            .with(csrf())
            .content("{\"read\":true,\"write\":true}")
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.permissions").value(
            containsInAnyOrder(
                "SHARED_FOLDER_READ",
                "SHARED_FOLDER_WRITE")));

    verify(accountService).updateSharedFolderPermissions(eq("acc-42"), eq(request));
  }

  @Test
  @DisplayName("Music permissions: ADMIN can grant read and write")
  @WithMockUser(authorities = {"ADMIN"})
  void updateMusicPermissionsWhenAdminReturnsUpdatedDetail() throws Exception {
    var request = new MusicPermissionUpdate(true, true);
    var detail = AccountDetail.builder()
        .id("acc-42")
        .permissions(Set.of(
            AccountPermission.MUSIC_READ,
            AccountPermission.MUSIC_WRITE))
        .build();
    when(accountService.updateMusicPermissions(eq("acc-42"), eq(request))).thenReturn(detail);

    mockMvc
        .perform(patch("/api/accounts/2026-07-28/{accountId}/music-permissions", "acc-42")
            .with(csrf())
            .content("{\"read\":true,\"write\":true}")
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.permissions").value(
            containsInAnyOrder("MUSIC_READ", "MUSIC_WRITE")));

    verify(accountService).updateMusicPermissions(eq("acc-42"), eq(request));
  }

  @Test
  @DisplayName("Shared folder permissions: non-admin is forbidden")
  @WithMockUser(authorities = {"USER"})
  public void updateSharedFolderPermissions_whenNonAdmin_ReturnsForbidden() throws Exception {
    when(accountService.updateSharedFolderPermissions(
        eq("acc-42"), eq(new SharedFolderPermissionUpdate(true, true))))
        .thenThrow(new AccessDeniedException("fresh denial"));

    mockMvc
        .perform(patch("/api/accounts/2026-07-17/{accountId}/shared-folder-permissions", "acc-42")
            .with(csrf())
            .content("{\"read\":true,\"write\":true}")
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isForbidden());

    verify(accountService).updateSharedFolderPermissions(
        eq("acc-42"), eq(new SharedFolderPermissionUpdate(true, true)));
  }

  @Test
  @DisplayName("Shared folder permissions: missing capability field returns 400")
  @WithMockUser(authorities = {"ADMIN"})
  public void updateSharedFolderPermissions_whenFieldMissing_ReturnsBadRequest() throws Exception {
    var request = new SharedFolderPermissionUpdate(null, true);
    when(accountService.updateSharedFolderPermissions(eq("acc-42"), eq(request)))
        .thenThrow(new InvalidRequestException("Shared-folder permissions are required."));
    mockMvc
        .perform(patch("/api/accounts/2026-07-17/{accountId}/shared-folder-permissions", "acc-42")
            .with(csrf())
            .content("{\"write\":true}")
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isBadRequest());

    verify(accountService).updateSharedFolderPermissions(eq("acc-42"), eq(request));
  }

  @Test
  @DisplayName("Shared folder permissions: malformed JSON rejection is audited before service entry")
  @WithMockUser(authorities = {"ADMIN"})
  void malformedSharedFolderPermissionBodyIsAudited() throws Exception {
    mockMvc.perform(patch("/api/accounts" + APIVersion.V20260717
            + "/acc-42/shared-folder-permissions")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"read\":"))
        .andExpect(status().isBadRequest());

    verify(sharedFolderAudit).recordRejectedOnce(
        "PERMISSION_CHANGE", "account-permissions", "invalid_request");
    verifyNoInteractions(accountService);
  }

  @Test
  @DisplayName("Shared folder permissions: ADMIN can revoke read and write")
  @WithMockUser(authorities = {"ADMIN"})
  public void updateSharedFolderPermissions_whenRevoked_ReturnsEmptyPermissions() throws Exception {
    var request = new SharedFolderPermissionUpdate(false, false);
    when(accountService.updateSharedFolderPermissions(eq("acc-42"), eq(request)))
        .thenReturn(AccountDetail.builder().id("acc-42").permissions(Set.of()).build());

    mockMvc
        .perform(patch("/api/accounts/2026-07-17/{accountId}/shared-folder-permissions", "acc-42")
            .with(csrf())
            .content("{\"read\":false,\"write\":false}")
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.permissions").isEmpty());

    verify(accountService).updateSharedFolderPermissions(eq("acc-42"), eq(request));
  }

  @Test
  @DisplayName("Create account returns 201 with the canonical account resource location")
  @WithMockUser
  public void createAccount_whenValid_returnsCreatedLocation() throws Exception {
    var request = """
        {
          "firstName": "Chris",
          "lastName": "Bell",
          "email": "chris@example.com",
          "password": "long-enough",
          "username": "chris"
        }
        """;
    var requestObject = AccountCreateRequest.builder()
        .firstName("Chris")
        .lastName("Bell")
        .email("chris@example.com")
        .password("long-enough")
        .username("chris")
        .build();
    when(accountService.createAccount(eq(requestObject)))
        .thenReturn(AccountDetail.builder().id("acc-42").username("chris").build());

    mockMvc
        .perform(post("/api/accounts" + APIVersion.V20241215 + "/create")
            .with(csrf())
            .content(request)
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isCreated())
        .andExpect(header().string(
            HttpHeaders.LOCATION,
            "/api/accounts" + APIVersion.V20250903 + "/acc-42"))
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.id").value("acc-42"));

    verify(accountService).createAccount(eq(requestObject));
  }

  @Test
  @DisplayName("Create account: invalid email returns 400 before service")
  @WithMockUser
  public void testCreateAccount_whenInvalidEmail_Returns400() throws Exception {
    var request = """
        {
          "firstName": "Chris",
          "lastName": "Bell",
          "email": "not-an-email",
          "password": "long-enough",
          "username": "chris"
        }
        """;

    mockMvc
        .perform(
            post("/api/accounts" + APIVersion.V20241215 + "/create")
                .with(csrf())
                .content(request)
                .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.success").value(false));

    verifyNoInteractions(accountService);
  }

  @Test
  @DisplayName("Should update an account when caller has ADMIN role.")
  @WithMockUser(authorities = {"ADMIN"})
  public void testUpdateAccount() throws Exception {
    var request = TestUtil.readJsonAsString("/request/account-update-request.json");
    var requestObject = TestUtil.readJsonAsObject("/request/account-update-request.json", AccountUpdateRequest.class);

    var detail = AccountDetail.builder()
        .id(requestObject.id())
        .email(requestObject.email())
        .firstName(requestObject.firstName())
        .lastName(requestObject.lastName())
        .username(requestObject.username())
        .role(Role.ADMIN)
        .status(AccountStatus.ACTIVE)
        .build();

    when(accountService.updateAccount(eq(requestObject))).thenReturn(detail);

    mockMvc
        .perform(
            put("/api/accounts" + APIVersion.V20250914)
                .with(csrf())
                .content(request)
                .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isOk())
        .andExpect(content().contentType(MediaType.APPLICATION_JSON))
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload").isNotEmpty())
        .andExpect(jsonPath("$.payload.id").value(requestObject.id()))
        .andExpect(jsonPath("$.payload.username").value(requestObject.username()))
        .andExpect(jsonPath("$.payload.email").value(requestObject.email()))
        .andExpect(jsonPath("$.payload.firstName").value(requestObject.firstName()))
        .andExpect(jsonPath("$.payload.lastName").value(requestObject.lastName()));

    verify(accountService).updateAccount(eq(requestObject));
  }

  @Test
  @DisplayName("testUpdateAccount_whenNotAuthorized_Returns401")
  public void testUpdateAccount_whenNotAuthorized_Returns401() throws Exception {
    var request = TestUtil.readJsonAsString("/request/account-update-request.json");

    mockMvc
        .perform(
            put("/api/accounts" + APIVersion.V20250914)
                .with(csrf())
                .content(request)
                .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isUnauthorized());

    verifyNoInteractions(accountService);
  }

  @Test
  @DisplayName("testUpdateAccount_whenInvalidRequest_Returns400")
  @WithMockUser(authorities = {"ADMIN"})
  public void testUpdateAccount_whenInvalidRequest_Returns400() throws Exception {
    var request = TestUtil.readJsonAsString("/request/account-update-request.json");
    var requestObject = TestUtil.readJsonAsObject("/request/account-update-request.json", AccountUpdateRequest.class);

    when(accountService.updateAccount(eq(requestObject)))
        .thenThrow(new InvalidRequestException("Account id cannot be null or blank."));

    mockMvc
        .perform(
            put("/api/accounts" + APIVersion.V20250914)
                .with(csrf())
                .content(request)
                .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isBadRequest());

    verify(accountService).updateAccount(eq(requestObject));
  }

  @Test
  @DisplayName("testUpdateAccount_whenNotFound_Returns404")
  @WithMockUser(authorities = {"ADMIN"})
  public void testUpdateAccount_whenNotFound_Returns404() throws Exception {
    var request = TestUtil.readJsonAsString("/request/account-update-request.json");
    var requestObject = TestUtil.readJsonAsObject("/request/account-update-request.json", AccountUpdateRequest.class);

    when(accountService.updateAccount(eq(requestObject)))
        .thenThrow(new ResourceNotFoundException("Account not found"));

    mockMvc
        .perform(
            put("/api/accounts" + APIVersion.V20250914)
                .with(csrf())
                .content(request)
                .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isNotFound());

    verify(accountService).updateAccount(eq(requestObject));
  }

  @Test
  @DisplayName("testUpdateAccount_whenWrongContentType_Returns415")
  @WithMockUser(authorities = {"ADMIN"})
  public void testUpdateAccount_whenWrongContentType_Returns415() throws Exception {
    var request = TestUtil.readJsonAsString("/request/account-update-request.json");

    mockMvc
        .perform(
            put("/api/accounts" + APIVersion.V20250914)
                .with(csrf())
                .content(request)
                .contentType(MediaType.TEXT_PLAIN))
        .andExpect(status().isUnsupportedMediaType());

    verifyNoInteractions(accountService);
  }

  @Test
  @DisplayName("testUpdateAccount_whenAcceptHeaderUnsupported_Returns406")
  @WithMockUser(authorities = {"ADMIN"})
  public void testUpdateAccount_whenAcceptHeaderUnsupported_Returns406() throws Exception {
    var request = TestUtil.readJsonAsString("/request/account-update-request.json");

    mockMvc
        .perform(
            put("/api/accounts" + APIVersion.V20250914)
                .with(csrf())
                .content(request)
                .contentType(MediaType.APPLICATION_JSON)
                .accept(MediaType.TEXT_PLAIN))
        .andExpect(status().isNotAcceptable());

    verifyNoInteractions(accountService);
  }

  @Test
  @DisplayName("testUpdateAccount_whenConflict_Returns409")
  @WithMockUser(authorities = {"ADMIN"})
  public void testUpdateAccount_whenConflict_Returns409() throws Exception {
    var request = TestUtil.readJsonAsString("/request/account-update-request.json");
    var requestObject = TestUtil.readJsonAsObject("/request/account-update-request.json", AccountUpdateRequest.class);

    when(accountService.updateAccount(eq(requestObject)))
        .thenThrow(new ResourceExistsException("Email already exists"));

    mockMvc
        .perform(
            put("/api/accounts" + APIVersion.V20250914)
                .with(csrf())
                .content(request)
                .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isConflict());

    verify(accountService).updateAccount(eq(requestObject));
  }

  @Test
  @DisplayName("Legacy delete account returns the deleted account detail")
  @WithMockUser(authorities = {"ADMIN"})
  public void legacyDeleteAccount_whenAuthorized_preservesResponseShape() throws Exception {
    var detail = AccountDetail.builder()
        .id("to-del")
        .email("user@example.com")
        .username("departing-user")
        .build();
    var deletion = new AccountDeletionResult(
        "deleted:abcdef012345", AccountDeletionStatus.COMPLETE, 6);
    when(accountService.getAccountById(eq("to-del"))).thenReturn(detail);
    when(accountService.deleteAccount(eq("to-del"))).thenReturn(deletion);

    mockMvc
        .perform(
            delete("/api/accounts" + APIVersion.V20250903 + "/{id}", "to-del")
                .with(csrf()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.id").value("to-del"))
        .andExpect(jsonPath("$.payload.username").value("departing-user"))
        .andExpect(jsonPath("$.payload.pseudonym").doesNotExist());

    verify(accountService).getAccountById(eq("to-del"));
    verify(accountService).deleteAccount(eq("to-del"));
  }

  @Test
  @DisplayName("Versioned delete account returns resumable deletion result")
  @WithMockUser(authorities = {"ADMIN"})
  public void versionedDeleteAccount_whenAuthorized_returnsDeletionResult() throws Exception {
    var deletion = new AccountDeletionResult(
        "deleted:abcdef012345", AccountDeletionStatus.COMPLETE, 6);
    when(accountService.deleteAccount(eq("to-del"))).thenReturn(deletion);

    mockMvc
        .perform(
            delete("/api/accounts" + APIVersion.V20260726 + "/{id}", "to-del")
                .with(csrf()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.pseudonym").value("deleted:abcdef012345"))
        .andExpect(jsonPath("$.payload.status").value("COMPLETE"))
        .andExpect(jsonPath("$.payload.completedSteps").value(6));

    verify(accountService).deleteAccount(eq("to-del"));
  }

  @Test
  @DisplayName("testGetAccountByEmail_whenAuthorized_Returns200")
  @WithMockUser(authorities = {"ADMIN"})
  public void testGetAccountByEmail_whenAuthorized_Returns200() throws Exception {
    var detail = AccountDetail.builder().id("acc-1").email("user@example.com").build();
    when(accountService.getAccountByEmail(eq("user@example.com"))).thenReturn(detail);

    mockMvc
        .perform(
            get("/api/accounts" + APIVersion.V20241215 + "/email/{email}", "user@example.com")
                .accept(MediaType.APPLICATION_JSON))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.email").value("user@example.com"));

    verify(accountService).getAccountByEmail(eq("user@example.com"));
  }

  @Test
  @DisplayName("testGetMyAccount_whenUserAuthorized_Returns200")
  @WithMockUser(authorities = {"USER"})
  public void testGetMyAccount_whenUserAuthorized_Returns200() throws Exception {
    var detail = AccountDetail.builder().id("me").email("me@example.com").build();
    when(accountService.getSelfAccount()).thenReturn(detail);

    mockMvc
        .perform(
            get("/api/accounts" + APIVersion.V20250903 + "/me")
                .accept(MediaType.APPLICATION_JSON))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.id").value("me"));
  }

  @Test
  @DisplayName("Federation consent: authenticated user can explicitly enable their account")
  @WithMockUser(authorities = {"USER"})
  void updateFederationConsentWhenAuthenticatedReturnsAuthoritativeState() throws Exception {
    var detail = AccountDetail.builder()
        .id("account-123")
        .federationEnabled(true)
        .build();
    when(permissionService.getSelfId()).thenReturn("account-123");
    when(accountService.setFederationEnabled("account-123", true)).thenReturn(detail);

    mockMvc.perform(patch("/api/accounts/2026-07-28/self/federation")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"enabled\":true}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.id").value("account-123"))
        .andExpect(jsonPath("$.payload.federationEnabled").value(true));

    verify(accountService).setFederationEnabled("account-123", true);
  }

  @Test
  @DisplayName("Federation consent: missing choice is rejected instead of interpreted as false")
  @WithMockUser(authorities = {"USER"})
  void updateFederationConsentWithoutChoiceReturnsBadRequest() throws Exception {
    mockMvc.perform(patch("/api/accounts/2026-07-28/self/federation")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("{}"))
        .andExpect(status().isBadRequest());
  }

  @Test
  @DisplayName("Federation consent: authenticated user gets authoritative state and availability")
  @WithMockUser(authorities = {"USER"})
  void getFederationConsentWhenAuthenticatedReturnsStatus() throws Exception {
    when(permissionService.getSelfId()).thenReturn("account-123");
    when(accountService.getFederationConsent("account-123"))
        .thenReturn(new FederationConsentStatus(true, true));

    mockMvc.perform(get("/api/accounts/2026-07-28/self/federation"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.enabled").value(true))
        .andExpect(jsonPath("$.payload.enrollmentAvailable").value(true));
  }

  @Test
  @DisplayName("Public profile: returns safe profile metadata")
  @WithMockUser
  public void testGetPublicProfile_Returns200() throws Exception {
    var profile = AccountProfile.builder()
        .id("acc-1")
        .username("chris")
        .bio("Builder")
        .location("Austin, TX")
        .website("https://example.com")
        .joinedOn(Instant.parse("2026-03-14T18:30:00.000Z"))
        .followerCount(2)
        .followingCount(3)
        .postCount(4)
        .replyCount(5)
        .followedByMe(false)
        .self(false)
        .build();
    when(accountService.getPublicProfile(eq("chris"))).thenReturn(profile);

    mockMvc
        .perform(get("/api/accounts" + APIVersion.V20250914 + "/profile/{username}", "chris")
            .accept(MediaType.APPLICATION_JSON))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.username").value("chris"))
        .andExpect(jsonPath("$.payload.bio").value("Builder"))
        .andExpect(jsonPath("$.payload.location").value("Austin, TX"))
        .andExpect(jsonPath("$.payload.website").value("https://example.com"))
        .andExpect(jsonPath("$.payload.joinedOn").value("2026-03-14T18:30:00.000Z"))
        .andExpect(jsonPath("$.payload.firstName").doesNotExist())
        .andExpect(jsonPath("$.payload.lastName").doesNotExist())
        .andExpect(jsonPath("$.payload.followerCount").value(2))
        .andExpect(jsonPath("$.payload.followingCount").value(3))
        .andExpect(jsonPath("$.payload.postCount").value(4))
        .andExpect(jsonPath("$.payload.replyCount").value(5))
        .andExpect(jsonPath("$.payload.totalLikesReceived").doesNotExist());

    verify(accountService).getPublicProfile(eq("chris"));
  }

  @Test
  @DisplayName("Self profile update: USER -> 200 with no-store header")
  @WithMockUser(authorities = {"USER"})
  void testUpdateSelfProfile_whenUser_Returns200WithNoStore() throws Exception {
    var request = new AccountProfileUpdateRequest("Builder", "Austin, TX", "https://example.com");
    when(accountService.updateSelfProfile(eq(request)))
        .thenReturn(AccountDetail.builder()
            .id("acc-1")
            .username("chris")
            .bio("Builder")
            .location("Austin, TX")
            .website("https://example.com")
            .build());

    mockMvc
        .perform(patch("/api/accounts" + APIVersion.V20260729 + "/self/profile")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("""
                {"bio":"Builder","location":"Austin, TX","website":"https://example.com"}
                """))
        .andExpect(status().isOk())
        .andExpect(header().string("Cache-Control", containsString("no-store")))
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.bio").value("Builder"))
        .andExpect(jsonPath("$.payload.location").value("Austin, TX"))
        .andExpect(jsonPath("$.payload.website").value("https://example.com"));

    verify(accountService).updateSelfProfile(eq(request));
  }

  @Test
  @DisplayName("Self profile update: anonymous -> 401")
  void testUpdateSelfProfile_whenAnonymous_Returns401() throws Exception {
    mockMvc
        .perform(patch("/api/accounts" + APIVersion.V20260729 + "/self/profile")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("""
                {"bio":"Builder","location":"Austin, TX","website":"https://example.com"}
                """))
        .andExpect(status().isUnauthorized());

    verifyNoInteractions(accountService);
  }

  @Test
  @DisplayName("Username search: USER -> returns public-safe suggestions")
  @WithMockUser(authorities = {"USER"})
  public void testSearchAccountsByUsername_whenUser_ReturnsSuggestions() throws Exception {
    when(accountService.searchUsernameSuggestions(eq("ali"), eq(5)))
        .thenReturn(List.of(new AccountUsernameSuggestion("alice")));

    mockMvc
        .perform(get("/api/accounts" + APIVersion.V20250914 + "/search")
            .queryParam("username", "ali")
            .queryParam("limit", "5")
            .accept(MediaType.APPLICATION_JSON))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload[0].username").value("alice"))
        .andExpect(jsonPath("$.payload[0].email").doesNotExist());

    verify(accountService).searchUsernameSuggestions(eq("ali"), eq(5));
  }

  @Test
  @DisplayName("Username search: anonymous -> 401")
  public void testSearchAccountsByUsername_whenAnonymous_Returns401() throws Exception {
    mockMvc
        .perform(get("/api/accounts" + APIVersion.V20250914 + "/search")
            .queryParam("username", "ali")
            .accept(MediaType.APPLICATION_JSON))
        .andExpect(status().isUnauthorized());

    verifyNoInteractions(accountService);
  }

  @Test
  @DisplayName("Follow account: USER -> 200 updated profile")
  @WithMockUser(authorities = {"USER"})
  public void testFollowAccount_whenUser_Returns200() throws Exception {
    var profile = AccountProfile.builder()
        .id("acc-2")
        .username("target")
        .followedByMe(true)
        .followerCount(1)
        .build();
    when(accountService.followAccount(eq("target"))).thenReturn(profile);

    mockMvc
        .perform(post("/api/accounts" + APIVersion.V20250914 + "/profile/{username}/follow", "target")
            .with(csrf())
            .accept(MediaType.APPLICATION_JSON))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.followedByMe").value(true));

    verify(accountService).followAccount(eq("target"));
  }

  @Test
  @DisplayName("Unfollow account: USER -> 200 updated profile")
  @WithMockUser(authorities = {"USER"})
  public void testUnfollowAccount_whenUser_Returns200() throws Exception {
    var profile = AccountProfile.builder()
        .id("acc-2")
        .username("target")
        .followedByMe(false)
        .followerCount(0)
        .build();
    when(accountService.unfollowAccount(eq("target"))).thenReturn(profile);

    mockMvc
        .perform(delete("/api/accounts" + APIVersion.V20250914 + "/profile/{username}/follow", "target")
            .with(csrf())
            .accept(MediaType.APPLICATION_JSON))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload.followedByMe").value(false));

    verify(accountService).unfollowAccount(eq("target"));
  }

  @Test
  @DisplayName("Login returns HttpOnly browser cookie without exposing the JWT")
  @WithMockUser
  public void testLoginAccount_whenValid_Returns200WithToken() throws Exception {
    when(accountService.loginAccount(eq(new AccountLoginRequest("user@example.com", "pass"))))
        .thenReturn("jwt-token");
    when(browserSessions.create("jwt-token")).thenReturn("opaque-session-token");

    var json = "{\"email\":\"user@example.com\",\"password\":\"pass\"}";

    mockMvc
        .perform(
            post("/api/accounts" + APIVersion.V20241215 + "/login")
                .with(csrf())
                .header("X-CBELL-Browser-Session", "cookie")
                .content(json)
                .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload").doesNotExist())
        .andExpect(header().string(HttpHeaders.SET_COOKIE, allOf(
            containsString("CBELL_AUTH=opaque-session-token"),
            containsString("HttpOnly"),
            containsString("SameSite=Lax"))));
  }

  @Test
  @DisplayName("API login preserves JWT response without setting browser cookies")
  @WithMockUser
  void loginAccount_whenBrowserModeAbsent_returnsBearerTokenPayload() throws Exception {
    when(accountService.loginAccount(eq(new AccountLoginRequest(
        "api@example.com", "password")))).thenReturn("api-jwt-token");

    mockMvc.perform(post("/api/accounts" + APIVersion.V20241215 + "/login")
            .content("{\"email\":\"api@example.com\",\"password\":\"password\"}")
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload").value("api-jwt-token"))
        .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
  }

  @Test
  @DisplayName("Login rejects an unacceptable Accept header with a safe JSON error envelope")
  void loginAccount_whenAcceptIsXml_returnsSafeJsonErrorWithoutResolverThrowable() throws Exception {
    when(accountService.loginAccount(eq(new AccountLoginRequest(
        "api@example.com", "password")))).thenReturn("api-jwt-token");
    var logger = (Logger) LoggerFactory.getLogger(ExceptionHandlerExceptionResolver.class);
    Level originalLevel = logger.getLevel();
    var appender = new ListAppender<ILoggingEvent>();
    appender.start();
    logger.setLevel(Level.TRACE);
    logger.addAppender(appender);
    try {
      mockMvc.perform(post("/api/accounts" + APIVersion.V20241215 + "/login")
              .content("{\"email\":\"api@example.com\",\"password\":\"password\"}")
              .contentType(MediaType.APPLICATION_JSON_VALUE)
              .accept(MediaType.APPLICATION_XML))
          .andExpect(status().isNotAcceptable())
          .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
          .andExpect(jsonPath("$.success").value(false))
          .andExpect(jsonPath("$.messages[0].code").value("REQUEST_ERROR"))
          .andExpect(jsonPath("$.messages[0].description")
              .value("The requested response format is not available."));

      assertFalse(appender.list.stream().anyMatch(event ->
          event.getLevel().isGreaterOrEqual(Level.WARN) && event.getThrowableProxy() != null));
    } finally {
      logger.detachAppender(appender);
      logger.setLevel(originalLevel);
      appender.stop();
    }
  }

  @Test
  @DisplayName("Browser login requires CSRF before authenticating")
  void loginAccount_whenBrowserModeOmitsCsrf_returnsForbiddenWithoutServiceCall() throws Exception {
    mockMvc.perform(post("/api/accounts" + APIVersion.V20241215 + "/login")
            .header("X-CBELL-Browser-Session", "cookie")
            .content("{\"email\":\"browser@example.com\",\"password\":\"password\"}")
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isUnauthorized());

    verifyNoInteractions(accountService);
  }

  @Test
  @DisplayName("Logout clears the browser authentication cookie")
  @WithMockUser
  void logoutAccount_clearsBrowserAuthenticationCookie() throws Exception {
    mockMvc.perform(post("/api/accounts" + APIVersion.V20241215 + "/logout")
            .cookie(new Cookie("CBELL_AUTH", "session-id.secret"))
            .with(csrf()))
        .andExpect(status().isOk())
        .andExpect(header().string(HttpHeaders.SET_COOKIE, allOf(
            containsString("CBELL_AUTH="),
            containsString("Max-Age=0"))));
    verify(browserSessions).revoke("session-id.secret");
  }

  @Test
  @DisplayName("Malformed login payload is rejected before account authentication")
  @WithMockUser
  void loginAccount_whenPayloadMalformed_returnsBadRequestWithoutServiceCall() throws Exception {
    mockMvc.perform(post("/api/accounts" + APIVersion.V20241215 + "/login")
            .with(csrf())
            .content("{\"email\":\"not-an-email\",\"password\":\"\"}")
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isBadRequest());

    verifyNoInteractions(accountService);
  }

  @Test
  @DisplayName("Password reset request returns generic success")
  @WithMockUser
  public void testRequestPasswordReset_ReturnsGenericSuccess() throws Exception {
    var json = "{\"email\":\"user@example.com\"}";

    mockMvc
        .perform(
            post("/api/accounts" + APIVersion.V20241215 + "/password-reset/request")
                .with(csrf())
                .header("X-Forwarded-Proto", "https")
                .header("X-Forwarded-Host", "attacker.example")
                .content(json)
                .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload").value("If an account exists for that email, a password reset link has been sent."));

    verify(accountService).requestPasswordReset(
        eq(new AccountPasswordResetRequest("user@example.com")),
        eq("http://localhost"));
  }

  @Test
  @DisplayName("Malformed reset request is rejected before account lookup")
  @WithMockUser
  void requestPasswordReset_whenEmailMalformed_returnsBadRequestWithoutServiceCall()
      throws Exception {
    mockMvc.perform(post("/api/accounts" + APIVersion.V20241215 + "/password-reset/request")
            .with(csrf())
            .content("{\"email\":\"not-an-email\"}")
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isBadRequest());

    verifyNoInteractions(accountService);
  }

  @Test
  @DisplayName("Password reset confirm returns success")
  @WithMockUser
  public void testResetPassword_ReturnsSuccess() throws Exception {
    var json = "{\"token\":\"reset-token\",\"password\":\"new-password\"}";
    var request = new AccountPasswordResetConfirmRequest("reset-token", "new-password");

    mockMvc
        .perform(
            post("/api/accounts" + APIVersion.V20241215 + "/password-reset/confirm")
                .with(csrf())
                .content(json)
                .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.success").value(true))
        .andExpect(jsonPath("$.payload").value("Your password has been reset."));

    verify(accountService).resetPassword(eq(request));
  }

  @Test
  @DisplayName("Malformed reset confirmation is rejected before password mutation")
  @WithMockUser
  void resetPassword_whenPayloadMalformed_returnsBadRequestWithoutServiceCall()
      throws Exception {
    mockMvc.perform(post("/api/accounts" + APIVersion.V20241215 + "/password-reset/confirm")
            .with(csrf())
            .content("{\"token\":\"\",\"password\":\"short\"}")
            .contentType(MediaType.APPLICATION_JSON_VALUE))
        .andExpect(status().isBadRequest());

    verifyNoInteractions(accountService);
  }

  @TestConfiguration
  @EnableMethodSecurity
  static class MethodSecurityTestConfig {}
}
