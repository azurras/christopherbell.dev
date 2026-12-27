package dev.christopherbell.post;

import dev.christopherbell.configuration.mongo.domain.DomainMongoOperationsFactory;
import dev.christopherbell.configuration.mongo.domain.KindScopedRepositorySupport;
import dev.christopherbell.configuration.persistence.MongoPersistence;
import dev.christopherbell.post.model.Post;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Repository;

@MongoPersistence
@Repository
class MongoPostRepository extends KindScopedRepositorySupport<Post>
    implements PostRepository {
  MongoPostRepository(DomainMongoOperationsFactory factory) {
    super(factory, Post.class);
  }

  @Override
  public Post save(Post post) {
    return saveValue(post);
  }
  @Override
  public Optional<Post> editIfUnchanged(Post observed, Post replacement, Instant editingOn,
      Instant oldestEditableCreation, int auditLimit) {
    var query = Query.query(Criteria.where("id").is(observed.getId())
        .and("accountId").is(observed.getAccountId())
        .and("text").is(observed.getText())
        .and("editedOn").is(observed.getEditedOn())
        .and("createdOn").gt(oldestEditableCreation));
    var update = new Update().set("text", replacement.getText())
        .set("editedOn", editingOn).set("lastUpdatedOn", editingOn)
        .set("linkPreviews", replacement.getLinkPreviews());
    var audit = replacement.getEditAudit().getLast();
    update.push("editAudit").slice(-auditLimit).each(audit);
    return mongo.findAndUpdate(query, update);
  }

  @Override
  public Optional<Post> findById(String id) {
    return findValueById(id);
  }

  @Override
  public List<Post> findAllById(Collection<String> ids) {
    if (ids == null || ids.isEmpty()) {
      return List.of();
    }
    return find(Query.query(Criteria.where("id").in(ids)));
  }
  @Override
  public void delete(Post post) {
    super.deleteById(post.getId());
  }
  @Override
  public void deleteById(String id) {
    super.deleteById(id);
  }
  @Override
  public void deleteAll(Iterable<Post> posts) {
    deleteAllValues(posts, Post::getId);
  }
  @Override
  public long count() {
    return mongo.count(new Query());
  }
  @Override
  public List<Post> findByAccountIdOrderByCreatedOnDesc(String accountId) {
    return find(accountQuery(accountId));
  }
  @Override
  public List<Post> findByAccountIdOrderByCreatedOnDesc(
      String accountId, Pageable pageable) {
    return find(accountQuery(accountId), pageable);
  }
  @Override
  public Page<Post> findAll(Pageable pageable) {
    return page(new Query(), pageable);
  }
  @Override
  public List<Post> findByRootIdOrderByCreatedOnAsc(String rootId) {
    return find(Query.query(Criteria.where("rootId").is(rootId))
        .with(Sort.by(Sort.Direction.ASC, "createdOn")));
  }
  @Override
  public long countByAccountIdAndParentIdIsNull(String accountId) {
    return mongo.count(Query.query(Criteria.where("accountId").is(accountId)
        .and("parentId").is(null)));
  }
  @Override
  public long countByAccountIdAndParentIdIsNotNull(String accountId) {
    return mongo.count(Query.query(Criteria.where("accountId").is(accountId)
        .and("parentId").ne(null)));
  }

  private static Query accountQuery(String accountId) {
    return Query.query(Criteria.where("accountId").is(accountId))
        .with(Sort.by(Sort.Direction.DESC, "createdOn"));
  }
}
