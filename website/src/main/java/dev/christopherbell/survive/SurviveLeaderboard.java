package dev.christopherbell.survive;

import dev.christopherbell.survive.model.SurviveSnapshot.LeaderboardEntry;
import dev.christopherbell.survive.model.SurviveStats;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;

/** Builds the deterministic, privacy-safe top-survivor leaderboard from persisted world state. */
final class SurviveLeaderboard {
  static final int MAX_ENTRIES = 10;

  private static final Comparator<SurvivePlayer> RANK_ORDER = Comparator
      .comparingLong((SurvivePlayer player) -> statsOf(player).totalScore()).reversed()
      .thenComparing(Comparator.comparingInt((SurvivePlayer player) -> statsOf(player).victories()).reversed())
      .thenComparing(Comparator.comparingInt((SurvivePlayer player) -> statsOf(player).harvests()).reversed())
      .thenComparing(Comparator.comparingInt((SurvivePlayer player) -> statsOf(player).discoveries()).reversed())
      .thenComparing(Comparator.comparingInt((SurvivePlayer player) -> statsOf(player).fishCaught()).reversed())
      .thenComparing(Comparator.comparingInt((SurvivePlayer player) -> player.strength).reversed())
      .thenComparing(player -> player.name, String.CASE_INSENSITIVE_ORDER)
      .thenComparing(player -> player.name)
      .thenComparing(player -> player.survivorId);

  private SurviveLeaderboard() {
  }

  /** Ranks all persisted survivors, omits credentials, and returns at most {@value #MAX_ENTRIES} entries. */
  static List<LeaderboardEntry> build(Collection<SurvivePlayer> players, String viewerSurvivorId) {
    var rankedPlayers = players.stream()
        .sorted(RANK_ORDER)
        .limit(MAX_ENTRIES)
        .toList();
    var entries = new ArrayList<LeaderboardEntry>(rankedPlayers.size());
    for (int index = 0; index < rankedPlayers.size(); index++) {
      var survivor = rankedPlayers.get(index);
      var stats = statsOf(survivor);
      entries.add(new LeaderboardEntry(
          index + 1,
          survivor.survivorId,
          survivor.name,
          survivor.status,
          survivor.strength,
          stats.discoveries(),
          stats.harvests(),
          stats.victories(),
          stats.fishCaught(),
          stats.totalScore(),
          survivor.survivorId.equals(viewerSurvivorId)));
    }
    return List.copyOf(entries);
  }

  private static SurviveStats statsOf(SurvivePlayer player) {
    return player.stats == null ? SurviveStats.empty() : player.stats;
  }
}
