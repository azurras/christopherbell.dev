/** Articulated Blender .glb FFXI adventurers, wildlife enemies, weapons, boats, shelters, chevron, motes, and VFX. */
import * as THREE from './vendor/three.module.min.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { actionPose, combatStance, hitRecoil } from './survive-action-pose.js';
import { groundHeight } from './survive-world-art.js';
import { resolveSurviveAssetBase } from './survive-world-materials.js';
import { enemyFacing, fishingFloat, fishingHeading } from './survive-world-model.js';
import { createWeaponFactory } from './survive-weapons.js';
import { createCombatVfx } from './survive-combat-vfx.js';
import { createAmbientLife } from './survive-ambient-life.js';

const RAIDER_TINT = 0xd67e70;
const KEEPER_TINT = 0xf4eed0;
export const HIT_SPARK_POOL_COUNT = 28;
export const ACTOR_FRESNEL_CACHE_KEY = 'ffxi-actor-fresnel-rim-v1';

const RIM_EXCLUDED_MATERIALS = new Set([
  'mat_eye', 'mat_amber_eye', 'mat_timber', 'mat_bark', 'mat_sail',
  'mat_hair', 'mat_face', 'mat_skin', 'mat_tunic', 'mat_cloak', 'mat_keeper',
]);
export const RIM_PRESETS = Object.freeze({
  DAY: Object.freeze({ color: 0xffe8c2, strength: 0.06 }),
  DUSK: Object.freeze({ color: 0xffb87a, strength: 0.10 }),
  NIGHT: Object.freeze({ color: 0xc2d4f0, strength: 0.09 }),
});
const ONE_SHOT_CLIPS = new Set(['Attack', 'Skill', 'Hit', 'Fall']);
const COMBAT_CLIPS = new Set(['Attack', 'Skill', 'Hit', 'Defend', 'CombatIdle']);
const COMBAT_CROSSFADE_SECONDS = 0.06;
const LOCOMOTION_CROSSFADE_SECONDS = 0.15;
const MAX_MIXER_DT = 0.1;
const CONTACT_SHADOW_OPACITY = Object.freeze({ DAY: 0.42, DUSK: 0.34, NIGHT: 0.24 });
const CONTACT_SHADOW_OFFSET_Y = 0.03;

/** Return FFXI target chevron hex color for lock/combat state. */
export function targetChevronColorHex({ locked = false, engaged = false } = {}) {
  if (locked) return 0x5ce8ff;
  if (engaged) return 0xff5a4a;
  return 0xffd86a;
}

function createContactShadowResources() {
  const size = 32;
  const pixels = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const dx = (col - half) / half;
      const dy = (row - half) / half;
      const dist = Math.hypot(dx, dy);
      const normalized = Math.max(0, Math.min(1, 1 - dist));
      const alpha = normalized * normalized * (3 - 2 * normalized);
      const offset = (row * size + col) * 4;
      pixels[offset] = 10;
      pixels[offset + 1] = 14;
      pixels[offset + 2] = 8;
      pixels[offset + 3] = Math.round(alpha * 255);
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  const geometry = new THREE.CircleGeometry(1, 20);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    color: 0xffffff,
    transparent: true,
    opacity: CONTACT_SHADOW_OPACITY.DAY,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const group = new THREE.Group();
  group.userData.pickable = false;
  const discs = new Map();

  return {
    group,
    discs,
    geometry,
    material,
    texture,
    hideAll() {
      for (const disc of discs.values()) disc.visible = false;
    },
    placeFor(key, x, z, radius) {
      let disc = discs.get(key);
      if (!disc) {
        disc = new THREE.Mesh(geometry, material);
        disc.userData.pickable = false;
        disc.renderOrder = 1;
        group.add(disc);
        discs.set(key, disc);
      }
      disc.position.set(x, groundHeight(x, z) + CONTACT_SHADOW_OFFSET_Y, z);
      disc.rotation.set(0, 0, 0);
      disc.scale.setScalar(radius);
      disc.visible = true;
      return disc;
    },
    setPhaseLighting(phase, rainStrength) {
      const baseOpacity = CONTACT_SHADOW_OPACITY[phase] ?? CONTACT_SHADOW_OPACITY.DAY;
      const wetFactor = 1 - Math.max(0, Math.min(1, rainStrength)) * 0.3;
      material.opacity = baseOpacity * wetFactor;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
      discs.clear();
    },
  };
}

function contactShadowRadiusFor(kind, animalKind, scale = 1) {
  if (kind === 'adventurer') return 0.72 * scale;
  if (animalKind === 'BEAR') return 1.12 * scale;
  if (animalKind === 'WOLF') return 0.85 * scale;
  return 0.78 * scale;
}

function applyActorFresnelRim(material, rimUniforms) {
  material.customProgramCacheKey = () => ACTOR_FRESNEL_CACHE_KEY;
  material.onBeforeCompile = shader => {
    shader.uniforms.uRimColor = rimUniforms.uRimColor;
    shader.uniforms.uRimStrength = rimUniforms.uRimStrength;
    shader.uniforms.uRimPower = rimUniforms.uRimPower;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uRimPower;`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
float ffxiRimNdotV = clamp(abs(dot(normalize(geometryNormal), normalize(geometryViewDir))), 0.0, 1.0);
float ffxiRimFactor = pow(1.0 - ffxiRimNdotV, uRimPower) * uRimStrength;
totalEmissiveRadiance += uRimColor * ffxiRimFactor;`,
      );
  };
  return material;
}

function buildFallbackHumanoid(tintHex, isKeeper = false) {
  const root = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial({ color: tintHex, roughness: 0.82 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xd6ab8b, roughness: 0.78 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x573e2c, roughness: 0.88 });
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.22, 0.74, 8), cloth);
  torso.position.y = 1.24;
  torso.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), skin);
  head.position.y = 1.78;
  head.castShadow = true;
  const legGeom = new THREE.CylinderGeometry(0.08, 0.07, 0.82, 6);
  const legL = new THREE.Mesh(legGeom, leather);
  legL.position.set(-0.13, 0.41, 0);
  const legR = new THREE.Mesh(legGeom, leather);
  legR.position.set(0.13, 0.41, 0);
  root.add(torso, head, legL, legR);
  if (isKeeper) {
    const mantle = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.58, 8), new THREE.MeshStandardMaterial({ color: 0x4f734c, roughness: 0.88 }));
    mantle.position.y = 1.54;
    root.add(mantle);
  }
  return root;
}

function buildFallbackAnimal(kind) {
  const root = new THREE.Group();
  const color = kind === 'wolf' ? 0x7b8082 : kind === 'bear' ? 0x6a4834 : 0x7e5d4a;
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.46, 10, 8), mat);
  body.scale.set(0.85, 0.85, 1.35);
  body.position.y = 0.68;
  body.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 8), mat);
  head.position.set(0, 0.82, 0.68);
  root.add(body, head);
  return root;
}

function buildFallbackShelter() {
  const root = new THREE.Group();
  const canvasMat = new THREE.MeshStandardMaterial({ color: 0xcbb68c, roughness: 0.9, side: THREE.DoubleSide });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x725032, roughness: 0.88 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.24, 3.6), woodMat);
  base.position.y = 0.12;
  base.castShadow = true;
  base.receiveShadow = true;
  const tent = new THREE.Mesh(new THREE.ConeGeometry(2.15, 2.55, 4), canvasMat);
  tent.position.y = 1.48;
  tent.rotation.y = Math.PI / 4;
  tent.scale.set(1.0, 1.0, 1.2);
  tent.castShadow = true;
  root.add(base, tent);
  return root;
}

function buildFallbackBoat() {
  const root = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x754d2e, roughness: 0.84 });
  const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.65, 4.4, 8), woodMat);
  hull.rotation.x = Math.PI / 2;
  hull.scale.set(1, 1, 0.58);
  hull.position.y = 0.25;
  hull.castShadow = true;
  root.add(hull);
  return root;
}

function buildTargetChevron(glowTex) {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0xffd86a, transparent: true, opacity: 0.95 });
  const topCone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.24, 4), mat);
  topCone.position.y = 0.48;
  const botCone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.44, 4), mat);
  botCone.rotation.x = Math.PI;
  botCone.position.y = 0.14;
  topCone.userData.pickable = false;
  botCone.userData.pickable = false;
  const haloMat = new THREE.SpriteMaterial({
    map: glowTex ?? null,
    color: 0xffd86a,
    transparent: true,
    opacity: 0.56,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Sprite(haloMat);
  halo.position.y = 0.30;
  halo.scale.set(1.25, 1.25, 1);
  halo.userData.pickable = false;
  group.add(halo, topCone, botCone);
  group.userData.pickable = false;
  group.visible = false;
  return { group, mat, halo, haloMat };
}

function buildHitSparks() {
  const vertexCount = HIT_SPARK_POOL_COUNT * 2;
  const positions = new Float32Array(vertexCount * 3);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0xffe48a,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geom, mat);
  lines.userData.pickable = false;
  lines.frustumCulled = false;
  lines.visible = false;

  const directions = [];
  for (let i = 0; i < HIT_SPARK_POOL_COUNT; i++) {
    const theta = i * 2.39996;
    const phi = 0.25 + ((i * 7) % 11) * 0.11;
    const speed = 2.1 + ((i * 5) % 9) * 0.34;
    const sinPhi = Math.sin(phi);
    directions.push({
      dx: Math.cos(theta) * sinPhi,
      dy: Math.cos(phi) + 0.18,
      dz: Math.sin(theta) * sinPhi,
      speed,
    });
  }

  return {
    lines,
    geom,
    mat,
    directions,
    update(originX, originY, originZ, effect, animate) {
      if (!animate || !effect) {
        lines.visible = false;
        mat.opacity = 0;
        return;
      }
      const duration = effect.weaponSkill ? 0.68 : 0.36;
      if (!(effect.ageSeconds >= 0 && effect.ageSeconds < duration)) {
        lines.visible = false;
        mat.opacity = 0;
        return;
      }
      const age = effect.ageSeconds;
      const progress = age / duration;
      const boost = effect.weaponSkill ? 1.55 : 1.0;
      const tailLag = Math.max(0, age - (effect.weaponSkill ? 0.08 : 0.055));
      const gravity = 4.6;
      const posAttr = geom.attributes.position;
      for (let i = 0; i < directions.length; i++) {
        const d = directions[i];
        const v = d.speed * boost;
        const headX = originX + d.dx * v * age;
        const headY = originY + d.dy * v * age - 0.5 * gravity * age * age;
        const headZ = originZ + d.dz * v * age;
        const tailX = originX + d.dx * v * tailLag;
        const tailY = originY + d.dy * v * tailLag - 0.5 * gravity * tailLag * tailLag;
        const tailZ = originZ + d.dz * v * tailLag;
        posAttr.setXYZ(i * 2, tailX, tailY, tailZ);
        posAttr.setXYZ(i * 2 + 1, headX, headY, headZ);
      }
      posAttr.needsUpdate = true;
      mat.color.setHex(effect.weaponSkill ? 0x74eeff : 0xffe48a);
      mat.opacity = Math.max(0, (1 - progress) * (effect.weaponSkill ? 0.96 : 0.88));
      lines.visible = true;
    },
  };
}

function buildTargetRing() {
  const mat = new THREE.MeshBasicMaterial({ color: 0xffd86a, side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.RingGeometry(0.76, 0.88, 32), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.userData.pickable = false;
  mesh.visible = false;
  return { mesh, mat };
}

function buildAmbientMotes(glowTex) {
  const count = 56;
  const positions = new Float32Array(count * 3);
  const seeds = [];
  for (let i = 0; i < count; i++) {
    seeds.push({
      angle: i * 2.39996,
      dist: 4.5 + (i * 7 % 23) * 1.1,
      heightOffset: 0.85 + (i * 13 % 11) * 0.32,
    });
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    map: glowTex ?? null,
    color: 0xfff0a8,
    size: 0.24,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const points = new THREE.Points(geom, mat);
  points.userData.pickable = false;
  points.frustumCulled = false;
  return { points, geom, mat, seeds, count };
}

function createSharedActorMaterials(documentRoot, ronfaureBase) {
  const textures = [];
  const materials = [];
  const materialSet = new Set();
  const rimUniforms = {
    uRimColor: { value: new THREE.Color(RIM_PRESETS.DAY.color) },
    uRimStrength: { value: RIM_PRESETS.DAY.strength },
    uRimPower: { value: 2.8 },
  };
  const trackMat = (mat, applyRim = false) => {
    if (applyRim) applyActorFresnelRim(mat, rimUniforms);
    materials.push(mat);
    materialSet.add(mat);
    return mat;
  };
  const loader = documentRoot?.defaultView ? new THREE.TextureLoader() : null;
  const loadTex = (url, srgb = true, clamp = false) => {
    if (!loader) return null;
    const tex = loader.load(url);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    if (clamp) tex.flipY = false;
    tex.anisotropy = 4;
    textures.push(tex);
    return tex;
  };

  const armorMap = loadTex(`${ronfaureBase}/armor-diffuse.jpg`, true);
  const armorNorm = loadTex(`${ronfaureBase}/armor-normal.png`, false);
  const faceMap = loadTex(`${ronfaureBase}/face-diffuse.png`, true, true);
  const boarMap = loadTex(`${ronfaureBase}/boar-diffuse.jpg`, true);
  const boarNorm = loadTex(`${ronfaureBase}/boar-normal.png`, false);
  const wolfMap = loadTex(`${ronfaureBase}/wolf-diffuse.jpg`, true);
  const wolfNorm = loadTex(`${ronfaureBase}/wolf-normal.png`, false);
  const bearMap = loadTex(`${ronfaureBase}/bear-diffuse.jpg`, true);
  const bearNorm = loadTex(`${ronfaureBase}/bear-normal.png`, false);
  const timberMap = loadTex(`${ronfaureBase}/timber-diffuse.jpg`, true);
  const timberNorm = loadTex(`${ronfaureBase}/timber-normal.png`, false);
  const barkMap = loadTex(`${ronfaureBase}/bark-diffuse.jpg`, true);

  const base = {
    mat_armor: trackMat(new THREE.MeshStandardMaterial({
      color: 0xe6ecf4, map: armorMap, normalMap: armorNorm, normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 0.42, metalness: 0.55, emissive: 0x0a0c10, emissiveIntensity: 0.08, vertexColors: true,
    })),
    mat_tunic: trackMat(new THREE.MeshStandardMaterial({
      color: 0x2b436e, roughness: 0.88, metalness: 0.0, emissive: 0x080e18, emissiveIntensity: 0.06, vertexColors: true,
    })),
    mat_leather: trackMat(new THREE.MeshStandardMaterial({
      color: 0x5c3d26, roughness: 0.65, metalness: 0.05, emissive: 0x0c0805, emissiveIntensity: 0.06, vertexColors: true,
    })),
    mat_gold: trackMat(new THREE.MeshStandardMaterial({
      color: 0xe2ba56, roughness: 0.36, metalness: 0.72, vertexColors: true,
    })),
    mat_skin: trackMat(new THREE.MeshStandardMaterial({
      color: 0xe2bc9c, roughness: 0.74, metalness: 0.0, emissive: 0x100a06, emissiveIntensity: 0.06, vertexColors: true,
    })),
    mat_face: trackMat(new THREE.MeshStandardMaterial({
      color: 0xffffff, map: faceMap, roughness: 0.74, metalness: 0.0, emissive: 0x100a06, emissiveIntensity: 0.06,
    })),
    mat_hair: trackMat(new THREE.MeshStandardMaterial({
      color: 0x4a3220, roughness: 0.78, metalness: 0.0, vertexColors: true,
    })),
    mat_eye: trackMat(new THREE.MeshStandardMaterial({
      color: 0x182438, roughness: 0.2,
    })),
    mat_cloak: trackMat(new THREE.MeshStandardMaterial({
      color: 0x761b1c, roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide, vertexColors: true,
    })),
    mat_keeper: trackMat(new THREE.MeshStandardMaterial({
      color: 0x3b663e, roughness: 0.88, metalness: 0.0, emissive: 0x081008, emissiveIntensity: 0.06, vertexColors: true,
    })),
    mat_iron: trackMat(new THREE.MeshStandardMaterial({
      color: 0x2c2d32, roughness: 0.46, metalness: 0.68, vertexColors: true,
    })),
    mat_boar: trackMat(new THREE.MeshStandardMaterial({
      color: 0xdccbc0, map: boarMap, normalMap: boarNorm, normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.88, metalness: 0.0, emissive: 0x0c0805, emissiveIntensity: 0.06, vertexColors: true,
    })),
    mat_wolf: trackMat(new THREE.MeshStandardMaterial({
      color: 0xe4e8f0, map: wolfMap, normalMap: wolfNorm, normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.86, metalness: 0.0, emissive: 0x0a0d12, emissiveIntensity: 0.06, vertexColors: true,
    })),
    mat_bear: trackMat(new THREE.MeshStandardMaterial({
      color: 0xd8c4b4, map: bearMap, normalMap: bearNorm, normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.90, metalness: 0.0, emissive: 0x0e0805, emissiveIntensity: 0.06, vertexColors: true,
    })),
    mat_ivory: trackMat(new THREE.MeshStandardMaterial({ color: 0xf4ecd4, roughness: 0.34, vertexColors: true })),
    mat_amber_eye: trackMat(new THREE.MeshStandardMaterial({ color: 0xffc438, emissive: 0xff9818, emissiveIntensity: 1.1, roughness: 0.2 })),
    mat_timber: trackMat(new THREE.MeshStandardMaterial({
      color: 0xe2d0bc, map: timberMap, normalMap: timberNorm, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.85,
    })),
    mat_bark: trackMat(new THREE.MeshStandardMaterial({ color: 0xcab8a2, map: barkMap, roughness: 0.94 })),
    mat_sail: trackMat(new THREE.MeshStandardMaterial({ color: 0xe8dec6, roughness: 0.9, side: THREE.DoubleSide })),
  };

  for (const [name, mat] of Object.entries(base)) {
    if (!RIM_EXCLUDED_MATERIALS.has(name)) {
      applyActorFresnelRim(mat, rimUniforms);
    }
  }

  // Role-specific tunic/armor accent overrides (shared per role so cloning never leaks materials)
  const roleOverrides = {
    ally: {
      mat_tunic: trackMat(new THREE.MeshStandardMaterial({
        color: 0x3b6648, roughness: 0.88, metalness: 0.0, emissive: 0x081008, emissiveIntensity: 0.06, vertexColors: true,
      }), false),
    },
    keeper: {
      mat_tunic: base.mat_keeper,
      mat_armor: trackMat(new THREE.MeshStandardMaterial({
        color: 0x9aa88c, map: armorMap, normalMap: armorNorm, normalScale: new THREE.Vector2(0.75, 0.75),
        roughness: 0.58, metalness: 0.25, vertexColors: true,
      }), true),
    },
    raider: {
      mat_tunic: trackMat(new THREE.MeshStandardMaterial({
        color: 0x6e201c, roughness: 0.88, metalness: 0.0, emissive: 0x100404, emissiveIntensity: 0.06, vertexColors: true,
      }), false),
      mat_armor: trackMat(new THREE.MeshStandardMaterial({
        color: 0x6c6668, map: armorMap, normalMap: armorNorm, normalScale: new THREE.Vector2(0.85, 0.85),
        roughness: 0.42, metalness: 0.55, vertexColors: true,
      }), true),
    },
  };

  return {
    base,
    roleOverrides,
    rimUniforms,
    updateRimForPhase(phase) {
      const preset = RIM_PRESETS[phase] ?? RIM_PRESETS.DAY;
      rimUniforms.uRimColor.value.setHex(preset.color);
      rimUniforms.uRimStrength.value = preset.strength;
    },
    ownsMaterial(mat) {
      return materialSet.has(mat);
    },
    dispose() {
      materials.forEach(m => m.dispose());
      textures.forEach(t => t.dispose());
      materialSet.clear();
    },
  };
}

function bindRigMaterials(root, matLib, role = 'player') {
  const overrides = matLib.roleOverrides[role] ?? {};
  root.traverse(child => {
    if (!child.isMesh) return;
    const name = child.material?.name;
    const shared = overrides[name] ?? matLib.base[name];
    if (shared) child.material = shared;
    child.castShadow = true;
    child.receiveShadow = true;
  });
}

/** Clone a glTF hierarchy while rebinding every SkinnedMesh to its own cloned Skeleton. */
export function cloneSkinnedHierarchy(source) {
  const sourceNodes = [];
  source.traverse(node => sourceNodes.push(node));
  const clone = source.clone(true);
  const cloneNodes = [];
  clone.traverse(node => cloneNodes.push(node));

  const nodeMap = new Map();
  for (let i = 0; i < sourceNodes.length && i < cloneNodes.length; i++) {
    nodeMap.set(sourceNodes[i], cloneNodes[i]);
  }

  for (let i = 0; i < sourceNodes.length && i < cloneNodes.length; i++) {
    const src = sourceNodes[i];
    const dst = cloneNodes[i];
    if (!src.isSkinnedMesh || !src.skeleton) continue;
    const clonedBones = src.skeleton.bones.map(bone => nodeMap.get(bone) ?? bone);
    const clonedInverses = src.skeleton.boneInverses.map(inv => inv.clone());
    dst.bind(new THREE.Skeleton(clonedBones, clonedInverses), src.bindMatrix.clone());
  }
  return clone;
}

/** Select the target embedded glTF animation clip name for a rigged actor. */
export function selectActorClip(kind, status, movingOrStride, pose) {
  const isMoving = typeof movingOrStride === 'boolean'
    ? movingOrStride
    : Math.abs(Number(movingOrStride) || 0) > 0.04;
  if (kind === 'adventurer') {
    if (pose?.kind === 'weaponSkill' || (pose?.kind === 'strike' && pose?.weaponSkill)) return 'Skill';
    if (pose?.kind === 'strike') return 'Attack';
    if (pose?.recoil && pose.recoil > 0.15) return 'Hit';
    if (pose?.kind === 'brace' || pose?.kind === 'defend') return 'Defend';
    if (pose?.kind === 'fish') return 'Fish';
    if (pose?.kind === 'rest' || pose?.kind === 'sleep' || status === 'SLEEPING') return 'Rest';
    if (pose?.kind === 'run') return 'Run';
    if (pose?.kind === 'walk') return 'Walk';
    if (status === 'COMBAT' || pose?.kind === 'ready') return 'CombatIdle';
    if (isMoving) return 'Run';
    return 'Idle';
  }
  if (pose?.kind === 'fall' || status === 'DEAD') return 'Fall';
  if (pose?.kind === 'strike' || (pose?.forward && pose.forward > 0.08)) return 'Attack';
  if (isMoving) return 'Walk';
  return 'Idle';
}

function createMixerActions(rigRoot, animations) {
  if (!animations?.length) return null;
  const mixer = new THREE.AnimationMixer(rigRoot);
  const actions = Object.create(null);
  for (const clip of animations) {
    const action = mixer.clipAction(clip);
    if (ONE_SHOT_CLIPS.has(clip.name)) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = clip.name === 'Fall';
    } else {
      action.setLoop(THREE.LoopRepeat, Infinity);
    }
    actions[clip.name] = action;
  }
  return { mixer, actions };
}

function updateActorMixer(entry, clipName, dt, animate, pose = null) {
  if (!entry.mixer || !entry.actions) return;
  const resolved = entry.actions[clipName] ? clipName : (entry.actions.Idle ? 'Idle' : Object.keys(entry.actions)[0]);
  const nextAction = resolved ? entry.actions[resolved] : null;
  if (!nextAction) return;

  const isOneShot = ONE_SHOT_CLIPS.has(resolved);
  const actionToken = isOneShot && pose?.actionKey != null ? pose.actionKey : null;
  const oneShotProgress = isOneShot && Number.isFinite(pose?.progress) ? pose.progress : null;
  const tokenChanged = isOneShot && actionToken !== null && actionToken !== entry.activeActionToken;
  const progressReset = isOneShot
    && actionToken === null
    && entry.activeClip === resolved
    && oneShotProgress !== null
    && entry.lastOneShotProgress !== null
    && oneShotProgress < entry.lastOneShotProgress - 0.15;
  const shouldTrigger = entry.activeClip !== resolved || tokenChanged || progressReset;

  if (shouldTrigger) {
    const prevAction = entry.activeClip ? entry.actions[entry.activeClip] : null;
    const fadeSeconds = COMBAT_CLIPS.has(resolved) ? COMBAT_CROSSFADE_SECONDS : LOCOMOTION_CROSSFADE_SECONDS;
    nextAction.reset();
    nextAction.enabled = true;
    nextAction.setEffectiveTimeScale(1);
    nextAction.setEffectiveWeight(1);
    nextAction.play();
    if (prevAction && prevAction !== nextAction && animate) {
      prevAction.crossFadeTo(nextAction, fadeSeconds, false);
    } else if (prevAction && prevAction !== nextAction) {
      prevAction.stop();
    }
    entry.activeClip = resolved;
    entry.activeActionToken = actionToken;
  }

  entry.lastOneShotProgress = isOneShot ? oneShotProgress : null;
  if (!isOneShot) entry.activeActionToken = null;

  if (animate) {
    entry.mixer.update(dt);
  } else {
    nextAction.time = resolved === 'Fall' ? nextAction.getClip().duration : 0;
    entry.mixer.update(0);
  }
}

function extractJoints(rigRoot) {
  return {
    torso: rigRoot.getObjectByName('Torso') ?? null,
    body: rigRoot.getObjectByName('Body') ?? null,
    head: rigRoot.getObjectByName('Head') ?? null,
    armL: rigRoot.getObjectByName('ArmL') ?? null,
    armR: rigRoot.getObjectByName('ArmR') ?? null,
    handR: rigRoot.getObjectByName('HandR') ?? null,
    legL: rigRoot.getObjectByName('LegL') ?? null,
    legR: rigRoot.getObjectByName('LegR') ?? null,
    cloak: rigRoot.getObjectByName('Cloak') ?? null,
    keeperHood: rigRoot.getObjectByName('KeeperHood') ?? null,
    raiderHelm: rigRoot.getObjectByName('RaiderHelm') ?? null,
    legFL: rigRoot.getObjectByName('LegFL') ?? null,
    legFR: rigRoot.getObjectByName('LegFR') ?? null,
    legBL: rigRoot.getObjectByName('LegBL') ?? null,
    legBR: rigRoot.getObjectByName('LegBR') ?? null,
    tail: rigRoot.getObjectByName('Tail') ?? null,
  };
}

function animateHumanoidRig(joints, movingOrStride, pose, seconds, animate) {
  const stride = typeof movingOrStride === 'boolean'
    ? (movingOrStride && animate ? Math.sin(seconds * 11) : 0)
    : movingOrStride;
  const breath = animate ? Math.sin(seconds * 2.4) * 0.025 : 0;
  const runBoost = pose?.kind === 'run' ? 1.35 : 1.0;
  const swing = stride * 0.58 * runBoost;

  if (joints.legL) joints.legL.rotation.x = swing;
  if (joints.legR) joints.legR.rotation.x = -swing;

  let armLX = -swing * 0.72;
  let armRX = swing * 0.72;
  let torsoX = Math.abs(stride) * 0.08 + breath;
  let torsoY = 0;

  if (pose?.kind === 'strike' || pose?.kind === 'weaponSkill') {
    const w = pose.weight ?? Math.sin((pose.progress ?? 0.5) * Math.PI);
    armRX = -1.65 * w + 0.55;
    armLX = 0.45 * w;
    torsoY = 0.35 * w;
    torsoX = 0.14 * w;
  } else if (pose?.kind === 'brace' || pose?.kind === 'defend') {
    armLX = -0.75;
    armRX = -0.45;
    torsoX = 0.12;
  } else if (pose?.kind === 'fish') {
    armRX = -0.92 + (pose.bobberDip ?? 0) * 0.6;
    armLX = -0.35;
  }

  if (joints.armL) joints.armL.rotation.x = armLX;
  if (joints.armR) joints.armR.rotation.x = armRX;
  if (joints.torso) {
    joints.torso.rotation.x = torsoX;
    joints.torso.rotation.y = torsoY;
  }
  if (joints.head) {
    joints.head.rotation.y = animate && stride === 0 ? Math.sin(seconds * 0.9) * 0.08 : 0;
  }
  if (joints.cloak) {
    const breeze = animate ? Math.sin(seconds * 2.6) * 0.05 : 0;
    joints.cloak.rotation.x = 0.05 + breeze + Math.abs(stride) * 0.24;
  }
}

function animateQuadrupedRig(joints, movingOrStride, pose, seconds, animate) {
  const stride = typeof movingOrStride === 'boolean'
    ? (movingOrStride && animate ? Math.sin(seconds * 11) : 0)
    : movingOrStride;
  const breath = animate ? Math.sin(seconds * 2.8) * 0.03 : 0;
  const swing = stride * 0.55;
  if (joints.legFL) joints.legFL.rotation.x = swing;
  if (joints.legBR) joints.legBR.rotation.x = swing * 0.9;
  if (joints.legFR) joints.legFR.rotation.x = -swing;
  if (joints.legBL) joints.legBL.rotation.x = -swing * 0.9;
  if (joints.body) {
    joints.body.rotation.x = breath + (pose?.forward ? -0.14 : 0);
  }
  if (joints.head) {
    joints.head.rotation.x = (pose?.forward ? 0.28 : 0) + breath * 1.4;
    joints.head.rotation.y = animate && stride === 0 ? Math.sin(seconds * 1.4) * 0.10 : 0;
  }
  if (joints.tail) {
    joints.tail.rotation.y = animate ? Math.sin(seconds * 4.5) * 0.24 : 0;
  }
}

/** Manages pooled shadow-casting articulated Blender .glb actors, wildlife, structures, chevron, motes, and VFX. */
export function createThreeActors(documentRoot, glowTex) {
  const group = new THREE.Group();
  const pickables = [];
  const abortController = new AbortController();
  const actorPool = new Map();
  const templates = {};
  const sharedGeometries = [];
  const ronfaureBase = `${resolveSurviveAssetBase(documentRoot)}/ronfaure`;
  const matLib = createSharedActorMaterials(documentRoot, ronfaureBase);
  let disposed = false;
  let lastShelters = -1;
  let lastBoats = -1;
  let lastSeconds = null;

  // Abortable glTF loader for all 6 actor/structure models (runs fetch in both browser & Node unit tests)
  const gltfLoader = new GLTFLoader();
  const loadGlbTemplate = (key, filename) => {
    if (typeof fetch !== 'function') return;
    fetch(`${ronfaureBase}/${filename}`, { signal: abortController.signal })
      .then(res => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then(buf => {
        if (disposed) return;
        gltfLoader.parse(buf, '', gltf => {
          if (disposed) {
            gltf.scene.traverse(c => { c.geometry?.dispose?.(); c.material?.dispose?.(); });
            return;
          }
          let hasSkinnedMesh = false;
          gltf.scene.traverse(c => {
            if (c.isSkinnedMesh) hasSkinnedMesh = true;
            if (c.isMesh && c.geometry) sharedGeometries.push(c.geometry);
          });
          templates[key] = {
            scene: gltf.scene,
            animations: gltf.animations ?? [],
            hasSkinnedMesh,
          };
          if (key === 'shelter' || key === 'boat') {
            lastShelters = -1;
            lastBoats = -1;
          }
        }, () => { /* Fallback mesh remains active. */ });
      })
      .catch(() => { /* Aborted or unavailable; fallback mesh remains active. */ });
  };

  loadGlbTemplate('adventurer', 'ffxi-adventurer.glb');
  loadGlbTemplate('boar', 'ffxi-boar.glb');
  loadGlbTemplate('wolf', 'ffxi-wolf.glb');
  loadGlbTemplate('bear', 'ffxi-bear.glb');
  loadGlbTemplate('boat', 'fishing-boat.glb');
  loadGlbTemplate('shelter', 'camp-shelter.glb');

  const structureGroup = new THREE.Group();
  group.add(structureGroup);

  const weaponFactory = createWeaponFactory();
  const contactShadows = createContactShadowResources();
  const combatVfx = createCombatVfx();
  const ambientLife = createAmbientLife();
  let activeDensityScale = 1.0;

  const chevron = buildTargetChevron(glowTex);
  const ring = buildTargetRing();
  const motes = buildAmbientMotes(glowTex);
  const hitSparks = buildHitSparks();
  group.add(contactShadows.group, combatVfx.group, ambientLife.group, chevron.group, ring.mesh, motes.points, hitSparks.lines);

  const flashSprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex ?? null, color: 0xffe484, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  flashSprite.userData.pickable = false;
  flashSprite.visible = false;
  group.add(flashSprite);

  const fishingGroup = new THREE.Group();
  const lineGeom = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
  const fishingLine = new THREE.Line(lineGeom, new THREE.LineBasicMaterial({ color: 0xe6f2ff, transparent: true, opacity: 0.72 }));
  const bobber = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), new THREE.MeshStandardMaterial({ color: 0xe6493d, emissive: 0x802010, emissiveIntensity: 0.35 }));
  fishingGroup.add(fishingLine, bobber);
  fishingGroup.userData.pickable = false;
  fishingGroup.visible = false;
  group.add(fishingGroup);

  function ensureEntry(key, kind, tintHex, targetId = null, role = 'player') {
    let entry = actorPool.get(key);
    if (!entry) {
      const root = new THREE.Group();
      const fallback = kind === 'adventurer' ? buildFallbackHumanoid(tintHex, role === 'keeper') : buildFallbackAnimal(kind);
      root.add(fallback);
      entry = {
        key, kind, role, root, fallback,
        rig: null, joints: null,
        mixer: null, actions: null, activeClip: null, activeActionToken: null, lastOneShotProgress: null, isSkinned: false,
        weaponMesh: null, weaponKind: null, bucklerMesh: null, tintHex,
      };
      group.add(root);
      actorPool.set(key, entry);
    }
    entry.root.userData.targetId = targetId;
    entry.root.visible = true;

    const template = templates[kind];
    if (template && !entry.rig) {
      const clone = template.hasSkinnedMesh
        ? cloneSkinnedHierarchy(template.scene)
        : template.scene.clone(true);
      bindRigMaterials(clone, matLib, entry.role);
      const joints = extractJoints(clone);
      if (kind === 'adventurer') {
        if (joints.keeperHood) joints.keeperHood.visible = entry.role === 'keeper';
        if (joints.raiderHelm) joints.raiderHelm.visible = entry.role === 'raider';
        if (joints.cloak) joints.cloak.visible = entry.role === 'player';
      }
      entry.rig = clone;
      entry.joints = joints;
      entry.isSkinned = Boolean(template.hasSkinnedMesh);
      const mixerBundle = template.hasSkinnedMesh ? createMixerActions(clone, template.animations) : null;
      if (mixerBundle) {
        entry.mixer = mixerBundle.mixer;
        entry.actions = mixerBundle.actions;
        updateActorMixer(entry, 'Idle', 0, false);
      }
      entry.root.add(clone);
      entry.fallback.visible = false;
      // Re-parent existing weapon onto HandR bone/socket if already equipped
      if (entry.weaponMesh && joints.handR) {
        entry.weaponMesh.parent?.remove(entry.weaponMesh);
        entry.weaponMesh.position.set(0, 0, 0);
        entry.weaponMesh.rotation.set(Math.PI * 0.42, 0, 0);
        joints.handR.add(entry.weaponMesh);
      }
      if (entry.bucklerMesh && joints.armL) {
        entry.bucklerMesh.parent?.remove(entry.bucklerMesh);
        entry.bucklerMesh.position.set(-0.08, -0.32, 0.14);
        entry.bucklerMesh.rotation.set(0, -Math.PI * 0.35, 0);
        joints.armL.add(entry.bucklerMesh);
      }
    }
    return entry;
  }

  function updateEntry(entry, x, z, heading, status, stride, weapon, pose, seconds, dt, animate, scale = 1, targetId = null, animalKind = null) {
    const y = groundHeight(x, z);
    entry.root.position.set(x, y, z);
    entry.root.rotation.set(0, heading, 0);
    entry.root.scale.setScalar(scale);
    entry.root.userData.targetId = targetId;
    contactShadows.placeFor(entry.key, x, z, contactShadowRadiusFor(entry.kind, animalKind, scale));
    const hasRestClip = Boolean(entry.actions?.Rest);
    const hasFallClip = Boolean(entry.actions?.Fall);
    if (status === 'SLEEPING' && hasRestClip) {
      entry.root.rotation.x = 0;
    } else if (status === 'SLEEPING' || status === 'DEAD') {
      entry.root.rotation.x = -Math.PI / 2;
      entry.root.position.y = y + 0.28;
    } else if (pose?.kind === 'fall') {
      if (hasFallClip) {
        entry.root.rotation.x = 0;
        entry.root.position.y = y - 0.48 * (pose.sink ?? 0);
      } else {
        entry.root.rotation.x = -pose.weight * (Math.PI / 2);
        entry.root.position.y = y + 0.2 * pose.weight - 0.48 * (pose.sink ?? 0);
      }
    } else if (pose?.recoil && !entry.actions?.Hit) {
      entry.root.rotation.x = -pose.recoil * 0.22;
    } else {
      entry.root.rotation.x = 0;
    }

    if (entry.mixer && entry.actions) {
      const clipName = selectActorClip(entry.kind, status, stride, pose);
      updateActorMixer(entry, clipName, dt, animate, pose);
    } else if (entry.joints) {
      if (entry.kind === 'adventurer') {
        animateHumanoidRig(entry.joints, stride, pose, seconds, animate);
      } else {
        animateQuadrupedRig(entry.joints, stride, pose, seconds, animate);
      }
    }

    if (entry.kind === 'adventurer') {
      const wantWeapon = weapon && status !== 'SLEEPING' && status !== 'DEAD' ? weapon : null;
      if (wantWeapon !== entry.weaponKind) {
        if (entry.weaponMesh) {
          entry.weaponMesh.parent?.remove(entry.weaponMesh);
          entry.weaponMesh = null;
        }
        entry.weaponKind = wantWeapon;
        if (wantWeapon) {
          entry.weaponMesh = weaponFactory.buildWeapon(wantWeapon);
          if (entry.joints?.handR) {
            entry.weaponMesh.position.set(0, 0, 0);
            entry.weaponMesh.rotation.set(Math.PI * 0.42, 0, 0);
            entry.joints.handR.add(entry.weaponMesh);
          } else {
            entry.weaponMesh.position.set(0.32, 1.15, 0.24);
            entry.weaponMesh.rotation.set(0.4, 0, 0);
            entry.root.add(entry.weaponMesh);
          }
        }
      }

      const wantBuckler = (pose?.kind === 'brace' || pose?.kind === 'defend') && status !== 'SLEEPING' && status !== 'DEAD';
      if (wantBuckler) {
        if (!entry.bucklerMesh) {
          entry.bucklerMesh = weaponFactory.buildBuckler();
          if (entry.joints?.armL) {
            entry.bucklerMesh.position.set(-0.08, -0.32, 0.14);
            entry.bucklerMesh.rotation.set(0, -Math.PI * 0.35, 0);
            entry.joints.armL.add(entry.bucklerMesh);
          } else {
            entry.bucklerMesh.position.set(-0.34, 1.18, 0.22);
            entry.bucklerMesh.rotation.set(0, -Math.PI * 0.25, 0);
            entry.root.add(entry.bucklerMesh);
          }
        }
        entry.bucklerMesh.visible = true;
      } else if (entry.bucklerMesh) {
        entry.bucklerMesh.visible = false;
      }
    }
    if (targetId) {
      entry.root.traverse(c => { c.userData.targetId = targetId; });
      pickables.push(entry.root);
    }
  }

  return {
    group,
    pickables,
    chevronHalo: chevron.halo,
    sparkPool: { count: HIT_SPARK_POOL_COUNT, vertexCount: HIT_SPARK_POOL_COUNT * 2, object: hitSparks.lines },
    contactShadowGroup: contactShadows.group,
    contactShadowPool: contactShadows.discs,
    motesPool: { count: motes.count, object: motes.points },
    weaponFactory,
    combatVfx,
    ambientLife,
    rimUniforms: matLib.rimUniforms,
    materials: matLib,
    getActorEntry(key) {
      return actorPool.get(key) ?? null;
    },
    setQuality(nextPreset) {
      if (disposed) return;
      const rawDensity = nextPreset?.densityScale;
      activeDensityScale = Number.isFinite(rawDensity) ? Math.max(0, Math.min(1, rawDensity)) : 1.0;
      const activeMotes = Math.max(0, Math.round(motes.count * activeDensityScale));
      motes.geom.setDrawRange(0, activeMotes);
      const activeSparkPairs = Math.max(0, Math.round(HIT_SPARK_POOL_COUNT * activeDensityScale));
      hitSparks.geom.setDrawRange(0, activeSparkPairs * 2);
      ambientLife.setDensityScale(activeDensityScale);
    },
    getDensityScale() {
      return activeDensityScale;
    },
    sync(position, yaw, state, others, seconds, wildlife, enemy, gesture, counter, defeatedEnemy, fieldTargetId, weatherState = null) {
      pickables.length = 0;
      for (const entry of actorPool.values()) entry.root.visible = false;
      contactShadows.hideAll();

      const animate = Boolean(position.animate);
      const dt = lastSeconds === null ? 0 : Math.max(0, Math.min(MAX_MIXER_DT, seconds - lastSeconds));
      lastSeconds = seconds;
      const rainStrength = Number.isFinite(weatherState?.rainStrength) ? weatherState.rainStrength : 0;
      matLib.updateRimForPhase(state.phase);
      contactShadows.setPhaseLighting(state.phase, rainStrength);
      const isMoving = avatar => Boolean(avatar?.moving);
      const slashRequests = [];
      const walkers = [];

      // Rebuild shelters / boats when count changes or .glb templates finish loading (never dispose shared .glb geometries!)
      const shelters = Math.min(8, state.shelters ?? 0);
      const boats = Math.min(4, state.boats ?? 0);
      if (shelters !== lastShelters || boats !== lastBoats) {
        while (structureGroup.children.length) {
          const child = structureGroup.children.pop();
          if (child.userData.isFallbackStructure) {
            child.traverse(c => { c.geometry?.dispose(); c.material?.dispose(); });
          }
        }
        for (let i = 0; i < shelters; i++) {
          const sx = (i % 4) * 5 - 8;
          const sz = Math.floor(i / 4) * 6 - 8;
          let shelter;
          if (templates.shelter) {
            shelter = templates.shelter.scene.clone(true);
            bindRigMaterials(shelter, matLib);
          } else {
            shelter = buildFallbackShelter();
            shelter.userData.isFallbackStructure = true;
          }
          shelter.position.set(sx, groundHeight(sx, sz), sz);
          structureGroup.add(shelter);
        }
        for (let i = 0; i < boats; i++) {
          let boat;
          if (templates.boat) {
            boat = templates.boat.scene.clone(true);
            bindRigMaterials(boat, matLib);
          } else {
            boat = buildFallbackBoat();
            boat.userData.isFallbackStructure = true;
          }
          boat.position.set(5 + i * 4, -0.35, 80);
          structureGroup.add(boat);
        }
        lastShelters = shelters;
        lastBoats = boats;
      }

      const fishingPose = position.fishing ? {
        kind: 'fish', progress: 0.14, weight: 0.65,
        bobberDip: position.fishing === 'bite' && animate ? 0.17 * (1 + Math.sin(seconds * 14)) : 0,
      } : null;
      const rawActionPose = actionPose(gesture);
      const taggedActionPose = rawActionPose
        ? {
            ...rawActionPose,
            ...(gesture?.action === 'WEAPON_SKILL' ? { weaponSkill: true } : {}),
            ...(gesture?.at != null || gesture?.revision != null ? { actionKey: `${gesture.action}:${gesture.at ?? gesture.revision}` } : {}),
          }
        : null;
      const pose = taggedActionPose || fishingPose
        || combatStance(state.status === 'COMBAT' && state.nextStrikeAt, state.defending)
        || (state.status === 'SLEEPING' && animate ? { kind: 'sleep', weight: Math.sin(seconds * 2.6) } : null);
      const restingHeading = position.x === 0 && position.z === 0 ? Math.PI : position.heading;
      const heading = pose?.kind === 'fish' ? fishingHeading(position.x, position.z)
        : state.status === 'COMBAT' && enemy ? Math.atan2(enemy.x - position.x, enemy.z - position.z) : restingHeading;
      const playerPose = counter?.recoil ? { ...pose, recoil: counter.recoil } : pose;
      const selfEntry = ensureEntry('self', 'adventurer', 0xffffff, null, 'player');
      updateEntry(selfEntry, position.x, position.z, heading, state.status,
        isMoving(position),
        state.weapon, playerPose, seconds, dt, animate, 1, null);
      walkers.push({ key: 'self', x: position.x, z: position.z, moving: Boolean(position.moving) });
      if (animate && (gesture?.action === 'ATTACK' || gesture?.action === 'WEAPON_SKILL')) {
        slashRequests.push({
          x: position.x,
          z: position.z,
          heading,
          weaponKind: state.weapon,
          weaponSkill: gesture.action === 'WEAPON_SKILL',
          ageSeconds: gesture.ageSeconds,
        });
      }

      if (position.fishing) {
        fishingGroup.visible = true;
        const [fx, fy, fz] = fishingFloat(position.x, position.z);
        const dip = fishingPose?.bobberDip ?? 0;
        const tipX = position.x + Math.sin(heading) * 1.1;
        const tipY = groundHeight(position.x, position.z) + 1.85;
        const tipZ = position.z + Math.cos(heading) * 1.1;
        const lPos = lineGeom.attributes.position;
        lPos.setXYZ(0, tipX, tipY, tipZ);
        lPos.setXYZ(1, fx, fy - dip, fz);
        lPos.needsUpdate = true;
        bobber.position.set(fx, fy - dip, fz);
      } else {
        fishingGroup.visible = false;
      }

      const nearestPlayers = (others ?? []).map(other => ({ other, distance: Math.hypot(other.x - position.x, other.z - position.z) }))
        .filter(p => p.distance <= 60).sort((a, b) => a.distance - b.distance).slice(0, 24);
      for (const { other } of nearestPlayers) {
        const rawStrike = animate && other.strike ? actionPose({
          action: other.strike.weaponSkill ? 'WEAPON_SKILL' : 'ATTACK',
          ageSeconds: seconds - other.strike.receivedAtSeconds,
        }) : null;
        const strike = rawStrike
          ? {
              ...rawStrike,
              ...(other.strike?.weaponSkill ? { weaponSkill: true } : {}),
              ...(other.strike?.revision != null ? { actionKey: `remote:${other.strike.revision}` } : {}),
            }
          : null;
        const otherPose = strike || combatStance(other.appearance?.engaged, other.appearance?.defending);
        const recoil = animate && Number.isFinite(other.hitAtSeconds) ? hitRecoil(seconds - other.hitAtSeconds) : 0;
        const combatPose = recoil ? { ...otherPose, recoil } : otherPose;
        const entry = ensureEntry(`player:${other.survivorId}`, 'adventurer', 0xe6edd8, null, 'ally');
        updateEntry(entry, other.x, other.z, other.heading, other.status,
          combatPose ? false : isMoving(other), strike ? other.strike.weapon : other.appearance?.weapon,
          combatPose, seconds, dt, animate, 1, null);
        const allyKey = `player:${other.survivorId}`;
        if (Math.hypot(other.x - position.x, other.z - position.z) <= 26) {
          walkers.push({ key: allyKey, x: other.x, z: other.z, moving: Boolean(other.moving) });
        }
        if (strike && other.strike) {
          slashRequests.push({
            x: other.x,
            z: other.z,
            heading: other.heading,
            weaponKind: other.strike.weapon,
            weaponSkill: Boolean(other.strike.weaponSkill),
            ageSeconds: seconds - other.strike.receivedAtSeconds,
          });
        }
      }

      let targetVisual = null;
      const keeper = state.waystationKeeper;
      if (keeper && Math.hypot(keeper.x - position.x, keeper.z - position.z) <= 32) {
        const entry = ensureEntry(`keeper:${keeper.id}`, 'adventurer', KEEPER_TINT, keeper.id, 'keeper');
        updateEntry(entry, keeper.x, keeper.z, 0, 'EXPLORING', 0, 'KEEPER_STAFF', null, seconds, dt, animate, 1, keeper.id);
        if (keeper.id === fieldTargetId) {
          targetVisual = { x: keeper.x, z: keeper.z, h: 2.75, r: 0.8, engaged: false };
        }
      }

      const animalKindMap = { HOG: 'boar', WOLF: 'wolf', BEAR: 'bear' };
      for (const animal of (wildlife ?? [])) {
        const dist = Math.hypot(animal.x - position.x, animal.z - position.z);
        const isRaider = animal.kind === 'RAIDER';
        const kindKey = isRaider ? 'adventurer' : (animalKindMap[animal.kind] ?? 'boar');
        const entry = ensureEntry(`animal:${animal.id}`, kindKey, isRaider ? RAIDER_TINT : 0xffffff, dist <= 32 ? animal.id : null, isRaider ? 'raider' : 'player');
        updateEntry(entry, animal.x, animal.z, animal.heading, 'EXPLORING', isMoving(animal),
          isRaider ? 'CLUB' : null, null, seconds, dt, animate, animal.kind === 'BEAR' ? 1.25 : 1,
          dist <= 32 ? animal.id : null, animal.kind);
        if (dist <= 26) {
          walkers.push({ key: `animal:${animal.id}`, x: animal.x, z: animal.z, moving: Boolean(animal.moving) });
        }
        if (animal.id === fieldTargetId) {
          targetVisual = { x: animal.x, z: animal.z, h: animal.kind === 'BEAR' ? 3.2 : 2.2, r: animal.kind === 'BEAR' ? 1.35 : 0.9, engaged: false };
        }
      }

      if (state.status === 'COMBAT' && enemy) {
        const isRaider = state.enemy === 'RAIDER';
        const kindKey = isRaider ? 'adventurer' : (animalKindMap[state.enemy] ?? 'boar');
        const facing = enemyFacing(enemy, position, others ?? [], state.enemyAttention);
        const ex = enemy.x + Math.sin(facing) * (counter?.forward ?? 0);
        const ez = enemy.z + Math.cos(facing) * (counter?.forward ?? 0);
        const tid = enemy.id ?? 'combat-enemy';
        const entry = ensureEntry(`combat:${tid}`, kindKey, isRaider ? RAIDER_TINT : 0xffffff, tid, isRaider ? 'raider' : 'player');
        updateEntry(entry, ex, ez, facing, 'COMBAT', isMoving(enemy), isRaider ? 'CLUB' : null,
          counter, seconds, dt, animate, state.enemy === 'BEAR' ? 1.25 : 1, tid, state.enemy);
        targetVisual = {
          x: ex, z: ez,
          h: state.enemy === 'BEAR' ? 3.25 : state.enemy === 'RAIDER' ? 2.9 : 2.25,
          r: state.enemy === 'BEAR' ? 1.35 : 0.9,
          engaged: Boolean(state.nextStrikeAt),
        };
      }

      if (defeatedEnemy) {
        const isRaider = defeatedEnemy.kind === 'RAIDER';
        const kindKey = isRaider ? 'adventurer' : (animalKindMap[defeatedEnemy.kind] ?? 'boar');
        const entry = ensureEntry('defeated', kindKey, isRaider ? RAIDER_TINT : 0xffffff, null, isRaider ? 'raider' : 'player');
        updateEntry(entry, defeatedEnemy.x, defeatedEnemy.z, defeatedEnemy.heading, 'COMBAT', 0, null,
          defeatedEnemy.fall, seconds, dt, animate, defeatedEnemy.kind === 'BEAR' ? 1.25 : 1, null, defeatedEnemy.kind);
      }

      if (targetVisual) {
        const hex = targetChevronColorHex({ locked: Boolean(position.locked), engaged: targetVisual.engaged });
        const gy = groundHeight(targetVisual.x, targetVisual.z);
        const pulse = animate ? 1.0 + Math.sin(seconds * 5.2) * 0.14 : 1.0;
        chevron.group.visible = true;
        chevron.mat.color.setHex(hex);
        chevron.haloMat.color.setHex(hex);
        chevron.halo.scale.set(1.25 * pulse, 1.25 * pulse, 1);
        chevron.haloMat.opacity = animate ? 0.50 + Math.sin(seconds * 5.2) * 0.14 : 0.48;
        chevron.group.position.set(targetVisual.x, gy + targetVisual.h + (animate ? Math.sin(seconds * 3.8) * 0.14 : 0), targetVisual.z);
        chevron.group.rotation.y = animate ? seconds * 1.9 : 0;

        ring.mesh.visible = true;
        ring.mat.color.setHex(hex);
        ring.mesh.position.set(targetVisual.x, gy + 0.08, targetVisual.z);
        ring.mesh.scale.setScalar(targetVisual.r);
      } else {
        chevron.group.visible = false;
        ring.mesh.visible = false;
      }

      const effect = position.combatEffect;
      const sparkOriginY = enemy ? groundHeight(enemy.x, enemy.z) + (state.enemy === 'BEAR' ? 1.5 : state.enemy === 'RAIDER' ? 1.25 : 1.05) : 0;
      if (animate && effect && enemy && state.status === 'COMBAT') {
        const dur = effect.weaponSkill ? 0.65 : 0.32;
        if (effect.ageSeconds >= 0 && effect.ageSeconds < dur) {
          const prog = effect.ageSeconds / dur;
          const size = (effect.weaponSkill ? 2.6 : 1.35) * (0.45 + prog * 0.9);
          flashSprite.visible = true;
          flashSprite.position.set(enemy.x, sparkOriginY, enemy.z);
          flashSprite.scale.set(size, size, 1);
          flashSprite.material.color.setHex(effect.weaponSkill ? 0x6be8ff : 0xffe48a);
          flashSprite.material.opacity = Math.max(0, 1 - prog);
        } else {
          flashSprite.visible = false;
        }
        hitSparks.update(enemy.x, sparkOriginY, enemy.z, effect, animate);
      } else {
        flashSprite.visible = false;
        hitSparks.update(0, 0, 0, null, false);
      }

      const night = state.phase === 'NIGHT';
      const dusk = state.phase === 'DUSK';
      const moteScale = Number.isFinite(weatherState?.moteOpacity) ? Math.max(0, Math.min(1, weatherState.moteOpacity)) : 1;
      motes.mat.color.setHex(night ? 0xbef570 : dusk ? 0xffc675 : 0xfff7b8);
      motes.mat.size = night ? 0.32 : 0.22;
      motes.mat.opacity = 0.72 * moteScale;
      motes.points.visible = animate && moteScale > 0.05;
      if (motes.points.visible) {
        const mPos = motes.geom.attributes.position;
        for (let i = 0; i < motes.seeds.length; i++) {
          const s = motes.seeds[i];
          const drift = seconds * (night ? 0.28 : 0.18) + s.angle;
          const mx = position.x + Math.cos(s.angle + drift * 0.14) * s.dist + Math.sin(drift) * 0.6;
          const mz = position.z + Math.sin(s.angle + drift * 0.12) * s.dist + Math.cos(drift * 0.8) * 0.6;
          const my = groundHeight(mx, mz) + s.heightOffset + Math.sin(drift * 1.4) * 0.35;
          mPos.setXYZ(i, mx, my, mz);
        }
        mPos.needsUpdate = true;
      }

      combatVfx.update({ seconds, animate, slashRequests, walkers, weatherState });
      ambientLife.update(seconds, state.phase, weatherState, animate);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abortController.abort();
      const sharedSet = new Set(sharedGeometries);
      const ownedSubgroups = new Set([combatVfx.group, ambientLife.group, contactShadows.group]);
      const disposedGeometries = new Set();
      const disposedMaterials = new Set();

      const walkDisposable = node => {
        if (ownedSubgroups.has(node)) return;
        if (node.geometry && !sharedSet.has(node.geometry) && !weaponFactory.ownsGeometry(node.geometry) && !disposedGeometries.has(node.geometry)) {
          disposedGeometries.add(node.geometry);
          node.geometry.dispose();
        }
        if (node.material) {
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          for (const mat of mats) {
            if (!matLib.ownsMaterial(mat) && !weaponFactory.ownsMaterial(mat) && !disposedMaterials.has(mat)) {
              disposedMaterials.add(mat);
              mat.dispose();
            }
          }
        }
        if (node.children) {
          for (const child of node.children) walkDisposable(child);
        }
      };

      for (const entry of actorPool.values()) {
        if (entry.mixer) {
          entry.mixer.stopAllAction();
          if (entry.rig) entry.mixer.uncacheRoot(entry.rig);
          entry.mixer = null;
          entry.actions = null;
        }
      }
      walkDisposable(group);
      combatVfx.dispose();
      ambientLife.dispose();
      weaponFactory.dispose();
      contactShadows.dispose();
      sharedGeometries.forEach(g => g.dispose());
      matLib.dispose();
      actorPool.clear();
      pickables.length = 0;
    },
  };
}
