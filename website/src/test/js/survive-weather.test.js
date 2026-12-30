import assert from 'node:assert/strict';
import test from 'node:test';
import { PHASE_LIGHTING } from '../../main/resources/static/js/survive-three-renderer.js';
import {
  WEATHER_CYCLE_SECONDS,
  WEATHER_PRESETS,
  WEATHER_STATES,
  applyWeatherToLighting,
  normalizeWeatherState,
  sampleWeatherState,
  worldClockSeconds,
} from '../../main/resources/static/js/survive-weather.js';

test('weather constants and normalizeWeatherState validate allowed tokens strictly', () => {
  assert.deepEqual(WEATHER_STATES, ['CLEAR', 'MIST', 'RAIN']);
  assert.equal(normalizeWeatherState('CLEAR'), 'CLEAR');
  assert.equal(normalizeWeatherState('MIST'), 'MIST');
  assert.equal(normalizeWeatherState('RAIN'), 'RAIN');
  assert.equal(normalizeWeatherState('STORM'), null);
  assert.equal(normalizeWeatherState(''), null);
  assert.equal(normalizeWeatherState(null), null);
  assert.ok(WEATHER_PRESETS.RAIN.rainStrength > WEATHER_PRESETS.MIST.rainStrength);
  assert.ok(WEATHER_PRESETS.MIST.overcast > WEATHER_PRESETS.CLEAR.overcast);
});

test('worldClockSeconds converts shared calendar state cleanly and rejects invalid inputs', () => {
  assert.equal(worldClockSeconds(null), 0);
  assert.equal(worldClockSeconds({ day: 0, phase: 'DAY', secondsToNextPhase: 100 }), 0);
  assert.equal(worldClockSeconds({ day: 1, phase: 'UNKNOWN', secondsToNextPhase: 100 }), 0);
  assert.equal(worldClockSeconds({ day: 1, phase: 'DAY', secondsToNextPhase: 840 }), 0);
  assert.equal(worldClockSeconds({ day: 1, phase: 'DAY', secondsToNextPhase: 720 }), 120);
  assert.equal(worldClockSeconds({ day: 2, phase: 'NIGHT', secondsToNextPhase: 60 }), 1440 + 1380);
});

test('sampleWeatherState keeps normalized weights summing to 1 across the full cycle', () => {
  const scratch = {};
  const seenStates = new Set();
  for (let t = -30; t <= WEATHER_CYCLE_SECONDS + 30; t += 1.5) {
    const sample = sampleWeatherState(t, scratch);
    assert.ok(WEATHER_STATES.includes(sample.active));
    seenStates.add(sample.active);
    const { clear, mist, rain } = sample.weights;
    assert.ok(clear >= 0 && clear <= 1);
    assert.ok(mist >= 0 && mist <= 1);
    assert.ok(rain >= 0 && rain <= 1);
    assert.ok(Math.abs((clear + mist + rain) - 1) <= 0.001, `weight sum drifted at t=${t}`);
    assert.ok(sample.overcast >= 0 && sample.overcast <= 1);
    assert.ok(sample.wetSheen >= 0 && sample.wetSheen <= 1);
    assert.ok(sample.rainStrength >= 0 && sample.rainStrength <= 1);
    assert.ok(sample.moteOpacity >= 0 && sample.moteOpacity <= 1);
  }
  assert.deepEqual([...seenStates].sort(), ['CLEAR', 'MIST', 'RAIN']);

  const startWrap = sampleWeatherState(0);
  const endWrap = sampleWeatherState(WEATHER_CYCLE_SECONDS - 0.001);
  assert.ok(Math.abs(startWrap.weights.clear - endWrap.weights.clear) < 0.01, 'cycle wrap must stay continuous');
  assert.ok(Math.abs(startWrap.weights.mist - endWrap.weights.mist) < 0.01, 'cycle wrap must stay continuous');
  assert.ok(sampleWeatherState(Number.NaN).active === 'CLEAR');
});

test('applyWeatherToLighting leaves frozen PHASE_LIGHTING untouched and keeps luminance high', () => {
  const dayBefore = { ...PHASE_LIGHTING.DAY, sunDir: [...PHASE_LIGHTING.DAY.sunDir] };
  const clear = applyWeatherToLighting(PHASE_LIGHTING.DAY, { clear: 1, mist: 0, rain: 0 });
  const mist = applyWeatherToLighting(PHASE_LIGHTING.DAY, { clear: 0, mist: 1, rain: 0 });
  const rain = applyWeatherToLighting(PHASE_LIGHTING.DAY, { clear: 0, mist: 0, rain: 1 });

  assert.deepEqual(PHASE_LIGHTING.DAY, dayBefore, 'frozen PHASE_LIGHTING must never mutate');
  assert.ok(clear.sunIntensity > mist.sunIntensity && mist.sunIntensity > rain.sunIntensity);
  assert.ok(clear.fogDensity < mist.fogDensity && mist.fogDensity < rain.fogDensity);
  assert.ok(rain.hemiIntensity >= 0.95, 'rain fill light must keep West Ronfaure luminous');

  const nightRain = applyWeatherToLighting(PHASE_LIGHTING.NIGHT, { clear: 0, mist: 0, rain: 1 });
  assert.ok(nightRain.hemiIntensity >= 0.95);
  assert.ok(nightRain.lanternIntensity > PHASE_LIGHTING.NIGHT.lanternIntensity);
  assert.ok(nightRain.stars < PHASE_LIGHTING.NIGHT.stars);
  assert.equal(nightRain.sunDir[2], PHASE_LIGHTING.NIGHT.sunDir[2]);
});
