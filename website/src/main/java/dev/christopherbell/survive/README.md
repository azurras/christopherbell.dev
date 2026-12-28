# Survive

Java browser adaptation of [azurras/survive](https://github.com/azurras/survive),
inspected at `24d50be92e1609e6e983b7dda9231bd77777b3d1`.
Survive and the ported gameplay in this package are distributed under the MIT
license, which is served at `/licenses/survive-MIT.txt`. No Python process is used.

## One authoritative world

Nearby player appearances include confirmed health so observers can show a brief torso recoil
when consecutive combat updates report damage. First appearance, reconnect and noncombat
health changes establish a baseline instead of replaying a hit. This adds no saved state or write.

The private party view carries the accepted partner's confirmed HP and TP for the
viewport vitals panel. Invitations carry no vitals. The existing game snapshot poll
updates the row even when the partner is beyond nearby pose distance.

`SurviveService` restores one shared durable world for every operation and commits
a versioned replacement after successful commands. Movement pulses can reuse
the last immutable snapshot after Mongo confirms the document still has that
version. Commands and status reads load the full document. Mongo stores the bounded world
as the additive `survive_world` kind in `application_runtime`, separate from the
historical cutover manifest. One replacement atomically saves both gift
inventories, all character progress, camp structures and the last 30 events.
Storage conflicts return 409 without replay; storage errors are never reported
as successful saves. Detached restoration prevents failed saves from leaking
speculative state into later responses. The same version check prevents multiple
application processes from silently overwriting each other's commands.

Logged-in accounts own one character by their stable authenticated account ID;
guest cookies cannot select an account character. GET resumes an existing
character across sessions and server restarts. Joining again resumes a living
account character; after death or escape it starts a replacement. Guest progress
is separate and is never automatically imported into an account. The snapshot's
`saved` flag identifies durable account ownership without exposing account IDs.

Temporary guests retain opaque session cookies and expire after two idle hours.
Inactive account characters remain saved but leave the active camp and recipient
list until resumed. Receiving supplies does not refresh presence. The world caps
all saved and guest characters at 1000 and structures at 1000 each. Account
deletion removes its embedded character with an optimistic version advance.
Public nicknames and journal events retain their existing public semantics.
Guests also share the durable camp; closing their browser can end their session.

## Browser contract

- `GET /api/survive/v1/game`: current survivor snapshot, or 204 before joining/after expiry.
- `POST /api/survive/v1/game`: `{ "name": "Chris" }` creates a guest or replaces it; creates an account character, resumes a living one, or replaces a terminal one.
- `POST /api/survive/v1/actions`: `{ "action": "GATHER", "revision": 0 }` applies a command.
- `POST /api/survive/v1/gifts`: `{ "recipientId": "public-uuid", "resource": "WOOD", "quantity": 2, "revision": 0 }` gives wood, food or stone to another survivor.
- `POST /api/survive/v1/party`: `{ "command": "INVITE", "targetId": "public-uuid" }` invites another active, exploring survivor. Accept, Decline, Cancel and Leave use the exact party ID returned by the server.

Main Menu → Party exposes two-player invitations and membership. Invitations expire
after two minutes. Either member can leave. The invitee alone can accept or decline,
and the inviter alone can cancel. Both survivors must be exploring to form the party.
Membership is saved with the world and the party view is private to its participants.
Changes appear in the chat log when the client receives them. Replacing or losing a
survivor ends their membership. Party members can join the same roaming fight in the 3D world.

Each snapshot includes a public `survivorId` separate from the private owner identity and
eligible `recipients` with public ID and name. The existing `survivors` names list
is retained. Public IDs cannot authorize actions. The giver and recipient must
both be exploring at camp; gifts of 1–10 wood, food or stone require sufficient supplies
and recipient space. All validation precedes the atomic transfer under the world
monitor. Both inventories and revisions change together, each player sees a
message and the journal records the gift. Receiving never extends idle expiry.
Replaced or expired IDs return 404; unavailable gifts return 400, stale sender
revisions 409. The UI retains recipient and amount selections during polling.

These exact method/path combinations permit guests and authenticated accounts; existing CSRF and rate limiting
remain enabled. For guests, a random opaque HttpOnly, SameSite=Strict session cookie identifies
the survivor, scoped to `/api/survive/v1`; HTTPS makes it Secure. Account identity overrides cookies. Tokens and account IDs are never
included in JSON or journal entries. Names and journal entries are public, so the
page asks players to use a nickname. Successful responses are no-store. Stale
survivor revisions return 409 without mutation; missing identities return 404,
unavailable actions and invalid names return 400, and full capacity returns 503.
GET refresh never applies a survivor command, but every request settles world
time first (see below), and a GET that commits presence also persists that
settlement. Clients must reconcile an uncertain command with GET and must never
automatically resend mutations.

## World time

`SurviveClock` derives a shared phase from the wall clock against a fixed epoch:
each 24-minute cycle has 14 minutes of day, 4 of dusk and 6 of night. Snapshots
carry `phase`, `day` and `secondsToNextPhase`; the browser counts down locally and
reads the world when the phase ends. No background job runs. Instead each service
entry point loads the world and calls `SurviveWorld.settleUntil(now)`, which applies
every nightfall raid and dawn since `settledBoundaries`, oldest first, and records
the new count in the same versioned document. The first settlement only starts the
count, so a world saved before the clock existed never replays its past. After a
long quiet spell only the latest three nights are applied and the journal notes the
gap. Settlement is deterministic, so a request that fails before committing simply
settles again next time with the same result.

## Mechanics

**Raids.** At nightfall, one armed raider approaches camp over 30 seconds. The
raid is announced in chat. The raider starts combat within seven metres. Defeat
the raider to repel the raid before the one-minute deadline. An active raid and
its combat progress survive a server restart.

If the raider survives the deadline, raid strength starts at 4 and rises by 2
each night of a seven-night week (to 16, then back to 4). Camp defense is the sum of
`1 + strength + weapon bonus` for every survivor who chose **Guard** at dusk. A
repelled raid rewards each guard with 1 food, or experience when full. Otherwise
raiders destroy one structure plus one per 3 points of shortfall, taking boats
first only while they outnumber shelters. Guard duty ends at dawn or on leaving camp.
Survivors can take damage in combat. Unoccupied camp structures remain at risk.

**Enemies and ambushes.** Hogs (5 health, bite 1, 1 food), wolves (8, 2, 1) and
bears (14, 3, 3) exist. Hunting keeps its 61% discovery; by day it finds hogs, at
dusk hogs or wolves, at night hogs, wolves or bears (50/35/15). Gathering and
hunting are first ambushed at 5%, 12% or 25% by phase. Defend blocks one bite and
fleeing costs the enemy's bite. Camp actions are never ambushed.

**Stone and weapons.** Gather stone succeeds 40% of the time and shares the
10-slot inventory. One private weapon slot holds a club (2 wood, +1, 8 uses),
stone axe (2 wood and 2 stone, +2, 12 uses, wood gathering 70%) or spear (3 wood
and 3 stone, +3, 12 uses, no bite on the first attack of each fight). Each attack
spends a use. The weapon breaks at zero. See Main equipment slot for crafting
and storage behavior.

**Sleep.** Each shelter has two beds. Sleep is available at dusk or night when a
bed is free; a sleeper can only Wake, recovering 1 health per 2 minutes asleep.
Dawn wakes every sleeper with full health. If a raid burns shelters, the latest
sleepers beyond the remaining beds wake with 2 damage. Rest still gives +2 health.

**Hunger.** Fullness runs from 10 to 0. Five minutes of awake, active play
spend one fullness. At zero, each subsequent five-minute interval costs one
health. The server counts gaps of up to 15 seconds between activity updates,
pauses the meter during sleep and preserves partial intervals across reconnects.
Sleep does not heal a starving survivor. Eating gives +5 fullness and +2 health.

Saved survivors from before these mechanics load with full hunger, no stone or
weapon, a hog for any fight in progress, awake and not guarding. New saved fields
are boxed so missing values decode as null and take those defaults.

### Original mechanics

Original starting health 10, strength 2, stamina 10, inventory capacity 10,
50% wood gathering, exponential skill XP, five-wood shelters, ten-wood boats,
61% hog discovery, hog health 5 and simultaneous attack exchanges are retained.
Strength/stamina progress together through gathering; strength caps at 20 to
bound arithmetic. Shelter/boat items become shared camp structures outside private
inventories. Victory awards food if inventory has room; shelters permit two-health
rests. Boats are consumed by one survivor's escape. Dead/escaped
survivors cannot act until replaced. These complete the Python game's unfinished
defend/run, food acquisition/consumption and boat goal.

Tests inject clock and percent rolls. `SurviveServiceTest` verifies shared camp,
private survivor state, expiry, capacity, validation and stale command rejection;
`SurviveWorldTest` covers mechanics; controller tests cover anonymous CSRF-protected HTTP behavior and the real bearer authentication filter. Saved-state tests cover restart, failed saves, competing processes and account/guest isolation. UI renders server snapshots with text nodes and polls every five
seconds while visible. JavaScript owns no gameplay rules.

`survive-scene.js` draws the camp as an SVG from the same snapshot: the sky by
phase, tents, boats, survivors, the player's gear and state, any enemy, and a
flash when the newest journal entry is a raid. Layers redraw only when their
inputs change. Its hotspots carry the same `data-action` values as the buttons and
share one click handler, which sends only actions the latest snapshot allows, one
request at a time. Hotspots are hidden from assistive technology because the
buttons are the accessible path; the SVG's label describes the scene. The scene
owns no rules: its phase lengths and animal health values only place the sun and
scale the health bar.

The page groups moves into Explore, Build (with a Craft submenu) and Camp menus
that list only moves the latest snapshot allows; in a fight, asleep or after the
game ends the action bar shows only that situation's moves. `survive-menus.js`
owns the menu-button keyboard behavior and keeps open menus valid across polls.
The world HUD shows HP and TP alongside the Chat log. The log shows shared world
events in the order they happened, plus local Check results and command errors.
Expand the log to review earlier lines without losing your place when new ones
arrive. Open the Main Menu to
inspect Status, Items, Equipment, Map, Camp & sharing, or Guide.
`survive-panel.js` remembers the camp and guide disclosures per browser
when storage allows. World refreshes keep menus in the player's chosen state.

## Shared 3D island

An active desktop 3D session fills the browser window. Main Menu → Show page
view restores the surrounding site. The join form and text fallback use page
view. Phone fullscreen and controller requirements still apply.

The browser renders original adventurer meshes, textured forest and terrain,
a weathered stone gate and shore details
with native WebGL and a third-person
camera. WASD/arrows walk, dragging rotates the camera, and Q/R turn it. Page Up,
Page Down and the mouse wheel zoom. Home resets the camera and L or keypad *
locks it onto a selected field or combat target. F8 selects the closest visible
creature or NPC. A camera lock follows that actor from the field into combat.
The controller right stick turns and
zooms. Clicking the left stick locks the target and the right stick resets the
camera. The gate north of camp leads through raised banks and over a stream to
the waystation, shown on the island map. Enter or E
opens the contextual Commands window, minus opens the Main Menu, and Escape
closes a window or stops walking. The map displays the current position and
landmarks without moving the player. The viewport shows the island calendar and
time of day. Pine forest (-24,-15), stone ridge (30,-12),
hunting grounds (-36,25), camp (0,0), boat shore (0,62) and the fishing bank
(-13,70) are landmarks. Click a roaming creature or its label, or cycle visible
targets with Tab, Shift+Tab, keypad 0, or the controller's left and right D-pad buttons.
Combat snapshots include the field encounter's route ID and position for both
solo and party encounters. Hunt, Engage and aggro keep that animal selected
through combat and Disengage. Text-only encounters have no field position.
Check reports its threat in chat. Engage within five metres to start timed
combat with the chosen creature. If it moves away or another player claims it,
the command fails without switching targets. Untargeted Hunt remains available
through the existing action path.
In a shared roaming fight, damage adds durable and fading enmity to the striker.
The next surviving exchange counters the living fighter with the highest combined
score. Ties favor the earlier participant. The target's guard can block the bite,
and taking damage reduces durable enmity. Fading points are evaluated at the actual
strike deadline, including catch-up. Both players get the counter result in chat.
The saved fight retains enmity and drops it when a fighter leaves or the enemy falls.
Old saves start with empty scores. Personal encounters retain their existing exchange.
Existing hunger, combat, weapons, day/night, raids, gifts and durable progress remain
Java-owned. Rendering does not award supplies. Saved characters and inventory retain
the existing Mongo representation; no position schema is added.

`POST /api/survive/v1/movement` accepts `{ "x": 0, "z": 0, "heading": 0, "sequence": 1 }`.
Cookie/account ownership resolves the survivor; IDs and names cannot select another
character. It returns `self`, `others`, `accepted`, `wildlife`, `encounter` and
`onlineCount`. Other player poses are sent within 64 metres of the acknowledged
position. The online count includes active players elsewhere on the island.
Visible players in `others` carry their equipped weapon type, engagement and
guard state from the settled world. An engaged player faces their known encounter.
The most recent strike cue is committed with the damage and only included in
presence for 1.4 seconds after the strike's effective time. Older saves have no
cue until their next strike. Presence never publishes old rounds as new swings.
The owner's game snapshot carries the same recent cue. Clients use it to distinguish
their own strike from damage dealt by a party member.
Coordinates are finite, inside
78 metres, with heading in radians and a nonnegative sequence. The server bounds
speed, rejects stale sequences and prevents movement outside EXPLORING. Pulses
normally avoid writes. A newly triggered encounter commits through the durable
world before claiming the animal. Locations
are process-local: the first pulse, reconnection after 30 idle seconds and application
restart spawn at camp, except active party fighters resume at their saved encounter.
At most 1000 poses are kept, with two-hour expiry; other
players disappear after 30 seconds without a pulse. This first release assumes one
application process. Multiple tabs sharing one character reconcile the same sequence.

Once on the island, existing command endpoints enforce landmark proximity under the
same service monitor. Flee relocates to camp after the durable action commits. Older
text clients keep their existing mechanics. `POST /api/survive/v1/movement/leave`
releases only the caller's pose for the accessible text fallback, without touching
saved progress. Both routes retain CSRF and no-store. Movement has a separate IP
quota from commands. Join or read `/game` before moving, including after an app
restart. Movement checks the last loaded durable owner index before taking the
world monitor or reading Mongo, then checks ownership again against the latest save.

Visible browsers pulse every 500 ms with one outstanding request and a four-second
timeout; hidden tabs pause, errors stop prediction and show adaptive backoff, and
remote positions interpolate. The movement quota refills 250 requests per five
seconds per IP. Commands and leave use the general mutation quota. Render geometry/pixel density are
bounded. WebGL failure exposes the prior illustration and action menus.

The adventurer and wildlife use authored models and a painted atlas. Asset requests
run independently of joining and movement. The renderer can draw procedural
actors when an asset is unavailable. See the island art credits for source and
conversion details.

## Targeted combat

In 3D, hogs roam passively and wolves and bears start combat within seven and
ten metres, respectively. The server evaluates only acknowledged poses against
shared routes. Hunt can reveal the nearest unclaimed animal within five metres.
The animal stays claimed until the encounter ends and then respawns after 35
seconds. Solo field routes and claims are process-local. The older text adventure still
uses its hunt and ambush rolls. Select the target, Check it, or Engage. Engaging starts a server-timed
exchange using the held weapon's delay. Bare hands take 3 seconds, clubs 3.2,
stone axes 3.8 and spears 4.2. Each automatic attack builds 50 TP up to 300.
Equipment and packed weapon details show the delay. Existing saved strike
deadlines finish at their saved time, then use the current weapon's cadence.
A weapon that breaks uses the bare-hand delay for the next strike.
Weapon skills spend 100 TP and restart the attack interval. Defend guards the
next exchange. Disengage stops automatic attacks and leaves the animal in place.
Flee ends the encounter at the existing cost. The text controls expose the same
server commands.

The saved attack deadline advances even when the player is away. The next
Survive world read or action resolves elapsed exchanges from their original
deadlines and saves the result before checking command revisions. The snapshot
reports time until the next strike, TP, guard state and the last combat outcome.
Legacy encounters load without an attack deadline and require Engage to start
the timer.

When a member of an accepted party uses Engage on a roaming animal or is
attacked by a roaming hostile, the world saves one claim and health pool. The
other member can Check and Engage that same animal within five metres.
Outsiders see the claim but cannot join it or Hunt it. The server resolves
automatic strikes by deadline, with join order breaking ties. The animal
retaliates against the attacker on a nonlethal strike. Disengage stops only
that player's timer, and Flee releases their place in the fight. The claim
resets if no fighters remain. A defeat ends both participants' encounters and
starts one saved 35-second respawn cooldown. The existing food drop is shared
without duplication, with the finisher receiving first claim and any remainder
going to the other contributing fighter if there is room. Night raids and text
combat retain their current rules.

In a party fight, Heavy Strike opens Impact if the enemy and opener survive.
A different fighter can close it with a club's Crushing Blow at least one
second and less than five seconds later. If the closing hit leaves the enemy
alive, Impact adds three damage. Each skill still spends 100 TP. Any weapon
skill consumes the previous opening, and Heavy Strike can start a new one.
The server saves the opener and time with the fight. Commands names the
equipped technique and chat announces the opening and completed chain.

## North Gate Patrol

Follow the North Gate road to the Waystation Keeper. Select the keeper or
open Commands within four metres and choose **Talk to Waystation Keeper**.
The server checks the survivor's acknowledged position. Talk accepts the
assignment, repeats the objective or turns it in, depending on progress.
Each survivor must accept first, land damage and survive a shared roaming
victory to receive credit. Return to the keeper for two food and one point
of experience. A full inventory defers the reward until two slots are free.
The server saves assignment stages with the survivor and awards the reward
once. Dialogue, credit and rewards appear in chat.

## Main equipment slot

Items lists the carried food, wood, stone and spare weapons. Sort by type
or name and select a row to inspect it. Use Food sends the existing Eat
command while the server allows it. Quantity and result come from the
confirmed snapshot and chat. The pack still holds ten units.

Open Equipment → Main to inspect and equip a spare weapon or remove the
equipped one. A first craft equips into an empty Main slot. Further crafts
go into the pack, where each spare uses one inventory unit. Equipping a spare
stows the previous weapon in the vacated space with its remaining durability.
Removing a weapon without a replacement requires a free unit. Changes are
available while exploring and use the existing actions endpoint and revision.
Equip uses the selected pack entry's ID as `targetId`.

## Fishing

Cast at the Fishing bank using Commands. The server saves the bite deadline two
seconds after the cast and accepts Reel In for the following five seconds from
an acknowledged position at the bank. A reel has a 60% chance to add one food
if there is inventory space. Leaving the bank, entering combat, cancelling
or missing the window ends the cast. Chat reports the result. Older saves
start with no line out. The text fallback keeps one-command fishing.

Active shared fighters receive the current enmity leader in their private
snapshot once the encounter has recorded damage. The viewport shows that
fighter in the vitals panel. The label reflects current enmity and may change
as it fades or a fighter leaves.

Items can permanently discard one supply or packed weapon after confirmation.
Camp pack upgrades cost four wood and two stone for five slots, up to thirty.
Older saves start with ten slots. Gathering, rewards and gifts use the
recipient's current capacity.

### Player trade

Open **Camp & sharing → Trade** to offer one stack of wood, food or stone for a different supply, or offer one packed weapon in exchange for supplies. The offer shows the exact weapon condition and acceptance transfers that copy with its remaining uses. The recipient sees the exact quantities and can accept, decline or counter with their own stack or packed weapon. A counteroffer retains the exact item originally offered and replaces the old terms. The original sender must review and accept the new offer. The sender can withdraw. An offer lasts two minutes and does not reserve stock. Each survivor can have one pending offer. Expired offers and offers whose partner leaves the camp roster release that slot automatically. Both players must be free to trade. On the island, they must be within five metres when proposing, countering or accepting an offer. Text-mode players share the camp. The Trade menu lists only partners in range and shows when an open offer is out of range. The server checks both inventories and their space after outgoing items are removed. Acceptance transfers both stacks in one versioned save. Offers and results appear in the participants' chat logs. Gifts remain available for one-way transfers.

Use **Add another item** to build a bundle of up to eight unique supply stacks or packed weapons. A counteroffer can exchange a bundle for the exact bundle originally offered. Acceptance validates the complete exchange against both packs before transferring any lot.

## Minimap compass, activity log, and leaderboard

The corner radar displays the 8x8 grid square, rounded metre coordinates (`X, Z m`), 8-wind heading, `N`/`E`/`S`/`W` compass marks, a distinct Waystation diamond marker, the Waystation Keeper when within radar range, party highlights, and wildlife markers.

`survive-log.js` provides a bounded 60-line ring buffer helper (`createActivityRingBuffer`), displays the live count badge (`<count> / 60`), renders all messages with `textContent`, and classifies events in strict priority order: `combat-in`, `combat-out`, `heal`, `party`, `fishing`, `phase`, `discovery`, and `system`.

Persistent survivor stats (`SurviveStats`: `discoveries`, `harvests`, `victories`, `fishCaught`) live inside each player entry of the existing `survive_world` document in `application_runtime` with zero new Mongo collections. Legacy documents missing `stats` default cleanly to zero. Counters saturate at `Integer.MAX_VALUE`. `SurviveLeaderboard` computes a deterministic top-10 ranking across all persisted survivors using score `5*victories + 3*discoveries + 2*fishCaught + harvests`, with tie-breaks by `victories`, `harvests`, `discoveries`, `fishCaught`, `strength`, `name` (case-insensitive then exact), and `survivorId`. Only public fields are exposed in `SurviveSnapshot.leaderboard`; credentials never enter the snapshot.
