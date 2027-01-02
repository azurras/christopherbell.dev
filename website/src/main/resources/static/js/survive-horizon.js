/** Distant West Ronfaure ridge rings and misty northern San d'Oria skyline horizon. */
import * as THREE from './vendor/three.module.min.js';

export const HORIZON_RIDGE_RADII = Object.freeze([152, 194]);
export const SANDORIA_CITADEL_RADIUS = 146;

function clampUnit(value) {
  return Math.max(0, Math.min(1, value));
}

function tagNonPickable(object) {
  object.userData.pickable = false;
  if (object.isMesh) {
    object.castShadow = false;
    object.receiveShadow = false;
  }
  return object;
}

function buildRidgeRing(radius, height, colorHex, freqA, freqB, yPosition) {
  const geometry = new THREE.CylinderGeometry(radius, radius + 12, height, 80, 4, true);
  const positions = geometry.attributes.position;
  for (let index = 0; index < positions.count; index++) {
    const vertexY = positions.getY(index);
    if (vertexY > -height * 0.25) {
      const azimuth = Math.atan2(positions.getZ(index), positions.getX(index));
      const peak = 12 * Math.sin(azimuth * freqA + 0.4)
        + 7.5 * Math.cos(azimuth * freqB - 0.8)
        + 4 * Math.sin(azimuth * 17);
      const crownWeight = clampUnit((vertexY + height * 0.5) / (height * 0.85));
      positions.setY(index, vertexY + peak * crownWeight);
    }
  }
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.98,
    metalness: 0.0,
    side: THREE.BackSide,
    fog: true,
  });
  const mesh = tagNonPickable(new THREE.Mesh(geometry, material));
  mesh.position.y = yPosition;
  mesh.name = `RonfaureRidge_${radius}`;
  return mesh;
}

function addTowerWithSpire(parent, spec, materials, tracker) {
  const { x, z, baseY, bodyRadius, bodyHeight, spireHeight, sides = 8, isRound = false } = spec;
  const bodyGeom = isRound
    ? new THREE.CylinderGeometry(bodyRadius * 0.94, bodyRadius, bodyHeight, 12)
    : new THREE.BoxGeometry(bodyRadius * 2, bodyHeight, bodyRadius * 2);
  const bodyMesh = tagNonPickable(new THREE.Mesh(bodyGeom, materials.limestone));
  bodyMesh.position.set(x, baseY + bodyHeight * 0.5, z);
  parent.add(bodyMesh);

  const collarHeight = 1.6;
  const collarGeom = isRound
    ? new THREE.CylinderGeometry(bodyRadius * 1.12, bodyRadius * 0.98, collarHeight, 12)
    : new THREE.BoxGeometry(bodyRadius * 2.24, collarHeight, bodyRadius * 2.24);
  const collarMesh = tagNonPickable(new THREE.Mesh(collarGeom, materials.sandstone));
  collarMesh.position.set(x, baseY + bodyHeight + collarHeight * 0.4, z);
  parent.add(collarMesh);

  const spireGeom = new THREE.ConeGeometry(bodyRadius * 1.16, spireHeight, sides);
  const spireMesh = tagNonPickable(new THREE.Mesh(spireGeom, materials.slateRoof));
  spireMesh.position.set(x, baseY + bodyHeight + collarHeight * 0.75 + spireHeight * 0.5, z);
  parent.add(spireMesh);
  tracker.spireCount += 1;

  if (spec.hasFinial) {
    const finialGeom = new THREE.CylinderGeometry(0.18, 0.34, 4.2, 6);
    const finialMesh = tagNonPickable(new THREE.Mesh(finialGeom, materials.sandstone));
    finialMesh.position.set(x, baseY + bodyHeight + collarHeight * 0.75 + spireHeight + 1.8, z);
    parent.add(finialMesh);
  }
}

function addBeaconWindow(parent, x, y, z, width, height, beaconMaterial) {
  const windowGeom = new THREE.BoxGeometry(width, height, 0.8);
  const windowMesh = tagNonPickable(new THREE.Mesh(windowGeom, beaconMaterial));
  windowMesh.position.set(x, y, z);
  parent.add(windowMesh);
}

/** Build Ronfaure ridge rings plus the distant northern San d'Oria citadel and cathedral skyline. */
export function createRonfaureHorizon() {
  const group = tagNonPickable(new THREE.Group());
  group.name = 'RonfaureHorizon';

  const nearRidgeBaseColor = new THREE.Color(0x3f583e);
  const farRidgeBaseColor = new THREE.Color(0x5b7384);
  const fogTintScratch = new THREE.Color();
  const nearRidge = buildRidgeRing(HORIZON_RIDGE_RADII[0], 34, 0x3f583e, 6, 11, 5);
  const farRidge = buildRidgeRing(HORIZON_RIDGE_RADII[1], 58, 0x5b7384, 5, 9, 14);
  group.add(nearRidge, farRidge);

  const citadelGroup = tagNonPickable(new THREE.Group());
  citadelGroup.name = 'SanDOriaSkyline';
  // Positioned along -Z behind the North Gate (z = -18) and inside the 152 m ridge ring so spires emerge clearly above the pines.
  citadelGroup.position.set(0, 0, -SANDORIA_CITADEL_RADIUS);
  group.add(citadelGroup);

  const materials = {
    limestone: new THREE.MeshStandardMaterial({ color: 0xd8ccb4, roughness: 0.94, metalness: 0.0, fog: true }),
    sandstone: new THREE.MeshStandardMaterial({ color: 0xc2b294, roughness: 0.92, metalness: 0.0, fog: true }),
    slateRoof: new THREE.MeshStandardMaterial({ color: 0x4a6076, roughness: 0.88, metalness: 0.05, fog: true }),
    beacon: new THREE.MeshStandardMaterial({
      color: 0xffd58a,
      emissive: 0xffb85c,
      emissiveIntensity: 0,
      roughness: 0.4,
      fog: true,
    }),
  };
  const tracker = { spireCount: 0 };

  // Misty rocky foundation terrace anchoring the fortified citadel above the forest valley.
  const plinthMesh = tagNonPickable(new THREE.Mesh(new THREE.BoxGeometry(84, 18, 22), materials.sandstone));
  plinthMesh.position.set(0, 5, -1);
  citadelGroup.add(plinthMesh);

  // Main San d'Oria curtain wall with stepped merlons spanning behind the North Gate vista.
  const curtainWall = tagNonPickable(new THREE.Mesh(new THREE.BoxGeometry(72, 16, 10), materials.limestone));
  curtainWall.position.set(0, 17, 2);
  citadelGroup.add(curtainWall);

  for (let merlonX = -32; merlonX <= 32; merlonX += 6.4) {
    const merlon = tagNonPickable(new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.4, 2.6), materials.sandstone));
    merlon.position.set(merlonX, 26.2, 6.2);
    citadelGroup.add(merlon);
  }

  // Stepped central Chateau d'Oraguille keep body rising behind the twin cathedral towers.
  const keepBase = tagNonPickable(new THREE.Mesh(new THREE.BoxGeometry(22, 24, 16), materials.limestone));
  keepBase.position.set(0, 26, -3);
  citadelGroup.add(keepBase);
  const keepCrown = tagNonPickable(new THREE.Mesh(new THREE.BoxGeometry(14, 12, 12), materials.sandstone));
  keepCrown.position.set(0, 41, -3);
  citadelGroup.add(keepCrown);

  // Iconic San d'Oria spires: grand central Chateau spire, twin cathedral bell towers, and outer bastions.
  const towers = [
    { x: 0, z: -3, baseY: 22, bodyRadius: 5.4, bodyHeight: 29, spireHeight: 24, sides: 8, hasFinial: true },
    { x: -16.5, z: 1, baseY: 16, bodyRadius: 3.6, bodyHeight: 29, spireHeight: 19, sides: 4, hasFinial: true },
    { x: 16.5, z: 1, baseY: 16, bodyRadius: 3.6, bodyHeight: 27, spireHeight: 18, sides: 4, hasFinial: true },
    { x: -30.5, z: 2.5, baseY: 12, bodyRadius: 3.4, bodyHeight: 22, spireHeight: 12, sides: 10, isRound: true },
    { x: 30.5, z: 2.0, baseY: 12, bodyRadius: 3.2, bodyHeight: 21, spireHeight: 11, sides: 10, isRound: true },
    { x: -42.5, z: 4.5, baseY: 8, bodyRadius: 2.6, bodyHeight: 18, spireHeight: 8.5, sides: 8, isRound: true },
    { x: 42.5, z: 4.0, baseY: 8, bodyRadius: 2.5, bodyHeight: 17, spireHeight: 8.0, sides: 8, isRound: true },
  ];
  for (const towerSpec of towers) {
    addTowerWithSpire(citadelGroup, towerSpec, materials, tracker);
  }

  // Subtle gothic rose/lancet window beacons glowing softly at dusk and night.
  const beaconSpecs = [
    [0, 36, 5.4, 2.2, 4.8],
    [-16.5, 33, 4.8, 1.6, 3.8],
    [16.5, 32, 4.8, 1.6, 3.6],
    [-30.5, 26, 6.0, 1.2, 2.4],
    [30.5, 25, 5.4, 1.2, 2.4],
  ];
  for (const [bx, by, bz, bw, bh] of beaconSpecs) {
    addBeaconWindow(citadelGroup, bx, by, bz, bw, bh, materials.beacon);
  }

  const beaconMaterials = [materials.beacon];
  let disposed = false;

  return {
    group,
    citadelGroup,
    ridgeMeshes: [nearRidge, farRidge],
    beaconMaterials,
    spireCount: tracker.spireCount,
    update(preset) {
      if (disposed || !preset) return;
      const lanternLevel = Number.isFinite(preset.lanternIntensity) ? preset.lanternIntensity : 0;
      const starsLevel = Number.isFinite(preset.stars) ? preset.stars : 0;
      const beaconGlow = lanternLevel > 0 ? clampUnit(0.45 + starsLevel * 0.65) * 1.15 : 0;
      materials.beacon.emissiveIntensity = beaconGlow;
      if (Number.isFinite(preset.fogColor)) {
        fogTintScratch.setHex(preset.fogColor);
        const nearBlend = 0.14 + clampUnit(starsLevel) * 0.24;
        const farBlend = 0.28 + clampUnit(starsLevel) * 0.30;
        nearRidge.material.color.copy(nearRidgeBaseColor).lerp(fogTintScratch, nearBlend);
        farRidge.material.color.copy(farRidgeBaseColor).lerp(fogTintScratch, farBlend);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.traverse(child => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          if (Array.isArray(child.material)) child.material.forEach(mat => mat.dispose());
          else child.material.dispose();
        }
      });
    },
  };
}
