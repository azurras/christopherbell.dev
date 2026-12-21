/** Zero-install procedural Web Audio SFX and phase ambience for Survive. */
const AUDIO_STORAGE_KEY = 'survive.audio.muted';

const SFX_RECIPES = {
  cursor: (playTone) => {
    playTone({ type: 'triangle', startHz: 880, endHz: 1120, duration: 0.05, gain: 0.055 });
  },
  confirm: (playTone) => {
    playTone({ type: 'triangle', startHz: 660, endHz: 880, duration: 0.075, gain: 0.07 });
    playTone({ type: 'sine', startHz: 990, endHz: 1320, duration: 0.09, delay: 0.045, gain: 0.06 });
  },
  cancel: (playTone) => {
    playTone({ type: 'triangle', startHz: 520, endHz: 320, duration: 0.09, gain: 0.06 });
  },
  lock: (playTone) => {
    playTone({ type: 'sine', startHz: 740, endHz: 1046, duration: 0.07, gain: 0.065 });
    playTone({ type: 'sine', startHz: 1046, endHz: 1480, duration: 0.12, delay: 0.055, gain: 0.06 });
  },
  attack: (playTone, playNoise) => {
    playNoise({ duration: 0.09, filterHz: 1400, gain: 0.09 });
    playTone({ type: 'sawtooth', startHz: 190, endHz: 72, duration: 0.11, gain: 0.085 });
  },
  weaponSkill: (playTone, playNoise) => {
    playNoise({ duration: 0.14, filterHz: 2200, gain: 0.11 });
    playTone({ type: 'triangle', startHz: 440, endHz: 880, duration: 0.16, gain: 0.095 });
    playTone({ type: 'sine', startHz: 659, endHz: 1318, duration: 0.28, delay: 0.07, gain: 0.09 });
    playTone({ type: 'sine', startHz: 987, endHz: 1760, duration: 0.34, delay: 0.13, gain: 0.07 });
  },
  hit: (playTone, playNoise) => {
    playNoise({ duration: 0.07, filterHz: 780, gain: 0.085 });
    playTone({ type: 'square', startHz: 135, endHz: 55, duration: 0.12, gain: 0.075 });
  },
  victory: (playTone) => {
    playTone({ type: 'triangle', startHz: 523.25, endHz: 523.25, duration: 0.13, gain: 0.08 });
    playTone({ type: 'triangle', startHz: 659.25, endHz: 659.25, duration: 0.13, delay: 0.1, gain: 0.08 });
    playTone({ type: 'triangle', startHz: 783.99, endHz: 783.99, duration: 0.16, delay: 0.2, gain: 0.085 });
    playTone({ type: 'sine', startHz: 1046.5, endHz: 1046.5, duration: 0.38, delay: 0.32, gain: 0.09 });
  },
  gather: (playTone, playNoise) => {
    playNoise({ duration: 0.08, filterHz: 950, gain: 0.075 });
    playTone({ type: 'triangle', startHz: 260, endHz: 140, duration: 0.09, gain: 0.07 });
  },
  bite: (playTone) => {
    playTone({ type: 'sine', startHz: 880, endHz: 1175, duration: 0.09, gain: 0.08 });
    playTone({ type: 'sine', startHz: 1175, endHz: 1568, duration: 0.12, delay: 0.08, gain: 0.075 });
  },
};

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readMuted(storage) {
  try {
    return storage?.getItem?.(AUDIO_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeMuted(storage, muted) {
  try {
    storage?.setItem?.(AUDIO_STORAGE_KEY, String(Boolean(muted)));
  } catch {
    // Preference persistence is optional in private or sandboxed contexts.
  }
}

function audioContextConstructor(documentRoot) {
  const view = documentRoot?.defaultView ?? globalThis;
  return view?.AudioContext ?? view?.webkitAudioContext ?? null;
}

/** Creates a self-contained procedural audio owner; no-ops safely without AudioContext. */
export function createSurviveAudio(documentRoot, storage = defaultStorage()) {
  let muted = readMuted(storage);
  let phase = 'DAY';
  let disposed = false;
  let context = null;
  let masterGain = null;
  let noiseBuffer = null;
  let ambienceSource = null;
  let ambienceFilter = null;
  let ambienceGain = null;

  function ambienceTargetGain() {
    if (muted || disposed || documentRoot?.hidden) return 0;
    return phase === 'NIGHT' ? 0.018 : phase === 'DUSK' ? 0.024 : 0.032;
  }

  function ambienceTargetFrequency() {
    return phase === 'NIGHT' ? 290 : phase === 'DUSK' ? 380 : 520;
  }

  function syncAmbience() {
    if (!context || !ambienceGain || !ambienceFilter || disposed) return;
    const now = context.currentTime;
    ambienceFilter.frequency.setTargetAtTime(ambienceTargetFrequency(), now, 0.35);
    ambienceGain.gain.setTargetAtTime(ambienceTargetGain(), now, 0.25);
  }

  function ensureNoiseBuffer() {
    if (noiseBuffer || !context) return noiseBuffer;
    const sampleRate = context.sampleRate || 44100;
    const length = Math.max(1, Math.floor(sampleRate * 2));
    const buffer = context.createBuffer(1, length, sampleRate);
    const channel = buffer.getChannelData(0);
    let previous = 0;
    for (let index = 0; index < length; index++) {
      const white = Math.random() * 2 - 1;
      previous = (previous + 0.04 * white) / 1.04;
      channel[index] = previous * 2.2;
    }
    noiseBuffer = buffer;
    return buffer;
  }

  function startAmbience() {
    if (!context || !masterGain || ambienceSource || disposed) return;
    const buffer = ensureNoiseBuffer();
    if (!buffer) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = ambienceTargetFrequency();
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(masterGain);
    source.start();
    ambienceSource = source;
    ambienceFilter = filter;
    ambienceGain = gain;
    syncAmbience();
  }

  function ensureContext() {
    if (disposed) return null;
    if (context) return context;
    const AudioCtor = audioContextConstructor(documentRoot);
    if (!AudioCtor) return null;
    try {
      context = new AudioCtor();
      masterGain = context.createGain();
      masterGain.gain.value = muted ? 0 : 0.7;
      masterGain.connect(context.destination);
      startAmbience();
      return context;
    } catch {
      context = null;
      masterGain = null;
      return null;
    }
  }

  function onVisibilityChange() {
    syncAmbience();
  }

  documentRoot?.addEventListener?.('visibilitychange', onVisibilityChange);

  function playTone({ type, startHz, endHz, duration, delay = 0, gain }) {
    if (!context || !masterGain) return;
    const startAt = context.currentTime + delay;
    const endAt = startAt + duration;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(startHz, startAt);
    if (endHz !== startHz) {
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, endHz), endAt);
    }
    envelope.gain.setValueAtTime(0.0001, startAt);
    envelope.gain.linearRampToValueAtTime(gain, startAt + Math.min(0.014, duration * 0.25));
    envelope.gain.exponentialRampToValueAtTime(0.0001, endAt);
    oscillator.connect(envelope);
    envelope.connect(masterGain);
    oscillator.start(startAt);
    oscillator.stop(endAt + 0.02);
  }

  function playNoise({ duration, filterHz, delay = 0, gain }) {
    if (!context || !masterGain) return;
    const buffer = ensureNoiseBuffer();
    if (!buffer) return;
    const startAt = context.currentTime + delay;
    const endAt = startAt + duration;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterHz, startAt);
    filter.Q.value = 1.1;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, startAt);
    envelope.gain.linearRampToValueAtTime(gain, startAt + 0.01);
    envelope.gain.exponentialRampToValueAtTime(0.0001, endAt);
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(masterGain);
    source.start(startAt);
    source.stop(endAt + 0.02);
  }

  return {
    unlock() {
      const ctx = ensureContext();
      if (!ctx) return;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        Promise.resolve(ctx.resume()).catch(() => { /* Autoplay may remain blocked. */ });
      }
      syncAmbience();
    },
    play(kind) {
      const recipe = SFX_RECIPES[kind];
      if (!recipe || muted || disposed || documentRoot?.hidden || !context) return;
      try {
        recipe(playTone, playNoise);
      } catch {
        // Audio failures never disrupt gameplay controls.
      }
    },
    setPhase(nextPhase) {
      if (nextPhase !== 'DAY' && nextPhase !== 'DUSK' && nextPhase !== 'NIGHT') return;
      if (phase === nextPhase) return;
      phase = nextPhase;
      syncAmbience();
    },
    setMuted(nextMuted) {
      muted = Boolean(nextMuted);
      writeMuted(storage, muted);
      if (masterGain && context) {
        masterGain.gain.setTargetAtTime(muted ? 0 : 0.7, context.currentTime, 0.03);
      }
      syncAmbience();
    },
    isMuted() {
      return muted;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      documentRoot?.removeEventListener?.('visibilitychange', onVisibilityChange);
      try { ambienceSource?.stop?.(); } catch { /* Already stopped. */ }
      try { ambienceSource?.disconnect?.(); } catch { /* Already disconnected. */ }
      try { ambienceFilter?.disconnect?.(); } catch { /* Already disconnected. */ }
      try { ambienceGain?.disconnect?.(); } catch { /* Already disconnected. */ }
      try { masterGain?.disconnect?.(); } catch { /* Already disconnected. */ }
      ambienceSource = null;
      ambienceFilter = null;
      ambienceGain = null;
      masterGain = null;
      noiseBuffer = null;
      const closing = context;
      context = null;
      if (closing && typeof closing.close === 'function') {
        Promise.resolve(closing.close()).catch(() => { /* Closing may reject if already closed. */ });
      }
    },
  };
}
