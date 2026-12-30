import assert from 'node:assert/strict';
import test from 'node:test';
import { createSurviveAudio, motifNotesForPhase, rainAmbienceTargetGain } from '../../main/resources/static/js/survive-audio.js';

function storageFixture(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    values,
  };
}

function fakeAudioContext() {
  const started = [];
  let closed = false;
  let resumed = 0;
  function param(initial = 0) {
    return {
      value: initial,
      setValueAtTime(v) { this.value = v; },
      linearRampToValueAtTime(v) { this.value = v; },
      exponentialRampToValueAtTime(v) { this.value = v; },
      setTargetAtTime(v) { this.value = v; },
    };
  }
  const node = () => ({ connect() {}, disconnect() {}, stop() {} });
  return {
    state: 'suspended',
    sampleRate: 8000,
    currentTime: 1,
    destination: {},
    started,
    get closed() { return closed; },
    get resumed() { return resumed; },
    createGain: () => ({ ...node(), gain: param(1) }),
    createBiquadFilter: () => ({ ...node(), type: 'lowpass', frequency: param(440), Q: param(1) }),
    createOscillator: () => ({ ...node(), type: 'sine', frequency: param(440), start() { started.push('osc'); } }),
    createBuffer: (_channels, length) => ({ getChannelData: () => new Float32Array(length) }),
    createBufferSource: () => ({ ...node(), buffer: null, loop: false, start() { started.push('noise'); } }),
    async resume() { resumed++; this.state = 'running'; },
    async close() { closed = true; },
  };
}

test('createSurviveAudio no-ops safely when AudioContext is missing', () => {
  const storage = storageFixture({ 'survive.audio.muted': 'true' });
  const audio = createSurviveAudio({ defaultView: {}, hidden: false }, storage);
  assert.equal(audio.isMuted(), true);
  audio.unlock();
  audio.setPhase('NIGHT');
  audio.play('weaponSkill');
  audio.setMuted(false);
  assert.equal(storage.values.get('survive.audio.muted'), 'false');
  audio.dispose();
  audio.dispose();
});

test('createSurviveAudio unlocks, plays all SFX, pauses when hidden, persists mute and disposes', () => {
  let created = null;
  const listeners = new Map();
  const documentRoot = {
    hidden: false,
    defaultView: { AudioContext: class { constructor() { created = fakeAudioContext(); return created; } } },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
  };
  const storage = storageFixture();
  const audio = createSurviveAudio(documentRoot, storage);
  assert.equal(audio.isMuted(), false);
  audio.unlock();
  assert.ok(created);
  assert.equal(created.resumed, 1);
  for (const kind of ['cursor', 'confirm', 'cancel', 'lock', 'attack', 'weaponSkill', 'hit', 'victory', 'gather', 'bite']) {
    const before = created.started.length;
    audio.play(kind);
    assert.ok(created.started.length > before, `Expected SFX ${kind} to start at least one node`);
  }
  const beforeHidden = created.started.length;
  documentRoot.hidden = true;
  listeners.get('visibilitychange')();
  audio.play('confirm');
  assert.equal(created.started.length, beforeHidden);
  documentRoot.hidden = false;
  audio.setPhase('NIGHT');
  audio.setMuted(true);
  assert.equal(storage.values.get('survive.audio.muted'), 'true');
  audio.play('attack');
  assert.equal(created.started.length, beforeHidden);
  audio.dispose();
  assert.equal(created.closed, true);
  assert.equal(listeners.size, 0);
});

test('createSurviveAudio validates weather, orders rain gains, pauses motifs while muted/hidden, and cleans timers', t => {
  let scheduledCallback = null;
  let clearedTimer = 0;
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  t.after(() => {
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  });
  globalThis.setInterval = (fn) => {
    scheduledCallback = fn;
    return 42;
  };
  globalThis.clearInterval = (id) => {
    if (id === 42) {
      clearedTimer++;
      scheduledCallback = null;
    }
  };

  let created = null;
  const listeners = new Map();
  const documentRoot = {
    hidden: false,
    defaultView: { AudioContext: class { constructor() { created = fakeAudioContext(); return created; } } },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
  };

  assert.ok(rainAmbienceTargetGain('CLEAR') < rainAmbienceTargetGain('MIST'));
  assert.ok(rainAmbienceTargetGain('MIST') < rainAmbienceTargetGain('RAIN'));
  assert.equal(rainAmbienceTargetGain('RAIN', true, false, false), 0);
  assert.equal(rainAmbienceTargetGain('RAIN', false, true, false), 0);
  assert.notDeepEqual(motifNotesForPhase('DAY').harpHz, motifNotesForPhase('NIGHT').harpHz);

  const audio = createSurviveAudio(documentRoot, storageFixture());
  assert.equal(audio.getWeather(), 'CLEAR');
  audio.setWeather('HURRICANE');
  assert.equal(audio.getWeather(), 'CLEAR');
  audio.setWeather('MIST');
  assert.equal(audio.getWeather(), 'MIST');

  audio.unlock();
  assert.ok(created);
  assert.equal(typeof scheduledCallback, 'function', 'motif scheduler must start after unlock');
  created.state = 'running';

  const beforeMotif = created.started.length;
  scheduledCallback();
  assert.ok(created.started.length > beforeMotif, 'motif tick schedules harp/flute tones while active');

  audio.setWeather('RAIN');
  assert.equal(audio.getWeather(), 'RAIN');
  const beforeHidden = created.started.length;
  documentRoot.hidden = true;
  listeners.get('visibilitychange')();
  scheduledCallback();
  assert.equal(created.started.length, beforeHidden, 'motif tick must pause while hidden');

  documentRoot.hidden = false;
  audio.setMuted(true);
  scheduledCallback();
  assert.equal(created.started.length, beforeHidden, 'motif tick must pause while muted');

  audio.dispose();
  assert.equal(clearedTimer, 1, 'dispose must clear motif interval timer');
  assert.equal(scheduledCallback, null);
  assert.equal(listeners.size, 0);
});
