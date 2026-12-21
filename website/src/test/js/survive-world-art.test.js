import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prepareActorArt } from '../../main/resources/static/js/survive-authored-actors.js';
import { createDynamicMesh } from '../../main/resources/static/js/survive-dynamic-mesh.js';
import { groundHeight, islandMesh, meshBuilder, MESH_VERTEX_FLOATS, SKY_MATERIAL, WAYSTATION_LANTERN } from '../../main/resources/static/js/survive-world-art.js';
import { createWorldRenderer, drawAmbientMotes, drawCombatEffect, drawTargetArrow, GLOW_MATERIAL } from '../../main/resources/static/js/survive-world-renderer.js';
import { cameraMatrix, fishingFloat, fishingPhase, LANDMARKS, projectPoint } from '../../main/resources/static/js/survive-world-model.js';
import { acceptRemoteStrike, actionPose, combatStance, enemyCountered, enemyCounterPose, enemyDefeated, enemyFallPose, receivedCombatDamage, hitRecoil } from '../../main/resources/static/js/survive-action-pose.js';
import { drawBoat, drawCampFlame, drawShelter } from '../../main/resources/static/js/survive-world-props.js';

test('dynamic frames upload the same vertices while reusing their allocated capacity', () => {
  const allocations = [];
  const uploads = [];
  const gl = {
    bindBuffer() {},
    bufferData(_target, bytes) { allocations.push(bytes); },
    bufferSubData(_target, _offset, vertices) { uploads.push(Array.from(vertices)); },
  };
  const dynamic = createDynamicMesh(gl, {});
  const streamed = meshBuilder(undefined, dynamic.append);
  const ordinary = meshBuilder();
  const draw = mesh => mesh.triangle([0, 0, 0], [0, 1, 0], [1, 0, 0], [0.3, 0.5, 0.7]);
  draw(ordinary);
  for (let frame = 0; frame < 2; frame++) {
    dynamic.reset();
    draw(streamed);
    assert.equal(dynamic.upload(), ordinary.vertices.length);
  }
  assert.equal(allocations.length, 1);
  const expected = Array.from(new Float32Array(ordinary.vertices));
  assert.deepEqual(uploads, [expected, expected]);
});

test('the renderer draws the full scenery from one static upload across frames', () => {
  const staticUploads = [];
  const draws = [];
  const deletedBuffers = [];
  let boundBuffer;
  const gl = new Proxy({
    STATIC_DRAW: 0x88E4,
    createBuffer: () => ({}),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    bindBuffer(_target, buffer) { boundBuffer = buffer; },
    bufferData(_target, data, usage) {
      if (usage === this.STATIC_DRAW) {
        assert.ok(data instanceof Float32Array);
        staticUploads.push({ buffer: boundBuffer, count: data.length / MESH_VERTEX_FLOATS });
      }
    },
    drawArrays(_mode, _first, count) { draws.push({ buffer: boundBuffer, count }); },
    deleteBuffer(buffer) { deletedBuffers.push(buffer); },
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const canvas = { clientWidth: 1200, clientHeight: 720, getContext: () => gl,
    ownerDocument: { defaultView: { Image: class {} } } };
  const renderer = createWorldRenderer(canvas);
  try {
    const position = { x: 0, z: -9, heading: Math.PI };
    const world = { status: 'EXPLORING', phase: 'DAY', shelters: 0, boats: 0 };
    renderer.draw(position, 0, world, [], 0, []);
    renderer.draw(position, 0.12, world, [], 1, []);
  } finally {
    renderer.dispose();
  }
  assert.equal(staticUploads.length, 1);
  const [scenery] = staticUploads;
  assert.equal(scenery.count, islandMesh().vertices.length / MESH_VERTEX_FLOATS);
  assert.deepEqual(draws.filter(draw => draw.buffer === scenery.buffer), [scenery, scenery]);
  assert.ok(deletedBuffers.includes(scenery.buffer));
});

test('authored actors draw bounded texture coordinates and animate with the equipped tool', () => {
  const asset = kind => JSON.parse(readFileSync(new URL(`../../main/resources/static/images/survive/${kind}.json`, import.meta.url), 'utf8'));
  const actorArt = {
    adventurer: prepareActorArt(asset('adventurer'), { adventurer: true }),
    boar: prepareActorArt(asset('boar')),
    wolf: prepareActorArt(asset('wolf')),
    bear: prepareActorArt(asset('bear')),
  };
  for (const model of Object.values(actorArt)) {
    assert.notDeepEqual(model.poses.walk[0], model.poses.walk[3]);
  }
  assert.notDeepEqual(actorArt.adventurer.poses.strike[0], actorArt.adventurer.poses.strike[5]);
  const scene = (seconds, action) => {
    const mesh = meshBuilder(actorArt);
    mesh.avatar(8, 9, 0.4, [0.24, 0.31, 0.42], 'EXPLORING', 1, 'AXE', action, true, seconds);
    mesh.animal(20, -15, 'HOG', 1, 0.7, 1, 0, false, seconds);
    mesh.animal(22, -15, 'WOLF', 1, 0.7, 1, 0, false, seconds);
    mesh.animal(24, -15, 'BEAR', 1.6, 0.7, 1, 0, false, seconds);
    return mesh.vertices;
  };
  const walking = scene(0.2);
  const mining = scene(0.2, actionPose({ action: 'GATHER_STONE', ageSeconds: 0.6 }));
  assert.notDeepEqual(walking, scene(0.36));
  assert.notDeepEqual(walking, mining);
  assert.ok(mining.every(Number.isFinite));
  let texturedCorners = 0;
  for (let index = 6; index < mining.length; index += MESH_VERTEX_FLOATS) {
    if (mining[index] !== 12) continue;
    texturedCorners++;
    assert.ok(mining[index + 1] >= 0 && mining[index + 1] <= 1);
    assert.ok(mining[index + 2] >= 0 && mining[index + 2] <= 1);
  }
  assert.equal(texturedCorners, (2335 + 1144 + 1348 + 929) * 3);
});

test('the adventurer reshaping keeps clip topology and hand attachments', () => {
  const raw = JSON.parse(readFileSync(new URL('../../main/resources/static/images/survive/adventurer.json', import.meta.url), 'utf8'));
  const baseline = prepareActorArt(raw);
  const refined = prepareActorArt(raw, { adventurer: true });
  assert.deepEqual(refined.triangles.map(({ indices, uv }) => ({ indices, uv })), baseline.triangles);
  for (const [clip, frames] of Object.entries(refined.poses)) {
    assert.equal(frames.length, baseline.poses[clip].length);
    assert.equal(frames[0].length, baseline.poses[clip][0].length);
  }
  const feet = baseline.poses.idle[0].findIndex((value, index) => index % 3 === 1 && value === 0);
  assert.ok(feet >= 0);
  assert.equal(refined.poses.idle[0][feet], 0);
  assert.ok(refined.hands.strike[0][1] > baseline.hands.strike[0][1]);
});

test('the adventurer face has nose and chin relief in each baked animation', () => {
  const asset = JSON.parse(readFileSync(new URL('../../main/resources/static/images/survive/adventurer.json', import.meta.url), 'utf8'));
  const noseTip = 466;
  const chin = 1175;
  const lowerLip = 1176;
  const underNose = 1177;
  const position = (frame, index) => frame.slice(index * 3, index * 3 + 3);
  const distance = (a, b) => Math.hypot(...a.map((coordinate, axis) => coordinate - b[axis]));
  const rest = asset.poses.idle[0];
  assert.ok(rest[noseTip * 3 + 2] - rest[underNose * 3 + 2] >= 40);
  assert.ok(rest[lowerLip * 3 + 1] - rest[chin * 3 + 1] >= 65);
  const corners = asset.faces.filter(vertex => vertex === underNose);
  assert.ok(corners.length >= 4);
  const chinToNose = distance(position(rest, chin), position(rest, noseTip));
  for (const frames of Object.values(asset.poses)) {
    for (const frame of frames) {
      assert.ok(Math.abs(distance(position(frame, chin), position(frame, noseTip)) - chinToNose) < 22);
    }
  }
});

test('the adventurer has layered shoulder rims and full boot soles', () => {
  const url = new URL('../../main/resources/static/images/survive/adventurer.json', import.meta.url);
  const asset = JSON.parse(readFileSync(url, 'utf8'));
  const rest = asset.poses.idle[0];
  const coordinate = (vertex, axis) => rest[vertex * 3 + axis];
  assert.ok(Math.max(...Array.from({ length: 256 }, (_, index) => Math.abs(coordinate(919 + index, 0)))) < 596);
  assert.ok(coordinate(115, 2) > 242);
  assert.equal(coordinate(115, 1), 1);
  const atlasUVs = Array.from({ length: asset.uv.length / 2 }, (_, corner) =>
    [asset.uv[corner * 2], asset.uv[corner * 2 + 1]].map(axis => Math.round(axis * 1024 / 32767)));
  assert.ok(atlasUVs.some(([u, v]) => u === 512 && v === 52));
  assert.ok(atlasUVs.some(([u, v]) => u === 512 && v === 132));
  assert.ok(asset.faces.some(vertex => vertex >= 1189));
  for (const frames of Object.values(asset.poses)) {
    assert.ok(frames.every(frame => frame.length === rest.length));
  }
});

test('contoured torso plates and belt stay attached through baked clips', () => {
  const url = new URL('../../main/resources/static/images/survive/adventurer.json', import.meta.url);
  const asset = JSON.parse(readFileSync(url, 'utf8'));
  const firstTorsoDetail = 1225;
  const rest = asset.poses.idle[0];
  const firstBandCenter = (firstTorsoDetail + 2) * 3;
  assert.ok(rest[firstBandCenter + 2] > 200);
  assert.ok(rest[firstBandCenter + 1] > 1470 && rest[firstBandCenter + 1] < 1730);
  const chartSize = asset.uv.length / 2;
  assert.equal(chartSize, asset.faces.length);
  assert.ok(asset.faces.some(vertex => vertex >= firstTorsoDetail));
  for (const frames of Object.values(asset.poses)) {
    assert.ok(frames.every(frame => frame.length === rest.length && Number.isInteger(frame[firstBandCenter])));
  }
  assert.notDeepEqual(asset.poses.idle[0].slice(firstBandCenter, firstBandCenter + 3),
    asset.poses.fish[2].slice(firstBandCenter, firstBandCenter + 3));
});

test('authored lighting interpolates across triangle corners without adding vertices', () => {
  const mesh = meshBuilder();
  mesh.triangle([0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 1], 12,
    [[0, 0], [0, 1], [1, 0]], [0.76, 0.89, 1]);
  assert.equal(mesh.vertices.length, 3 * MESH_VERTEX_FLOATS);
  assert.deepEqual(mesh.vertices.filter((_, index) => index % MESH_VERTEX_FLOATS === 3), [0.76, 0.89, 1]);

  const raw = {
    faces: [0, 1, 2, 1, 0, 3, 0, 2, 4],
    uv: Array(18).fill(0),
    poses: { idle: [[0, 0, 0, 1000, 0, 0, 0, 0, 1000, 0, 500, -1000, 0, 1000, 0]] },
    hands: {},
  };
  const [flat, tilted, crease] = prepareActorArt(raw, { adventurer: true }).triangles;
  assert.equal(flat.shades[0], tilted.shades[1]);
  assert.equal(flat.shades[1], tilted.shades[0]);
  assert.notEqual(flat.shades[0], crease.shades[0]);
});

test('adventurer skin has continuous shading across the nose and jaw', () => {
  const asset = JSON.parse(readFileSync(new URL('../../main/resources/static/images/survive/adventurer.json', import.meta.url), 'utf8'));
  const model = prepareActorArt(asset, { adventurer: true });
  for (const vertex of [466, 1175, 1177]) {
    const shades = model.triangles.flatMap(triangle =>
      triangle.indices.flatMap((index, corner) => index === vertex ? [triangle.shades[corner]] : []));
    assert.ok(shades.length > 2);
    assert.ok(shades.every(shade => shade === shades[0] && shade >= 0.85 && shade <= 1));
  }
});

test('enemy motion requires a confirmed bite or guard and winds back before lunging', () => {
  const previous = { status: 'COMBAT', survivorId: 'scout', enemy: 'WOLF', revision: 4, health: 8, enemyHealth: 6 };
  const afterStrike = { ...previous, revision: 5, enemyHealth: 4 };
  assert.equal(enemyCountered(previous, afterStrike), false);
  assert.equal(enemyCountered(previous, { ...afterStrike, health: 6 }), true);
  assert.equal(enemyCountered({ ...previous, defending: true }, { ...afterStrike, defending: false }), true);
  assert.equal(enemyCountered(previous, { ...afterStrike, survivorId: 'other', health: 6 }), false);
  assert.ok(enemyCounterPose(0.11).forward < 0);
  assert.ok(enemyCounterPose(0.43).forward > 0);
  assert.equal(enemyCounterPose(0.43).recoil, 0);
  assert.equal(enemyCounterPose(0.11, true).recoil, 0);
  assert.ok(enemyCounterPose(0.43, true).recoil > 0.8);
  assert.equal(enemyCounterPose(0.76), null);
});

test('a remote strike is played once despite repeated or out-of-order presence responses', () => {
  const strike = { revision: 14, weapon: 'CLUB', weaponSkill: true };
  const observed = acceptRemoteStrike(undefined, strike, 10);
  assert.deepEqual(observed, { ...strike, receivedAtSeconds: 10 });
  assert.equal(acceptRemoteStrike(observed, strike, 10.5), observed);
  assert.equal(acceptRemoteStrike(observed, { revision: 12 }, 11), observed);
  assert.equal(acceptRemoteStrike(observed, null, 11.5), observed);
  assert.equal(acceptRemoteStrike(observed, { ...strike, revision: 15 }, 12).receivedAtSeconds, 12);
});

test('only a consecutive confirmed combat health loss starts a remote hit reaction', () => {
  const before = { survivorId: 'fighter', status: 'COMBAT', appearance: { health: 10 } };
  const hit = { ...before, appearance: { health: 8 } };
  assert.equal(receivedCombatDamage(before, hit), true);
  assert.equal(receivedCombatDamage(hit, hit), false);
  assert.equal(receivedCombatDamage(hit, before), false);
  assert.equal(receivedCombatDamage(null, hit), false);
  assert.equal(receivedCombatDamage({ ...before, survivorId: 'other' }, hit), false);
  assert.equal(receivedCombatDamage({ ...before, status: 'EXPLORING' }, hit), false);
  assert.equal(receivedCombatDamage(before, { ...hit, status: 'EXPLORING' }), false);
  for (const health of [undefined, null, '8', NaN, -1, 8.5]) {
    assert.equal(receivedCombatDamage(before, { ...hit, appearance: { health } }), false);
    assert.equal(receivedCombatDamage({ ...before, appearance: { health } }, hit), false);
  }
  assert.ok(hitRecoil(0.25) > 0.8);
  assert.equal(hitRecoil(0), 0);
  for (const age of [-1, 0.65, 10, undefined, NaN]) assert.equal(hitRecoil(age), 0);
});

test('a landed bite moves the authored torso without sliding the feet', () => {
  const raw = JSON.parse(readFileSync(new URL('../../main/resources/static/images/survive/adventurer.json', import.meta.url), 'utf8'));
  const actorArt = { adventurer: prepareActorArt(raw, { adventurer: true }) };
  const draw = recoil => {
    const mesh = meshBuilder(actorArt);
    mesh.avatar(0, 0, 0, [0.24, 0.31, 0.42], 'COMBAT', 0, 'CLUB',
      { kind: 'ready', progress: 0.5, weight: 0.75, recoil });
    return mesh.vertices;
  };
  const ready = draw(0);
  const hit = draw(1);
  let torsoRetreat = false;
  for (let index = 0; index < ready.length; index += MESH_VERTEX_FLOATS) {
    if (ready[index + 1] < 0.5) assert.deepEqual(hit.slice(index, index + 3), ready.slice(index, index + 3));
    if (ready[index + 1] > 1.9 && hit[index + 2] < ready[index + 2] - 0.2) torsoRetreat = true;
  }
  assert.ok(torsoRetreat);
});

test('confirmed personal and party wins leave a short fall without animating flee or defeat', () => {
  const fighting = { survivorId: 'scout', status: 'COMBAT', revision: 9 };
  const exit = { survivorId: 'scout', status: 'EXPLORING', revision: 10 };
  assert.equal(enemyDefeated(fighting, { ...exit, combatOutcome: 'You defeated the hog.' }), true);
  assert.equal(enemyDefeated(fighting, { ...exit, combatOutcome: 'Your party won the fight. You gained 1 food.' }), true);
  assert.equal(enemyDefeated(fighting, { ...exit, combatOutcome: 'You fled from the hog.' }), false);
  assert.equal(enemyDefeated(fighting, { ...exit, status: 'DEAD' }), false);
  assert.equal(enemyDefeated(fighting, { ...exit, survivorId: 'other', combatOutcome: 'You defeated the hog.' }), false);
  assert.equal(enemyFallPose(0.18).weight, 0);
  assert.ok(enemyFallPose(0.61).weight > 0.5);
  assert.equal(enemyFallPose(0.8).weight, 1);
  assert.ok(enemyFallPose(1.02).sink > 0.5);
  assert.equal(enemyFallPose(1.18), null);
});

test('authored wildlife rolls to the ground without changing its texture coordinates', () => {
  const raw = JSON.parse(readFileSync(new URL('../../main/resources/static/images/survive/boar.json', import.meta.url), 'utf8'));
  const draw = fall => {
    const mesh = meshBuilder({ boar: prepareActorArt(raw) });
    mesh.animal(0, 0, 'HOG', 1, 0, 0, 0, true, 0, fall);
    return mesh.vertices.filter((_, index, vertices) => vertices[index - index % MESH_VERTEX_FLOATS + 6] === 12);
  };
  const standing = draw(enemyFallPose(0));
  const fallen = draw(enemyFallPose(0.8));
  const heights = mesh => mesh.filter((_, index) => index % MESH_VERTEX_FLOATS === 1);
  assert.ok(Math.max(...heights(fallen)) < Math.max(...heights(standing)) * 0.7);
  assert.deepEqual(fallen.filter((_, index) => index % MESH_VERTEX_FLOATS > 6),
    standing.filter((_, index) => index % MESH_VERTEX_FLOATS > 6));
});

test('an engaged stance moves the equipped spear from the back to the hand', () => {
  const asset = JSON.parse(readFileSync(new URL('../../main/resources/static/images/survive/adventurer.json', import.meta.url), 'utf8'));
  const actorArt = { adventurer: prepareActorArt(asset, { adventurer: true }) };
  const draw = action => {
    const mesh = meshBuilder(actorArt);
    mesh.avatar(0, 0, 0, [0.24, 0.31, 0.42], 'COMBAT', 0, 'SPEAR', action);
    return mesh.vertices;
  };
  assert.equal(combatStance(false, true), null);
  const idle = draw(combatStance(false));
  const ready = draw(combatStance(true));
  const guard = draw(combatStance(true, true));
  assert.equal(ready.length, idle.length);
  assert.notDeepEqual(ready, idle);
  assert.notDeepEqual(ready, guard);
  assert.ok(ready.every(Number.isFinite));
});

test('the rendered island has finite geometry within its static triangle budget', () => {
  const { vertices } = islandMesh();
  const triangleSize = MESH_VERTEX_FLOATS * 3;
  assert.equal(vertices.length % triangleSize, 0);
  assert.ok(vertices.length / triangleSize > 15000 && vertices.length / triangleSize < 55000);
  assert.ok(vertices.every(Number.isFinite));
  assert.ok(groundHeight(34, -19) > groundHeight(0, 0) + 2);
  assert.ok(groundHeight(78, 0) < groundHeight(62, 0));
});

test('terrain, ruin masonry, bark and cutout foliage are represented in the same render mesh', () => {
  const { vertices } = islandMesh();
  const materials = new Set();
  for (let index = 6; index < vertices.length; index += MESH_VERTEX_FLOATS) materials.add(vertices[index]);
  assert.ok(materials.has(1));
  assert.ok(materials.has(1.9));
  assert.ok(materials.has(2.5));
  assert.ok(materials.has(3.5));
  assert.ok(materials.has(4.5));
});

test('pine and broadleaf crowns use separate padded regions of the foliage atlas', () => {
  const foliageCoordinates = broadleaf => {
    const mesh = meshBuilder();
    mesh.tree(-22, -14, 7, 1.2, broadleaf);
    const coordinates = [];
    for (let index = 6; index < mesh.vertices.length; index += MESH_VERTEX_FLOATS) {
      if (mesh.vertices[index] === 4.5) coordinates.push([mesh.vertices[index + 1], mesh.vertices[index + 2]]);
    }
    return coordinates;
  };
  const pine = foliageCoordinates(false);
  const broadleaf = foliageCoordinates(true);
  assert.equal(pine.length, broadleaf.length);
  assert.ok(pine.length > 0);
  assert.ok(pine.every(([u, v]) => u > 0.5 && u < 1 && v > 0 && v < 1));
  assert.ok(broadleaf.every(([u, v]) => u > 0 && u < 0.5 && v > 0 && v < 1));
});

test('woodland trunks share bark coordinates at their joints and meet the ground across their roots', () => {
  const [x, z, height, angle] = [-22, -14, 7, 1.2];
  const trunk = broadleaf => {
    const mesh = meshBuilder();
    mesh.tree(x, z, height, angle, broadleaf);
    const corners = [];
    for (let index = 0; index < mesh.vertices.length; index += MESH_VERTEX_FLOATS) {
      const corner = mesh.vertices.slice(index, index + MESH_VERTEX_FLOATS);
      if (corner[6] === 3.75) corners.push(corner);
    }
    return corners;
  };
  const broadleaf = trunk(true);
  const pine = trunk(false);
  assert.ok(broadleaf.length > 0 && pine.length > 0);
  const roots = corners => corners.filter(corner => corner[8] === 0);
  for (const tree of [broadleaf, pine]) {
    const base = roots(tree);
    assert.ok(base.length >= 16);
    assert.ok(base.every(([px, py, pz]) => py < groundHeight(px, pz) && py > groundHeight(px, pz) - 0.5));
    const chartByPoint = new Map();
    for (const corner of tree) {
      const key = corner.slice(0, 3).join(',');
      const u = corner[7];
      if (chartByPoint.has(key)) assert.ok(Math.abs(chartByPoint.get(key) - u - Math.round(chartByPoint.get(key) - u)) < 1e-9);
      chartByPoint.set(key, u);
    }
  }
  const rootRadius = corners => Math.max(...roots(corners).map(([px, , pz]) => Math.hypot(px - x, pz - z)));
  assert.ok(rootRadius(broadleaf) > 1.3 * rootRadius(pine));
  assert.ok(broadleaf.some(([px, py, pz]) =>
    Math.hypot(px - x, pz - z) > rootRadius(broadleaf) && py < groundHeight(px, pz)));
});

test('the gate route has raised banks and a walkable bridge over rendered water', () => {
  const { vertices } = islandMesh();
  assert.ok(groundHeight(-8, -13) > groundHeight(0, -13) + 2.2);
  assert.ok(groundHeight(0, -26) > groundHeight(4, -26) + 0.8);
  const stream = [];
  for (let index = 0; index < vertices.length; index += MESH_VERTEX_FLOATS) {
    if (vertices[index + 6] === 13.5) stream.push(vertices.slice(index, index + MESH_VERTEX_FLOATS));
  }
  const underBridge = stream.filter(([x]) => x === 0);
  assert.ok(underBridge.length > 0);
  assert.ok(stream.every(([, y]) => Math.abs(y + 0.33) < 1e-6));
  assert.ok(underBridge.some(vertex => vertex[7] === 0 && vertex[8] > 0.26));
  assert.ok(underBridge.some(vertex => vertex[7] < -1 && vertex[8] < 0.06));
  assert.ok(underBridge.some(vertex => vertex[7] > 1 && vertex[8] < 0.06));
});

test('the waystation light is centered inside the lantern glass by the door', () => {
  const { vertices } = islandMesh();
  const glass = [];
  for (let offset = 0; offset < vertices.length; offset += MESH_VERTEX_FLOATS) {
    if (vertices[offset + 6] === 14.5) glass.push(vertices.slice(offset, offset + 3));
  }
  assert.equal(glass.length, 36);
  for (const [axis, center] of WAYSTATION_LANTERN.entries()) {
    const coordinates = glass.map(point => point[axis]);
    assert.ok(Math.abs((Math.min(...coordinates) + Math.max(...coordinates)) / 2 - center) < 1e-8);
  }
  assert.ok(WAYSTATION_LANTERN[1] > groundHeight(WAYSTATION_LANTERN[0], WAYSTATION_LANTERN[2]) + 1);
});

test('North Gate face joints reveal recessed mortar and the passage stays open', () => {
  const { vertices } = islandMesh();
  const stride = MESH_VERTEX_FLOATS;
  const spring = groundHeight(0, -18) + 3.2;
  const frontDepthAt = (x, y) => {
    let depth = -Infinity;
    for (let start = 0; start < vertices.length; start += stride * 3) {
      if (vertices[start + 6] !== 2.5) continue;
      const [ax, ay, az] = vertices.slice(start, start + 3);
      if (az < -19.5 || az > -16.5) continue;
      const [bx, by, bz] = vertices.slice(start + stride, start + stride + 3);
      const [cx, cy, cz] = vertices.slice(start + 2 * stride, start + 2 * stride + 3);
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-9) continue;
      const u = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / area;
      const v = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area;
      if (u >= 0 && v >= 0 && u + v <= 1) depth = Math.max(depth, az + (bz - az) * u + (cz - az) * v);
    }
    return depth;
  };
  const joint = 6 * Math.PI / 13;
  assert.ok(Math.abs(frontDepthAt(2.8 * Math.cos(joint), spring + 2.8 * Math.sin(joint)) - (-17.17)) < 1e-6);
  assert.ok(frontDepthAt(0, spring + 2.8) > -17);
  assert.equal(frontDepthAt(0, spring + 1.25), -Infinity);
});

test('animated adventurers and each animal use bounded local texture coordinates', () => {
  const meshes = ['HOG', 'WOLF', 'BEAR'].map(kind => {
    const mesh = meshBuilder();
    mesh.animal(20, -15, kind, 1, 0.7, 0.4);
    return mesh.vertices;
  });
  assert.notDeepEqual(meshes[0], meshes[1]);
  assert.notDeepEqual(meshes[1], meshes[2]);
  const avatar = meshBuilder();
  avatar.avatar(8, 9, 0.4, [0.24, 0.31, 0.42], 'COMBAT', 0, 'SPEAR', actionPose({ action: 'ATTACK', ageSeconds: 0.4 }));
  meshes.push(avatar.vertices);
  const materials = new Set();
  for (const mesh of meshes) {
    assert.ok(mesh.length / (MESH_VERTEX_FLOATS * 3) < 2500);
    for (let index = 6; index < mesh.length; index += MESH_VERTEX_FLOATS) {
      if (mesh[index] < 5 || mesh[index] > 9) continue;
      materials.add(mesh[index]);
      assert.ok(mesh[index + 1] >= 0 && mesh[index + 1] <= 1);
      assert.ok(mesh[index + 2] >= 0 && mesh[index + 2] <= 1);
    }
  }
  assert.deepEqual([...materials].sort(), [5.5, 6.5, 7.5, 8.5]);
});

test('constructed shelters and boats emit finite, textured geometry', () => {
  const shelter = meshBuilder();
  const boat = meshBuilder();
  drawShelter(shelter, 0, 1, 0);
  drawBoat(boat, 0, 80);
  for (const { vertices } of [shelter, boat]) {
    assert.ok(vertices.length > MESH_VERTEX_FLOATS * 100);
    assert.ok(vertices.every(Number.isFinite));
  }
});

test('campfire faces the camera with one textured quad', () => {
  for (const yaw of [0, Math.PI / 2]) {
    const fire = meshBuilder();
    drawCampFlame(fire, yaw);
    assert.equal(fire.vertices.length, 6 * MESH_VERTEX_FLOATS);
    for (let offset = 0; offset < fire.vertices.length; offset += MESH_VERTEX_FLOATS) {
      const [x, y, z, , , , material, u, v] = fire.vertices.slice(offset, offset + MESH_VERTEX_FLOATS);
      assert.ok(Math.abs(Math.sin(yaw) * (x - 4) + Math.cos(yaw) * z) < 1e-12);
      assert.equal(y, v === 0 ? 0.27 : 2.40);
      assert.equal(material, 10.5);
      assert.ok(u === 0 || u === 1);
    }
  }
});

test('confirmed harvest, fishing and combat actions create distinct animated meshes', () => {
  const meshes = ['GATHER', 'GATHER_STONE', 'FISH', 'ATTACK', 'CRAFT_AXE', 'WAKE'].map(action => {
    const mesh = meshBuilder();
    mesh.avatar(0, 0, 0, [0.55, 0.41, 0.27], 'EXPLORING', 0, null, actionPose({ action, ageSeconds: 0.45 }));
    assert.ok(mesh.vertices.every(Number.isFinite));
    return mesh.vertices;
  });
  for (let index = 1; index < meshes.length; index++) assert.notDeepEqual(meshes[index - 1], meshes[index]);
  assert.equal(actionPose({ action: 'FISH', ageSeconds: 3 }), null);
});

test('the fishing cue has distinct waiting, bite and expiry boundaries', () => {
  const cast = { biteAt: 2000, escapeAt: 7000 };
  assert.equal(fishingPhase(cast, 1999), 'waiting');
  assert.equal(fishingPhase(cast, 2000), 'bite');
  assert.equal(fishingPhase(cast, 6999), 'bite');
  assert.equal(fishingPhase(cast, 7000), null);
  const [x, , z] = fishingFloat(-13, 70);
  assert.ok(Math.hypot(x, z) > 78);
  assert.ok(actionPose({ action: 'REEL_IN', ageSeconds: 0.8 }).lineDistance
    < actionPose({ action: 'REEL_IN', ageSeconds: 0.2 }).lineDistance);
});

test('adventurer gait changes geometry and the follow camera anchors to each landmark height', () => {
  const color = [0.55, 0.41, 0.27];
  const standing = meshBuilder();
  const walking = meshBuilder();
  standing.avatar(30, -12, 0, color, 'EXPLORING', 0, 'SPEAR');
  walking.avatar(30, -12, 0, color, 'EXPLORING', 1, 'SPEAR');
  assert.equal(walking.vertices.length, standing.vertices.length);
  assert.notDeepEqual(walking.vertices, standing.vertices);
  for (const landmark of LANDMARKS) {
    const elevation = groundHeight(landmark.x, landmark.z);
    const matrix = cameraMatrix(landmark, 0, 16 / 9, elevation);
    assert.equal(projectPoint(matrix, [landmark.x, elevation + 2.5, landmark.z]).visible, true);
  }
});

test('the sky material covers the dome above and below the water horizon', () => {
  const { vertices } = islandMesh();
  const skyElevations = [];
  for (let index = 0; index < vertices.length; index += MESH_VERTEX_FLOATS) {
    if (vertices[index + 6] === SKY_MATERIAL) skyElevations.push(vertices[index + 1]);
  }
  assert.equal(skyElevations.length, 28 * 18 * 3);
  assert.ok(skyElevations.some(elevation => elevation > 0));
  assert.ok(skyElevations.some(elevation => elevation < -0.66));
});

test('target chevron, ambient motes and combat flashes use non-overlapping pick-excluded glow material', () => {
  assert.ok(GLOW_MATERIAL > 16.0);
  const mesh = meshBuilder();
  drawTargetArrow(mesh, 0, 2.5, 0, [0.98, 0.85, 0.42], 1.2, true);
  drawAmbientMotes(mesh, { x: 0, z: 0 }, 0, 'NIGHT', 2.4);
  drawCombatEffect(mesh, 2, -2, 'HOG', { weaponSkill: true, ageSeconds: 0.2 }, 0);
  assert.ok(mesh.vertices.length > 0);
  for (let index = 6; index < mesh.vertices.length; index += MESH_VERTEX_FLOATS) {
    assert.equal(mesh.vertices[index], GLOW_MATERIAL);
  }
  const arrowVertices = mesh.vertices.length;
  drawCombatEffect(mesh, 2, -2, 'HOG', { weaponSkill: false, ageSeconds: 0.5 }, 0);
  assert.equal(mesh.vertices.length, arrowVertices);
});
