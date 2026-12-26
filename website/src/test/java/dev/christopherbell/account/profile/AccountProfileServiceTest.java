package dev.christopherbell.account.profile;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.account.AccountMapper;
import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.follow.AccountFollowStore;
import dev.christopherbell.account.model.Account;
import dev.christopherbell.account.model.AccountStatus;
import dev.christopherbell.account.model.dto.AccountDetail;
import dev.christopherbell.account.model.dto.AccountProfileUpdateRequest;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.permission.PermissionService;
import dev.christopherbell.post.PostRepository;
import java.time.Instant;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.mockito.MockedStatic;

class AccountProfileServiceTest {
  private final AccountRepository accounts = mock(AccountRepository.class);
  private final AccountMapper mapper = mock(AccountMapper.class);
  private final PostRepository posts = mock(PostRepository.class);
  private final AccountFollowStore follows = mock(AccountFollowStore.class);
  private final AccountProfileService service =
      new AccountProfileService(accounts, mapper, posts, follows);

  @Test
  void updateSelfProfileNormalizesAndSavesFields() throws Exception {
    var existing = Account.builder().id("acc-1").username("chris").build();
    when(accounts.findById("acc-1")).thenReturn(Optional.of(existing));
    when(accounts.save(existing)).thenReturn(existing);
    when(mapper.toAccount(existing)).thenReturn(AccountDetail.builder()
        .id("acc-1")
        .bio("Hello\nworld")
        .location("Austin, TX")
        .website("https://example.com/about")
        .build());

    try (MockedStatic<PermissionService> perms = mockStatic(PermissionService.class)) {
      perms.when(PermissionService::getSelf).thenReturn("acc-1");
      var result = service.updateSelfProfile(new AccountProfileUpdateRequest(
          "  Hello\r\nworld\u0007  ",
          "  Austin,   TX\t",
          "  https://example.com/about  "));

      assertEquals("Hello\nworld", existing.getBio());
      assertEquals("Austin, TX", existing.getLocation());
      assertEquals("https://example.com/about", existing.getWebsite());
      assertEquals("https://example.com/about", result.getWebsite());
      verify(accounts).save(existing);
    }
  }

  @Test
  void updateSelfProfileClearsBlankOrNullValues() throws Exception {
    var existing = Account.builder()
        .id("acc-1")
        .bio("Old")
        .location("Old place")
        .website("https://example.com")
        .build();
    when(accounts.findById("acc-1")).thenReturn(Optional.of(existing));
    when(accounts.save(existing)).thenReturn(existing);
    when(mapper.toAccount(existing)).thenReturn(AccountDetail.builder().id("acc-1").build());

    try (MockedStatic<PermissionService> perms = mockStatic(PermissionService.class)) {
      perms.when(PermissionService::getSelf).thenReturn("acc-1");
      service.updateSelfProfile(new AccountProfileUpdateRequest("   ", null, ""));

      assertNull(existing.getBio());
      assertNull(existing.getLocation());
      assertNull(existing.getWebsite());
    }
  }

  @Test
  void updateSelfProfileRejectsTooLongBioLocationAndUnsafeWebsite() {
    assertThrows(InvalidRequestException.class, () ->
        service.updateSelfProfile(new AccountProfileUpdateRequest("a".repeat(281), null, null)));
    assertThrows(InvalidRequestException.class, () ->
        service.updateSelfProfile(new AccountProfileUpdateRequest(null, "b".repeat(61), null)));
    assertThrows(InvalidRequestException.class, () ->
        service.updateSelfProfile(new AccountProfileUpdateRequest(null, null, "javascript:alert(1)")));
    assertThrows(InvalidRequestException.class, () ->
        service.updateSelfProfile(new AccountProfileUpdateRequest(null, null, "data:text/html,hi")));
    assertThrows(InvalidRequestException.class, () ->
        service.updateSelfProfile(new AccountProfileUpdateRequest(
            null, null, "https://user:pass@example.com")));
    assertThrows(InvalidRequestException.class, () ->
        service.updateSelfProfile(new AccountProfileUpdateRequest(
            null, null, "https://example.com/" + "x".repeat(200))));
    assertThrows(InvalidRequestException.class, () ->
        service.updateSelfProfile(new AccountProfileUpdateRequest(
            null, null, "https://example.com/" + "é".repeat(40))));
  }

  @Test
  void getPublicProfileIncludesBioLocationWebsiteAndJoinedOn() throws Exception {
    var joined = Instant.parse("2026-03-14T18:30:00.000Z");
    var account = Account.builder()
        .id("acc-1")
        .username("chris")
        .status(AccountStatus.ACTIVE)
        .bio("Builder")
        .location("Austin")
        .website("https://example.com")
        .createdOn(joined)
        .build();
    when(accounts.findByUsernameAndStatus("chris", AccountStatus.ACTIVE))
        .thenReturn(Optional.of(account));
    when(follows.countFollowers("acc-1")).thenReturn(2L);
    when(follows.countFollowing("acc-1")).thenReturn(3L);
    when(posts.countByAccountIdAndParentIdIsNull("acc-1")).thenReturn(4L);
    when(posts.countByAccountIdAndParentIdIsNotNull("acc-1")).thenReturn(5L);

    var profile = service.getPublicProfile("chris");

    assertEquals("Builder", profile.bio());
    assertEquals("Austin", profile.location());
    assertEquals("https://example.com", profile.website());
    assertEquals(joined, profile.joinedOn());
    verify(accounts).findByUsernameAndStatus("chris", AccountStatus.ACTIVE);
  }
}
