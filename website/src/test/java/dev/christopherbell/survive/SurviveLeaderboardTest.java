package dev.christopherbell.survive;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.christopherbell.survive.model.SurviveAction;
import dev.christopherbell.survive.model.SurviveEnemy;
import dev.christopherbell.survive.model.SurviveSavedWorld;
import dev.christopherbell.survive.model.SurviveSnapshot;
import dev.christopherbell.survive.model.SurviveSnapshot.Status;
import dev.christopherbell.survive.model.SurviveStats;
import java.lang.reflect.RecordComponent;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class SurviveLeaderboardTest {
  private static final Instant DAY = SurviveClock.WORLD_EPOCH;
  private static final Instant NIGHT = DAY.plus(Duration.ofMinutes(19));

  @Test
  void statsNormalizeNullRejectNegativeAndSaturateWithoutOverflow() {
    assertEquals(SurviveStats.empty(), new SurviveStats(null, null, null, null));
    assertEquals(0L, SurviveStats.empty().totalScore());
    assertThrows(IllegalArgumentException.class, () -> new SurviveStats(-1, 0, 0, 0));
    assertThrows(IllegalArgumentException.class, () -> new SurviveStats(0, -1, 0, 0));
    assertThrows(IllegalArgumentException.class, () -> new SurviveStats(0, 0, -1, 0));
    assertThrows(IllegalArgumentException.class, () -> new SurviveStats(0, 0, 0, -1));

    var maxed = new SurviveStats(
        Integer.MAX_VALUE, Integer.MAX_VALUE, Integer.MAX_VALUE, Integer.MAX_VALUE);
    assertEquals(Integer.MAX_VALUE, maxed.withDiscoveryRecorded().discoveries());
    assertEquals(Integer.MAX_VALUE, maxed.withHarvestRecorded().harvests());
    assertEquals(Integer.MAX_VALUE, maxed.withVictoryRecorded().victories());
    assertEquals(Integer.MAX_VALUE, maxed.withFishCaughtRecorded().fishCaught());
    assertEquals(Integer.MAX_VALUE * 11L, maxed.totalScore());
  }

  @Test
  void legacyPlayerConstructorDefaultsMissingStatsToZero() {
    var legacy = new SurviveSavedWorld.Player(
        "account-a", null, UUID.randomUUID().toString(), "Legacy", DAY,
        10, 2, 10, 0, 1, 0, 0, 0, Status.EXPLORING, 0, "At camp.",
        null, null, null, null, null, null, null, null, null, null, null,
        null, null, null, null, null, null, null);
    assertEquals(SurviveStats.empty(), legacy.stats());
  }

  @Test
  void worldIncrementsHarvestFishDiscoveryAndVictoryWithoutDoubleCounting() {
    var world = new SurviveWorld();
    var scout = new SurvivePlayer("Scout", DAY);
    world.players.put(scout.survivorId, scout);

    world.perform(SurviveAction.GATHER, scout, DAY, () -> 1);
    world.perform(SurviveAction.GATHER_STONE, scout, DAY, () -> 1);
    world.perform(SurviveAction.FISH, scout, DAY, () -> 1);
    assertEquals(new SurviveStats(0, 2, 0, 1), scout.stats);

    world.perform(SurviveAction.TALK_WAYSTATION, scout, DAY, () -> 1);
    world.perform(SurviveAction.TALK_WAYSTATION, scout, DAY, () -> 1);
    assertEquals(new SurviveStats(1, 2, 0, 1), scout.stats);

    // Solo hunt spots a hog (+1 discovery) and killing it records +1 victory.
    world.perform(SurviveAction.HUNT, scout, DAY, () -> 50);
    world.perform(SurviveAction.ATTACK, scout, DAY, () -> 1);
    world.perform(SurviveAction.ATTACK, scout, DAY, () -> 1);
    assertEquals(new SurviveStats(2, 2, 1, 1), scout.stats);

    // Ambush records exactly one discovery.
    world.perform(SurviveAction.GATHER, scout, NIGHT, () -> 99);
    assertEquals(Status.COMBAT, scout.status);
    assertEquals(new SurviveStats(3, 2, 1, 1), scout.stats);

    var restored = SurviveWorld.restore(world.saveState(0L));
    assertEquals(new SurviveStats(3, 2, 1, 1), restored.players.get(scout.survivorId).stats);
  }

  @Test
  void partyFightCreditsSingleDiscoveryPerJoinAndVictoryOnlyToContributors() {
    var world = new SurviveWorld();
    var leader = new SurvivePlayer("Leader", DAY);
    var striker = new SurvivePlayer("Striker", DAY);
    leader.strength = 20;
    world.players.put(leader.survivorId, leader);
    world.players.put(striker.survivorId, striker);

    var hog = new SurviveWildlife.Animal("meadow-hog", SurviveEnemy.HOG, -34, 24, 0, 0);
    world.startPartyFight(leader, UUID.randomUUID().toString(), hog, DAY, false);
    assertEquals(1, leader.stats.discoveries());

    world.joinPartyFight(striker, world.fieldFightAt("meadow-hog"), DAY);
    assertEquals(1, striker.stats.discoveries());

    striker.struckFirst = true;
    world.perform(SurviveAction.ATTACK, leader, DAY, () -> 1);

    assertEquals(1, leader.stats.victories());
    assertEquals(1, striker.stats.victories());

    // A second party member who never landed a hit receives no victory credit.
    var watcher = new SurvivePlayer("Watcher", DAY);
    world.players.put(watcher.survivorId, watcher);
    var shoreHog = new SurviveWildlife.Animal("shore-hog", SurviveEnemy.HOG, 17, 46, 0, 0);
    world.startPartyFight(leader, UUID.randomUUID().toString(), shoreHog, DAY, false);
    world.joinPartyFight(watcher, world.fieldFightAt("shore-hog"), DAY);
    world.perform(SurviveAction.ATTACK, leader, DAY, () -> 1);
    assertEquals(2, leader.stats.victories());
    assertEquals(0, watcher.stats.victories());
  }

  @Test
  void leaderboardRanksDeterministicallyCapsAtTenIncludesAllStatusesAndOmitsCredentials() {
    var players = new ArrayList<SurvivePlayer>();
    for (int index = 0; index < 12; index++) {
      var survivor = new SurvivePlayer("Player" + index, DAY, "secret-account-" + index,
          String.format("00000000-0000-0000-0000-%012d", index + 1));
      survivor.stats = new SurviveStats(0, index, 0, 0);
      if (index == 11) {
        survivor.status = Status.DEAD;
      } else if (index == 10) {
        survivor.status = Status.ESCAPED;
      }
      players.add(survivor);
    }

    var board = SurviveLeaderboard.build(players, players.get(11).survivorId);
    assertEquals(10, board.size());
    assertEquals(1, board.getFirst().rank());
    assertEquals("Player11", board.getFirst().name());
    assertEquals(Status.DEAD, board.getFirst().status());
    assertTrue(board.getFirst().self());
    assertEquals("Player10", board.get(1).name());
    assertEquals(Status.ESCAPED, board.get(1).status());
    assertFalse(board.get(1).self());

    var componentNames = Arrays.stream(SurviveSnapshot.LeaderboardEntry.class.getRecordComponents())
        .map(RecordComponent::getName)
        .toList();
    assertEquals(List.of(
        "rank", "survivorId", "name", "status", "strength",
        "discoveries", "harvests", "victories", "fishCaught", "totalScore", "self"), componentNames);
  }

  @ParameterizedTest(name = "{0}")
  @CsvSource({
      "victories break ties at equal score, 1, 0, 0, 0, 0, 5, 0, 0, 2, 2",
      "harvests break ties when score and victories match, 0, 5, 0, 0, 0, 2, 0, 1, 2, 2",
      "discoveries break ties when score victories and harvests match, 0, 0, 2, 0, 0, 0, 0, 3, 2, 2",
      "fish break ties by higher count, 0, 0, 0, 2, 0, 0, 0, 1, 2, 2",
      "strength breaks equal-stat ties, 0, 0, 0, 1, 0, 0, 0, 1, 4, 2"
  })
  void leaderboardTieBreaksMatchContract(
      String scenario,
      int firstVictories, int firstHarvests, int firstDiscoveries, int firstFish,
      int secondVictories, int secondHarvests, int secondDiscoveries, int secondFish,
      int firstStrength, int secondStrength) {
    var first = new SurvivePlayer("Zulu", DAY, null, "00000000-0000-0000-0000-000000000002");
    first.strength = firstStrength;
    first.stamina = firstStrength + 8;
    first.stats = new SurviveStats(firstDiscoveries, firstHarvests, firstVictories, firstFish);

    var second = new SurvivePlayer("Alpha", DAY, null, "00000000-0000-0000-0000-000000000001");
    second.strength = secondStrength;
    second.stamina = secondStrength + 8;
    second.stats = new SurviveStats(secondDiscoveries, secondHarvests, secondVictories, secondFish);

    var board = SurviveLeaderboard.build(List.of(second, first), first.survivorId);
    assertEquals(first.survivorId, board.getFirst().survivorId(), scenario);
  }

  @Test
  void nameAndSurvivorIdBreakFinalTiesDeterministically() {
    var alpha = new SurvivePlayer("alpha", DAY, null, "00000000-0000-0000-0000-000000000003");
    var alphaUpper = new SurvivePlayer("Alpha", DAY, null, "00000000-0000-0000-0000-000000000002");
    var alphaLowerId = new SurvivePlayer("Alpha", DAY, null, "00000000-0000-0000-0000-000000000001");
    var zulu = new SurvivePlayer("Zulu", DAY, null, "00000000-0000-0000-0000-000000000000");

    var board = SurviveLeaderboard.build(List.of(zulu, alpha, alphaUpper, alphaLowerId), alpha.survivorId);
    assertEquals(List.of(
        alphaLowerId.survivorId,
        alphaUpper.survivorId,
        alpha.survivorId,
        zulu.survivorId),
        board.stream().map(SurviveSnapshot.LeaderboardEntry::survivorId).toList());
  }
}
