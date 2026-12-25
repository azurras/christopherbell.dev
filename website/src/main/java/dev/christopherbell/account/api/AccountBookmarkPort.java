package dev.christopherbell.account.api;

import java.util.Collection;
import java.util.List;
import java.util.Set;

/** Published port for bounded per-account Void post bookmarks. */
public interface AccountBookmarkPort {
  int MAX_BOOKMARKS = 200;

  /** Returns newest-first bookmarked post ids for the given account. */
  List<String> listBookmarkedPostIds(String accountId);

  /** Returns the subset of {@code postIds} bookmarked by {@code accountId}. */
  Set<String> findBookmarkedPostIds(String accountId, Collection<String> postIds);

  /** Prepends {@code postId} to the account's bookmarks, deduplicated and bounded. */
  void addBookmark(String accountId, String postId);

  /** Removes {@code postId} from the account's bookmarks if present. */
  void removeBookmark(String accountId, String postId);
}
