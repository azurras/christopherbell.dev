package dev.christopherbell.configuration.mongo.migration;

import dev.christopherbell.configuration.persistence.MongoBackendComponent;
import org.springframework.data.mongodb.core.MongoTemplate;

/**
 * Retained migration identity for historical Music runtime state consolidation.
 *
 * <p>Music has been removed from the application. This bean stays registered with its exact
 * {@link #id()} and {@link #checksum()} so production startup validates the applied ledger and
 * clean test databases preserve contiguous migration numbering.
 */
@MongoBackendComponent
public final class V014ConsolidateMusicRuntimeState implements ApplicationMigration {
  private static final String CHECKSUM =
      "11a69bdd4556cfc38060ccdda5075fb9d6bc36f1cc414edd7b26cd61a74b5cbb";

  @Override
  public String id() {
    return "014-consolidate-music-runtime-state";
  }

  @Override
  public String checksum() {
    return CHECKSUM;
  }

  @Override
  public String description() {
    return "Consolidate Music queue and radio runtime state";
  }

  @Override
  public void apply(MongoTemplate mongo) {
    // Music was removed; production already recorded this migration and clean test DBs have no
    // legacy Music collections to consolidate.
  }
}
