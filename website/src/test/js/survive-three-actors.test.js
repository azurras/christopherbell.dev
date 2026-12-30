import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../../main/resources/static/js/vendor/three.module.min.js';
import { ACTOR_FRESNEL_CACHE_KEY, createThreeActors } from '../../main/resources/static/js/survive-three-actors.js';
import { buildWeaponMesh, createWeaponFactory, normalizeWeaponKind, WEAPON_KINDS } from '../../main/resources/static/js/survive-weapons.js';
import {
  CREEK_SPLASH_POOL_COUNT,
  FOOTSTEP_PUFF_POOL_COUNT,
  SLASH_RIBBON_POOL_COUNT,
  createCombatVfx,
  isOnDirtTrail,
  isWadingInCreek,
} from '../../main/resources/static/js/survive-combat-vfx.js';
import {
  BIRD_POOL_COUNT,
  BUTTERFLY_POOL_COUNT,
  computeAmbientLifeVisibility,
  createAmbientLife,
} from '../../main/resources/static/js/survive-ambient-life.js';
import { groundHeight, streamCenter } from '../../main/resources/static/js/survive-world-art.js';

function stubFetch(t) {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = () => new Promise(() => {});
}

test('contact shadow discs hug groundHeight + 0.03, remain non-pickable, stay flat when fallen, and scale by kind (AC-1)', t => {
  stubFetch(t);
  const actors = createThreeActors(null, null);
  try {
    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, moving: false },
      0,
      {
        status: 'COMBAT',
        phase: 'DAY',
        waystationKeeper: { id: 'keeper-1', x: 3, z: -4 },
        enemy: 'BEAR',
        nextStrikeAt: null,
      },
      [],
      1.0,
      [{ id: 'hog-1', kind: 'HOG', x: 5, z: -2, heading: 0 }],
      { id: 'bear-1', x: 2, z: -3, heading: 0 },
      null,
      null,
      { kind: 'WOLF', x: -4, z: -1, heading: 0.4, fall: { kind: 'fall', weight: 1, sink: 0 } },
      null,
    );

    const selfDisc = actors.contactShadowPool.get('self');
    const keeperDisc = actors.contactShadowPool.get('keeper:keeper-1');
    const bearDisc = actors.contactShadowPool.get('combat:bear-1');
    const defeatedDisc = actors.contactShadowPool.get('defeated');

    assert.ok(selfDisc && selfDisc.visible);
    assert.ok(keeperDisc && keeperDisc.visible);
    assert.ok(bearDisc && bearDisc.visible);
    assert.ok(defeatedDisc && defeatedDisc.visible);

    assert.equal(selfDisc.material.depthWrite, false);
    assert.equal(selfDisc.userData.pickable, false);
    assert.equal(selfDisc.position.y, groundHeight(0, 0) + 0.03);
    assert.equal(keeperDisc.position.y, groundHeight(3, -4) + 0.03);
    assert.equal(defeatedDisc.rotation.x, 0, 'fallen actor shadow disc must stay flat on the ground');
    assert.equal(defeatedDisc.rotation.z, 0);
    assert.ok(bearDisc.scale.x > selfDisc.scale.x, 'bear contact shadow must scale larger than humanoid');

    const dayOpacity = selfDisc.material.opacity;
    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true },
      0,
      { status: 'EXPLORING', phase: 'NIGHT' },
      [],
      2.0,
      [],
      null,
      null,
      null,
      null,
      null,
    );
    assert.equal(keeperDisc.visible, false, 'hidden actor contact shadow must hide');
    assert.equal(bearDisc.visible, false);
    assert.ok(selfDisc.material.opacity < dayOpacity, 'night contact shadow opacity dims for soft moonlight');
  } finally {
    actors.dispose();
  }
});

test('Fresnel rim-lighting patches actor and wildlife materials with unique cache key and excludes eyes and structures (AC-2)', t => {
  stubFetch(t);
  const actors = createThreeActors(null, null);
  try {
    const excluded = ['mat_eye', 'mat_amber_eye', 'mat_timber', 'mat_bark', 'mat_sail'];
    for (const [name, mat] of Object.entries(actors.materials.base)) {
      if (excluded.includes(name)) {
        assert.notEqual(mat.customProgramCacheKey?.(), ACTOR_FRESNEL_CACHE_KEY, `${name} must not receive Fresnel rim shader`);
      } else {
        assert.equal(typeof mat.onBeforeCompile, 'function', `${name} must define onBeforeCompile`);
        assert.equal(mat.customProgramCacheKey(), ACTOR_FRESNEL_CACHE_KEY, `${name} must define unique cache key`);
      }
    }

    for (const role of Object.values(actors.materials.roleOverrides)) {
      for (const mat of Object.values(role)) {
        assert.equal(mat.customProgramCacheKey(), ACTOR_FRESNEL_CACHE_KEY, 'role override materials must receive Fresnel rim shader');
      }
    }

    // Verify shader patch targets real Three.js 0.169.0 standard fragment chunks cleanly.
    const fakeShader = {
      uniforms: {},
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    actors.materials.base.mat_armor.onBeforeCompile(fakeShader);
    assert.ok(fakeShader.fragmentShader.includes('uniform vec3 uRimColor;'));
    assert.ok(fakeShader.fragmentShader.includes('totalEmissiveRadiance += uRimColor * ffxiRimFactor;'));
    assert.ok(fakeShader.uniforms.uRimColor && fakeShader.uniforms.uRimStrength && fakeShader.uniforms.uRimPower);

    // Phase uniform shifts across DAY / DUSK / NIGHT.
    actors.materials.updateRimForPhase('DAY');
    const dayHex = actors.rimUniforms.uRimColor.value.getHex();
    const dayStrength = actors.rimUniforms.uRimStrength.value;

    actors.materials.updateRimForPhase('DUSK');
    const duskHex = actors.rimUniforms.uRimColor.value.getHex();
    const duskStrength = actors.rimUniforms.uRimStrength.value;

    actors.materials.updateRimForPhase('NIGHT');
    const nightHex = actors.rimUniforms.uRimColor.value.getHex();
    const nightStrength = actors.rimUniforms.uRimStrength.value;

    assert.notEqual(dayHex, duskHex);
    assert.notEqual(duskHex, nightHex);
    assert.ok(duskStrength > dayStrength);
    assert.ok(nightStrength > dayStrength);
  } finally {
    actors.dispose();
  }
});

test('weapon factory builds sculpted FFXI silhouettes, reuses cached resources, and disposes each once (AC-3)', t => {
  stubFetch(t);
  assert.equal(normalizeWeaponKind('STONE_AXE'), 'AXE');
  assert.equal(normalizeWeaponKind('AXE'), 'AXE');
  assert.equal(normalizeWeaponKind('SPEAR'), 'SPEAR');
  assert.equal(normalizeWeaponKind('CLUB'), 'CLUB');
  assert.equal(normalizeWeaponKind('KEEPER_STAFF'), 'KEEPER_STAFF');
  assert.equal(normalizeWeaponKind('BROADSWORD'), 'SWORD');

  const factory = createWeaponFactory();
  const disposeCounts = new Map();
  const trackOnce = resource => {
    if (disposeCounts.has(resource)) return;
    const original = resource.dispose.bind(resource);
    disposeCounts.set(resource, 0);
    resource.dispose = () => {
      disposeCounts.set(resource, disposeCounts.get(resource) + 1);
      original();
    };
  };

  for (const kind of WEAPON_KINDS) {
    const first = buildWeaponMesh(kind, factory);
    const second = buildWeaponMesh(kind, factory);
    assert.equal(first.children.length, second.children.length, `${kind} mesh counts must match`);
    assert.ok(first.children.length >= 5, `${kind} must use multi-part sculpted geometry`);
    for (let index = 0; index < first.children.length; index++) {
      assert.equal(first.children[index].geometry, second.children[index].geometry, `${kind} part ${index} must reuse geometry`);
      assert.equal(first.children[index].material, second.children[index].material, `${kind} part ${index} must reuse material`);
      trackOnce(first.children[index].geometry);
      trackOnce(first.children[index].material);
    }
  }

  const bucklerA = factory.buildBuckler();
  const bucklerB = factory.buildBuckler();
  assert.equal(bucklerA.children[0].geometry, bucklerB.children[0].geometry);
  assert.equal(bucklerA.children[0].material, bucklerB.children[0].material);
  for (const child of bucklerA.children) {
    trackOnce(child.geometry);
    trackOnce(child.material);
  }

  const beforeStats = factory.stats();
  assert.ok(beforeStats.geometryCount >= 20);
  assert.equal(beforeStats.disposed, false);
  factory.dispose();
  factory.dispose();
  for (const count of disposeCounts.values()) {
    assert.equal(count, 1, 'every cached weapon geometry and material must be disposed exactly once');
  }

  // Verify actors.dispose() disposes roleOverrides and weaponFactory resources exactly once after swaps.
  const actors = createThreeActors(null, null);
  const actorMatCounts = new Map();
  const trackActorMat = mat => {
    if (actorMatCounts.has(mat)) return;
    const original = mat.dispose.bind(mat);
    actorMatCounts.set(mat, 0);
    mat.dispose = () => {
      actorMatCounts.set(mat, actorMatCounts.get(mat) + 1);
      original();
    };
  };
  for (const mat of Object.values(actors.materials.base)) trackActorMat(mat);
  for (const role of Object.values(actors.materials.roleOverrides)) {
    for (const mat of Object.values(role)) trackActorMat(mat);
  }

  actors.sync(
    { x: 0, z: 0, heading: 0, animate: true },
    0,
    { status: 'COMBAT', phase: 'DAY', weapon: 'SWORD', defending: true, waystationKeeper: { id: 'k1', x: 3, z: -2 } },
    [],
    1.0,
    [],
    { id: 'e1', x: 2, z: -1, heading: 0 },
    null,
    null,
    null,
    null,
  );
  actors.sync(
    { x: 0, z: 0, heading: 0, animate: true },
    0,
    { status: 'COMBAT', phase: 'DAY', weapon: 'SPEAR', defending: false, waystationKeeper: { id: 'k1', x: 3, z: -2 } },
    [],
    1.2,
    [],
    { id: 'e1', x: 2, z: -1, heading: 0 },
    null,
    null,
    null,
    null,
  );
  assert.ok([...actorMatCounts.values()].every(count => count === 0), 'weapon swaps must not dispose actor materials');

  actors.dispose();
  actors.dispose();
  for (const count of actorMatCounts.values()) {
    assert.equal(count, 1, 'every shared base and roleOverride material must be disposed exactly once');
  }
});

test('combat VFX enforces bounded pools, trail/creek/bridge checks, slash ribbons, and reduced motion hiding (AC-4)', () => {
  const creekZ = streamCenter(6);
  assert.equal(isOnDirtTrail(0, -10), true, 'North Gate road centerline is dirt trail');
  assert.equal(isOnDirtTrail(0, -26), false, 'North Gate bridge deck is excluded from dirt trail puffs');
  assert.equal(isWadingInCreek(6, creekZ), true, 'off-bridge stream channel counts as creek wading');
  assert.equal(isWadingInCreek(0, streamCenter(0)), false, 'walking across the bridge deck is not creek wading');

  const vfx = createCombatVfx();
  try {
    assert.equal(vfx.slashPool.count, SLASH_RIBBON_POOL_COUNT);
    assert.equal(vfx.slashPool.object.children.length, 4);
    assert.equal(vfx.puffPool.count, FOOTSTEP_PUFF_POOL_COUNT);
    assert.equal(vfx.puffPool.object.children.length, 16);
    assert.equal(vfx.splashPool.count, CREEK_SPLASH_POOL_COUNT);
    assert.equal(vfx.splashPool.object.children.length, 10);

    vfx.update({
      seconds: 1.0,
      animate: true,
      slashRequests: [
        { x: 0, z: -10, heading: 0, weaponKind: 'SWORD', weaponSkill: false, ageSeconds: 0.16 },
        { x: 2, z: -10, heading: 1, weaponKind: 'SPEAR', weaponSkill: true, ageSeconds: 0.25 },
      ],
      walkers: [
        { key: 'trail-walker', x: 0, z: -10, moving: true },
        { key: 'creek-walker', x: 6, z: creekZ, moving: true },
        { key: 'bridge-walker', x: 0, z: -26, moving: true },
      ],
      weatherState: { active: 'CLEAR', rainStrength: 0 },
    });

    const firstCounts = vfx.counts();
    assert.equal(firstCounts.activeRibbons, 2);
    assert.equal(firstCounts.activePuffs, 1, 'dirt trail walker spawns a footstep puff; bridge walker does not');
    assert.equal(firstCounts.activeSplashes, 1, 'creek walker spawns a splash ring; bridge walker does not');

    // Step forward along trail & creek to spawn more effects cleanly.
    vfx.update({
      seconds: 1.1,
      animate: true,
      slashRequests: [],
      walkers: [
        { key: 'trail-walker', x: 0, z: -11.2, moving: true },
        { key: 'creek-walker', x: 7.1, z: streamCenter(7.1), moving: true },
      ],
      weatherState: { active: 'RAIN', rainStrength: 1 },
    });
    const secondCounts = vfx.counts();
    assert.equal(secondCounts.activeRibbons, 0);
    assert.ok(secondCounts.activePuffs >= 2);
    assert.ok(secondCounts.activeSplashes >= 2);

    // Reduced motion hides everything cleanly.
    vfx.update({
      seconds: 1.2,
      animate: false,
      slashRequests: [{ x: 0, z: -10, heading: 0, weaponKind: 'SWORD', weaponSkill: true, ageSeconds: 0.2 }],
      walkers: [{ key: 'trail-walker', x: 0, z: -12.5, moving: true }],
      weatherState: { active: 'CLEAR', rainStrength: 0 },
    });
    assert.deepEqual(vfx.counts(), { activeRibbons: 0, activePuffs: 0, activeSplashes: 0 });
  } finally {
    vfx.dispose();
  }
});

test('ambient life pools birds and butterflies with exact phase, weather, and reduced-motion matrix (AC-5)', () => {
  const clear = { active: 'CLEAR', weights: { clear: 1, mist: 0, rain: 0 }, rainStrength: 0 };
  const mist = { active: 'MIST', weights: { clear: 0, mist: 1, rain: 0 }, rainStrength: 0 };
  const rain = { active: 'RAIN', weights: { clear: 0, mist: 0, rain: 1 }, rainStrength: 1 };

  assert.deepEqual(computeAmbientLifeVisibility('DAY', clear, true), { birdOpacity: 1, butterflyOpacity: 1 });
  const dayMist = computeAmbientLifeVisibility('DAY', mist, true);
  assert.ok(dayMist.birdOpacity > 0 && dayMist.birdOpacity < 1, 'birds fade during MIST');
  assert.equal(dayMist.butterflyOpacity, 0, 'butterflies hide strictly during MIST');

  const duskClear = computeAmbientLifeVisibility('DUSK', clear, true);
  assert.ok(duskClear.birdOpacity > 0 && duskClear.birdOpacity < 1, 'birds fade during DUSK');
  assert.equal(duskClear.butterflyOpacity, 0, 'butterflies hide during DUSK');

  assert.deepEqual(computeAmbientLifeVisibility('DAY', rain, true), { birdOpacity: 0, butterflyOpacity: 0 });
  assert.deepEqual(computeAmbientLifeVisibility('NIGHT', clear, true), { birdOpacity: 0, butterflyOpacity: 0 });
  assert.deepEqual(computeAmbientLifeVisibility('DAY', clear, false), { birdOpacity: 0, butterflyOpacity: 0 });

  const life = createAmbientLife();
  try {
    assert.equal(life.birdPool.count, BIRD_POOL_COUNT);
    assert.equal(life.birdPool.object.children.length, 5);
    assert.equal(life.butterflyPool.count, BUTTERFLY_POOL_COUNT);
    assert.equal(life.butterflyPool.object.children.length, 12);

    life.update(2.0, 'DAY', clear, true);
    assert.equal(life.birdPool.object.visible, true);
    assert.equal(life.butterflyPool.object.visible, true);

    life.update(2.5, 'DAY', mist, true);
    assert.equal(life.birdPool.object.visible, true);
    assert.equal(life.butterflyPool.object.visible, false);

    life.update(3.0, 'DAY', rain, true);
    assert.equal(life.birdPool.object.visible, false);
    assert.equal(life.butterflyPool.object.visible, false);

    life.update(3.5, 'NIGHT', clear, true);
    assert.equal(life.birdPool.object.visible, false);
    assert.equal(life.butterflyPool.object.visible, false);

    life.update(4.0, 'DAY', clear, false);
    assert.equal(life.birdPool.object.visible, false);
    assert.equal(life.butterflyPool.object.visible, false);

    life.group.traverse(node => {
      assert.equal(node.userData.pickable, false, 'every ambient life node must be non-pickable');
    });
  } finally {
    life.dispose();
  }
});

test('all new non-interactive helper meshes stay excluded from actors.pickables (AC-6)', t => {
  stubFetch(t);
  const actors = createThreeActors(null, null);
  try {
    actors.sync(
      { x: 0, z: -10, heading: 0, animate: true, moving: true },
      0,
      { status: 'EXPLORING', phase: 'DAY', weapon: 'SWORD', waystationKeeper: { id: 'keeper-1', x: 3, z: -8 } },
      [],
      1.5,
      [{ id: 'hog-1', kind: 'HOG', x: 4, z: -11, heading: 0, moving: true }],
      null,
      { action: 'ATTACK', ageSeconds: 0.16 },
      null,
      null,
      'hog-1',
      { active: 'CLEAR', weights: { clear: 1, mist: 0, rain: 0 }, rainStrength: 0 },
    );

    const pickableSet = new Set(actors.pickables);
    const nonPickableGroups = [actors.contactShadowGroup, actors.combatVfx.group, actors.ambientLife.group];
    for (const subgroup of nonPickableGroups) {
      subgroup.traverse(node => {
        assert.equal(node.userData.pickable, false, 'new VFX/shadow/ambient node must set pickable === false');
        assert.equal(pickableSet.has(node), false, 'new VFX/shadow/ambient node must not enter actors.pickables');
        assert.equal(node.userData.targetId ?? null, null);
      });
    }
  } finally {
    actors.dispose();
  }
});
