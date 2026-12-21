import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../../main/resources/static/js/vendor/three.module.min.js';
import { PHASE_LIGHTING } from '../../main/resources/static/js/survive-three-renderer.js';
import { createThreeScenery, terrainVertexColor } from '../../main/resources/static/js/survive-three-scenery.js';
import { createThreeActors, targetChevronColorHex } from '../../main/resources/static/js/survive-three-actors.js';
import { groundHeight, streamCenter, terrainHeight } from '../../main/resources/static/js/survive-world-art.js';
import { paintAdventurerFace, paintAdventurerGear } from '../../main/resources/static/js/survive-world-materials.js';

test('vendored Three.js 0.169.0 loads cleanly in Node ESM', () => {
  assert.equal(THREE.REVISION, '169');
  assert.equal(typeof THREE.Raycaster, 'function');
  assert.equal(typeof THREE.PCFSoftShadowMap, 'number');
});

test('phase lighting presets provide distinct West Ronfaure day, dusk and night atmospheres', () => {
  assert.ok(PHASE_LIGHTING.DAY.sunIntensity > PHASE_LIGHTING.NIGHT.sunIntensity);
  assert.ok(PHASE_LIGHTING.NIGHT.fogDensity > PHASE_LIGHTING.DAY.fogDensity);
  assert.equal(PHASE_LIGHTING.DAY.stars, 0);
  assert.equal(PHASE_LIGHTING.NIGHT.stars, 1);
  assert.ok(PHASE_LIGHTING.NIGHT.lanternIntensity > 0);
  assert.equal(PHASE_LIGHTING.DAY.lanternIntensity, 0);
});

test('terrainHeight keeps the North Gate stream open under the bridge while groundHeight supports walking', () => {
  const streamZ = streamCenter(0);
  assert.ok(terrainHeight(0, streamZ) < -0.33, 'stream bed must sit below the -0.33 water level');
  assert.ok(groundHeight(0, streamZ) >= 0.4, 'bridge deck must support walking above water');
});

test('terrainVertexColor blends steep slopes toward rocky cliff tones', () => {
  const flat = terrainVertexColor(10, 1.5, 10, 0.98, []);
  const steep = terrainVertexColor(10, 1.5, 10, 0.55, []);
  assert.ok(flat[1] > flat[2], 'flat meadow grass favors olive green over blue');
  const flatSpread = Math.abs(flat[1] - flat[2]);
  const steepSpread = Math.abs(steep[1] - steep[2]);
  assert.ok(steepSpread < flatSpread, 'steep slope blends toward neutral rocky cliff tone');
});

test('targetChevronColorHex matches FFXI lock, engaged and ready colors', () => {
  assert.equal(targetChevronColorHex({ locked: true, engaged: true }), 0x5ce8ff);
  assert.equal(targetChevronColorHex({ locked: false, engaged: true }), 0xff5a4a);
  assert.equal(targetChevronColorHex({ locked: false, engaged: false }), 0xffd86a);
});

test('shared adventurer face and gear paint helpers remain exported', () => {
  assert.equal(typeof paintAdventurerFace, 'function');
  assert.equal(typeof paintAdventurerGear, 'function');
});

test('createThreeActors excludes VFX helpers from pickables and aborts fetches on idempotent dispose', t => {
  const signals = [];
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = (_url, options = {}) => {
    if (options.signal) signals.push(options.signal);
    return new Promise(() => {});
  };

  const actors = createThreeActors(null, null);
  actors.sync(
    { x: 0, z: 0, heading: 0, animate: true, locked: false, combatEffect: { weaponSkill: true, ageSeconds: 0.1 } },
    0,
    { status: 'COMBAT', phase: 'DAY', shelters: 1, boats: 1, enemy: 'HOG', nextStrikeAt: null },
    [],
    1.2,
    [{ id: 'hog-1', kind: 'HOG', x: 3, z: -2, heading: 0 }],
    { id: 'hog-combat', x: 2, z: -3, heading: 0 },
    null,
    null,
    null,
    'hog-1',
  );

  // Every VFX/HUD helper must carry pickable === false and stay outside pickables.
  const pickableSet = new Set(actors.pickables);
  assert.ok(pickableSet.size >= 1, 'targetable actors must appear in pickables');
  let vfxHelperCount = 0;
  actors.group.traverse(child => {
    if (child.userData?.pickable === false) {
      vfxHelperCount++;
      assert.equal(pickableSet.has(child), false, 'non-pickable VFX/HUD helper must not be in pickables');
      assert.equal(child.userData?.targetId ?? null, null, 'non-pickable VFX/HUD helper must have no targetId');
    }
  });
  assert.ok(vfxHelperCount >= 4, 'expected chevron, ring, motes, flash and fishing helpers tagged non-pickable');

  assert.equal(signals.length, 4, 'expected one abortable fetch per actor JSON asset');
  assert.ok(signals.every(signal => !signal.aborted));
  actors.dispose();
  assert.ok(signals.every(signal => signal.aborted), 'dispose must abort all in-flight actor JSON fetches');
  assert.equal(actors.pickables.length, 0, 'dispose must clear pickables');
  actors.dispose();
});

test('createThreeScenery excludes sky, water, grass and flame from occluders and disposes safely', () => {
  const scenery = createThreeScenery(null);
  assert.ok(scenery.occluders.length >= 4, 'expected solid terrain, gate, waystation, bridge, rocks and piers in occluders');
  for (const solid of scenery.occluders) {
    assert.notEqual(solid.userData?.pickable, false, 'non-solid/VFX scenery must never enter occluders');
  }
  const occluderSet = new Set(scenery.occluders);
  let excludedCount = 0;
  scenery.group.traverse(child => {
    if (child.userData?.pickable === false) {
      excludedCount++;
      assert.equal(occluderSet.has(child), false, 'sky/water/grass/flame must be excluded from occluders');
    }
  });
  assert.ok(excludedCount >= 4, 'expected sky, ocean, stream and grass tufts tagged pickable === false');
  scenery.dispose();
  scenery.dispose();
});
