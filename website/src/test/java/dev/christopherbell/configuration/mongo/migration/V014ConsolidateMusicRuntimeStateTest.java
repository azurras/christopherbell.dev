package dev.christopherbell.configuration.mongo.migration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.data.mongodb.core.MongoTemplate;

class V014ConsolidateMusicRuntimeStateTest {
  @Test
  void exposesImmutableMigrationIdentity() {
    var migration = new V014ConsolidateMusicRuntimeState();

    assertThat(migration.id()).isEqualTo("014-consolidate-music-runtime-state");
    assertThat(migration.checksum())
        .isEqualTo("11a69bdd4556cfc38060ccdda5075fb9d6bc36f1cc414edd7b26cd61a74b5cbb");
    assertThat(migration.description()).isEqualTo("Consolidate Music queue and radio runtime state");
  }

  @Test
  void springConstructsRetainedNoOpMigrationWithoutMusicBeans() {
    new ApplicationContextRunner()
        .withPropertyValues("app.persistence.backend=mongodb")
        .withUserConfiguration(V014ConsolidateMusicRuntimeState.class)
        .run(context -> {
          assertThat(context).hasSingleBean(V014ConsolidateMusicRuntimeState.class);
          assertThat(context.getBean(ApplicationMigration.class))
              .isSameAs(context.getBean(V014ConsolidateMusicRuntimeState.class));
        });
  }

  @Test
  void applyIsANoOpAfterMusicRemoval() {
    var mongo = mock(MongoTemplate.class);

    new V014ConsolidateMusicRuntimeState().apply(mongo);

    verifyNoInteractions(mongo);
  }
}
