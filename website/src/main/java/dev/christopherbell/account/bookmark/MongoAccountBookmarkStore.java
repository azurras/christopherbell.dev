package dev.christopherbell.account.bookmark;

import dev.christopherbell.account.api.AccountBookmarkPort;
import dev.christopherbell.account.api.AccountUsernameLookupPort;
import dev.christopherbell.account.model.Account;
import dev.christopherbell.configuration.mongo.domain.DomainMongoOperationsFactory;
import dev.christopherbell.configuration.mongo.domain.KindScopedMongoOperations;
import dev.christopherbell.configuration.persistence.MongoPersistence;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.data.domain.Pageable;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.stereotype.Repository;

/** Mongo-backed bookmark storage and username lookup on the existing {@code account} kind. */
@MongoPersistence
@Repository
class MongoAccountBookmarkStore implements AccountBookmarkPort, AccountUsernameLookupPort {
  private final KindScopedMongoOperations<Account> accounts;

  MongoAccountBookmarkStore(DomainMongoOperationsFactory factory) {
    this.accounts = factory.forType(Account.class);
  }

  @Override
  public List<String> listBookmarkedPostIds(String accountId) {
    if (accountId == null || accountId.isBlank()) {
      return List.of();
    }
    var account = accounts.findById(accountId).orElse(null);
    if (account == null || account.getBookmarkedPostIds() == null) {
      return List.of();
    }
    return List.copyOf(account.getBookmarkedPostIds());
  }

  @Override
  public Set<String> findBookmarkedPostIds(String accountId, Collection<String> postIds) {
    if (accountId == null || accountId.isBlank() || postIds == null || postIds.isEmpty()) {
      return Set.of();
    }
    var saved = listBookmarkedPostIds(accountId);
    if (saved.isEmpty()) {
      return Set.of();
    }
    var wanted = Set.copyOf(postIds);
    var matches = new LinkedHashSet<String>();
    for (var id : saved) {
      if (wanted.contains(id)) {
        matches.add(id);
      }
    }
    return Set.copyOf(matches);
  }

  @Override
  public void addBookmark(String accountId, String postId) {
    if (accountId == null || accountId.isBlank() || postId == null || postId.isBlank()) {
      return;
    }
    var current = listBookmarkedPostIds(accountId);
    var updated = new ArrayList<String>(Math.min(current.size() + 1, MAX_BOOKMARKS));
    updated.add(postId);
    for (var existing : current) {
      if (updated.size() >= MAX_BOOKMARKS) {
        break;
      }
      if (!postId.equals(existing)) {
        updated.add(existing);
      }
    }
    saveBookmarks(accountId, updated);
  }

  @Override
  public void removeBookmark(String accountId, String postId) {
    if (accountId == null || accountId.isBlank() || postId == null || postId.isBlank()) {
      return;
    }
    var current = listBookmarkedPostIds(accountId);
    if (current.isEmpty() || !current.contains(postId)) {
      return;
    }
    var updated = new ArrayList<String>(current.size());
    for (var existing : current) {
      if (!postId.equals(existing)) {
        updated.add(existing);
      }
    }
    saveBookmarks(accountId, updated);
  }

  @Override
  public Map<String, String> usernamesByAccountIds(Collection<String> accountIds) {
    if (accountIds == null || accountIds.isEmpty()) {
      return Map.of();
    }
    var distinct = new LinkedHashSet<String>();
    for (var id : accountIds) {
      if (id != null && !id.isBlank()) {
        distinct.add(id);
      }
    }
    if (distinct.isEmpty()) {
      return Map.of();
    }
    var query = Query.query(Criteria.where("id").in(distinct));
    var map = new LinkedHashMap<String, String>();
    for (var account : accounts.find(query, Pageable.unpaged())) {
      if (account.getId() != null && account.getUsername() != null) {
        map.put(account.getId(), account.getUsername());
      }
    }
    return Map.copyOf(map);
  }

  private void saveBookmarks(String accountId, List<String> updated) {
    var query = Query.query(Criteria.where("id").is(accountId));
    accounts.updateFirst(query, new Update().set("bookmarkedPostIds", updated));
  }
}
