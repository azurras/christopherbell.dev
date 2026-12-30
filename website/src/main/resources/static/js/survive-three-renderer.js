/** Vendored Three.js WebGL renderer for West Ronfaure: 3/4 cross-lighting, HDR bloom, mist, and raycast picking. */
import * as THREE from './vendor/three.module.min.js';
import { createThreeActors } from './survive-three-actors.js';
import { createThreeScenery } from './survive-three-scenery.js';
import { groundHeight, WAYSTATION_LANTERN } from './survive-world-art.js';
import { cameraMatrix, projectPoint } from './survive-world-model.js';
import { applyWeatherToLighting } from './survive-weather.js';

export const RAIN_STREAK_POOL_COUNT = 220;

/** Luminous FFXI West Ronfaure phase lighting presets with 3/4 front-side cross-lighting. */
export const PHASE_LIGHTING = Object.freeze({
  DAY: Object.freeze({
    skyTop: 0x3b76bd,
    skyHorizon: 0xd9ecf5,
    cloudColor: 0xfdfbf4,
    sunColor: 0xfff4d4,
    sunIntensity: 2.65,
    sunDir: [0.58, 0.62, 0.52],
    hemiSky: 0xaad4f5,
    hemiGround: 0x7a8a4e,
    hemiIntensity: 1.35,
    fogColor: 0xcbe0ea,
    fogDensity: 0.0068,
    exposure: 1.15,
    fireIntensity: 1.6,
    brazierIntensity: 0.4,
    lanternIntensity: 0.0,
    stars: 0.0,
  }),
  DUSK: Object.freeze({
    skyTop: 0x45508a,
    skyHorizon: 0xf09c68,
    cloudColor: 0xffcca0,
    sunColor: 0xffbc78,
    sunIntensity: 2.45,
    sunDir: [-0.68, 0.36, 0.63],
    hemiSky: 0xc494b4,
    hemiGround: 0x765c42,
    hemiIntensity: 1.18,
    fogColor: 0xd09278,
    fogDensity: 0.0085,
    exposure: 1.14,
    fireIntensity: 3.4,
    brazierIntensity: 2.4,
    lanternIntensity: 1.8,
    stars: 0.18,
  }),
  NIGHT: Object.freeze({
    skyTop: 0x0f1a38,
    skyHorizon: 0x304770,
    cloudColor: 0x465e88,
    sunColor: 0xbcd4ff,
    sunIntensity: 1.45,
    sunDir: [0.52, 0.58, 0.62],
    hemiSky: 0x5c7ab5,
    hemiGround: 0x35443a,
    hemiIntensity: 1.05,
    fogColor: 0x263858,
    fogDensity: 0.0098,
    exposure: 1.12,
    fireIntensity: 5.0,
    brazierIntensity: 4.0,
    lanternIntensity: 4.2,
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
    },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D tScene;
      uniform sampler2D tBloom;
      uniform float uBloomStrength;
      uniform float uExposure;
      varying vec2 vUv;
      vec3 aces(vec3 x) {
        return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
      }
      void main() {
        vec3 col = texture2D(tScene, vUv).rgb + texture2D(tBloom, vUv).rgb * uBloomStrength;
        col = aces(col * uExposure);
        col = pow(col, vec3(1.0 / 2.2));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(quadGeom, brightMat);
  quadScene.add(quad);

  return {
    resize(w, h) {
      const hw = Math.max(2, Math.floor(w / 2));
      const hh = Math.max(2, Math.floor(h / 2));
      sceneTarget.setSize(w, h);
      bloomA.setSize(hw, hh);
      bloomB.setSize(hw, hh);
    },
    render(scene, camera, exposure, bloomStrength) {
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

  return {
    count: RAIN_STREAK_POOL_COUNT,
    vertexCount,
    object: lines,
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

  let bloom = null;
  let bloomFailed = false;
  let lastWidth = 0;
  let lastHeight = 0;
  let disposed = false;
  let activePhase = null;
  let transitionStartedAt = null;
  const transitionFrom = blendPhaseLighting(PHASE_LIGHTING.DAY, PHASE_LIGHTING.DAY, 1);
  let transitionTo = PHASE_LIGHTING.DAY;
  const blendedPreset = blendPhaseLighting(PHASE_LIGHTING.DAY, PHASE_LIGHTING.DAY, 1);
  const weatheredPreset = blendPhaseLighting(PHASE_LIGHTING.DAY, PHASE_LIGHTING.DAY, 1);

  function ensureSize() {
    const pixelBudgetRatio = Math.sqrt(1800000 / Math.max(1, canvas.clientWidth * canvas.clientHeight));
    const pixelRatio = Math.min(1.75, pixelBudgetRatio, globalThis.devicePixelRatio || 1);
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
    try { bloom?.dispose(); } catch { /* Context may already be lost. */ }
    bloom = null;
    try { scenery.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
    try { actors.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
    try { rainPool.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
    try { renderer.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
  }

  return {
    pickTarget,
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
        if (activePhase === null || !animate) {
          blendPhaseLighting(targetPreset, targetPreset, 1, blendedPreset);
          blendPhaseLighting(targetPreset, targetPreset, 1, transitionFrom);
          transitionTo = targetPreset;
          transitionStartedAt = null;
        } else {
          blendPhaseLighting(blendedPreset, blendedPreset, 1, transitionFrom);
          transitionTo = targetPreset;
          transitionStartedAt = animationSeconds;
        }
        activePhase = phaseName;
      }

      if (transitionStartedAt !== null) {
        if (!animate) {
          blendPhaseLighting(transitionTo, transitionTo, 1, blendedPreset);
          transitionStartedAt = null;
        } else {
          const linear = Math.min(1, Math.max(0, (animationSeconds - transitionStartedAt) / LIGHTING_TRANSITION_SECONDS));
          const eased = linear * linear * (3 - 2 * linear);
          blendPhaseLighting(transitionFrom, transitionTo, eased, blendedPreset);
          if (linear >= 1) transitionStartedAt = null;
        }
      }
      const preset = weatherState?.weights
        ? applyWeatherToLighting(blendedPreset, weatherState.weights, weatheredPreset)
        : blendedPreset;

      fog.color.setHex(preset.fogColor);
      fog.density = preset.fogDensity;
      hemiLight.color.setHex(preset.hemiSky);
      hemiLight.groundColor.setHex(preset.hemiGround);
      hemiLight.intensity = preset.hemiIntensity;

      sunLight.color.setHex(preset.sunColor);
      sunLight.intensity = preset.sunIntensity;
      sunLight.target.position.set(position.x, elevation, position.z);
      sunLight.position.set(
        position.x + preset.sunDir[0] * 48,
        elevation + preset.sunDir[1] * 48,
        position.z + preset.sunDir[2] * 48,
      );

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
          bloom.render(scene, camera, preset.exposure, bloomStrength);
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

      return { project: point => projectPoint(matrix, point) };
    },
    dispose,
  };
}
