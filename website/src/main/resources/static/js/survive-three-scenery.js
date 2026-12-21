/** West Ronfaure / San d'Oria Three.js scenery: terrain, cliffs, pines, ruins, bridge, and water. */
import * as THREE from './vendor/three.module.min.js';
import { groundHeight, streamCenter, terrainHeight, WAYSTATION_LANTERN, WAYSTATION_X, WAYSTATION_Z } from './survive-world-art.js';
import { LANDMARKS } from './survive-world-model.js';

const TAU = Math.PI * 2;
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

function trailDistance(x, z) {
  let distance = Math.hypot(x, z) * 0.21;
  if (z < 0 && z > -41) distance = Math.min(distance, Math.abs(x));
  for (const landmark of LANDMARKS.slice(1)) {
    const length = Math.hypot(landmark.x, landmark.z);
    const along = (x * landmark.x + z * landmark.z) / length;
    if (along < 0 || along > length + 3) continue;
    const across = (x * landmark.z - z * landmark.x) / length;
    distance = Math.min(distance, Math.abs(across - 1.15 * Math.sin(along * 0.17)));
  }
  return distance;
}

/** Deterministic West Ronfaure vertex color blending olive grass, trails, sand, and steep rocky cliffs. */
export function terrainVertexColor(x, y, z, normalY, trees = []) {
  const radius = Math.hypot(x, z);
  const patch = 0.5 + 0.28 * Math.sin(x * 0.11 + z * 0.05) + 0.22 * Math.cos(z * 0.17 - x * 0.08);
  const meadow = [0.36, 0.44, 0.19];
  const sunlitGold = [0.49, 0.52, 0.24];
  const mossyShade = [0.23, 0.30, 0.14];
  const trailColor = [0.56, 0.47, 0.32];
  const sandColor = [0.68, 0.61, 0.44];
  const wetSandColor = [0.42, 0.39, 0.29];
  const cliffRock = [0.38, 0.38, 0.34];
  const cliffDark = [0.24, 0.25, 0.22];

  const color = [0, 0, 0];
  mixColor(color, meadow, sunlitGold, clamp01(patch));

  const trail = clamp01((3.2 - trailDistance(x, z)) / 2.2);
  mixColor(color, color, trailColor, trail * 0.92);

  const shore = clamp01((radius - 63 - Math.sin(x * 0.18) * 2) / 10);
  mixColor(color, color, sandColor, shore);

  const wet = smoothstep(74.5, 79.5, radius);
  mixColor(color, color, wetSandColor, wet * 0.65);

  const streamNear = clamp01((15 - Math.abs(x)) / 4) * clamp01((3.6 - Math.abs(z - streamCenter(x))) / 2.0);
  mixColor(color, color, [0.34, 0.35, 0.27], streamNear * 0.72);

  // Steep slopes become mossy limestone/shale cliffs instead of stretched grass.
  const slopeCliff = 1 - smoothstep(0.68, 0.84, normalY);
  const strata = 0.5 + 0.5 * Math.sin(y * 3.8 + x * 0.2 + z * 0.15);
  const rockTone = mixColor([0, 0, 0], cliffDark, cliffRock, strata);
  mixColor(color, color, rockTone, slopeCliff * 0.95);

  let canopyShade = 0;
  for (const tree of trees) {
    const dx = x - tree.x;
    const dz = z - tree.z;
    if (Math.abs(dx) > 6.5 || Math.abs(dz) > 6.5) continue;
    const d = Math.hypot(dx - 0.8, dz + 0.8);
    canopyShade = Math.max(canopyShade, clamp01((tree.height * 0.35 - d) / 2.2));
  }
  mixColor(color, color, mossyShade, canopyShade * 0.52);

  return color;
}

function deterministicTrees() {
  const trees = [];
  for (let index = 0; index < 152; index++) {
    const angle = index * 2.39996;
    const radius = 17 + (index * 19 % 52);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    if (trailDistance(x, z) < 4.4 || Math.hypot(x - 31, z + 14) < 12 || Math.hypot(x + 36, z - 25) < 9.5) continue;
    if (Math.abs(z - streamCenter(x)) < 4.2 && Math.abs(x) < 15) continue;
    if (Math.hypot(x - WAYSTATION_X, z - WAYSTATION_Z) < 6.5) continue;
    trees.push({ x, z, height: 6.4 + (index * 13 % 28) * 0.22, angle, broadleaf: index % 4 === 0 });
  }
  for (let index = 0; index < 32; index++) {
    const angle = index * 2.39996;
    const radius = 4 + Math.sqrt(index) * 2.1;
    const x = -24 + Math.cos(angle) * radius;
    const z = -15 + Math.sin(angle) * radius;
    if (trailDistance(x, z) > 3.4) {
      trees.push({ x, z, height: 7.4 + (index % 7) * 0.65, angle, broadleaf: index % 5 === 0 });
    }
  }
  return trees;
}

function makeCanvas(documentRoot, width, height, paintFn) {
  if (!documentRoot?.createElement) return null;
  const canvas = documentRoot.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  paintFn(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeProceduralTextures(documentRoot) {
  const disposables = [];
  const track = tex => { if (tex) disposables.push(tex); return tex; };
  const pseudo = seed => {
    const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const grass = track(makeCanvas(documentRoot, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#c8ceb4';
    ctx.fillRect(0, 0, w, h);
    // Soft broad painterly ground washes (no hard circles or dots).
    for (let i = 0; i < 36; i++) {
      const x = pseudo(i * 9.7) * w;
      const y = pseudo(i * 11.3) * h;
      const r = 34 + pseudo(i * 13.1) * 42;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, i % 2 === 0 ? 'rgba(130, 138, 102, 0.14)' : 'rgba(232, 228, 194, 0.14)');
      grad.addColorStop(1, 'rgba(200, 206, 180, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Fine multi-direction grass blade brush strokes.
    for (let i = 0; i < 2400; i++) {
      const x = pseudo(i * 1.1) * w;
      const y = pseudo(i * 2.3) * h;
      const len = 3 + pseudo(i * 3.7) * 7;
      const shade = 165 + Math.floor(pseudo(i * 5.1) * 68);
      ctx.strokeStyle = `rgba(${shade - 4}, ${shade + 8}, ${shade - 20}, 0.24)`;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (pseudo(i * 7.3) - 0.5) * 4.5, y - len);
      ctx.stroke();
    }
  }));
  if (grass) grass.repeat.set(14, 14);

  // Alpha-cutout wild grass blade cluster for instanced tufts.
  const grassTuft = track(makeCanvas(documentRoot, 128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const blades = [
      [18, 126, 8, 52, 10, '#6a8238'],
      [34, 126, 20, 34, 11, '#7c9342'],
      [50, 126, 44, 16, 12, '#8da14c'],
      [66, 126, 68, 10, 12, '#91a550'],
      [82, 126, 94, 24, 11, '#778f3e'],
      [98, 126, 112, 42, 10, '#688036'],
      [110, 126, 122, 62, 9, '#5b7330'],
    ];
    for (const [bx, by, tx, ty, bw, color] of blades) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(bx - bw / 2, by);
      ctx.quadraticCurveTo((bx + tx) / 2 - bw * 0.25, (by + ty) / 2, tx, ty);
      ctx.quadraticCurveTo((bx + tx) / 2 + bw * 0.25, (by + ty) / 2, bx + bw / 2, by);
      ctx.closePath();
      ctx.fill();
    }
  }));
  if (grassTuft) {
    grassTuft.wrapS = THREE.ClampToEdgeWrapping;
    grassTuft.wrapT = THREE.ClampToEdgeWrapping;
  }

  const stone = track(makeCanvas(documentRoot, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#4e4f45';
    ctx.fillRect(0, 0, w, h);
    const rows = 8;
    const rh = h / rows;
    for (let row = 0; row < rows; row++) {
      const cols = 4;
      const cw = w / cols;
      const offset = (row % 2) * (cw * 0.5);
      for (let col = -1; col <= cols; col++) {
        const bx = col * cw + offset;
        const by = row * rh;
        const v = 132 + Math.floor(pseudo(row * 17 + col * 31) * 46);
        const moss = pseudo(row * 43 + col * 19) > 0.72;
        ctx.fillStyle = moss ? `rgb(${v - 16}, ${v + 2}, ${v - 20})` : `rgb(${v + 4}, ${v + 2}, ${v - 8})`;
        ctx.fillRect(bx + 2, by + 2, cw - 4, rh - 4);
        ctx.strokeStyle = 'rgba(255, 250, 230, 0.16)';
        ctx.strokeRect(bx + 2.5, by + 2.5, cw - 5, rh - 5);
      }
    }
    for (let i = 0; i < 650; i++) {
      const x = pseudo(i * 4.3) * w;
      const y = pseudo(i * 8.9) * h;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(60, 74, 48, 0.18)' : 'rgba(28, 28, 24, 0.16)';
      ctx.fillRect(x, y, 2 + pseudo(i) * 4, 2 + pseudo(i * 1.9) * 3);
    }
  }));
  if (stone) stone.repeat.set(2, 2);

  const bark = track(makeCanvas(documentRoot, 128, 256, (ctx, w, h) => {
    ctx.fillStyle = '#4c3828';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 160; i++) {
      const x = pseudo(i * 3.1) * w;
      const y = pseudo(i * 5.7) * h;
      const seg = 18 + pseudo(i * 7.1) * 40;
      const bright = pseudo(i * 11.3) > 0.5;
      ctx.strokeStyle = bright ? 'rgba(116, 88, 60, 0.42)' : 'rgba(34, 24, 16, 0.48)';
      ctx.lineWidth = 1.5 + pseudo(i * 2.2) * 3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (pseudo(i) - 0.5) * 6, y + seg);
      ctx.stroke();
    }
  }));

  const wood = track(makeCanvas(documentRoot, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#6c4d32';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 120; i++) {
      const y = pseudo(i * 2.7) * h;
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(48, 32, 19, 0.35)' : 'rgba(148, 112, 74, 0.25)';
      ctx.lineWidth = 1 + pseudo(i) * 3;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(w * 0.33, y + (pseudo(i * 3) - 0.5) * 8, w * 0.66, y + (pseudo(i * 5) - 0.5) * 8, w, y);
      ctx.stroke();
    }
  }));

  const roof = track(makeCanvas(documentRoot, 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#7e3d2b';
    ctx.fillRect(0, 0, w, h);
    const rows = 10;
    const rh = h / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < 8; col++) {
        const bx = col * 32 + (row % 2) * 16;
        const by = row * rh;
        const s = 105 + Math.floor(pseudo(row * 13 + col * 29) * 42);
        ctx.fillStyle = `rgb(${s + 26}, ${Math.floor(s * 0.55)}, ${Math.floor(s * 0.38)})`;
        ctx.fillRect(bx - 16, by + 1, 30, rh - 3);
      }
      ctx.fillStyle = 'rgba(36, 14, 10, 0.35)';
      ctx.fillRect(0, row * rh, w, 2);
    }
  }));

  const glow = track(makeCanvas(documentRoot, 64, 64, (ctx, w, h) => {
    const grad = ctx.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
    grad.addColorStop(0, 'rgba(255, 255, 240, 1)');
    grad.addColorStop(0.28, 'rgba(255, 232, 175, 0.68)');
    grad.addColorStop(0.7, 'rgba(255, 195, 110, 0.14)');
    grad.addColorStop(1, 'rgba(255, 180, 90, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }));
  if (glow) {
    glow.wrapS = THREE.ClampToEdgeWrapping;
    glow.wrapT = THREE.ClampToEdgeWrapping;
  }

  return { grass, grassTuft, stone, bark, wood, roof, glow, disposables };
}

function buildSkyDome() {
  const uniforms = {
    uTopColor: { value: new THREE.Color(0x4c79b5) },
    uHorizonColor: { value: new THREE.Color(0xcde0ec) },
    uSunColor: { value: new THREE.Color(0xfff1c4) },
    uSunDir: { value: new THREE.Vector3(-0.48, 0.45, -0.75).normalize() },
    uCloudColor: { value: new THREE.Color(0xf6f3ea) },
    uStars: { value: 0.0 },
    uTime: { value: 0.0 },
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
        return vnoise(p) * 0.56 + vnoise(p * 2.13) * 0.28 + vnoise(p * 4.41) * 0.16;
      }
      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, 0.0, 1.0);
        vec3 sky = mix(uHorizonColor, uTopColor, pow(elev, 0.58));
        float sunCos = max(0.0, dot(dir, normalize(uSunDir)));
        float sunDisc = smoothstep(0.9968, 0.9988, sunCos);
        float sunHalo = pow(sunCos, 11.0) * 0.45 + pow(sunCos, 64.0) * 0.42;
        sky += uSunColor * (sunDisc * 1.15 + sunHalo);
        if (dir.y > 0.04) {
          vec2 cuv = dir.xz / (dir.y + 0.22) * 1.45 + vec2(uTime * 0.009, -uTime * 0.004);
          float cloud = smoothstep(0.49, 0.78, fbm(cuv)) * smoothstep(0.04, 0.26, dir.y);
          sky = mix(sky, uCloudColor, cloud * 0.72);
        }
        if (uStars > 0.01 && dir.y > 0.06) {
          vec2 starCell = floor(dir.xz / max(0.12, dir.y) * 95.0);
          float star = step(0.995, hash21(starCell)) * smoothstep(0.06, 0.35, dir.y);
          sky += vec3(0.86, 0.91, 1.0) * star * uStars * 0.9;
        }
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(240, 32, 20), material);
  mesh.userData.pickable = false;
  return { mesh, uniforms, material };
}

function buildWaterMaterial(isStream) {
  const uniforms = {
    uTime: { value: 0 },
    uDeepColor: { value: new THREE.Color(isStream ? 0x1e5c5c : 0x1e4d63) },
    uShallowColor: { value: new THREE.Color(isStream ? 0x5ca08e : 0x45808f) },
    uSunColor: { value: new THREE.Color(0xfff1c4) },
    uSunDir: { value: new THREE.Vector3(-0.48, 0.45, -0.75).normalize() },
    uFogColor: { value: new THREE.Color(0xc5d8e5) },
    uFogDensity: { value: 0.0085 },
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
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorld;
      varying vec2 vUv;
      void main() {
        float waveA = sin(vWorld.x * 1.65 + vWorld.z * 0.85 - uTime * 2.2);
        float waveB = sin(vWorld.z * 2.4 - vWorld.x * 1.1 + uTime * 1.7);
        float crest = smoothstep(0.62, 1.0, (waveA + waveB) * 0.5 + 0.35);
        vec3 water = mix(uDeepColor, uShallowColor, ${isStream ? '0.45 + 0.25 * waveA' : '0.32 + 0.22 * waveB'});
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec3 n = normalize(vec3(waveA * 0.14, 1.0, waveB * 0.14));
        vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
        float spec = pow(max(0.0, dot(n, halfVec)), 48.0) * 0.85;
        float fresnel = pow(1.0 - max(0.0, dot(n, viewDir)), 3.0);
        water = mix(water, uFogColor * 1.05, fresnel * 0.42);
        water += uSunColor * (spec + crest * 0.14);
        ${isStream
          ? 'float alpha = 0.82;'
          : `float foam = (1.0 - smoothstep(0.08, 1.55, abs(length(vWorld.xz) - 78.8))) * (0.45 + 0.3 * waveA);
             water = mix(water, vec3(0.86, 0.91, 0.90), foam * 0.72);
             float alpha = 1.0;`}
        float dist = length(cameraPosition - vWorld);
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        water = mix(water, uFogColor, clamp(fogFactor, 0.0, 1.0));
        gl_FragColor = vec4(water, alpha);
      }
    `,
  });
}

function buildSanDorianGate(group, occluders, stoneMat, mossStoneMat) {
  const z = -18;
  const base = groundHeight(0, z) - 0.35;
  const addSolid = (geom, mat, x, y, pz, rx = 0, ry = 0, rz = 0) => {
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(x, y, pz);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    occluders.push(mesh);
    return mesh;
  };
  for (const side of [-1, 1]) {
    const x = side * 3.18;
    addSolid(new THREE.BoxGeometry(2.38, 0.65, 3.15), mossStoneMat, x, base + 0.25, z);
    addSolid(new THREE.BoxGeometry(1.72, 3.45, 2.28), stoneMat, x, base + 2.05, z);
    addSolid(new THREE.BoxGeometry(2.05, 0.28, 2.65), stoneMat, x, base + 3.85, z);
    addSolid(new THREE.BoxGeometry(1.86, 0.18, 2.48), mossStoneMat, x, base + 4.06, z);
    // Crumbling mossy wing walls inspired by Ronfaure ruins.
    const heights = side < 0 ? [2.6, 2.5, 1.75, 1.25, 0.85] : [2.2, 1.85, 1.65, 1.0, 0.55];
    heights.forEach((h, idx) => {
      const wx = side * (4.7 + idx * 1.45);
      const wy = groundHeight(wx, z) - 0.3;
      addSolid(new THREE.BoxGeometry(1.48, h, 1.32 + (idx % 2) * 0.14), idx > 2 ? mossStoneMat : stoneMat, wx, wy + h / 2, z);
    });
  }
  // True semicircular stone arch built from interlocking beveled voussoirs + keystone.
  const archRadius = 2.85;
  const archCenterY = base + 3.42;
  const blocks = 15;
  for (let i = 0; i < blocks; i++) {
    const t = i / (blocks - 1);
    const angle = Math.PI * (0.0 + t * 1.0);
    const bx = Math.cos(angle) * archRadius;
    const by = archCenterY + Math.sin(angle) * archRadius;
    const isKey = i === Math.floor(blocks / 2);
    addSolid(
      new THREE.BoxGeometry(isKey ? 0.88 : 0.76, isKey ? 1.12 : 0.94, isKey ? 2.52 : 2.38),
      isKey ? mossStoneMat : stoneMat,
      bx, by, z, 0, 0, angle - Math.PI / 2,
    );
  }
}

function buildWaystation(group, occluders, stoneMat, woodMat, roofMat, glowTex) {
  const x = WAYSTATION_X;
  const z = WAYSTATION_Z;
  const base = terrainHeight(x, z);
  const addSolid = (geom, mat, px, py, pz, rx = 0, ry = 0, rz = 0) => {
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(px, py, pz);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    occluders.push(mesh);
    return mesh;
  };
  addSolid(new THREE.BoxGeometry(4.4, 2.9, 3.6), stoneMat, x, base + 1.25, z);
  const front = z + 1.82;
  addSolid(new THREE.BoxGeometry(1.12, 1.9, 0.14), woodMat, x, base + 0.85, front);
  addSolid(new THREE.BoxGeometry(1.65, 0.25, 0.38), stoneMat, x, base + 1.85, front + 0.08);
  addSolid(new THREE.BoxGeometry(1.8, 0.22, 0.75), stoneMat, x, base + 0.01, front + 0.4);
  for (const side of [-1, 1]) {
    addSolid(new THREE.BoxGeometry(0.42, 2.85, 0.48), stoneMat, x + side * 2.05, base + 1.25, front + 0.06);
  }
  addSolid(new THREE.BoxGeometry(4.65, 0.26, 0.46), stoneMat, x, base + 2.55, front + 0.08);

  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x3b3830, emissive: 0xffa64d, emissiveIntensity: 0.25, roughness: 0.35,
  });
  for (const side of [-1, 1]) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.74, 0.1), windowMat);
    win.position.set(x + side * 1.38, base + 1.36, front + 0.01);
    group.add(win);
    addSolid(new THREE.BoxGeometry(0.82, 0.12, 0.26), stoneMat, x + side * 1.38, base + 0.96, front + 0.08);
  }

  // Pitched San d'Orian terracotta roof.
  const roofSlope = new THREE.BoxGeometry(3.05, 0.22, 4.35);
  for (const side of [-1, 1]) {
    addSolid(roofSlope, roofMat, x + side * 1.28, base + 3.45, z, 0, 0, -side * 0.62);
  }
  addSolid(new THREE.BoxGeometry(0.28, 0.24, 4.42), woodMat, x, base + 4.38, z);

  // San d'Orian banner pennant.
  const bannerMat = new THREE.MeshStandardMaterial({ color: 0x9b3124, roughness: 0.85, side: THREE.DoubleSide });
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 1.32), bannerMat);
  banner.position.set(x - 1.34, base + 1.78, front + 0.36);
  banner.castShadow = true;
  group.add(banner);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.82, 6), woodMat);
  rod.position.set(x - 1.34, base + 2.46, front + 0.36);
  rod.rotation.z = Math.PI / 2;
  group.add(rod);

  // Lantern housing + glowing glass + soft bloom halo.
  const [lx, ly, lz] = WAYSTATION_LANTERN;
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x292722, roughness: 0.65, metalness: 0.6 });
  const lanternGlassMat = new THREE.MeshStandardMaterial({
    color: 0xffd27a, emissive: 0xff9a36, emissiveIntensity: 0.6, roughness: 0.25,
  });
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.2), lanternGlassMat);
  glass.position.set(lx, ly, lz);
  group.add(glass);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.16, 4), ironMat);
  cap.position.set(lx, ly + 0.2, lz);
  cap.rotation.y = Math.PI / 4;
  group.add(cap);
  const lanternHalo = glowTex ? new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color: 0xffa64d, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false,
  })) : null;
  if (lanternHalo) {
    lanternHalo.position.set(lx, ly, lz);
    lanternHalo.scale.set(1.9, 1.9, 1);
    lanternHalo.userData.pickable = false;
    group.add(lanternHalo);
  }
  return { windowMat, lanternGlassMat, lanternHalo, banner };
}

/** Build the complete West Ronfaure Three.js scenery graph. */
export function createThreeScenery(documentRoot) {
  const group = new THREE.Group();
  const occluders = [];
  const textures = makeProceduralTextures(documentRoot);

  // 1. Sky Dome
  const sky = buildSkyDome();
  group.add(sky.mesh);

  // 2. High-res terrain using terrainHeight (keeps North Gate stream open under bridge!)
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
  for (let i = 0; i < pos.count; i++) {
    const c = terrainVertexColor(pos.getX(i), pos.getY(i), pos.getZ(i), normals.getY(i), trees);
    colors[i * 3] = c[0];
    colors[i * 3 + 1] = c[1];
    colors[i * 3 + 2] = c[2];
  }
  terrainGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: textures.grass ?? null,
    roughness: 0.94,
    metalness: 0.0,
  });
  const terrain = new THREE.Mesh(terrainGeom, terrainMat);
  terrain.receiveShadow = true;
  group.add(terrain);
  occluders.push(terrain);

  // 3. Distant West Ronfaure mountain & ridge ring.
  const ridgeGeom = new THREE.CylinderGeometry(168, 178, 42, 72, 4, true);
  const rPos = ridgeGeom.attributes.position;
  for (let i = 0; i < rPos.count; i++) {
    const y = rPos.getY(i);
    if (y > -10) {
      const a = Math.atan2(rPos.getZ(i), rPos.getX(i));
      const peak = 11 * Math.sin(a * 5 + 0.4) + 7 * Math.cos(a * 9 - 0.8) + 4 * Math.sin(a * 17);
      rPos.setY(i, y + peak * clamp01((y + 21) / 36));
    }
  }
  ridgeGeom.computeVertexNormals();
  const ridgeMat = new THREE.MeshStandardMaterial({
    color: 0x455846, roughness: 0.98, metalness: 0.0, side: THREE.BackSide,
  });
  const ridges = new THREE.Mesh(ridgeGeom, ridgeMat);
  ridges.position.y = 8;
  group.add(ridges);

  // Shared materials
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xbcb8a4, map: textures.stone ?? null, roughness: 0.9 });
  const mossStoneMat = new THREE.MeshStandardMaterial({ color: 0x899076, map: textures.stone ?? null, roughness: 0.94 });
  const barkMat = new THREE.MeshStandardMaterial({ color: 0x998068, map: textures.bark ?? null, roughness: 0.96 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xaa8660, map: textures.wood ?? null, roughness: 0.88 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xb56c50, map: textures.roof ?? null, roughness: 0.82 });
  const pineMat = new THREE.MeshStandardMaterial({ color: 0x32522d, roughness: 0.88, flatShading: true });
  const pineTopMat = new THREE.MeshStandardMaterial({ color: 0x436636, roughness: 0.86, flatShading: true });
  const oakMat = new THREE.MeshStandardMaterial({ color: 0x516e32, roughness: 0.88, flatShading: true });

  // 4. Instanced Towering Ronfaure Pines & Broadleaf Oaks
  const pines = trees.filter(t => !t.broadleaf);
  const oaks = trees.filter(t => t.broadleaf);
  const dummy = new THREE.Object3D();

  const pineTrunkGeom = new THREE.CylinderGeometry(0.14, 0.34, 1, 7);
  pineTrunkGeom.translate(0, 0.5, 0);
  const pineTrunks = new THREE.InstancedMesh(pineTrunkGeom, barkMat, Math.max(1, pines.length));
  pineTrunks.castShadow = true;
  pineTrunks.receiveShadow = true;

  const pineTierGeom = new THREE.ConeGeometry(1, 1, 14, 2);
  const ptPos = pineTierGeom.attributes.position;
  for (let i = 0; i < ptPos.count; i++) {
    const py = ptPos.getY(i);
    if (py < 0.1) {
      const px = ptPos.getX(i);
      const pz = ptPos.getZ(i);
      const r = Math.hypot(px, pz);
      if (r > 0.1) {
        const ang = Math.atan2(pz, px);
        const lobe = 0.78 + 0.28 * Math.abs(Math.sin(ang * 3.5));
        const droop = py < -0.4 ? -0.14 * Math.abs(Math.sin(ang * 3.5)) : -0.05 * Math.cos(ang * 7);
        ptPos.setXYZ(i, px * lobe, py + droop, pz * lobe);
      }
    }
  }
  pineTierGeom.computeVertexNormals();
  const pineTiers = new THREE.InstancedMesh(pineTierGeom, pineMat, Math.max(1, pines.length * 4));
  pineTiers.castShadow = true;
  pineTiers.receiveShadow = true;

  const pineCrownGeom = new THREE.ConeGeometry(0.75, 1.15, 7);
  const pineCrowns = new THREE.InstancedMesh(pineCrownGeom, pineTopMat, Math.max(1, pines.length));
  pineCrowns.castShadow = true;

  pines.forEach((tree, i) => {
    const y = terrainHeight(tree.x, tree.z) - 0.15;
    dummy.position.set(tree.x, y, tree.z);
    dummy.rotation.set(0, tree.angle, 0);
    dummy.scale.set(1, tree.height * 0.88, 1);
    dummy.updateMatrix();
    pineTrunks.setMatrixAt(i, dummy.matrix);
    for (let tier = 0; tier < 4; tier++) {
      const f = tier / 3;
      const r = (2.45 - f * 1.15) * (tree.height / 7.5);
      const h = (2.35 - f * 0.45) * (tree.height / 7.5);
      dummy.position.set(tree.x, y + tree.height * (0.36 + f * 0.47), tree.z);
      dummy.rotation.set(0, tree.angle + tier * 0.7, 0);
      dummy.scale.set(r, h, r);
      dummy.updateMatrix();
      pineTiers.setMatrixAt(i * 4 + tier, dummy.matrix);
    }
    dummy.position.set(tree.x, y + tree.height * 0.96, tree.z);
    dummy.scale.set(tree.height * 0.16, tree.height * 0.24, tree.height * 0.16);
    dummy.updateMatrix();
    pineCrowns.setMatrixAt(i, dummy.matrix);
  });
  pineTrunks.instanceMatrix.needsUpdate = true;
  pineTiers.instanceMatrix.needsUpdate = true;
  pineCrowns.instanceMatrix.needsUpdate = true;
  group.add(pineTrunks, pineTiers, pineCrowns);

  const oakTrunkGeom = new THREE.CylinderGeometry(0.22, 0.46, 1, 7);
  oakTrunkGeom.translate(0, 0.5, 0);
  const oakTrunks = new THREE.InstancedMesh(oakTrunkGeom, barkMat, Math.max(1, oaks.length));
  oakTrunks.castShadow = true;
  oakTrunks.receiveShadow = true;
  const oakCanopyGeom = new THREE.DodecahedronGeometry(1, 1);
  const oakCanopies = new THREE.InstancedMesh(oakCanopyGeom, oakMat, Math.max(1, oaks.length * 3));
  oakCanopies.castShadow = true;
  oakCanopies.receiveShadow = true;

  oaks.forEach((tree, i) => {
    const y = terrainHeight(tree.x, tree.z) - 0.15;
    dummy.position.set(tree.x, y, tree.z);
    dummy.rotation.set(0, tree.angle, 0);
    dummy.scale.set(1, tree.height * 0.56, 1);
    dummy.updateMatrix();
    oakTrunks.setMatrixAt(i, dummy.matrix);
    const offsets = [[0, 0.72, 0, 2.3], [1.1, 0.62, 0.55, 1.55], [-1.0, 0.65, -0.45, 1.65]];
    offsets.forEach(([ox, oy, oz, sr], j) => {
      const s = sr * (tree.height / 7.5);
      dummy.position.set(tree.x + ox, y + tree.height * oy, tree.z + oz);
      dummy.rotation.set(0, tree.angle + j * 1.1, 0);
      dummy.scale.set(s * 1.05, s * 0.72, s);
      dummy.updateMatrix();
      oakCanopies.setMatrixAt(i * 3 + j, dummy.matrix);
    });
  });
  oakTrunks.instanceMatrix.needsUpdate = true;
  oakCanopies.instanceMatrix.needsUpdate = true;
  group.add(oakTrunks, oakCanopies);

  // 5. Instanced swaying wild grass tufts (wind uniform frozen under reduced motion)
  const grassUniforms = { uTime: { value: 0 } };
  const tuftGeom = new THREE.PlaneGeometry(0.46, 0.42, 1, 2);
  tuftGeom.translate(0, 0.21, 0);
  const tuftMat = new THREE.MeshStandardMaterial({
    color: 0xb8c896,
    map: textures.grassTuft ?? null,
    alphaTest: textures.grassTuft ? 0.35 : 0,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  tuftMat.onBeforeCompile = shader => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.vertexShader = `uniform float uTime;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       float sway = smoothstep(0.05, 0.42, position.y);
       #ifdef USE_INSTANCING
         float phase = instanceMatrix[3].x * 0.45 + instanceMatrix[3].z * 0.35;
       #else
         float phase = 0.0;
       #endif
       transformed.x += sin(uTime * 1.9 + phase) * 0.09 * sway;
       transformed.z += cos(uTime * 1.4 + phase) * 0.05 * sway;`,
    );
  };
  const tuftPositions = [];
  for (let i = 0; i < 1100; i++) {
    const a = i * 2.39996;
    const r = 3.5 + Math.sqrt(i) * 1.95;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    if (r > 70 || trailDistance(x, z) < 2.2) continue;
    if (Math.abs(z - streamCenter(x)) < 3.4 && Math.abs(x) < 14) continue;
    tuftPositions.push([x, terrainHeight(x, z), z, a, 0.72 + (i % 5) * 0.14]);
  }
  const grassTufts = new THREE.InstancedMesh(tuftGeom, tuftMat, Math.max(1, tuftPositions.length * 2));
  tuftPositions.forEach(([x, y, z, a, s], i) => {
    for (let cross = 0; cross < 2; cross++) {
      dummy.position.set(x, y - 0.03, z);
      dummy.rotation.set(0, a + cross * (Math.PI / 2), 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      grassTufts.setMatrixAt(i * 2 + cross, dummy.matrix);
    }
  });
  grassTufts.instanceMatrix.needsUpdate = true;
  grassTufts.userData.pickable = false;
  group.add(grassTufts);

  // 6. San d'Orian North Gate & Waystation
  buildSanDorianGate(group, occluders, stoneMat, mossStoneMat);
  const waystation = buildWaystation(group, occluders, stoneMat, woodMat, roofMat, textures.glow);

  // 7. Timber Bridge spanning open stream
  const bridge = new THREE.Group();
  for (let board = 0; board < 15; board++) {
    const bz = -30.55 + board * 0.65;
    const plank = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.16, 0.59), woodMat);
    plank.position.set(0, groundHeight(0, bz) - 0.08, bz);
    plank.castShadow = true;
    plank.receiveShadow = true;
    bridge.add(plank);
    occluders.push(plank);
  }
  for (const side of [-1, 1]) {
    const rx = side * 1.62;
    const stringer = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 7.6), woodMat);
    stringer.position.set(side * 1.38, 0.2, -26);
    stringer.castShadow = true;
    bridge.add(stringer);
    for (const pz of [-28.8, -26, -23.2]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.75, 6), woodMat);
      post.position.set(rx, 0.34, pz);
      post.castShadow = true;
      bridge.add(post);
    }
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.1, 6.4), woodMat);
    rail.position.set(rx, 1.12, -26);
    rail.castShadow = true;
    bridge.add(rail);
  }
  group.add(bridge);

  // 8. Animated Shimmering Ocean & North Gate Creek
  const oceanMat = buildWaterMaterial(false);
  const ocean = new THREE.Mesh(new THREE.CircleGeometry(210, 72), oceanMat);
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

  // 9. Campfire Pit, Workbench, Barrels, Signposts, Quarry Rocks & Docks
  const pitBase = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.05, 0.08, 16), new THREE.MeshStandardMaterial({ color: 0x362d24, roughness: 1 }));
  pitBase.position.set(4, 0.02, 0);
  pitBase.receiveShadow = true;
  group.add(pitBase);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * TAU;
    const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22 + (i % 3) * 0.04, 0), stoneMat);
    stone.position.set(4 + Math.cos(a) * 0.92, 0.12, Math.sin(a) * 0.92);
    stone.scale.set(1, 0.65, 1);
    stone.castShadow = true;
    stone.receiveShadow = true;
    group.add(stone);
  }
  for (const ang of [0.55, -0.55]) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.35, 7), barkMat);
    log.position.set(4, 0.18, 0);
    log.rotation.set(Math.PI / 2, 0, ang);
    log.castShadow = true;
    group.add(log);
  }
  const flameSprite = textures.glow ? new THREE.Sprite(new THREE.SpriteMaterial({
    map: textures.glow, color: 0xff7b28, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false,
  })) : null;
  if (flameSprite) {
    flameSprite.position.set(4, 0.85, 0);
    flameSprite.scale.set(1.65, 2.05, 1);
    flameSprite.userData.pickable = false;
    group.add(flameSprite);
  }
  const flameCore = textures.glow ? new THREE.Sprite(new THREE.SpriteMaterial({
    map: textures.glow, color: 0xffe484, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false,
  })) : null;
  if (flameCore) {
    flameCore.position.set(4, 0.62, 0);
    flameCore.scale.set(0.95, 1.25, 1);
    flameCore.userData.pickable = false;
    group.add(flameCore);
  }

  // Workbench & supply barrels
  const wbY = groundHeight(-5, 3);
  const bench = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.2, 1.05), woodMat);
  bench.position.set(-5, wbY + 0.95, 3);
  bench.castShadow = true;
  bench.receiveShadow = true;
  group.add(bench);
  for (const sx of [-0.82, 0.82]) {
    for (const sz of [-0.36, 0.36]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.92, 6), barkMat);
      leg.position.set(-5 + sx, wbY + 0.45, 3 + sz);
      leg.castShadow = true;
      group.add(leg);
    }
  }
  for (const [bx, bz] of [[-4.45, 3.95], [2.62, -2.55], [-14.5, 72.1]]) {
    const by = groundHeight(bx, bz);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.78, 10), woodMat);
    barrel.position.set(bx, by + 0.39, bz);
    barrel.castShadow = true;
    barrel.receiveShadow = true;
    group.add(barrel);
  }

  // Landmark signposts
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

  // Quarry rocks at Stone Ridge & shoreline boulders (kept clear of trails and North Gate road).
  const rockGeom = new THREE.DodecahedronGeometry(1, 0);
  const rockPlacements = [];
  for (let i = 0; i < 48; i++) {
    const a = i * 2.39996;
    const r = i < 32 ? 2.5 + Math.sqrt(i) * 1.9 : 14 + (i % 6) * 9;
    const rx = i < 32 ? 31 + Math.cos(a) * r : Math.cos(a) * r;
    const rz = i < 32 ? -15 + Math.sin(a) * r : Math.sin(a) * r;
    if (trailDistance(rx, rz) < 5.5) continue;
    if (Math.abs(rx) < 6 && rz > -42 && rz < 6) continue;
    if (Math.hypot(rx - WAYSTATION_X, rz - WAYSTATION_Z) < 6) continue;
    rockPlacements.push([rx, rz, 0.7 + (i * 7 % 11) * 0.22, i * 0.4, a, i * 0.2]);
  }
  const rocks = new THREE.InstancedMesh(rockGeom, mossStoneMat, Math.max(1, rockPlacements.length));
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  rockPlacements.forEach(([rx, rz, s, rxRot, ryRot, rzRot], idx) => {
    dummy.position.set(rx, terrainHeight(rx, rz) + s * 0.28, rz);
    dummy.rotation.set(rxRot, ryRot, rzRot);
    dummy.scale.set(s * 1.15, s * 0.78, s * 0.95);
    dummy.updateMatrix();
    rocks.setMatrixAt(idx, dummy.matrix);
  });
  rocks.instanceMatrix.needsUpdate = true;
  group.add(rocks);
  occluders.push(rocks);

  // Boat shore pier & Fishing bank dock
  const pier = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.2, 12.2), woodMat);
  pier.position.set(0, 0.72, 74);
  pier.castShadow = true;
  pier.receiveShadow = true;
  group.add(pier);
  occluders.push(pier);

  const dock = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.16, 6.8), woodMat);
  dock.position.set(-13, 0.42, 74);
  dock.castShadow = true;
  dock.receiveShadow = true;
  group.add(dock);
  occluders.push(dock);
  for (const side of [-1, 1]) {
    for (const pz of [71, 74, 77]) {
      const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 1.45, 6), barkMat);
      piling.position.set(-13 + side * 1.08, 0.05, pz);
      piling.castShadow = true;
      group.add(piling);
    }
  }

  return {
    group,
    occluders,
    skyUniforms: sky.uniforms,
    oceanUniforms: oceanMat.uniforms,
    streamUniforms: streamMat.uniforms,
    glowTexture: textures.glow,
    update(timeSeconds, preset, animate) {
      const t = animate ? timeSeconds : 0;
      sky.uniforms.uTime.value = t;
      sky.uniforms.uTopColor.value.setHex(preset.skyTop);
      sky.uniforms.uHorizonColor.value.setHex(preset.skyHorizon);
      sky.uniforms.uSunColor.value.setHex(preset.sunColor);
      sky.uniforms.uSunDir.value.set(...preset.sunDir).normalize();
      sky.uniforms.uCloudColor.value.setHex(preset.cloudColor);
      sky.uniforms.uStars.value = preset.stars;

      grassUniforms.uTime.value = t;
      oceanMat.uniforms.uTime.value = t;
      oceanMat.uniforms.uSunColor.value.setHex(preset.sunColor);
      oceanMat.uniforms.uSunDir.value.set(...preset.sunDir).normalize();
      oceanMat.uniforms.uFogColor.value.setHex(preset.fogColor);
      oceanMat.uniforms.uFogDensity.value = preset.fogDensity;

      streamMat.uniforms.uTime.value = t;
      streamMat.uniforms.uSunColor.value.setHex(preset.sunColor);
      streamMat.uniforms.uSunDir.value.set(...preset.sunDir).normalize();
      streamMat.uniforms.uFogColor.value.setHex(preset.fogColor);
      streamMat.uniforms.uFogDensity.value = preset.fogDensity;

      waystation.windowMat.emissiveIntensity = preset.lanternIntensity > 0 ? 1.4 : 0.22;
      waystation.lanternGlassMat.emissiveIntensity = preset.lanternIntensity > 0 ? 2.1 : 0.4;
      if (waystation.lanternHalo) {
        waystation.lanternHalo.material.opacity = preset.lanternIntensity > 0 ? 0.72 : 0.08;
      }
      if (animate) {
        waystation.banner.rotation.x = Math.sin(timeSeconds * 2.2) * 0.08;
      }
      if (flameSprite && flameCore) {
        const flicker = animate ? 0.9 + 0.14 * Math.sin(timeSeconds * 8.5) : 1;
        flameSprite.scale.set(1.65 * flicker, 2.05 * flicker, 1);
        flameCore.scale.set(0.95 * flicker, 1.25 * flicker, 1);
      }
    },
    dispose() {
      group.traverse(child => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
          else child.material.dispose();
        }
      });
      textures.disposables.forEach(tex => tex.dispose());
    },
  };
}
