/** Pure graphics quality presets and guarded localStorage persistence for Survive 3D. */

export const GRAPHICS_QUALITY_STORAGE_KEY = 'survive.graphicsQuality';
export const DEFAULT_GRAPHICS_QUALITY = 'HIGH';
export const GRAPHICS_QUALITY_ORDER = Object.freeze(['HIGH', 'MEDIUM', 'LOW']);

export const GRAPHICS_QUALITY_PRESETS = Object.freeze({
  HIGH: Object.freeze({
    id: 'HIGH',
    label: 'High',
    pixelRatioCap: 1.75,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    bloomEnabled: true,
    densityScale: 1.0,
    rainCountScale: 1.0,
    iblEnabled: true,
  }),
  MEDIUM: Object.freeze({
    id: 'MEDIUM',
    label: 'Medium',
    pixelRatioCap: 1.25,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    bloomEnabled: true,
    densityScale: 0.7,
    rainCountScale: 0.7,
    iblEnabled: true,
  }),
  LOW: Object.freeze({
    id: 'LOW',
    label: 'Low',
    pixelRatioCap: 1.0,
    shadowMapSize: 0,
    shadowsEnabled: false,
    bloomEnabled: false,
    densityScale: 0.4,
    rainCountScale: 0.35,
    iblEnabled: false,
  }),
});

/** Normalize any external preset identifier to HIGH, MEDIUM, or LOW. */
export function normalizeGraphicsQuality(rawQualityValue) {
  if (typeof rawQualityValue !== 'string') {
    return DEFAULT_GRAPHICS_QUALITY;
  }
  const normalizedKey = rawQualityValue.trim().toUpperCase();
  return Object.hasOwn(GRAPHICS_QUALITY_PRESETS, normalizedKey)
    ? normalizedKey
    : DEFAULT_GRAPHICS_QUALITY;
}

/** Return the frozen preset object matching a raw quality string or object with id. */
export function getGraphicsQualityPreset(rawQualityInput) {
  const candidateId = typeof rawQualityInput === 'object' && rawQualityInput !== null
    ? rawQualityInput.id
    : rawQualityInput;
  const presetId = normalizeGraphicsQuality(candidateId);
  return GRAPHICS_QUALITY_PRESETS[presetId];
}

/** Read and validate the persisted graphics quality preset from storage, falling back to HIGH. */
export function readStoredGraphicsQuality(storage) {
  if (!storage || typeof storage.getItem !== 'function') {
    return DEFAULT_GRAPHICS_QUALITY;
  }
  try {
    const storedValue = storage.getItem(GRAPHICS_QUALITY_STORAGE_KEY);
    return normalizeGraphicsQuality(storedValue);
  } catch {
    return DEFAULT_GRAPHICS_QUALITY;
  }
}

/** Validate and persist the chosen graphics quality preset without throwing on blocked storage. */
export function writeStoredGraphicsQuality(storage, requestedQualityId) {
  const validatedQualityId = normalizeGraphicsQuality(requestedQualityId);
  if (!storage || typeof storage.setItem !== 'function') {
    return { ok: false, quality: validatedQualityId };
  }
  try {
    storage.setItem(GRAPHICS_QUALITY_STORAGE_KEY, validatedQualityId);
    return { ok: true, quality: validatedQualityId };
  } catch {
    return { ok: false, quality: validatedQualityId };
  }
}
