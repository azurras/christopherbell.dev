package dev.christopherbell.account.profile;

import dev.christopherbell.account.AccountMapper;
import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.follow.AccountFollowStore;
import dev.christopherbell.account.model.Account;
import dev.christopherbell.account.model.AccountStatus;
import dev.christopherbell.account.model.dto.AccountDetail;
import dev.christopherbell.account.model.dto.AccountProfile;
import dev.christopherbell.account.model.dto.AccountProfileUpdateRequest;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.libs.security.UsernameSanitizer;
import dev.christopherbell.permission.PermissionService;
import dev.christopherbell.post.PostRepository;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Optional;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

/**
 * Builds public and self account profiles while keeping private fields out of public responses.
 */
@RequiredArgsConstructor
@Service
public class AccountProfileService {
  private static final int MAX_BIO_CODE_POINTS = 280;
  private static final int MAX_LOCATION_CODE_POINTS = 60;
  private static final int MAX_WEBSITE_LENGTH = 200;
  private static final Pattern WHITESPACE = Pattern.compile("\\s+", Pattern.UNICODE_CHARACTER_CLASS);

  private final AccountRepository accountRepository;
  private final AccountMapper accountMapper;
  private final PostRepository postRepository;
  private final AccountFollowStore follows;

  /**
   * Returns public profile metadata for a username.
   */
  public AccountProfile getPublicProfile(String username) throws ResourceNotFoundException {
    var account = findBySanitizedUsername(username);
    return getOptionalSelfAccount()
        .map(viewer -> toPublicProfile(account, viewer))
        .orElseGet(() -> profile(account, false, false));
  }

  /**
   * Returns the authenticated account detail payload.
   */
  public AccountDetail getSelfAccount() throws ResourceNotFoundException {
    return accountMapper.toAccount(getSelfEntity());
  }

  /** Replaces the authenticated member's public bio, location, and website metadata. */
  public AccountDetail updateSelfProfile(AccountProfileUpdateRequest request)
      throws InvalidRequestException, ResourceNotFoundException {
    var payload = request == null ? new AccountProfileUpdateRequest(null, null, null) : request;
    var bio = normalizeBio(payload.bio());
    var location = normalizeLocation(payload.location());
    var website = normalizeWebsite(payload.website());
    var account = getSelfEntity();
    account.setBio(bio);
    account.setLocation(location);
    account.setWebsite(website);
    return accountMapper.toAccount(accountRepository.save(account));
  }

  public Account findBySanitizedUsername(String username) throws ResourceNotFoundException {
    var sanitizedUsername = UsernameSanitizer.sanitize(username);
    return accountRepository
        .findByUsernameAndStatus(sanitizedUsername, AccountStatus.ACTIVE)
        .orElseThrow(
            () -> new ResourceNotFoundException(
                String.format("Account with username %s not found.", sanitizedUsername)));
  }

  public Account getSelfEntity() throws ResourceNotFoundException {
    var selfId = PermissionService.getSelf();
    return accountRepository
        .findById(selfId)
        .orElseThrow(
            () -> new ResourceNotFoundException(
                String.format("Account with id %s not found.", selfId)));
  }

  /** Public profile metadata for {@code account} as seen by the signed-in {@code viewer}. */
  public AccountProfile toPublicProfile(Account account, Account viewer) {
    return profile(
        account,
        follows.exists(viewer.getId(), account.getId()),
        viewer.getId().equals(account.getId()));
  }

  private AccountProfile profile(Account account, boolean followedByMe, boolean isSelf) {
    var following = follows.countFollowing(account.getId());
    var followerCount = follows.countFollowers(account.getId());
    return AccountProfile.builder()
        .id(account.getId())
        .username(account.getUsername())
        .status(account.getStatus())
        .bio(account.getBio())
        .location(account.getLocation())
        .website(account.getWebsite())
        .joinedOn(account.getCreatedOn())
        .followerCount(followerCount)
        .followingCount(following)
        .postCount(postRepository.countByAccountIdAndParentIdIsNull(account.getId()))
        .replyCount(postRepository.countByAccountIdAndParentIdIsNotNull(account.getId()))
        .followedByMe(followedByMe)
        .self(isSelf)
        .build();
  }

  private static String normalizeBio(String raw) throws InvalidRequestException {
    if (raw == null) {
      return null;
    }
    var cleaned = new StringBuilder(raw.length());
    raw.replace("\r\n", "\n").replace('\r', '\n').codePoints().forEach(codePoint -> {
      if (codePoint == '\n' || !Character.isISOControl(codePoint)) {
        cleaned.appendCodePoint(codePoint);
      }
    });
    var value = cleaned.toString().trim();
    if (value.isEmpty()) {
      return null;
    }
    if (value.codePointCount(0, value.length()) > MAX_BIO_CODE_POINTS) {
      throw new InvalidRequestException(
          "Bio must be " + MAX_BIO_CODE_POINTS + " characters or fewer.");
    }
    return value;
  }

  private static String normalizeLocation(String raw) throws InvalidRequestException {
    if (raw == null) {
      return null;
    }
    var cleaned = new StringBuilder(raw.length());
    raw.codePoints().forEach(codePoint -> {
      if (!Character.isISOControl(codePoint)) {
        cleaned.appendCodePoint(codePoint);
      }
    });
    var value = WHITESPACE.matcher(cleaned).replaceAll(" ").trim();
    if (value.isEmpty()) {
      return null;
    }
    if (value.codePointCount(0, value.length()) > MAX_LOCATION_CODE_POINTS) {
      throw new InvalidRequestException(
          "Location must be " + MAX_LOCATION_CODE_POINTS + " characters or fewer.");
    }
    return value;
  }

  private static String normalizeWebsite(String raw) throws InvalidRequestException {
    if (raw == null) {
      return null;
    }
    var value = raw.trim();
    if (value.isEmpty()) {
      return null;
    }
    if (value.length() > MAX_WEBSITE_LENGTH) {
      throw new InvalidRequestException(
          "Website must be " + MAX_WEBSITE_LENGTH + " characters or fewer.");
    }
    final URI uri;
    try {
      uri = new URI(value);
    } catch (URISyntaxException invalidUri) {
      throw new InvalidRequestException("Website must be a valid http or https URL.", invalidUri);
    }
    var scheme = uri.getScheme();
    var host = uri.getHost();
    if (scheme == null
        || (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))
        || host == null
        || host.isBlank()
        || uri.getRawUserInfo() != null) {
      throw new InvalidRequestException(
          "Website must be an http or https URL with a valid host.");
    }
    var encoded = uri.toASCIIString();
    if (encoded.length() > MAX_WEBSITE_LENGTH) {
      throw new InvalidRequestException(
          "Website must be " + MAX_WEBSITE_LENGTH + " characters or fewer.");
    }
    return encoded;
  }

  private Optional<Account> getOptionalSelfAccount() {
    try {
      return Optional.of(getSelfEntity());
    } catch (IllegalStateException | ResourceNotFoundException missingViewer) {
      return Optional.empty();
    }
  }
}
