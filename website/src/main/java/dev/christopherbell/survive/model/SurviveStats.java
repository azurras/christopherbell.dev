package dev.christopherbell.survive.model;

/**
 * Immutable persistent activity counters stored inside a survivor's saved entry.
 * Fields are boxed so legacy documents missing any field decode cleanly as zero.
 */
public record SurviveStats(Integer discoveries, Integer harvests, Integer victories, Integer fishCaught) {
  private static final SurviveStats ZERO = new SurviveStats(0, 0, 0, 0);
  private static final long VICTORY_POINTS = 5L;
  private static final long DISCOVERY_POINTS = 3L;
  private static final long FISH_POINTS = 2L;
  private static final long HARVEST_POINTS = 1L;

  public SurviveStats {
    discoveries = normalizeCounter("discoveries", discoveries);
    harvests = normalizeCounter("harvests", harvests);
    victories = normalizeCounter("victories", victories);
    fishCaught = normalizeCounter("fishCaught", fishCaught);
  }

  /** Returns zeroed stats for new or legacy survivors. */
  public static SurviveStats empty() {
    return ZERO;
  }

  /** Increments discoveries, saturating at {@link Integer#MAX_VALUE}. */
  public SurviveStats withDiscoveryRecorded() {
    return new SurviveStats(saturatedIncrement(discoveries), harvests, victories, fishCaught);
  }

  /** Increments wood or stone harvests, saturating at {@link Integer#MAX_VALUE}. */
  public SurviveStats withHarvestRecorded() {
    return new SurviveStats(discoveries, saturatedIncrement(harvests), victories, fishCaught);
  }

  /** Increments combat or raid victories, saturating at {@link Integer#MAX_VALUE}. */
  public SurviveStats withVictoryRecorded() {
    return new SurviveStats(discoveries, harvests, saturatedIncrement(victories), fishCaught);
  }

  /** Increments caught fish, saturating at {@link Integer#MAX_VALUE}. */
  public SurviveStats withFishCaughtRecorded() {
    return new SurviveStats(discoveries, harvests, victories, saturatedIncrement(fishCaught));
  }

  /** Weighted score computed in 64-bit arithmetic to avoid overflow. */
  public long totalScore() {
    return victories * VICTORY_POINTS
        + discoveries * DISCOVERY_POINTS
        + fishCaught * FISH_POINTS
        + harvests * HARVEST_POINTS;
  }

  private static int normalizeCounter(String fieldName, Integer rawCount) {
    if (rawCount == null) {
      return 0;
    }
    if (rawCount < 0) {
      throw new IllegalArgumentException(fieldName + " must not be negative.");
    }
    return rawCount;
  }

  private static int saturatedIncrement(int currentCount) {
    return currentCount == Integer.MAX_VALUE ? Integer.MAX_VALUE : currentCount + 1;
  }
}
