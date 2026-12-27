package dev.christopherbell.configuration.mongo.domain;

import static org.assertj.core.api.Assertions.assertThat;

import dev.christopherbell.account.model.Account;
import dev.christopherbell.account.model.AccountStatus;
import dev.christopherbell.account.model.Role;
import dev.christopherbell.post.model.Post;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import org.bson.Document;
import org.junit.jupiter.api.Test;
import org.springframework.data.mongodb.core.convert.MappingMongoConverter;
import org.springframework.data.mongodb.core.convert.MongoCustomConversions;
import org.springframework.data.mongodb.core.convert.NoOpDbRefResolver;
import org.springframework.data.mongodb.core.mapping.MongoMappingContext;

/** Proves existing MongoDB documents with removed federation and expiration fields stay readable. */
class LegacyMongoDeserializationContractTest {
  private final MappingMongoConverter converter = initializedConverter();

  private static MappingMongoConverter initializedConverter() {
    var context = new MongoMappingContext();
    var conversions = new MongoCustomConversions(List.of());
    context.setSimpleTypeHolder(conversions.getSimpleTypeHolder());
    context.afterPropertiesSet();
    var mappingConverter = new MappingMongoConverter(NoOpDbRefResolver.INSTANCE, context);
    mappingConverter.setCustomConversions(conversions);
    mappingConverter.afterPropertiesSet();
    return mappingConverter;
  }

  @Test
  void accountIgnoresRemovedFederationFields() {
    var legacy = new Document("_id", "acc-legacy")
        .append("email", "legacy@example.test")
        .append("username", "legacyuser")
        .append("role", "USER")
        .append("status", "ACTIVE")
        .append("createdOn", Date.from(Instant.parse("2025-01-01T00:00:00Z")))
        .append("federationEnabled", true)
        .append("federationEnabledOn", Date.from(Instant.parse("2025-02-01T00:00:00Z")))
        .append("federationIdentity", new Document("publicKeyPem", "legacy-pem")
            .append("encryptedPrivateKey", new Document("ciphertext", "secret")));

    var account = converter.read(Account.class, legacy);

    assertThat(account.getId()).isEqualTo("acc-legacy");
    assertThat(account.getUsername()).isEqualTo("legacyuser");
    assertThat(account.getRole()).isEqualTo(Role.USER);
    assertThat(account.getStatus()).isEqualTo(AccountStatus.ACTIVE);
  }

  @Test
  void postIgnoresRemovedFederationAndExpirationFields() {
    var created = Instant.parse("2025-01-01T00:00:00Z");
    var lastExtended = Instant.parse("2025-01-02T00:00:00Z");
    var legacy = new Document("_id", "post-legacy")
        .append("accountId", "acc-legacy")
        .append("text", "Still readable")
        .append("rootId", "post-legacy")
        .append("level", 0)
        .append("createdOn", Date.from(created))
        .append("lastExtendedOn", Date.from(lastExtended))
        .append("expiresOn", Date.from(Instant.parse("2025-01-03T00:00:00Z")))
        .append("federationOutboundEligible", true)
        .append("likesCount", 2);

    var post = converter.read(Post.class, legacy);

    assertThat(post.getId()).isEqualTo("post-legacy");
    assertThat(post.getText()).isEqualTo("Still readable");
    assertThat(post.getCreatedOn()).isEqualTo(created);
    assertThat(post.getLastExtendedOn()).isEqualTo(lastExtended);
    assertThat(post.getLikesCount()).isEqualTo(2);
  }
}
