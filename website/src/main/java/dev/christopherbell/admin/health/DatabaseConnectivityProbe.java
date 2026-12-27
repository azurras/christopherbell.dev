package dev.christopherbell.admin.health;

import java.time.Duration;

/** Bounded active-backend connectivity probe for readiness health checks. */
public interface DatabaseConnectivityProbe {
  /** Compatibility default for existing Mongo-era test and transition callers. */
  default String backendName() {
    return "mongodb";
  }

  boolean ping(Duration timeout);
}
