package dev.christopherbell.canesboxtracker.model;

/**
 * Overall health state of the Raising Canes Box Index collector.
 */
public enum CanesBoxCollectorHealthStatus {
  HEALTHY,
  DEGRADED,
  NEEDS_ATTENTION,
  NO_DATA
}
