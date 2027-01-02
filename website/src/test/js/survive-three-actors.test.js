import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from '../../main/resources/static/js/vendor/three.module.min.js';
import {
  ACTOR_FRESNEL_CACHE_KEY,
  RIM_PRESETS,
  cloneSkinnedHierarchy,
  createThreeActors,
  selectActorClip,
} from '../../main/resources/static/js/survive-three-actors.js';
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

test('Fresnel rim-lighting uses subtle presets, excludes hair/face/skin/cloth/eyes/structures, and calibrates PBR roughness/metalness (AC-5)', t => {
  stubFetch(t);
  assert.equal(RIM_PRESETS.DAY.strength, 0.06);
  assert.equal(RIM_PRESETS.DUSK.strength, 0.10);
  assert.equal(RIM_PRESETS.NIGHT.strength, 0.09);

  const actors = createThreeActors(null, null);
  try {
    const excluded = [
      'mat_eye', 'mat_amber_eye', 'mat_timber', 'mat_bark', 'mat_sail',
      'mat_hair', 'mat_face', 'mat_skin', 'mat_tunic', 'mat_cloak', 'mat_keeper',
    ];
    for (const [name, mat] of Object.entries(actors.materials.base)) {
      if (excluded.includes(name)) {
        assert.notEqual(mat.customProgramCacheKey?.(), ACTOR_FRESNEL_CACHE_KEY, `${name} must not receive Fresnel rim shader`);
      } else {
        assert.equal(typeof mat.onBeforeCompile, 'function', `${name} must define onBeforeCompile`);
        assert.equal(mat.customProgramCacheKey(), ACTOR_FRESNEL_CACHE_KEY, `${name} must define unique cache key`);
      }
    }

    // Cloth role overrides remain matte without Fresnel rim; armor overrides keep subtle rim.
    assert.notEqual(actors.materials.roleOverrides.ally.mat_tunic.customProgramCacheKey?.(), ACTOR_FRESNEL_CACHE_KEY);
    assert.notEqual(actors.materials.roleOverrides.raider.mat_tunic.customProgramCacheKey?.(), ACTOR_FRESNEL_CACHE_KEY);
    assert.equal(actors.materials.roleOverrides.keeper.mat_armor.customProgramCacheKey(), ACTOR_FRESNEL_CACHE_KEY);
    assert.equal(actors.materials.roleOverrides.raider.mat_armor.customProgramCacheKey(), ACTOR_FRESNEL_CACHE_KEY);

    // Calibrated PBR values: matte cloth (>= 0.85), semi-matte leather (0.65), realistic steel (metalness 0.55, roughness 0.42).
    assert.ok(actors.materials.base.mat_tunic.roughness >= 0.85);
    assert.ok(actors.materials.base.mat_cloak.roughness >= 0.85);
    assert.ok(actors.materials.base.mat_keeper.roughness >= 0.85);
    assert.ok(actors.materials.roleOverrides.ally.mat_tunic.roughness >= 0.85);
    assert.ok(actors.materials.roleOverrides.raider.mat_tunic.roughness >= 0.85);
    assert.equal(actors.materials.base.mat_leather.roughness, 0.65);
    assert.equal(actors.materials.base.mat_armor.metalness, 0.55);
    assert.equal(actors.materials.base.mat_armor.roughness, 0.42);
    assert.equal(actors.materials.roleOverrides.raider.mat_armor.metalness, 0.55);
    assert.equal(actors.materials.roleOverrides.raider.mat_armor.roughness, 0.42);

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
    assert.equal(dayStrength, 0.06);
    assert.equal(duskStrength, 0.10);
    assert.equal(nightStrength, 0.09);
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

test('selectActorClip maps adventurer and quadruped states to embedded glTF clips (AC-4)', () => {
  assert.equal(selectActorClip('adventurer', 'EXPLORING', false, null), 'Idle');
  assert.equal(selectActorClip('adventurer', 'EXPLORING', true, null), 'Run');
  assert.equal(selectActorClip('adventurer', 'EXPLORING', 0.4, null), 'Run');
  assert.equal(selectActorClip('adventurer', 'EXPLORING', true, { kind: 'walk' }), 'Walk');
  assert.equal(selectActorClip('adventurer', 'EXPLORING', 0.8, { kind: 'run' }), 'Run');
  assert.equal(selectActorClip('adventurer', 'COMBAT', false, null), 'CombatIdle');
  assert.equal(selectActorClip('adventurer', 'COMBAT', false, { kind: 'ready' }), 'CombatIdle');
  assert.equal(selectActorClip('adventurer', 'COMBAT', false, { kind: 'brace' }), 'Defend');
  assert.equal(selectActorClip('adventurer', 'COMBAT', false, { kind: 'defend' }), 'Defend');
  assert.equal(selectActorClip('adventurer', 'COMBAT', false, { kind: 'strike' }), 'Attack');
  assert.equal(selectActorClip('adventurer', 'COMBAT', false, { kind: 'strike', weaponSkill: true }), 'Skill');
  assert.equal(selectActorClip('adventurer', 'COMBAT', false, { recoil: 0.6 }), 'Hit');
  assert.equal(selectActorClip('adventurer', 'EXPLORING', false, { kind: 'fish' }), 'Fish');
  assert.equal(selectActorClip('adventurer', 'SLEEPING', false, null), 'Rest');

  assert.equal(selectActorClip('wolf', 'EXPLORING', false, null), 'Idle');
  assert.equal(selectActorClip('wolf', 'EXPLORING', true, null), 'Walk');
  assert.equal(selectActorClip('wolf', 'EXPLORING', 0.35, null), 'Walk');
  assert.equal(selectActorClip('boar', 'COMBAT', false, { kind: 'strike', forward: 0.4 }), 'Attack');
  assert.equal(selectActorClip('bear', 'COMBAT', false, { kind: 'fall', weight: 1 }), 'Fall');
});

test('cloneSkinnedHierarchy rebinds independent Skeletons while sharing BufferGeometry (AC-4)', () => {
  const root = new THREE.Group();
  const boneA = new THREE.Bone();
  boneA.name = 'Root';
  const boneB = new THREE.Bone();
  boneB.name = 'HandR';
  boneA.add(boneB);
  root.add(boneA);

  const geom = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  const posCount = geom.attributes.position.count;
  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(posCount * 4), 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(posCount * 4).fill(0.25), 4));
  const mat = new THREE.MeshStandardMaterial();
  const skinned = new THREE.SkinnedMesh(geom, mat);
  const skeleton = new THREE.Skeleton([boneA, boneB]);
  skinned.bind(skeleton);
  root.add(skinned);

  const cloneA = cloneSkinnedHierarchy(root);
  const cloneB = cloneSkinnedHierarchy(root);
  const meshA = cloneA.children.find(c => c.isSkinnedMesh);
  const meshB = cloneB.children.find(c => c.isSkinnedMesh);

  assert.ok(meshA && meshB);
  assert.equal(meshA.geometry, geom, 'cloned SkinnedMesh must share BufferGeometry');
  assert.notEqual(meshA.skeleton, skeleton, 'cloneA must own an independent Skeleton');
  assert.notEqual(meshA.skeleton, meshB.skeleton, 'cloneA and cloneB must not share a Skeleton');
  assert.notEqual(meshA.skeleton.bones[1], boneB, 'cloneA bones must be cloned');
  assert.notEqual(meshA.skeleton.bones[1], meshB.skeleton.bones[1], 'cloneA and cloneB bones must be distinct');

  geom.dispose();
  mat.dispose();
});

test('rigged GLBs drive AnimationMixer crossfades, attach weapons to HandR bone, respect reduced motion, and dispose cleanly (AC-4)', async t => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const ronfaureDir = path.resolve(testDir, '../../main/resources/static/images/survive/ronfaure');
  const glbCache = new Map();
  for (const file of ['ffxi-adventurer.glb', 'ffxi-boar.glb', 'ffxi-wolf.glb', 'ffxi-bear.glb']) {
    const buf = await fs.readFile(path.join(ronfaureDir, file));
    glbCache.set(file, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }

  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async url => {
    const filename = String(url).split('/').pop();
    const arrayBuffer = glbCache.get(filename);
    if (!arrayBuffer) return { ok: false, status: 404 };
    return { ok: true, status: 200, arrayBuffer: async () => arrayBuffer.slice(0) };
  };

  const actors = createThreeActors(null, null);
  try {
    // Allow async GLTFLoader.parse microtasks to populate templates.
    await new Promise(resolve => setTimeout(resolve, 60));

    // Frame 1: Idle player with SWORD + defending buckler, ally player, and walking wolf.
    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, moving: false },
      0,
      { status: 'COMBAT', phase: 'DAY', weapon: 'SWORD', defending: true, nextStrikeAt: Date.now() + 1000 },
      [{ survivorId: 'ally-1', x: 3, z: 0, heading: 0, status: 'EXPLORING', moving: true, appearance: { weapon: 'SPEAR' } }],
      1.0,
      [{ id: 'wolf-1', kind: 'WOLF', x: 5, z: -2, heading: 0, moving: true }],
      null,
      null,
      null,
      null,
      null,
    );

    const selfEntry = actors.getActorEntry('self');
    const allyEntry = actors.getActorEntry('player:ally-1');
    const wolfEntry = actors.getActorEntry('animal:wolf-1');
    assert.ok(selfEntry?.isSkinned && selfEntry.mixer, 'adventurer must load as SkinnedMesh with AnimationMixer');
    assert.ok(allyEntry?.isSkinned && allyEntry.mixer, 'ally adventurer must have independent AnimationMixer');
    assert.notEqual(selfEntry.mixer, allyEntry.mixer);
    assert.ok(wolfEntry?.isSkinned && wolfEntry.mixer, 'wolf must load as SkinnedMesh with AnimationMixer');

    // Weapon attaches directly to HandR bone and buckler attaches to ArmL bone.
    assert.ok(selfEntry.joints.handR?.isBone, 'HandR must be a skeletal Bone');
    assert.equal(selfEntry.weaponMesh?.parent, selfEntry.joints.handR, 'weapon must attach directly to HandR bone');
    assert.ok(selfEntry.joints.armL?.isBone, 'ArmL must be a skeletal Bone');
    assert.equal(selfEntry.bucklerMesh?.parent, selfEntry.joints.armL, 'buckler must attach directly to ArmL bone');

    // Verify independent clip transitions across Attack -> Skill -> Fish -> Rest and wolf Walk -> Fall.
    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, moving: false },
      0,
      { status: 'COMBAT', phase: 'DAY', weapon: 'SWORD' },
      [],
      1.05,
      [{ id: 'wolf-1', kind: 'WOLF', x: 5, z: -2, heading: 0, moving: true }],
      null,
      { action: 'ATTACK', ageSeconds: 0.15 },
      null,
      null,
      null,
    );
    assert.equal(selfEntry.activeClip, 'Attack');
    assert.equal(wolfEntry.activeClip, 'Walk');

    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, moving: false },
      0,
      { status: 'COMBAT', phase: 'DAY', weapon: 'SWORD' },
      [],
      1.10,
      [],
      null,
      { action: 'WEAPON_SKILL', ageSeconds: 0.2 },
      null,
      { kind: 'WOLF', x: 4, z: -1, heading: 0, fall: { kind: 'fall', weight: 1, sink: 0 } },
      null,
    );
    assert.equal(selfEntry.activeClip, 'Skill');
    const defeatedWolf = actors.getActorEntry('defeated');
    assert.equal(defeatedWolf?.activeClip, 'Fall');

    // Reduced motion (animate === false) freezes mixer time deterministically.
    actors.sync(
      { x: 0, z: 0, heading: 0, animate: false, moving: false },
      0,
      { status: 'SLEEPING', phase: 'NIGHT', weapon: 'SWORD' },
      [],
      1.50,
      [],
      null,
      null,
      null,
      null,
      null,
    );
    assert.equal(selfEntry.activeClip, 'Rest');
    assert.equal(selfEntry.actions.Rest.time, 0, 'reduced motion must hold Rest clip at time 0');

    // Disposal clears mixers cleanly.
    actors.dispose();
    assert.equal(selfEntry.mixer, null);
    assert.equal(wolfEntry.mixer, null);
  } finally {
    actors.dispose();
  }
});

test('ffxi-adventurer.glb ships 10 clips, 25+ bones, 5k-9k tris, <500KB, no cone cloak, continuous Run without Idle flicker, and combat stance/re-triggering', async t => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const glbPath = path.resolve(testDir, '../../main/resources/static/images/survive/ronfaure/ffxi-adventurer.glb');
  const buf = await fs.readFile(glbPath);
  assert.ok(buf.byteLength < 500 * 1024, `ffxi-adventurer.glb must stay under 500 KB (got ${buf.byteLength})`);

  const chunkLen = buf.readUInt32LE(12);
  const gltfJson = JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8'));
  const clipNames = (gltfJson.animations ?? []).map(a => a.name).sort();
  assert.deepEqual(clipNames, ['Attack', 'CombatIdle', 'Defend', 'Fish', 'Hit', 'Idle', 'Rest', 'Run', 'Skill', 'Walk']);
  assert.ok((gltfJson.skins?.[0]?.joints?.length ?? 0) >= 25, 'adventurer rig must have at least 25 bones');
  const meshNames = (gltfJson.meshes ?? []).map(m => m.name);
  assert.equal(meshNames.includes('CloakMesh'), false, 'giant cone CloakMesh must be removed');
  let totalTris = 0;
  for (const mesh of gltfJson.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      assert.ok(prim.attributes.COLOR_0 != null, 'every primitive must carry baked vertex color AO');
      totalTris += gltfJson.accessors[prim.indices].count / 3;
    }
  }
  assert.ok(totalTris >= 5000 && totalTris <= 9000, `triangle count must be in 5000..9000 (got ${totalTris})`);

  const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async url => {
    if (String(url).endsWith('ffxi-adventurer.glb')) {
      return { ok: true, status: 200, arrayBuffer: async () => arrayBuffer.slice(0) };
    }
    return { ok: false, status: 404 };
  };

  const actors = createThreeActors(null, null);
  try {
    await new Promise(resolve => setTimeout(resolve, 60));

    // Continuous exploration movement across exact sine zero-crossings must NEVER flicker to Idle.
    const sampleTimes = [0.0, Math.PI / 11, 2 * Math.PI / 11, 0.57, 3 * Math.PI / 11, 1.0, 4 * Math.PI / 11];
    let selfEntry = null;
    for (const sec of sampleTimes) {
      actors.sync(
        { x: sec * 2, z: -2, heading: 0, animate: true, moving: true },
        0,
        { status: 'EXPLORING', phase: 'DAY', weapon: 'SWORD' },
        [],
        sec,
        [],
        null,
        null,
        null,
        null,
        null,
      );
      selfEntry = actors.getActorEntry('self');
      assert.equal(selfEntry.activeClip, 'Run', `moving exploration at t=${sec} must stay on Run`);
    }

    // COMBAT between strikes must hold CombatIdle, Defend while defending, and re-trigger consecutive Attacks from frame 0.
    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, moving: false },
      0,
      { status: 'COMBAT', phase: 'DAY', weapon: 'SWORD', nextStrikeAt: Date.now() + 1200 },
      [],
      2.0,
      [],
      { id: 'boar-1', x: 2, z: 0, heading: 0 },
      null,
      null,
      null,
      null,
    );
    assert.equal(selfEntry.activeClip, 'CombatIdle');

    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, moving: false },
      0,
      { status: 'COMBAT', phase: 'DAY', weapon: 'SWORD', defending: true, nextStrikeAt: Date.now() + 1200 },
      [],
      2.08,
      [],
      { id: 'boar-1', x: 2, z: 0, heading: 0 },
      null,
      null,
      null,
      null,
    );
    assert.equal(selfEntry.activeClip, 'Defend');

    // Strike 1 advances to ~0.40s, then Strike 2 arrives with fresh ageSeconds=0.02 and must reset Attack to frame 0!
    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, moving: false },
      0,
      { status: 'COMBAT', phase: 'DAY', weapon: 'SWORD', nextStrikeAt: Date.now() + 1200 },
      [],
      2.15,
      [],
      { id: 'boar-1', x: 2, z: 0, heading: 0 },
      { action: 'ATTACK', ageSeconds: 0.05, at: 1000 },
      null,
      null,
      null,
    );
    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, moving: false },
      0,
      { status: 'COMBAT', phase: 'DAY', weapon: 'SWORD', nextStrikeAt: Date.now() + 1200 },
      [],
      2.24,
      [],
      { id: 'boar-1', x: 2, z: 0, heading: 0 },
      { action: 'ATTACK', ageSeconds: 0.45, at: 1000 },
      null,
      null,
      null,
    );
    const timeBeforeRetrigger = selfEntry.actions.Attack.time;
    assert.ok(timeBeforeRetrigger > 0.05, 'first Attack must advance playback time');

    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, moving: false },
      0,
      { status: 'COMBAT', phase: 'DAY', weapon: 'SWORD', nextStrikeAt: Date.now() + 1200 },
      [],
      2.26,
      [],
      { id: 'boar-1', x: 2, z: 0, heading: 0 },
      { action: 'ATTACK', ageSeconds: 0.02, at: 2000 },
      null,
      null,
      null,
    );
    assert.equal(selfEntry.activeClip, 'Attack');
    assert.ok(selfEntry.actions.Attack.time < timeBeforeRetrigger, 'consecutive Attack must reset playback from frame 0');

    // Once strike expires during COMBAT, return to CombatIdle (not Idle).
    actors.sync(
      { x: 0, z: 0, heading: 0, animate: true, moving: false },
      0,
      { status: 'COMBAT', phase: 'DAY', weapon: 'SWORD', nextStrikeAt: Date.now() + 1200 },
      [],
      2.35,
      [],
      { id: 'boar-1', x: 2, z: 0, heading: 0 },
      null,
      null,
      null,
      null,
    );
    assert.equal(selfEntry.activeClip, 'CombatIdle');
  } finally {
    actors.dispose();
  }
});

const MIN_ACTOR_TRIANGLES = 6000;
const MAX_WILDLIFE_GLB_BYTES = 850 * 1024;
const WILDLIFE_REQUIRED_CLIPS = ['Attack', 'Fall', 'Idle', 'Walk'];
const ADVENTURER_REQUIRED_CLIPS = ['Attack', 'CombatIdle', 'Defend', 'Fish', 'Hit', 'Idle', 'Rest', 'Run', 'Skill', 'Walk'];

function parseGlbJson(glbBytes) {
  const jsonChunkByteLength = glbBytes.readUInt32LE(12);
  return JSON.parse(glbBytes.subarray(20, 20 + jsonChunkByteLength).toString('utf8'));
}

function summarizeGlbGeometry(gltfDocument) {
  let triangleCount = 0;
  let allPrimitivesHaveColorAo = true;
  let allPrimitivesHaveTexCoords = true;
  let allPrimitivesHaveNormals = true;
  for (const mesh of gltfDocument.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      const attributes = primitive.attributes ?? {};
      if (attributes.COLOR_0 == null) allPrimitivesHaveColorAo = false;
      if (attributes.TEXCOORD_0 == null) allPrimitivesHaveTexCoords = false;
      if (attributes.NORMAL == null) allPrimitivesHaveNormals = false;
      const indexCount = primitive.indices != null
        ? gltfDocument.accessors[primitive.indices].count
        : gltfDocument.accessors[attributes.POSITION].count;
      triangleCount += indexCount / 3;
    }
  }
  return {
    triangleCount,
    allPrimitivesHaveColorAo,
    allPrimitivesHaveTexCoords,
    allPrimitivesHaveNormals,
    skinCount: (gltfDocument.skins ?? []).length,
    jointCount: gltfDocument.skins?.[0]?.joints?.length ?? 0,
    materialNames: (gltfDocument.materials ?? []).map(material => material.name),
    clipNames: (gltfDocument.animations ?? []).map(clip => clip.name).sort(),
  };
}

function assertActorGlbContract(fileName, summary, { minTriangles, maxTriangles, requiredClips, requiredMaterials }) {
  assert.ok(
    summary.triangleCount >= minTriangles,
    `${fileName} must have at least ${minTriangles} triangles (got ${summary.triangleCount})`,
  );
  if (maxTriangles != null) {
    assert.ok(
      summary.triangleCount <= maxTriangles,
      `${fileName} must stay at or below ${maxTriangles} triangles (got ${summary.triangleCount})`,
    );
  }
  assert.ok(summary.skinCount >= 1, `${fileName} must include at least 1 skeletal skin (got ${summary.skinCount})`);
  assert.ok(summary.jointCount >= 14, `${fileName} must include at least 14 joints (got ${summary.jointCount})`);
  assert.equal(summary.allPrimitivesHaveNormals, true, `${fileName} must export vertex normals on every primitive`);
  assert.equal(summary.allPrimitivesHaveTexCoords, true, `${fileName} must export TEXCOORD_0 on every primitive`);
  assert.equal(summary.allPrimitivesHaveColorAo, true, `${fileName} must export baked COLOR_0 AO on every primitive`);
  for (const clipName of requiredClips) {
    assert.ok(summary.clipNames.includes(clipName), `${fileName} must embed animation clip ${clipName}`);
  }
  for (const materialName of requiredMaterials) {
    assert.ok(summary.materialNames.includes(materialName), `${fileName} must preserve material slot ${materialName}`);
  }
}

test('all four actor GLBs enforce >= 6,000 triangles, skeletal skins, COLOR_0 AO, materials, and embedded clips', async () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const ronfaureDir = path.resolve(testDir, '../../main/resources/static/images/survive/ronfaure');
  const actorContracts = [
    {
      fileName: 'ffxi-adventurer.glb',
      maxBytes: 500 * 1024,
      minTriangles: MIN_ACTOR_TRIANGLES,
      maxTriangles: 9000,
      requiredClips: ADVENTURER_REQUIRED_CLIPS,
      requiredMaterials: ['mat_tunic', 'mat_armor', 'mat_skin', 'mat_face'],
    },
    {
      fileName: 'ffxi-wolf.glb',
      maxBytes: MAX_WILDLIFE_GLB_BYTES,
      minTriangles: MIN_ACTOR_TRIANGLES,
      maxTriangles: 8500,
      requiredClips: WILDLIFE_REQUIRED_CLIPS,
      requiredMaterials: ['mat_wolf', 'mat_iron', 'mat_amber_eye'],
    },
    {
      fileName: 'ffxi-boar.glb',
      maxBytes: MAX_WILDLIFE_GLB_BYTES,
      minTriangles: MIN_ACTOR_TRIANGLES,
      maxTriangles: 8500,
      requiredClips: WILDLIFE_REQUIRED_CLIPS,
      requiredMaterials: ['mat_boar', 'mat_iron', 'mat_ivory', 'mat_eye'],
    },
    {
      fileName: 'ffxi-bear.glb',
      maxBytes: MAX_WILDLIFE_GLB_BYTES,
      minTriangles: MIN_ACTOR_TRIANGLES,
      maxTriangles: 8500,
      requiredClips: WILDLIFE_REQUIRED_CLIPS,
      requiredMaterials: ['mat_bear', 'mat_iron', 'mat_eye'],
    },
  ];

  for (const contract of actorContracts) {
    const glbBytes = await fs.readFile(path.join(ronfaureDir, contract.fileName));
    assert.ok(
      glbBytes.byteLength < contract.maxBytes,
      `${contract.fileName} must stay under ${contract.maxBytes} bytes (got ${glbBytes.byteLength})`,
    );
    const summary = summarizeGlbGeometry(parseGlbJson(glbBytes));
    assertActorGlbContract(contract.fileName, summary, contract);
  }

  // Negative counterexample: a 1,084-triangle wildlife mesh must fail the 6,000-triangle floor.
  assert.throws(
    () => assertActorGlbContract('low-poly-counterexample.glb', {
      triangleCount: 1084,
      allPrimitivesHaveColorAo: true,
      allPrimitivesHaveTexCoords: true,
      allPrimitivesHaveNormals: true,
      skinCount: 1,
      jointCount: 14,
      materialNames: ['mat_wolf', 'mat_iron', 'mat_amber_eye'],
      clipNames: WILDLIFE_REQUIRED_CLIPS,
    }, actorContracts[1]),
    /at least 6000 triangles/,
  );
});
