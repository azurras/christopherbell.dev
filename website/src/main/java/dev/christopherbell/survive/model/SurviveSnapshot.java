package dev.christopherbell.survive.model;

import dev.christopherbell.survive.SurviveWildlife;
import java.time.Instant;
import java.util.List;

/** Immutable view of one survivor and the shared camp; credentials never enter this response. */
public record SurviveSnapshot(
    String name, int health, int strength, int stamina, int experience,
    int experienceToNextLevel, int wood, int food, int inventoryCapacity,
    int enemyHealth, Status status, long revision, long worldRevision,
    int shelters, int boats, List<String> survivors, List<String> events,
    List<SurviveAction> actions, String message, String survivorId, List<Recipient> recipients, boolean saved,
    Phase phase, long day, long secondsToNextPhase, int hunger, int stone, SurviveWeapon weapon,
    int weaponDurability, SurviveEnemy enemy, int bedsInUse, int beds, boolean guarding,
    Instant nextStrikeAt, long millisecondsUntilStrike, int tacticalPoints, boolean defending, String combatOutcome,
    SurviveParty.View party, String weaponSkill, SurviveWaystation.Keeper waystationKeeper,
    SurviveWaystation.Assignment waystationAssignment, List<WeaponChoice> packedWeapons, SurviveFishing.Timing fishing,
    int attackDelayMilliseconds, SurviveStrike strike, EnemyAttention enemyAttention, SurviveTrade.View trade,
    SurviveWildlife.Animal fieldEncounter, SurviveStats stats, List<LeaderboardEntry> leaderboard) {

  /** Public leaderboard row derived from persisted survivor state; never exposes owner credentials. */
  public record LeaderboardEntry(
      int rank, String survivorId, String name, Status status, int strength,
      int discoveries, int harvests, int victories, int fishCaught, long totalScore, boolean self) {}

  /** Owned weapon choice and the stats shown in Main before equipping. */
  public record WeaponChoice(String id, String name, int damageBonus, int durability, int attackDelayMilliseconds) {
    public static WeaponChoice from(SurvivePackedWeapon item) {
      return new WeaponChoice(item.id(), item.weapon().displayName(), item.weapon().damageBonus(), item.durability(),
          item.weapon().attackDelayMilliseconds());
    }
  }

  /** Current enmity leader from the requesting fighter's perspective. */
  public record EnemyAttention(String survivorId, String name, boolean self) {}

  /** Public targeting identity only; it never authorizes control of the survivor. */
  public record Recipient(String survivorId, String name, boolean withinTradeRange) {}

  /** Terminal states keep a survivor visible but prevent further gameplay mutations. */
  public enum Status { EXPLORING, COMBAT, SLEEPING, DEAD, ESCAPED }

  /** The shared world's time of day; every survivor sees the same phase. */
  public enum Phase { DAY, DUSK, NIGHT }

  public SurviveSnapshot {
    survivors = List.copyOf(survivors);
    events = List.copyOf(events);
    actions = List.copyOf(actions);
    recipients = List.copyOf(recipients);
    packedWeapons = List.copyOf(packedWeapons);
    stats = stats == null ? SurviveStats.empty() : stats;
    leaderboard = leaderboard == null ? List.of() : List.copyOf(leaderboard);
  }
}
