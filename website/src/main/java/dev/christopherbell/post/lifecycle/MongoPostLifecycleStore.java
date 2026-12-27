package dev.christopherbell.post.lifecycle;

import dev.christopherbell.configuration.mongo.domain.DomainMongoOperationsFactory;
import dev.christopherbell.configuration.mongo.domain.KindScopedMongoOperations;
import dev.christopherbell.configuration.mongo.domain.MongoCounterDeadlineMutation;
import dev.christopherbell.configuration.persistence.MongoPersistence;
import dev.christopherbell.post.like.PostLike;
import dev.christopherbell.post.model.Post;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;

/** Mongo atomic storage operations for permanent post counters and deletion. */
@MongoPersistence
public class MongoPostLifecycleStore implements PostLifecycleStore {
  private final KindScopedMongoOperations<Post> posts;
  private final KindScopedMongoOperations<PostLike> likes;

  public MongoPostLifecycleStore(DomainMongoOperationsFactory factory) {
    this.posts = factory.forType(Post.class);
    this.likes = factory.forType(PostLike.class);
  }

  @Override
  public Optional<Post> incrementCounter(
      String postId, String field, int delta, Instant changedOn, boolean extended) {
    return posts.incrementCounterAndDeadline(postId,
        new MongoCounterDeadlineMutation(
            field, delta, List.of("likesCount", "threadReplyLikesCount", "threadReplyCount"),
            "createdOn", "expiresOn", "lastUpdatedOn", "lastExtendedOn", changedOn,
            Duration.ZERO, Duration.ZERO, extended, false));
  }

  @Override
  public long deletePosts(List<String> postIds) {
    likes.remove(new Query(Criteria.where("postId").in(postIds)));
    return posts.remove(new Query(Criteria.where("id").in(postIds))).getDeletedCount();
  }
}
