/** Pure deterministic West Ronfaure weather cycle, blend weights, and lighting modulation. */

export const WEATHER_STATES = Object.freeze(['CLEAR', 'MIST', 'RAIN']);
export const WEATHER_CYCLE_SECONDS = 180;
export const WEATHER_TRANSITION_SECONDS = 8;

const PHASE_END_MINUTES = Object.freeze({ DAY: 840, DUSK: 1080, NIGHT: 1440 });
const WEATHER_LABELS = Object.freeze({ CLEAR: 'Clear', MIST: 'Mist', RAIN: 'Rain' });

const WEATHER_SEGMENTS = Object.freeze([
  Object.freeze({ start: 0, end: 75, state: 'CLEAR' }),
  Object.freeze({ start: 75, end: 120, state: 'MIST' }),
  Object.freeze({ start: 120, end: 165, state: 'RAIN' }),
  Object.freeze({ start: 165, end: 180, state: 'MIST' }),
]);

/** Painterly FFXI West Ronfaure atmospheric multipliers; keeps distant ridges luminous. */
export const WEATHER_PRESETS = Object.freeze({
  CLEAR: Object.freeze({
    label: 'Clear',
    sunScale: 1.0,
    hemiScale: 1.0,
    fogScale: 1.0,
    starScale: 1.0,
    exposureDelta: 0.0,
    overcast: 0.0,
    wetSheen: 0.0,
    rainStrength: 0.0,
    moteOpacity: 1.0,
    skyTint: 0xffffff,
    horizonTint: 0xffffff,
    fogTint: 0xffffff,
    tintAmount: 0.0,
  }),
  MIST: Object.freeze({
    label: 'Mist',
    sunScale: 0.84,
    hemiScale: 0.98,
    fogScale: 1.65,
    starScale: 0.35,
    exposureDelta: -0.02,
    overcast: 0.48,
    wetSheen: 0.32,
    rainStrength: 0.0,
    moteOpacity: 0.65,
    skyTint: 0xc8d8e6,
    horizonTint: 0xdce6ed,
    fogTint: 0xcddce6,
    tintAmount: 0.38,
  }),
  RAIN: Object.freeze({
    label: 'Rain',
    sunScale: 0.68,
    hemiScale: 0.94,
    fogScale: 1.95,
    starScale: 0.08,
    exposureDelta: -0.04,
    overcast: 0.82,
    wetSheen: 0.88,
    rainStrength: 1.0,
    moteOpacity: 0.22,
    skyTint: 0x8ea4ba,
    horizonTint: 0xb2c3d2,
    fogTint: 0x9cb2c4,
    tintAmount: 0.52,
  }),
});

const CLEAR_WEIGHTS = Object.freeze({ clear: 1, mist: 0, rain: 0 });
const MIN_LUMINANCE_HEMI_INTENSITY = 0.95;
const MAX_RAIN_FOG_DENSITY = 0.022;

function clampUnit(value) {
  return Math.max(0, Math.min(1, value));
}

function smoothstepUnit(value) {
  const clamped = clampUnit(value);
  return clamped * clamped * (3 - 2 * clamped);
}

function wrapCycleSeconds(rawSeconds) {
  if (!Number.isFinite(rawSeconds)) return 0;
  const wrapped = rawSeconds % WEATHER_CYCLE_SECONDS;
  return wrapped < 0 ? wrapped + WEATHER_CYCLE_SECONDS : wrapped;
}

function weightForState(state) {
  if (state === 'MIST') return { clear: 0, mist: 1, rain: 0 };
  if (state === 'RAIN') return { clear: 0, mist: 0, rain: 1 };
  return { clear: 1, mist: 0, rain: 0 };
}

function blendRgb(sourceHex, tintHex, amount) {
  const factor = clampUnit(amount);
  const sr = (sourceHex >> 16) & 0xff;
  const sg = (sourceHex >> 8) & 0xff;
  const sb = sourceHex & 0xff;
  const tr = (tintHex >> 16) & 0xff;
  const tg = (tintHex >> 8) & 0xff;
  const tb = tintHex & 0xff;
  const r = Math.round(sr + (tr - sr) * factor);
  const g = Math.round(sg + (tg - sg) * factor);
  const b = Math.round(sb + (tb - sb) * factor);
  return ((r << 16) | (g << 8) | b) >>> 0;
}

/** Validate a weather token against the allowed West Ronfaure weather states. */
export function normalizeWeatherState(candidate) {
  return WEATHER_STATES.includes(candidate) ? candidate : null;
}

/** Derive continuous world clock seconds from the shared server calendar snapshot. */
export function worldClockSeconds(state) {
  if (!state || typeof state !== 'object') return 0;
  const day = Number(state.day);
  const phaseEnd = PHASE_END_MINUTES[state.phase];
  const remaining = Number(state.secondsToNextPhase);
  if (!Number.isFinite(day) || day < 1 || !Number.isFinite(phaseEnd) || !Number.isFinite(remaining)) {
    return 0;
  }
  const minutesIntoDay = phaseEnd - Math.max(0, remaining);
  return Math.max(0, (Math.floor(day) - 1) * 1440 + minutesIntoDay);
}

/** Sample normalized weather blend weights and atmospheric scalars for a cycle timestamp. */
export function sampleWeatherState(rawCycleSeconds, out = null) {
  const time = wrapCycleSeconds(rawCycleSeconds);
  let segmentIndex = 0;
  for (let i = 0; i < WEATHER_SEGMENTS.length; i++) {
    if (time >= WEATHER_SEGMENTS[i].start && time < WEATHER_SEGMENTS[i].end) {
      segmentIndex = i;
      break;
    }
  }
  const current = WEATHER_SEGMENTS[segmentIndex];
  let weights = weightForState(current.state);

  const distToEnd = current.end - time;
  if (distToEnd < WEATHER_TRANSITION_SECONDS) {
    const next = WEATHER_SEGMENTS[(segmentIndex + 1) % WEATHER_SEGMENTS.length];
    if (next.state !== current.state) {
      const alpha = smoothstepUnit((WEATHER_TRANSITION_SECONDS - distToEnd) / WEATHER_TRANSITION_SECONDS);
      const fromWeights = weightForState(current.state);
      const toWeights = weightForState(next.state);
      weights = {
        clear: fromWeights.clear + (toWeights.clear - fromWeights.clear) * alpha,
        mist: fromWeights.mist + (toWeights.mist - fromWeights.mist) * alpha,
        rain: fromWeights.rain + (toWeights.rain - fromWeights.rain) * alpha,
      };
    }
  }

  const total = weights.clear + weights.mist + weights.rain;
  const clear = total > 0 ? clampUnit(weights.clear / total) : 1;
  const mist = total > 0 ? clampUnit(weights.mist / total) : 0;
  const rain = total > 0 ? clampUnit(weights.rain / total) : 0;

  let active = 'CLEAR';
  if (rain > mist && rain > clear) active = 'RAIN';
  else if (mist > clear && mist >= rain) active = 'MIST';

  const clearPreset = WEATHER_PRESETS.CLEAR;
  const mistPreset = WEATHER_PRESETS.MIST;
  const rainPreset = WEATHER_PRESETS.RAIN;
  const blendScalar = key => clear * clearPreset[key] + mist * mistPreset[key] + rain * rainPreset[key];

  const target = out && typeof out === 'object' ? out : {};
  target.active = active;
  target.label = WEATHER_LABELS[active];
  if (target.weights && typeof target.weights === 'object') {
    target.weights.clear = clear;
    target.weights.mist = mist;
    target.weights.rain = rain;
  } else {
    target.weights = { clear, mist, rain };
  }
  target.overcast = clampUnit(blendScalar('overcast'));
  target.wetSheen = clampUnit(blendScalar('wetSheen'));
  target.rainStrength = clampUnit(blendScalar('rainStrength'));
  target.moteOpacity = clampUnit(blendScalar('moteOpacity'));
  return target;
}

/** Apply weather tinting without mutating the source phase preset. */
export function applyWeatherToLighting(basePreset, weatherWeights = CLEAR_WEIGHTS, out = {}) {
  const weights = weatherWeights && typeof weatherWeights === 'object' ? weatherWeights : CLEAR_WEIGHTS;
  const rawClear = Number.isFinite(weights.clear) ? Math.max(0, weights.clear) : 0;
  const rawMist = Number.isFinite(weights.mist) ? Math.max(0, weights.mist) : 0;
  const rawRain = Number.isFinite(weights.rain) ? Math.max(0, weights.rain) : 0;
  const sum = rawClear + rawMist + rawRain;
  const clear = sum > 0 ? rawClear / sum : 1;
  const mist = sum > 0 ? rawMist / sum : 0;
  const rain = sum > 0 ? rawRain / sum : 0;

  const mistPreset = WEATHER_PRESETS.MIST;
  const rainPreset = WEATHER_PRESETS.RAIN;
  const sunScale = clear + mist * mistPreset.sunScale + rain * rainPreset.sunScale;
  const hemiScale = clear + mist * mistPreset.hemiScale + rain * rainPreset.hemiScale;
  const fogScale = clear + mist * mistPreset.fogScale + rain * rainPreset.fogScale;
  const starScale = clear + mist * mistPreset.starScale + rain * rainPreset.starScale;
  const exposureDelta = mist * mistPreset.exposureDelta + rain * rainPreset.exposureDelta;

  const weatherAmount = clampUnit(mist * mistPreset.tintAmount + rain * rainPreset.tintAmount);
  const tintWeight = mist + rain;
  const skyTint = tintWeight > 0 ? blendRgb(mistPreset.skyTint, rainPreset.skyTint, rain / tintWeight) : 0xffffff;
  const horizonTint = tintWeight > 0 ? blendRgb(mistPreset.horizonTint, rainPreset.horizonTint, rain / tintWeight) : 0xffffff;
  const fogTint = tintWeight > 0 ? blendRgb(mistPreset.fogTint, rainPreset.fogTint, rain / tintWeight) : 0xffffff;

  const target = out && typeof out === 'object' ? out : {};
  target.skyTop = blendRgb(basePreset.skyTop, skyTint, weatherAmount);
  target.skyHorizon = blendRgb(basePreset.skyHorizon, horizonTint, weatherAmount);
  target.cloudColor = blendRgb(basePreset.cloudColor, horizonTint, weatherAmount * 0.9);
  target.sunColor = blendRgb(basePreset.sunColor, horizonTint, weatherAmount * 0.45);
  target.hemiSky = blendRgb(basePreset.hemiSky, skyTint, weatherAmount * 0.72);
  target.hemiGround = blendRgb(basePreset.hemiGround, fogTint, weatherAmount * 0.35);
  target.fogColor = blendRgb(basePreset.fogColor, fogTint, weatherAmount);
  target.sunIntensity = basePreset.sunIntensity * sunScale;
  target.hemiIntensity = Math.max(MIN_LUMINANCE_HEMI_INTENSITY, basePreset.hemiIntensity * hemiScale);
  target.fogDensity = Math.min(MAX_RAIN_FOG_DENSITY, basePreset.fogDensity * fogScale);
  target.exposure = basePreset.exposure + exposureDelta;
  target.fireIntensity = basePreset.fireIntensity;
  target.brazierIntensity = basePreset.brazierIntensity;
  target.lanternIntensity = basePreset.lanternIntensity * (1 + mist * 0.15 + rain * 0.35);
  target.stars = clampUnit(basePreset.stars * starScale);
  target.sunDir = Array.isArray(target.sunDir) && target.sunDir.length === 3 ? target.sunDir : [0, 0, 0];
  target.sunDir[0] = basePreset.sunDir[0];
  target.sunDir[1] = basePreset.sunDir[1];
  target.sunDir[2] = basePreset.sunDir[2];
  return target;
}
