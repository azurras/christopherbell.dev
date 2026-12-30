/** Bounded pooled combat slash arc ribbons, footstep dirt puffs, and creek splash rings. */
import * as THREE from './vendor/three.module.min.js';
import { groundHeight, streamCenter, trailDistance } from './survive-world-art.js';
import { normalizeWeaponKind } from './survive-weapons.js';

export const SLASH_RIBBON_POOL_COUNT = 4;
export const FOOTSTEP_PUFF_POOL_COUNT = 16;
export const CREEK_SPLASH_POOL_COUNT = 10;

const RIBBON_SEGMENTS = 14;
const RIBBON_VERTEX_COUNT = (RIBBON_SEGMENTS + 1) * 2;
const TRAIL_MAX_DISTANCE = 3.1;
const CREEK_HALF_WIDTH = 2.9;
const CREEK_REACH_X = 14.5;
const CREEK_WATER_SURFACE_Y = -0.30;
const STEP_PUFF_INTERVAL_METERS = 0.85;
const STEP_SPLASH_INTERVAL_METERS = 0.72;
const PUFF_LIFETIME_SECONDS = 0.58;
const SPLASH_LIFETIME_SECONDS = 0.85;
const MAX_STEP_DELTA_SECONDS = 0.1;

function clampUnit(value) {
  return Math.max(0, Math.min(1, value));
}

function isOnBridgeDeck(x, z) {
  return Math.abs(x) < 1.8 && Math.abs(z + 26) < 5;
}

/** Return true when the position lies inside the shallow creek channel off the North Gate bridge. */
export function isWadingInCreek(x, z) {
  return Math.abs(x) < CREEK_REACH_X
    && Math.abs(z - streamCenter(x)) < CREEK_HALF_WIDTH
    && !isOnBridgeDeck(x, z);
}

/** Return true when the position lies on a dirt trail away from the creek channel and bridge deck. */
export function isOnDirtTrail(x, z) {
  return trailDistance(x, z) < TRAIL_MAX_DISTANCE
    && !isOnBridgeDeck(x, z)
    && !isWadingInCreek(x, z);
}

function createSoftPuffTexture() {
  const size = 32;
  const pixels = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const dx = (col - half) / half;
      const dy = (row - half) / half;
      const dist = Math.hypot(dx, dy);
      const alpha = Math.pow(clampUnit(1 - dist), 1.65);
      const offset = (row * size + col) * 4;
      pixels[offset] = 255;
      pixels[offset + 1] = 255;
      pixels[offset + 2] = 255;
      pixels[offset + 3] = Math.round(alpha * 255);
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function createSlashRibbonSlot() {
  const positions = new Float32Array(RIBBON_VERTEX_COUNT * 3);
  const colors = new Float32Array(RIBBON_VERTEX_COUNT * 3);
  const indices = [];
  for (let seg = 0; seg < RIBBON_SEGMENTS; seg++) {
    const base = seg * 2;
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);

  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.pickable = false;
  mesh.frustumCulled = false;
  mesh.visible = false;
  return { mesh, geometry, material };
}

function reachForWeapon(rawWeaponKind) {
  const kind = normalizeWeaponKind(rawWeaponKind);
  if (kind === 'SPEAR') return 2.05;
  if (kind === 'AXE') return 1.62;
  if (kind === 'KEEPER_STAFF') return 1.7;
  return 1.4;
}

function updateSlashRibbon(slot, request) {
  const duration = request.weaponSkill ? 0.72 : 0.44;
  const startAge = request.weaponSkill ? 0.06 : 0.04;
  if (!(request.ageSeconds >= startAge && request.ageSeconds < duration)) {
    slot.mesh.visible = false;
    slot.material.opacity = 0;
    return false;
  }

  const normalizedProgress = clampUnit((request.ageSeconds - startAge) / (duration - startAge));
  const arcSpan = request.weaponSkill ? Math.PI * 1.18 : Math.PI * 0.86;
  const headAngle = -arcSpan * 0.52 + normalizedProgress * arcSpan * 1.16;
  const tailAngle = headAngle - arcSpan * (request.weaponSkill ? 0.74 : 0.62);
  const outerRadius = reachForWeapon(request.weaponKind) * (request.weaponSkill ? 1.32 : 1.0);
  const innerRadius = outerRadius * (request.weaponSkill ? 0.44 : 0.54);
  const originY = groundHeight(request.x, request.z) + 1.18;
  const tiltSlope = request.weaponSkill ? 0.34 : 0.16;
  const fade = Math.sin(normalizedProgress * Math.PI);
  const positionAttr = slot.geometry.attributes.position;
  const colorAttr = slot.geometry.attributes.color;

  const leadR = request.weaponSkill ? 0.65 : 1.0;
  const leadG = request.weaponSkill ? 0.96 : 0.94;
  const leadB = request.weaponSkill ? 1.0 : 0.72;
  const trailR = request.weaponSkill ? 0.14 : 0.88;
  const trailG = request.weaponSkill ? 0.58 : 0.52;
  const trailB = request.weaponSkill ? 1.0 : 0.18;

  for (let seg = 0; seg <= RIBBON_SEGMENTS; seg++) {
    const along = seg / RIBBON_SEGMENTS;
    const localAngle = tailAngle + (headAngle - tailAngle) * along;
    const worldAngle = request.heading + localAngle;
    const sinA = Math.sin(worldAngle);
    const cosA = Math.cos(worldAngle);
    const arcY = originY + (along - 0.5) * tiltSlope + Math.sin(along * Math.PI) * 0.14;
    const widthScale = Math.pow(along, 0.55);
    const segmentInner = outerRadius - (outerRadius - innerRadius) * widthScale;

    positionAttr.setXYZ(seg * 2, request.x + sinA * segmentInner, arcY, request.z + cosA * segmentInner);
    positionAttr.setXYZ(seg * 2 + 1, request.x + sinA * outerRadius, arcY + 0.04, request.z + cosA * outerRadius);

    const glow = Math.pow(along, 1.35);
    const mixR = trailR + (leadR - trailR) * along;
    const mixG = trailG + (leadG - trailG) * along;
    const mixB = trailB + (leadB - trailB) * along;
    colorAttr.setXYZ(seg * 2, mixR * glow * 0.35, mixG * glow * 0.35, mixB * glow * 0.35);
    colorAttr.setXYZ(seg * 2 + 1, mixR * glow, mixG * glow, mixB * glow);
  }
  positionAttr.needsUpdate = true;
  colorAttr.needsUpdate = true;
  slot.material.opacity = fade * (request.weaponSkill ? 0.92 : 0.8);
  slot.mesh.visible = true;
  return true;
}

/**
 * Own fixed-capacity combat slash ribbons, footstep dirt puffs, and creek splash rings.
 * Allocates every mesh, geometry, material, and texture once at construction time.
 */
export function createCombatVfx() {
  const group = new THREE.Group();
  group.userData.pickable = false;

  const slashGroup = new THREE.Group();
  slashGroup.userData.pickable = false;
  const slashSlots = [];
  for (let index = 0; index < SLASH_RIBBON_POOL_COUNT; index++) {
    const slot = createSlashRibbonSlot();
    slashSlots.push(slot);
    slashGroup.add(slot.mesh);
  }

  const puffTexture = createSoftPuffTexture();
  const puffGroup = new THREE.Group();
  puffGroup.userData.pickable = false;
  const puffSlots = [];
  for (let index = 0; index < FOOTSTEP_PUFF_POOL_COUNT; index++) {
    const material = new THREE.SpriteMaterial({
      map: puffTexture,
      color: 0xcab48c,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.userData.pickable = false;
    sprite.visible = false;
    puffSlots.push({
      sprite,
      material,
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      ageSeconds: 0,
      baseScale: 0.28,
    });
    puffGroup.add(sprite);
  }

  const splashGeometry = new THREE.RingGeometry(0.76, 1.0, 24);
  splashGeometry.rotateX(-Math.PI / 2);
  const splashGroup = new THREE.Group();
  splashGroup.userData.pickable = false;
  const splashSlots = [];
  for (let index = 0; index < CREEK_SPLASH_POOL_COUNT; index++) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xdff2ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(splashGeometry, material);
    mesh.userData.pickable = false;
    mesh.visible = false;
    splashSlots.push({
      mesh,
      material,
      active: false,
      ageSeconds: 0,
      baseScale: 0.28,
    });
    splashGroup.add(mesh);
  }

  group.add(slashGroup, puffGroup, splashGroup);

  const actorTrackers = new Map();
  let nextPuffIndex = 0;
  let nextSplashIndex = 0;
  let lastSeconds = null;
  let disposed = false;

  function spawnPuff(x, z, rainStrength) {
    const slot = puffSlots[nextPuffIndex];
    nextPuffIndex = (nextPuffIndex + 1) % FOOTSTEP_PUFF_POOL_COUNT;
    const angle = (nextPuffIndex * 2.39996);
    slot.active = true;
    slot.ageSeconds = 0;
    slot.x = x + Math.cos(angle) * 0.14;
    slot.y = groundHeight(x, z) + 0.14;
    slot.z = z + Math.sin(angle) * 0.14;
    slot.vx = Math.cos(angle) * 0.42;
    slot.vy = 0.55 + (nextPuffIndex % 3) * 0.14;
    slot.vz = Math.sin(angle) * 0.42;
    slot.baseScale = 0.26 + (nextPuffIndex % 4) * 0.04;
    slot.material.color.setHex(rainStrength > 0.35 ? 0x8c7f68 : 0xcab48c);
    slot.sprite.position.set(slot.x, slot.y, slot.z);
    slot.sprite.scale.set(slot.baseScale, slot.baseScale, 1);
    slot.material.opacity = 0.48;
    slot.sprite.visible = true;
  }

  function spawnSplash(x, z) {
    const slot = splashSlots[nextSplashIndex];
    nextSplashIndex = (nextSplashIndex + 1) % CREEK_SPLASH_POOL_COUNT;
    slot.active = true;
    slot.ageSeconds = 0;
    slot.baseScale = 0.24 + (nextSplashIndex % 3) * 0.05;
    slot.mesh.position.set(x, CREEK_WATER_SURFACE_Y, z);
    slot.mesh.scale.setScalar(slot.baseScale);
    slot.material.opacity = 0.65;
    slot.mesh.visible = true;
  }

  function hideAll() {
    for (const slot of slashSlots) {
      slot.mesh.visible = false;
      slot.material.opacity = 0;
    }
    for (const slot of puffSlots) {
      slot.active = false;
      slot.sprite.visible = false;
      slot.material.opacity = 0;
    }
    for (const slot of splashSlots) {
      slot.active = false;
      slot.mesh.visible = false;
      slot.material.opacity = 0;
    }
    actorTrackers.clear();
  }

  return {
    group,
    slashPool: { count: SLASH_RIBBON_POOL_COUNT, object: slashGroup },
    puffPool: { count: FOOTSTEP_PUFF_POOL_COUNT, object: puffGroup },
    splashPool: { count: CREEK_SPLASH_POOL_COUNT, object: splashGroup },
    update({ seconds, animate, slashRequests = [], walkers = [], weatherState = null }) {
      if (disposed) return;
      if (!animate) {
        lastSeconds = Number.isFinite(seconds) ? seconds : lastSeconds;
        hideAll();
        return;
      }

      const deltaSeconds = lastSeconds === null || !Number.isFinite(seconds)
        ? 0
        : Math.max(0, Math.min(MAX_STEP_DELTA_SECONDS, seconds - lastSeconds));
      lastSeconds = Number.isFinite(seconds) ? seconds : lastSeconds;
      const rainStrength = Number.isFinite(weatherState?.rainStrength) ? clampUnit(weatherState.rainStrength) : 0;

      // Update pooled slash arc ribbons.
      let usedRibbons = 0;
      for (let index = 0; index < slashRequests.length && usedRibbons < SLASH_RIBBON_POOL_COUNT; index++) {
        if (updateSlashRibbon(slashSlots[usedRibbons], slashRequests[index])) {
          usedRibbons++;
        }
      }
      for (let index = usedRibbons; index < SLASH_RIBBON_POOL_COUNT; index++) {
        slashSlots[index].mesh.visible = false;
        slashSlots[index].material.opacity = 0;
      }

      // Advance existing dirt puffs.
      for (const slot of puffSlots) {
        if (!slot.active) continue;
        slot.ageSeconds += deltaSeconds;
        if (slot.ageSeconds >= PUFF_LIFETIME_SECONDS) {
          slot.active = false;
          slot.sprite.visible = false;
          slot.material.opacity = 0;
          continue;
        }
        const progress = slot.ageSeconds / PUFF_LIFETIME_SECONDS;
        slot.x += slot.vx * deltaSeconds;
        slot.y += slot.vy * deltaSeconds;
        slot.z += slot.vz * deltaSeconds;
        const size = slot.baseScale + progress * 0.56;
        slot.sprite.position.set(slot.x, slot.y, slot.z);
        slot.sprite.scale.set(size, size, 1);
        slot.material.opacity = (1 - progress) * 0.46;
      }

      // Advance existing creek splash rings.
      for (const slot of splashSlots) {
        if (!slot.active) continue;
        slot.ageSeconds += deltaSeconds;
        if (slot.ageSeconds >= SPLASH_LIFETIME_SECONDS) {
          slot.active = false;
          slot.mesh.visible = false;
          slot.material.opacity = 0;
          continue;
        }
        const progress = slot.ageSeconds / SPLASH_LIFETIME_SECONDS;
        slot.mesh.scale.setScalar(slot.baseScale + progress * 1.24);
        slot.material.opacity = (1 - progress) * 0.65;
      }

      // Track actor movement to trigger footsteps on dirt trails and splash rings in the creek.
      const seenKeys = new Set();
      for (const walker of walkers) {
        seenKeys.add(walker.key);
        let tracker = actorTrackers.get(walker.key);
        if (!tracker) {
          tracker = { lastX: walker.x, lastZ: walker.z, trailDistanceMeters: 0, creekDistanceMeters: 0 };
          actorTrackers.set(walker.key, tracker);
          if (walker.moving) {
            if (isWadingInCreek(walker.x, walker.z)) spawnSplash(walker.x, walker.z);
            else if (isOnDirtTrail(walker.x, walker.z)) spawnPuff(walker.x, walker.z, rainStrength);
          }
          continue;
        }

        const movedMeters = Math.hypot(walker.x - tracker.lastX, walker.z - tracker.lastZ);
        tracker.lastX = walker.x;
        tracker.lastZ = walker.z;
        if (movedMeters <= 0.001 || movedMeters > 8) continue;

        if (isWadingInCreek(walker.x, walker.z)) {
          tracker.creekDistanceMeters += movedMeters;
          if (tracker.creekDistanceMeters >= STEP_SPLASH_INTERVAL_METERS) {
            tracker.creekDistanceMeters %= STEP_SPLASH_INTERVAL_METERS;
            spawnSplash(walker.x, walker.z);
          }
        } else if (isOnDirtTrail(walker.x, walker.z)) {
          tracker.trailDistanceMeters += movedMeters;
          if (tracker.trailDistanceMeters >= STEP_PUFF_INTERVAL_METERS) {
            tracker.trailDistanceMeters %= STEP_PUFF_INTERVAL_METERS;
            spawnPuff(walker.x, walker.z, rainStrength);
          }
        }
      }
      for (const key of actorTrackers.keys()) {
        if (!seenKeys.has(key)) actorTrackers.delete(key);
      }
    },
    counts() {
      let activeRibbons = 0;
      let activePuffs = 0;
      let activeSplashes = 0;
      for (const slot of slashSlots) if (slot.mesh.visible) activeRibbons++;
      for (const slot of puffSlots) if (slot.active) activePuffs++;
      for (const slot of splashSlots) if (slot.active) activeSplashes++;
      return { activeRibbons, activePuffs, activeSplashes };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const slot of slashSlots) {
        slot.geometry.dispose();
        slot.material.dispose();
      }
      for (const slot of puffSlots) {
        slot.material.dispose();
      }
      puffTexture.dispose();
      splashGeometry.dispose();
      for (const slot of splashSlots) {
        slot.material.dispose();
      }
      actorTrackers.clear();
    },
  };
}
