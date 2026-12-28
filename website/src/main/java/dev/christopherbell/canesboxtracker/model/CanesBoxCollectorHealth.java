package dev.christopherbell.canesboxtracker.model;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

/**
 * Admin-only health summary derived from the latest stored Raising Canes Box Index snapshot.
 *
 * @param status overall collector health state
 * @param weekStartDate Monday date of the latest snapshot, or {@code null} when no snapshot exists
 * @param collectedOn timestamp of the latest snapshot collection, or {@code null} when absent
 * @param totalMetroCount total metros tracked in the latest snapshot
 * @param configuredMetroCount total metros currently configured in application properties
 * @param successfulMetroCount metros that returned any price in the latest snapshot
 * @param verifiedMetroCount index-eligible verified metros in the latest snapshot
 * @param provisionalMetroCount provisional metros excluded from the public average
 * @param excludedMetroCount excluded or failed metros in the latest snapshot
 * @param failedMetroCount metros without a collected price in the latest snapshot
 * @param sampledStoreCount total store samples across verified metros
 * @param targetStoreCount target store samples based on configured samples per metro
 * @param storeYieldPercent sampled stores as a percentage of target stores (1 decimal, HALF_UP)
 * @param lastRunSource origin of run metadata ({@code SNAPSHOT} or {@code NONE})
 * @param lastRunStatus coarse run outcome derived from the latest snapshot
 * @param lastRunStartedOn snapshot start timestamp when available
 * @param lastRunCompletedOn snapshot completion timestamp when available
 * @param lastRunErrorCategory dominant issue category from the latest snapshot, or {@code null}
 * @param issues sanitized list of failed, excluded, or provisional metros ordered by severity
 */
public record CanesBoxCollectorHealth(
    CanesBoxCollectorHealthStatus status,
    String weekStartDate,
    Instant collectedOn,
    int totalMetroCount,
    int configuredMetroCount,
    int successfulMetroCount,
    int verifiedMetroCount,
    int provisionalMetroCount,
    int excludedMetroCount,
    int failedMetroCount,
    int sampledStoreCount,
    int targetStoreCount,
    BigDecimal storeYieldPercent,
    String lastRunSource,
    String lastRunStatus,
    Instant lastRunStartedOn,
    Instant lastRunCompletedOn,
    String lastRunErrorCategory,
    List<CanesBoxMetroIssue> issues
) {}
