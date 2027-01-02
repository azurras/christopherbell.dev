/** Vendored Three.js WebGL renderer for West Ronfaure: 3/4 cross-lighting, HDR bloom, mist, and raycast picking. */
import * as THREE from './vendor/three.module.min.js';
import { createThreeActors } from './survive-three-actors.js';
import { createThreeScenery } from './survive-three-scenery.js';
import { groundHeight, WAYSTATION_LANTERN } from './survive-world-art.js';
import { cameraMatrix, projectPoint } from './survive-world-model.js';
import { applyWeatherToLighting } from './survive-weather.js';
import { getGraphicsQualityPreset } from './survive-graphics-quality.js';

export const RAIN_STREAK_POOL_COUNT = 220;

/** Subtle FFXI phase color grading and vignette presets paired with PHASE_LIGHTING. */
export const PHASE_GRADING = Object.freeze({
  DAY: Object.freeze({
    tint: Object.freeze([1.04, 1.01, 0.96]),
    lift: Object.freeze([0.004, 0.004, 0.002]),
    saturation: 1.10,
    vignette: 0.13,
    environmentIntensity: 0.34,
  }),
  DUSK: Object.freeze({
    tint: Object.freeze([1.06, 0.96, 0.97]),
    lift: Object.freeze([0.008, 0.003, 0.010]),
    saturation: 1.12,
    vignette: 0.18,
    environmentIntensity: 0.38,
  }),
  NIGHT: Object.freeze({
    tint: Object.freeze([0.91, 0.96, 1.08]),
    lift: Object.freeze([0.004, 0.007, 0.018]),
    saturation: 1.03,
    vignette: 0.21,
    environmentIntensity: 0.26,
  }),
});

/** Luminous FFXI West Ronfaure phase lighting presets with 3/4 front-side cross-lighting. */
export const PHASE_LIGHTING = Object.freeze({
  DAY: Object.freeze({
    skyTop: 0x3672bc,
    skyHorizon: 0xd6eaf4,
    cloudColor: 0xfdfaf2,
    sunColor: 0xfff0c8,
    sunIntensity: 2.85,
    sunDir: [0.58, 0.62, 0.52],
    hemiSky: 0x9ac8f2,
    hemiGround: 0x5c6e38,
    hemiIntensity: 1.18,
    fogColor: 0xcfe2ec,
    fogDensity: 0.0036,
    exposure: 1.12,
    fireIntensity: 2.2,
    brazierIntensity: 0.65,
    lanternIntensity: 0.0,
    stars: 0.0,
  }),
  DUSK: Object.freeze({
    skyTop: 0x3d4882,
    skyHorizon: 0xee945e,
    cloudColor: 0xffc694,
    sunColor: 0xffb268,
    sunIntensity: 2.60,
    sunDir: [-0.68, 0.36, 0.63],
    hemiSky: 0xb684aa,
    hemiGround: 0x5c4632,
    hemiIntensity: 1.10,
    fogColor: 0xc8886e,
    fogDensity: 0.0046,
    exposure: 1.12,
    fireIntensity: 4.4,
    brazierIntensity: 3.0,
    lanternIntensity: 2.4,
    stars: 0.18,
  }),
  NIGHT: Object.freeze({
    skyTop: 0x0c1632,
    skyHorizon: 0x263c64,
    cloudColor: 0x3c527a,
    sunColor: 0xaec8ff,
    sunIntensity: 1.55,
    sunDir: [0.52, 0.58, 0.62],
    hemiSky: 0x4c6aa8,
    hemiGround: 0x26322c,
    hemiIntensity: 1.02,
    fogColor: 0x1e2e4c,
    fogDensity: 0.0058,
    exposure: 1.10,
    fireIntensity: 6.4,
    brazierIntensity: 4.8,
    lanternIntensity: 4.8,
    stars: 1.0,
  }),
});

const RGB_FIELDS = ['skyTop', 'skyHorizon', 'cloudColor', 'sunColor', 'hemiSky', 'hemiGround', 'fogColor'];
const SCALAR_FIELDS = ['sunIntensity', 'hemiIntensity', 'fogDensity', 'exposure', 'fireIntensity', 'brazierIntensity', 'lanternIntensity', 'stars'];
const LIGHTING_TRANSITION_SECONDS = 1.8;

function blendHexColor(from, to, alpha) {
  const fr = (from >> 16) & 0xff;
  const fg = (from >> 8) & 0xff;
  const fb = from & 0xff;
  const tr = (to >> 16) & 0xff;
  const tg = (to >> 8) & 0xff;
  const tb = to & 0xff;
  const r = Math.round(fr + (tr - fr) * alpha);
  const g = Math.round(fg + (tg - fg) * alpha);
  const b = Math.round(fb + (tb - fb) * alpha);
  return ((r << 16) | (g << 8) | b) >>> 0;
}

/** Blend two phase lighting presets, returning integer 0xRRGGBB colors, scalars, and sunDir. */
export function blendPhaseLighting(from, to, t, out = {}) {
  const alpha = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 1));
  const target = out;
  for (const field of RGB_FIELDS) {
    target[field] = alpha <= 0 ? from[field] : alpha >= 1 ? to[field] : blendHexColor(from[field], to[field], alpha);
  }
  for (const field of SCALAR_FIELDS) {
    target[field] = alpha <= 0 ? from[field] : alpha >= 1 ? to[field] : from[field] + (to[field] - from[field]) * alpha;
  }
  const sunDir = Array.isArray(target.sunDir) && target.sunDir.length === 3 ? target.sunDir : [0, 0, 0];
  sunDir[0] = alpha <= 0 ? from.sunDir[0] : alpha >= 1 ? to.sunDir[0] : from.sunDir[0] + (to.sunDir[0] - from.sunDir[0]) * alpha;
  sunDir[1] = alpha <= 0 ? from.sunDir[1] : alpha >= 1 ? to.sunDir[1] : from.sunDir[1] + (to.sunDir[1] - from.sunDir[1]) * alpha;
  sunDir[2] = alpha <= 0 ? from.sunDir[2] : alpha >= 1 ? to.sunDir[2] : from.sunDir[2] + (to.sunDir[2] - from.sunDir[2]) * alpha;
  target.sunDir = sunDir;
  return target;
}

/** Blend two phase grading presets, keeping shadow lift non-negative and alpha clamped to [0, 1]. */
export function blendPhaseGrading(from, to, t, out = {}) {
  const alpha = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 1));
  const lerp = (a, b) => (alpha <= 0 ? a : alpha >= 1 ? b : a + (b - a) * alpha);
  const tint = Array.isArray(out.tint) && out.tint.length === 3 ? out.tint : [1, 1, 1];
  const lift = Array.isArray(out.lift) && out.lift.length === 3 ? out.lift : [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    tint[i] = lerp(from.tint[i], to.tint[i]);
    lift[i] = Math.max(0, lerp(from.lift[i], to.lift[i]));
  }
  out.tint = tint;
  out.lift = lift;
  out.saturation = lerp(from.saturation, to.saturation);
  out.vignette = Math.max(0, lerp(from.vignette, to.vignette));
  out.environmentIntensity = Math.max(0, lerp(from.environmentIntensity, to.environmentIntensity));
  return out;
}

/**
 * Snap a directional shadow target onto exact light-space (right, up) texel increments.
 * Preserves distance along sunDir so oblique shadows stay locked without sub-texel swimming.
 */
export function snapShadowTargetPosition(targetX, targetY, targetZ, shadowSpan, shadowMapSize, sunDir, out = { x: 0, y: 0, z: 0 }) {
  const texelSize = shadowMapSize > 0 && shadowSpan > 0 ? (2 * shadowSpan) / shadowMapSize : 0;
  if (!(texelSize > 0) || !Array.isArray(sunDir) || sunDir.length !== 3) {
    out.x = targetX;
    out.y = targetY;
    out.z = targetZ;
    return out;
  }
  const dirLen = Math.hypot(sunDir[0], sunDir[1], sunDir[2]);
  if (!(dirLen > 1e-6)) {
    out.x = targetX;
    out.y = targetY;
    out.z = targetZ;
    return out;
  }
  const fx = sunDir[0] / dirLen;
  const fy = sunDir[1] / dirLen;
  const fz = sunDir[2] / dirLen;

  // Orthonormal basis perpendicular to the directional light axis.
  const refX = 0;
  const refY = Math.abs(fy) > 0.99 ? 0 : 1;
  const refZ = Math.abs(fy) > 0.99 ? 1 : 0;
  let rx = refY * fz - refZ * fy;
  let ry = refZ * fx - refX * fz;
  let rz = refX * fy - refY * fx;
  const rightLen = Math.hypot(rx, ry, rz);
  rx /= rightLen;
  ry /= rightLen;
  rz /= rightLen;

  const ux = fy * rz - fz * ry;
  const uy = fz * rx - fx * rz;
  const uz = fx * ry - fy * rx;

  const dotRight = targetX * rx + targetY * ry + targetZ * rz;
  const dotUp = targetX * ux + targetY * uy + targetZ * uz;
  const dotForward = targetX * fx + targetY * fy + targetZ * fz;

  const snappedRight = Math.round(dotRight / texelSize) * texelSize;
  const snappedUp = Math.round(dotUp / texelSize) * texelSize;

  out.x = rx * snappedRight + ux * snappedUp + fx * dotForward;
  out.y = ry * snappedRight + uy * snappedUp + fy * dotForward;
  out.z = rz * snappedRight + uz * snappedUp + fz * dotForward;
  return out;
}

/**
 * Generate a lightweight procedural sky/ground PMREM environment map for metallic armor and wet stone.
 * Returns null cleanly when WebGL capabilities or test mocks do not support PMREMGenerator.
 */
export function createProceduralEnvironmentMap(renderer, preset) {
  if (!renderer || typeof THREE.PMREMGenerator !== 'function' || typeof renderer.getContext !== 'function') {
    return null;
  }
  let pmrem = null;
  let envGeom = null;
  let envMat = null;
  const prevToneMapping = renderer.toneMapping;
  const prevRenderTarget = typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
  try {
    pmrem = new THREE.PMREMGenerator(renderer);
    if (typeof pmrem.fromScene !== 'function') {
      return null;
    }
    const envScene = new THREE.Scene();
    envGeom = new THREE.SphereGeometry(20, 16, 12);
    envMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: { value: new THREE.Color(preset?.skyTop ?? 0x3b76bd) },
        uHorizonColor: { value: new THREE.Color(preset?.skyHorizon ?? 0xd9ecf5) },
        uGroundColor: { value: new THREE.Color(preset?.hemiGround ?? 0x7a8a4e) },
        uSunColor: { value: new THREE.Color(preset?.sunColor ?? 0xfff4d4) },
        uSunDir: { value: new THREE.Vector3(...(preset?.sunDir ?? [0.58, 0.62, 0.52])).normalize() },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uGroundColor;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 sky = mix(uHorizonColor, uTopColor, pow(clamp(d.y, 0.0, 1.0), 0.6));
          vec3 ground = mix(uHorizonColor * 0.72, uGroundColor, pow(clamp(-d.y, 0.0, 1.0), 0.55));
          vec3 col = d.y >= 0.0 ? sky : ground;
          float sunLobe = pow(max(0.0, dot(d, normalize(uSunDir))), 24.0) * 0.85;
          col += uSunColor * sunLobe;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(envGeom, envMat));
    renderer.toneMapping = THREE.NoToneMapping;
    return pmrem.fromScene(envScene, 0.04);
  } catch {
    return null;
  } finally {
    renderer.toneMapping = prevToneMapping;
    if (typeof renderer.setRenderTarget === 'function') {
      try { renderer.setRenderTarget(prevRenderTarget); } catch { /* Ignore lost-context restore error. */ }
    }
    try { envGeom?.dispose(); } catch { /* Ignore disposal error. */ }
    try { envMat?.dispose(); } catch { /* Ignore disposal error. */ }
    try { pmrem?.dispose(); } catch { /* Ignore disposal error. */ }
  }
}

/** Detect safe WebGL2 HalfFloat render target support without triggering framebuffer warnings. */
export function supportsHalfFloatBloom(renderer) {
  return Boolean(
    renderer?.capabilities?.isWebGL2
    && (renderer.extensions?.has('EXT_color_buffer_float') || renderer.extensions?.has('EXT_color_buffer_half_float')),
  );
}

/** Half-resolution separable soft HDR bloom pass with ACES Filmic + sRGB applied once at output. */
function createBloomPipeline(renderer, width, height) {
  const halfW = Math.max(2, Math.floor(width / 2));
  const halfH = Math.max(2, Math.floor(height / 2));
  const isHdr = supportsHalfFloatBloom(renderer);
  const targetType = isHdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const opts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, type: targetType };
  const sceneTarget = new THREE.WebGLRenderTarget(width, height, { ...opts, depthBuffer: true });
  const bloomA = new THREE.WebGLRenderTarget(halfW, halfH, { ...opts, depthBuffer: false });
  const bloomB = new THREE.WebGLRenderTarget(halfW, halfH, { ...opts, depthBuffer: false });
  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeom = new THREE.PlaneGeometry(2, 2);

  const vert = `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `;
  const brightMat = new THREE.ShaderMaterial({
    uniforms: { tScene: { value: sceneTarget.texture }, uThreshold: { value: isHdr ? 0.96 : 0.78 } },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D tScene;
      uniform float uThreshold;
      varying vec2 vUv;
      void main() {
        vec3 col = texture2D(tScene, vUv).rgb;
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float soft = smoothstep(uThreshold, uThreshold + 0.5, lum);
        gl_FragColor = vec4(col * soft, 1.0);
      }
    `,
    depthTest: false, depthWrite: false,
  });
  const blurMat = new THREE.ShaderMaterial({
    uniforms: { tInput: { value: bloomA.texture }, uStep: { value: new THREE.Vector2(1 / halfW, 0) } },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D tInput;
      uniform vec2 uStep;
      varying vec2 vUv;
      void main() {
        vec3 sum = texture2D(tInput, vUv).rgb * 0.227027;
        sum += texture2D(tInput, vUv + uStep * 1.384615).rgb * 0.316216;
        sum += texture2D(tInput, vUv - uStep * 1.384615).rgb * 0.316216;
        sum += texture2D(tInput, vUv + uStep * 3.230769).rgb * 0.070270;
        sum += texture2D(tInput, vUv - uStep * 3.230769).rgb * 0.070270;
        gl_FragColor = vec4(sum, 1.0);
      }
    `,
    depthTest: false, depthWrite: false,
  });
  const compositeMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: sceneTarget.texture },
      tBloom: { value: bloomA.texture },
      uBloomStrength: { value: 0.24 },
      uExposure: { value: 1.15 },
      uGradeTint: { value: new THREE.Vector3(...PHASE_GRADING.DAY.tint) },
      uGradeLift: { value: new THREE.Vector3(...PHASE_GRADING.DAY.lift) },
      uGradeSat: { value: PHASE_GRADING.DAY.saturation },
      uVignette: { value: PHASE_GRADING.DAY.vignette },
    },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D tScene;
      uniform sampler2D tBloom;
      uniform float uBloomStrength;
      uniform float uExposure;
      uniform vec3 uGradeTint;
      uniform vec3 uGradeLift;
      uniform float uGradeSat;
      uniform float uVignette;
      varying vec2 vUv;
      vec3 aces(vec3 x) {
        return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
      }
      void main() {
        vec3 col = texture2D(tScene, vUv).rgb + texture2D(tBloom, vUv).rgb * uBloomStrength;
        col = aces(col * uExposure);
        col = col * uGradeTint + uGradeLift;
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(luma), col, uGradeSat);
        float edgeDist = length((vUv - vec2(0.5)) * vec2(1.0, 0.92));
        float vignetteFactor = 1.0 - smoothstep(0.48, 0.95, edgeDist) * uVignette;
        col = clamp(col * vignetteFactor, 0.0, 1.0);
        col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(quadGeom, brightMat);
  quadScene.add(quad);

  return {
    compositeUniforms: compositeMat.uniforms,
    resize(w, h) {
      const hw = Math.max(2, Math.floor(w / 2));
      const hh = Math.max(2, Math.floor(h / 2));
      sceneTarget.setSize(w, h);
      bloomA.setSize(hw, hh);
      bloomB.setSize(hw, hh);
    },
    render(scene, camera, exposure, bloomStrength, grading = PHASE_GRADING.DAY) {
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(sceneTarget);
      renderer.render(scene, camera);

      quad.material = brightMat;
      brightMat.uniforms.tScene.value = sceneTarget.texture;
      renderer.setRenderTarget(bloomA);
      renderer.render(quadScene, quadCam);

      quad.material = blurMat;
      blurMat.uniforms.tInput.value = bloomA.texture;
      blurMat.uniforms.uStep.value.set(1 / Math.max(1, bloomA.width), 0);
      renderer.setRenderTarget(bloomB);
      renderer.render(quadScene, quadCam);

      blurMat.uniforms.tInput.value = bloomB.texture;
      blurMat.uniforms.uStep.value.set(0, 1 / Math.max(1, bloomB.height));
      renderer.setRenderTarget(bloomA);
      renderer.render(quadScene, quadCam);

      quad.material = compositeMat;
      compositeMat.uniforms.uExposure.value = exposure;
      compositeMat.uniforms.uBloomStrength.value = bloomStrength;
      if (grading) {
        compositeMat.uniforms.uGradeTint.value.set(grading.tint[0], grading.tint[1], grading.tint[2]);
        compositeMat.uniforms.uGradeLift.value.set(grading.lift[0], grading.lift[1], grading.lift[2]);
        compositeMat.uniforms.uGradeSat.value = grading.saturation;
        compositeMat.uniforms.uVignette.value = grading.vignette;
      }
      renderer.setRenderTarget(null);
      renderer.render(quadScene, quadCam);
    },
    dispose() {
      sceneTarget.dispose();
      bloomA.dispose();
      bloomB.dispose();
      quadGeom.dispose();
      brightMat.dispose();
      blurMat.dispose();
      compositeMat.dispose();
    },
  };
}

/** Pre-allocated diagonal rain streak pool around the camera; hidden under reduced motion or clear sky. */
export function createRainPool() {
  const vertexCount = RAIN_STREAK_POOL_COUNT * 2;
  const positions = new Float32Array(vertexCount * 3);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0xd0e4f5,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geom, mat);
  lines.userData.pickable = false;
  lines.frustumCulled = false;
  lines.visible = false;

  const spanXZ = 36;
  const spanY = 18;
  const dropLength = 1.05;
  const windX = 0.24;
  const windZ = 0.11;
  const seeds = [];
  for (let i = 0; i < RAIN_STREAK_POOL_COUNT; i++) {
    seeds.push({
      ox: ((i * 73) % 1000) / 1000 - 0.5,
      oy: ((i * 191) % 1000) / 1000,
      oz: ((i * 317) % 1000) / 1000 - 0.5,
      speed: 14 + (i % 7) * 1.4,
      slantScale: 0.85 + (i % 5) * 0.08,
    });
  }

  let activeRainScale = 1.0;

  return {
    count: RAIN_STREAK_POOL_COUNT,
    vertexCount,
    object: lines,
    setQuality(nextPreset) {
      const rawScale = nextPreset?.rainCountScale ?? nextPreset?.densityScale;
      activeRainScale = Number.isFinite(rawScale) ? Math.max(0, Math.min(1, rawScale)) : 1.0;
      const activePairs = Math.max(0, Math.round(RAIN_STREAK_POOL_COUNT * activeRainScale));
      geom.setDrawRange(0, activePairs * 2);
    },
    getRainScale() {
      return activeRainScale;
    },
    update(centerX, centerY, centerZ, seconds, rainStrength, animate) {
      const clampedRain = Number.isFinite(rainStrength) ? Math.max(0, Math.min(1, rainStrength)) : 0;
      if (!animate || clampedRain <= 0.01) {
        lines.visible = false;
        mat.opacity = 0;
        return;
      }
      const posAttr = geom.attributes.position;
      for (let i = 0; i < seeds.length; i++) {
        const s = seeds[i];
        const fall = (s.oy * spanY - seconds * s.speed) % spanY;
        const localY = fall < 0 ? fall + spanY : fall;
        const baseY = centerY - 2 + localY;
        const driftX = (s.ox * spanXZ + seconds * 1.45) % spanXZ;
        const localX = driftX < -spanXZ * 0.5 ? driftX + spanXZ : driftX > spanXZ * 0.5 ? driftX - spanXZ : driftX;
        const rx = centerX + localX;
        const rz = centerZ + s.oz * spanXZ;
        const sx = windX * dropLength * s.slantScale;
        const sz = windZ * dropLength * s.slantScale;
        const sy = dropLength * s.slantScale;
        posAttr.setXYZ(i * 2, rx, baseY + sy, rz);
        posAttr.setXYZ(i * 2 + 1, rx + sx, baseY, rz + sz);
      }
      posAttr.needsUpdate = true;
      mat.opacity = 0.42 * clampedRain;
      lines.visible = true;
    },
    dispose() {
      geom.dispose();
      mat.dispose();
    },
  };
}

/** Drop-in Three.js renderer matching the Survive { draw, pickTarget, dispose } contract. */
export function createThreeWorldRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = PHASE_LIGHTING.DAY.exposure;

  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(PHASE_LIGHTING.DAY.fogColor, PHASE_LIGHTING.DAY.fogDensity);
  scene.fog = fog;

  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.2, 400);
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  // Lights
  const hemiLight = new THREE.HemisphereLight(PHASE_LIGHTING.DAY.hemiSky, PHASE_LIGHTING.DAY.hemiGround, PHASE_LIGHTING.DAY.hemiIntensity);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(PHASE_LIGHTING.DAY.sunColor, PHASE_LIGHTING.DAY.sunIntensity);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 115;
  const shadowSpan = 32;
  sunLight.shadow.camera.left = -shadowSpan;
  sunLight.shadow.camera.right = shadowSpan;
  sunLight.shadow.camera.top = shadowSpan;
  sunLight.shadow.camera.bottom = -shadowSpan;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.035;
  scene.add(sunLight, sunLight.target);

  const fireLight = new THREE.PointLight(0xff8e3c, PHASE_LIGHTING.DAY.fireIntensity, 18, 1.5);
  fireLight.position.set(4, 1.45, 0);
  scene.add(fireLight);

  const lanternLight = new THREE.PointLight(0xffa852, 0, 15, 1.5);
  lanternLight.position.set(...WAYSTATION_LANTERN);
  scene.add(lanternLight);

  const gateY = groundHeight(0, -18) + 2.7;
  const brazierLeft = new THREE.PointLight(0xff8c38, PHASE_LIGHTING.DAY.brazierIntensity, 14, 1.6);
  brazierLeft.position.set(-3.25, gateY, -16.45);
  const brazierRight = new THREE.PointLight(0xff8c38, PHASE_LIGHTING.DAY.brazierIntensity, 14, 1.6);
  brazierRight.position.set(3.25, gateY, -16.45);
  const pierLantern = new THREE.PointLight(0xffaa50, 0, 16, 1.5);
  pierLantern.position.set(-0.72, 2.98, 79.6);
  const dockLantern = new THREE.PointLight(0xffaa50, 0, 14, 1.5);
  dockLantern.position.set(-12.58, 2.48, 77.1);
  scene.add(brazierLeft, brazierRight, pierLantern, dockLantern);

  // Subtle character rim/fill light so the adventurer stays crisp and readable at dusk and night.
  const actorFillLight = new THREE.PointLight(0xeef4ff, 0.55, 10, 1.6);
  scene.add(actorFillLight);

  const scenery = createThreeScenery(canvas.ownerDocument);
  const actors = createThreeActors(canvas.ownerDocument, scenery.glowTexture);
  const rainPool = createRainPool();
  scene.add(scenery.group, actors.group, rainPool.object);

  let activeQuality = getGraphicsQualityPreset('HIGH');
  let bloom = null;
  let bloomFailed = false;
  let envRenderTarget = null;
  let envPhase = null;
  let envFailed = false;
  let lastWidth = 0;
  let lastHeight = 0;
  let disposed = false;
  let activePhase = null;
  let transitionStartedAt = null;
  const transitionFrom = blendPhaseLighting(PHASE_LIGHTING.DAY, PHASE_LIGHTING.DAY, 1);
  let transitionTo = PHASE_LIGHTING.DAY;
  const blendedPreset = blendPhaseLighting(PHASE_LIGHTING.DAY, PHASE_LIGHTING.DAY, 1);
  const weatheredPreset = blendPhaseLighting(PHASE_LIGHTING.DAY, PHASE_LIGHTING.DAY, 1);
  const gradingFrom = blendPhaseGrading(PHASE_GRADING.DAY, PHASE_GRADING.DAY, 1);
  let gradingTo = PHASE_GRADING.DAY;
  const blendedGrading = blendPhaseGrading(PHASE_GRADING.DAY, PHASE_GRADING.DAY, 1);
  const snappedShadowTarget = { x: 0, y: 0, z: 0 };

  function syncEnvironmentMap(phaseName, targetPreset) {
    if (!activeQuality.iblEnabled || envFailed) {
      scene.environment = null;
      return;
    }
    if (envPhase !== phaseName || !envRenderTarget) {
      const nextEnv = createProceduralEnvironmentMap(renderer, targetPreset);
      if (!nextEnv) {
        envFailed = true;
        scene.environment = null;
        return;
      }
      if (envRenderTarget) {
        try { envRenderTarget.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
      }
      envRenderTarget = nextEnv;
      envPhase = phaseName;
      scene.environment = envRenderTarget.texture;
    }
    scene.environmentIntensity = blendedGrading.environmentIntensity;
  }

  function applyShadowQuality() {
    const wantsShadows = Boolean(activeQuality.shadowsEnabled && activeQuality.shadowMapSize > 0);
    renderer.shadowMap.enabled = wantsShadows;
    sunLight.castShadow = wantsShadows;
    if (wantsShadows && sunLight.shadow.mapSize.x !== activeQuality.shadowMapSize) {
      if (sunLight.shadow.map) {
        try { sunLight.shadow.map.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
        sunLight.shadow.map = null;
      }
      sunLight.shadow.mapSize.set(activeQuality.shadowMapSize, activeQuality.shadowMapSize);
    }
    renderer.shadowMap.needsUpdate = true;
  }

  function ensureSize() {
    const pixelBudgetRatio = Math.sqrt(1800000 / Math.max(1, canvas.clientWidth * canvas.clientHeight));
    const pixelRatio = Math.min(activeQuality.pixelRatioCap, pixelBudgetRatio, globalThis.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
    const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
    if (width !== lastWidth || height !== lastHeight) {
      lastWidth = width;
      lastHeight = height;
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      bloom?.resize(width, height);
    }
    return { width, height };
  }

  function setQuality(nextPreset) {
    if (disposed) return activeQuality;
    activeQuality = getGraphicsQualityPreset(nextPreset);
    applyShadowQuality();
    if (canvas.clientWidth > 0 && canvas.clientHeight > 0) {
      ensureSize();
    } else {
      lastWidth = 0;
      lastHeight = 0;
    }
    scenery.setQuality?.(activeQuality);
    actors.setQuality?.(activeQuality);
    rainPool.setQuality?.(activeQuality);
    if (!activeQuality.iblEnabled) {
      scene.environment = null;
    } else if (activePhase) {
      syncEnvironmentMap(activePhase, PHASE_LIGHTING[activePhase]);
    }
    return activeQuality;
  }

  function pickTarget(clientX, clientY) {
    if (disposed || !actors.pickables.length) return null;
    const rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return null;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    const actorHits = raycaster.intersectObjects(actors.pickables, true);
    if (!actorHits.length) return null;
    const nearestActor = actorHits[0];
    const sceneryHits = raycaster.intersectObjects(scenery.occluders, true);
    if (sceneryHits.length && sceneryHits[0].distance < nearestActor.distance - 0.05) {
      return null;
    }
    let node = nearestActor.object;
    while (node) {
      if (node.userData?.targetId) return node.userData.targetId;
      node = node.parent;
    }
    return null;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.environment = null;
    try { envRenderTarget?.dispose(); } catch { /* Context may already be lost. */ }
    envRenderTarget = null;
    try { sunLight.shadow.map?.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
    sunLight.shadow.map = null;
    try { bloom?.dispose(); } catch { /* Context may already be lost. */ }
    bloom = null;
    try { scenery.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
    try { actors.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
    try { rainPool.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
    try { renderer.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
  }

  return {
    pickTarget,
    setQuality,
    getQuality: () => activeQuality,
    draw(position, yaw, state, others, animationSeconds, wildlife, enemy, gesture, cameraZoom = 1, counter, defeatedEnemy, fieldTargetId) {
      if (disposed) return { project: () => ({ x: 0, y: 0, visible: false }) };
      const weatherState = position?.weather ?? null;
      const { width, height } = ensureSize();
      const aspectRatio = width / height;
      const elevation = groundHeight(position.x, position.z);
      const wideView = aspectRatio >= 1.3;
      const distance = (wideView ? 5.7 : 12) * cameraZoom;
      const camHeight = wideView ? 1.8 + distance * 0.15 : 1.38 + distance * 0.44;
      const camX = position.x + Math.sin(yaw) * distance;
      const camZ = position.z + Math.cos(yaw) * distance;
      const camGround = groundHeight(camX, camZ);
      camera.position.set(camX, Math.max(elevation + camHeight, camGround + 0.5), camZ);
      camera.lookAt(position.x, elevation + (wideView ? 1.65 : 1.38), position.z);

      const matrix = cameraMatrix(position, yaw, aspectRatio, elevation, cameraZoom, groundHeight);
      const phaseName = PHASE_LIGHTING[state?.phase] ? state.phase : 'DAY';
      const targetPreset = PHASE_LIGHTING[phaseName];
      const animate = Boolean(position.animate);

      if (phaseName !== activePhase) {
        const targetGrading = PHASE_GRADING[phaseName] ?? PHASE_GRADING.DAY;
        if (activePhase === null || !animate) {
          blendPhaseLighting(targetPreset, targetPreset, 1, blendedPreset);
          blendPhaseLighting(targetPreset, targetPreset, 1, transitionFrom);
          blendPhaseGrading(targetGrading, targetGrading, 1, blendedGrading);
          blendPhaseGrading(targetGrading, targetGrading, 1, gradingFrom);
          transitionTo = targetPreset;
          gradingTo = targetGrading;
          transitionStartedAt = null;
        } else {
          blendPhaseLighting(blendedPreset, blendedPreset, 1, transitionFrom);
          blendPhaseGrading(blendedGrading, blendedGrading, 1, gradingFrom);
          transitionTo = targetPreset;
          gradingTo = targetGrading;
          transitionStartedAt = animationSeconds;
        }
        activePhase = phaseName;
      }

      if (transitionStartedAt !== null) {
        if (!animate) {
          blendPhaseLighting(transitionTo, transitionTo, 1, blendedPreset);
          blendPhaseGrading(gradingTo, gradingTo, 1, blendedGrading);
          transitionStartedAt = null;
        } else {
          const linear = Math.min(1, Math.max(0, (animationSeconds - transitionStartedAt) / LIGHTING_TRANSITION_SECONDS));
          const eased = linear * linear * (3 - 2 * linear);
          blendPhaseLighting(transitionFrom, transitionTo, eased, blendedPreset);
          blendPhaseGrading(gradingFrom, gradingTo, eased, blendedGrading);
          if (linear >= 1) transitionStartedAt = null;
        }
      }
      const preset = weatherState?.weights
        ? applyWeatherToLighting(blendedPreset, weatherState.weights, weatheredPreset)
        : blendedPreset;

      syncEnvironmentMap(phaseName, targetPreset);

      fog.color.setHex(preset.fogColor);
      fog.density = preset.fogDensity;
      hemiLight.color.setHex(preset.hemiSky);
      hemiLight.groundColor.setHex(preset.hemiGround);
      hemiLight.intensity = preset.hemiIntensity;

      sunLight.color.setHex(preset.sunColor);
      sunLight.intensity = preset.sunIntensity;
      const activeShadowMapSize = activeQuality.shadowsEnabled ? activeQuality.shadowMapSize : 0;
      snapShadowTargetPosition(position.x, elevation, position.z, shadowSpan, activeShadowMapSize, preset.sunDir, snappedShadowTarget);
      sunLight.target.position.set(snappedShadowTarget.x, snappedShadowTarget.y, snappedShadowTarget.z);
      sunLight.position.set(
        snappedShadowTarget.x + preset.sunDir[0] * 48,
        snappedShadowTarget.y + preset.sunDir[1] * 48,
        snappedShadowTarget.z + preset.sunDir[2] * 48,
      );
      sunLight.target.updateMatrixWorld();

      const fireFlicker = animate ? 0.90 + 0.16 * Math.sin(animationSeconds * 7.2) : 1;
      fireLight.intensity = preset.fireIntensity * fireFlicker;
      brazierLeft.intensity = preset.brazierIntensity * fireFlicker;
      brazierRight.intensity = preset.brazierIntensity * (animate ? 0.90 + 0.16 * Math.cos(animationSeconds * 6.8) : 1);
      lanternLight.intensity = preset.lanternIntensity;
      pierLantern.intensity = preset.lanternIntensity * 1.15;
      dockLantern.intensity = preset.lanternIntensity * 1.1;

      actorFillLight.position.set(position.x + Math.sin(yaw) * 2.2, elevation + 2.35, position.z + Math.cos(yaw) * 2.2);
      actorFillLight.color.setHex(state?.phase === 'DUSK' ? 0xffdfc2 : state?.phase === 'NIGHT' ? 0xcad8ff : 0xf4f7ff);
      actorFillLight.intensity = state?.phase === 'DAY' ? 0.45 : 0.72;

      scenery.update(animationSeconds, preset, animate, weatherState);
      actors.sync(position, yaw, state, others, animationSeconds, wildlife, enemy, gesture, counter, defeatedEnemy, fieldTargetId, weatherState);
      rainPool.update(position.x, elevation, position.z, animationSeconds, weatherState?.rainStrength ?? 0, animate);

      if (activeQuality.bloomEnabled) {
        if (!bloom && !bloomFailed) {
          try {
            bloom = createBloomPipeline(renderer, width, height);
          } catch {
            bloomFailed = true;
            bloom = null;
          }
        }
        if (bloom) {
          try {
            const bloomStrength = state?.phase === 'NIGHT' ? 0.30 : state?.phase === 'DUSK' ? 0.26 : 0.16;
            bloom.render(scene, camera, preset.exposure, bloomStrength, blendedGrading);
          } catch {
            bloomFailed = true;
            try { bloom.dispose(); } catch { /* Ignore. */ }
            bloom = null;
            renderer.toneMapping = THREE.ACESFilmicToneMapping;
            renderer.toneMappingExposure = preset.exposure;
            renderer.setRenderTarget(null);
            renderer.render(scene, camera);
          }
        } else {
          renderer.toneMapping = THREE.ACESFilmicToneMapping;
          renderer.toneMappingExposure = preset.exposure;
          renderer.setRenderTarget(null);
          renderer.render(scene, camera);
        }
      } else {
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = preset.exposure;
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
      }

      return { project: point => projectPoint(matrix, point) };
    },
    dispose,
  };
}
