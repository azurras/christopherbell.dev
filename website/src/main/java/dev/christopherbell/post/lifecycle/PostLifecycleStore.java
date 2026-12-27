package dev.christopherbell.post.lifecycle;

import dev.christopherbell.post.model.Post;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/** Atomic persistence operations for post counters and cascading deletion. */
public interface PostLifecycleStore {
  Optional<Post> incrementCounter(
      String postId, String field, int delta, Instant changedOn, boolean extended);

  long deletePosts(List<String> postIds);
}
