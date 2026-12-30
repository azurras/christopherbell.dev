/** Bounded pooled circling forest birds and daytime meadow butterflies for West Ronfaure. */
import * as THREE from './vendor/three.module.min.js';
import { groundHeight } from './survive-world-art.js';

export const BIRD_POOL_COUNT = 5;
export const BUTTERFLY_POOL_COUNT = 12;

const BIRD_ORBITS = Object.freeze([
  Object.freeze({ centerX: -12, centerZ: -14, radiusX: 22, radiusZ: 18, altitude: 22, speed: 0.24, phase: 0.2, flapRate: 5.4 }),
  Object.freeze({ centerX: 16, centerZ: -18, radiusX: 24, radiusZ: 20, altitude: 25, speed: 0.21, phase: 1.9, flapRate: 4.8 }),
  Object.freeze({ centerX: -8, centerZ: 10, radiusX: 28, radiusZ: 22, altitude: 27, speed: 0.19, phase: 3.1, flapRate: 4.5 }),
  Object.freeze({ centerX: 20, centerZ: 6, radiusX: 20, radiusZ: 17, altitude: 21, speed: 0.26, phase: 4.4, flapRate: 5.8 }),
  Object.freeze({ centerX: 0, centerZ: -28, radiusX: 30, radiusZ: 19, altitude: 29, speed: 0.18, phase: 5.2, flapRate: 4.2 }),
]);

const BUTTERFLY_SEEDS = Object.freeze([
  Object.freeze({ x: -8, z: -10, height: 1.25, radius: 2.2, speed: 0.65, phase: 0.1, flapRate: 15.2, color: 0xfff0b0 }),
  Object.freeze({ x: 12, z: -8, height: 1.45, radius: 2.6, speed: 0.58, phase: 0.9, flapRate: 16.4, color: 0xa8dcff }),
  Object.freeze({ x: -18, z: 6, height: 1.15, radius: 2.0, speed: 0.72, phase: 1.7, flapRate: 14.6, color: 0xffcfa8 }),
  Object.freeze({ x: 16, z: 12, height: 1.6, radius: 2.4, speed: 0.54, phase: 2.4, flapRate: 17.0, color: 0xffd278 }),
  Object.freeze({ x: -12, z: 22, height: 1.35, radius: 2.1, speed: 0.68, phase: 3.1, flapRate: 15.8, color: 0xfff0b0 }),
  Object.freeze({ x: 14, z: -22, height: 1.5, radius: 2.5, speed: 0.62, phase: 3.8, flapRate: 16.0, color: 0xa8dcff }),
  Object.freeze({ x: 6, z: -16, height: 1.1, radius: 1.9, speed: 0.74, phase: 4.3, flapRate: 14.8, color: 0xffcfa8 }),
  Object.freeze({ x: -16, z: -20, height: 1.7, radius: 2.3, speed: 0.56, phase: 4.9, flapRate: 16.8, color: 0xffd278 }),
  Object.freeze({ x: 22, z: -4, height: 1.3, radius: 2.2, speed: 0.66, phase: 5.4, flapRate: 15.0, color: 0xfff0b0 }),
  Object.freeze({ x: -6, z: 14, height: 1.4, radius: 2.0, speed: 0.6, phase: 5.9, flapRate: 16.2, color: 0xa8dcff }),
  Object.freeze({ x: 8, z: 18, height: 1.2, radius: 2.4, speed: 0.7, phase: 2.1, flapRate: 15.5, color: 0xffcfa8 }),
  Object.freeze({ x: -20, z: -4, height: 1.55, radius: 2.1, speed: 0.59, phase: 1.3, flapRate: 17.2, color: 0xffd278 }),
]);

function clampUnit(value) {
  return Math.max(0, Math.min(1, value));
}

/**
 * Compute target visibility opacities for birds and butterflies.
 * Butterflies appear only during CLEAR DAY; birds fade during DUSK and MIST and hide in NIGHT or RAIN.
 */
export function computeAmbientLifeVisibility(phase, weatherState, animate) {
  if (!animate) return { birdOpacity: 0, butterflyOpacity: 0 };

  const activeWeather = typeof weatherState?.active === 'string' ? weatherState.active : 'CLEAR';
  const rainStrength = Number.isFinite(weatherState?.rainStrength)
    ? clampUnit(weatherState.rainStrength)
    : (activeWeather === 'RAIN' ? 1 : 0);
  const clearWeight = Number.isFinite(weatherState?.weights?.clear)
    ? clampUnit(weatherState.weights.clear)
    : (activeWeather === 'CLEAR' ? 1 : 0);

  let birdBase = 1.0;
  if (phase === 'NIGHT') birdBase = 0;
  else if (phase === 'DUSK') birdBase = 0.55;

  const mistBirdScale = activeWeather === 'MIST' ? 0.55 : 1.0;
  const rainBirdScale = activeWeather === 'RAIN' || rainStrength >= 0.65 ? 0 : clampUnit(1 - rainStrength * 1.15);
  const birdOpacity = birdBase * mistBirdScale * rainBirdScale;

  const isClearDay = phase === 'DAY' && activeWeather === 'CLEAR' && rainStrength <= 0.05;
  const butterflyOpacity = isClearDay ? clearWeight : 0;

  return { birdOpacity, butterflyOpacity };
}

function createBirdWingGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.08);
  shape.quadraticCurveTo(0.28, 0.14, 0.56, 0.04);
  shape.lineTo(0.68, -0.05);
  shape.quadraticCurveTo(0.32, -0.08, 0, -0.09);
  shape.closePath();
  return new THREE.ShapeGeometry(shape, 4);
}

function createButterflyWingGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.08, 0.11, 0.16, 0.07);
  shape.quadraticCurveTo(0.14, 0.0, 0.11, -0.015);
  shape.quadraticCurveTo(0.12, -0.09, 0.04, -0.08);
  shape.closePath();
  return new THREE.ShapeGeometry(shape, 4);
}

function tagNonPickable(root) {
  root.traverse(child => {
    child.userData.pickable = false;
  });
  return root;
}

/**
 * Own fixed pools of circling silhouette forest birds (5) and daytime meadow butterflies (12).
 * Every mesh is tagged non-pickable and released cleanly on dispose().
 */
export function createAmbientLife() {
  const group = new THREE.Group();
  group.userData.pickable = false;

  const birdGroup = new THREE.Group();
  birdGroup.userData.pickable = false;
  const birdBodyGeometry = new THREE.ConeGeometry(0.06, 0.42, 4);
  birdBodyGeometry.rotateX(Math.PI / 2);
  const birdWingGeometry = createBirdWingGeometry();
  const birdMaterial = new THREE.MeshBasicMaterial({
    color: 0x2c323c,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    fog: true,
  });

  const birdRigs = [];
  for (let index = 0; index < BIRD_POOL_COUNT; index++) {
    const rig = new THREE.Group();
    const body = new THREE.Mesh(birdBodyGeometry, birdMaterial);
    const wingLeftPivot = new THREE.Group();
    const wingRightPivot = new THREE.Group();
    const wingRight = new THREE.Mesh(birdWingGeometry, birdMaterial);
    wingRight.rotation.x = -Math.PI / 2;
    wingRightPivot.add(wingRight);

    const wingLeft = new THREE.Mesh(birdWingGeometry, birdMaterial);
    wingLeft.rotation.x = -Math.PI / 2;
    wingLeft.scale.x = -1;
    wingLeftPivot.add(wingLeft);

    rig.add(body, wingLeftPivot, wingRightPivot);
    tagNonPickable(rig);
    birdGroup.add(rig);
    birdRigs.push({ rig, wingLeftPivot, wingRightPivot, orbit: BIRD_ORBITS[index] });
  }

  const butterflyGroup = new THREE.Group();
  butterflyGroup.userData.pickable = false;
  const butterflyWingGeometry = createButterflyWingGeometry();
  const butterflyMaterials = [];
  const butterflyRigs = [];
  for (let index = 0; index < BUTTERFLY_POOL_COUNT; index++) {
    const seed = BUTTERFLY_SEEDS[index];
    const material = new THREE.MeshBasicMaterial({
      color: seed.color,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      fog: true,
    });
    butterflyMaterials.push(material);
    const rig = new THREE.Group();
    const wingLeftPivot = new THREE.Group();
    const wingRightPivot = new THREE.Group();
    const wingRight = new THREE.Mesh(butterflyWingGeometry, material);
    wingRightPivot.add(wingRight);

    const wingLeft = new THREE.Mesh(butterflyWingGeometry, material);
    wingLeft.scale.x = -1;
    wingLeftPivot.add(wingLeft);

    rig.add(wingLeftPivot, wingRightPivot);
    tagNonPickable(rig);
    butterflyGroup.add(rig);
    butterflyRigs.push({ rig, wingLeftPivot, wingRightPivot, seed, material });
  }

  group.add(birdGroup, butterflyGroup);
  let densityScale = 1.0;
  let disposed = false;

  function activeCountFor(poolCount) {
    return Math.max(0, Math.min(poolCount, Math.round(poolCount * densityScale)));
  }

  function applyRigVisibility() {
    const activeBirds = activeCountFor(BIRD_POOL_COUNT);
    const activeButterflies = activeCountFor(BUTTERFLY_POOL_COUNT);
    for (let index = 0; index < birdRigs.length; index++) {
      birdRigs[index].rig.visible = index < activeBirds;
    }
    for (let index = 0; index < butterflyRigs.length; index++) {
      butterflyRigs[index].rig.visible = index < activeButterflies;
    }
  }

  return {
    group,
    birdPool: { count: BIRD_POOL_COUNT, object: birdGroup },
    butterflyPool: { count: BUTTERFLY_POOL_COUNT, object: butterflyGroup },
    setDensityScale(rawScale) {
      if (disposed) return;
      densityScale = Number.isFinite(rawScale) ? clampUnit(rawScale) : 1.0;
      applyRigVisibility();
    },
    getDensityScale() {
      return densityScale;
    },
    update(seconds, phase, weatherState, animate) {
      if (disposed) return;
      const { birdOpacity, butterflyOpacity } = computeAmbientLifeVisibility(phase, weatherState, animate);
      applyRigVisibility();

      birdMaterial.opacity = birdOpacity;
      birdGroup.visible = birdOpacity > 0.02;
      if (birdGroup.visible) {
        for (const bird of birdRigs) {
          const orbit = bird.orbit;
          const angle = seconds * orbit.speed + orbit.phase;
          const nextAngle = angle + 0.05;
          const x = orbit.centerX + Math.cos(angle) * orbit.radiusX;
          const z = orbit.centerZ + Math.sin(angle) * orbit.radiusZ;
          const y = groundHeight(x, z) + orbit.altitude + Math.sin(angle * 2) * 1.4;
          const dx = (orbit.centerX + Math.cos(nextAngle) * orbit.radiusX) - x;
          const dz = (orbit.centerZ + Math.sin(nextAngle) * orbit.radiusZ) - z;
          bird.rig.position.set(x, y, z);
          bird.rig.rotation.set(0, Math.atan2(dx, dz), -0.14);

          const glideGate = Math.sin(seconds * 0.55 + orbit.phase);
          const flapAngle = glideGate > 0.15
            ? Math.sin(seconds * orbit.flapRate + orbit.phase) * 0.52
            : 0.08 + Math.sin(seconds * 1.6 + orbit.phase) * 0.05;
          bird.wingLeftPivot.rotation.z = -flapAngle;
          bird.wingRightPivot.rotation.z = flapAngle;
        }
      }

      butterflyGroup.visible = butterflyOpacity > 0.02;
      if (butterflyGroup.visible) {
        for (const butterfly of butterflyRigs) {
          const seed = butterfly.seed;
          const t = seconds * seed.speed + seed.phase;
          const x = seed.x + Math.sin(t) * seed.radius;
          const z = seed.z + Math.sin(t * 2) * (seed.radius * 0.55);
          const y = groundHeight(x, z) + seed.height + Math.sin(t * 3.1) * 0.36;
          const dx = Math.cos(t) * seed.radius;
          const dz = Math.cos(t * 2) * seed.radius * 1.1;
          butterfly.rig.position.set(x, y, z);
          butterfly.rig.rotation.set(0.28, Math.atan2(dx, dz), 0);
          butterfly.material.opacity = butterflyOpacity * 0.92;

          const wingAngle = Math.sin(seconds * seed.flapRate + seed.phase) * 0.85;
          butterfly.wingLeftPivot.rotation.y = wingAngle;
          butterfly.wingRightPivot.rotation.y = -wingAngle;
        }
      } else {
        for (const material of butterflyMaterials) material.opacity = 0;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      birdBodyGeometry.dispose();
      birdWingGeometry.dispose();
      birdMaterial.dispose();
      butterflyWingGeometry.dispose();
      for (const material of butterflyMaterials) material.dispose();
    },
  };
}
