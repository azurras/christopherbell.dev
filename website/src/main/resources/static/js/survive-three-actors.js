/** Normal-lit, shadow-casting Three.js actors, sculpted San d'Orian cloak, weapons, target chevron, motes, and VFX. */
import * as THREE from './vendor/three.module.min.js';
import { prepareActorArt } from './survive-authored-actors.js';
import { actionPose, combatStance, hitRecoil } from './survive-action-pose.js';
import { groundHeight } from './survive-world-art.js';
import { paintAdventurerFace, paintAdventurerGear } from './survive-world-materials.js';
import { enemyFacing, fishingFloat, fishingHeading } from './survive-world-model.js';
import { fetchJson } from './lib/util.js';

const RAIDER_TINT = 0xd67e70;
const KEEPER_TINT = 0xf4eed0;

/** Return FFXI target chevron hex color for lock/combat state. */
export function targetChevronColorHex({ locked = false, engaged = false } = {}) {
  if (locked) return 0x5ce8ff;
  if (engaged) return 0xff5a4a;
  return 0xffd86a;
}

function buildAuthoredGeometry(model) {
  const triCount = model.triangles.length;
  const positions = new Float32Array(triCount * 9);
  const uvs = new Float32Array(triCount * 6);
  for (let i = 0; i < triCount; i++) {
    const tri = model.triangles[i];
    for (let c = 0; c < 3; c++) {
      uvs[(i * 3 + c) * 2] = tri.uv[c][0];
      uvs[(i * 3 + c) * 2 + 1] = 1 - tri.uv[c][1];
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geom;
}

function updateAuthoredPose(geom, model, clipName, progress, loop) {
  const frames = model.poses[clipName] ?? model.poses.idle;
  if (!frames?.length) return null;
  const cursor = loop ? ((progress % 1) + 1) % 1 * frames.length : Math.max(0, Math.min(1, progress)) * (frames.length - 1);
  const index = Math.floor(cursor);
  const next = loop ? (index + 1) % frames.length : Math.min(index + 1, frames.length - 1);
  const blend = cursor - index;
  const first = frames[index];
  const second = frames[next];
  const posAttr = geom.attributes.position;
  const arr = posAttr.array;
  const tris = model.triangles;
  let ptr = 0;
  for (let i = 0; i < tris.length; i++) {
    const [a, b, c] = tris[i].indices;
    for (const v of [a, b, c]) {
      const o = v * 3;
      arr[ptr++] = (first[o] + (second[o] - first[o]) * blend) * 0.001;
      arr[ptr++] = (first[o + 1] + (second[o + 1] - first[o + 1]) * blend) * 0.001;
      arr[ptr++] = (first[o + 2] + (second[o + 2] - first[o + 2]) * blend) * 0.001;
    }
  }
  posAttr.needsUpdate = true;
  geom.computeVertexNormals();
  const hands = model.hands?.[clipName] ?? model.hands?.idle;
  if (!hands?.length) return null;
  const h0 = hands[index];
  const h1 = hands[next];
  return [
    (h0[0] + (h1[0] - h0[0]) * blend) * 0.001,
    (h0[1] + (h1[1] - h0[1]) * blend) * 0.001,
    (h0[2] + (h1[2] - h0[2]) * blend) * 0.001,
  ];
}

/** Build a sculpted, curved, flared San d'Orian adventurer cloak with gold hem trim (clears torso cleanly). */
function buildSculptedCloak() {
  const group = new THREE.Group();
  const geom = new THREE.PlaneGeometry(0.60, 0.94, 8, 8);
  const pos = geom.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    // Normalized top (0) to bottom (1)
    const t = (0.47 - y) / 0.94;
    // Narrow at shoulders, flare gently toward hem
    const widthScale = 0.68 + t * 0.52;
    const nx = x * widthScale;
    // Drape cleanly backward (-Z) behind back & hips with soft vertical folds
    const shoulderCurve = -Math.pow(nx * 1.15, 2) * 0.14;
    const outwardDrape = -0.04 - t * 0.22 - t * t * 0.08;
    const fold = Math.sin(nx * 15.0) * 0.022 * t;
    pos.setXYZ(i, nx, y - 0.47, outwardDrape + shoulderCurve + fold);

    // Rich crimson San d'Orian cloth with woven gold hem border along bottom row
    const isHem = t > 0.88;
    colors[i * 3] = isHem ? 0.88 : (0.56 - t * 0.10);
    colors[i * 3 + 1] = isHem ? 0.70 : (0.14 - t * 0.03);
    colors[i * 3 + 2] = isHem ? 0.28 : (0.13 - t * 0.02);
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  const clothMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    emissive: 0x1a0808,
    emissiveIntensity: 0.22,
    roughness: 0.86,
    side: THREE.DoubleSide,
  });
  const cloakMesh = new THREE.Mesh(geom, clothMat);
  cloakMesh.castShadow = true;
  cloakMesh.receiveShadow = true;
  group.add(cloakMesh);

  group.position.set(0, 1.76, -0.24);
  return group;
}

function buildWeaponMesh(weaponKind) {
  const group = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x725032, roughness: 0.84 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xc2ccd4, roughness: 0.32, metalness: 0.72 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xd6b058, roughness: 0.42, metalness: 0.65 });
  if (weaponKind === 'CLUB') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.036, 0.88, 8), wood);
    shaft.position.y = 0.36;
    shaft.castShadow = true;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.066, 0.12, 8), steel);
    band.position.y = 0.68;
    group.add(shaft, band);
  } else if (weaponKind === 'STONE_AXE' || weaponKind === 'AXE') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.98, 7), wood);
    shaft.position.y = 0.38;
    shaft.castShadow = true;
    const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), gold);
    pommel.position.y = -0.12;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.055), steel);
    blade.position.set(0.13, 0.74, 0);
    blade.castShadow = true;
    group.add(shaft, pommel, blade);
  } else if (weaponKind === 'SPEAR') {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.028, 1.88, 7), wood);
    shaft.position.y = 0.62;
    shaft.castShadow = true;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.036, 0.09, 6), gold);
    collar.position.y = 1.52;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.36, 4), steel);
    tip.position.y = 1.72;
    tip.castShadow = true;
    group.add(shaft, collar, tip);
  } else {
    // Classic San d'Orian Broadsword fallback for any other melee weapon
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.24, 6), wood);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.045, 0.055), gold);
    guard.position.y = 0.12;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.86, 0.025), steel);
    blade.position.y = 0.56;
    blade.castShadow = true;
    group.add(grip, guard, blade);
  }
  return group;
}

function buildFallbackHumanoid(tintHex, isKeeper = false) {
  const root = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial({ color: tintHex, roughness: 0.82 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xd6ab8b, roughness: 0.78 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x573e2c, roughness: 0.88 });
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.24, 0.78, 8), cloth);
  torso.position.y = 1.38;
  torso.castShadow = true;
  torso.receiveShadow = true;
  const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.48, 8), leather);
  skirt.position.y = 0.88;
  skirt.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), skin);
  head.position.y = 2.02;
  head.castShadow = true;
  const legGeom = new THREE.CylinderGeometry(0.09, 0.08, 0.85, 6);
  const legL = new THREE.Mesh(legGeom, leather);
  legL.position.set(-0.14, 0.42, 0);
  legL.castShadow = true;
  const legR = new THREE.Mesh(legGeom, leather);
  legR.position.set(0.14, 0.42, 0);
  legR.castShadow = true;
  root.add(torso, skirt, head, legL, legR);
  if (isKeeper) {
    const mantle = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.65, 8), new THREE.MeshStandardMaterial({ color: 0x4f734c, roughness: 0.88 }));
    mantle.position.y = 1.68;
    mantle.castShadow = true;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.26, 8), leather);
    cap.position.y = 2.28;
    root.add(mantle, cap);
  }
  return root;
}

function buildFallbackAnimal(kind) {
  const root = new THREE.Group();
  const color = kind === 'WOLF' ? 0x7b8082 : kind === 'BEAR' ? 0x6a4834 : 0x7e5d4a;
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.48, 10, 8), mat);
  body.scale.set(0.85, 0.85, 1.35);
  body.position.y = 0.72;
  body.castShadow = true;
  body.receiveShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), mat);
  head.position.set(0, 0.86, 0.72);
  head.castShadow = true;
  root.add(body, head);
  for (const [lx, lz] of [[-0.26, 0.36], [0.26, 0.36], [-0.26, -0.36], [0.26, -0.36]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.56, 6), mat);
    leg.position.set(lx, 0.28, lz);
    leg.castShadow = true;
    root.add(leg);
  }
  return root;
}

function buildShelterMesh() {
  const root = new THREE.Group();
  const canvasMat = new THREE.MeshStandardMaterial({ color: 0xcbb68c, roughness: 0.9, side: THREE.DoubleSide });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x725032, roughness: 0.88 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.24, 3.6), woodMat);
  base.position.y = 0.12;
  base.castShadow = true;
  base.receiveShadow = true;
  root.add(base);
  const tent = new THREE.Mesh(new THREE.ConeGeometry(2.15, 2.55, 4), canvasMat);
  tent.position.y = 1.48;
  tent.rotation.y = Math.PI / 4;
  tent.scale.set(1.0, 1.0, 1.2);
  tent.castShadow = true;
  tent.receiveShadow = true;
  root.add(tent);
  return root;
}

function buildBoatMesh() {
  const root = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x754d2e, roughness: 0.84 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xa67a52, roughness: 0.8 });
  const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.65, 4.4, 8), woodMat);
  hull.rotation.x = Math.PI / 2;
  hull.scale.set(1, 1, 0.58);
  hull.position.y = 0.25;
  hull.castShadow = true;
  hull.receiveShadow = true;
  const seat = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.12, 0.36), trimMat);
  seat.position.set(0, 0.45, 0);
  seat.castShadow = true;
  root.add(hull, seat);
  return root;
}

function buildTargetChevron() {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0xffd86a, transparent: true, opacity: 0.95 });
  const topCone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.24, 4), mat);
  topCone.position.y = 0.48;
  const botCone = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.44, 4), mat);
  botCone.rotation.x = Math.PI;
  botCone.position.y = 0.14;
  topCone.userData.pickable = false;
  botCone.userData.pickable = false;
  group.add(topCone, botCone);
  group.userData.pickable = false;
  group.visible = false;
  return { group, mat };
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
  return { points, geom, mat, seeds };
}

/** Manages pooled shadow-casting Three.js actors, sculpted cloak, weapons, chevron, motes, and VFX. */
export function createThreeActors(documentRoot, glowTex) {
  const group = new THREE.Group();
  const pickables = [];
  const abortController = new AbortController();
  const art = {};
  const actorPool = new Map();
  let atlasTex = null;
  let atlasImg = null;
  let disposed = false;

  if (documentRoot?.defaultView?.Image && documentRoot?.createElement) {
    atlasImg = new documentRoot.defaultView.Image();
    atlasImg.onload = () => {
      if (disposed) return;
      const canvas = documentRoot.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 1024;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(atlasImg, 0, 0, 1024, 1024);
      paintAdventurerFace(ctx, documentRoot.defaultView.Path2D);
      paintAdventurerGear(ctx);
      atlasTex = new THREE.CanvasTexture(canvas);
      atlasTex.colorSpace = THREE.SRGBColorSpace;
      atlasTex.flipY = true;
    };
    atlasImg.src = '/images/survive/authored-actors.jpg';
  }

  for (const kind of ['adventurer', 'boar', 'wolf', 'bear']) {
    fetchJson(`/images/survive/${kind}.json`, { signal: abortController.signal })
      .then(data => {
        if (disposed) return;
        art[kind] = prepareActorArt(data, { adventurer: kind === 'adventurer' });
      })
      .catch(() => { /* Stylized fallback meshes stay active. */ });
  }

  const structureGroup = new THREE.Group();
  group.add(structureGroup);

  const chevron = buildTargetChevron();
  const ring = buildTargetRing();
  const motes = buildAmbientMotes(glowTex);
  group.add(chevron.group, ring.mesh, motes.points);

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

  function ensureEntry(key, kind, tintHex, targetId = null, isKeeper = false, isPlayer = false) {
    let entry = actorPool.get(key);
    if (!entry) {
      const root = new THREE.Group();
      const fallback = kind === 'adventurer' ? buildFallbackHumanoid(tintHex, isKeeper) : buildFallbackAnimal(kind);
      root.add(fallback);
      let cape = null;
      if (isPlayer) {
        cape = buildSculptedCloak();
        root.add(cape);
      }
      entry = {
        key, kind, root, fallback, cape, isKeeper, isPlayer,
        authoredMesh: null, authoredGeom: null, authoredMat: null,
        weaponMesh: null, weaponKind: null, tintHex,
      };
      group.add(root);
      actorPool.set(key, entry);
    }
    entry.root.userData.targetId = targetId;
    entry.root.visible = true;
    const model = art[kind];
    if (model && atlasTex && !entry.authoredMesh) {
      entry.authoredGeom = buildAuthoredGeometry(model);
      entry.authoredMat = new THREE.MeshStandardMaterial({
        map: atlasTex,
        color: tintHex,
        roughness: 0.72,
        metalness: kind === 'adventurer' ? 0.16 : 0.04,
        emissive: kind === 'adventurer' ? 0x181c22 : 0x0e0e0e,
        emissiveIntensity: 0.22,
      });
      entry.authoredMesh = new THREE.Mesh(entry.authoredGeom, entry.authoredMat);
      entry.authoredMesh.castShadow = true;
      entry.authoredMesh.receiveShadow = true;
      entry.root.add(entry.authoredMesh);
      entry.fallback.visible = false;
    }
    return entry;
  }

  function updateEntry(entry, x, z, heading, status, stride, weapon, pose, seconds, animate, scale = 1, targetId = null) {
    const y = groundHeight(x, z);
    entry.root.position.set(x, y, z);
    entry.root.rotation.set(0, heading, 0);
    entry.root.scale.setScalar(scale);
    entry.root.userData.targetId = targetId;
    if (status === 'SLEEPING' || status === 'DEAD') {
      entry.root.rotation.x = -Math.PI / 2;
      entry.root.position.y = y + 0.28;
    } else if (pose?.kind === 'fall') {
      entry.root.rotation.x = -pose.weight * (Math.PI / 2);
      entry.root.position.y = y + 0.2 * pose.weight - 0.48 * (pose.sink ?? 0);
    } else if (pose?.recoil) {
      entry.root.rotation.x = -pose.recoil * 0.22;
    } else {
      entry.root.rotation.x = 0;
    }
    const model = art[entry.kind];
    let handPos = null;
    if (entry.authoredMesh && model) {
      const gestureClip = pose?.kind === 'ready' ? 'brace' : pose?.kind;
      const isGesture = status !== 'SLEEPING' && status !== 'DEAD' && gestureClip !== 'run' && model.poses[gestureClip];
      const motion = pose?.kind === 'run' ? 'run' : 'walk';
      const clip = isGesture ? gestureClip : (stride !== 0 ? motion : 'idle');
      const progress = isGesture ? (pose.progress ?? 0) : (animate ? seconds * ({ idle: 0.44, walk: 1.7, run: 2.6 }[clip] ?? 0.5) : 0);
      handPos = updateAuthoredPose(entry.authoredGeom, model, clip, progress, !isGesture);
    }
    if (entry.kind === 'adventurer') {
      const wantWeapon = weapon && status !== 'SLEEPING' && status !== 'DEAD' ? weapon : null;
      if (wantWeapon !== entry.weaponKind) {
        if (entry.weaponMesh) {
          entry.root.remove(entry.weaponMesh);
          entry.weaponMesh.traverse(c => { c.geometry?.dispose(); c.material?.dispose(); });
          entry.weaponMesh = null;
        }
        entry.weaponKind = wantWeapon;
        if (wantWeapon) {
          entry.weaponMesh = buildWeaponMesh(wantWeapon);
          entry.root.add(entry.weaponMesh);
        }
      }
      if (entry.weaponMesh) {
        const [hx, hy, hz] = handPos ?? [0.38, 1.38, 0.24];
        entry.weaponMesh.position.set(hx, hy, hz);
        entry.weaponMesh.rotation.x = pose?.kind === 'strike' ? (pose.weight ?? 0) * 1.15 : 0.35;
      }
      if (entry.cape) {
        const breeze = animate ? Math.sin(seconds * 2.4) * 0.04 : 0;
        entry.cape.rotation.x = 0.08 + breeze + (stride !== 0 && animate ? Math.abs(stride) * 0.24 : 0);
      }
    }
    if (targetId) {
      entry.root.traverse(c => { c.userData.targetId = targetId; });
      pickables.push(entry.root);
    }
  }

  let lastShelters = -1;
  let lastBoats = -1;

  return {
    group,
    pickables,
    sync(position, yaw, state, others, seconds, wildlife, enemy, gesture, counter, defeatedEnemy, fieldTargetId) {
      pickables.length = 0;
      for (const entry of actorPool.values()) entry.root.visible = false;

      const animate = Boolean(position.animate);
      const stride = avatar => avatar.moving && animate ? Math.sin(seconds * 11) : 0;

      const shelters = Math.min(8, state.shelters ?? 0);
      const boats = Math.min(4, state.boats ?? 0);
      if (shelters !== lastShelters || boats !== lastBoats) {
        while (structureGroup.children.length) {
          const child = structureGroup.children.pop();
          child.traverse(c => { c.geometry?.dispose(); c.material?.dispose(); });
        }
        for (let i = 0; i < shelters; i++) {
          const sx = (i % 4) * 5 - 8;
          const sz = Math.floor(i / 4) * 6 - 8;
          const shelter = buildShelterMesh();
          shelter.position.set(sx, groundHeight(sx, sz), sz);
          structureGroup.add(shelter);
        }
        for (let i = 0; i < boats; i++) {
          const boat = buildBoatMesh();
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
      const pose = actionPose(gesture) || fishingPose
        || combatStance(state.status === 'COMBAT' && state.nextStrikeAt, state.defending)
        || (state.status === 'SLEEPING' && animate ? { kind: 'sleep', weight: Math.sin(seconds * 2.6) } : null);
      const restingHeading = position.x === 0 && position.z === 0 ? Math.PI : position.heading;
      const heading = pose?.kind === 'fish' ? fishingHeading(position.x, position.z)
        : state.status === 'COMBAT' && enemy ? Math.atan2(enemy.x - position.x, enemy.z - position.z) : restingHeading;
      const playerPose = counter?.recoil ? { ...pose, recoil: counter.recoil } : pose;
      const selfEntry = ensureEntry('self', 'adventurer', 0xffffff, null, false, true);
      updateEntry(selfEntry, position.x, position.z, heading, state.status,
        pose?.kind === 'run' ? (animate ? Math.sin(seconds * 19) : 0) : stride(position),
        state.weapon, playerPose, seconds, animate, 1, null);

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
        const strike = animate && other.strike ? actionPose({
          action: other.strike.weaponSkill ? 'WEAPON_SKILL' : 'ATTACK',
          ageSeconds: seconds - other.strike.receivedAtSeconds,
        }) : null;
        const otherPose = strike || combatStance(other.appearance?.engaged, other.appearance?.defending);
        const recoil = animate && Number.isFinite(other.hitAtSeconds) ? hitRecoil(seconds - other.hitAtSeconds) : 0;
        const combatPose = recoil ? { ...otherPose, recoil } : otherPose;
        const entry = ensureEntry(`player:${other.survivorId}`, 'adventurer', 0xe6edd8);
        updateEntry(entry, other.x, other.z, other.heading, other.status,
          combatPose ? 0 : stride(other), strike ? other.strike.weapon : other.appearance?.weapon,
          combatPose, seconds, animate, 1, null);
      }

      let targetVisual = null;
      const keeper = state.waystationKeeper;
      if (keeper && Math.hypot(keeper.x - position.x, keeper.z - position.z) <= 32) {
        const entry = ensureEntry(`keeper:${keeper.id}`, 'adventurer', KEEPER_TINT, keeper.id, true);
        updateEntry(entry, keeper.x, keeper.z, 0, 'EXPLORING', 0, null, null, seconds, animate, 1, keeper.id);
        if (keeper.id === fieldTargetId) {
          targetVisual = { x: keeper.x, z: keeper.z, h: 2.95, r: 0.8, engaged: false };
        }
      }

      const animalKindMap = { HOG: 'boar', WOLF: 'wolf', BEAR: 'bear' };
      for (const animal of (wildlife ?? [])) {
        const dist = Math.hypot(animal.x - position.x, animal.z - position.z);
        const isRaider = animal.kind === 'RAIDER';
        const kindKey = isRaider ? 'adventurer' : (animalKindMap[animal.kind] ?? 'boar');
        const entry = ensureEntry(`animal:${animal.id}`, kindKey, isRaider ? RAIDER_TINT : 0xffffff, dist <= 32 ? animal.id : null);
        updateEntry(entry, animal.x, animal.z, animal.heading, 'EXPLORING', stride(animal),
          isRaider ? 'CLUB' : null, null, seconds, animate, animal.kind === 'BEAR' ? 1.55 : 1,
          dist <= 32 ? animal.id : null);
        if (animal.id === fieldTargetId) {
          targetVisual = { x: animal.x, z: animal.z, h: animal.kind === 'BEAR' ? 3.5 : 2.35, r: animal.kind === 'BEAR' ? 1.4 : 0.9, engaged: false };
        }
      }

      if (state.status === 'COMBAT' && enemy) {
        const isRaider = state.enemy === 'RAIDER';
        const kindKey = isRaider ? 'adventurer' : (animalKindMap[state.enemy] ?? 'boar');
        const facing = enemyFacing(enemy, position, others ?? [], state.enemyAttention);
        const ex = enemy.x + Math.sin(facing) * (counter?.forward ?? 0);
        const ez = enemy.z + Math.cos(facing) * (counter?.forward ?? 0);
        const tid = enemy.id ?? 'combat-enemy';
        const entry = ensureEntry(`combat:${tid}`, kindKey, isRaider ? RAIDER_TINT : 0xffffff, tid);
        updateEntry(entry, ex, ez, facing, 'COMBAT', stride(enemy), isRaider ? 'CLUB' : null,
          counter, seconds, animate, state.enemy === 'BEAR' ? 1.55 : 1, tid);
        targetVisual = {
          x: ex, z: ez,
          h: state.enemy === 'BEAR' ? 3.55 : state.enemy === 'RAIDER' ? 3.2 : 2.45,
          r: state.enemy === 'BEAR' ? 1.4 : 0.9,
          engaged: Boolean(state.nextStrikeAt),
        };
      }

      if (defeatedEnemy) {
        const isRaider = defeatedEnemy.kind === 'RAIDER';
        const kindKey = isRaider ? 'adventurer' : (animalKindMap[defeatedEnemy.kind] ?? 'boar');
        const entry = ensureEntry('defeated', kindKey, isRaider ? RAIDER_TINT : 0xffffff, null);
        updateEntry(entry, defeatedEnemy.x, defeatedEnemy.z, defeatedEnemy.heading, 'COMBAT', 0, null,
          defeatedEnemy.fall, 0, false, defeatedEnemy.kind === 'BEAR' ? 1.55 : 1, null);
      }

      if (targetVisual) {
        const hex = targetChevronColorHex({ locked: Boolean(position.locked), engaged: targetVisual.engaged });
        const gy = groundHeight(targetVisual.x, targetVisual.z);
        chevron.group.visible = true;
        chevron.mat.color.setHex(hex);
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
      if (animate && effect && enemy && state.status === 'COMBAT') {
        const dur = effect.weaponSkill ? 0.65 : 0.32;
        if (effect.ageSeconds >= 0 && effect.ageSeconds < dur) {
          const prog = effect.ageSeconds / dur;
          const size = (effect.weaponSkill ? 2.6 : 1.35) * (0.45 + prog * 0.9);
          flashSprite.visible = true;
          flashSprite.position.set(enemy.x, groundHeight(enemy.x, enemy.z) + (state.enemy === 'BEAR' ? 1.5 : 1.05), enemy.z);
          flashSprite.scale.set(size, size, 1);
          flashSprite.material.color.setHex(effect.weaponSkill ? 0x6be8ff : 0xffe48a);
          flashSprite.material.opacity = Math.max(0, 1 - prog);
        } else {
          flashSprite.visible = false;
        }
      } else {
        flashSprite.visible = false;
      }

      const night = state.phase === 'NIGHT';
      const dusk = state.phase === 'DUSK';
      motes.mat.color.setHex(night ? 0xbef570 : dusk ? 0xffc675 : 0xfff7b8);
      motes.mat.size = night ? 0.32 : 0.22;
      motes.points.visible = animate;
      if (animate) {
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
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (atlasImg) {
        atlasImg.onload = null;
        atlasImg = null;
      }
      abortController.abort();
      group.traverse(child => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
          else child.material.dispose();
        }
      });
      atlasTex?.dispose();
      actorPool.clear();
      pickables.length = 0;
    },
  };
}
