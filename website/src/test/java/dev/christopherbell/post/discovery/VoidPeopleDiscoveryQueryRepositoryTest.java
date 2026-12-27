package dev.christopherbell.post.discovery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.christopherbell.configuration.mongo.domain.DomainMongoOperationsTestFactory;
import dev.christopherbell.post.like.PostLikeStore;
import java.time.Instant;
import java.util.List;
import org.bson.Document;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.aggregation.Aggregation;
import org.springframework.data.mongodb.core.aggregation.AggregationResults;

@ExtendWith(MockitoExtension.class)
class VoidPeopleDiscoveryQueryRepositoryTest {
  private static final Instant NOW = Instant.parse("2026-07-29T04:00:00Z");
  @Mock private MongoTemplate mongo;
  @Mock private PostLikeStore likes;

  @Test
  void interestsUseOnlyBoundedParticipationWithoutExpirationStages() {
    when(likes.recentLikedPostIds("self")).thenReturn(List.of("liked-post"));
    var factory = DomainMongoOperationsTestFactory.create(mongo);
    var postPayload = new Document("_id", "post-1").append("topics", List.of(
        new Document("canonical", "music").append("display", "Music")));
    when(mongo.aggregate(any(Aggregation.class), eq("content"), eq(Document.class)))
        .thenReturn(new AggregationResults<>(List.of(postPayload), new Document()));
    var interests = new VoidPeopleDiscoveryQueryRepository(factory, likes).interestsFor("self", NOW);

    var aggregation = ArgumentCaptor.forClass(Aggregation.class);
    verify(mongo).aggregate(aggregation.capture(), eq("content"), eq(Document.class));
    var pipeline = aggregation.getValue().toPipeline(Aggregation.DEFAULT_CONTEXT).toString();
    assertThat(pipeline)
        .contains("_kind=post", "payload.accountId", "liked-post", "self", "$limit=256")
        .doesNotContain("likedBy", "expirationRoot", "expiresOn");
    assertThat(interests).containsExactly("music");
  }

  @Test
  void candidatePoolIsCappedAndUsesRecentActivityWithoutEngagementTotals() {
    when(mongo.aggregate(any(Aggregation.class), eq("content"), eq(Document.class)))
        .thenReturn(new AggregationResults<>(List.of(), new Document()));

    new VoidPeopleDiscoveryQueryRepository(
        DomainMongoOperationsTestFactory.create(mongo),
        likes).recentActiveCandidates(NOW, 500);

    var aggregation = ArgumentCaptor.forClass(Aggregation.class);
    verify(mongo).aggregate(aggregation.capture(), eq("content"), eq(Document.class));
    var pipeline = aggregation.getValue().toPipeline(Aggregation.DEFAULT_CONTEXT).toString();
    assertThat(pipeline)
        .contains("_kind=post", "lastExtendedOn", "createdOn", "$group", "$limit=128")
        .doesNotContain("expirationRoot", "expiresOn", "likesCount", "threadReplyLikesCount", "follower");
  }
}
