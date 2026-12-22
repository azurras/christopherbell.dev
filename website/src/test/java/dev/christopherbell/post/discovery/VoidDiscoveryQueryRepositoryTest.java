package dev.christopherbell.post.discovery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import dev.christopherbell.configuration.mongo.domain.DomainMongoOperationsTestFactory;
import dev.christopherbell.libs.pagination.StableCursor;
import dev.christopherbell.libs.pagination.StableCursorCodec;
import dev.christopherbell.post.model.Post;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.bson.Document;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.aggregation.Aggregation;
import org.springframework.data.mongodb.core.aggregation.AggregationResults;
import org.springframework.data.mongodb.core.query.Query;

@ExtendWith(MockitoExtension.class)
class VoidDiscoveryQueryRepositoryTest {
  private static final Instant NOW = Instant.parse("2026-07-29T04:00:00Z");

  @Mock private MongoTemplate mongo;
  private StableCursorCodec cursors;
  private VoidDiscoveryQueryRepository repository;

  @BeforeEach
  void setUp() {
    cursors = new StableCursorCodec();
    repository = new VoidDiscoveryQueryRepository(
        DomainMongoOperationsTestFactory.create(mongo),
        cursors);
  }

  @Test
  void newArrivalsAreActiveRootsWithStableDescendingPagination() throws Exception {
    var boundary = post("p2", NOW.minusSeconds(20));
    var extra = post("p1", NOW.minusSeconds(30));
    var documents = List.of(
        DomainMongoOperationsTestFactory
            .envelope(mongo, boundary),
        DomainMongoOperationsTestFactory
            .envelope(mongo, extra));
    when(mongo.find(any(Query.class), eq(Document.class), eq("content"))).thenReturn(documents);

    var page = repository.newArrivals(
        Optional.of(new StableCursor(NOW.minusSeconds(10), "p3")), 1, NOW);

    var query = ArgumentCaptor.forClass(Query.class);
    verify(mongo).find(query.capture(), eq(Document.class), eq("content"));
    assertThat(query.getValue().getQueryObject().toString())
        .contains("_kind=post", "payload.parentId", "payload.expiresOn", "$gt",
            "payload.createdOn", "$lt", "_id.legacyId");
    assertThat(query.getValue().getSortObject().toString())
        .contains("payload.createdOn=-1", "_id.legacyId=-1");
    assertThat(page.items()).containsExactly(boundary);
    assertThat(cursors.decode(page.nextCursor()))
        .contains(new StableCursor(boundary.getCreatedOn(), boundary.getId()));
  }

  @Test
  void fadingSoonClampsTheFetchAndUsesAscendingExpirationOrder() {
    when(mongo.find(any(Query.class), eq(Document.class), eq("content"))).thenReturn(List.of());

    repository.fadingSoon(Optional.empty(), 500, NOW);

    var query = ArgumentCaptor.forClass(Query.class);
    verify(mongo).find(query.capture(), eq(Document.class), eq("content"));
    assertThat(query.getValue().getLimit()).isEqualTo(25);
    assertThat(query.getValue().getSortObject().toString())
        .contains("payload.expiresOn=1", "_id.legacyId=1");
  }

  @Test
  void revivedRequiresAConfirmedExtensionTimestamp() {
    when(mongo.find(any(Query.class), eq(Document.class), eq("content"))).thenReturn(List.of());

    repository.recentlyRevived(Optional.empty(), 12, NOW);

    var query = ArgumentCaptor.forClass(Query.class);
    verify(mongo).find(query.capture(), eq(Document.class), eq("content"));
    assertThat(query.getValue().getQueryObject().toString())
        .contains("_kind=post", "payload.lastExtendedOn", "$ne", "payload.expiresOn", "$gt");
    assertThat(query.getValue().getSortObject().toString())
        .contains("payload.lastExtendedOn=-1", "_id.legacyId=-1");
  }

  @Test
  void topicThreadsAreGroupedToActiveRootsBeforePaging() {
    when(mongo.aggregate(any(Aggregation.class), eq("content"), eq(Document.class)))
        .thenReturn(new AggregationResults<>(List.of(), new Document()));

    repository.topic("music", Optional.empty(), 24, NOW);

    var aggregation = ArgumentCaptor.forClass(Aggregation.class);
    verify(mongo).aggregate(aggregation.capture(), eq("content"), eq(Document.class));
    var pipeline = aggregation.getValue().toPipeline(Aggregation.DEFAULT_CONTEXT).toString();
    assertThat(pipeline)
        .contains("_kind=post", "topics.canonical", "music", "$group", "$lookup", "$replaceRoot",
            "$limit=25");
  }

  @Test
  void topicSummariesUseActivityAndCanonicalAsStableKeys() {
    when(mongo.aggregate(any(Aggregation.class), eq("content"), eq(Document.class)))
        .thenReturn(new AggregationResults<>(List.of(), new Document()));

    repository.topics(Optional.of(new StableCursor(NOW.minusSeconds(1), "music")), 12, NOW);

    var aggregation = ArgumentCaptor.forClass(Aggregation.class);
    verify(mongo).aggregate(aggregation.capture(), eq("content"), eq(Document.class));
    var pipeline = aggregation.getValue().toPipeline(Aggregation.DEFAULT_CONTEXT).toString();
    assertThat(pipeline)
        .contains("_kind=post", "$unwind", "$lookup", "root.expiresOn", "$group", "activityOn",
            "canonical", "$limit=13");
  }

  @Test
  void disabledExpirationOmitsExpiresOnFiltersAndReturnsEmptyFadingPage() {
    var disabledRepository = new VoidDiscoveryQueryRepository(
        DomainMongoOperationsTestFactory.create(mongo), cursors, false);
    clearInvocations(mongo);

    var fading = disabledRepository.fadingSoon(Optional.empty(), 12, NOW);
    assertThat(fading.items()).isEmpty();
    assertThat(fading.nextCursor()).isNull();
    verifyNoInteractions(mongo);

    when(mongo.find(any(Query.class), eq(Document.class), eq("content"))).thenReturn(List.of());
    when(mongo.aggregate(any(Aggregation.class), eq("content"), eq(Document.class)))
        .thenReturn(new AggregationResults<>(List.of(), new Document()));

    disabledRepository.newArrivals(Optional.empty(), 12, NOW);
    var query = ArgumentCaptor.forClass(Query.class);
    verify(mongo).find(query.capture(), eq(Document.class), eq("content"));
    assertThat(query.getValue().getQueryObject().toString()).doesNotContain("expiresOn");

    disabledRepository.topic("music", Optional.empty(), 12, NOW);
    disabledRepository.topics(Optional.empty(), 12, NOW);
    var aggregations = ArgumentCaptor.forClass(Aggregation.class);
    verify(mongo, org.mockito.Mockito.times(2))
        .aggregate(aggregations.capture(), eq("content"), eq(Document.class));
    for (var aggregation : aggregations.getAllValues()) {
      assertThat(aggregation.toPipeline(Aggregation.DEFAULT_CONTEXT).toString())
          .doesNotContain("expiresOn");
    }
  }

  private static Post post(String id, Instant createdOn) {
    return Post.builder()
        .id(id)
        .rootId(id)
        .accountId("account")
        .createdOn(createdOn)
        .expiresOn(NOW.plusSeconds(60))
        .build();
  }
}
