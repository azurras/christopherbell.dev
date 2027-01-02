package dev.christopherbell.survive;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.christopherbell.survive.model.SurviveAction;
import dev.christopherbell.survive.model.SurviveEnemy;
import dev.christopherbell.survive.model.SurviveMovement;
import dev.christopherbell.survive.model.SurviveSnapshot.Status;
import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class SurvivePresenceTest {
  private final SurvivePresence presence = new SurvivePresence();
  private final Instant now = Instant.parse("2026-11-04T12:00:00Z");

  @Test
  void spawnsAtCampAndBoundsSpeedWithoutChangingNewerSequences() {
    var first = presence.pulse("alice", "Alice", Status.EXPLORING, move(50, 0, 1), now);
    assertEquals(0, first.self().x());
    var walked = presence.pulse("alice", "Alice", Status.EXPLORING, move(3, 0, 2), now.plusMillis(500));
    assertEquals(3, walked.self().x());
    var stale = presence.pulse("alice", "Alice", Status.EXPLORING, move(0, 0, 1), now.plusSeconds(1));
    assertEquals(3, stale.self().x());
    var teleport = presence.pulse("alice", "Alice", Status.EXPLORING, move(70, 0, 3), now.plusSeconds(1));
    assertEquals(3, teleport.self().x());
    assertFalse(teleport.accepted());
  }

  @Test
  void returnsOtherPublicSurvivorsAndExpiresIdlePresence() {
    presence.pulse("alice", "<Alice>", Status.EXPLORING, move(0, 0, 1), now);
    var bob = presence.pulse("bob", "Bob", Status.EXPLORING, move(0, 0, 1), now);
    assertEquals("alice", bob.others().getFirst().survivorId());
    assertEquals("<Alice>", bob.others().getFirst().name());
    assertEquals(2, bob.onlineCount());
    var later = presence.pulse("bob", "Bob", Status.EXPLORING, move(0, 0, 2), now.plusSeconds(31));
    assertTrue(later.others().isEmpty());
    assertEquals(1, later.onlineCount());
    assertEquals(0, later.self().x());
  }

  @Test
  void sendsNearbyPosesWithoutDroppingFarPlayersFromTheOnlineCount() {
    presence.pulse("scout", "Scout", Status.EXPLORING, move(0, 0, 0), now);
    for (int step = 1; step <= 10; step++) {
      presence.pulse("scout", "Scout", Status.EXPLORING, move(step * 6, 0, step), now.plusSeconds(step));
    }
    presence.pulse("scout", "Scout", Status.EXPLORING, move(64, 0, 11), now.plusSeconds(11));
    var atBoundary = presence.pulse("camp", "Camp", Status.EXPLORING, move(0, 0, 0), now.plusSeconds(11));
    assertEquals("scout", atBoundary.others().getFirst().survivorId());
    assertEquals(2, atBoundary.onlineCount());

    presence.pulse("scout", "Scout", Status.EXPLORING, move(66, 0, 12), now.plusSeconds(12));
    var outOfView = presence.pulse("camp", "Camp", Status.EXPLORING, move(0, 0, 1), now.plusSeconds(12));
    assertTrue(outOfView.others().isEmpty());
    assertEquals(2, outOfView.onlineCount());

    var rejected = presence.pulse("camp", "Camp", Status.EXPLORING, move(66, 0, 2), now.plusSeconds(13));
    assertFalse(rejected.accepted());
    assertTrue(rejected.others().isEmpty());
    assertEquals(2, rejected.onlineCount());
  }

  @Test
  void validatesFiniteBoundsAndStopsCombatMovement() {
    assertThrows(IllegalArgumentException.class, () -> move(Double.NaN, 0, 1));
    assertThrows(IllegalArgumentException.class, () -> move(90, 0, 1));
    assertThrows(IllegalArgumentException.class, () -> move(0, 0, -1));
    presence.pulse("alice", "Alice", Status.EXPLORING, move(0, 0, 1), now);
    var fighting = presence.pulse("alice", "Alice", Status.COMBAT, move(3, 0, 2), now.plusSeconds(1));
    assertEquals(0, fighting.self().x());
  }

  @Test
  void appliesLandmarksOnlyToSpatialSessionsAndFleeReturnsToCamp() {
    assertTrue(presence.permits("legacy", SurviveAction.GATHER, now));
    presence.pulse("alice", "Alice", Status.EXPLORING, move(0, 0, 1), now);
    assertFalse(presence.permits("alice", SurviveAction.GATHER, now));
    assertTrue(presence.permits("alice", SurviveAction.BUILD_SHELTER, now));
    double distance = Math.hypot(-24, -15);
    for (int step = 1; step <= 6; step++) {
      double traveled = Math.min(distance, step * 5);
      presence.pulse("alice", "Alice", Status.EXPLORING,
          move(-24 * traveled / distance, -15 * traveled / distance, step + 1), now.plusSeconds(step));
    }
    assertTrue(presence.permits("alice", SurviveAction.GATHER, now.plusSeconds(6)));
    presence.returnToCamp("alice");
    assertTrue(presence.permits("alice", SurviveAction.REST, now.plusSeconds(6)));
  }

  @Test
  void resumesAtLastVerifiedPoseAndHeadingAfterIdleTabOutWithinSession() {
    presence.pulse("alice", "Alice", Status.EXPLORING, move(0, 0, 1), now);
    presence.pulse("alice", "Alice", Status.EXPLORING, move(-6, -4, 0.5, 2), now.plusSeconds(2));
    var walked = presence.pulse("alice", "Alice", Status.EXPLORING, move(-12, -8, 1.25, 3), now.plusSeconds(4));
    assertTrue(walked.accepted());
    assertEquals(-12, walked.self().x());
    assertEquals(-8, walked.self().z());
    assertEquals(1.25, walked.self().heading());

    var returnedAt = now.plusSeconds(50);
    var resumed = presence.pulse("alice", "Alice", Status.EXPLORING, move(40, 40, 0.2, 4), returnedAt);
    assertTrue(resumed.accepted());
    assertEquals(-12, resumed.self().x());
    assertEquals(-8, resumed.self().z());
    assertEquals(1.25, resumed.self().heading());
    assertEquals(4, resumed.self().sequence());

    var nextStep = presence.pulse("alice", "Alice", Status.EXPLORING, move(-15, -8, 1.5, 5), returnedAt.plusSeconds(1));
    assertTrue(nextStep.accepted());
    assertEquals(-15, nextStep.self().x());
    assertEquals(-8, nextStep.self().z());
    assertEquals(1.5, nextStep.self().heading());

    var encounter = new SurviveWildlife.Animal("pine-wolf", SurviveEnemy.WOLF, -30, -20, 0, 7);
    var encounterResumed = presence.pulse("alice", "Alice", Status.COMBAT, move(0, 0, 0, 1),
        returnedAt.plusSeconds(50), encounter);
    assertTrue(encounterResumed.accepted());
    assertEquals(-30, encounterResumed.self().x());
    assertEquals(-20, encounterResumed.self().z());
    assertEquals(1.5, encounterResumed.self().heading());
    assertEquals(1, encounterResumed.self().sequence());
  }

  @Test
  void hidesTabbedOutPlayerFromOthersAfterVisibleTimeoutUntilTheyPulseAgain() {
    presence.pulse("alice", "Alice", Status.EXPLORING, move(0, 0, 1), now);
    presence.pulse("alice", "Alice", Status.EXPLORING, move(6, 0, 0.75, 2), now.plusSeconds(1));
    var bobInitial = presence.pulse("bob", "Bob", Status.EXPLORING, move(0, 0, 1), now.plusSeconds(1));
    assertEquals(1, bobInitial.others().size());
    assertEquals(2, bobInitial.onlineCount());

    var bobWhileAliceHidden = presence.pulse("bob", "Bob", Status.EXPLORING, move(0, 0, 2), now.plusSeconds(32));
    assertTrue(bobWhileAliceHidden.others().isEmpty());
    assertEquals(1, bobWhileAliceHidden.onlineCount());

    var aliceReturned = presence.pulse("alice", "Alice", Status.EXPLORING, move(6, 0, 0.75, 3), now.plusSeconds(33));
    assertTrue(aliceReturned.accepted());
    assertEquals(6, aliceReturned.self().x());
    assertEquals(0.75, aliceReturned.self().heading());
    assertEquals(2, aliceReturned.onlineCount());

    var bobAfterReturn = presence.pulse("bob", "Bob", Status.EXPLORING, move(0, 0, 3), now.plusSeconds(34));
    assertEquals(1, bobAfterReturn.others().size());
    assertEquals(6, bobAfterReturn.others().getFirst().x());
    assertEquals(2, bobAfterReturn.onlineCount());
  }

  @Test
  void resetsToCampAfterSessionTimeoutExpires() {
    presence.pulse("alice", "Alice", Status.EXPLORING, move(0, 0, 1), now);
    presence.pulse("alice", "Alice", Status.EXPLORING, move(6, 0, 1.1, 2), now.plusSeconds(1));
    var walked = presence.pulse("alice", "Alice", Status.EXPLORING, move(12, 0, 1.1, 3), now.plusSeconds(2));
    assertEquals(12, walked.self().x());

    var expired = presence.pulse("alice", "Alice", Status.EXPLORING, move(12, 0, 1.1, 4),
        now.plusSeconds(2).plus(Duration.ofHours(2)).plusSeconds(1));
    assertTrue(expired.accepted());
    assertEquals(0, expired.self().x());
    assertEquals(0, expired.self().z());
    assertEquals(0, expired.self().heading());
  }

  @Test
  void evaluatesLandmarkPermitsAgainstPreservedPoseUntilSessionExpires() {
    presence.pulse("alice", "Alice", Status.EXPLORING, move(0, 0, 1), now);
    double distance = Math.hypot(-24, -15);
    for (int step = 1; step <= 6; step++) {
      double traveled = Math.min(distance, step * 5);
      presence.pulse("alice", "Alice", Status.EXPLORING,
          move(-24 * traveled / distance, -15 * traveled / distance, step + 1), now.plusSeconds(step));
    }
    var idleAt = now.plusSeconds(45);
    assertTrue(presence.permits("alice", SurviveAction.GATHER, idleAt));
    assertFalse(presence.permits("alice", SurviveAction.REST, idleAt));
    assertFalse(presence.permits("alice", SurviveAction.TALK_WAYSTATION, idleAt));

    var expiredAt = now.plusSeconds(6).plus(Duration.ofHours(2)).plusSeconds(1);
    assertFalse(presence.permits("alice", SurviveAction.GATHER, expiredAt));
    assertTrue(presence.permits("alice", SurviveAction.REST, expiredAt));
  }

  private static SurviveMovement move(double x, double z, long sequence) {
    return move(x, z, 0, sequence);
  }

  private static SurviveMovement move(double x, double z, double heading, long sequence) {
    return new SurviveMovement(x, z, heading, sequence);
  }
}
