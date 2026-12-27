package dev.christopherbell.configuration.mongo.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import dev.christopherbell.configuration.mongo.migration.V014ConsolidateMusicRuntimeState;
import dev.christopherbell.configuration.mongo.runtime.MongoLeaseConfiguration;
import dev.christopherbell.libs.mongo.lease.MongoLeaseService;
import dev.christopherbell.libs.mongo.lease.MongoLeaseStore;
import org.junit.jupiter.api.Test;
import org.springframework.aop.support.AopUtils;
import org.springframework.boot.test.util.TestPropertyValues;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.dao.annotation.PersistenceExceptionTranslationPostProcessor;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.convert.MongoConverter;

class MongoBackendComponentContextTest {

  @Test
  void mongoInfrastructureIsUnproxiedAndBeanWiringRemainsValid() {
    try (var context = context()) {
      var factory = context.getBean(
          "domainMongoOperationsFactory", DomainMongoOperationsFactory.class);
      var migration = context.getBean(V014ConsolidateMusicRuntimeState.class);

      assertThat(AopUtils.isAopProxy(factory)).isFalse();
      assertThat(AopUtils.isAopProxy(migration)).isFalse();
      assertThat(context.getBean(MongoLeaseService.class)).isNotNull();
    }
  }

  private static AnnotationConfigApplicationContext context() {
    var context = new AnnotationConfigApplicationContext();
    TestPropertyValues.of("spring.main.lazy-initialization=true").applyTo(context);
    context.registerBean(MongoTemplate.class, () -> {
      var mongo = mock(MongoTemplate.class);
      when(mongo.getConverter()).thenReturn(mock(MongoConverter.class));
      return mongo;
    });
    context.registerBean(MongoLeaseStore.class, () -> mock(MongoLeaseStore.class));
    var adapterFactory = mock(DomainMongoOperationsFactory.class);
    doReturn(mock(KindScopedMongoOperations.class)).when(adapterFactory).forType(any());
    context.registerBean(
        "adapterFactory",
        DomainMongoOperationsFactory.class,
        () -> adapterFactory,
        definition -> definition.setPrimary(true));
    context.registerBean(PersistenceExceptionTranslationPostProcessor.class, () -> {
      var processor = new PersistenceExceptionTranslationPostProcessor();
      processor.setProxyTargetClass(true);
      return processor;
    });
    context.register(
        DomainMongoOperationsFactory.class,
        V014ConsolidateMusicRuntimeState.class,
        MongoLeaseConfiguration.class);
    context.refresh();
    return context;
  }
}
