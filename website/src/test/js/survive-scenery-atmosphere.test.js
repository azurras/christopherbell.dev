import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../../main/resources/static/js/vendor/three.module.min.js';
import { PHASE_LIGHTING } from '../../main/resources/static/js/survive-three-renderer.js';
import { createThreeScenery } from '../../main/resources/static/js/survive-three-scenery.js';
import {
  HORIZON_RIDGE_RADII,
  SANDORIA_CITADEL_RADIUS,
  createRonfaureHorizon,
} from '../../main/resources/static/js/survive-horizon.js';
import {
  FIREFLY_POOL_COUNT,
  SUNBEAM_POOL_COUNT,
  applyFoliageWindAndTranslucency,
  computeCloudShadowOffset,
  computeWindStrength,
  createBannerMaterial,
  createRonfaureAtmosphere,
} from '../../main/resources/static/js/survive-atmosphere.js';

const CLEAR_WEATHER = { active: 'CLEAR', weights: { clear: 1, mist: 0, rain: 0 }, overcast: 0, wetSheen: 0, rainStrength: 0 };
const RAIN_WEATHER = { active: 'RAIN', weights: { clear: 0, mist: 0, rain: 1 }, overcast: 0.82, wetSheen: 0.88, rainStrength: 1 };
const OVERCAST_WEATHER = { active: 'MIST', weights: { clear: 0, mist: 1, rain: 0 }, overcast: 1, wetSheen: 0.4, rainStrength: 0 };

function createMockShader() {
  return {
    uniforms: {},
    vertexShader: '#include <begin_vertex>',
    fragmentShader: '#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_fragment_end>',
  };
}

test('foliage wind sway and translucency shader patches assign unique cache keys and scale with weather', () => {
  const scenery = createThreeScenery(null);
  try {
    const cacheKeys = new Set([
      scenery.foliageMaterials.pine.customProgramCacheKey(),
      scenery.foliageMaterials.oak.customProgramCacheKey(),
      scenery.foliageMaterials.fallbackPine.customProgramCacheKey(),
      scenery.foliageMaterials.fallbackOak.customProgramCacheKey(),
    ]);
    assert.equal(cacheKeys.size, 4, 'every foliage material must define a unique customProgramCacheKey');

    const shader = createMockShader();
    scenery.foliageMaterials.pine.onBeforeCompile(shader);
    assert.match(shader.vertexShader, /uWind/, 'foliage vertex shader applies uWind');
    assert.match(shader.fragmentShader, /dot\(-foliageViewDir, normalize\(uSunDir\)\)/, 'foliage fragment shader computes backlit translucency');
    assert.ok(shader.uniforms.uSunColor && shader.uniforms.uSunDir && shader.uniforms.uTranslucency);

    scenery.update(2.0, PHASE_LIGHTING.DAY, true, CLEAR_WEATHER);
    const clearWind = scenery.foliageUniforms.uWind.value;
    const clearTranslucency = scenery.foliageUniforms.uTranslucency.value;

    scenery.update(2.0, PHASE_LIGHTING.DAY, true, RAIN_WEATHER);
    const rainWind = scenery.foliageUniforms.uWind.value;
    const rainTranslucency = scenery.foliageUniforms.uTranslucency.value;
    assert.ok(rainWind > clearWind, 'rain wind must exceed clear wind');
    assert.ok(rainTranslucency < clearTranslucency, 'overcast rain attenuates sunlit translucency');

    scenery.update(4.5, PHASE_LIGHTING.DAY, false, RAIN_WEATHER);
    assert.equal(scenery.foliageUniforms.uTime.value, 0, 'reduced motion freezes foliage time');
    assert.equal(scenery.foliageUniforms.uWind.value, 0, 'reduced motion freezes foliage wind');
  } finally {
    scenery.dispose();
  }
});

test('applyFoliageWindAndTranslucency binds uniform references and cache key directly', () => {
  const uniforms = {
    uTime: { value: 1 },
    uWind: { value: 0.5 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(0xffffff) },
    uTranslucency: { value: 1 },
  };
  const mat = applyFoliageWindAndTranslucency(new THREE.MeshStandardMaterial(), uniforms, 'custom-foliage-test');
  const shader = createMockShader();
  mat.onBeforeCompile(shader);
  assert.equal(mat.customProgramCacheKey(), 'custom-foliage-test');
  assert.equal(shader.uniforms.uWind, uniforms.uWind);
  mat.dispose();
});

test('createRonfaureHorizon places non-pickable San dOria spires north behind the gate and toggles night beacons', () => {
  const horizon = createRonfaureHorizon();
  let meshCount = 0;
  let disposedCount = 0;
  try {
    assert.deepEqual(HORIZON_RIDGE_RADII, [152, 194]);
    assert.ok(SANDORIA_CITADEL_RADIUS >= 138 && SANDORIA_CITADEL_RADIUS <= 158, 'citadel sits within 138-158 m');
    assert.equal(horizon.citadelGroup.position.z, -SANDORIA_CITADEL_RADIUS, 'citadel sits north along -Z behind the North Gate');
    assert.ok(horizon.spireCount >= 7, 'San dOria skyline includes keep, twin cathedral spires, and flanking towers');

    horizon.group.traverse(child => {
      assert.equal(child.userData?.pickable, false, 'every horizon node must be tagged pickable === false');
      if (child.isMesh) {
        meshCount += 1;
        assert.equal(child.castShadow, false);
        assert.equal(child.receiveShadow, false);
        assert.equal(child.material.fog, true, 'horizon materials blend seamlessly via FogExp2');
      }
    });
    assert.ok(meshCount >= 20, 'horizon contains both ridge rings and layered San dOria masonry');

    horizon.update(PHASE_LIGHTING.DAY);
    assert.equal(horizon.beaconMaterials[0].emissiveIntensity, 0, 'citadel beacons stay off in daylight');
    const dayNearRidgeHex = horizon.ridgeMeshes[0].material.color.getHex();
    horizon.update(PHASE_LIGHTING.DUSK);
    assert.ok(horizon.beaconMaterials[0].emissiveIntensity > 0, 'citadel beacons glow warmly at dusk');
    horizon.update(PHASE_LIGHTING.NIGHT);
    assert.ok(horizon.beaconMaterials[0].emissiveIntensity > 0.8, 'citadel beacons brighten at night');
    assert.notEqual(horizon.ridgeMeshes[0].material.color.getHex(), dayNearRidgeHex, 'near ridge tints adapt between day and night');

    horizon.group.traverse(child => {
      if (child.isMesh) {
        const orig = child.geometry.dispose.bind(child.geometry);
        child.geometry.dispose = () => {
          disposedCount += 1;
          orig();
        };
      }
    });
  } finally {
    horizon.dispose();
  }
  assert.equal(disposedCount, meshCount, 'dispose frees every created horizon geometry');
  horizon.dispose();
});

test('terrainMat uses a unique cache key, blends three normal maps, adds cloud shadows, and forms rain puddles', t => {
  const originalLoad = THREE.TextureLoader.prototype.load;
  t.after(() => { THREE.TextureLoader.prototype.load = originalLoad; });
  THREE.TextureLoader.prototype.load = () => new THREE.Texture();

  const documentRoot = {
    defaultView: {},
    body: { dataset: { assetPrefix: '/images/survive' } },
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  };

  const scenery = createThreeScenery(documentRoot);
  try {
    assert.equal(scenery.terrainMaterial.customProgramCacheKey(), 'ronfaure-terrain-splat-v2');
    const shader = createMockShader();
    scenery.terrainMaterial.onBeforeCompile(shader);

    assert.ok(shader.uniforms.uGrassNormalMap && shader.uniforms.uCliffNormalMap && shader.uniforms.uStoneNormalMap);
    assert.match(shader.fragmentShader, /terrainMacroFbm/, 'terrain shader includes multi-octave macro breakup');
    assert.match(shader.fragmentShader, /terrainPuddleMask/, 'terrain shader computes glossy wet rain puddles');
    assert.match(shader.fragmentShader, /uCloudPhase/, 'terrain shader applies drifting cloud shadows');
    assert.match(shader.fragmentShader, /USE_NORMALMAP_TANGENTSPACE/, 'terrain normal blend guards tangent-space chunk');
    assert.match(shader.fragmentShader, /normal = normalize\(tbn \* mapN\)/, 'terrain normal blend uses Three.js 169 tbn transform');
    assert.match(shader.fragmentShader, /normTrail = mix\(normGrass, vec3\(0\.0, 0\.0, 1\.0\), 0\.35\)/, 'dirt trail keeps organic ground normals instead of brick masonry');
    assert.doesNotMatch(shader.fragmentShader, /perturbNormal2Arb/, 'terrain shader avoids removed perturbNormal2Arb helper');

    scenery.update(5.0, PHASE_LIGHTING.DAY, true, CLEAR_WEATHER);
    assert.equal(scenery.terrainUniforms.uWetSheen.value, 0);
    assert.equal(scenery.terrainUniforms.uRain.value, 0);
    const clearCloudX = scenery.terrainUniforms.uCloudPhase.value.x;

    scenery.update(10.0, PHASE_LIGHTING.DAY, true, RAIN_WEATHER);
    assert.equal(scenery.terrainUniforms.uWetSheen.value, 0.88);
    assert.equal(scenery.terrainUniforms.uRain.value, 1);
    assert.notEqual(scenery.terrainUniforms.uCloudPhase.value.x, clearCloudX, 'cloud shadow phase advances with time');

    scenery.update(14.0, PHASE_LIGHTING.DAY, false, RAIN_WEATHER);
    assert.equal(scenery.terrainUniforms.uTime.value, 0, 'reduced motion freezes terrain cloud-shadow time');
  } finally {
    scenery.dispose();
  }
});

test('createRonfaureAtmosphere bounds sunbeams and fireflies, gates by phase/overcast, and honors reduced motion', () => {
  const atmosphere = createRonfaureAtmosphere();
  try {
    assert.equal(atmosphere.sunbeamPool.count, SUNBEAM_POOL_COUNT);
    assert.equal(SUNBEAM_POOL_COUNT, 10);
    assert.equal(atmosphere.sunbeamPool.object.children.length, 10);
    assert.equal(atmosphere.fireflyPool.count, FIREFLY_POOL_COUNT);
    assert.ok(FIREFLY_POOL_COUNT >= 20 && FIREFLY_POOL_COUNT <= 28, 'firefly pool count stays in 20-28 range');
    assert.equal(atmosphere.fireflyPool.object.geometry.attributes.position.count, 24);
    assert.match(
      atmosphere.fireflyPool.object.material.vertexShader,
      /clamp\(\(5\.0 \+ 3\.2 \* vTwinkle\).*1\.6,\s*8\.5\)/,
      'fireflies render as small crisp points at one-third prior radius',
    );
    const fireflyPos = atmosphere.fireflyPool.object.geometry.attributes.position;
    for (let i = 0; i < fireflyPos.count; i++) {
      const fx = fireflyPos.getX(i);
      const fz = fireflyPos.getZ(i);
      assert.ok(Math.hypot(fx, fz) >= 8.5, 'fireflies drift near creek banks and hillside foliage away from camp center');
    }

    atmosphere.group.traverse(child => {
      assert.equal(child.userData?.pickable, false, 'atmosphere helpers stay non-pickable');
      if (child.material?.isShaderMaterial && child.material.fog === true) {
        assert.ok(child.material.uniforms?.fogColor, 'fog-enabled ShaderMaterial must define fogColor uniform');
        assert.ok(child.material.uniforms?.fogDensity, 'fog-enabled ShaderMaterial must define fogDensity uniform');
      }
    });

    atmosphere.update(1.5, PHASE_LIGHTING.DAY, true, CLEAR_WEATHER);
    assert.equal(atmosphere.sunbeamPool.object.visible, true, 'sunbeams render during clear day');
    assert.equal(atmosphere.fireflyPool.object.visible, false, 'fireflies stay hidden during day');
    const clearBeamOpacity = atmosphere.sunbeamPool.uniforms.uOpacity.value;

    atmosphere.update(1.5, PHASE_LIGHTING.DUSK, true, CLEAR_WEATHER);
    assert.equal(atmosphere.sunbeamPool.object.visible, true, 'sunbeams soften during clear dusk');
    assert.ok(atmosphere.sunbeamPool.uniforms.uOpacity.value < clearBeamOpacity);

    atmosphere.update(1.5, PHASE_LIGHTING.DAY, true, OVERCAST_WEATHER);
    assert.equal(atmosphere.sunbeamPool.object.visible, false, 'sunbeams hide under full overcast');

    atmosphere.update(2.0, PHASE_LIGHTING.NIGHT, true, CLEAR_WEATHER);
    assert.equal(atmosphere.sunbeamPool.object.visible, false, 'sunbeams hide at night');
    assert.equal(atmosphere.fireflyPool.object.visible, true, 'fireflies appear at night');
    const firstFireflyX = atmosphere.fireflyPool.object.geometry.attributes.position.getX(0);

    atmosphere.update(4.0, PHASE_LIGHTING.NIGHT, true, CLEAR_WEATHER);
    const driftedFireflyX = atmosphere.fireflyPool.object.geometry.attributes.position.getX(0);
    assert.notEqual(driftedFireflyX, firstFireflyX, 'fireflies drift when animation is enabled');

    atmosphere.update(2.0, PHASE_LIGHTING.NIGHT, false, CLEAR_WEATHER);
    const staticA = atmosphere.fireflyPool.object.geometry.attributes.position.getX(0);
    atmosphere.update(9.0, PHASE_LIGHTING.NIGHT, false, CLEAR_WEATHER);
    const staticB = atmosphere.fireflyPool.object.geometry.attributes.position.getX(0);
    assert.equal(staticA, staticB, 'fireflies freeze under reduced motion');
    assert.equal(atmosphere.fireflyPool.uniforms.uPulse.value, 0, 'firefly pulse stops under reduced motion');

    const windClear = computeWindStrength(0, 0);
    const windRain = computeWindStrength(1, 0.8);
    assert.ok(windRain > windClear);
    const offset = computeCloudShadowOffset(10, 0.5, { x: 0, y: 0 });
    assert.ok(offset.x > 0 && offset.y < 0);
  } finally {
    atmosphere.dispose();
  }
});

test('banners pin matching UV top edges, lanterns sway as pivots with warm halos, and every patched material sets a unique cache key', () => {
  const scenery = createThreeScenery(null);
  try {
    const northMat = scenery.bannerMaterials.northGate;
    const waystationMat = scenery.bannerMaterials.waystation;
    assert.equal(northMat.userData.pinUvTop, false, 'north-gate.glb pins top rod at uv.y = 0.0');
    assert.equal(waystationMat.userData.pinUvTop, true, 'PlaneGeometry pins top edge at uv.y = 1.0');
    assert.notEqual(northMat.customProgramCacheKey(), waystationMat.customProgramCacheKey());

    const bannerShader = createMockShader();
    northMat.onBeforeCompile(bannerShader);
    assert.match(bannerShader.vertexShader, /bannerHang/, 'banner shader computes UV-pinned drape');
    assert.match(bannerShader.vertexShader, /uWind/, 'banner wave scales with wind');

    // Collect every onBeforeCompile-patched MeshStandardMaterial across the entire scenery graph.
    const seenKeys = new Set();
    const checkedMats = new Set();
    scenery.group.traverse(child => {
      if (!child.isMesh) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (!mat || checkedMats.has(mat)) continue;
        checkedMats.add(mat);
        if (mat.isMeshStandardMaterial && mat.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) {
          const key = mat.customProgramCacheKey();
          assert.ok(typeof key === 'string' && key.length > 0, `patched material ${mat.type} must set customProgramCacheKey`);
          assert.equal(seenKeys.has(key), false, `duplicate customProgramCacheKey: ${key}`);
          seenKeys.add(key);
        }
      }
    });
    assert.ok(seenKeys.size >= 5, `expected at least 5 distinct patched materials, saw ${seenKeys.size}`);

    assert.equal(scenery.hangingLanterns.length, 3, 'waystation and both harbor lanterns use pendulum pivots');
    scenery.update(2.2, PHASE_LIGHTING.NIGHT, true, CLEAR_WEATHER);
    const clearSwing = Math.abs(scenery.hangingLanterns[0].rotation.z);
    assert.ok(clearSwing > 0, 'hanging lantern swings when animated');

    scenery.update(2.2, PHASE_LIGHTING.NIGHT, true, RAIN_WEATHER);
    const rainSwing = Math.abs(scenery.hangingLanterns[0].rotation.z);
    assert.ok(rainSwing > clearSwing, 'rain strengthens lantern pendulum sway');

    scenery.update(2.2, PHASE_LIGHTING.NIGHT, false, RAIN_WEATHER);
    for (const pivot of scenery.hangingLanterns) {
      assert.equal(pivot.rotation.z, 0, 'reduced motion resets lantern swing Z');
      assert.equal(pivot.rotation.x, 0, 'reduced motion resets lantern swing X');
    }

    const customBanner = createBannerMaterial({}, scenery.bannerUniforms, 'custom-banner-test', true);
    assert.equal(customBanner.customProgramCacheKey(), 'custom-banner-test');
    customBanner.dispose();
  } finally {
    scenery.dispose();
  }
});
