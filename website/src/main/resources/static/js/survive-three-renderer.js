/** Vendored Three.js WebGL renderer for West Ronfaure: shadows, sky, mist, bloom, and raycast picking. */
import * as THREE from './vendor/three.module.min.js';
import { createThreeActors } from './survive-three-actors.js';
import { createThreeScenery } from './survive-three-scenery.js';
import { groundHeight, WAYSTATION_LANTERN } from './survive-world-art.js';
import { cameraMatrix, projectPoint } from './survive-world-model.js';

/** Phase lighting presets inspired by Final Fantasy XI West Ronfaure. */
export const PHASE_LIGHTING = Object.freeze({
  DAY: Object.freeze({
    skyTop: 0x4b7cb8,
    skyHorizon: 0xd0e2ea,
    cloudColor: 0xf7f5ec,
    sunColor: 0xfff3cb,
    sunIntensity: 2.35,
    sunDir: [-0.46, 0.52, -0.72],
    hemiSky: 0x9ec6eb,
    hemiGround: 0x616b3b,
    hemiIntensity: 1.08,
    fogColor: 0xc2d4db,
    fogDensity: 0.0088,
    exposure: 1.08,
    fireIntensity: 1.1,
    lanternIntensity: 0.0,
    stars: 0.0,
  }),
  DUSK: Object.freeze({
    skyTop: 0x414878,
    skyHorizon: 0xde8e62,
    cloudColor: 0xf7b98f,
    sunColor: 0xffac64,
    sunIntensity: 1.95,
    sunDir: [-0.78, 0.24, -0.58],
    hemiSky: 0x9c7b96,
    hemiGround: 0x543e29,
    hemiIntensity: 0.85,
    fogColor: 0xb77d66,
    fogDensity: 0.0112,
    exposure: 1.04,
    fireIntensity: 2.6,
    lanternIntensity: 1.2,
    stars: 0.22,
  }),
  NIGHT: Object.freeze({
    skyTop: 0x0c142c,
    skyHorizon: 0x263554,
    cloudColor: 0x2d3e60,
    sunColor: 0xaac4f0,
    sunIntensity: 0.85,
    sunDir: [0.46, 0.52, -0.72],
    hemiSky: 0x415684,
    hemiGround: 0x1e2920,
    hemiIntensity: 0.72,
    fogColor: 0x1b263d,
    fogDensity: 0.0132,
    exposure: 1.02,
    fireIntensity: 4.2,
    lanternIntensity: 3.4,
    stars: 1.0,
  }),
});

/** Half-resolution separable soft bloom pass with ACES Filmic + sRGB applied once at output. */
function createBloomPipeline(renderer, width, height) {
  const halfW = Math.max(2, Math.floor(width / 2));
  const halfH = Math.max(2, Math.floor(height / 2));
  const opts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat };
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
    uniforms: { tScene: { value: sceneTarget.texture }, uThreshold: { value: 0.78 } },
    vertexShader: vert,
    fragmentShader: `
      uniform sampler2D tScene;
      uniform float uThreshold;
      varying vec2 vUv;
      void main() {
        vec3 col = texture2D(tScene, vUv).rgb;
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float soft = smoothstep(uThreshold, uThreshold + 0.45, lum);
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
      uBloomStrength: { value: 0.28 },
      uExposure: { value: 1.08 },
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
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 110;
  const shadowSpan = 28;
  sunLight.shadow.camera.left = -shadowSpan;
  sunLight.shadow.camera.right = shadowSpan;
  sunLight.shadow.camera.top = shadowSpan;
  sunLight.shadow.camera.bottom = -shadowSpan;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.04;
  scene.add(sunLight, sunLight.target);

  const fireLight = new THREE.PointLight(0xff8a36, PHASE_LIGHTING.DAY.fireIntensity, 16, 1.6);
  fireLight.position.set(4, 1.45, 0);
  scene.add(fireLight);

  const lanternLight = new THREE.PointLight(0xffa44c, 0, 14, 1.5);
  lanternLight.position.set(...WAYSTATION_LANTERN);
  scene.add(lanternLight);

  const scenery = createThreeScenery(canvas.ownerDocument);
  const actors = createThreeActors(canvas.ownerDocument, scenery.glowTexture);
  scene.add(scenery.group, actors.group);

  let bloom = null;
  let bloomFailed = false;
  let lastWidth = 0;
  let lastHeight = 0;
  let disposed = false;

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
    try { renderer.dispose(); } catch { /* Ignore lost-context disposal errors. */ }
  }

  return {
    pickTarget,
    draw(position, yaw, state, others, animationSeconds, wildlife, enemy, gesture, cameraZoom = 1, counter, defeatedEnemy, fieldTargetId) {
      if (disposed) return { project: () => ({ x: 0, y: 0, visible: false }) };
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
      const preset = PHASE_LIGHTING[state?.phase] ?? PHASE_LIGHTING.DAY;
      const animate = Boolean(position.animate);

      // Update atmosphere & lights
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

      const fireFlicker = animate ? 0.88 + 0.18 * Math.sin(animationSeconds * 7.2) : 1;
      fireLight.intensity = preset.fireIntensity * fireFlicker;
      lanternLight.intensity = preset.lanternIntensity;

      scenery.update(animationSeconds, preset, animate);
      actors.sync(position, yaw, state, others, animationSeconds, wildlife, enemy, gesture, counter, defeatedEnemy, fieldTargetId);

      // Render via custom half-res bloom pass, falling back safely to direct render.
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
          const bloomStrength = state?.phase === 'NIGHT' ? 0.36 : state?.phase === 'DUSK' ? 0.32 : 0.20;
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
