/** West Ronfaure / San d'Oria Three.js scenery: 4-layer splat terrain, Blender .glb foliage & ruins, and water. */
import * as THREE from './vendor/three.module.min.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { groundHeight, streamCenter, terrainHeight, trailDistance, WAYSTATION_LANTERN, WAYSTATION_X, WAYSTATION_Z } from './survive-world-art.js';
import { resolveSurviveAssetBase } from './survive-world-materials.js';
import { LANDMARKS } from './survive-world-model.js';
import { createRonfaureHorizon } from './survive-horizon.js';
import {
  applyFoliageWindAndTranslucency,
  computeWindStrength,
  createBannerMaterial,
  createRonfaureAtmosphere,
} from './survive-atmosphere.js';

const TAU = Math.PI * 2;
export const EMBER_POOL_COUNT = 24;
export const SMOKE_POOL_COUNT = 15;
const clamp01 = value => Math.max(0, Math.min(1, value));
const smoothstep = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const mixColor = (out, a, b, t) => {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
};

/** Compute 4-layer terrain splat weights (grass, dirt, cliff, sand) for a world point and surface normal. */
export function terrainSplatWeights(x, y, z, normalY) {
  const radius = Math.hypot(x, z);
  const dirt = clamp01((3.3 - trailDistance(x, z)) / 2.2) * 0.94;
  const shore = clamp01((radius - 59 - Math.sin(x * 0.18) * 2) / 10);
  const streamNear = clamp01((15 - Math.abs(x)) / 4) * clamp01((3.4 - Math.abs(z - streamCenter(x))) / 1.9);
  const sand = clamp01(Math.max(shore, streamNear * 0.65));
  const cliff = (1 - smoothstep(0.68, 0.85, normalY)) * 0.96;
  const grass = clamp01(1 - Math.max(dirt, cliff, sand));
  return { grass, dirt, cliff, sand };
}

/** Deterministic West Ronfaure fallback vertex color blending olive grass, trails, sand, and steep rocky cliffs. */
export function terrainVertexColor(x, y, z, normalY, trees = []) {
  const patch = 0.5 + 0.28 * Math.sin(x * 0.11 + z * 0.05) + 0.22 * Math.cos(z * 0.17 - x * 0.08);
  const weights = terrainSplatWeights(x, y, z, normalY);
  const meadow = [0.42, 0.52, 0.22];
  const sunlitGold = [0.56, 0.60, 0.28];
  const mossyShade = [0.28, 0.36, 0.16];
  const trailColor = [0.62, 0.53, 0.36];
  const sandColor = [0.74, 0.67, 0.48];
  const cliffRock = [0.46, 0.45, 0.40];
  const cliffDark = [0.30, 0.31, 0.27];

  const color = [0, 0, 0];
  mixColor(color, meadow, sunlitGold, clamp01(patch));
  mixColor(color, color, trailColor, weights.dirt);
  mixColor(color, color, sandColor, weights.sand);

  const strata = 0.5 + 0.5 * Math.sin(y * 3.8 + x * 0.2 + z * 0.15);
  const rockTone = mixColor([0, 0, 0], cliffDark, cliffRock, strata);
  mixColor(color, color, rockTone, weights.cliff);

  const canopyShade = treeCanopyShade(x, z, trees);
  mixColor(color, color, mossyShade, canopyShade * 0.42);
  return color;
}

function treeCanopyShade(x, z, trees) {
  let canopyShade = 0;
  for (const tree of trees) {
    const dx = x - tree.x;
    const dz = z - tree.z;
    if (Math.abs(dx) > 6.5 || Math.abs(dz) > 6.5) continue;
    const d = Math.hypot(dx - 0.8, dz + 0.8);
    canopyShade = Math.max(canopyShade, clamp01((tree.height * 0.35 - d) / 2.2));
  }
  return canopyShade;
}

function deterministicTrees() {
  const trees = [];
  for (let index = 0; index < 152; index++) {
    const angle = index * 2.39996;
    const radius = 17 + (index * 19 % 52);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    if (trailDistance(x, z) < 4.5 || Math.hypot(x - 31, z + 14) < 12 || Math.hypot(x + 36, z - 25) < 9.5) continue;
    if (Math.abs(z - streamCenter(x)) < 4.2 && Math.abs(x) < 15) continue;
    if (Math.hypot(x - WAYSTATION_X, z - WAYSTATION_Z) < 6.5) continue;
    trees.push({ x, z, height: 6.8 + (index * 13 % 28) * 0.22, angle, broadleaf: index % 4 === 0 });
  }
  for (let index = 0; index < 32; index++) {
    const angle = index * 2.39996;
    const radius = 4 + Math.sqrt(index) * 2.1;
    const x = -24 + Math.cos(angle) * radius;
    const z = -15 + Math.sin(angle) * radius;
    if (trailDistance(x, z) > 3.5) {
      trees.push({ x, z, height: 7.6 + (index % 7) * 0.65, angle, broadleaf: index % 5 === 0 });
    }
  }
  return trees;
}

function makeGlowTexture(documentRoot) {
  if (!documentRoot?.createElement) return null;
  const canvas = documentRoot.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255, 255, 240, 1)');
  grad.addColorStop(0.28, 'rgba(255, 232, 175, 0.72)');
  grad.addColorStop(0.7, 'rgba(255, 195, 110, 0.16)');
  grad.addColorStop(1, 'rgba(255, 180, 90, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function loadPaintedTextures(documentRoot, assetBase, ronfaureBase) {
  const disposables = [];
  const glow = makeGlowTexture(documentRoot);
  if (glow) disposables.push(glow);
  if (!documentRoot?.defaultView) {
    return { hasPainted: false, glow, disposables };
  }

  const loader = new THREE.TextureLoader();
  const loadTex = (url, { srgb = true, repeat = 1, clamp = false } = {}) => {
    const tex = loader.load(url);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    if (!clamp && repeat !== 1) tex.repeat.set(repeat, repeat);
    tex.anisotropy = 4;
    disposables.push(tex);
    return tex;
  };

  return {
    hasPainted: true,
    glow,
    grass: loadTex(`${ronfaureBase}/grass-diffuse.jpg`, { srgb: true }),
    grassNormal: loadTex(`${ronfaureBase}/grass-normal.png`, { srgb: false, repeat: 28 }),
    dirt: loadTex(`${ronfaureBase}/dirt-diffuse.jpg`, { srgb: true }),
    cliff: loadTex(`${ronfaureBase}/cliff-diffuse.jpg`, { srgb: true }),
    cliffNormal: loadTex(`${ronfaureBase}/cliff-normal.png`, { srgb: false }),
    stone: loadTex(`${ronfaureBase}/stone-diffuse.jpg`, { srgb: true }),
    stoneNormal: loadTex(`${ronfaureBase}/stone-normal.png`, { srgb: false }),
    bark: loadTex(`${ronfaureBase}/bark-diffuse.jpg`, { srgb: true }),
    barkNormal: loadTex(`${ronfaureBase}/bark-normal.png`, { srgb: false }),
    timber: loadTex(`${ronfaureBase}/timber-diffuse.jpg`, { srgb: true }),
    timberNormal: loadTex(`${ronfaureBase}/timber-normal.png`, { srgb: false }),
    roof: loadTex(`${ronfaureBase}/roof-diffuse.jpg`, { srgb: true }),
    roofNormal: loadTex(`${ronfaureBase}/roof-normal.png`, { srgb: false }),
    banner: loadTex(`${ronfaureBase}/banner-diffuse.jpg`, { srgb: true, clamp: true }),
    foliageAtlas: loadTex(`${assetBase}/foliage-atlas.png`, { srgb: true, clamp: true }),
    floraAlpha: loadTex(`${ronfaureBase}/flora-alpha.png`, { srgb: true, clamp: true }),
    disposables,
  };
}

function makeSmokeTexture(documentRoot) {
  if (!documentRoot?.createElement) return null;
  const canvas = documentRoot.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(218, 214, 206, 0.55)');
  grad.addColorStop(0.45, 'rgba(176, 178, 176, 0.28)');
  grad.addColorStop(0.8, 'rgba(142, 148, 152, 0.08)');
  grad.addColorStop(1, 'rgba(130, 136, 142, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFlameTexture(documentRoot) {
  if (!documentRoot?.createElement) return null;
  const canvas = documentRoot.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 128, 128);

  const drawTongue = (cx, baseY, width, height, lean, colorStops) => {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, baseY);
    ctx.bezierCurveTo(
      cx - width * 0.95, baseY - height * 0.28,
      cx - width * 0.52 + lean * 0.4, baseY - height * 0.68,
      cx + lean, baseY - height,
    );
    ctx.bezierCurveTo(
      cx + width * 0.46 + lean * 0.5, baseY - height * 0.64,
      cx + width * 0.95, baseY - height * 0.26,
      cx, baseY,
    );
    ctx.closePath();
    const grad = ctx.createLinearGradient(cx, baseY, cx + lean, baseY - height);
    for (const [stop, color] of colorStops) {
      grad.addColorStop(stop, color);
    }
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
  };

  const outerStops = [
    [0.0, 'rgba(255, 118, 22, 0.92)'],
    [0.45, 'rgba(255, 86, 16, 0.85)'],
    [0.78, 'rgba(218, 44, 10, 0.45)'],
    [1.0, 'rgba(180, 24, 6, 0)'],
  ];
  const midStops = [
    [0.0, 'rgba(255, 220, 96, 0.96)'],
    [0.5, 'rgba(255, 152, 34, 0.88)'],
    [0.85, 'rgba(235, 76, 14, 0.36)'],
    [1.0, 'rgba(210, 42, 8, 0)'],
  ];
  const coreStops = [
    [0.0, 'rgba(255, 255, 232, 1.0)'],
    [0.45, 'rgba(255, 234, 144, 0.94)'],
    [0.82, 'rgba(255, 166, 48, 0.35)'],
    [1.0, 'rgba(255, 128, 24, 0)'],
  ];

  drawTongue(46, 122, 26, 86, -12, outerStops);
  drawTongue(82, 122, 24, 82, 14, outerStops);
  drawTongue(64, 124, 34, 114, 4, outerStops);
  drawTongue(56, 122, 24, 90, -6, midStops);
  drawTongue(72, 122, 22, 84, 7, midStops);
  drawTongue(64, 122, 18, 66, 1, coreStops);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeEmberBedTexture(documentRoot) {
  if (!documentRoot?.createElement) return null;
  const canvas = documentRoot.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#1b1410';
  ctx.fillRect(0, 0, 128, 128);

  const bedGrad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  bedGrad.addColorStop(0, '#5a1e08');
  bedGrad.addColorStop(0.55, '#2b160d');
  bedGrad.addColorStop(1, '#14100d');
  ctx.fillStyle = bedGrad;
  ctx.fillRect(0, 0, 128, 128);

  // Glowing cracked coal fissures and hot ash chunks.
  for (let i = 0; i < 18; i++) {
    const angle = i * 2.39996;
    const len = 18 + (i % 5) * 8;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(255, 198, 72, 0.92)' : 'rgba(255, 102, 20, 0.85)';
    ctx.lineWidth = i % 4 === 0 ? 3.2 : 2.0;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(angle) * 5, 64 + Math.sin(angle) * 5);
    ctx.lineTo(64 + Math.cos(angle + 0.16) * (len * 0.55), 64 + Math.sin(angle + 0.16) * (len * 0.55));
    ctx.lineTo(64 + Math.cos(angle - 0.1) * len, 64 + Math.sin(angle - 0.1) * len);
    ctx.stroke();
  }
  for (let i = 0; i < 24; i++) {
    const a = i * 1.97;
    const r = 10 + (i % 7) * 6.5;
    ctx.fillStyle = i % 2 === 0 ? '#1c1512' : '#261b16';
    ctx.beginPath();
    ctx.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 4 + (i % 4) * 1.6, 0, TAU);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSparkTexture(documentRoot) {
  if (!documentRoot?.createElement) return null;
  const canvas = documentRoot.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(16, 16, 0.5, 16, 16, 14);
  grad.addColorStop(0, 'rgba(255, 255, 240, 1)');
  grad.addColorStop(0.24, 'rgba(255, 214, 110, 0.92)');
  grad.addColorStop(0.55, 'rgba(255, 128, 34, 0.22)');
  grad.addColorStop(1, 'rgba(255, 96, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeContactAoTexture(documentRoot) {
  if (!documentRoot?.createElement) return null;
  const canvas = documentRoot.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 31);
  grad.addColorStop(0, 'rgba(14, 12, 8, 0.72)');
  grad.addColorStop(0.52, 'rgba(16, 14, 10, 0.42)');
  grad.addColorStop(0.82, 'rgba(18, 16, 12, 0.12)');
  grad.addColorStop(1, 'rgba(18, 16, 12, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildBandedBarrel(barrelWoodMat, barrelLidMat, ironMat) {
  const barrel = new THREE.Group();
  barrel.name = 'BandedWoodenBarrel';
  const profile = [
    new THREE.Vector2(0.28, 0.0),
    new THREE.Vector2(0.32, 0.12),
    new THREE.Vector2(0.365, 0.39),
    new THREE.Vector2(0.33, 0.68),
    new THREE.Vector2(0.295, 0.79),
    new THREE.Vector2(0.268, 0.79),
    new THREE.Vector2(0.268, 0.735),
  ];
  const bodyGeom = new THREE.LatheGeometry(profile, 12);
  const body = new THREE.Mesh(bodyGeom, barrelWoodMat);
  body.castShadow = true;
  body.receiveShadow = true;
  barrel.add(body);

  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.268, 0.268, 0.03, 12), barrelLidMat);
  lid.position.y = 0.735;
  lid.receiveShadow = true;
  barrel.add(lid);

  for (const [hoopY, hoopRadius] of [[0.14, 0.332], [0.40, 0.368], [0.66, 0.336]]) {
    const hoop = new THREE.Mesh(new THREE.CylinderGeometry(hoopRadius, hoopRadius, 0.055, 12, 1, true), ironMat);
    hoop.position.y = hoopY;
    hoop.castShadow = true;
    barrel.add(hoop);
  }
  return barrel;
}

function buildFireParticles(sparkTex, glowTex, smokeTex) {
  const gateY = groundHeight(0, -18) + 2.68;
  const emitters = [
    { x: 4, y: 0.45, z: 0, spread: 0.34, rise: 2.9, scale: 1.0 },
    { x: 4, y: 0.52, z: 0, spread: 0.40, rise: 3.3, scale: 1.1 },
    { x: -3.25, y: gateY, z: -16.45, spread: 0.20, rise: 1.9, scale: 0.62 },
    { x: 3.25, y: gateY, z: -16.45, spread: 0.20, rise: 1.9, scale: 0.62 },
  ];

  const emberPositions = new Float32Array(EMBER_POOL_COUNT * 3);
  const emberSeeds = [];
  for (let i = 0; i < EMBER_POOL_COUNT; i++) {
    const emitter = emitters[i % emitters.length];
    emberSeeds.push({
      emitter,
      phase: (i * 0.371) % 1,
      speed: 0.38 + (i % 5) * 0.07,
      angle: i * 2.39996,
      drift: 0.14 + (i % 4) * 0.07,
    });
  }
  const emberGeom = new THREE.BufferGeometry();
  emberGeom.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
  const emberMat = new THREE.PointsMaterial({
    map: sparkTex ?? glowTex ?? null,
    color: 0xffd275,
    size: 0.095,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const embers = new THREE.Points(emberGeom, emberMat);
  embers.userData.pickable = false;
  embers.frustumCulled = false;

  const smokeGroup = new THREE.Group();
  smokeGroup.userData.pickable = false;
  const smokeItems = [];
  const smokeEmitters = [
    { x: 4, y: 1.18, z: 0, spread: 0.36, rise: 4.2, baseScale: 1.05 },
    { x: 4, y: 1.28, z: 0, spread: 0.42, rise: 4.6, baseScale: 1.22 },
    { x: -3.25, y: gateY + 0.35, z: -16.45, spread: 0.22, rise: 2.5, baseScale: 0.72 },
    { x: 3.25, y: gateY + 0.35, z: -16.45, spread: 0.22, rise: 2.5, baseScale: 0.72 },
  ];
  for (let i = 0; i < SMOKE_POOL_COUNT; i++) {
    const emitter = smokeEmitters[i % smokeEmitters.length];
    const spriteMat = new THREE.SpriteMaterial({
      map: smokeTex ?? glowTex ?? null,
      color: smokeTex ? 0xdad6ce : 0x9aa0a6,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.userData.pickable = false;
    sprite.visible = false;
    smokeGroup.add(sprite);
    smokeItems.push({
      sprite,
      mat: spriteMat,
      emitter,
      phase: (i / SMOKE_POOL_COUNT),
      speed: 0.14 + (i % 4) * 0.025,
      angle: i * 1.97,
    });
  }

  let activeSmokeCount = SMOKE_POOL_COUNT;

  return {
    embers,
    emberGeom,
    emberMat,
    emberSeeds,
    smokeGroup,
    smokeItems,
    setDensityScale(densityScale) {
      const clampedScale = clamp01(Number.isFinite(densityScale) ? densityScale : 1);
      const activeEmbers = Math.max(0, Math.round(EMBER_POOL_COUNT * clampedScale));
      emberGeom.setDrawRange(0, activeEmbers);
      activeSmokeCount = Math.max(0, Math.round(SMOKE_POOL_COUNT * clampedScale));
      for (let i = 0; i < smokeItems.length; i++) {
        if (i >= activeSmokeCount) {
          smokeItems[i].sprite.visible = false;
        }
      }
    },
    update(seconds, animate, rainWeight) {
      embers.visible = animate;
      smokeGroup.visible = animate;
      if (!animate) return;
      const damp = 1 - clamp01(rainWeight) * 0.38;
      emberMat.opacity = 0.92 * damp;
      const ePos = emberGeom.attributes.position;
      for (let i = 0; i < emberSeeds.length; i++) {
        const s = emberSeeds[i];
        const life = (seconds * s.speed + s.phase) % 1;
        const swirl = s.angle + life * 4.2 + seconds * 0.85;
        const rad = s.emitter.spread * (0.28 + life * 1.35);
        ePos.setXYZ(
          i,
          s.emitter.x + Math.cos(swirl) * rad + Math.sin(seconds * 1.3 + s.angle) * s.drift * life,
          s.emitter.y + life * s.emitter.rise,
          s.emitter.z + Math.sin(swirl) * rad + Math.cos(seconds * 1.1 + s.angle) * s.drift * life,
        );
      }
      ePos.needsUpdate = true;

      for (let i = 0; i < smokeItems.length; i++) {
        const item = smokeItems[i];
        if (i >= activeSmokeCount) {
          item.sprite.visible = false;
          continue;
        }
        const life = (seconds * item.speed + item.phase) % 1;
        const fade = Math.sin(life * Math.PI);
        const swell = item.emitter.baseScale * (0.62 + life * 1.55);
        item.sprite.visible = true;
        item.sprite.position.set(
          item.emitter.x + Math.sin(item.angle + life * 2.1) * item.emitter.spread + life * 0.68,
          item.emitter.y + life * item.emitter.rise,
          item.emitter.z + Math.cos(item.angle + life * 1.8) * item.emitter.spread - life * 0.32,
        );
        item.sprite.scale.set(swell, swell * 0.92, 1);
        item.mat.opacity = fade * (0.22 + clamp01(rainWeight) * 0.12);
      }
    },
  };
}

function buildSkyDome() {
  const uniforms = {
    uTopColor: { value: new THREE.Color(0x3b76bd) },
    uHorizonColor: { value: new THREE.Color(0xd9ecf5) },
    uSunColor: { value: new THREE.Color(0xfff4d4) },
    uSunDir: { value: new THREE.Vector3(0.58, 0.62, 0.52).normalize() },
    uCloudColor: { value: new THREE.Color(0xfdfbf4) },
    uStars: { value: 0.0 },
    uTime: { value: 0.0 },
    uOvercast: { value: 0.0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform vec3 uCloudColor;
      uniform float uStars;
      uniform float uTime;
      uniform float uOvercast;
      varying vec3 vWorldDir;
      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm(vec2 p) {
        return vnoise(p) * 0.52 + vnoise(p * 2.08) * 0.28 + vnoise(p * 4.25) * 0.14 + vnoise(p * 8.3) * 0.06;
      }
      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, 0.0, 1.0);
        vec3 sky = mix(uHorizonColor, uTopColor, pow(elev, 0.54));
        float sunCos = max(0.0, dot(dir, normalize(uSunDir)));
        float sunVis = 1.0 - clamp(uOvercast * 0.78, 0.0, 0.85);
        float daySunFade = 1.0 - smoothstep(0.25, 0.85, uStars);
        float sunDisc = smoothstep(0.9965, 0.9988, sunCos);
        float sunHalo = pow(sunCos, 9.0) * 0.42 + pow(sunCos, 48.0) * 0.38;
        sky += uSunColor * (sunDisc * 1.15 + sunHalo) * sunVis * daySunFade;
        vec3 moonDir = normalize(vec3(-uSunDir.x, max(0.35, abs(uSunDir.y) * 0.85), -uSunDir.z));
        float moonCos = max(0.0, dot(dir, moonDir));
        float moonVis = smoothstep(0.08, 0.55, uStars) * (1.0 - clamp(uOvercast * 0.82, 0.0, 0.88));
        float moonDisc = smoothstep(0.9966, 0.9985, moonCos);
        float moonMaria = fbm(dir.xy * 18.0 + vec2(dir.z * 7.5, -dir.z * 4.2));
        float moonHalo = pow(moonCos, 12.0) * 0.28 + pow(moonCos, 64.0) * 0.44;
        vec3 moonTint = mix(vec3(0.74, 0.84, 1.0), vec3(0.95, 0.97, 1.0), moonDisc);
        sky += moonTint * (moonDisc * (0.90 + 0.16 * moonMaria) + moonHalo) * moonVis;
        if (dir.y > 0.02) {
          vec2 cuv = dir.xz / (dir.y + 0.24) * 1.35 + vec2(uTime * 0.008, -uTime * 0.004);
          float c1 = fbm(cuv);
          float c2 = fbm(cuv * 1.7 + vec2(3.4, -1.8));
          float cloudEdge = mix(0.46, 0.26, clamp(uOvercast, 0.0, 1.0));
          float cloud = smoothstep(cloudEdge, 0.76, c1 * 0.72 + c2 * 0.28) * smoothstep(0.02, 0.22, dir.y);
          vec3 cloudTint = mix(uHorizonColor * 0.92, uCloudColor, smoothstep(cloudEdge - 0.02, 0.78, c1));
          sky = mix(sky, cloudTint, cloud * mix(0.78, 0.92, clamp(uOvercast, 0.0, 1.0)));
        }
        if (uStars > 0.01 && dir.y > 0.06) {
          vec2 starCell = floor(dir.xz / max(0.12, dir.y) * 95.0);
          float star = step(0.995, hash21(starCell)) * smoothstep(0.06, 0.35, dir.y);
          sky += vec3(0.88, 0.93, 1.0) * star * uStars * 0.9;
        }
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(245, 32, 20), material);
  mesh.userData.pickable = false;
  return { mesh, uniforms, material };
}

function buildWaterMaterial(isStream) {
  const uniforms = {
    uTime: { value: 0 },
    uRain: { value: 0 },
    uDeepColor: { value: new THREE.Color(isStream ? 0x1e6060 : 0x1d526a) },
    uShallowColor: { value: new THREE.Color(isStream ? 0x5ea694 : 0x488899) },
    uSunColor: { value: new THREE.Color(0xfff4d4) },
    uSunDir: { value: new THREE.Vector3(0.58, 0.62, 0.52).normalize() },
    uFogColor: { value: new THREE.Color(0xcbe0ea) },
    uFogDensity: { value: 0.0068 },
  };
  return new THREE.ShaderMaterial({
    uniforms,
    transparent: isStream,
    depthWrite: !isStream,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorld;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        ${isStream ? '' : 'wp.y += sin(wp.x * 0.25 + uTime * 1.1) * 0.05 + cos(wp.z * 0.31 - uTime * 0.9) * 0.04;'}
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uRain;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorld;
      varying vec2 vUv;
      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float rainRings(vec2 p, float time) {
        vec2 cell = floor(p * 1.15);
        vec2 local = fract(p * 1.15) - 0.5;
        float seed = hash21(cell);
        float cycle = fract(time * 0.9 + seed);
        float ringDist = abs(length(local) - cycle * 0.42);
        return (1.0 - smoothstep(0.015, 0.055, ringDist)) * (1.0 - cycle);
      }
      void main() {
        float dist = length(cameraPosition - vWorld);
        float detailFade = 1.0 - smoothstep(18.0, 95.0, dist);
        vec2 p = vWorld.xz;
        float w1 = vnoise(p * 0.38 + vec2(uTime * 0.42, -uTime * 0.28));
        float w2 = vnoise(p * 0.85 + vec2(-uTime * 0.55, uTime * 0.36));
        float w3 = sin(p.x * 0.52 + p.y * 0.23 - uTime * 1.45) * 0.5 + 0.5;
        float rainRipple = rainRings(p, uTime) * clamp(uRain, 0.0, 1.0) * detailFade;
        float shimmer = ${isStream ? 'pow(max(0.0, sin(p.x * 2.4 - uTime * 3.1) * cos(p.y * 3.2 + uTime * 2.2)), 4.0) * 0.28 * detailFade' : '0.0'};
        float ripple = (w1 * 0.5 + w2 * 0.32 + w3 * 0.18 + rainRipple * 0.45);
        vec3 water = mix(uDeepColor, uShallowColor, ${isStream ? '0.38 + 0.35 * ripple' : '0.24 + 0.32 * ripple * (0.4 + 0.6 * detailFade)'});
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec3 n = normalize(vec3((w1 - 0.5) * 0.22 * detailFade, 1.0, (w2 - 0.5) * 0.22 * detailFade));
        vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
        float spec = pow(max(0.0, dot(n, halfVec)), 54.0) * (0.65 + 0.35 * detailFade);
        float fresnel = pow(1.0 - max(0.0, dot(n, viewDir)), 3.2);
        water = mix(water, uFogColor * 1.04, fresnel * 0.48);
        water += uSunColor * (spec + shimmer * (1.0 - uRain * 0.5));
        water += vec3(0.84, 0.92, 0.96) * rainRipple * 0.22;
        ${isStream
          ? 'float edgeSoft = smoothstep(0.02, 0.18, vUv.y) * smoothstep(0.02, 0.18, 1.0 - vUv.y); float alpha = 0.84 * (0.55 + 0.45 * edgeSoft);'
          : `float shoreDist = abs(length(vWorld.xz) - 72.5);
             float foam = (1.0 - smoothstep(0.08, 1.85, shoreDist)) * (0.48 + 0.38 * w2);
             water = mix(water, vec3(0.88, 0.93, 0.92), foam * 0.76);
             float alpha = 1.0;`}
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        water = mix(water, uFogColor, clamp(fogFactor, 0.0, 1.0));
        gl_FragColor = vec4(water, alpha);
      }
    `,
  });
}

function buildFallbackGate(group, occluders, stoneMat, mossStoneMat) {
  const gateGroup = new THREE.Group();
  const z = -18;
  const base = groundHeight(0, z) - 0.35;
  const meshes = [];
  const addSolid = (geom, mat, x, y, pz, rx = 0, ry = 0, rz = 0) => {
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(x, y, pz);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    gateGroup.add(mesh);
    occluders.push(mesh);
    meshes.push(mesh);
  };
  for (const side of [-1, 1]) {
    addSolid(new THREE.BoxGeometry(2.0, 3.8, 2.4), stoneMat, side * 3.2, base + 1.9, z);
  }
  addSolid(new THREE.BoxGeometry(7.2, 1.2, 2.4), mossStoneMat, 0, base + 4.4, z);
  group.add(gateGroup);
  return { gateGroup, meshes };
}

function buildFallbackWaystation(group, occluders, stoneMat, woodMat, roofMat, bannerMat, glowTex) {
  const wsGroup = new THREE.Group();
  const meshes = [];
  const x = WAYSTATION_X;
  const z = WAYSTATION_Z;
  const base = terrainHeight(x, z);
  const addSolid = (geom, mat, px, py, pz, rx = 0, ry = 0, rz = 0) => {
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(px, py, pz);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    wsGroup.add(mesh);
    occluders.push(mesh);
    meshes.push(mesh);
  };
  addSolid(new THREE.BoxGeometry(4.4, 2.9, 3.6), stoneMat, x, base + 1.35, z);
  addSolid(new THREE.BoxGeometry(3.1, 0.22, 4.4), roofMat, x - 1.3, base + 3.55, z, 0, 0, 0.62);
  addSolid(new THREE.BoxGeometry(3.1, 0.22, 4.4), roofMat, x + 1.3, base + 3.55, z, 0, 0, -0.62);
  group.add(wsGroup);

  const front = z + 1.82;
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x4c4234, emissive: 0xffa64d, emissiveIntensity: 0.25, roughness: 0.35,
  });
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 1.24, 4, 8), bannerMat);
  banner.position.set(x - 1.15, base + 1.82, front + 0.96);
  banner.castShadow = true;
  group.add(banner);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.82, 6), woodMat);
  rod.position.set(x - 1.15, base + 2.46, front + 0.96);
  rod.rotation.z = Math.PI / 2;
  group.add(rod);

  const [lx, ly, lz] = WAYSTATION_LANTERN;
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x2b2926, roughness: 0.6, metalness: 0.65 });
  const lanternGlassMat = new THREE.MeshStandardMaterial({
    color: 0xffd27a, emissive: 0xff9a36, emissiveIntensity: 0.6, roughness: 0.25,
  });
  const lanternPivot = new THREE.Group();
  lanternPivot.name = 'WaystationLanternPivot';
  lanternPivot.position.set(lx, ly + 0.24, lz);
  lanternPivot.userData.pickable = false;
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.2), lanternGlassMat);
  glass.position.set(0, -0.24, 0);
  glass.userData.pickable = false;
  lanternPivot.add(glass);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.16, 4), ironMat);
  cap.position.set(0, -0.04, 0);
  cap.rotation.y = Math.PI / 4;
  cap.userData.pickable = false;
  lanternPivot.add(cap);
  const lanternHalo = glowTex ? new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: 0xffa64d, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false,
  })) : null;
  if (lanternHalo) {
    lanternHalo.position.set(0, -0.24, 0);
    lanternHalo.scale.set(1.9, 1.9, 1);
    lanternHalo.userData.pickable = false;
    lanternPivot.add(lanternHalo);
  }
  group.add(lanternPivot);
  return { wsGroup, meshes, windowMat, lanternGlassMat, lanternHalo, lanternPivot, banner };
}

function buildFallbackBridge(group, occluders, woodMat) {
  const bridge = new THREE.Group();
  const meshes = [];
  for (let board = 0; board < 15; board++) {
    const bz = -30.55 + board * 0.65;
    const plank = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.16, 0.59), woodMat);
    plank.position.set(0, groundHeight(0, bz) - 0.08, bz);
    plank.castShadow = true;
    plank.receiveShadow = true;
    bridge.add(plank);
    occluders.push(plank);
    meshes.push(plank);
  }
  group.add(bridge);
  return { bridge, meshes };
}

function removeFromOccluders(occluders, targets) {
  const set = new Set(targets);
  for (let i = occluders.length - 1; i >= 0; i--) {
    if (set.has(occluders[i])) occluders.splice(i, 1);
  }
}

function disposeObjectSubtree(obj) {
  obj.traverse(child => {
    if (child.geometry) child.geometry.dispose();
  });
}

/** Build the complete West Ronfaure Three.js scenery graph with 4-layer terrain splatting and Blender .glb assets. */
export function createThreeScenery(documentRoot) {
  const group = new THREE.Group();
  const occluders = [];
  const abortController = new AbortController();
  const assetBase = resolveSurviveAssetBase(documentRoot);
  const ronfaureBase = `${assetBase}/ronfaure`;
  const textures = loadPaintedTextures(documentRoot, assetBase, ronfaureBase);
  const smokeTex = makeSmokeTexture(documentRoot);
  const flameTex = makeFlameTexture(documentRoot);
  const emberBedTex = makeEmberBedTexture(documentRoot);
  const sparkTex = makeSparkTexture(documentRoot);
  const contactAoTex = makeContactAoTexture(documentRoot);
  for (const procTex of [smokeTex, flameTex, emberBedTex, sparkTex, contactAoTex]) {
    if (procTex) textures.disposables.push(procTex);
  }
  const loadedGeometries = [];
  let disposed = false;

  // 1. Sky Dome
  const sky = buildSkyDome();
  group.add(sky.mesh);

  // 2. High-res 4-layer splatted terrain using terrainHeight (keeps North Gate stream open under bridge)
  const terrainGeom = new THREE.PlaneGeometry(164, 164, 128, 128);
  terrainGeom.rotateX(-Math.PI / 2);
  const pos = terrainGeom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
  }
  terrainGeom.computeVertexNormals();
  const trees = deterministicTrees();
  const normals = terrainGeom.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const splats = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = normals.getY(i);
    const w = terrainSplatWeights(x, y, z, ny);
    const shade = treeCanopyShade(x, z, trees);
    splats[i * 4] = w.dirt;
    splats[i * 4 + 1] = w.cliff;
    splats[i * 4 + 2] = w.sand;
    splats[i * 4 + 3] = shade;

    if (textures.hasPainted) {
      // Bright neutral macro meadow variation so sRGB splat textures stay vivid and never double-darken!
      const macro = 0.5 + 0.3 * Math.sin(x * 0.08 + z * 0.06) + 0.2 * Math.cos(z * 0.13 - x * 0.07);
      colors[i * 3] = 0.90 + macro * 0.16;
      colors[i * 3 + 1] = 0.94 + macro * 0.14;
      colors[i * 3 + 2] = 0.86 + macro * 0.12;
    } else {
      const c = terrainVertexColor(x, y, z, ny, trees);
      colors[i * 3] = c[0];
      colors[i * 3 + 1] = c[1];
      colors[i * 3 + 2] = c[2];
    }
  }
  terrainGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeom.setAttribute('aSplat', new THREE.BufferAttribute(splats, 4));

  const terrainUniforms = {
    uGrassMap: { value: textures.grass ?? null },
    uDirtMap: { value: textures.dirt ?? null },
    uCliffMap: { value: textures.cliff ?? null },
    uGrassNormalMap: { value: textures.grassNormal ?? null },
    uCliffNormalMap: { value: textures.cliffNormal ?? null },
    uStoneNormalMap: { value: textures.stoneNormal ?? null },
    uTime: { value: 0.0 },
    uOvercast: { value: 0.0 },
    uWetSheen: { value: 0.0 },
    uRain: { value: 0.0 },
    uCloudPhase: { value: new THREE.Vector2(0, 0) },
  };
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    normalMap: textures.grassNormal ?? null,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.92,
    metalness: 0.0,
  });
  terrainMat.customProgramCacheKey = () => 'ronfaure-terrain-splat-v2';
  if (textures.hasPainted) {
    terrainMat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, terrainUniforms);
      shader.vertexShader = `attribute vec4 aSplat;
varying vec4 vSplat;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
${shader.vertexShader}`
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vSplat = aSplat;
           vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
           vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`,
        );
      shader.fragmentShader = `uniform sampler2D uGrassMap;
uniform sampler2D uDirtMap;
uniform sampler2D uCliffMap;
uniform sampler2D uGrassNormalMap;
uniform sampler2D uCliffNormalMap;
uniform sampler2D uStoneNormalMap;
uniform float uTime;
uniform float uOvercast;
uniform float uWetSheen;
uniform float uRain;
uniform vec2 uCloudPhase;
varying vec4 vSplat;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
float terrainHash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float terrainValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(terrainHash21(i), terrainHash21(i + vec2(1.0, 0.0)), f.x),
    mix(terrainHash21(i + vec2(0.0, 1.0)), terrainHash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float terrainMacroFbm(vec2 p) {
  return terrainValueNoise(p) * 0.56
    + terrainValueNoise(p * 2.12 + vec2(1.7, -3.2)) * 0.28
    + terrainValueNoise(p * 4.35 - vec2(2.4, 1.9)) * 0.16;
}
float terrainPuddleMask(vec2 worldXZ, vec4 splat, float wetAmount, float rainAmount) {
  float wetness = clamp(max(wetAmount, rainAmount * 0.9), 0.0, 1.0);
  if (wetness < 0.04) return 0.0;
  float flatMask = 1.0 - smoothstep(0.18, 0.55, splat.y);
  float hollow = terrainMacroFbm(worldXZ * 0.14 + vec2(4.2, -2.6));
  float roadBias = clamp(splat.x, 0.0, 1.0) * 0.12;
  float puddleEdge = mix(0.76, 0.52, wetness);
  return smoothstep(puddleEdge, puddleEdge + 0.16, hollow + roadBias) * flatMask * smoothstep(0.04, 0.55, wetness);
}
${shader.fragmentShader}`
        .replace(
          '#include <map_fragment>',
          `vec2 groundUv = vWorldPos.xz * 0.17;
           vec3 grassCol = texture2D(uGrassMap, groundUv).rgb;
           vec3 dirtCol = texture2D(uDirtMap, groundUv * 1.15).rgb;
           vec3 sandCol = dirtCol * vec3(1.18, 1.12, 0.94);
           vec3 wn = abs(normalize(vWorldNorm));
           float cliffBlend = wn.z / max(0.001, wn.x + wn.z);
           vec3 cliffX = texture2D(uCliffMap, vWorldPos.zy * 0.16).rgb;
           vec3 cliffZ = texture2D(uCliffMap, vWorldPos.xy * 0.16).rgb;
           vec3 cliffCol = mix(cliffX, cliffZ, cliffBlend);
           vec3 splatCol = mix(grassCol, dirtCol, clamp(vSplat.x, 0.0, 1.0));
           splatCol = mix(splatCol, sandCol, clamp(vSplat.z, 0.0, 1.0));
           splatCol = mix(splatCol, cliffCol, clamp(vSplat.y, 0.0, 1.0));
           float macroBreakup = terrainMacroFbm(vWorldPos.xz * 0.055);
           float meadowTone = mix(0.88, 1.11, macroBreakup);
           vec2 cloudUv = vWorldPos.xz * 0.022 + uCloudPhase;
           float cloudPatch = terrainMacroFbm(cloudUv);
           float cloudShade = smoothstep(0.42, 0.78, cloudPatch) * mix(0.22, 0.09, clamp(uOvercast, 0.0, 1.0));
           float rainPuddle = terrainPuddleMask(vWorldPos.xz, vSplat, uWetSheen, uRain);
           splatCol *= meadowTone * (1.0 - cloudShade) * (1.0 - clamp(vSplat.w, 0.0, 1.0) * 0.30);
           splatCol *= mix(1.0, 0.70, rainPuddle);
           diffuseColor.rgb *= splatCol;`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float puddleRoughMask = terrainPuddleMask(vWorldPos.xz, vSplat, uWetSheen, uRain);
           roughnessFactor = mix(roughnessFactor, 0.16, puddleRoughMask);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#if defined( USE_NORMALMAP_TANGENTSPACE )
             vec2 normGroundUv = vWorldPos.xz * 0.17;
             vec3 normGrass = texture2D(uGrassNormalMap, normGroundUv).xyz * 2.0 - 1.0;
             vec3 normTrail = mix(normGrass, vec3(0.0, 0.0, 1.0), 0.35);
             vec3 normW = abs(normalize(vWorldNorm));
             float normCliffMix = normW.z / max(0.001, normW.x + normW.z);
             vec3 normCliffX = texture2D(uCliffNormalMap, vWorldPos.zy * 0.16).xyz * 2.0 - 1.0;
             vec3 normCliffZ = texture2D(uCliffNormalMap, vWorldPos.xy * 0.16).xyz * 2.0 - 1.0;
             vec3 normStoneX = texture2D(uStoneNormalMap, vWorldPos.zy * 0.22 + vec2(0.17, 0.31)).xyz * 2.0 - 1.0;
             vec3 normStoneZ = texture2D(uStoneNormalMap, vWorldPos.xy * 0.22 + vec2(0.17, 0.31)).xyz * 2.0 - 1.0;
             vec3 normCliff = mix(mix(normCliffX, normCliffZ, normCliffMix), mix(normStoneX, normStoneZ, normCliffMix), 0.14);
             vec3 mapN = mix(normGrass, normTrail, clamp(max(vSplat.x * 0.9, vSplat.z * 0.85), 0.0, 1.0));
             mapN = mix(mapN, normCliff, clamp(vSplat.y, 0.0, 1.0));
             float puddleFlat = terrainPuddleMask(vWorldPos.xz, vSplat, uWetSheen, uRain);
             mapN.xy *= normalScale * (1.0 - puddleFlat * 0.82);
             normal = normalize(tbn * mapN);
           #endif`,
        );
    };
  }
  const terrain = new THREE.Mesh(terrainGeom, terrainMat);
  terrain.receiveShadow = true;
  group.add(terrain);
  occluders.push(terrain);

  // 3. Distant West Ronfaure Ridge Rings & Misty San d'Oria Skyline
  const horizon = createRonfaureHorizon();
  group.add(horizon.group);
  const atmosphere = createRonfaureAtmosphere();
  group.add(atmosphere.group);

  // Shared wind, foliage translucency, and cloth banner uniforms
  const foliageUniforms = {
    uTime: { value: 0.0 },
    uWind: { value: 0.35 },
    uSunDir: { value: new THREE.Vector3(0.58, 0.62, 0.52).normalize() },
    uSunColor: { value: new THREE.Color(0xfff4d4) },
    uTranslucency: { value: 1.0 },
  };
  const bannerUniforms = {
    uTime: { value: 0.0 },
    uWind: { value: 0.35 },
  };

  // Shared painted PBR materials (bound to both fallback meshes and Blender .glb exports)
  const stoneMat = new THREE.MeshStandardMaterial({
    color: textures.hasPainted ? 0xe8e5dc : 0xbcb8a4,
    map: textures.stone ?? null,
    normalMap: textures.stoneNormal ?? null,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.88,
  });
  const mossStoneMat = new THREE.MeshStandardMaterial({
    color: textures.hasPainted ? 0xd2d8c5 : 0x899076,
    map: textures.stone ?? null,
    normalMap: textures.stoneNormal ?? null,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.92,
  });
  const cliffRockMat = new THREE.MeshStandardMaterial({
    color: textures.hasPainted ? 0xe5e2d8 : 0x7b7c72,
    map: textures.cliff ?? null,
    normalMap: textures.cliffNormal ?? null,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.92,
  });
  const barkMat = new THREE.MeshStandardMaterial({
    color: textures.hasPainted ? 0xd9cbb8 : 0x8f7760,
    map: textures.bark ?? null,
    normalMap: textures.barkNormal ?? null,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.95,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: textures.hasPainted ? 0xe6d6c2 : 0xaa8660,
    map: textures.timber ?? null,
    normalMap: textures.timberNormal ?? null,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.86,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: textures.hasPainted ? 0xf2e2d8 : 0xb56c50,
    map: textures.roof ?? null,
    normalMap: textures.roofNormal ?? null,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.82,
  });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x2d2b28, roughness: 0.52, metalness: 0.72 });
  const gateBannerMat = createBannerMaterial(
    {
      color: textures.hasPainted ? 0xffffff : 0x9b3124,
      map: textures.banner ?? null,
      roughness: 0.86,
      side: THREE.DoubleSide,
    },
    bannerUniforms,
    'ronfaure-gate-banner-v1',
    false,
  );
  const waystationBannerMat = createBannerMaterial(
    {
      color: textures.hasPainted ? 0xffffff : 0x9b3124,
      map: textures.banner ?? null,
      roughness: 0.86,
      side: THREE.DoubleSide,
    },
    bannerUniforms,
    'ronfaure-waystation-banner-v1',
    true,
  );
  const pineFoliageMat = applyFoliageWindAndTranslucency(
    new THREE.MeshStandardMaterial({
      color: 0xe6f0d8,
      map: textures.foliageAtlas ?? null,
      alphaTest: textures.foliageAtlas ? 0.38 : 0,
      roughness: 0.86,
      side: THREE.DoubleSide,
    }),
    foliageUniforms,
    'ronfaure-pine-foliage-v1',
  );
  const oakFoliageMat = applyFoliageWindAndTranslucency(
    new THREE.MeshStandardMaterial({
      color: 0xecf2d8,
      map: textures.foliageAtlas ?? null,
      alphaTest: textures.foliageAtlas ? 0.38 : 0,
      roughness: 0.86,
      side: THREE.DoubleSide,
    }),
    foliageUniforms,
    'ronfaure-oak-foliage-v1',
  );
  const fallbackPineMat = applyFoliageWindAndTranslucency(
    new THREE.MeshStandardMaterial({ color: 0x3b5e32, roughness: 0.88, flatShading: true }),
    foliageUniforms,
    'ronfaure-fallback-pine-v1',
  );
  const fallbackOakMat = applyFoliageWindAndTranslucency(
    new THREE.MeshStandardMaterial({ color: 0x567536, roughness: 0.88, flatShading: true }),
    foliageUniforms,
    'ronfaure-fallback-oak-v1',
  );

  // 4. Instanced Ronfaure Pines & Oaks (fallback meshes stay active until Blender .glb foliage cards finish loading)
  const pines = trees.filter(t => !t.broadleaf);
  const oaks = trees.filter(t => t.broadleaf);
  const dummy = new THREE.Object3D();

  const fbPineTrunkGeom = new THREE.CylinderGeometry(0.14, 0.34, 1, 7);
  fbPineTrunkGeom.translate(0, 0.5, 0);
  const fbPineTrunks = new THREE.InstancedMesh(fbPineTrunkGeom, barkMat, Math.max(1, pines.length));
  fbPineTrunks.castShadow = true;
  fbPineTrunks.receiveShadow = true;
  const fbPineTierGeom = new THREE.ConeGeometry(1, 1, 10);
  const fbPineTiers = new THREE.InstancedMesh(fbPineTierGeom, fallbackPineMat, Math.max(1, pines.length * 3));
  fbPineTiers.castShadow = true;

  pines.forEach((tree, i) => {
    const y = terrainHeight(tree.x, tree.z) - 0.15;
    dummy.position.set(tree.x, y, tree.z);
    dummy.rotation.set(0, tree.angle, 0);
    dummy.scale.set(1, tree.height * 0.88, 1);
    dummy.updateMatrix();
    fbPineTrunks.setMatrixAt(i, dummy.matrix);
    for (let tier = 0; tier < 3; tier++) {
      const f = tier / 2;
      const r = (2.3 - f * 0.9) * (tree.height / 7.5);
      const h = (2.2 - f * 0.3) * (tree.height / 7.5);
      dummy.position.set(tree.x, y + tree.height * (0.4 + f * 0.42), tree.z);
      dummy.scale.set(r, h, r);
      dummy.updateMatrix();
      fbPineTiers.setMatrixAt(i * 3 + tier, dummy.matrix);
    }
  });
  fbPineTrunks.instanceMatrix.needsUpdate = true;
  fbPineTiers.instanceMatrix.needsUpdate = true;
  group.add(fbPineTrunks, fbPineTiers);
  occluders.push(fbPineTrunks);

  const fbOakTrunkGeom = new THREE.CylinderGeometry(0.22, 0.46, 1, 7);
  fbOakTrunkGeom.translate(0, 0.5, 0);
  const fbOakTrunks = new THREE.InstancedMesh(fbOakTrunkGeom, barkMat, Math.max(1, oaks.length));
  fbOakTrunks.castShadow = true;
  fbOakTrunks.receiveShadow = true;
  const fbOakCanopyGeom = new THREE.DodecahedronGeometry(1, 1);
  const fbOakCanopies = new THREE.InstancedMesh(fbOakCanopyGeom, fallbackOakMat, Math.max(1, oaks.length));
  fbOakCanopies.castShadow = true;

  oaks.forEach((tree, i) => {
    const y = terrainHeight(tree.x, tree.z) - 0.15;
    dummy.position.set(tree.x, y, tree.z);
    dummy.rotation.set(0, tree.angle, 0);
    dummy.scale.set(1, tree.height * 0.55, 1);
    dummy.updateMatrix();
    fbOakTrunks.setMatrixAt(i, dummy.matrix);
    dummy.position.set(tree.x, y + tree.height * 0.72, tree.z);
    dummy.scale.setScalar(tree.height * 0.32);
    dummy.updateMatrix();
    fbOakCanopies.setMatrixAt(i, dummy.matrix);
  });
  fbOakTrunks.instanceMatrix.needsUpdate = true;
  fbOakCanopies.instanceMatrix.needsUpdate = true;
  group.add(fbOakTrunks, fbOakCanopies);
  occluders.push(fbOakTrunks);

  // 5. Dense Instanced Swaying Woodland Ferns, Wildflowers, Grass Tufts & Ground Clutter
  const grassUniforms = { uTime: { value: 0 }, uWind: { value: 0.35 } };
  const tuftGeom = new THREE.PlaneGeometry(1.08, 0.96, 1, 2);
  tuftGeom.translate(0, 0.44, 0);
  // Upward-blended normals keep crossed foliage cards softly lit like the terrain beneath them.
  const tuftNorm = tuftGeom.attributes.normal;
  for (let i = 0; i < tuftNorm.count; i++) {
    tuftNorm.setXYZ(i, 0, 0.92, 0.39);
  }
  tuftNorm.needsUpdate = true;

  const tuftMat = new THREE.MeshStandardMaterial({
    color: textures.floraAlpha ? 0xeaf2c8 : 0x8ea852,
    map: textures.floraAlpha ?? null,
    alphaTest: textures.floraAlpha ? 0.36 : 0,
    roughness: 0.88,
    side: THREE.DoubleSide,
  });
  tuftMat.customProgramCacheKey = () => 'ronfaure-grass-tuft-v2';
  tuftMat.onBeforeCompile = shader => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.uniforms.uWind = grassUniforms.uWind;
    shader.vertexShader = `uniform float uTime;
uniform float uWind;
varying float vTuftHeight;
${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       vTuftHeight = clamp(position.y / 0.92, 0.0, 1.0);
       float sway = smoothstep(0.08, 0.90, position.y);
       #ifdef USE_INSTANCING
         float phase = instanceMatrix[3].x * 0.45 + instanceMatrix[3].z * 0.35;
       #else
         float phase = 0.0;
       #endif
       float windScale = max(0.35, uWind);
       transformed.x += sin(uTime * 1.85 + phase) * 0.085 * windScale * sway;
       transformed.z += cos(uTime * 1.35 + phase) * 0.055 * windScale * sway;`,
    );
    shader.fragmentShader = `varying float vTuftHeight;\n${shader.fragmentShader}`.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
       float rootAo = mix(0.82, 1.14, smoothstep(0.0, 0.58, vTuftHeight));
       diffuseColor.rgb *= rootAo;`,
    );
  };

  const tuftPositions = [];
  const pushTuft = (x, z, angle, scale, tilt = 0) => {
    if (Math.hypot(x, z) > 66 || trailDistance(x, z) < 1.8) return;
    if (Math.abs(z - streamCenter(x)) < 3.2 && Math.abs(x) < 14) return;
    if (Math.hypot(x - WAYSTATION_X, z - WAYSTATION_Z) < 4.2) return;
    if (Math.hypot(x - 4, z) < 2.2) return;
    tuftPositions.push([x, terrainHeight(x, z), z, angle, scale, tilt]);
  };

  // Band 1: Dense lush grass, ferns & shrubs across the two flanking camp hills (x = +-8, z = -13) and their crests.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 165; i++) {
      const a = i * 2.39996 + (side > 0 ? 0.7 : 0);
      const frac = Math.sqrt((i + 0.5) / 165);
      const hx = side * (8.0 + Math.cos(a) * 6.4 * frac);
      const hz = -13.0 + Math.sin(a) * 8.6 * frac;
      const crestBoost = Math.exp(-((Math.abs(hx) - 8) ** 2 / 14 + (hz + 13) ** 2 / 28));
      const baseScale = 0.78 + crestBoost * 0.62 + (i % 5) * 0.11;
      const clumpCount = crestBoost > 0.35 ? 2 : 1;
      for (let k = 0; k < clumpCount; k++) {
        const ka = a + k * 2.2;
        const kr = k === 0 ? 0 : 0.42 + (i % 3) * 0.14;
        pushTuft(hx + Math.cos(ka) * kr, hz + Math.sin(ka) * kr, ka, baseScale * (k === 0 ? 1 : 0.86), ((i + k) % 5 - 2) * 0.055);
      }
    }
  }

  // Band 2: Organic road-border tufts framing the North Gate road and camp clearing perimeter.
  for (let i = 0; i < 140; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = 4.5 - (i / 140) * 44.0;
    const x = side * (2.25 + ((i * 37) % 100) / 100 * 2.6);
    const scale = 0.64 + (i % 5) * 0.14;
    pushTuft(x, z, i * 1.73, scale, ((i % 3) - 1) * 0.06);
  }

  // Band 3: Broad woodland & meadow clumps across West Ronfaure.
  for (let i = 0; i < 580; i++) {
    const a = i * 2.39996;
    const r = 4.2 + Math.sqrt(i) * 2.52;
    const cx = Math.cos(a) * r;
    const cz = Math.sin(a) * r;
    if (r > 66 || trailDistance(cx, cz) < 2.25) continue;
    if (Math.abs(cz - streamCenter(cx)) < 3.4 && Math.abs(cx) < 14) continue;
    const clumpSize = 2 + (i % 2);
    for (let k = 0; k < clumpSize; k++) {
      const ka = a + k * 2.1;
      const kr = k === 0 ? 0 : 0.36 + k * 0.28;
      pushTuft(cx + Math.cos(ka) * kr, cz + Math.sin(ka) * kr, ka, 0.58 + ((i + k * 3) % 5) * 0.15, ((i + k) % 3 - 1) * 0.05);
    }
  }

  const grassTufts = new THREE.InstancedMesh(tuftGeom, tuftMat, Math.max(1, tuftPositions.length * 2));
  tuftPositions.forEach(([x, y, z, a, s, tilt], i) => {
    for (let cross = 0; cross < 2; cross++) {
      dummy.position.set(x, y - 0.07, z);
      dummy.rotation.set(tilt * (cross === 0 ? 1 : -0.7), a + cross * (Math.PI / 2) + 0.18, tilt * 0.6);
      dummy.scale.set(s, s * (cross === 0 ? 1.0 : 0.92), s);
      dummy.updateMatrix();
      grassTufts.setMatrixAt(i * 2 + cross, dummy.matrix);
    }
  });
  grassTufts.instanceMatrix.needsUpdate = true;
  grassTufts.userData.pickable = false;
  group.add(grassTufts);

  // Scattered mossy pebbles, fallen roots/logs, and low rock outcrops clustered along hill bases and road borders.
  const pebbleSpots = [];
  for (let i = 0; i < 42; i++) {
    const onRoadEdge = i < 22;
    const side = i % 2 === 0 ? -1 : 1;
    let cx;
    let cz;
    if (onRoadEdge) {
      cz = -5.8 - (i / 22) * 32.0;
      cx = side * (2.6 + ((i * 37) % 100) / 100 * 2.4);
    } else {
      const a = i * 2.39996;
      cx = side * (7.2 + Math.cos(a) * 5.2);
      cz = -12.5 + Math.sin(a) * 7.2;
    }
    if (Math.abs(cz - streamCenter(cx)) < 2.8 && Math.abs(cx) < 14) continue;
    const clusterCount = 2 + (i % 2);
    for (let k = 0; k < clusterCount; k++) {
      const ka = i * 1.7 + k * 2.15;
      const kr = k === 0 ? 0 : 0.24 + k * 0.16;
      pebbleSpots.push([cx + Math.cos(ka) * kr, cz + Math.sin(ka) * kr, 0.07 + ((i + k) % 4) * 0.025, ka]);
    }
  }
  const pebbleGeom = new THREE.DodecahedronGeometry(1, 0);
  const pebbleInst = new THREE.InstancedMesh(pebbleGeom, mossStoneMat, Math.max(1, pebbleSpots.length));
  pebbleInst.name = 'MossyPebbles';
  pebbleInst.receiveShadow = true;
  pebbleInst.userData.pickable = false;
  pebbleSpots.forEach(([px, pz, s, a], idx) => {
    dummy.position.set(px, terrainHeight(px, pz) + s * 0.22, pz);
    dummy.rotation.set(0.2, a, 0.15);
    dummy.scale.set(s * 1.35, s * 0.56, s * 1.08);
    dummy.updateMatrix();
    pebbleInst.setMatrixAt(idx, dummy.matrix);
  });
  pebbleInst.instanceMatrix.needsUpdate = true;
  group.add(pebbleInst);

  const fallenLogSpots = [];
  for (let i = 0; i < 24; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const fx = i < 12 ? side * (5.2 + (i % 4) * 2.4) : Math.cos(i * 2.39996) * (16 + (i % 5) * 6.5);
    const fz = i < 12 ? -6.5 - (i % 6) * 2.9 : Math.sin(i * 2.39996) * (16 + (i % 5) * 6.5);
    if (trailDistance(fx, fz) < 2.8 || (Math.abs(fz - streamCenter(fx)) < 3.4 && Math.abs(fx) < 14)) continue;
    fallenLogSpots.push([fx, fz, 0.8 + (i % 4) * 0.22, i * 0.93]);
  }
  const fallenLogGeom = new THREE.CylinderGeometry(0.09, 0.14, 1.85, 6);
  fallenLogGeom.rotateZ(Math.PI / 2);
  const fallenLogInst = new THREE.InstancedMesh(fallenLogGeom, barkMat, Math.max(1, fallenLogSpots.length));
  fallenLogInst.name = 'FallenMossyLogs';
  fallenLogInst.castShadow = true;
  fallenLogInst.receiveShadow = true;
  fallenLogInst.userData.pickable = false;
  fallenLogSpots.forEach(([fx, fz, s, a], idx) => {
    dummy.position.set(fx, terrainHeight(fx, fz) + 0.08 * s, fz);
    dummy.rotation.set(0.06, a, 0.08);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    fallenLogInst.setMatrixAt(idx, dummy.matrix);
  });
  fallenLogInst.instanceMatrix.needsUpdate = true;
  group.add(fallenLogInst);

  const outcropSpots = [];
  for (let i = 0; i < 32; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const a = i * 2.39996;
    const ox = side * (6.2 + Math.abs(Math.cos(a)) * 6.5);
    const oz = -8.5 - (i % 8) * 2.3 + Math.sin(a) * 1.8;
    if (trailDistance(ox, oz) < 3.2 || (Math.abs(oz - streamCenter(ox)) < 3.5 && Math.abs(ox) < 14)) continue;
    outcropSpots.push([ox, oz, 0.48 + (i % 5) * 0.14, a]);
  }
  const outcropGeom = new THREE.DodecahedronGeometry(1, 0);
  const outcropInst = new THREE.InstancedMesh(outcropGeom, mossStoneMat, Math.max(1, outcropSpots.length));
  outcropInst.name = 'HillsideRockOutcrops';
  outcropInst.castShadow = true;
  outcropInst.receiveShadow = true;
  outcropInst.userData.pickable = false;
  outcropSpots.forEach(([ox, oz, s, a], idx) => {
    dummy.position.set(ox, terrainHeight(ox, oz) + s * 0.14, oz);
    dummy.rotation.set(0.12, a, -0.08);
    dummy.scale.set(s * 1.45, s * 0.54, s * 1.12);
    dummy.updateMatrix();
    outcropInst.setMatrixAt(idx, dummy.matrix);
  });
  outcropInst.instanceMatrix.needsUpdate = true;
  group.add(outcropInst);

  // 6. Fallback Hero Structures (replaced asynchronously by Blender .glb models)
  const fallbackGate = buildFallbackGate(group, occluders, stoneMat, mossStoneMat);
  const waystation = buildFallbackWaystation(group, occluders, stoneMat, woodMat, roofMat, waystationBannerMat, textures.glow);
  const fallbackBridge = buildFallbackBridge(group, occluders, woodMat);

  // North Gate Wrought-Iron Brazier Sculpted Flame Cards
  const brazierFlames = [];
  const brazierFlameMat = new THREE.MeshBasicMaterial({
    map: flameTex ?? textures.glow ?? null,
    color: 0xffa642,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const brazierFlameGeom = new THREE.PlaneGeometry(0.62, 0.92);
  brazierFlameGeom.translate(0, 0.42, 0);
  const gateBrazierY = groundHeight(0, -18) + 2.32;
  for (const side of [-1, 1]) {
    const holder = new THREE.Group();
    holder.position.set(side * 3.25, gateBrazierY, -16.45);
    holder.userData.pickable = false;
    for (let card = 0; card < 2; card++) {
      const flameCard = new THREE.Mesh(brazierFlameGeom, brazierFlameMat);
      flameCard.rotation.y = card * (Math.PI / 2) + 0.35;
      flameCard.userData.pickable = false;
      holder.add(flameCard);
    }
    group.add(holder);
    brazierFlames.push(holder);
  }

  // 7. Animated Shimmering Ocean & North Gate Creek
  const oceanMat = buildWaterMaterial(false);
  const ocean = new THREE.Mesh(new THREE.CircleGeometry(215, 72), oceanMat);
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.y = -0.66;
  ocean.userData.pickable = false;
  group.add(ocean);

  const streamMat = buildWaterMaterial(true);
  const streamGeom = new THREE.PlaneGeometry(28, 5.4, 28, 6);
  streamGeom.rotateX(-Math.PI / 2);
  const sp = streamGeom.attributes.position;
  for (let i = 0; i < sp.count; i++) {
    const sx = sp.getX(i);
    sp.setZ(i, sp.getZ(i) + streamCenter(sx));
  }
  const stream = new THREE.Mesh(streamGeom, streamMat);
  stream.position.y = -0.33;
  stream.userData.pickable = false;
  group.add(stream);

  // 8. Campfire Pit (Cracked Ember Bed, Charred Logs, Layered Flame Cards), Workbench, Banded Barrels, Props & Contact AO
  const contactAoGroup = new THREE.Group();
  contactAoGroup.name = 'GroundedContactAO';
  contactAoGroup.userData.pickable = false;
  const contactAoGeom = new THREE.CircleGeometry(1, 18);
  contactAoGeom.rotateX(-Math.PI / 2);
  const contactAoMat = new THREE.MeshBasicMaterial({
    map: contactAoTex ?? null,
    color: contactAoTex ? 0xffffff : 0x100d09,
    transparent: true,
    opacity: contactAoTex ? 0.82 : 0.34,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  const addContactAoDisc = (ax, az, radiusX, radiusZ = radiusX, useGround = true) => {
    const disc = new THREE.Mesh(contactAoGeom, contactAoMat);
    const ay = useGround ? groundHeight(ax, az) : terrainHeight(ax, az);
    disc.position.set(ax, ay + 0.025, az);
    disc.scale.set(radiusX, 1, radiusZ);
    disc.userData.pickable = false;
    contactAoGroup.add(disc);
    return disc;
  };
  group.add(contactAoGroup);

  const fallbackCampfireGroup = new THREE.Group();
  fallbackCampfireGroup.name = 'FallbackCampfireRing';
  const emberBedMat = new THREE.MeshStandardMaterial({
    color: 0x3b2416,
    map: emberBedTex ?? null,
    emissive: 0xff5a14,
    emissiveMap: emberBedTex ?? null,
    emissiveIntensity: 1.75,
    roughness: 0.94,
  });
  const campfireEmberBed = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.94, 0.11, 18), emberBedMat);
  campfireEmberBed.name = 'CampfireEmberBed';
  campfireEmberBed.position.set(4, 0.045, 0);
  campfireEmberBed.receiveShadow = true;
  fallbackCampfireGroup.add(campfireEmberBed);
  addContactAoDisc(4, 0, 1.65, 1.65);

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22 + (i % 3) * 0.045, 0), cliffRockMat);
    stone.position.set(4 + Math.cos(a) * 0.92, 0.11, Math.sin(a) * 0.92);
    stone.rotation.set(0.2 * (i % 2), a, 0.15);
    stone.scale.set(1.08, 0.64, 0.96);
    stone.castShadow = true;
    stone.receiveShadow = true;
    fallbackCampfireGroup.add(stone);
  }
  const charredLogMat = new THREE.MeshStandardMaterial({
    color: 0x38281e,
    map: textures.bark ?? null,
    normalMap: textures.barkNormal ?? null,
    emissive: 0x4a1604,
    emissiveIntensity: 0.52,
    roughness: 0.96,
  });
  for (const [angY, tiltZ, offsetY] of [[0.45, 0.14, 0.18], [-0.62, -0.12, 0.21], [1.48, 0.16, 0.23], [-1.35, -0.15, 0.17]]) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.11, 1.24, 7), charredLogMat);
    log.position.set(4 + Math.cos(angY) * 0.06, offsetY, Math.sin(angY) * 0.06);
    log.rotation.set(Math.PI / 2 + tiltZ, 0, angY);
    log.castShadow = true;
    log.receiveShadow = true;
    fallbackCampfireGroup.add(log);
  }
  group.add(fallbackCampfireGroup);

  // Layered sculpted campfire flame cards (outer tongues + bright inner core tongues).
  const campfireFlames = [];
  const outerFlameGeom = new THREE.PlaneGeometry(0.96, 1.38);
  outerFlameGeom.translate(0, 0.64, 0);
  const innerFlameGeom = new THREE.PlaneGeometry(0.56, 0.88);
  innerFlameGeom.translate(0, 0.42, 0);
  const outerFlameMat = new THREE.MeshBasicMaterial({
    map: flameTex ?? textures.glow ?? null,
    color: 0xff922e,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const innerFlameMat = new THREE.MeshBasicMaterial({
    map: flameTex ?? textures.glow ?? null,
    color: 0xffe48c,
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (let i = 0; i < 4; i++) {
    const card = new THREE.Mesh(outerFlameGeom, outerFlameMat);
    card.name = `CampfireFlameOuter_${i}`;
    card.position.set(4, 0.14, 0);
    card.rotation.y = (i / 4) * Math.PI + 0.18;
    card.userData.pickable = false;
    card.userData.flamePhase = i * 1.65;
    card.userData.baseScaleY = 0.92 + (i % 2) * 0.14;
    group.add(card);
    campfireFlames.push(card);
  }
  for (let i = 0; i < 2; i++) {
    const card = new THREE.Mesh(innerFlameGeom, innerFlameMat);
    card.name = `CampfireFlameCore_${i}`;
    card.position.set(4, 0.16, 0);
    card.rotation.y = i * (Math.PI / 2) + 0.52;
    card.userData.pickable = false;
    card.userData.flamePhase = 3.1 + i * 2.1;
    card.userData.baseScaleY = 0.96 + i * 0.1;
    group.add(card);
    campfireFlames.push(card);
  }

  const fireParticles = buildFireParticles(sparkTex, textures.glow, smokeTex);
  group.add(fireParticles.embers, fireParticles.smokeGroup);

  const wbY = groundHeight(-5, 3);
  const fallbackWorkbenchGroup = new THREE.Group();
  fallbackWorkbenchGroup.name = 'FallbackCampWorkbench';
  const bench = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.2, 1.05), woodMat);
  bench.position.set(-5, wbY + 0.95, 3);
  bench.castShadow = true;
  bench.receiveShadow = true;
  fallbackWorkbenchGroup.add(bench);
  addContactAoDisc(-5, 3, 1.55, 1.05);
  for (const sx of [-0.82, 0.82]) {
    for (const sz of [-0.36, 0.36]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.92, 6), barkMat);
      leg.position.set(-5 + sx, wbY + 0.45, 3 + sz);
      leg.castShadow = true;
      fallbackWorkbenchGroup.add(leg);
    }
  }
  group.add(fallbackWorkbenchGroup);

  // Banded wooden barrels (fallback procedural meshes replaced asynchronously by supply-barrel.glb).
  const barrelWoodMat = new THREE.MeshStandardMaterial({
    color: textures.hasPainted ? 0xb99672 : 0x7d5d3f,
    map: textures.timber ?? null,
    normalMap: textures.timberNormal ?? null,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.9,
  });
  const barrelLidMat = new THREE.MeshStandardMaterial({
    color: textures.hasPainted ? 0x9c7b5a : 0x624830,
    map: textures.timber ?? null,
    roughness: 0.94,
  });
  const barrelPlacements = [[-4.45, 3.95], [2.62, -2.55], [-14.5, 69.8]];
  const campBarrels = [];
  for (const [bx, bz] of barrelPlacements) {
    const by = groundHeight(bx, bz);
    const barrel = buildBandedBarrel(barrelWoodMat, barrelLidMat, ironMat);
    barrel.position.set(bx, by, bz);
    group.add(barrel);
    campBarrels.push(barrel);
    addContactAoDisc(bx, bz, 0.66, 0.66);
  }

  // Companion camp supply crate beside the workbench and stacked firewood pile beside the campfire.
  const crateX = -3.45;
  const crateZ = 3.55;
  const crateY = groundHeight(crateX, crateZ);
  const crateGroup = new THREE.Group();
  crateGroup.name = 'CampSupplyCrate';
  crateGroup.position.set(crateX, crateY + 0.34, crateZ);
  crateGroup.rotation.y = 0.24;
  const crateBody = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.68, 0.74), barrelWoodMat);
  crateBody.castShadow = true;
  crateBody.receiveShadow = true;
  crateGroup.add(crateBody);
  const crateBrace = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.11, 0.08), woodMat);
  crateBrace.position.set(0, 0, 0.35);
  crateBrace.rotation.z = 0.68;
  crateBrace.castShadow = true;
  crateGroup.add(crateBrace);
  group.add(crateGroup);
  addContactAoDisc(crateX, crateZ, 0.76, 0.76);

  const woodpileX = 5.35;
  const woodpileZ = 1.25;
  const woodpileY = groundHeight(woodpileX, woodpileZ);
  const woodpileGroup = new THREE.Group();
  woodpileGroup.name = 'CampFirewoodStack';
  woodpileGroup.position.set(woodpileX, woodpileY, woodpileZ);
  woodpileGroup.rotation.y = -0.45;
  for (const [lx, ly] of [[-0.2, 0.09], [0, 0.09], [0.2, 0.09], [-0.1, 0.25], [0.1, 0.25]]) {
    const splitLog = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.92, 6), barkMat);
    splitLog.position.set(lx, ly, 0);
    splitLog.rotation.x = Math.PI / 2;
    splitLog.castShadow = true;
    splitLog.receiveShadow = true;
    woodpileGroup.add(splitLog);
  }
  group.add(woodpileGroup);
  addContactAoDisc(woodpileX, woodpileZ, 0.78, 0.85);

  // Grounded contact AO beneath North Gate piers, Waystation footprint, and ruined pillars.
  addContactAoDisc(-3.2, -18, 2.35, 2.55);
  addContactAoDisc(3.2, -18, 2.35, 2.55);
  addContactAoDisc(WAYSTATION_X, WAYSTATION_Z, 3.65, 3.35, false);
  for (const [px, pz] of [[-6.8, -11.5], [7.2, -12.8], [-7.5, -24.5], [24.5, -14.0], [28.0, -18.5]]) {
    addContactAoDisc(px, pz, 1.55, 1.55, false);
  }
  for (const landmark of LANDMARKS.slice(1)) {
    const sx = landmark.x + 2.7;
    const sz = landmark.z + 1.6;
    const sy = groundHeight(sx, sz);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 1.85, 6), barkMat);
    post.position.set(sx, sy + 0.9, sz);
    post.castShadow = true;
    group.add(post);
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.36, 0.12), woodMat);
    board.position.set(sx, sy + 1.66, sz);
    board.castShadow = true;
    group.add(board);
  }

  // Quarry rocks & mossy hillside boulders (kept strictly clear of trails and North Gate road)
  const rockPlacements = [];
  for (let i = 0; i < 48; i++) {
    const a = i * 2.39996;
    const r = i < 32 ? 2.5 + Math.sqrt(i) * 1.9 : 14 + (i % 6) * 9;
    const rx = i < 32 ? 31 + Math.cos(a) * r : Math.cos(a) * r;
    const rz = i < 32 ? -15 + Math.sin(a) * r : Math.sin(a) * r;
    if (trailDistance(rx, rz) < 5.5) continue;
    if (Math.abs(rx) < 6 && rz > -42 && rz < 6) continue;
    if (Math.hypot(rx - WAYSTATION_X, rz - WAYSTATION_Z) < 6) continue;
    rockPlacements.push([rx, rz, 0.75 + (i * 7 % 11) * 0.22, a]);
  }
  const fbRockGeom = new THREE.DodecahedronGeometry(1, 0);
  const fbRocks = new THREE.InstancedMesh(fbRockGeom, cliffRockMat, Math.max(1, rockPlacements.length));
  fbRocks.castShadow = true;
  fbRocks.receiveShadow = true;
  rockPlacements.forEach(([rx, rz, s, a], idx) => {
    dummy.position.set(rx, terrainHeight(rx, rz) + s * 0.25, rz);
    dummy.rotation.set(0, a, 0);
    dummy.scale.set(s * 1.15, s * 0.78, s * 0.95);
    dummy.updateMatrix();
    fbRocks.setMatrixAt(idx, dummy.matrix);
  });
  fbRocks.instanceMatrix.needsUpdate = true;
  group.add(fbRocks);
  occluders.push(fbRocks);

  // Instanced grounded contact AO discs beneath every hillside/quarry boulder.
  const boulderAoInst = new THREE.InstancedMesh(contactAoGeom, contactAoMat, Math.max(1, rockPlacements.length));
  boulderAoInst.name = 'BoulderContactAO';
  boulderAoInst.userData.pickable = false;
  rockPlacements.forEach(([rx, rz, s, a], idx) => {
    dummy.position.set(rx, terrainHeight(rx, rz) + 0.03, rz);
    dummy.rotation.set(0, a, 0);
    dummy.scale.set(s * 1.48, 1, s * 1.32);
    dummy.updateMatrix();
    boulderAoInst.setMatrixAt(idx, dummy.matrix);
  });
  boulderAoInst.instanceMatrix.needsUpdate = true;
  contactAoGroup.add(boulderAoInst);

  // Boat shore pier & Fishing bank dock (fallback meshes replaced by Blender boat-pier.glb & fishing-dock.glb)
  const fallbackPierGroup = new THREE.Group();
  const pier = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.2, 12.2), woodMat);
  pier.position.set(0, 0.72, 74);
  pier.castShadow = true;
  pier.receiveShadow = true;
  fallbackPierGroup.add(pier);
  group.add(fallbackPierGroup);
  occluders.push(pier);

  const fallbackDockGroup = new THREE.Group();
  const dock = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.16, 6.8), woodMat);
  dock.position.set(-13, 0.42, 74);
  dock.castShadow = true;
  dock.receiveShadow = true;
  fallbackDockGroup.add(dock);
  for (const side of [-1, 1]) {
    for (const pz of [71, 74, 77]) {
      const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 1.45, 6), barkMat);
      piling.position.set(-13 + side * 1.08, 0.05, pz);
      piling.castShadow = true;
      fallbackDockGroup.add(piling);
    }
  }
  group.add(fallbackDockGroup);
  occluders.push(dock);

  // Coastal Fishing Bank driftwood, cove boulders, swaying shoreline cattails/reeds, and harbor lantern halos
  const driftwoodY = terrainHeight(-16.2, 68.8);
  const driftLog = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 2.8, 8), barkMat);
  driftLog.position.set(-16.2, driftwoodY + 0.18, 68.8);
  driftLog.rotation.set(0.08, 0.35, Math.PI / 2);
  driftLog.castShadow = true;
  driftLog.receiveShadow = true;
  group.add(driftLog);
  const driftBranch = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.12, 1.05, 6), barkMat);
  driftBranch.position.set(-16.6, driftwoodY + 0.44, 68.4);
  driftBranch.rotation.set(-0.4, 0.5, 0.8);
  driftBranch.castShadow = true;
  group.add(driftBranch);

  const applyReedSway = (mat, cacheKey) => {
    mat.customProgramCacheKey = () => cacheKey;
    mat.onBeforeCompile = shader => {
      shader.uniforms.uTime = grassUniforms.uTime;
      shader.vertexShader = `uniform float uTime;\n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float sway = smoothstep(0.15, 1.25, position.y);
         #ifdef USE_INSTANCING
           float phase = instanceMatrix[3].x * 0.4 + instanceMatrix[3].z * 0.3;
         #else
           float phase = 0.0;
         #endif
         transformed.x += sin(uTime * 1.65 + phase) * 0.09 * sway;
         transformed.z += cos(uTime * 1.25 + phase) * 0.06 * sway;`,
      );
    };
    return mat;
  };
  const reedMat = applyReedSway(new THREE.MeshStandardMaterial({ color: 0x5c7232, roughness: 0.9 }), 'ronfaure-reed-v1');
  const cattailMat = applyReedSway(new THREE.MeshStandardMaterial({ color: 0x563922, roughness: 0.92 }), 'ronfaure-cattail-v1');
  const reedClusterSpots = [
    [-16.0, 69.8], [-15.6, 70.8], [-15.8, 71.6], [-10.2, 70.2], [-10.0, 71.2], [-9.8, 69.4],
    [-3.4, 68.8], [3.4, 69.2], [-3.8, 71.2], [3.9, 71.4],
  ];
  const reedStemGeom = new THREE.CylinderGeometry(0.014, 0.024, 1.25, 5);
  reedStemGeom.translate(0, 0.625, 0);
  const cattailGeom = new THREE.CylinderGeometry(0.036, 0.036, 0.24, 6);
  cattailGeom.translate(0, 1.15, 0);
  const reedInst = new THREE.InstancedMesh(reedStemGeom, reedMat, reedClusterSpots.length * 7);
  const catInst = new THREE.InstancedMesh(cattailGeom, cattailMat, reedClusterSpots.length * 4);
  let rIdx = 0;
  let cIdx = 0;
  reedClusterSpots.forEach(([rx, rz], ci) => {
    const ry = terrainHeight(rx, rz);
    for (let s = 0; s < 7; s++) {
      const a = s * 2.39996 + ci;
      const sx = rx + Math.cos(a) * 0.42;
      const sz = rz + Math.sin(a) * 0.42;
      const sh = 0.82 + (s % 3) * 0.22;
      dummy.position.set(sx, ry - 0.08, sz);
      dummy.rotation.set(Math.sin(a) * 0.14, a, Math.cos(a) * 0.14);
      dummy.scale.set(1, sh, 1);
      dummy.updateMatrix();
      reedInst.setMatrixAt(rIdx++, dummy.matrix);
      if (s < 4) catInst.setMatrixAt(cIdx++, dummy.matrix);
    }
  });
  reedInst.instanceMatrix.needsUpdate = true;
  catInst.instanceMatrix.needsUpdate = true;
  reedInst.userData.pickable = false;
  catInst.userData.pickable = false;
  group.add(reedInst, catInst);

  // Coastal harbor lantern bulbs, pendulum pivots & bloom halos on Boat Shore pier & Fishing Bank dock
  const harborLanternGlassMat = new THREE.MeshStandardMaterial({
    color: 0xffd27a, emissive: 0xff9a36, emissiveIntensity: 0.5, roughness: 0.25,
  });
  const harborLanternHalos = [];
  const hangingLanternPivots = [waystation.lanternPivot];
  for (const [lx, ly, lz] of [[-0.72, 2.98, 79.6], [-12.58, 2.48, 77.1]]) {
    const pivot = new THREE.Group();
    pivot.name = 'HarborLanternPivot';
    pivot.position.set(lx, ly + 0.24, lz);
    pivot.userData.pickable = false;
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 0.18), harborLanternGlassMat);
    bulb.position.set(0, -0.24, 0);
    bulb.userData.pickable = false;
    pivot.add(bulb);
    if (textures.glow) {
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: textures.glow, color: 0xffa84d, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      halo.position.set(0, -0.24, 0);
      halo.scale.set(2.1, 2.1, 1);
      halo.userData.pickable = false;
      pivot.add(halo);
      harborLanternHalos.push(halo);
    }
    group.add(pivot);
    hangingLanternPivots.push(pivot);
  }

  const aoMaterialCache = new Map();
  const resolveAoMaterial = (baseMat, geometry) => {
    if (!baseMat || !geometry?.attributes?.color) return baseMat;
    let aoMat = aoMaterialCache.get(baseMat);
    if (!aoMat) {
      aoMat = baseMat.clone();
      aoMat.vertexColors = true;
      aoMaterialCache.set(baseMat, aoMat);
    }
    return aoMat;
  };

  // 9. Async Abortable Blender .glb Asset Loader (swaps in real branching foliage cards, carved ruins & camp props)
  if (documentRoot?.defaultView && typeof fetch === 'function') {
    const gltfLoader = new GLTFLoader();
    const materialMap = {
      mat_bark: barkMat,
      mat_pine_foliage: pineFoliageMat,
      mat_oak_foliage: oakFoliageMat,
      mat_stone: stoneMat,
      mat_moss_stone: mossStoneMat,
      mat_timber: woodMat,
      mat_roof: roofMat,
      mat_iron: ironMat,
      mat_banner: gateBannerMat,
      mat_window: waystation.windowMat,
      mat_cliff: cliffRockMat,
      mat_barrel_wood: barrelWoodMat,
      mat_barrel_lid: barrelLidMat,
      mat_charred_log: charredLogMat,
      mat_ember_bed: emberBedMat,
      mat_gold: new THREE.MeshStandardMaterial({ color: 0xc8b27c, roughness: 0.88 }),
      mat_sail: new THREE.MeshStandardMaterial({ color: 0xe8dec6, roughness: 0.9, side: THREE.DoubleSide }),
    };

    const bindSharedMaterials = root => {
      root.traverse(child => {
        if (!child.isMesh) return;
        const name = child.material?.name;
        const shared = materialMap[name];
        if (shared) {
          child.material?.dispose?.();
          child.material = resolveAoMaterial(shared, child.geometry);
        }
        child.castShadow = true;
        child.receiveShadow = true;
        if (child.geometry) loadedGeometries.push(child.geometry);
      });
    };

    const loadGlb = (filename, onLoaded) => {
      fetch(`${ronfaureBase}/${filename}`, { signal: abortController.signal })
        .then(res => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then(buf => {
          if (disposed) return;
          gltfLoader.parse(buf, '', gltf => {
            if (disposed) {
              disposeObjectSubtree(gltf.scene);
              return;
            }
            bindSharedMaterials(gltf.scene);
            onLoaded(gltf.scene);
          }, () => { /* Keep fallback mesh active. */ });
        })
        .catch(() => { /* Aborted or unavailable; fallback geometry remains active. */ });
    };

    // Instanced Blender West Ronfaure Pines
    loadGlb('ronfaure-pine.glb', sceneObj => {
      const trunkMesh = sceneObj.getObjectByName('PineTrunk');
      const foliageMesh = sceneObj.getObjectByName('PineFoliage');
      if (!trunkMesh?.geometry || !foliageMesh?.geometry) return;
      const instTrunks = new THREE.InstancedMesh(trunkMesh.geometry, barkMat, Math.max(1, pines.length));
      const instFoliage = new THREE.InstancedMesh(foliageMesh.geometry, pineFoliageMat, Math.max(1, pines.length));
      instTrunks.castShadow = true;
      instTrunks.receiveShadow = true;
      instFoliage.castShadow = true;
      instFoliage.receiveShadow = true;
      pines.forEach((tree, i) => {
        const y = terrainHeight(tree.x, tree.z) - 0.1;
        const sc = tree.height / 8.0;
        dummy.position.set(tree.x, y, tree.z);
        dummy.rotation.set(0, tree.angle, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        instTrunks.setMatrixAt(i, dummy.matrix);
        instFoliage.setMatrixAt(i, dummy.matrix);
      });
      instTrunks.instanceMatrix.needsUpdate = true;
      instFoliage.instanceMatrix.needsUpdate = true;
      group.add(instTrunks, instFoliage);
      removeFromOccluders(occluders, [fbPineTrunks]);
      occluders.push(instTrunks);
      group.remove(fbPineTrunks, fbPineTiers);
      fbPineTrunkGeom.dispose();
      fbPineTierGeom.dispose();
    });

    // Instanced Blender West Ronfaure Oaks
    loadGlb('ronfaure-oak.glb', sceneObj => {
      const trunkMesh = sceneObj.getObjectByName('OakTrunk');
      const foliageMesh = sceneObj.getObjectByName('OakFoliage');
      if (!trunkMesh?.geometry || !foliageMesh?.geometry) return;
      const instTrunks = new THREE.InstancedMesh(trunkMesh.geometry, barkMat, Math.max(1, oaks.length));
      const instFoliage = new THREE.InstancedMesh(foliageMesh.geometry, oakFoliageMat, Math.max(1, oaks.length));
      instTrunks.castShadow = true;
      instTrunks.receiveShadow = true;
      instFoliage.castShadow = true;
      instFoliage.receiveShadow = true;
      oaks.forEach((tree, i) => {
        const y = terrainHeight(tree.x, tree.z) - 0.1;
        const sc = tree.height / 7.5;
        dummy.position.set(tree.x, y, tree.z);
        dummy.rotation.set(0, tree.angle, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        instTrunks.setMatrixAt(i, dummy.matrix);
        instFoliage.setMatrixAt(i, dummy.matrix);
      });
      instTrunks.instanceMatrix.needsUpdate = true;
      instFoliage.instanceMatrix.needsUpdate = true;
      group.add(instTrunks, instFoliage);
      removeFromOccluders(occluders, [fbOakTrunks]);
      occluders.push(instTrunks);
      group.remove(fbOakTrunks, fbOakCanopies);
      fbOakTrunkGeom.dispose();
      fbOakCanopyGeom.dispose();
    });

    // Hero San d'Orian North Gate Archway
    loadGlb('north-gate.glb', sceneObj => {
      sceneObj.position.set(0, groundHeight(0, -18) - 0.15, -18);
      group.add(sceneObj);
      removeFromOccluders(occluders, fallbackGate.meshes);
      sceneObj.traverse(c => { if (c.isMesh && c.name !== 'NorthGateBanners') occluders.push(c); });
      group.remove(fallbackGate.gateGroup);
      disposeObjectSubtree(fallbackGate.gateGroup);
    });

    // Hero San d'Orian Waystation Outpost
    loadGlb('waystation.glb', sceneObj => {
      sceneObj.position.set(WAYSTATION_X, terrainHeight(WAYSTATION_X, WAYSTATION_Z) - 0.12, WAYSTATION_Z);
      group.add(sceneObj);
      removeFromOccluders(occluders, waystation.meshes);
      sceneObj.traverse(c => { if (c.isMesh) occluders.push(c); });
      group.remove(waystation.wsGroup);
      disposeObjectSubtree(waystation.wsGroup);
    });

    // Hero Arched Stone & Timber Creek Bridge
    loadGlb('creek-bridge.glb', sceneObj => {
      sceneObj.position.set(0, 0.02, -26);
      group.add(sceneObj);
      removeFromOccluders(occluders, fallbackBridge.meshes);
      sceneObj.traverse(c => { if (c.isMesh) occluders.push(c); });
      group.remove(fallbackBridge.bridge);
      disposeObjectSubtree(fallbackBridge.bridge);
    });

    // Instanced Sculpted Mossy Limestone Boulders (including Fishing Bank cove rocks)
    loadGlb('mossy-boulder.glb', sceneObj => {
      const boulderMesh = sceneObj.getObjectByName('MossyBoulder');
      if (!boulderMesh?.geometry) return;
      const coveRocks = [
        [-17.6, 69.5, 1.15, 0.6], [-16.8, 71.0, 0.82, 1.9],
        [-8.8, 70.2, 1.05, 0.2], [-7.8, 71.2, 0.72, 1.5],
        [-4.2, 69.6, 0.88, 2.2], [4.6, 69.8, 0.95, 0.8],
      ];
      const allRocks = rockPlacements.concat(coveRocks);
      const instRockMat = resolveAoMaterial(cliffRockMat, boulderMesh.geometry);
      const instRocks = new THREE.InstancedMesh(boulderMesh.geometry, instRockMat, Math.max(1, allRocks.length));
      instRocks.castShadow = true;
      instRocks.receiveShadow = true;
      allRocks.forEach(([rx, rz, s, a], idx) => {
        dummy.position.set(rx, terrainHeight(rx, rz) - 0.08, rz);
        dummy.rotation.set(0, a, 0);
        dummy.scale.set(s, s * 0.82, s);
        dummy.updateMatrix();
        instRocks.setMatrixAt(idx, dummy.matrix);
      });
      instRocks.instanceMatrix.needsUpdate = true;
      group.add(instRocks);
      removeFromOccluders(occluders, [fbRocks]);
      occluders.push(instRocks);
      group.remove(fbRocks);
      fbRockGeom.dispose();
    });

    // Boat Shore Timber Pier (.glb)
    loadGlb('boat-pier.glb', sceneObj => {
      sceneObj.position.set(0, 0, 74);
      group.add(sceneObj);
      removeFromOccluders(occluders, [pier]);
      sceneObj.traverse(c => { if (c.isMesh) occluders.push(c); });
      group.remove(fallbackPierGroup);
      disposeObjectSubtree(fallbackPierGroup);
    });

    // Fishing Bank Timber Dock (.glb)
    loadGlb('fishing-dock.glb', sceneObj => {
      sceneObj.position.set(-13, 0, 74);
      group.add(sceneObj);
      removeFromOccluders(occluders, [dock]);
      sceneObj.traverse(c => { if (c.isMesh) occluders.push(c); });
      group.remove(fallbackDockGroup);
      disposeObjectSubtree(fallbackDockGroup);
    });

    // Moored Coastal Fishing Skiff floating in water beside Boat Shore Pier (.glb)
    const boatHullMat = woodMat.clone();
    boatHullMat.side = THREE.DoubleSide;
    loadGlb('fishing-boat.glb', sceneObj => {
      sceneObj.position.set(3.8, -0.58, 78.6);
      sceneObj.rotation.y = 0.28;
      sceneObj.traverse(c => {
        if (c.isMesh && c.material === woodMat) c.material = boatHullMat;
      });
      group.add(sceneObj);
    });

    // Ancient San d'Orian Ruined Pillars flanking the road & Stone Ridge
    loadGlb('ruined-pillar.glb', sceneObj => {
      const placements = [
        [-6.8, -11.5, 0.4, 0.95],
        [7.2, -12.8, 1.8, 1.05],
        [-7.5, -24.5, 2.5, 0.88],
        [24.5, -14.0, 0.9, 1.15],
        [28.0, -18.5, 3.1, 1.0],
      ];
      for (const [px, pz, rotY, sc] of placements) {
        const clone = sceneObj.clone(true);
        clone.position.set(px, terrainHeight(px, pz) - 0.55, pz);
        clone.rotation.y = rotY;
        clone.scale.setScalar(sc);
        group.add(clone);
        clone.traverse(c => { if (c.isMesh) occluders.push(c); });
      }
    });

    // Sculpted Blender Oak Stave Supply Barrels (replaces procedural fallback barrels)
    loadGlb('supply-barrel.glb', sceneObj => {
      for (const fbBarrel of campBarrels) {
        group.remove(fbBarrel);
        disposeObjectSubtree(fbBarrel);
      }
      campBarrels.length = 0;
      for (const [bx, bz] of barrelPlacements) {
        const clone = sceneObj.clone(true);
        clone.name = 'BandedWoodenBarrel';
        clone.position.set(bx, groundHeight(bx, bz), bz);
        group.add(clone);
        campBarrels.push(clone);
      }
    });

    // Sculpted Blender Mossy Hearth Campfire Ring (keeps animated flame tongues, sparks, smoke & light above)
    loadGlb('campfire-ring.glb', sceneObj => {
      sceneObj.name = 'BlenderCampfireRing';
      sceneObj.position.set(4, 0, 0);
      group.add(sceneObj);
      group.remove(fallbackCampfireGroup);
      disposeObjectSubtree(fallbackCampfireGroup);
    });

    // Sculpted Blender Camp Supplies: Workbench, Expedition Crate & Stacked Firewood Pile
    loadGlb('camp-supplies.glb', sceneObj => {
      const benchObj = sceneObj.getObjectByName('CampWorkbench');
      if (benchObj) {
        const placedBench = benchObj.clone(true);
        placedBench.position.set(-5, wbY, 3);
        group.add(placedBench);
        group.remove(fallbackWorkbenchGroup);
        disposeObjectSubtree(fallbackWorkbenchGroup);
      }
      const crateObj = sceneObj.getObjectByName('CampSupplyCrate');
      if (crateObj) {
        const placedCrate = crateObj.clone(true);
        placedCrate.position.set(crateX, crateY, crateZ);
        placedCrate.rotation.y = 0.24;
        group.add(placedCrate);
        group.remove(crateGroup);
        disposeObjectSubtree(crateGroup);
      }
      const woodObj = sceneObj.getObjectByName('CampFirewoodStack');
      if (woodObj) {
        const placedWood = woodObj.clone(true);
        placedWood.position.set(woodpileX, woodpileY, woodpileZ);
        placedWood.rotation.y = -0.45;
        group.add(placedWood);
        group.remove(woodpileGroup);
        disposeObjectSubtree(woodpileGroup);
      }
    });
  }

  const wetRoughnessTargets = [
    { mat: terrainMat, dry: 0.92, delta: 0.24 },
    { mat: stoneMat, dry: 0.88, delta: 0.34 },
    { mat: mossStoneMat, dry: 0.92, delta: 0.30 },
    { mat: cliffRockMat, dry: 0.92, delta: 0.32 },
    { mat: woodMat, dry: 0.86, delta: 0.30 },
    { mat: roofMat, dry: 0.82, delta: 0.28 },
  ];

  const maxGrassPairs = tuftPositions.length;
  const maxPebbleCount = pebbleSpots.length;
  const maxFallenLogCount = fallenLogSpots.length;
  const maxOutcropCount = outcropSpots.length;
  let activeDensityScale = 1.0;

  return {
    group,
    occluders,
    waystationBanner: waystation.banner,
    horizon,
    atmosphere,
    foliageUniforms,
    bannerUniforms,
    terrainUniforms,
    terrainMaterial: terrainMat,
    foliageMaterials: {
      pine: pineFoliageMat,
      oak: oakFoliageMat,
      fallbackPine: fallbackPineMat,
      fallbackOak: fallbackOakMat,
    },
    bannerMaterials: {
      northGate: gateBannerMat,
      waystation: waystationBannerMat,
    },
    grassTufts,
    clutterPools: {
      pebbles: pebbleInst,
      fallenLogs: fallenLogInst,
      outcrops: outcropInst,
    },
    campfireFlames,
    campfireEmberBed,
    campBarrels,
    contactAoGroup,
    sunbeamPool: atmosphere.sunbeamPool,
    fireflyPool: atmosphere.fireflyPool,
    hangingLanterns: hangingLanternPivots,
    cloudShadowOffset: atmosphere.cloudShadowOffset,
    skyUniforms: sky.uniforms,
    skyMaterial: sky.material,
    oceanUniforms: oceanMat.uniforms,
    streamUniforms: streamMat.uniforms,
    emberPool: { count: EMBER_POOL_COUNT, object: fireParticles.embers },
    smokePool: { count: SMOKE_POOL_COUNT, object: fireParticles.smokeGroup },
    glowTexture: textures.glow,
    setQuality(nextPreset) {
      if (disposed) return;
      const rawDensity = nextPreset?.densityScale;
      activeDensityScale = clamp01(Number.isFinite(rawDensity) ? rawDensity : 1.0);
      if (maxGrassPairs > 0) {
        const activePairs = Math.max(1, Math.round(maxGrassPairs * activeDensityScale));
        grassTufts.count = activePairs * 2;
      }
      if (maxPebbleCount > 0) {
        pebbleInst.count = Math.max(1, Math.round(maxPebbleCount * activeDensityScale));
      }
      if (maxFallenLogCount > 0) {
        fallenLogInst.count = Math.max(1, Math.round(maxFallenLogCount * activeDensityScale));
      }
      if (maxOutcropCount > 0) {
        outcropInst.count = Math.max(1, Math.round(maxOutcropCount * activeDensityScale));
      }
      fireParticles.setDensityScale(activeDensityScale);
      const fireflyGeom = atmosphere.fireflyPool.object.geometry;
      if (fireflyGeom?.setDrawRange) {
        fireflyGeom.setDrawRange(0, Math.max(0, Math.round(atmosphere.fireflyPool.count * activeDensityScale)));
      }
      const sunbeamChildren = atmosphere.sunbeamPool.object.children;
      const activeSunbeams = Math.max(0, Math.round(sunbeamChildren.length * activeDensityScale));
      for (let i = 0; i < sunbeamChildren.length; i++) {
        sunbeamChildren[i].visible = i < activeSunbeams;
      }
    },
    getDensityScale() {
      return activeDensityScale;
    },
    update(timeSeconds, preset, animate, weatherState = null) {
      const t = animate ? timeSeconds : 0;
      const rainWeight = clamp01(weatherState?.weights?.rain ?? 0);
      const overcast = clamp01(weatherState?.overcast ?? 0);
      const wetSheen = clamp01(weatherState?.wetSheen ?? 0);
      const windStrength = animate ? computeWindStrength(rainWeight, overcast) : 0;

      sky.uniforms.uTime.value = t;
      sky.uniforms.uOvercast.value = overcast;
      sky.uniforms.uTopColor.value.setHex(preset.skyTop);
      sky.uniforms.uHorizonColor.value.setHex(preset.skyHorizon);
      sky.uniforms.uSunColor.value.setHex(preset.sunColor);
      sky.uniforms.uSunDir.value.set(...preset.sunDir).normalize();
      sky.uniforms.uCloudColor.value.setHex(preset.cloudColor);
      sky.uniforms.uStars.value = preset.stars;

      horizon.update(preset);
      atmosphere.update(timeSeconds, preset, animate, weatherState);

      foliageUniforms.uTime.value = t;
      foliageUniforms.uWind.value = windStrength;
      foliageUniforms.uSunColor.value.setHex(preset.sunColor);
      foliageUniforms.uSunDir.value.set(...preset.sunDir).normalize();
      foliageUniforms.uTranslucency.value = (1 - overcast * 0.65) * (1 - clamp01(preset.stars) * 0.72);

      bannerUniforms.uTime.value = t;
      bannerUniforms.uWind.value = windStrength;

      terrainUniforms.uTime.value = t;
      terrainUniforms.uOvercast.value = overcast;
      terrainUniforms.uWetSheen.value = wetSheen;
      terrainUniforms.uRain.value = rainWeight;
      terrainUniforms.uCloudPhase.value.set(atmosphere.cloudShadowOffset.x, atmosphere.cloudShadowOffset.y);

      grassUniforms.uTime.value = t;
      grassUniforms.uWind.value = windStrength;
      oceanMat.uniforms.uTime.value = t;
      oceanMat.uniforms.uRain.value = rainWeight;
      oceanMat.uniforms.uSunColor.value.setHex(preset.sunColor);
      oceanMat.uniforms.uSunDir.value.set(...preset.sunDir).normalize();
      oceanMat.uniforms.uFogColor.value.setHex(preset.fogColor);
      oceanMat.uniforms.uFogDensity.value = preset.fogDensity;

      streamMat.uniforms.uTime.value = t;
      streamMat.uniforms.uRain.value = rainWeight;
      streamMat.uniforms.uSunColor.value.setHex(preset.sunColor);
      streamMat.uniforms.uSunDir.value.set(...preset.sunDir).normalize();
      streamMat.uniforms.uFogColor.value.setHex(preset.fogColor);
      streamMat.uniforms.uFogDensity.value = preset.fogDensity;

      for (const target of wetRoughnessTargets) {
        const nextRoughness = target.dry - wetSheen * target.delta;
        target.mat.roughness = nextRoughness;
        const aoClone = aoMaterialCache.get(target.mat);
        if (aoClone) aoClone.roughness = nextRoughness;
      }

      fireParticles.update(timeSeconds, animate, rainWeight);

      waystation.windowMat.emissiveIntensity = preset.lanternIntensity > 0 ? 1.55 : 0.25;
      waystation.lanternGlassMat.emissiveIntensity = preset.lanternIntensity > 0 ? 2.2 : 0.4;
      harborLanternGlassMat.emissiveIntensity = preset.lanternIntensity > 0 ? 2.3 : 0.4;
      const lanternPulse = animate ? 0.92 + 0.08 * Math.sin(timeSeconds * 5.8) : 1;
      if (waystation.lanternHalo) {
        waystation.lanternHalo.material.opacity = preset.lanternIntensity > 0 ? 0.72 * lanternPulse : 0.08;
      }
      harborLanternHalos.forEach((halo, idx) => {
        const pulse = animate ? 0.92 + 0.08 * Math.sin(timeSeconds * 5.3 + idx * 1.4) : 1;
        halo.material.opacity = preset.lanternIntensity > 0 ? 0.76 * pulse : 0.08;
      });
      hangingLanternPivots.forEach((pivot, idx) => {
        if (!animate) {
          pivot.rotation.set(0, 0, 0);
          return;
        }
        const swayAmp = 0.055 * (1 + rainWeight * 0.9);
        pivot.rotation.z = Math.sin(timeSeconds * 1.65 + idx * 1.3) * swayAmp;
        pivot.rotation.x = Math.cos(timeSeconds * 1.25 + idx * 0.9) * swayAmp * 0.55;
      });
      waystation.banner.rotation.x = animate ? Math.sin(timeSeconds * 2.2) * 0.08 : 0;

      const flicker = animate ? 0.90 + 0.14 * Math.sin(timeSeconds * 8.5) : 1;
      const nextEmberEmissive = (1.55 + (preset.fireIntensity > 3 ? 0.55 : 0.15)) * (animate ? 0.88 + 0.18 * Math.sin(timeSeconds * 6.4) : 1);
      emberBedMat.emissiveIntensity = nextEmberEmissive;
      const aoEmberMat = aoMaterialCache.get(emberBedMat);
      if (aoEmberMat) aoEmberMat.emissiveIntensity = nextEmberEmissive;
      campfireFlames.forEach(card => {
        const phase = card.userData.flamePhase ?? 0;
        const baseY = card.userData.baseScaleY ?? 1;
        if (!animate) {
          card.scale.set(1, baseY, 1);
          card.rotation.z = 0;
          return;
        }
        const sx = 0.90 + 0.14 * Math.sin(timeSeconds * 9.8 + phase);
        const sy = baseY * (0.86 + 0.22 * Math.sin(timeSeconds * 11.4 + phase * 1.3) + 0.08 * Math.cos(timeSeconds * 17.2 + phase));
        card.scale.set(sx, sy, 1);
        card.rotation.z = Math.sin(timeSeconds * 6.2 + phase) * 0.085;
      });
      brazierFlameMat.opacity = preset.brazierIntensity > 1 ? 0.94 : 0.62;
      brazierFlames.forEach((holder, idx) => {
        const bf = animate ? 0.88 + 0.16 * Math.sin(timeSeconds * 9.2 + idx * 1.7) : 1;
        holder.scale.set(0.92 * bf, 1.05 * bf, 0.92 * bf);
        holder.rotation.z = animate ? Math.sin(timeSeconds * 6.8 + idx) * 0.07 : 0;
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abortController.abort();
      group.remove(horizon.group, atmosphere.group);
      horizon.dispose();
      atmosphere.dispose();
      const disposedGeoms = new Set();
      const disposedMats = new Set();
      group.traverse(child => {
        if (child.geometry && !disposedGeoms.has(child.geometry)) {
          disposedGeoms.add(child.geometry);
          child.geometry.dispose();
        }
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const mat of mats) {
            if (mat && !disposedMats.has(mat)) {
              disposedMats.add(mat);
              mat.dispose();
            }
          }
        }
      });
      loadedGeometries.forEach(g => {
        if (!disposedGeoms.has(g)) {
          disposedGeoms.add(g);
          g.dispose();
        }
      });
      aoMaterialCache.forEach(mat => {
        if (!disposedMats.has(mat)) {
          disposedMats.add(mat);
          mat.dispose();
        }
      });
      aoMaterialCache.clear();
      textures.disposables.forEach(tex => tex.dispose());
      occluders.length = 0;
    },
  };
}
