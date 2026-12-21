/** Native WebGL renderer for the island terrain, adventurers and landmarks. */
import { groundHeight, islandMesh, meshBuilder, MESH_VERTEX_FLOATS, SKY_MATERIAL, WAYSTATION_LANTERN } from './survive-world-art.js';
import { createIslandMaterials } from './survive-world-materials.js';
import { drawBoat, drawCampFlame, drawShelter } from './survive-world-props.js';
import { actionPose, combatStance, hitRecoil } from './survive-action-pose.js';
import { prepareActorArt } from './survive-authored-actors.js';
import { createDynamicMesh } from './survive-dynamic-mesh.js';
import { cameraMatrix, enemyFacing, fishingHeading, projectPoint } from './survive-world-model.js';
import { fetchJson } from './lib/util.js';

const VERTEX_SHADER = `
attribute vec3 position;
attribute vec3 color;
attribute float material;
attribute vec2 texCoord;
uniform mat4 camera;
varying vec3 tint;
varying vec3 surface;
varying float depth;
varying float surfaceMaterial;
varying vec2 uv;
void main() {
  gl_Position = camera * vec4(position, 1.0);
  tint = color;
  surface = position;
  depth = gl_Position.w;
  surfaceMaterial = material;
  uv = texCoord;
}`;

const RAIDER_CLOTH = [0.47, 0.16, 0.12];
const RAIDER_ARMOR_TINT = [1.20, 0.67, 0.57];
export const GLOW_MATERIAL = 16.5;
const FRAGMENT_SHADER = `
precision mediump float;
varying vec3 tint;
varying vec3 surface;
varying float depth;
varying float surfaceMaterial;
varying vec2 uv;
uniform float daylight;
uniform float dusk;
uniform float night;
uniform vec3 sky;
uniform vec3 waystationLantern;
uniform float time;
uniform float fireTime;
uniform float pickCode;
uniform sampler2D grassTile;
uniform sampler2D earthTile;
uniform sampler2D stoneTile;
uniform sampler2D barkTile;
uniform sampler2D foliageCard;
uniform sampler2D actorAtlas;
uniform sampler2D authoredActorAtlas;
float grain(vec3 cell) {
  return fract(sin(dot(mod(cell, 79.0), vec3(13.7, 27.1, 9.3))) * 137.2);
}
float cloudNoise(vec2 point) {
  vec2 cell = floor(point);
  vec2 blend = smoothstep(0.0, 1.0, fract(point));
  float rowA = mix(grain(vec3(cell, 4.0)), grain(vec3(cell + vec2(1.0, 0.0), 4.0)), blend.x);
  float rowB = mix(grain(vec3(cell + vec2(0.0, 1.0), 4.0)), grain(vec3(cell + vec2(1.0), 4.0)), blend.x);
  return mix(rowA, rowB, blend.y);
}
float flameTongue(vec2 point, float offset, float width, float height, float phase) {
  float rise = clamp(point.y / height, 0.0, 1.0);
  float bend = rise * (0.13 * sin(phase + rise * 5.0) + 0.08);
  float edge = width * (1.0 - rise * 0.91);
  return (1.0 - smoothstep(edge * 0.32, edge, abs(point.x - offset - bend)))
    * (1.0 - smoothstep(height * 0.62, height, point.y)) * smoothstep(0.0, 0.08, point.y);
}
float spark(vec2 point, float seed) {
  float rise = fract(fireTime * 0.59 + seed);
  vec2 ember = vec2(0.19 * sin(seed * 25.0 + rise * 5.0), 0.28 + rise * 0.68);
  return (1.0 - smoothstep(0.004, 0.022, length((point - ember) * vec2(1.0, 1.6))))
    * sin(rise * 3.14159);
}
vec3 lightBySky(vec3 color) {
  vec3 dayTint = vec3(1.06, 1.02, 0.94);
  vec3 duskTint = vec3(1.12, 0.80, 0.62);
  vec3 nightTint = vec3(0.66, 0.82, 1.24);
  vec3 phaseTint = mix(mix(dayTint, duskTint, dusk), nightTint, night);
  return color * daylight * phaseTint;
}
vec3 applyMist(vec3 color, float surfaceY, float dist) {
  vec3 dayMist = mix(sky, vec3(0.76, 0.84, 0.92), 0.18);
  vec3 duskMist = mix(sky, vec3(0.84, 0.58, 0.44), 0.25);
  vec3 nightMist = mix(sky, vec3(0.14, 0.20, 0.34), 0.32);
  vec3 mistColor = mix(mix(dayMist, duskMist, dusk), nightMist, night);
  float distanceMist = smoothstep(22.0, 116.0, dist);
  float groundHaze = exp(-max(0.0, surfaceY + 0.3) * 0.24) * smoothstep(12.0, 62.0, dist) * mix(0.24, 0.14, night);
  return mix(color, mistColor, clamp(distanceMist + groundHaze, 0.0, 1.0));
}
vec3 shadeGateStream() {
  // Advance both wave layers downstream and keep their phase continuous across the clock wrap.
  float cycle = time * (6.283185 / 120.0);
  float crossCurrent = uv.x;
  float waterDepth = uv.y;
  float eddies = cloudNoise(vec2(surface.x * 0.75, crossCurrent * 2.2));
  float longRipple = sin(7.1 * surface.x + 4.2 * crossCurrent + eddies * 1.65 - cycle * 61.0);
  float shortRipple = sin(13.6 * surface.x - 2.4 * crossCurrent - cycle * 103.0);
  float longCrest = smoothstep(0.70, 0.98, longRipple) * (0.24 + eddies * 0.76);
  float shortCrest = smoothstep(0.77, 0.99, shortRipple) * smoothstep(0.31, 0.75, eddies);
  float shallow = 1.0 - smoothstep(0.02, 0.23, waterDepth);
  vec2 refraction = vec2(longRipple, shortRipple) * 0.035;
  vec3 bed = texture2D(stoneTile, (surface.xz + refraction) * 0.52).rgb;
  vec3 water = mix(vec3(0.065, 0.213, 0.205), bed * vec3(0.67, 0.85, 0.75), shallow * 0.82);
  water *= 0.90 + eddies * 0.21 + longRipple * 0.08;
  float crests = (longCrest * 0.39 + shortCrest * 0.18) * (1.0 - smoothstep(12.0, 28.0, depth));
  float sunGlint = pow(max(0.0, longCrest * shortCrest), 1.4) * mix(0.65, 0.22, night);
  float reflectedSky = 0.10 + crests * (1.0 - shallow * 0.55);
  float bankFroth = shallow * shallow * smoothstep(0.48, 0.77, eddies) * (0.08 + 0.3 * longCrest);
  water = mix(lightBySky(water), sky, reflectedSky + bankFroth);
  water += mix(vec3(1.0, 0.95, 0.78), vec3(0.70, 0.82, 1.0), night) * sunGlint;
  // The timber deck dims both the bed and the glints where it covers the channel.
  float underDeck = 1.0 - smoothstep(1.42, 2.30, abs(surface.x + 0.36));
  return water * (1.0 - underDeck * 0.46);
}
void shadeSurface() {
  if (surfaceMaterial > ${(GLOW_MATERIAL - 0.5).toFixed(1)}) {
    if (uv.x < 0.0) {
      // Target chevron uses solid luminous shading with subtle pulse.
      gl_FragColor = vec4(tint, clamp(uv.y, 0.0, 1.0));
      return;
    }
    vec2 centered = uv - vec2(0.5);
    float dist = length(centered) * 2.0;
    float alpha = (1.0 - smoothstep(0.08, 1.0, dist)) * 0.88;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(tint * (1.15 - dist * 0.35), alpha);
    return;
  }
  if (surfaceMaterial > 10.0 && surfaceMaterial < 11.0) {
    vec2 point = vec2(uv.x - 0.5, uv.y);
    float pulse = fireTime * 6.0;
    float body = max(flameTongue(point, -0.16, 0.20, 0.54 + 0.10 * sin(pulse), pulse),
      flameTongue(point, 0.13, 0.19, 0.49 + 0.09 * sin(pulse + 2.1), pulse + 2.1));
    float core = flameTongue(point, -0.02, 0.20, 0.64 + 0.08 * sin(pulse + 4.2), pulse + 4.2);
    float embers = max(spark(point, 0.18), spark(point, 0.68));
    float alpha = max(max(body * 0.81, core), embers);
    if (alpha < 0.025) discard;
    vec3 flame = mix(vec3(1.0, 0.23, 0.035), vec3(1.0, 0.91, 0.52), max(embers, core * (1.0 - point.y)));
    gl_FragColor = vec4(flame, alpha);
    return;
  }
  if (surfaceMaterial > 9.0 && surfaceMaterial < 10.0) {
    if (uv.x >= 0.99) discard;
    gl_FragColor = vec4(tint, (1.0 - uv.x) * 0.48);
    return;
  }
  if (surfaceMaterial > ${(SKY_MATERIAL - 0.5).toFixed(1)}) {
    float elevation = smoothstep(0.0, 105.0, surface.y);
    vec3 zenith = sky * mix(vec3(0.54, 0.74, 1.12), vec3(0.36, 0.42, 0.82), dusk);
    vec2 cloudPosition = surface.xz * 0.025 + vec2(0.008, -0.004) * time;
    float cloudShape = cloudNoise(cloudPosition) * 0.73 + cloudNoise(cloudPosition * 2.3) * 0.27;
    float cloud = smoothstep(0.52, 0.74, cloudShape) * smoothstep(0.0, 28.0, surface.y);
    vec3 cloudColor = mix(mix(vec3(0.95, 0.94, 0.91), vec3(0.98, 0.76, 0.58), dusk), sky * 1.18, night);
    vec3 skyGradient = mix(sky, zenith, elevation);
    vec3 skyDir = normalize(surface);
    vec3 orbDir = normalize(mix(mix(vec3(-0.42, 0.44, -0.79), vec3(-0.78, 0.19, -0.59), dusk), vec3(0.45, 0.46, -0.77), night));
    float orbCos = max(0.0, dot(skyDir, orbDir));
    float orbDisc = smoothstep(0.9965, 0.9985, orbCos);
    float orbHalo = pow(orbCos, mix(14.0, 8.0, dusk)) * mix(0.42, 0.28, night);
    vec3 orbColor = mix(mix(vec3(1.0, 0.96, 0.82), vec3(1.0, 0.66, 0.36), dusk), vec3(0.84, 0.90, 1.0), night);
    skyGradient += orbColor * (orbDisc * 0.85 + orbHalo);
    float horizonGlow = (1.0 - smoothstep(0.0, 40.0, surface.y));
    skyGradient += mix(mix(vec3(0.10, 0.08, 0.02), vec3(0.22, 0.11, 0.04), dusk), vec3(0.04, 0.055, 0.095), night) * horizonGlow;
    gl_FragColor = vec4(mix(skyGradient, cloudColor, cloud * 0.82), 1.0);
    return;
  }
  if (surfaceMaterial > 14.0) {
    vec3 lamp = mix(tint * daylight, vec3(0.98, 0.67, 0.30), night);
    gl_FragColor = vec4(applyMist(lamp, surface.y, depth), 1.0);
    return;
  }
  if (surfaceMaterial > 13.0) {
    gl_FragColor = vec4(applyMist(shadeGateStream(), surface.y, depth), 1.0);
    return;
  }
  float textureDetail = grain(floor(surface * 9.0)) * 0.14 + grain(floor(surface * 2.5)) * 0.13;
  vec3 albedo = tint * (0.88 + textureDetail);
  if (surfaceMaterial > 11.0) {
    albedo = tint * texture2D(authoredActorAtlas, uv).rgb;
  } else if (surfaceMaterial > 5.0) {
    float index = floor(surfaceMaterial) - 5.0;
    vec2 offset = vec2(mod(index, 2.0), floor(index / 2.0)) * 0.5;
    vec3 detail = texture2D(actorAtlas, offset + 0.015 + clamp(uv, 0.0, 1.0) * 0.47).rgb;
    float grainLight = dot(detail, vec3(0.299, 0.587, 0.114));
    albedo = albedo * (0.66 + grainLight * 1.12) + detail * 0.13;
  } else if (surfaceMaterial > 4.0) {
    vec4 leaves = texture2D(foliageCard, uv);
    if (leaves.a < 0.45) discard;
    albedo = leaves.rgb * (vec3(0.38, 0.46, 0.40) + tint * 0.67);
  } else if (surfaceMaterial > 3.7) {
    vec3 bark = texture2D(barkTile, uv).rgb;
    albedo = bark * (vec3(0.35) + tint * 2.40);
  } else if (surfaceMaterial > 3.0) {
    albedo = mix(albedo, texture2D(barkTile, uv * vec2(0.73, 0.32)).rgb, 0.70);
  } else if (surfaceMaterial > 2.0) {
    albedo = mix(albedo, texture2D(stoneTile, uv / 2.7).rgb * 0.86, 0.72);
  } else if (surfaceMaterial > 0.5) {
    vec3 grass = texture2D(grassTile, uv / 3.3).rgb;
    vec3 path = texture2D(earthTile, uv / 4.1).rgb;
    vec3 ground = mix(grass, path, clamp((surfaceMaterial - 1.0) / 0.9, 0.0, 1.0));
    ground *= clamp(tint.g * 2.6 + 0.15, 0.50, 1.13);
    albedo = mix(albedo, ground, 0.67);
  }
  if (surfaceMaterial > 0.5 && surfaceMaterial < 2.0) {
    float wetSand = smoothstep(75.8, 79.0, length(surface.xz));
    albedo *= mix(vec3(1.0), vec3(0.58, 0.64, 0.65), wetSand);
  }
  vec3 lit = lightBySky(albedo);
  if (abs(surface.x - 4.0) < 3.4 && abs(surface.z) < 3.4 && surface.y < 2.6) {
    float firelight = 1.0 - smoothstep(0.35, 3.4, distance(surface, vec3(4.0, 0.45, 0.0)));
    float flicker = 0.90 + 0.10 * sin(fireTime * 6.0);
    lit += albedo * vec3(0.82, 0.37, 0.11) * firelight * flicker * (1.42 - daylight);
  }
  if (night > 0.5) {
    // The wall stops the lantern from lighting the back of the building.
    vec3 fromLamp = surface - waystationLantern;
    if (fromLamp.z >= -0.28 && all(lessThan(abs(fromLamp), vec3(5.6)))) {
      float lamplight = 1.0 - smoothstep(0.2, 5.6, length(fromLamp));
      lit += (albedo + vec3(0.14, 0.10, 0.07)) * vec3(0.74, 0.35, 0.11) * lamplight;
    }
  }
  if (surface.y < -0.64) {
    float ripple = sin(surface.x * 1.6 + surface.z * 0.7 + time * 2.4)
      * sin(surface.z * 1.2 - surface.x * 0.4 - time * 1.8);
    float glint = pow(max(0.0, ripple), 5.0) * mix(0.28, 0.10, night);
    float foam = (1.0 - smoothstep(0.1, 1.6, abs(length(surface.xz) - 78.8))) * (0.4 + ripple * 0.3);
    lit = mix(lit * (1.0 + ripple * 0.12), lightBySky(vec3(0.62, 0.70, 0.68)), foam);
    lit += mix(vec3(1.0, 0.94, 0.78), vec3(0.72, 0.84, 1.0), night) * glint;
  }
  gl_FragColor = vec4(applyMist(lit, surface.y, depth), 1.0);
}
void main() {
  shadeSurface();
  if (pickCode > 0.0) {
    if (surfaceMaterial > ${(GLOW_MATERIAL - 0.5).toFixed(1)} || (surfaceMaterial > 9.0 && surfaceMaterial < 10.0)) discard;
    float index = pickCode - 1.0;
    gl_FragColor = vec4(mod(index, 16.0) / 15.0, floor(index / 16.0) / 15.0, 0.0, 1.0);
  }
}`;

/** Allocates GPU resources once; the caller owns draw/dispose and context-loss recovery. */
export function createWorldRenderer(canvas) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: true });
  if (!gl) throw new Error('3D graphics are unavailable on this device.');
  const shaders = [];
  const buffers = [];
  const actorRequests = new AbortController();
  const actorArt = {};
  const program = gl.createProgram();
  let materials;
  let pickBuffer;
  let pickColor;
  let pickDepth;
  function dispose() {
    actorRequests.abort();
    materials?.dispose();
    if (pickBuffer) gl.deleteFramebuffer(pickBuffer);
    if (pickColor) gl.deleteRenderbuffer(pickColor);
    if (pickDepth) gl.deleteRenderbuffer(pickDepth);
    for (const buffer of buffers) gl.deleteBuffer(buffer);
    for (const shader of shaders) gl.deleteShader(shader);
    gl.deleteProgram(program);
  }
  try {
    for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]]) {
      const shader = gl.createShader(kind);
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('The island shader could not compile.');
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('The island renderer could not start.');
    materials = createIslandMaterials(gl, canvas.ownerDocument, program);
    for (const kind of ['adventurer', 'boar', 'wolf', 'bear']) {
      fetchJson(`/images/survive/${kind}.json`, { signal: actorRequests.signal })
        .then(data => { actorArt[kind] = prepareActorArt(data, { adventurer: kind === 'adventurer' }); })
        .catch(() => { /* The procedural model remains available. */ });
    }
    const staticBuffer = gl.createBuffer();
    const actorBuffer = gl.createBuffer();
    const dynamicMesh = createDynamicMesh(gl, actorBuffer);
    const fallbackActors = meshBuilder(undefined, dynamicMesh.append);
    const authoredActors = meshBuilder(actorArt, dynamicMesh.append);
    buffers.push(staticBuffer, actorBuffer);
    let sceneryVertexCount;
    {
      const { vertices } = islandMesh();
      gl.bindBuffer(gl.ARRAY_BUFFER, staticBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
      // The draw loop only needs the count once WebGL owns the static mesh.
      sceneryVertexCount = vertices.length / MESH_VERTEX_FLOATS;
    }
    const positionAttribute = gl.getAttribLocation(program, 'position');
    const colorAttribute = gl.getAttribLocation(program, 'color');
    const materialAttribute = gl.getAttribLocation(program, 'material');
    const uvAttribute = gl.getAttribLocation(program, 'texCoord');
    const cameraUniform = gl.getUniformLocation(program, 'camera');
    const daylightUniform = gl.getUniformLocation(program, 'daylight');
    const duskUniform = gl.getUniformLocation(program, 'dusk');
    const nightUniform = gl.getUniformLocation(program, 'night');
    gl.uniform3fv(gl.getUniformLocation(program, 'waystationLantern'), WAYSTATION_LANTERN);
    const skyUniform = gl.getUniformLocation(program, 'sky');
    const timeUniform = gl.getUniformLocation(program, 'time');
    const fireTimeUniform = gl.getUniformLocation(program, 'fireTime');
    const pickUniform = gl.getUniformLocation(program, 'pickCode');
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const vertexBytes = MESH_VERTEX_FLOATS * Float32Array.BYTES_PER_ELEMENT;
    const attributes = [[positionAttribute, 3, 0], [colorAttribute, 3, 12], [materialAttribute, 1, 24], [uvAttribute, 2, 28]];
    function drawBuffer(buffer, count, first = 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      for (const [attribute, components, offset] of attributes) {
        gl.enableVertexAttribArray(attribute);
        gl.vertexAttribPointer(attribute, components, gl.FLOAT, false, vertexBytes, offset);
      }
      gl.drawArrays(gl.TRIANGLES, first, count);
    }
    const pickRanges = [];
    function recordBody(id, first) {
      pickRanges.push({ id, first, end: dynamicMesh.vertexCount });
    }
    // Replay the last frame into one pixel on click. The depth buffer and foliage cutouts
    // select the visible surface, including where two animals overlap.
    function pickTarget(clientX, clientY) {
      if (!pickRanges.length) return null;
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor((clientX - rect.left) * canvas.width / rect.width);
      const y = canvas.height - 1 - Math.floor((clientY - rect.top) * canvas.height / rect.height);
      if (!(x >= 0 && x < canvas.width && y >= 0 && y < canvas.height)) return null;
      if (!pickBuffer) {
        pickBuffer = gl.createFramebuffer();
        pickColor = gl.createRenderbuffer();
        pickDepth = gl.createRenderbuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, pickBuffer);
        gl.bindRenderbuffer(gl.RENDERBUFFER, pickColor);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA4, 1, 1);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, pickColor);
        gl.bindRenderbuffer(gl.RENDERBUFFER, pickDepth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, 1, 1);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, pickDepth);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, pickBuffer);
      try {
        gl.viewport(-x, -y, canvas.width, canvas.height);
        gl.disable(gl.BLEND);
        gl.disable(gl.DITHER);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform1f(pickUniform, 1);
        drawBuffer(staticBuffer, sceneryVertexCount);
        let first = 0;
        for (const [index, range] of pickRanges.entries()) {
          if (range.first > first) drawBuffer(actorBuffer, range.first - first, first);
          gl.uniform1f(pickUniform, index + 2);
          drawBuffer(actorBuffer, range.end - range.first, range.first);
          gl.uniform1f(pickUniform, 1);
          first = range.end;
        }
        if (first < dynamicMesh.vertexCount) drawBuffer(actorBuffer, dynamicMesh.vertexCount - first, first);
        const pixel = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return pickRanges[Math.round(pixel[0] / 17) + 16 * Math.round(pixel[1] / 17) - 1]?.id ?? null;
      } finally {
        gl.uniform1f(pickUniform, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.enable(gl.BLEND);
        gl.enable(gl.DITHER);
      }
    }
    return {
      pickTarget,
      draw(position, yaw, state, others, animationSeconds, wildlife, enemy, gesture, cameraZoom, counter, defeatedEnemy, fieldTargetId) {
        pickRanges.length = 0;
        const pixelBudgetRatio = Math.sqrt(2200000 / Math.max(1, canvas.clientWidth * canvas.clientHeight));
        const pixelRatio = Math.min(2, pixelBudgetRatio, globalThis.devicePixelRatio || 1);
        const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
        const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
        gl.viewport(0, 0, width, height);
        const matrix = cameraMatrix(position, yaw, width / height, groundHeight(position.x, position.z), cameraZoom, groundHeight);
        const night = state.phase === 'NIGHT';
        const dusk = state.phase === 'DUSK';
        const sky = night ? [0.09, 0.13, 0.22]
          : dusk ? [0.68, 0.47, 0.38] : [0.58, 0.72, 0.86];
        gl.clearColor(...sky, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(program);
        gl.uniformMatrix4fv(cameraUniform, false, matrix);
        gl.uniform1f(daylightUniform, night ? 0.56 : dusk ? 0.82 : 1.12);
        gl.uniform1f(duskUniform, Number(dusk));
        gl.uniform1f(nightUniform, Number(night));
        gl.uniform3fv(skyUniform, sky);
        gl.uniform1f(timeUniform, animationSeconds % 120);
        gl.uniform1f(fireTimeUniform, position.animate ? animationSeconds % 120 : 0);
        drawBuffer(staticBuffer, sceneryVertexCount);
        dynamicMesh.reset();
        const actors = materials.authoredActorsReady ? authoredActors : fallbackActors;
        const stride = avatar => avatar.moving ? Math.sin(animationSeconds * 11) : 0;
        const fishingPose = position.fishing ? { kind: 'fish', progress: 0.14, weight: 0.65,
          bobberDip: position.fishing === 'bite' && position.animate
            ? 0.17 * (1 + Math.sin(animationSeconds * 14)) : 0 } : null;
        const pose = actionPose(gesture) || fishingPose
          || combatStance(state.status === 'COMBAT' && state.nextStrikeAt, state.defending)
          || (state.status === 'SLEEPING' && position.animate
            ? { kind: 'sleep', weight: Math.sin(animationSeconds * 2.6) } : null);
        const restingHeading = position.x === 0 && position.z === 0 ? Math.PI : position.heading;
        const heading = pose?.kind === 'fish' ? fishingHeading(position.x, position.z)
          : state.status === 'COMBAT' && enemy ? Math.atan2(enemy.x - position.x, enemy.z - position.z) : restingHeading;
        const playerPose = counter?.recoil ? { ...pose, recoil: counter.recoil } : pose;
        actors.avatar(position.x, position.z, heading, [0.24, 0.31, 0.42], state.status,
          pose?.kind === 'run' ? Math.sin(animationSeconds * 19) : stride(position), state.weapon, playerPose, true, animationSeconds);
        // Bound dynamic geometry in a crowded camp while drawing nearby players first.
        const nearestPlayers = others.map(other => ({ other, distance: Math.hypot(other.x - position.x, other.z - position.z) }))
          .filter(player => player.distance <= 60).sort((a, b) => a.distance - b.distance).slice(0, 24);
        for (const [index, { other, distance }] of nearestPlayers.entries()) {
          const strike = position.animate && other.strike ? actionPose({
            action: other.strike.weaponSkill ? 'WEAPON_SKILL' : 'ATTACK',
            ageSeconds: animationSeconds - other.strike.receivedAtSeconds,
          }) : null;
          const pose = strike || combatStance(other.appearance?.engaged, other.appearance?.defending);
          const recoil = position.animate && Number.isFinite(other.hitAtSeconds)
            ? hitRecoil(animationSeconds - other.hitAtSeconds) : 0;
          const combatPose = recoil ? { ...pose, recoil } : pose;
          const weapon = strike ? other.strike.weapon : other.appearance?.weapon;
          actors.avatar(other.x, other.z, other.heading, [0.34, 0.43, 0.45], other.status,
            combatPose ? 0 : stride(other), weapon, combatPose,
            index < 6 && distance < 13, animationSeconds);
        }
        const keeper = state.waystationKeeper;
        if (keeper) {
          const distance = Math.hypot(keeper.x - position.x, keeper.z - position.z);
          if (distance <= 32) {
            if (keeper.id === fieldTargetId) {
              const lockColor = position.locked ? [0.36, 0.91, 1.0] : [0.98, 0.85, 0.42];
              drawTargetRing(actors, keeper, 0.75, lockColor);
              drawTargetArrow(actors, keeper.x, groundHeight(keeper.x, keeper.z) + 2.85, keeper.z, lockColor, animationSeconds, position.animate);
            }
            const first = dynamicMesh.vertexCount;
            actors.avatar(keeper.x, keeper.z, 0, [0.32, 0.43, 0.25], 'EXPLORING', 0,
              null, null, distance < 16, animationSeconds, [0.93, 0.91, 0.76], true);
            recordBody(keeper.id, first);
          }
        }
        for (let index = 0; index < Math.min(8, state.shelters); index++) {
          const x = (index % 4) * 5 - 8;
          const z = Math.floor(index / 4) * 6 - 8;
          const y = groundHeight(x, z);
          drawShelter(actors, x, y, z);
        }
        for (let index = 0; index < Math.min(4, state.boats); index++) {
          drawBoat(actors, 5 + index * 4, 80);
        }
        for (const animal of wildlife) {
          if (animal.id === fieldTargetId) {
            const lockColor = position.locked ? [0.36, 0.91, 1.0] : [0.98, 0.85, 0.42];
            drawTargetRing(actors, animal, animal.kind === 'BEAR' ? 1.38 : 0.86, lockColor);
            drawTargetArrow(actors, animal.x, groundHeight(animal.x, animal.z) + (animal.kind === 'BEAR' ? 3.45 : 2.35),
              animal.z, lockColor, animationSeconds, position.animate);
          }
          const first = dynamicMesh.vertexCount;
          if (animal.kind === 'RAIDER') {
            actors.avatar(animal.x, animal.z, animal.heading, RAIDER_CLOTH, 'EXPLORING', stride(animal),
              'CLUB', null, true, animationSeconds, RAIDER_ARMOR_TINT);
          } else {
            actors.animal(animal.x, animal.z, animal.kind, animal.kind === 'BEAR' ? 1.6 : 1, animal.heading,
              stride(animal), 0, Math.hypot(animal.x - position.x, animal.z - position.z) < 16, animationSeconds);
          }
          if (Math.hypot(animal.x - position.x, animal.z - position.z) <= 32) recordBody(animal.id, first);
        }
        if (state.status === 'COMBAT' && enemy) {
          const scale = state.enemy === 'BEAR' ? 1.6 : 1;
          const radius = scale * 0.86;
          const ringColor = position.locked ? [0.36, 0.91, 1.0]
            : state.nextStrikeAt ? [0.95, 0.35, 0.29] : [0.98, 0.85, 0.42];
          drawTargetRing(actors, enemy, radius, ringColor);
          drawTargetArrow(actors, enemy.x, groundHeight(enemy.x, enemy.z) + (state.enemy === 'BEAR' ? 3.55 : state.enemy === 'RAIDER' ? 3.2 : 2.45),
            enemy.z, ringColor, animationSeconds, position.animate);
          const facing = enemyFacing(enemy, position, others, state.enemyAttention);
          const enemyX = enemy.x + Math.sin(facing) * (counter?.forward ?? 0);
          const enemyZ = enemy.z + Math.cos(facing) * (counter?.forward ?? 0);
          const first = dynamicMesh.vertexCount;
          if (state.enemy === 'RAIDER') {
            actors.avatar(enemyX, enemyZ, facing, RAIDER_CLOTH, 'COMBAT', stride(enemy), 'CLUB',
              counter, true, animationSeconds, RAIDER_ARMOR_TINT);
          } else {
            actors.animal(enemyX, enemyZ, state.enemy, scale, facing, stride(enemy),
              !counter && pose?.kind === 'strike' ? pose.weight : 0,
              true, animationSeconds);
          }
          recordBody(enemy.id ?? 'combat-enemy', first);
          if (position.combatEffect) drawCombatEffect(actors, enemyX, enemyZ, state.enemy, position.combatEffect, yaw);
        }
        if (defeatedEnemy) {
          const { x, z, kind, heading, fall } = defeatedEnemy;
          if (kind === 'RAIDER') {
            actors.avatar(x, z, heading, RAIDER_CLOTH, 'COMBAT', 0, null, fall, true, 0, RAIDER_ARMOR_TINT);
          } else {
            actors.animal(x, z, kind, kind === 'BEAR' ? 1.6 : 1, heading, 0, 0, true, 0, fall);
          }
        }
        if (Math.hypot(position.x - 4, position.z) < 45) drawCampFlame(actors, yaw);
        if (position.animate) drawAmbientMotes(actors, position, yaw, state.phase, animationSeconds);
        drawBuffer(actorBuffer, dynamicMesh.upload() / MESH_VERTEX_FLOATS);
        return { project: point => projectPoint(matrix, point) };
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

function drawTargetRing(mesh, enemy, radius, color) {
  const sides = 28;
  const point = (distance, angle) => {
    const x = enemy.x + Math.cos(angle) * distance;
    const z = enemy.z + Math.sin(angle) * distance;
    return [x, groundHeight(x, z) + 0.10, z];
  };
  for (let segment = 0; segment < sides; segment++) {
    const angle = segment / sides * Math.PI * 2;
    const next = (segment + 1) / sides * Math.PI * 2;
    const a = point(radius, angle);
    const b = point(radius, next);
    const c = point(radius - 0.055, next);
    const d = point(radius - 0.055, angle);
    mesh.triangle(a, b, c, color);
    mesh.triangle(a, c, d, color);
  }
}

/** Bobbing, rotating 3D downward chevron using non-pickable glow material. */
export function drawTargetArrow(mesh, x, y, z, color, seconds = 0, animate = true) {
  const bob = animate ? Math.sin(seconds * 3.8) * 0.14 : 0;
  const spin = animate ? seconds * 1.9 : 0;
  const base = y + bob;
  const tip = [x, base, z];
  const top = [x, base + 0.62, z];
  const mid = base + 0.44;
  const radius = 0.24;
  const uv = [[-1, 0.94], [-1, 0.94], [-1, 0.94]];
  for (let face = 0; face < 4; face++) {
    const a = spin + face * Math.PI / 2;
    const b = spin + (face + 1) * Math.PI / 2;
    const p1 = [x + Math.cos(a) * radius, mid, z + Math.sin(a) * radius];
    const p2 = [x + Math.cos(b) * radius, mid, z + Math.sin(b) * radius];
    mesh.triangle(tip, p2, p1, color, GLOW_MATERIAL, uv);
    mesh.triangle(top, p1, p2, color.map(channel => Math.min(1, channel * 1.15)), GLOW_MATERIAL, uv);
  }
}

/** Deterministic drifting sunlit pollen or night fireflies; skipped under reduced motion. */
export function drawAmbientMotes(mesh, position, yaw, phase, seconds) {
  const night = phase === 'NIGHT';
  const dusk = phase === 'DUSK';
  const color = night ? [0.76, 0.94, 0.48] : dusk ? [1.0, 0.78, 0.48] : [1.0, 0.96, 0.72];
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  for (let index = 0; index < 24; index++) {
    const seed = index * 2.39996;
    const dist = 3.5 + (index * 7 % 19) * 0.85;
    const drift = seconds * (night ? 0.28 : 0.19) + seed;
    const x = position.x + Math.cos(seed + drift * 0.17) * dist + Math.sin(drift) * 0.65;
    const z = position.z + Math.sin(seed + drift * 0.14) * dist + Math.cos(drift * 0.8) * 0.65;
    const y = groundHeight(x, z) + 0.6 + ((index * 13 % 11) * 0.28) + Math.sin(drift * 1.4) * 0.35;
    const size = night ? 0.095 : 0.068;
    const rx = rightX * size;
    const rz = rightZ * size;
    const a = [x - rx, y - size, z - rz];
    const b = [x + rx, y - size, z + rz];
    const c = [x + rx, y + size, z + rz];
    const d = [x - rx, y + size, z - rz];
    mesh.triangle(a, b, c, color, GLOW_MATERIAL, [[0, 0], [1, 0], [1, 1]]);
    mesh.triangle(a, c, d, color, GLOW_MATERIAL, [[0, 0], [1, 1], [0, 1]]);
  }
}

/** Brief expanding radial slash/starburst effect at the target torso on strike or weapon skill. */
export function drawCombatEffect(mesh, x, z, enemyKind, effect, yaw) {
  const duration = effect.weaponSkill ? 0.65 : 0.32;
  if (!(effect.ageSeconds >= 0 && effect.ageSeconds < duration)) return;
  const progress = effect.ageSeconds / duration;
  const size = (effect.weaponSkill ? 1.85 : 0.95) * (0.4 + progress * 0.95);
  const y = groundHeight(x, z) + (enemyKind === 'BEAR' ? 1.5 : enemyKind === 'RAIDER' ? 1.25 : 0.95);
  const rightX = Math.cos(yaw) * size;
  const rightZ = -Math.sin(yaw) * size;
  const color = effect.weaponSkill ? [0.55, 0.90, 1.0] : [1.0, 0.90, 0.62];
  const fade = Math.max(0.15, 1 - progress);
  const shaded = color.map(channel => channel * fade);
  const a = [x - rightX, y - size, z - rightZ];
  const b = [x + rightX, y - size, z + rightZ];
  const c = [x + rightX, y + size, z + rightZ];
  const d = [x - rightX, y + size, z - rightZ];
  mesh.triangle(a, b, c, shaded, GLOW_MATERIAL, [[0, 0], [1, 0], [1, 1]]);
  mesh.triangle(a, c, d, shaded, GLOW_MATERIAL, [[0, 0], [1, 1], [0, 1]]);
}
