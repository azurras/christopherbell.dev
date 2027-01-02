/** West Ronfaure atmosphere: foliage wind/translucency, banner cloth ripples, pine-glade sunbeams, night fireflies, and cloud shadows. */
import * as THREE from './vendor/three.module.min.js';
import { streamCenter, terrainHeight } from './survive-world-art.js';

export const FIREFLY_POOL_COUNT = 24;
export const SUNBEAM_POOL_COUNT = 10;

const TAU = Math.PI * 2;
const SUNBEAM_GLADE_SPOTS = Object.freeze([
  Object.freeze([-10.5, -14.0, 4.2, 16.5]),
  Object.freeze([9.8, -16.5, 3.8, 15.8]),
  Object.freeze([-14.2, -23.5, 4.4, 17.5]),
  Object.freeze([12.6, -25.0, 4.0, 16.2]),
  Object.freeze([-19.5, -11.0, 4.6, 18.0]),
  Object.freeze([18.4, -7.5, 3.9, 15.5]),
  Object.freeze([-8.2, -31.5, 3.7, 15.0]),
  Object.freeze([11.4, -33.0, 4.1, 16.4]),
  Object.freeze([-16.8, 8.5, 4.0, 15.6]),
  Object.freeze([15.2, 12.0, 3.8, 15.2]),
]);

function clampUnit(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

/** Scale wind strength smoothly from calm clear weather (0.35) up to stormy rain (1.45). */
export function computeWindStrength(rainWeight, overcast) {
  return 0.35 + clampUnit(rainWeight) * 0.85 + clampUnit(overcast) * 0.25;
}

/** Compute drifting cloud-shadow UV offset locked to animation seconds and weather overcast. */
export function computeCloudShadowOffset(timeSeconds, overcast, out = { x: 0, y: 0 }) {
  const safeTime = Number.isFinite(timeSeconds) ? timeSeconds : 0;
  const speedScale = 1.0 + clampUnit(overcast) * 0.35;
  out.x = safeTime * 0.009 * speedScale;
  out.y = -safeTime * 0.0055 * speedScale;
  return out;
}

/** Patch a tree foliage MeshStandardMaterial with wind sway and warm golden-green backlit translucency. */
export function applyFoliageWindAndTranslucency(material, foliageUniforms, cacheKey) {
  material.customProgramCacheKey = () => cacheKey;
  material.userData.foliageCacheKey = cacheKey;
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = foliageUniforms.uTime;
    shader.uniforms.uWind = foliageUniforms.uWind;
    shader.uniforms.uSunDir = foliageUniforms.uSunDir;
    shader.uniforms.uSunColor = foliageUniforms.uSunColor;
    shader.uniforms.uTranslucency = foliageUniforms.uTranslucency;
    shader.vertexShader = `uniform float uTime;
uniform float uWind;
varying vec3 vFoliageWorldPos;
${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       #ifdef USE_INSTANCING
         float treePhase = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.29;
       #else
         float treePhase = modelMatrix[3].x * 0.37 + modelMatrix[3].z * 0.29;
       #endif
       float swayWeight = smoothstep(-0.8, 5.2, position.y) * 0.78 + 0.22;
       float gust = sin(uTime * 1.35 + treePhase) + 0.45 * sin(uTime * 2.85 + treePhase * 1.9 + position.x * 0.8);
       float flutter = cos(uTime * 1.75 + treePhase * 1.3 + position.z * 0.9) * 0.55;
       transformed.x += gust * 0.085 * uWind * swayWeight;
       transformed.z += flutter * 0.065 * uWind * swayWeight;
       #ifdef USE_INSTANCING
         vFoliageWorldPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
       #else
         vFoliageWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
       #endif`,
    );
    shader.fragmentShader = `uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uTranslucency;
varying vec3 vFoliageWorldPos;
${shader.fragmentShader}`.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
       vec3 foliageViewDir = normalize(cameraPosition - vFoliageWorldPos);
       float backLit = pow(max(dot(-foliageViewDir, normalize(uSunDir)), 0.0), 3.0);
       vec3 leafSunTint = uSunColor * vec3(0.95, 1.06, 0.56);
       reflectedLight.directDiffuse += leafSunTint * backLit * 0.34 * uTranslucency;`,
    );
  };
  return material;
}

/** Build a UV-pinned cloth banner material that ripples downward from its rod and scales with wind. */
export function createBannerMaterial(baseOptions, bannerUniforms, cacheKey, pinUvTop) {
  const material = new THREE.MeshStandardMaterial(baseOptions);
  const pinUvTopUniform = { value: pinUvTop ? 1.0 : 0.0 };
  material.customProgramCacheKey = () => cacheKey;
  material.userData.bannerCacheKey = cacheKey;
  material.userData.pinUvTop = Boolean(pinUvTop);
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = bannerUniforms.uTime;
    shader.uniforms.uWind = bannerUniforms.uWind;
    shader.uniforms.uPinUvTop = pinUvTopUniform;
    shader.vertexShader = `uniform float uTime;
uniform float uWind;
uniform float uPinUvTop;
${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       #ifdef USE_UV
         float bannerHang = uPinUvTop > 0.5 ? clamp(1.0 - uv.y, 0.0, 1.0) : clamp(uv.y, 0.0, 1.0);
         float bannerAcross = uv.x;
       #else
         float bannerHang = clamp((0.62 - position.y) / 1.24, 0.0, 1.0);
         float bannerAcross = position.x;
       #endif
       float waveMain = sin(uTime * 3.1 - bannerHang * 5.6 + bannerAcross * 1.8);
       float waveRipple = sin(uTime * 5.4 - bannerHang * 10.2 + bannerAcross * 3.4) * 0.32;
       float drape = bannerHang * bannerHang;
       transformed.z += (waveMain + waveRipple) * 0.14 * uWind * drape;
       transformed.x += sin(uTime * 2.1 - bannerHang * 3.8) * 0.035 * uWind * drape;`,
    );
  };
  return material;
}

function buildSunbeamPool() {
  const group = new THREE.Group();
  group.name = 'PineGladeSunbeams';
  group.userData.pickable = false;

  const uniforms = {
    uOpacity: { value: 0.0 },
    uTime: { value: 0.0 },
    uSunColor: { value: new THREE.Color(0xfff4d4) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform float uTime;
      uniform vec3 uSunColor;
      varying vec2 vUv;
      void main() {
        float across = pow(max(0.0, sin(vUv.x * 3.14159265)), 2.2);
        float vertical = smoothstep(0.0, 0.24, vUv.y) * smoothstep(1.0, 0.56, vUv.y);
        float streak = 0.72 + 0.28 * sin(vUv.x * 16.0 + uTime * 0.22);
        float alpha = across * vertical * streak * uOpacity;
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(uSunColor * alpha, alpha);
      }
    `,
  });

  const beams = [];
  for (let index = 0; index < SUNBEAM_POOL_COUNT; index++) {
    const [gx, gz, width, height] = SUNBEAM_GLADE_SPOTS[index];
    const groundY = terrainHeight(gx, gz);
    const geometry = new THREE.PlaneGeometry(width, height, 1, 1);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(gx, groundY + height * 0.44, gz);
    mesh.rotation.y = (index % 3) * 0.48 - 0.42;
    mesh.rotation.z = 0.28;
    mesh.userData.pickable = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    beams.push(mesh);
  }
  group.visible = false;

  return { group, beams, material, uniforms };
}

function buildFireflyPool() {
  const positions = new Float32Array(FIREFLY_POOL_COUNT * 3);
  const colors = new Float32Array(FIREFLY_POOL_COUNT * 3);
  const phases = new Float32Array(FIREFLY_POOL_COUNT);
  const seeds = [];
  const goldenColor = new THREE.Color(0xffe384);
  const warmAmberColor = new THREE.Color(0xffc966);

  for (let index = 0; index < FIREFLY_POOL_COUNT; index++) {
    const nearCreek = index < 14;
    let baseX;
    let baseZ;
    if (nearCreek) {
      baseX = -12.5 + (index / 13) * 25;
      baseZ = streamCenter(baseX) + (index % 2 === 0 ? -1 : 1) * (1.6 + (index % 4) * 0.72);
    } else {
      const foliageIndex = index - 14;
      const side = foliageIndex % 2 === 0 ? -1 : 1;
      if (foliageIndex < 6) {
        // Drift low among the lush ferns and shrubs on the two flanking camp hills.
        baseX = side * (7.2 + (foliageIndex % 3) * 2.1);
        baseZ = -10.5 - (foliageIndex % 3) * 2.6;
      } else {
        const angle = foliageIndex * 2.39996 + 0.5;
        const radius = 13.5 + (foliageIndex % 4) * 3.4;
        baseX = Math.cos(angle) * radius;
        baseZ = Math.sin(angle) * radius;
      }
    }
    const baseY = terrainHeight(baseX, baseZ) + 0.42 + (index % 4) * 0.2;
    const phase = (index * 0.417) % 1;
    seeds.push({
      baseX,
      baseY,
      baseZ,
      phase,
      driftX: 0.36 + (index % 3) * 0.16,
      driftZ: 0.32 + (index % 4) * 0.14,
      bobHeight: 0.16 + (index % 3) * 0.08,
      speed: 0.48 + (index % 5) * 0.07,
    });
    positions[index * 3] = baseX;
    positions[index * 3 + 1] = baseY;
    positions[index * 3 + 2] = baseZ;
    const tint = index % 3 === 0 ? warmAmberColor : goldenColor;
    colors[index * 3] = tint.r;
    colors[index * 3 + 1] = tint.g;
    colors[index * 3 + 2] = tint.b;
    phases[index] = phase * TAU;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const uniforms = {
    uOpacity: { value: 0.0 },
    uTime: { value: 0.0 },
    uPulse: { value: 0.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true,
    vertexShader: `
      attribute float aPhase;
      uniform float uTime;
      uniform float uPulse;
      varying vec3 vColor;
      varying float vTwinkle;
      void main() {
        vColor = color;
        float twinkle = 0.5 + 0.5 * sin(uTime * 2.4 + aPhase);
        vTwinkle = mix(0.72, 0.22 + 0.78 * twinkle, uPulse);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp((5.0 + 3.2 * vTwinkle) * (18.0 / max(5.0, -mvPosition.z)), 1.6, 8.5);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vTwinkle;
      void main() {
        float dist = length(gl_PointCoord - vec2(0.5));
        float core = smoothstep(0.16, 0.0, dist);
        float halo = pow(smoothstep(0.46, 0.0, dist), 2.6);
        float alpha = (core * 0.92 + halo * 0.34) * vTwinkle * uOpacity;
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(vColor * (1.05 + core * 0.65), alpha);
      }
    `,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'NightFireflies';
  points.userData.pickable = false;
  points.frustumCulled = false;
  points.visible = false;

  return { points, geometry, material, uniforms, seeds };
}

/** Build bounded daylight forest sunbeams, night fireflies, and synchronized cloud-shadow state. */
export function createRonfaureAtmosphere() {
  const group = new THREE.Group();
  group.name = 'RonfaureAtmosphere';
  group.userData.pickable = false;

  const sunbeamPool = buildSunbeamPool();
  const fireflyPool = buildFireflyPool();
  const cloudShadowOffset = { x: 0, y: 0 };
  group.add(sunbeamPool.group, fireflyPool.points);
  let disposed = false;

  return {
    group,
    sunbeamPool: { count: SUNBEAM_POOL_COUNT, object: sunbeamPool.group, uniforms: sunbeamPool.uniforms },
    fireflyPool: { count: FIREFLY_POOL_COUNT, object: fireflyPool.points, uniforms: fireflyPool.uniforms },
    cloudShadowOffset,
    update(timeSeconds, preset, animate, weatherState = null) {
      if (disposed || !preset) return;
      const safeTime = animate && Number.isFinite(timeSeconds) ? timeSeconds : 0;
      const overcast = clampUnit(weatherState?.overcast ?? 0);
      const stars = clampUnit(preset.stars ?? 0);

      computeCloudShadowOffset(safeTime, overcast, cloudShadowOffset);

      // Sunbeams appear in clear DAY/DUSK skies and vanish smoothly at overcast or NIGHT.
      const clearFactor = Math.max(0, 1 - overcast * 1.15);
      const daylightFactor = stars < 0.5 ? Math.max(0, 1 - stars * 1.8) : 0;
      const beamOpacity = clearFactor * daylightFactor * 0.14;
      sunbeamPool.uniforms.uTime.value = safeTime;
      sunbeamPool.uniforms.uOpacity.value = beamOpacity;
      sunbeamPool.uniforms.uSunColor.value.setHex(preset.sunColor ?? 0xfff4d4);
      const sunDirX = Array.isArray(preset.sunDir) ? preset.sunDir[0] : 0.58;
      const sunSlant = Math.max(-0.42, Math.min(0.42, sunDirX * 0.46));
      for (const beam of sunbeamPool.beams) {
        beam.rotation.z = sunSlant;
      }
      sunbeamPool.group.visible = beamOpacity > 0.005;

      // Night fireflies emerge gently along the creek bank and hillside foliage during NIGHT; static under reduced motion.
      const nightFactor = clampUnit((stars - 0.35) / 0.5);
      fireflyPool.uniforms.uTime.value = safeTime;
      fireflyPool.uniforms.uOpacity.value = nightFactor * 0.78;
      fireflyPool.uniforms.uPulse.value = animate ? 1.0 : 0.0;
      fireflyPool.points.visible = nightFactor > 0.01;
      if (fireflyPool.points.visible) {
        const positionAttr = fireflyPool.geometry.attributes.position;
        for (let index = 0; index < fireflyPool.seeds.length; index++) {
          const seed = fireflyPool.seeds[index];
          const phase = safeTime * seed.speed + seed.phase * TAU;
          const offsetX = animate ? Math.sin(phase) * seed.driftX : 0;
          const offsetY = animate ? Math.sin(phase * 1.7 + 0.6) * seed.bobHeight : 0;
          const offsetZ = animate ? Math.cos(phase * 0.85) * seed.driftZ : 0;
          positionAttr.setXYZ(index, seed.baseX + offsetX, seed.baseY + offsetY, seed.baseZ + offsetZ);
        }
        positionAttr.needsUpdate = true;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const beam of sunbeamPool.beams) {
        beam.geometry.dispose();
      }
      sunbeamPool.material.dispose();
      fireflyPool.geometry.dispose();
      fireflyPool.material.dispose();
    },
  };
}
