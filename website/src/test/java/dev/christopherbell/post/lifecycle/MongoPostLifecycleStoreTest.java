package dev.christopherbell.post.lifecycle;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.configuration.mongo.domain.DomainMongoOperationsTestFactory;
import dev.christopherbell.post.model.Post;
import java.time.Instant;
import org.bson.Document;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.mongodb.core.FindAndModifyOptions;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.UpdateDefinition;

/** Regression test proving counter increments work on permanent Post without expiresOn field. */
class MongoPostLifecycleStoreTest {
  @Test
  void incrementCounterSkipsRemovedExpiresOnField() {
    var mongo = mock(MongoTemplate.class);
    var factory = DomainMongoOperationsTestFactory.create(mongo);
    var changedOn = Instant.parse("2026-12-27T19:00:00Z");
    var updatedPost = Post.builder()
        .id("p1")
        .accountId("a1")
        .likesCount(1)
        .lastExtendedOn(changedOn)
        .build();
    var envelope = DomainMongoOperationsTestFactory.envelope(mongo, updatedPost);
    when(mongo.findAndModify(
        any(Query.class),
        any(UpdateDefinition.class),
        any(FindAndModifyOptions.class),
        eq(Document.class),
        eq("content")))
        .thenReturn(envelope);

    var store = new MongoPostLifecycleStore(factory);
    var result = store.incrementCounter("p1", "likesCount", 1, changedOn, true);

    assertThat(result).isPresent();
    assertThat(result.orElseThrow().getLikesCount()).isEqualTo(1);
    var update = ArgumentCaptor.forClass(UpdateDefinition.class);
    verify(mongo).findAndModify(
        any(Query.class),
        update.capture(),
        any(FindAndModifyOptions.class),
        eq(Document.class),
        eq("content"));
    assertThat(update.getValue().getUpdateObject().toString())
        .contains("payload.likesCount", "payload.lastExtendedOn")
        .doesNotContain("expiresOn");
  }
}
