package dev.christopherbell.post.bookmark;

import dev.christopherbell.account.api.AccountBookmarkPort;
import dev.christopherbell.account.api.AccountUsernameLookupPort;
import dev.christopherbell.account.api.CurrentAccountPort;
import dev.christopherbell.libs.api.exception.InvalidRequestException;
import dev.christopherbell.libs.api.exception.ResourceNotFoundException;
import dev.christopherbell.post.PostRepository;
import dev.christopherbell.post.expiration.PostExpirationService;
import dev.christopherbell.post.feed.PostFeedItemAssembler;
import dev.christopherbell.post.feed.PostFeedPage;
import dev.christopherbell.post.model.Post;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

/** Owns per-account Void post bookmark writes and newest-first reads. */
@RequiredArgsConstructor
@Service
public class PostBookmarkService {
  private static final int MAX_PAGE_SIZE = 50;

  private final AccountBookmarkPort bookmarks;
  private final AccountUsernameLookupPort usernames;
  private final CurrentAccountPort currentAccount;
  private final PostRepository postRepository;
  private final PostExpirationService postExpirationService;
  private final PostFeedItemAssembler feedItems;

  /** Saves an active post in the signed-in account's bookmarks. */
  public void bookmark(String postId) throws InvalidRequestException, ResourceNotFoundException {
    var normalized = requirePostId(postId);
    var post = postRepository.findById(normalized)
        .filter(candidate -> !postExpirationService.isExpired(candidate))
        .orElseThrow(() -> new ResourceNotFoundException("Post not found."));
    bookmarks.addBookmark(currentAccount.currentAccountId(), post.getId());
  }

  /** Removes a post from the signed-in account's bookmarks idempotently. */
  public void unbookmark(String postId) throws InvalidRequestException {
    var normalized = requirePostId(postId);
    bookmarks.removeBookmark(currentAccount.currentAccountId(), normalized);
  }

  /** Returns one newest-first page of live bookmarked posts for the signed-in account. */
  public PostFeedPage getMyBookmarksPage(String cursor, int size) throws InvalidRequestException {
    if (size < 1 || size > MAX_PAGE_SIZE) {
      throw new InvalidRequestException("Page size must be between 1 and " + MAX_PAGE_SIZE + ".");
    }
    var accountId = currentAccount.currentAccountId();
    var allIds = bookmarks.listBookmarkedPostIds(accountId);
    if (allIds.isEmpty()) {
      return new PostFeedPage(List.of(), null);
    }
    int startIndex = resolveStartIndex(allIds, cursor);
    var sliceIds = allIds.subList(startIndex, allIds.size());
    var liveById = new LinkedHashMap<String, Post>();
    for (var post : postRepository.findAllById(sliceIds)) {
      if (post != null && post.getId() != null && !postExpirationService.isExpired(post)) {
        liveById.put(post.getId(), post);
      }
    }
    var orderedPosts = new ArrayList<Post>(Math.min(size, liveById.size()));
    String nextCursor = null;
    for (int i = 0; i < sliceIds.size(); i++) {
      var id = sliceIds.get(i);
      var post = liveById.get(id);
      if (post == null) {
        continue;
      }
      if (orderedPosts.size() == size) {
        nextCursor = orderedPosts.getLast().getId();
        break;
      }
      orderedPosts.add(post);
    }
    if (orderedPosts.isEmpty()) {
      return new PostFeedPage(List.of(), null);
    }
    var authorIds = orderedPosts.stream().map(Post::getAccountId).distinct().toList();
    var items = feedItems.assemble(
        orderedPosts, usernames.usernamesByAccountIds(authorIds), accountId);
    return new PostFeedPage(items, nextCursor);
  }

  private static int resolveStartIndex(List<String> allIds, String cursor)
      throws InvalidRequestException {
    if (cursor == null || cursor.isBlank()) {
      return 0;
    }
    int idx = allIds.indexOf(cursor.trim());
    if (idx < 0) {
      throw new InvalidRequestException("Invalid bookmark cursor.");
    }
    return idx + 1;
  }

  private static String requirePostId(String postId) throws InvalidRequestException {
    if (postId == null || postId.isBlank()) {
      throw new InvalidRequestException("Post id is required.");
    }
    return postId.trim();
  }
}
