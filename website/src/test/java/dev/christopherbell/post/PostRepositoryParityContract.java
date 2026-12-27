package dev.christopherbell.post;

import static org.assertj.core.api.Assertions.assertThat;

import dev.christopherbell.post.model.Post;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Identical post persistence assertions run against the MongoDB repository. */
interface PostRepositoryParityContract {
  String RUN = UUID.randomUUID().toString();
  String OWNER = "post-parity-owner-" + RUN;
  String FIRST = "post-parity-a-" + RUN;
  String SECOND = "post-parity-b-" + RUN;
  Instant CREATED = Instant.parse("2099-08-13T13:00:00Z");

  PostRepository parityPosts();

  @BeforeEach
  default void removeParityPosts() {
    parityPosts().deleteById(FIRST);
    parityPosts().deleteById(SECOND);
  }

  @Test
  default void parityPreservesCrudSemantics() {
    parityPosts().save(post(FIRST, CREATED));
    parityPosts().save(post(SECOND, CREATED.plusSeconds(1)));

    assertThat(parityPosts().findById(FIRST).orElseThrow().getText()).isEqualTo(FIRST);
    assertThat(parityPosts().findByAccountIdOrderByCreatedOnDesc(OWNER))
        .extracting(Post::getId).containsExactly(SECOND, FIRST);
  }

  private static Post post(String id, Instant createdOn) {
    return Post.builder().id(id).accountId(OWNER).text(id)
        .rootId(id).level(0).createdOn(createdOn)
        .likesCount(0).threadReplyLikesCount(0).threadReplyCount(0).build();
  }
}
