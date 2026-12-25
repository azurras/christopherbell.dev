package dev.christopherbell.post.discovery;

import dev.christopherbell.post.model.PostFeedItem;
import java.util.List;

/** Public search response aggregating matching Void posts, topics, and active accounts. */
public record VoidSearchResult(
    String query,
    List<PostFeedItem> posts,
    String nextCursor,
    List<VoidTopicSummary> topics,
    List<VoidPersonSuggestion> people
) {
  public VoidSearchResult {
    posts = posts == null ? List.of() : List.copyOf(posts);
    topics = topics == null ? List.of() : List.copyOf(topics);
    people = people == null ? List.of() : List.copyOf(people);
  }
}
