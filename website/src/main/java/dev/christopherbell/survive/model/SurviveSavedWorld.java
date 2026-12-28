package dev.christopherbell.survive.model;

import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.data.annotation.Id;
import org.springframework.data.annotation.Version;
import dev.christopherbell.survive.model.SurviveSnapshot.Status;

/**
 * One bounded durable world; replacing it commits every affected inventory and camp together.
 * {@code settledBoundaries} counts the nightfalls and dawns already applied. It is null until the
 * first settlement, including in worlds saved before the day-night clock existed.
 */
public record SurviveSavedWorld(@Id String id, @Version Long version, long revision,
    int shelters, int boats, List<String> events, List<Player> players, Long settledBoundaries,
    Long activeRaidNight, List<SurviveParty> parties, List<SurviveFieldFight> fieldFights,
    List<SurviveTrade> trades) {
  /** Compatibility constructor for callers with no saved trades. */
  public SurviveSavedWorld(String id, Long version, long revision, int shelters, int boats, List<String> events,
      List<Player> players, Long settledBoundaries, Long activeRaidNight, List<SurviveParty> parties,
      List<SurviveFieldFight> fieldFights) {
    this(id, version, revision, shelters, boats, events, players, settledBoundaries, activeRaidNight, parties,
        fieldFights, List.of());
  }

  public SurviveSavedWorld {
    if (!"shared".equals(id) || version != null && version < 0 || revision < 0
        || shelters < 0 || shelters > 1000 || boats < 0 || boats > 1000) {
      throw new IllegalArgumentException("Saved camp values are invalid.");
    }
    events = List.copyOf(events);
    players = List.copyOf(players);
    parties = parties == null ? List.of() : List.copyOf(parties);
    fieldFights = fieldFights == null ? List.of() : List.copyOf(fieldFights);
    trades = trades == null ? List.of() : List.copyOf(trades);
    var tradeParticipants = new HashSet<String>();
    var tradeIds = new HashSet<String>();
    if (trades.size() > 500 || trades.stream().anyMatch(trade -> !tradeIds.add(trade.id())
        || !tradeParticipants.add(trade.senderId()) || !tradeParticipants.add(trade.recipientId()))) {
      throw new IllegalArgumentException("Saved trades exceed their bounds or overlap.");
    }
    var fieldRoutes = new HashSet<String>();
    var fieldFighters = new HashSet<String>();
    if (fieldFights.size() > 5 || fieldFights.stream().anyMatch(fight -> !fieldRoutes.add(fight.routeId())
        || !fight.fighters().stream().allMatch(fieldFighters::add))) {
      throw new IllegalArgumentException("Saved field encounters overlap or exceed their bounds.");
    }
    if (events.size() > 30 || players.size() > 1000
        || events.stream().anyMatch(event -> event.length() > 1024)) {
      throw new IllegalArgumentException("Saved world exceeds its bounds.");
    }
    var owners = new HashSet<String>();
    var survivorIds = new HashSet<String>();
    var partyIds = new HashSet<String>();
    var partyParticipants = new HashSet<String>();
    if (parties.size() > 500 || parties.stream().anyMatch(party -> !partyIds.add(party.id())
        || !partyParticipants.add(party.inviterId()) || !partyParticipants.add(party.inviteeId()))) {
      throw new IllegalArgumentException("Saved parties exceed their bounds or overlap.");
    }
    for (var player : players) {
      String owner = player.accountId() == null ? "guest:" + player.token() : "account:" + player.accountId();
      if (!owners.add(owner) || !survivorIds.add(player.survivorId())) {
        throw new IllegalArgumentException("Saved world contains duplicate survivors.");
      }
    }
    long fighters = players.stream().filter(player -> player.enemy() == SurviveEnemy.RAIDER).count();
    if (fighters > 1 || activeRaidNight == null && fighters != 0
        || activeRaidNight != null && (settledBoundaries == null || Math.floorMod(settledBoundaries, 2) != 1
            || activeRaidNight != Math.floorDiv(settledBoundaries, 2))) {
      throw new IllegalArgumentException("Saved raid progress is invalid.");
    }
  }

  /** New worlds have no durable version until their first successful insert. */
  public static SurviveSavedWorld empty() {
    return new SurviveSavedWorld("shared", null, 0, 0, 0, List.of(), List.of(), null, null, List.of(), List.of());
  }

  /**
   * Private ownership and all character progress; never serialized as an HTTP response.
   * Fields added with the day-night clock are boxed so survivors saved before them load with
   * their defaults: full hunger, no stone or weapon, a hog for any fight in progress, awake and
   * not guarding.
   */
  public record Player(String accountId, String token, String survivorId, String name,
      Instant lastSeen, int health, int strength, int stamina, int experience,
      int experienceToNextLevel, int wood, int food, int enemyHealth, Status status,
      long revision, String message, Integer stone, Integer hunger, SurviveEnemy enemy,
      SurviveWeapon weapon, Integer weaponDurability, Boolean guarding, Instant sleptAt, Boolean struckFirst,
      Instant nextStrikeAt, Integer tacticalPoints, Boolean defending, String combatOutcome,
      Integer activeFullnessMilliseconds, SurviveWaystation.Assignment waystationAssignment,
      List<SurvivePackedWeapon> packedWeapons, SurviveStrike lastStrike, SurviveFishing fishing, Integer packExpansions,
      SurviveStats stats) {
    /** Compatibility constructor for legacy callers and documents saved before persistent stats existed. */
    public Player(String accountId, String token, String survivorId, String name,
        Instant lastSeen, int health, int strength, int stamina, int experience,
        int experienceToNextLevel, int wood, int food, int enemyHealth, Status status,
        long revision, String message, Integer stone, Integer hunger, SurviveEnemy enemy,
        SurviveWeapon weapon, Integer weaponDurability, Boolean guarding, Instant sleptAt, Boolean struckFirst,
        Instant nextStrikeAt, Integer tacticalPoints, Boolean defending, String combatOutcome,
        Integer activeFullnessMilliseconds, SurviveWaystation.Assignment waystationAssignment,
        List<SurvivePackedWeapon> packedWeapons, SurviveStrike lastStrike, SurviveFishing fishing, Integer packExpansions) {
      this(accountId, token, survivorId, name, lastSeen, health, strength, stamina, experience,
          experienceToNextLevel, wood, food, enemyHealth, status, revision, message, stone, hunger, enemy,
          weapon, weaponDurability, guarding, sleptAt, struckFirst, nextStrikeAt, tacticalPoints, defending,
          combatOutcome, activeFullnessMilliseconds, waystationAssignment, packedWeapons, lastStrike, fishing,
          packExpansions, null);
    }

    public static final int MAX_PACK_EXPANSIONS = 4;

    public static int packCapacity(int expansions) {
      return 10 + 5 * expansions;
    }

    public Player {
      stats = stats == null ? SurviveStats.empty() : stats;
      packExpansions = packExpansions == null ? 0 : packExpansions;
      stone = stone == null ? 0 : stone;
      hunger = hunger == null ? 10 : hunger;
      enemy = enemy == null && status == Status.COMBAT ? SurviveEnemy.HOG : enemy;
      weaponDurability = weaponDurability == null ? 0 : weaponDurability;
      guarding = guarding != null && guarding;
      struckFirst = struckFirst != null && struckFirst;
      tacticalPoints = tacticalPoints == null ? 0 : tacticalPoints;
      defending = defending != null && defending;
      activeFullnessMilliseconds = activeFullnessMilliseconds == null ? 0 : activeFullnessMilliseconds;
      waystationAssignment = waystationAssignment == null ? SurviveWaystation.Assignment.AVAILABLE : waystationAssignment;
      packedWeapons = packedWeapons == null ? List.of() : List.copyOf(packedWeapons);
      UUID.fromString(survivorId);
      if (accountId == null) {
        UUID.fromString(token);
      }
      else if (accountId.isBlank() || accountId.length() > 128 || token != null) {
        throw new IllegalArgumentException("Saved survivor ownership is invalid.");
      }
      boolean weaponIsInvalid = weapon == null
          ? weaponDurability != 0
          : weaponDurability < 1 || weaponDurability > weapon.durability();
      if (name == null || name.isBlank() || name.length() > 32
          || name.codePoints().anyMatch(Character::isISOControl) || lastSeen == null
          || health < 0 || health > 10 || strength < 2 || strength > 20
          || stamina != strength + 8 || experience < 0 || experienceToNextLevel < 1
          || experienceToNextLevel != (1 << (strength - 2)) || experience >= experienceToNextLevel
          || wood < 0 || food < 0 || stone < 0 || packExpansions < 0 || packExpansions > MAX_PACK_EXPANSIONS
          || (long) wood + food + stone + packedWeapons.size() > packCapacity(packExpansions)
          || packedWeapons.stream().map(SurvivePackedWeapon::id).distinct().count() != packedWeapons.size()
          || hunger < 0 || hunger > 10 || status == null || (status == Status.DEAD) != (health == 0)
          || activeFullnessMilliseconds < 0 || activeFullnessMilliseconds >= 300_000
          || (status == Status.COMBAT) != (enemy != null) || (status == Status.COMBAT) != (enemyHealth > 0)
          || enemy != null && enemyHealth > enemy.health() || weaponIsInvalid
          || (status == Status.SLEEPING) != (sleptAt != null) || guarding && status != Status.EXPLORING
          || nextStrikeAt != null && status != Status.COMBAT || defending && nextStrikeAt == null
          || fishing != null && status != Status.EXPLORING
          || tacticalPoints < 0 || tacticalPoints > 300 || combatOutcome != null && combatOutcome.length() > 1024
          || revision < 0 || lastStrike != null && lastStrike.revision() > revision
          || message == null || message.length() > 1024) {
        throw new IllegalArgumentException("Saved survivor progress is invalid.");
      }
    }
  }
}
