package dev.christopherbell.post.lifecycle;

import dev.christopherbell.post.PostRepository;
import dev.christopherbell.post.model.Post;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Owns permanent post counter transitions and recursive post tree deletion. */
@Service
public class PostLifecycleService {
  private final PostRepository postRepository;
  private final PostLifecycleStore store;
  private final Clock clock;

  @Autowired
  public PostLifecycleService(
      PostRepository postRepository,
      PostLifecycleStore store,
      Clock clock) {
    this.postRepository = postRepository;
    this.store = store;
    this.clock = clock;
  }

  /** Atomically applies a confirmed like-edge delta and returns the updated post. */
  public Post applyLikeTransition(Post post, int delta, Instant changedOn) {
    if (post == null || delta == 0) {
      return post;
    }
    var updated = incrementCounter(post, "likesCount", delta, changedOn, delta > 0);
    if (updated == null) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Post no longer exists.");
    }
    return updated;
  }

  /** Deletes a post and its descendants, removes their likes, and adjusts root reply count. */
  public void deletePostTree(Post post) {
    if (post == null) {
      return;
    }
    var rootId = post.getRootId() != null && !post.getRootId().isBlank()
        ? post.getRootId()
        : post.getId();
    var thread = new ArrayList<>(postRepository.findByRootIdOrderByCreatedOnAsc(rootId));
    if (thread.stream().noneMatch(candidate -> candidate.getId().equals(post.getId()))) {
      thread.add(post);
    }

    var idsToDelete = new HashSet<String>();
    idsToDelete.add(post.getId());
    var subtree = new ArrayList<Post>();
    for (Post candidate : thread) {
      if (idsToDelete.contains(candidate.getId())
          || (candidate.getParentId() != null && idsToDelete.contains(candidate.getParentId()))) {
        idsToDelete.add(candidate.getId());
        subtree.add(candidate);
      }
    }
    if (subtree.isEmpty()) {
      subtree.add(post);
    }
    long removedCount;
    if (store == null) {
      postRepository.deleteAll(subtree);
      removedCount = subtree.size();
    } else {
      var postIds = subtree.stream().map(Post::getId).toList();
      removedCount = store.deletePosts(postIds);
    }
    if (isReply(post) && removedCount > 0) {
      thread.stream()
          .filter(candidate -> rootId.equals(candidate.getId()))
          .findFirst()
          .ifPresent(root -> decrementReplyCount(root, removedCount));
    }
  }

  private Post incrementCounter(
      Post fallback, String field, int delta, Instant changedOn, boolean extended) {
    if (store == null) {
      int current = switch (field) {
        case "likesCount" -> fallback.getLikesCount() == null ? 0 : fallback.getLikesCount();
        case "threadReplyCount" -> fallback.getThreadReplyCount() == null
            ? 0 : fallback.getThreadReplyCount();
        default -> throw new IllegalArgumentException("Unsupported post counter.");
      };
      int next = Math.max(0, current + delta);
      if (field.equals("likesCount")) {
        fallback.setLikesCount(next);
      } else {
        fallback.setThreadReplyCount(next);
      }
      fallback.setLastUpdatedOn(changedOn);
      if (extended) {
        fallback.setLastExtendedOn(changedOn);
      }
      postRepository.save(fallback);
      return fallback;
    }
    return store.incrementCounter(fallback.getId(), field, delta, changedOn, extended)
        .orElse(null);
  }

  private void decrementReplyCount(Post root, long removedCount) {
    int delta = Math.toIntExact(Math.min(removedCount, Integer.MAX_VALUE));
    var updated = incrementCounter(root, "threadReplyCount", -delta, clock.instant(), false);
    if (updated == null) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Post no longer exists.");
    }
  }

  private static boolean isReply(Post post) {
    return post.getParentId() != null && !post.getParentId().isBlank();
  }
}
