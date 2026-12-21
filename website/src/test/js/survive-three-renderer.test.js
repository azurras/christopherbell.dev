import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../../main/resources/static/js/vendor/three.module.min.js';
import { PHASE_LIGHTING } from '../../main/resources/static/js/survive-three-renderer.js';
import { terrainVertexColor } from '../../main/resources/static/js/survive-three-scenery.js';
import { targetChevronColorHex } from '../../main/resources/static/js/survive-three-actors.js';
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
