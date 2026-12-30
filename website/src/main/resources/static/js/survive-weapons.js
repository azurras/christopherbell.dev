/** Sculpted FFXI West Ronfaure / San d'Oria weapons and buckler with cached shared geometries and materials. */
import * as THREE from './vendor/three.module.min.js';

export const WEAPON_KINDS = Object.freeze(['SWORD', 'AXE', 'SPEAR', 'CLUB', 'KEEPER_STAFF']);

/** Normalize any raw weapon token to one of the supported sculpted silhouettes. */
export function normalizeWeaponKind(rawWeaponKind) {
  if (rawWeaponKind === 'STONE_AXE' || rawWeaponKind === 'AXE') return 'AXE';
  if (rawWeaponKind === 'SPEAR') return 'SPEAR';
  if (rawWeaponKind === 'CLUB') return 'CLUB';
  if (rawWeaponKind === 'KEEPER_STAFF') return 'KEEPER_STAFF';
  return 'SWORD';
}

function createSwordBladeGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.044, 0);
  shape.lineTo(0.044, 0);
  shape.lineTo(0.036, 0.72);
  shape.lineTo(0, 0.92);
  shape.lineTo(-0.036, 0.72);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.016,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.005,
    bevelSegments: 1,
    curveSegments: 1,
  });
  geometry.translate(0, 0, -0.008);
  return geometry;
}

function createCrossguardGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.165, 0.025);
  shape.quadraticCurveTo(-0.08, -0.015, 0, -0.02);
  shape.quadraticCurveTo(0.08, -0.015, 0.165, 0.025);
  shape.lineTo(0.145, 0.055);
  shape.quadraticCurveTo(0.06, 0.018, 0, 0.028);
  shape.quadraticCurveTo(-0.06, 0.018, -0.145, 0.055);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.038,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.005,
    bevelSegments: 1,
    curveSegments: 4,
  });
  geometry.translate(0, 0, -0.019);
  return geometry;
}

function createBeardedAxeBladeGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.045);
  shape.lineTo(0.09, -0.065);
  shape.quadraticCurveTo(0.18, -0.14, 0.25, -0.205);
  shape.quadraticCurveTo(0.355, -0.04, 0.34, 0.115);
  shape.quadraticCurveTo(0.24, 0.095, 0.09, 0.055);
  shape.lineTo(0, 0.05);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.028,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.006,
    bevelSegments: 1,
    curveSegments: 5,
  });
  geometry.translate(0, 0, -0.014);
  return geometry;
}

function createSpearheadGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(0.052, 0.08);
  shape.quadraticCurveTo(0.068, 0.18, 0, 0.42);
  shape.quadraticCurveTo(-0.068, 0.18, -0.052, 0.08);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.005,
    bevelSegments: 1,
    curveSegments: 4,
  });
  geometry.translate(0, 0, -0.009);
  return geometry;
}

function createPartisanLugGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(0.055, -0.015);
  shape.quadraticCurveTo(0.13, 0.025, 0.145, 0.105);
  shape.quadraticCurveTo(0.085, 0.075, 0.03, 0.06);
  shape.lineTo(0, 0.05);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.003,
    bevelSegments: 1,
    curveSegments: 4,
  });
  geometry.translate(0, 0, -0.007);
  return geometry;
}

function createStaffCrookGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.025, 0);
  shape.lineTo(0.025, 0);
  shape.quadraticCurveTo(0.03, 0.12, 0.12, 0.18);
  shape.quadraticCurveTo(0.24, 0.24, 0.22, 0.10);
  shape.lineTo(0.18, 0.10);
  shape.quadraticCurveTo(0.18, 0.18, 0.10, 0.14);
  shape.quadraticCurveTo(0.03, 0.09, 0.015, 0);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.03,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 1,
    curveSegments: 5,
  });
  geometry.translate(0, 0, -0.015);
  return geometry;
}

function tagSharedMesh(mesh) {
  mesh.castShadow = true;
  mesh.userData.usesSharedWeaponResources = true;
  return mesh;
}

/**
 * Own cached shared geometries and materials for sculpted FFXI weapons and buckler.
 * Callers must release ownership once through dispose() rather than disposing swapped meshes.
 */
export function createWeaponFactory() {
  let disposed = false;
  const geometries = new Map();
  const geometrySet = new Set();

  const materials = {
    wood: new THREE.MeshStandardMaterial({ color: 0x6f4b2e, roughness: 0.86, metalness: 0.02 }),
    gripLeather: new THREE.MeshStandardMaterial({ color: 0x452c1d, roughness: 0.9, metalness: 0.0 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xcbd5de, roughness: 0.28, metalness: 0.78 }),
    fullerDark: new THREE.MeshStandardMaterial({ color: 0x4b5662, roughness: 0.42, metalness: 0.65 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd9b256, roughness: 0.36, metalness: 0.72 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x3b3e45, roughness: 0.48, metalness: 0.74 }),
    lanternGlow: new THREE.MeshStandardMaterial({
      color: 0xffe49c,
      emissive: 0xffa438,
      emissiveIntensity: 1.05,
      roughness: 0.22,
      metalness: 0.0,
    }),
  };
  const materialSet = new Set(Object.values(materials));

  function cachedGeometry(cacheKey, buildGeometry) {
    let geometry = geometries.get(cacheKey);
    if (!geometry) {
      geometry = buildGeometry();
      geometries.set(cacheKey, geometry);
      geometrySet.add(geometry);
    }
    return geometry;
  }

  function addPart(group, geometryKey, buildGeometry, material, positionY = 0, positionX = 0, positionZ = 0) {
    const mesh = tagSharedMesh(new THREE.Mesh(cachedGeometry(geometryKey, buildGeometry), material));
    mesh.position.set(positionX, positionY, positionZ);
    group.add(mesh);
    return mesh;
  }

  function buildClub(group) {
    addPart(group, 'club-pommel', () => new THREE.SphereGeometry(0.044, 7, 6), materials.gold, -0.06);
    addPart(group, 'club-grip', () => new THREE.CylinderGeometry(0.032, 0.035, 0.28, 8), materials.gripLeather, 0.08);
    addPart(group, 'club-shaft', () => new THREE.CylinderGeometry(0.084, 0.036, 0.78, 8), materials.wood, 0.46);
    addPart(group, 'club-throat-collar', () => new THREE.CylinderGeometry(0.056, 0.046, 0.075, 8), materials.iron, 0.28);
    addPart(group, 'club-band-lower', () => new THREE.CylinderGeometry(0.076, 0.068, 0.075, 8), materials.iron, 0.54);
    addPart(group, 'club-band-upper', () => new THREE.CylinderGeometry(0.09, 0.082, 0.09, 8), materials.iron, 0.73);
    addPart(group, 'club-cap', () => new THREE.CylinderGeometry(0.072, 0.086, 0.06, 8), materials.steel, 0.85);
    const studGeometry = cachedGeometry('club-stud', () => new THREE.SphereGeometry(0.022, 6, 5));
    for (let index = 0; index < 4; index++) {
      const angle = (index * Math.PI) / 2;
      const stud = tagSharedMesh(new THREE.Mesh(studGeometry, materials.steel));
      stud.position.set(Math.cos(angle) * 0.086, 0.73, Math.sin(angle) * 0.086);
      group.add(stud);
    }
  }

  function buildAxe(group) {
    addPart(group, 'axe-pommel', () => new THREE.SphereGeometry(0.046, 7, 6), materials.gold, -0.14);
    addPart(group, 'axe-shaft', () => new THREE.CylinderGeometry(0.032, 0.036, 1.04, 8), materials.wood, 0.36);
    addPart(group, 'axe-grip', () => new THREE.CylinderGeometry(0.038, 0.038, 0.26, 8), materials.gripLeather, 0.06);
    addPart(group, 'axe-collar-lower', () => new THREE.CylinderGeometry(0.044, 0.04, 0.06, 8), materials.gold, 0.65);
    addPart(group, 'axe-socket', () => new THREE.CylinderGeometry(0.048, 0.044, 0.14, 8), materials.iron, 0.76);
    addPart(group, 'axe-poll', () => new THREE.BoxGeometry(0.095, 0.085, 0.056), materials.iron, 0.76, -0.055, 0);
    addPart(group, 'axe-blade', createBeardedAxeBladeGeometry, materials.steel, 0.76, 0.015, 0);
    addPart(group, 'axe-finial', () => new THREE.ConeGeometry(0.034, 0.11, 6), materials.steel, 0.92);
  }

  function buildSpear(group) {
    addPart(group, 'spear-shoe', () => new THREE.ConeGeometry(0.032, 0.14, 6), materials.iron, -0.36).rotation.x = Math.PI;
    addPart(group, 'spear-shaft', () => new THREE.CylinderGeometry(0.025, 0.028, 1.88, 8), materials.wood, 0.62);
    addPart(group, 'spear-grip', () => new THREE.CylinderGeometry(0.031, 0.031, 0.34, 8), materials.gripLeather, 0.16);
    addPart(group, 'spear-collar', () => new THREE.CylinderGeometry(0.044, 0.034, 0.11, 8), materials.gold, 1.52);
    const lugRight = addPart(group, 'spear-lug', createPartisanLugGeometry, materials.steel, 1.54, 0.015, 0);
    const lugLeft = tagSharedMesh(new THREE.Mesh(lugRight.geometry, materials.steel));
    lugLeft.position.set(-0.015, 1.54, 0);
    lugLeft.rotation.y = Math.PI;
    group.add(lugLeft);
    addPart(group, 'spear-head', createSpearheadGeometry, materials.steel, 1.56);
    addPart(group, 'spear-ridge', () => new THREE.CylinderGeometry(0.008, 0.02, 0.28, 4), materials.fullerDark, 1.72);
  }

  function buildSword(group) {
    addPart(group, 'sword-pommel', () => new THREE.OctahedronGeometry(0.046, 0), materials.gold, -0.14);
    addPart(group, 'sword-grip', () => new THREE.CylinderGeometry(0.028, 0.032, 0.26, 8), materials.gripLeather, 0);
    addPart(group, 'sword-crossguard', createCrossguardGeometry, materials.gold, 0.115);
    addPart(group, 'sword-escutcheon', () => new THREE.BoxGeometry(0.068, 0.072, 0.062), materials.gold, 0.13);
    addPart(group, 'sword-blade', createSwordBladeGeometry, materials.steel, 0.145);
    addPart(group, 'sword-fuller', () => new THREE.BoxGeometry(0.018, 0.62, 0.038), materials.fullerDark, 0.48);
  }

  function buildKeeperStaff(group) {
    addPart(group, 'staff-ferrule', () => new THREE.ConeGeometry(0.032, 0.11, 6), materials.iron, -0.78).rotation.x = Math.PI;
    addPart(group, 'staff-shaft', () => new THREE.CylinderGeometry(0.03, 0.026, 1.88, 8), materials.wood, 0.2);
    addPart(group, 'staff-grip', () => new THREE.CylinderGeometry(0.034, 0.034, 0.3, 8), materials.gripLeather, 0.04);
    addPart(group, 'staff-collar', () => new THREE.CylinderGeometry(0.044, 0.038, 0.09, 8), materials.gold, 1.12);
    addPart(group, 'staff-crook', createStaffCrookGeometry, materials.gold, 1.14);

    // Hanging wrought-iron lantern under the crook apex.
    const lanternX = 0.205;
    addPart(group, 'staff-hook', () => new THREE.CylinderGeometry(0.008, 0.008, 0.09, 5), materials.iron, 1.16, lanternX, 0);
    addPart(group, 'staff-lantern-cap', () => new THREE.ConeGeometry(0.088, 0.07, 6), materials.iron, 1.10, lanternX, 0);
    const lanternCore = addPart(group, 'staff-lantern-core', () => new THREE.CylinderGeometry(0.046, 0.04, 0.11, 6), materials.lanternGlow, 1.02, lanternX, 0);
    lanternCore.castShadow = false;
    addPart(group, 'staff-lantern-base', () => new THREE.CylinderGeometry(0.068, 0.056, 0.035, 6), materials.iron, 0.955, lanternX, 0);
    const strutGeometry = cachedGeometry('staff-lantern-strut', () => new THREE.CylinderGeometry(0.006, 0.006, 0.14, 4));
    for (let index = 0; index < 4; index++) {
      const angle = (index * Math.PI) / 2 + Math.PI / 4;
      const strut = tagSharedMesh(new THREE.Mesh(strutGeometry, materials.iron));
      strut.position.set(lanternX + Math.cos(angle) * 0.058, 1.02, Math.sin(angle) * 0.058);
      group.add(strut);
    }
  }

  return {
    buildWeapon(rawWeaponKind) {
      const kind = normalizeWeaponKind(rawWeaponKind);
      const group = new THREE.Group();
      group.userData.weaponKind = kind;
      group.userData.usesSharedWeaponResources = true;
      if (kind === 'CLUB') buildClub(group);
      else if (kind === 'AXE') buildAxe(group);
      else if (kind === 'SPEAR') buildSpear(group);
      else if (kind === 'KEEPER_STAFF') buildKeeperStaff(group);
      else buildSword(group);
      return group;
    },
    buildBuckler() {
      const group = new THREE.Group();
      group.userData.weaponKind = 'BUCKLER';
      group.userData.usesSharedWeaponResources = true;
      const face = addPart(group, 'buckler-face', () => new THREE.CylinderGeometry(0.24, 0.24, 0.035, 14), materials.wood, 0);
      face.rotation.x = Math.PI / 2;
      addPart(group, 'buckler-rim', () => new THREE.TorusGeometry(0.235, 0.022, 6, 16), materials.iron, 0);
      const boss = addPart(group, 'buckler-boss', () => new THREE.SphereGeometry(0.068, 8, 6), materials.gold, 0, 0, 0.018);
      boss.scale.set(1, 1, 0.45);
      addPart(group, 'buckler-strap-h', () => new THREE.BoxGeometry(0.42, 0.028, 0.044), materials.iron, 0);
      addPart(group, 'buckler-strap-v', () => new THREE.BoxGeometry(0.028, 0.42, 0.044), materials.iron, 0);
      return group;
    },
    ownsGeometry(geometry) {
      return geometrySet.has(geometry);
    },
    ownsMaterial(material) {
      return materialSet.has(material);
    },
    stats() {
      return { geometryCount: geometrySet.size, materialCount: materialSet.size, disposed };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const geometry of geometrySet) geometry.dispose();
      for (const material of materialSet) material.dispose();
      geometries.clear();
      geometrySet.clear();
      materialSet.clear();
    },
  };
}

/** Convenience wrapper when a caller already owns a weaponFactory instance. */
export function buildWeaponMesh(weaponKind, weaponFactory) {
  return weaponFactory.buildWeapon(weaponKind);
}
