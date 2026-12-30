import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../../main/resources/static/js/vendor/three.module.min.js';
import { GLTFLoader } from '../../main/resources/static/js/vendor/GLTFLoader.js';
import { PHASE_LIGHTING, RAIN_STREAK_POOL_COUNT, createRainPool, supportsHalfFloatBloom } from '../../main/resources/static/js/survive-three-renderer.js';
import { EMBER_POOL_COUNT, SMOKE_POOL_COUNT, createThreeScenery, terrainSplatWeights, terrainVertexColor } from '../../main/resources/static/js/survive-three-scenery.js';
import { HIT_SPARK_POOL_COUNT, createThreeActors, targetChevronColorHex } from '../../main/resources/static/js/survive-three-actors.js';
import { groundHeight, streamCenter, terrainHeight, trailDistance, WAYSTATION_X, WAYSTATION_Z } from '../../main/resources/static/js/survive-world-art.js';
import { paintAdventurerFace, paintAdventurerGear, resolveSurviveAssetBase } from '../../main/resources/static/js/survive-world-materials.js';

test('vendored Three.js 0.169.0 and GLTFLoader load cleanly in Node ESM', () => {
  assert.equal(THREE.REVISION, '169');
  assert.equal(typeof THREE.Raycaster, 'function');
  assert.equal(typeof THREE.PCFSoftShadowMap, 'number');
  assert.equal(typeof GLTFLoader, 'function');
});

test('phase lighting presets use 3/4 front-side cross-lighting and luminous West Ronfaure fill', () => {
  for (const [phase, preset] of Object.entries(PHASE_LIGHTING)) {
    assert.ok(preset.sunDir[2] > 0, `${phase} sunDir[2] must stay > 0 for front-side cross-lighting`);
    assert.ok(preset.hemiIntensity >= 1.0, `${phase} hemisphere fill must prevent crushed black silhouettes`);
  }
  assert.ok(PHASE_LIGHTING.DAY.sunIntensity > PHASE_LIGHTING.NIGHT.sunIntensity);
  assert.ok(PHASE_LIGHTING.NIGHT.fogDensity > PHASE_LIGHTING.DAY.fogDensity);
  assert.equal(PHASE_LIGHTING.DAY.stars, 0);
  assert.equal(PHASE_LIGHTING.NIGHT.stars, 1);
  assert.ok(PHASE_LIGHTING.NIGHT.lanternIntensity > 0);
  assert.equal(PHASE_LIGHTING.DAY.lanternIntensity, 0);
});

test('supportsHalfFloatBloom detects WebGL2 float render target capability safely', () => {
  assert.equal(supportsHalfFloatBloom(null), false);
  assert.equal(supportsHalfFloatBloom({ capabilities: { isWebGL2: false }, extensions: { has: () => true } }), false);
  assert.equal(supportsHalfFloatBloom({ capabilities: { isWebGL2: true }, extensions: { has: () => false } }), false);
  assert.equal(
    supportsHalfFloatBloom({ capabilities: { isWebGL2: true }, extensions: { has: name => name === 'EXT_color_buffer_half_float' } }),
    true,
  );
});

test('groundHeight steps smoothly onto the bridge, Boat Shore pier, Fishing Bank dock, and Waystation porch', () => {
  const streamZ = streamCenter(0);
  assert.ok(terrainHeight(0, streamZ) < -0.33, 'stream bed must sit below the -0.33 water level');
  assert.ok(groundHeight(0, streamZ) >= 0.4, 'bridge deck must support walking above water');
  assert.ok(groundHeight(0, 74) >= 0.80, 'Boat Shore pier deck must lift walking height to 0.82');
  assert.ok(terrainHeight(0, 76) < -0.66, 'Boat Shore pier must extend out over ocean water');
  assert.ok(groundHeight(0, 76) >= 0.80, 'Boat Shore pier stays walkable above ocean water');
  assert.ok(groundHeight(0, 68.2) > terrainHeight(0, 68.2) + 0.2, 'Boat Shore pier landward ramp must rise smoothly');
  assert.ok(groundHeight(-13, 74) >= 0.48, 'Fishing Bank dock deck must lift walking height to 0.50');
  assert.ok(terrainHeight(-13, 75) < -0.66, 'Fishing Bank dock must extend out over ocean water');
  assert.ok(groundHeight(-13, 75) >= 0.48, 'Fishing Bank dock stays walkable above ocean water');
  assert.ok(terrainHeight(8, 76) < -0.66, 'open beach within 78m boundary must allow wading into ocean water');
  const porchY = groundHeight(WAYSTATION_X, WAYSTATION_Z + 1.8);
  const porchTerrain = terrainHeight(WAYSTATION_X, WAYSTATION_Z + 1.8);
  assert.ok(porchY >= porchTerrain + 0.32 && porchY <= porchTerrain + 0.40, 'Waystation porch must step up smoothly');
  assert.equal(typeof trailDistance, 'function');
  assert.equal(trailDistance(0, -10), 0, 'North Gate road centerline has zero trail distance');
});

test('terrainSplatWeights and terrainVertexColor separate meadow, road, sand, and steep rocky cliffs', () => {
  const road = terrainSplatWeights(0, 0.5, -10, 0.99);
  const cliff = terrainSplatWeights(12, 2.5, 12, 0.55);
  const meadow = terrainSplatWeights(14, 1.5, 14, 0.98);
  assert.ok(road.dirt > 0.8, 'North Gate road uses dirt splat weight');
  assert.ok(cliff.cliff > 0.85, 'steep slope uses cliff rock splat weight');
  assert.ok(meadow.grass > 0.8, 'flat meadow favors grass splat weight');

  const flat = terrainVertexColor(10, 1.5, 10, 0.98, []);
  const steep = terrainVertexColor(10, 1.5, 10, 0.55, []);
  assert.ok(flat[1] > flat[2], 'flat meadow grass favors olive green over blue');
  assert.ok(Math.abs(steep[1] - steep[2]) < Math.abs(flat[1] - flat[2]), 'steep slope blends toward neutral rocky cliff tone');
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

  assert.equal(signals.length, 6, 'expected one abortable fetch per actor/structure .glb asset');
  assert.ok(signals.every(signal => !signal.aborted));
  actors.dispose();
  assert.ok(signals.every(signal => signal.aborted), 'dispose must abort all in-flight actor JSON fetches');
  assert.equal(actors.pickables.length, 0, 'dispose must clear pickables');
  actors.dispose();
});

test('createThreeScenery includes tree trunks in occluders, resets banner under reduced motion, and disposes safely', () => {
  const scenery = createThreeScenery(null);
  assert.ok(scenery.occluders.length >= 6, 'expected solid terrain, tree trunks, gate, waystation, bridge, rocks and piers in occluders');
  const instancedOccluders = scenery.occluders.filter(obj => obj.isInstancedMesh);
  assert.ok(instancedOccluders.length >= 3, 'expected pine trunks, oak trunks, and boulders in occluders');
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
  assert.ok(excludedCount >= 5, 'expected sky, ridges, ocean, stream and grass tufts tagged pickable === false');

  scenery.update(1.5, PHASE_LIGHTING.DAY, true);
  assert.notEqual(scenery.waystationBanner.rotation.x, 0, 'banner sways when animation is enabled');
  scenery.update(2.5, PHASE_LIGHTING.DAY, false);
  assert.equal(scenery.waystationBanner.rotation.x, 0, 'banner resets to 0 under reduced motion');

  scenery.dispose();
  assert.equal(scenery.occluders.length, 0, 'dispose clears occluders');
  scenery.dispose();
});

test('resolveSurviveAssetBase resolves valid versioned prefixes and rejects unsafe values', () => {
  const version = 'deadbeef0123456789ab';
  assert.equal(resolveSurviveAssetBase(null), '/images/survive');
  assert.equal(resolveSurviveAssetBase({}), '/images/survive');
  assert.equal(
    resolveSurviveAssetBase({ body: { dataset: { assetPrefix: `/${version}/images/survive` } } }),
    `/${version}/images/survive`,
  );
  assert.equal(
    resolveSurviveAssetBase({ body: { dataset: { assetPrefix: `/${version}/images/survive/` } } }),
    `/${version}/images/survive`,
  );
  assert.equal(
    resolveSurviveAssetBase({ body: { dataset: { assetPrefix: '/images/survive' } } }),
    '/images/survive',
  );
  assert.equal(
    resolveSurviveAssetBase({ body: { dataset: { surviveAssetSample: `/${version}/images/survive/foliage-atlas.png` } } }),
    `/${version}/images/survive`,
  );
  assert.equal(
    resolveSurviveAssetBase({
      querySelector: selector => selector.includes('/css/survive.css')
        ? { getAttribute: () => '/abc123_def.456/css/survive.css' }
        : null,
    }),
    '/abc123_def.456/images/survive',
  );
  assert.equal(
    resolveSurviveAssetBase({
      body: {
        dataset: {
          assetPrefix: 'https://evil.example/v1/images/survive',
          surviveAssetSample: `/${version}/images/survive/foliage-atlas.png`,
        },
      },
    }),
    `/${version}/images/survive`,
    'unsafe assetPrefix falls through to validated surviveAssetSample',
  );

  for (const unsafe of [
    'https://evil.example/v1/images/survive',
    '//evil.example/images/survive',
    '/a/b/images/survive',
    '/../images/survive',
    '/./images/survive',
    '/%2e%2e/images/survive',
    '/v1\\evil/images/survive',
    '/v1/images/survive?x=1',
    '/v1/images/survive#frag',
    '/v1 /images/survive',
  ]) {
    assert.equal(
      resolveSurviveAssetBase({ body: { dataset: { assetPrefix: unsafe } } }),
      '/images/survive',
      `expected unsafe assetPrefix to be rejected: ${unsafe}`,
    );
    assert.equal(
      resolveSurviveAssetBase({ body: { dataset: { surviveAssetSample: `${unsafe}/foliage-atlas.png` } } }),
      '/images/survive',
      `expected unsafe surviveAssetSample to be rejected: ${unsafe}`,
    );
  }
});

test('createThreeActors and createThreeScenery route texture and GLB requests through the versioned base', t => {
  const version = '0123456789abcdef0123';
  const fetchedUrls = [];
  const loadedTextureUrls = [];
  const originalFetch = globalThis.fetch;
  const originalLoad = THREE.TextureLoader.prototype.load;
  t.after(() => {
    globalThis.fetch = originalFetch;
    THREE.TextureLoader.prototype.load = originalLoad;
  });

  globalThis.fetch = url => {
    fetchedUrls.push(String(url));
    return new Promise(() => {});
  };
  THREE.TextureLoader.prototype.load = url => {
    loadedTextureUrls.push(String(url));
    return new THREE.Texture();
  };

  const documentRoot = {
    defaultView: {},
    body: { dataset: { surviveAssetSample: `/${version}/images/survive/foliage-atlas.png` } },
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  };

  const actors = createThreeActors(documentRoot, null);
  const scenery = createThreeScenery(documentRoot);
  try {
    assert.ok(loadedTextureUrls.includes(`/${version}/images/survive/foliage-atlas.png`));
    assert.ok(loadedTextureUrls.some(url => url === `/${version}/images/survive/ronfaure/armor-diffuse.jpg`));
    assert.ok(loadedTextureUrls.some(url => url === `/${version}/images/survive/ronfaure/grass-normal.png`));
    assert.ok(fetchedUrls.includes(`/${version}/images/survive/ronfaure/ffxi-adventurer.glb`));
    assert.ok(fetchedUrls.includes(`/${version}/images/survive/ronfaure/north-gate.glb`));
    assert.ok(loadedTextureUrls.every(url => url.startsWith(`/${version}/images/survive/`)));
    assert.ok(fetchedUrls.every(url => url.startsWith(`/${version}/images/survive/`)));
  } finally {
    actors.dispose();
    scenery.dispose();
  }
});

test('chevron halo, hit sparks, embers, smoke wisps, and rain streaks stay bounded, non-pickable, and respect reduced motion', t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = () => new Promise(() => {});

  const actors = createThreeActors(null, null);
  const scenery = createThreeScenery(null);
  const rainPool = createRainPool();
  try {
    assert.equal(actors.chevronHalo.userData.pickable, false);
    assert.equal(actors.sparkPool.count, HIT_SPARK_POOL_COUNT);
    assert.equal(actors.sparkPool.vertexCount, 56);
    assert.equal(actors.sparkPool.object.geometry.attributes.position.count, 56);
    assert.equal(actors.sparkPool.object.userData.pickable, false);

    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, locked: false, combatEffect: { weaponSkill: true, ageSeconds: 0.12 } },
      0,
      { status: 'COMBAT', phase: 'DAY', shelters: 0, boats: 0, enemy: 'WOLF', nextStrikeAt: null },
      [],
      1.0,
      [],
      { id: 'wolf-1', x: 2, z: -2, heading: 0 },
      null,
      null,
      null,
      'wolf-1',
      { active: 'RAIN', weights: { clear: 0, mist: 0, rain: 1 }, overcast: 0.82, wetSheen: 0.88, rainStrength: 1, moteOpacity: 0.22 },
    );
    assert.equal(actors.sparkPool.object.visible, true, 'weapon skill hit sparks render while animated');
    assert.equal(actors.sparkPool.object.geometry.attributes.position.count, 56, 'spark buffer stays strictly bounded');

    actors.sync(
      { x: 0, z: 0, heading: 0, animate: false, locked: false, combatEffect: { weaponSkill: true, ageSeconds: 0.12 } },
      0,
      { status: 'COMBAT', phase: 'DAY', shelters: 0, boats: 0, enemy: 'WOLF', nextStrikeAt: null },
      [],
      1.0,
      [],
      { id: 'wolf-1', x: 2, z: -2, heading: 0 },
      null,
      null,
      null,
      'wolf-1',
      { active: 'RAIN', weights: { clear: 0, mist: 0, rain: 1 }, overcast: 0.82, wetSheen: 0.88, rainStrength: 1, moteOpacity: 0.22 },
    );
    assert.equal(actors.sparkPool.object.visible, false, 'hit sparks hide under reduced motion');

    assert.equal(scenery.emberPool.count, EMBER_POOL_COUNT);
    assert.equal(scenery.emberPool.object.geometry.attributes.position.count, 24);
    assert.equal(scenery.emberPool.object.userData.pickable, false);
    assert.equal(scenery.smokePool.count, SMOKE_POOL_COUNT);
    assert.equal(scenery.smokePool.object.children.length, 15);
    assert.equal(scenery.smokePool.object.userData.pickable, false);

    scenery.update(2.0, PHASE_LIGHTING.DAY, true, {
      active: 'RAIN', weights: { clear: 0, mist: 0, rain: 1 }, overcast: 0.82, wetSheen: 0.88, rainStrength: 1, moteOpacity: 0.22,
    });
    assert.equal(scenery.streamUniforms.uRain.value, 1);
    assert.equal(scenery.oceanUniforms.uRain.value, 1);
    assert.equal(scenery.skyUniforms.uOvercast.value, 0.82);
    assert.equal(scenery.emberPool.object.visible, true);
    assert.equal(scenery.smokePool.object.visible, true);

    scenery.update(2.5, PHASE_LIGHTING.DAY, false, {
      active: 'CLEAR', weights: { clear: 1, mist: 0, rain: 0 }, overcast: 0, wetSheen: 0, rainStrength: 0, moteOpacity: 1,
    });
    assert.equal(scenery.streamUniforms.uRain.value, 0);
    assert.equal(scenery.skyUniforms.uOvercast.value, 0);
    assert.equal(scenery.emberPool.object.visible, false, 'embers hide under reduced motion');
    assert.equal(scenery.smokePool.object.visible, false, 'smoke wisps hide under reduced motion');

    assert.equal(rainPool.count, RAIN_STREAK_POOL_COUNT);
    assert.equal(rainPool.vertexCount, 440);
    assert.equal(rainPool.object.geometry.attributes.position.count, 440);
    assert.equal(rainPool.object.userData.pickable, false);
    rainPool.update(0, 0, 0, 1.0, 0, true);
    assert.equal(rainPool.object.visible, false, 'rain hides during clear weather');
    rainPool.update(0, 0, 0, 1.0, 0.9, true);
    assert.equal(rainPool.object.visible, true, 'rain renders during wet weather');
    rainPool.update(0, 0, 0, 1.0, 0.9, false);
    assert.equal(rainPool.object.visible, false, 'rain hides under reduced motion');
  } finally {
    rainPool.dispose();
    actors.dispose();
    scenery.dispose();
  }
});
