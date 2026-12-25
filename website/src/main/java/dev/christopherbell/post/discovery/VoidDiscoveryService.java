package dev.christopherbell.post.discovery;

import dev.christopherbell.account.AccountRepository;
import dev.christopherbell.account.model.AccountStatus;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.pagination.StableCursorCodec;
import dev.christopherbell.permission.PermissionService;
import dev.christopherbell.post.feed.PostFeedItemAssembler;
import dev.christopherbell.post.model.Post;
import dev.christopherbell.post.model.PostFeedItem;
import dev.christopherbell.post.model.PostTopic;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Objects;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;

/** Maps bounded discovery queries into presentation-safe public results. */
@Service
@RequiredArgsConstructor
public class VoidDiscoveryService {
  private static final String INVALID_TOPIC_MESSAGE = "Invalid topic.";
  private static final String INVALID_SEARCH_MESSAGE = "Search query must be between 1 and 80 characters.";
  private static final int MAX_SEARCH_LENGTH = 80;
  private static final int MAX_SEARCH_SUGGESTIONS = 6;
  private static final Pattern USERNAME_PREFIX_PATTERN = Pattern.compile("^[A-Za-z0-9._-]{1,32}$");

  private final VoidDiscoveryQueryPort queries;
  private final AccountRepository accounts;
  private final StableCursorCodec cursors;
  private final Clock clock;
  private final PermissionService permissions;
  private final PostFeedItemAssembler feedItems;

  public VoidDiscoveryPage<PostFeedItem> newArrivals(String cursor, int size)
      throws InvalidRequestException {
    return mapPosts(queries.newArrivals(cursors.decode(cursor), size, clock.instant()));
  }

  public VoidDiscoveryPage<PostFeedItem> fadingSoon(String cursor, int size)
      throws InvalidRequestException {
    return mapPosts(queries.fadingSoon(cursors.decode(cursor), size, clock.instant()));
  }

  public VoidDiscoveryPage<PostFeedItem> recentlyRevived(String cursor, int size)
      throws InvalidRequestException {
    return mapPosts(queries.recentlyRevived(cursors.decode(cursor), size, clock.instant()));
  }

  public VoidDiscoveryPage<VoidTopicSummary> topics(String cursor, int size)
      throws InvalidRequestException {
    return queries.topics(cursors.decode(cursor), size, clock.instant());
  }

  public VoidDiscoveryPage<PostFeedItem> topic(String rawTopic, String cursor, int size)
      throws InvalidRequestException {
    return mapPosts(queries.topic(
        canonicalTopic(rawTopic), cursors.decode(cursor), size, clock.instant()));
  }

  /** Searches public Void posts, topics, and active accounts using literal matching. */
  public VoidSearchResult search(String rawQuery, String cursor, int size)
      throws InvalidRequestException {
    String query = rawQuery == null ? "" : rawQuery.trim();
    if (query.isEmpty() || query.length() > MAX_SEARCH_LENGTH) {
      throw new InvalidRequestException(INVALID_SEARCH_MESSAGE);
    }
    var now = clock.instant();
    var postPage = mapPosts(queries.searchPosts(query, cursors.decode(cursor), size, now));
    String topicQuery = query.startsWith("#") ? query.substring(1).trim() : query;
    List<VoidTopicSummary> topics = topicQuery.isEmpty()
        ? List.of()
        : queries.searchTopics(topicQuery, MAX_SEARCH_SUGGESTIONS, now);
    String handleQuery = query.startsWith("@") ? query.substring(1) : query;
    List<VoidPersonSuggestion> people = USERNAME_PREFIX_PATTERN.matcher(handleQuery).matches()
        ? accounts.findByUsernameStartingWithIgnoreCaseAndStatusOrderByUsernameAsc(
            handleQuery, AccountStatus.ACTIVE, PageRequest.of(0, MAX_SEARCH_SUGGESTIONS))
            .stream()
            .map(account -> new VoidPersonSuggestion(
                account.getId(), account.getUsername(), List.of(), null, false))
            .toList()
        : List.of();
    return new VoidSearchResult(query, postPage.items(), postPage.nextCursor(), topics, people);
  }

  private VoidDiscoveryPage<PostFeedItem> mapPosts(VoidDiscoveryPage<Post> page) {
    String currentUserId = permissions.hasAuthority("USER") ? permissions.getSelfId() : null;
    var accountIds = page.items().stream()
        .map(Post::getAccountId)
        .filter(Objects::nonNull)
        .distinct()
        .toList();
    var usernames = new LinkedHashMap<String, String>();
    accounts.findAllById(accountIds)
        .forEach(account -> usernames.put(account.getId(), account.getUsername()));
    var items = feedItems.assemble(page.items(), usernames, currentUserId);
    return new VoidDiscoveryPage<>(items, page.nextCursor());
  }

  private static String canonicalTopic(String rawTopic) throws InvalidRequestException {
    if (rawTopic == null || rawTopic.isBlank()) {
      throw new InvalidRequestException(INVALID_TOPIC_MESSAGE);
    }
    try {
      return PostTopic.canonicalizeRoute(rawTopic);
    } catch (IllegalArgumentException exception) {
      throw new InvalidRequestException(INVALID_TOPIC_MESSAGE, exception);
    }
  }
}
