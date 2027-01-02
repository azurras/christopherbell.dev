import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_GRAPHICS_QUALITY,
  GRAPHICS_QUALITY_ORDER,
  GRAPHICS_QUALITY_PRESETS,
  GRAPHICS_QUALITY_STORAGE_KEY,
  getGraphicsQualityPreset,
  normalizeGraphicsQuality,
  readStoredGraphicsQuality,
  writeStoredGraphicsQuality,
} from '../../main/resources/static/js/survive-graphics-quality.js';

test('graphics quality presets match the High, Medium, and Low performance budgets', () => {
  assert.deepEqual(GRAPHICS_QUALITY_ORDER, ['HIGH', 'MEDIUM', 'LOW']);
  assert.equal(DEFAULT_GRAPHICS_QUALITY, 'HIGH');

  assert.equal(GRAPHICS_QUALITY_PRESETS.HIGH.pixelRatioCap, 1.75);
  assert.equal(GRAPHICS_QUALITY_PRESETS.HIGH.shadowMapSize, 2048);
  assert.equal(GRAPHICS_QUALITY_PRESETS.HIGH.shadowsEnabled, true);
  assert.equal(GRAPHICS_QUALITY_PRESETS.HIGH.bloomEnabled, true);
  assert.equal(GRAPHICS_QUALITY_PRESETS.HIGH.densityScale, 1.0);
  assert.equal(GRAPHICS_QUALITY_PRESETS.HIGH.rainCountScale, 1.0);
  assert.equal(GRAPHICS_QUALITY_PRESETS.HIGH.iblEnabled, true);

  assert.equal(GRAPHICS_QUALITY_PRESETS.MEDIUM.pixelRatioCap, 1.25);
  assert.equal(GRAPHICS_QUALITY_PRESETS.MEDIUM.shadowMapSize, 1024);
  assert.equal(GRAPHICS_QUALITY_PRESETS.MEDIUM.shadowsEnabled, true);
  assert.equal(GRAPHICS_QUALITY_PRESETS.MEDIUM.bloomEnabled, true);
  assert.equal(GRAPHICS_QUALITY_PRESETS.MEDIUM.densityScale, 0.7);
  assert.equal(GRAPHICS_QUALITY_PRESETS.MEDIUM.rainCountScale, 0.7);
  assert.equal(GRAPHICS_QUALITY_PRESETS.MEDIUM.iblEnabled, true);

  assert.equal(GRAPHICS_QUALITY_PRESETS.LOW.pixelRatioCap, 1.0);
  assert.equal(GRAPHICS_QUALITY_PRESETS.LOW.shadowMapSize, 0);
  assert.equal(GRAPHICS_QUALITY_PRESETS.LOW.shadowsEnabled, false);
  assert.equal(GRAPHICS_QUALITY_PRESETS.LOW.bloomEnabled, false);
  assert.equal(GRAPHICS_QUALITY_PRESETS.LOW.densityScale, 0.4);
  assert.equal(GRAPHICS_QUALITY_PRESETS.LOW.rainCountScale, 0.35);
  assert.equal(GRAPHICS_QUALITY_PRESETS.LOW.iblEnabled, false);
});

test('normalizeGraphicsQuality and getGraphicsQualityPreset accept valid values and reject unknown input', () => {
  assert.equal(normalizeGraphicsQuality('medium'), 'MEDIUM');
  assert.equal(normalizeGraphicsQuality('  low '), 'LOW');
  assert.equal(normalizeGraphicsQuality('HIGH'), 'HIGH');
  assert.equal(normalizeGraphicsQuality('ultra'), 'HIGH');
  assert.equal(normalizeGraphicsQuality('__proto__'), 'HIGH');
  assert.equal(normalizeGraphicsQuality('toString'), 'HIGH');
  assert.equal(normalizeGraphicsQuality(null), 'HIGH');
  assert.equal(normalizeGraphicsQuality(42), 'HIGH');

  assert.equal(getGraphicsQualityPreset('low'), GRAPHICS_QUALITY_PRESETS.LOW);
  assert.equal(getGraphicsQualityPreset({ id: 'medium' }), GRAPHICS_QUALITY_PRESETS.MEDIUM);
  assert.equal(getGraphicsQualityPreset({ id: 'invalid' }), GRAPHICS_QUALITY_PRESETS.HIGH);
});

test('storage helpers persist valid presets and fall back safely when storage throws or is absent', () => {
  const entries = new Map();
  const workingStorage = {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  };

  assert.equal(readStoredGraphicsQuality(null), 'HIGH');
  assert.equal(readStoredGraphicsQuality(workingStorage), 'HIGH');
  assert.deepEqual(writeStoredGraphicsQuality(workingStorage, 'medium'), { ok: true, quality: 'MEDIUM' });
  assert.equal(entries.get(GRAPHICS_QUALITY_STORAGE_KEY), 'MEDIUM');
  assert.equal(readStoredGraphicsQuality(workingStorage), 'MEDIUM');

  entries.set(GRAPHICS_QUALITY_STORAGE_KEY, 'corrupt-value');
  assert.equal(readStoredGraphicsQuality(workingStorage), 'HIGH');

  const throwingStorage = {
    getItem() { throw new Error('storage blocked'); },
    setItem() { throw new Error('quota exceeded'); },
  };
  assert.equal(readStoredGraphicsQuality(throwingStorage), 'HIGH');
  assert.deepEqual(writeStoredGraphicsQuality(throwingStorage, 'low'), { ok: false, quality: 'LOW' });
  assert.deepEqual(writeStoredGraphicsQuality(null, 'low'), { ok: false, quality: 'LOW' });
});
