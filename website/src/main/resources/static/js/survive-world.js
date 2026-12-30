/** Owns 3D input, prediction, acknowledged live presence, labels and cleanup for one page. */
import { API } from './lib/api.js';
import { appendSurviveLogMessage } from './survive-log.js';
import { advancePosition, actionsAt, ACTION_LABELS, LANDMARKS, combatPosition, fishingFloat, fishingPhase,
  targetActionsFor } from './survive-world-model.js';
import { groundHeight } from './survive-world-art.js';
import { createThreeWorldRenderer } from './survive-three-renderer.js';
import { createWorldFeedback } from './survive-world-feedback.js';
import { createSurviveMinimap } from './survive-minimap.js';
import { createSurviveAudio } from './survive-audio.js';
import { sampleWeatherState, worldClockSeconds } from './survive-weather.js';
import { getGraphicsQualityPreset, readStoredGraphicsQuality, writeStoredGraphicsQuality } from './survive-graphics-quality.js';
import { acceptRemoteStrike, enemyCountered, enemyCounterPose, enemyDefeated, enemyFallPose, receivedCombatDamage } from './survive-action-pose.js';

/** Shortest-arc angular step toward a target heading in radians. */
export function stepHeading(current, target, maxFraction) {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + delta * Math.max(0, Math.min(1, maxFraction));
}

const FIELD_THREAT = { HOG: 'Low threat', WOLF: 'Dangerous', BEAR: 'Severe threat', RAIDER: 'Camp attacker' };
const inEngageRange = (position, target) => Math.hypot(position.x - target.x, position.z - target.z) <= 5;

/** Missing/unsupported canvas leaves the existing accessible adventure fully operational. */
export function mountSurviveWorld(documentRoot, requestJson, onAction, rendererFactory = createThreeWorldRenderer, onAggro = () => {}) {
  const canvas = documentRoot.getElementById('surviveWorldCanvas');
  if (!canvas || typeof canvas.getContext !== 'function') return { setState() {}, dispose() {} };
  const shell = documentRoot.getElementById('surviveWorld');
  const feedback = documentRoot.getElementById('surviveWorldConnection');
  const actionList = documentRoot.getElementById('surviveWorldActions');
  const commandButton = documentRoot.getElementById('surviveCommandButton');
  const mainMenu = documentRoot.getElementById('surviveMainMenu');
  const labels = documentRoot.getElementById('surviveWorldLabels');
  const mapPlayer = documentRoot.getElementById('surviveMapPlayer');
  const mapSection = documentRoot.getElementById('surviveMapSection');
  const locationLabel = documentRoot.getElementById('surviveWorldLocation');
  const target = documentRoot.getElementById('surviveWorldEnemyMarker');
  const fishingCue = documentRoot.getElementById('surviveFishingCue');
  const weatherBadge = documentRoot.getElementById('surviveWeather');
  const weatherLabel = documentRoot.getElementById('surviveWeatherLabel');
  const audioToggle = documentRoot.getElementById('surviveAudioToggle');
  const qualityGroup = documentRoot.getElementById('surviveGraphicsQuality');
  const viewForStorage = documentRoot.defaultView;
  function readBrowserStorage() {
    try { return viewForStorage?.localStorage ?? null; } catch { return null; }
  }
  let activeQualityPreset = getGraphicsQualityPreset(readStoredGraphicsQuality(readBrowserStorage()));
  const qualityButtons = () => [...(qualityGroup?.querySelectorAll?.('[data-quality-preset]') ?? [])];
  function syncQualityButtons(preset) {
    if (qualityGroup?.dataset) qualityGroup.dataset.quality = preset.id;
    for (const button of qualityButtons()) {
      const selected = button.dataset?.qualityPreset?.toUpperCase() === preset.id;
      button.setAttribute?.('aria-pressed', String(selected));
    }
  }
  syncQualityButtons(activeQualityPreset);
  const audio = createSurviveAudio(documentRoot);
  const currentWeather = sampleWeatherState(0);
  let weatherClockBaseSeconds = 0;
  let weatherClockSyncedAtMs = Date.now();
  let lastWeatherToken = '';
  function syncWeatherHud(sample) {
    if (sample.active === lastWeatherToken) return;
    lastWeatherToken = sample.active;
    if (weatherBadge?.dataset) weatherBadge.dataset.weather = sample.active;
    weatherBadge?.setAttribute?.('aria-label', `Weather: ${sample.label}`);
    if (weatherLabel) weatherLabel.textContent = sample.label;
    audio.setWeather(sample.active);
  }
  syncWeatherHud(currentWeather);
  function syncAudioToggle() {
    if (!audioToggle?.setAttribute) return;
    const enabled = !audio.isMuted();
    audioToggle.setAttribute('aria-pressed', String(enabled));
    audioToggle.textContent = enabled ? 'Sound: On' : 'Sound: Off';
  }
  syncAudioToggle();
  let renderer;
  function releasePresence() {
    return requestJson(API.survive.leaveIsland, { method: 'POST', body: '{}', redirectOnUnauthorized: false,
      signal: AbortSignal.timeout(4000) }).catch(() => {
      feedback.textContent = 'Could not leave the island. Reload before using the text adventure.';
    });
  }
  try { renderer = rendererFactory(canvas); }
  catch (error) {
    feedback.textContent = `${error.message} Use the camp illustration and action menus below.`;
    canvas.hidden = true;
    let fallbackSurvivorId;
    const onFallbackToggle = () => {
      audio.unlock();
      audio.setMuted(!audio.isMuted());
      syncAudioToggle();
    };
    audioToggle?.addEventListener?.('click', onFallbackToggle);
    return {
      setState(nextState) {
        if (nextState && fallbackSurvivorId !== nextState.survivorId) {
          fallbackSurvivorId = nextState.survivorId;
          void releasePresence();
        }
      },
      dispose() {
        audioToggle?.removeEventListener?.('click', onFallbackToggle);
        audio.dispose();
      },
    };
  }
  documentRoot.getElementById('surviveCampScene').setAttribute('hidden', '');
  renderer.setQuality?.(activeQualityPreset);
  const worldFeedback = createWorldFeedback(documentRoot);
  const minimap = createSurviveMinimap(documentRoot);
  shell.dataset.active = 'true';
  const view = documentRoot.defaultView;
  const motionPreference = view.matchMedia?.('(prefers-reduced-motion: reduce)');
  const pressed = new Set();
  const listeners = [];
  let state = null;
  let targetSelected = false;
  let fieldTargetId = null;
  let busy = false;
  let disposed = false;
  let connected = false;
  let position = { x: 0, z: 0, heading: 0 };
  let drawHeading = 0;
  let confirmed = { ...position };
  let sequence = 0;
  let yaw = 0;
  let cameraZoom = 1;
  let lockedTargetId = null;
  let others = [];
  let wildlife = [];
  let encounter = null;
  let approachStartedAt = null;
  let gesture = null;
  let observedStrike = null;
  let enemyCounter = null;
  let lastCombatEnemy = null;
  let defeatedEnemy = null;
  let fishingDeadlines = null;
  let lastFishingPhase = null;
  let pulsePromise = null;
  let controller = null;
  let nextPulseAt = 0;
  let pulseInterval = 500;
  let frameId = 0;
  let previousFrameAt = 0;
  let controllerAxes = { right: 0, forward: 0, camera: 0, zoom: 0 };
  let lastActionSignature = '';
  let lastActionsBlocked;
  let drag = null;
  let leaveCanvasOnTab = false;
  let requestGeneration = 0;
  let desiredNameLabels = [];

  function listen(target, type, callback, options) {
    target.addEventListener(type, callback, options);
    listeners.push(() => target.removeEventListener(type, callback, options));
  }
  const isVisible = () => state && !documentRoot.hidden && !documentRoot.getElementById('surviveGame').hidden
    && !documentRoot.getElementById('surviveGame').inert
    && documentRoot.getElementById('surviveJoin').hidden;
  function stopWalking() { pressed.clear(); }
  function zoomCamera(change) {
    cameraZoom = Math.max(0.72, Math.min(1.55, cameraZoom + change));
  }
  function syncNameLabels() {
    const keeper = state?.waystationKeeper;
    const entries = [...LANDMARKS.map(landmark => ({ ...landmark, id: landmark.name, landmark: true })),
      ...(keeper ? [{ ...keeper, npc: true }] : []),
      ...others.map(other => ({ ...other, id: other.survivorId })),
      ...wildlife.map(animal => ({ ...animal, name: `${animal.kind.toLowerCase()} · ${fieldAnimalStatus(animal)}` }))];
    const oldById = new Map(desiredNameLabels.map(label => [label.id, label]));
    desiredNameLabels = entries.map(entry => {
      const label = oldById.get(entry.id)?.element || documentRoot.createElement('span');
      if (!oldById.has(entry.id)) label.hidden = true;
      const labelType = entry.landmark ? ' is-landmark'
        : entry.npc || entry.kind ? (entry.aggroMetres ? ' is-hostile' : ' is-passive') : '';
      label.className = `survive-world-label${labelType}`;
      if (entry.kind || entry.npc) label.dataset.fieldTarget = entry.id;
      label.textContent = entry.name;
      return { ...entry, element: label };
    });
    labels.replaceChildren(...desiredNameLabels.map(label => label.element));
  }

  async function sendPulse() {
    if (pulsePromise || !isVisible() || disposed) return pulsePromise;
    const generation = requestGeneration;
    const submittedState = state;
    const submitted = { ...position };
    const sentAt = Date.now();
    controller = new AbortController();
    const timeout = setTimeout(() => controller?.abort(), 4000);
    pulsePromise = (async () => {
      try {
        const snapshot = await requestJson(API.survive.movement, {
          method: 'POST', redirectOnUnauthorized: false, signal: controller.signal,
          body: JSON.stringify({ ...submitted, sequence: ++sequence }),
        });
        if (disposed || generation !== requestGeneration) return;
        if (submittedState.status !== state?.status || submittedState.fieldEncounter?.id !== state?.fieldEncounter?.id) return;
        if (!snapshot?.self || snapshot.self.survivorId !== state?.survivorId) throw new Error('The island session changed. Refresh your survivor.');
        sequence = Math.max(sequence, snapshot.self.sequence);
        confirmed = { x: snapshot.self.x, z: snapshot.self.z, heading: snapshot.self.heading };
        if (!connected || !snapshot.accepted || Math.hypot(submitted.x - confirmed.x, submitted.z - confirmed.z) > 0.2) {
          position = { ...confirmed };
        }
        connected = true;
        const previousOthers = new Map(others.map(other => [other.survivorId, other]));
        const receivedAtSeconds = performance.now() / 1000;
        others = snapshot.others.map(other => {
          const previous = previousOthers.get(other.survivorId);
          return { ...other, drawX: previous?.drawX ?? other.x, drawZ: previous?.drawZ ?? other.z,
            hitAtSeconds: receivedCombatDamage(previous, other) ? receivedAtSeconds : previous?.hitAtSeconds,
            strike: acceptRemoteStrike(previous?.strike, other.appearance?.strike, receivedAtSeconds) };
        });
        const previousWildlife = new Map(wildlife.map(animal => [animal.id, animal]));
        const roaming = snapshot.wildlife || [];
        // Aggro can arrive on the movement channel before the combat status refresh.
        const fieldAnimals = state.status === 'EXPLORING' && snapshot.encounter && snapshot.self.status === 'COMBAT'
          && !roaming.some(animal => animal.id === snapshot.encounter.id)
          ? [...roaming, snapshot.encounter] : roaming;
        const combatTarget = state.status === 'COMBAT' ? state.fieldEncounter ?? snapshot.encounter : null;
        wildlife = fieldAnimals.filter(animal => animal.id !== combatTarget?.id).map(animal => ({ ...animal,
          drawX: previousWildlife.get(animal.id)?.drawX ?? animal.x,
          drawZ: previousWildlife.get(animal.id)?.drawZ ?? animal.z,
        }));
        if (fieldTargetId !== state.waystationKeeper?.id && !wildlife.some(animal => animal.id === fieldTargetId)) fieldTargetId = null;
        if (combatTarget?.id !== encounter?.id) approachStartedAt = null;
        encounter = combatTarget;
        if (snapshot.self.status === 'COMBAT' && state?.status === 'EXPLORING') {
          stopWalking();
          onAggro();
        }
        syncNameLabels();
        pulseInterval = Math.max(500, pulseInterval * 0.9);
        feedback.textContent = `Live island · ${snapshot.onlineCount ?? others.length + 1} online`;
      } catch (error) {
        if (disposed || generation !== requestGeneration) return;
        connected = false;
        position = { ...confirmed };
        others = [];
        wildlife = [];
        syncNameLabels();
        stopWalking();
        pulseInterval = Math.min(15000, Math.max(1500, pulseInterval * 2));
        feedback.textContent = `Connection paused. Reconnecting… ${error.message || ''}`;
      } finally {
        clearTimeout(timeout);
        pulsePromise = null;
        nextPulseAt = Math.max(sentAt + pulseInterval, Date.now() + 30);
      }
    })();
    return pulsePromise;
  }

  function selectTarget() {
    if (state?.status !== 'COMBAT') return;
    if (!targetSelected) {
      targetSelected = true;
      target.setAttribute('aria-pressed', 'true');
    }
    openCommands();
  }

  function chooseFieldTarget(direction) {
    if (state?.status !== 'EXPLORING' || busy || !connected || mainMenu.open || !actionList.hidden) return false;
    if (lockedTargetId) return true;
    const visible = desiredNameLabels.filter(label => (label.kind || label.npc) && !label.element.hidden);
    if (!visible.length) return false;
    if (direction === 0) {
      const distance = label => Math.hypot(label.x - position.x, label.z - position.z);
      fieldTargetId = visible.reduce((nearest, label) => distance(label) < distance(nearest) ? label : nearest).id;
      leaveCanvasOnTab = false;
      audio.play('cursor');
      return true;
    }
    const current = visible.findIndex(label => label.id === fieldTargetId);
    const next = current < 0 ? (direction > 0 ? 0 : visible.length - 1) : current + direction;
    fieldTargetId = visible[(next + visible.length) % visible.length].id;
    audio.play('cursor');
    return true;
  }

  function closeCommands() {
    actionList.hidden = true;
    commandButton.setAttribute('aria-expanded', 'false');
  }

  function toggleTargetLock(event) {
    if (event.code !== 'KeyL' && event.code !== 'NumpadMultiply') return;
    if (event.altKey || event.ctrlKey || event.metaKey || !isVisible() || mainMenu.open) return;
    const id = state.status === 'COMBAT' ? encounter?.id : fieldTargetId;
    if (!lockedTargetId && (!connected || !id)) return;
    event.preventDefault();
    if (event.repeat) return;
    lockedTargetId = lockedTargetId ? null : id;
    audio.play(lockedTargetId ? 'lock' : 'cancel');
    if (!actionList.hidden) {
      closeCommands();
      canvas.focus({ preventScroll: true });
    }
  }

  function openCommands() {
    updateActions();
    if (commandButton.hidden) return;
    stopWalking();
    mainMenu.open = false;
    actionList.hidden = false;
    commandButton.setAttribute('aria-expanded', 'true');
    actionList.children[0]?.focus({ preventScroll: true });
    audio.play('confirm');
  }

  async function interact(action) {
    if (action === 'REEL_IN' && fishingPhase(fishingDeadlines, Date.now()) !== 'bite') return;
    if (state?.status === 'COMBAT') {
      if (action === 'SELECT_TARGET') {
        selectTarget();
      } else if (action === 'CHECK_TARGET' && targetSelected) {
        const threat = FIELD_THREAT[state.enemy] || 'Unknown threat';
        appendSurviveLogMessage(documentRoot, `${target.textContent} · ${threat}.`);
      } else if (!busy && targetActionsFor(state, targetSelected).includes(action) && state.actions.includes(action)) {
        onAction(action);
      }
      return;
    }
    if (action === 'TALK_WAYSTATION' && connected && !busy && state?.status === 'EXPLORING' && canTalkAt(position)) {
      stopWalking();
      await pulsePromise;
      await sendPulse();
      if (!disposed && connected && state?.status === 'EXPLORING' && canTalkAt(confirmed)) onAction(action);
      return;
    }
    const selected = wildlife.find(animal => animal.id === fieldTargetId);
    if (selected && action === 'CHECK_TARGET') {
      const claim = selected.claimed ? ` · ${fieldAnimalStatus(selected)}` : '';
      appendSurviveLogMessage(documentRoot, `${selected.kind.toLowerCase()} · ${FIELD_THREAT[selected.kind] || 'Unknown threat'}${claim}.`);
      return;
    }
    if (selected && selected.joinable !== false && action === 'ENGAGE' && connected && !busy && inEngageRange(position, selected)) {
      stopWalking();
      await pulsePromise;
      await sendPulse();
      const acknowledged = wildlife.find(animal => animal.id === selected.id);
      if (!disposed && connected && state?.status === 'EXPLORING' && fieldTargetId === selected.id
          && acknowledged && acknowledged.joinable !== false && inEngageRange(confirmed, acknowledged)) onAction(action, selected.id);
      return;
    }
    if (!connected || busy || !state || !actionsAt(position, state.actions, wildlife).includes(action)) return;
    stopWalking();
    // Acknowledge the current landmark before sending its durable command; never retry commands.
    await pulsePromise;
    await sendPulse();
    if (!disposed && connected && actionsAt(confirmed, state.actions, wildlife).includes(action)) onAction(action);
  }

  function canTalkAt(pose) {
    const keeper = state?.waystationKeeper;
    return keeper && Math.hypot(pose.x - keeper.x, pose.z - keeper.z) <= keeper.talkRange;
  }

  function updateActions() {
    const selected = wildlife.find(animal => animal.id === fieldTargetId);
    const fishing = fishingPhase(fishingDeadlines, Date.now());
    const available = state?.status === 'COMBAT' ? targetActionsFor(state, targetSelected)
      : state?.fishing ? actionsAt(position, state.actions, wildlife)
        .filter(action => action !== 'REEL_IN' || fishing === 'bite')
      : state?.status === 'EXPLORING' && selected ? ['CHECK_TARGET',
        ...(selected.joinable !== false && inEngageRange(position, selected) ? ['ENGAGE'] : [])]
      : state ? [...(state.status === 'EXPLORING' && canTalkAt(position) ? ['TALK_WAYSTATION'] : []),
        ...actionsAt(position, state.actions, wildlife)] : [];
    const blocked = state?.status === 'COMBAT' ? busy : busy || !connected;
    const weaponSkill = available.includes('WEAPON_SKILL') ? state.weaponSkill : '';
    const signature = [weaponSkill, ...available].join(',');
    if (signature === lastActionSignature) {
      if (blocked !== lastActionsBlocked) {
        for (const button of actionList.children) button.setAttribute('aria-disabled', String(blocked));
        lastActionsBlocked = blocked;
      }
      return;
    }
    lastActionSignature = signature;
    lastActionsBlocked = blocked;
    commandButton.hidden = available.length === 0;
    if (!available.length) closeCommands();
    const focusedAction = documentRoot.activeElement?.dataset?.worldAction;
    const nextFocus = focusedAction === 'CANCEL_FISHING' && available.includes('REEL_IN') ? 'REEL_IN' : focusedAction;
    const buttons = available.map(action => {
      const button = documentRoot.createElement('button');
      button.type = 'button';
      button.textContent = action === 'TALK_WAYSTATION' ? 'Talk to Waystation Keeper'
        : (action === 'WEAPON_SKILL' && weaponSkill) || ACTION_LABELS[action] || action;
      button.dataset.worldAction = action;
      button.setAttribute('aria-disabled', String(blocked));
      return button;
    });
    actionList.replaceChildren(...buttons);
    if (nextFocus) {
      (buttons.find(button => button.dataset.worldAction === nextFocus) || buttons[0] || canvas).focus({ preventScroll: true });
    }
  }

  if (audioToggle?.addEventListener) {
    listen(audioToggle, 'click', () => {
      audio.unlock();
      audio.setMuted(!audio.isMuted());
      syncAudioToggle();
    });
  }
  if (qualityGroup?.addEventListener) {
    listen(qualityGroup, 'click', event => {
      const button = event.target.closest?.('[data-quality-preset]');
      if (!button) return;
      audio.unlock();
      const persisted = writeStoredGraphicsQuality(readBrowserStorage(), button.dataset.qualityPreset);
      activeQualityPreset = getGraphicsQualityPreset(persisted.quality);
      syncQualityButtons(activeQualityPreset);
      renderer.setQuality?.(activeQualityPreset);
      audio.play('cursor');
    });
  }
  listen(actionList, 'click', event => {
    audio.unlock();
    const button = event.target.closest('[data-world-action]');
    if (button) void interact(button.dataset.worldAction);
  });
  listen(target, 'click', selectTarget);
  function selectFieldTarget(id) {
    if (lockedTargetId && lockedTargetId !== id) return;
    if (id && state?.status === 'EXPLORING' && connected && !busy
        && (id === state.waystationKeeper?.id || wildlife.some(animal => animal.id === id))) {
      leaveCanvasOnTab = false;
      fieldTargetId = id;
      openCommands();
    }
  }
  listen(labels, 'click', event => {
    selectFieldTarget(event.target.closest('[data-field-target]')?.dataset.fieldTarget);
  });
  listen(commandButton, 'click', () => {
    if (actionList.hidden) openCommands();
    else closeCommands();
  });
  listen(mainMenu, 'toggle', () => {
    if (mainMenu.open) {
      stopWalking();
      closeCommands();
      audio.play('confirm');
    } else {
      mapSection.open = false;
      audio.play('cancel');
    }
  });
  if (minimap.toggleButton?.addEventListener) {
    listen(minimap.toggleButton, 'click', () => {
      audio.unlock();
      minimap.toggle();
    });
  }
  listen(actionList, 'keydown', toggleTargetLock);
  listen(shell, 'keydown', event => {
    audio.unlock();
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
        || event.target.closest('input, select, textarea')) return;
    if (event.code === 'KeyM' && !event.repeat && isVisible()) {
      event.preventDefault();
      minimap.toggle();
    } else if (event.code === 'Minus' || event.code === 'NumpadSubtract') {
      event.preventDefault();
      if (event.repeat) return;
      mainMenu.open = !mainMenu.open;
      if (!mainMenu.open) canvas.focus({ preventScroll: true });
      else if (!mainMenu.dataset.paged) mainMenu.querySelector('.survive-main-menu-list summary').focus();
    } else if (event.code === 'Escape' && !event.target.closest('.survive-game-log')
        && (mainMenu.open || !actionList.hidden)) {
      event.preventDefault();
      if (mainMenu.open) {
        const panel = event.target.closest('details[open]');
        if (panel && panel !== mainMenu && mainMenu.contains(panel)) {
          panel.open = false;
          panel.querySelector(':scope > summary').focus({ preventScroll: true });
          return;
        }
      }
      mainMenu.open = false;
      closeCommands();
      audio.play('cancel');
      canvas.focus({ preventScroll: true });
    } else if (event.code === 'ArrowUp' || event.code === 'ArrowDown') {
      const panel = event.target.closest('.survive-main-menu-panel');
      const list = panel || event.target.closest('#surviveWorldActions, .survive-main-menu-list');
      if (!list) return;
      const menuRows = panel ? 'summary, button' : ':scope > button, :scope > details > summary, :scope > .survive-quality-control button';
      const rows = list === actionList ? actionList.children
        : list.querySelectorAll(menuRows);
      const options = [...rows].filter(row => !row.disabled && row.getClientRects().length > 0);
      const index = options.indexOf(event.target);
      if (index < 0) return;
      event.preventDefault();
      const step = event.code === 'ArrowUp' ? -1 : 1;
      options[(index + step + options.length) % options.length].focus();
    }
  });
  const directionKeys = new Map([['KeyW', 'forward'], ['ArrowUp', 'forward'], ['KeyS', 'back'], ['ArrowDown', 'back'],
    ['KeyA', 'left'], ['ArrowLeft', 'left'], ['KeyD', 'right'], ['ArrowRight', 'right']]);
  listen(canvas, 'keydown', event => {
    audio.unlock();
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const direction = directionKeys.get(event.code);
    if (direction) { event.preventDefault(); pressed.add(direction); }
    if (event.code === 'Tab' || event.code === 'Numpad0' || event.code === 'NumpadDecimal') {
      const step = event.shiftKey || event.code === 'NumpadDecimal' ? -1 : 1;
      if (event.code === 'Tab' && leaveCanvasOnTab) leaveCanvasOnTab = false;
      else if (chooseFieldTarget(step)) event.preventDefault();
    }
    if (event.code === 'F8' && chooseFieldTarget(0)) event.preventDefault();
    if (event.code === 'KeyQ') { event.preventDefault(); if (!lockedTargetId) yaw -= 0.12; }
    if (event.code === 'KeyR') { event.preventDefault(); if (!lockedTargetId) yaw += 0.12; }
    if (event.code === 'PageUp' || event.code === 'PageDown') {
      event.preventDefault();
      zoomCamera(event.code === 'PageUp' ? -0.13 : 0.13);
    }
    if (event.code === 'Home') {
      event.preventDefault();
      cameraZoom = 1;
      lockedTargetId = null;
      yaw = position.x === 0 && position.z === 0 ? 0 : position.heading + Math.PI;
    }
    toggleTargetLock(event);
    if ((event.code === 'Enter' || event.code === 'KeyE') && !event.repeat) {
      event.preventDefault();
      if (state?.status === 'COMBAT') selectTarget();
      else openCommands();
    }
    if (event.code === 'Escape') {
      stopWalking();
      fieldTargetId = null;
      lockedTargetId = null;
      leaveCanvasOnTab = true;
    }
  });
  listen(view, 'keyup', event => pressed.delete(directionKeys.get(event.code)));
  listen(canvas, 'blur', stopWalking);
  listen(view, 'blur', stopWalking);
  listen(documentRoot, 'visibilitychange', () => {
    stopWalking();
    if (documentRoot.hidden) {
      requestGeneration++;
      connected = false;
      others = [];
      controller?.abort();
    } else nextPulseAt = 0;
  });
  listen(canvas, 'pointerdown', event => {
    audio.unlock();
    if (event.button !== 0 || drag) return;
    canvas.focus({ preventScroll: true });
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, moved: false };
    canvas.setPointerCapture(event.pointerId);
  });
  listen(canvas, 'pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
    drag.moved = true;
    if (!lockedTargetId) yaw -= (event.clientX - drag.x) * 0.006;
    drag.x = event.clientX;
  });
  listen(canvas, 'pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const clicked = !drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4;
    drag = null;
    if (!clicked || !connected || busy || !isVisible()) return;
    const id = renderer.pickTarget(event.clientX, event.clientY);
    if (id && state.status === 'COMBAT' && id === (encounter?.id ?? 'combat-enemy')) selectTarget();
    else selectFieldTarget(id);
  });
  listen(canvas, 'lostpointercapture', event => { if (drag?.id === event.pointerId) drag = null; });
  listen(canvas, 'pointercancel', event => { if (drag?.id === event.pointerId) drag = null; });
  listen(canvas, 'wheel', event => {
    if (documentRoot.activeElement !== canvas || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    zoomCamera(Math.sign(event.deltaY) * 0.10);
  }, { passive: false });
  listen(canvas, 'webglcontextlost', event => {
    event.preventDefault();
    stopWalking();
    connected = false;
    feedback.textContent = '3D graphics stopped. Reload to restore the island; the action menus remain available.';
    dispose();
    delete shell.dataset.active;
    actionList.replaceChildren();
    closeCommands();
    commandButton.hidden = true;
    void releasePresence();
    canvas.hidden = true;
    documentRoot.getElementById('surviveCampScene').removeAttribute('hidden');
  });

  function animate(timestamp) {
    if (disposed) return;
    const seconds = Math.min(0.05, Math.max(0, (timestamp - previousFrameAt) / 1000));
    previousFrameAt = timestamp;
    if (isVisible()) {
      const previousPosition = position;
      if (!lockedTargetId) yaw += controllerAxes.camera * seconds * 2.4;
      if (controllerAxes.zoom) zoomCamera(controllerAxes.zoom * seconds * 0.8);
      if (connected && !busy && state.status === 'EXPLORING') {
        const right = Number(pressed.has('right')) - Number(pressed.has('left')) + controllerAxes.right;
        const forward = Number(pressed.has('forward')) - Number(pressed.has('back')) + controllerAxes.forward;
        // Stop prediction beyond a small unacknowledged window, including a stalled request.
        if (Math.hypot(position.x - confirmed.x, position.z - confirmed.z) < 5) {
          position = advancePosition(position, right, forward, yaw, seconds);
        }
      }
      for (const other of [...others, ...wildlife]) {
        other.drawX ??= other.x;
        other.drawZ ??= other.z;
        const dx = other.x - other.drawX;
        const dz = other.z - other.drawZ;
        other.moving = !motionPreference?.matches && Math.hypot(dx, dz) > 0.08;
        other.drawX += dx * Math.min(1, seconds * 8);
        other.drawZ += dz * Math.min(1, seconds * 8);
      }
      const moving = !motionPreference?.matches && Math.hypot(position.x - previousPosition.x, position.z - previousPosition.z) > 0.001;
      const enemy = encounterPosition(position, yaw, timestamp);
      if (state.status === 'COMBAT') {
        lastCombatEnemy = { x: enemy.x, z: enemy.z, kind: state.enemy,
          heading: Math.atan2(position.x - enemy.x, position.z - enemy.z) };
      }
      if (lockedTargetId) {
        const focus = state.status === 'COMBAT' ? enemy
          : wildlife.find(animal => animal.id === lockedTargetId) ?? state.waystationKeeper;
        if (focus?.id === lockedTargetId && (state.status === 'COMBAT' || Math.hypot(focus.x - position.x, focus.z - position.z) <= 32)) {
          yaw = Math.atan2(position.x - (focus.drawX ?? focus.x), position.z - (focus.drawZ ?? focus.z));
        } else {
          lockedTargetId = null;
        }
      }
      const pose = gesture && !motionPreference?.matches ? { action: gesture.action, ageSeconds: (Date.now() - gesture.at) / 1000 } : null;
      const counter = enemyCounter && !motionPreference?.matches
        ? enemyCounterPose((Date.now() - enemyCounter.at) / 1000, enemyCounter.landed) : null;
      const fall = defeatedEnemy && !motionPreference?.matches
        ? enemyFallPose((Date.now() - defeatedEnemy.at) / 1000) : null;
      if (!fall) defeatedEnemy = null;
      const fishing = fishingPhase(fishingDeadlines, Date.now());
      if (fishing === 'bite' && lastFishingPhase !== 'bite') audio.play('bite');
      lastFishingPhase = fishing;
      drawHeading = motionPreference?.matches ? position.heading : stepHeading(drawHeading, position.heading, Math.min(1, seconds * 14));
      const combatEffect = pose && (pose.action === 'ATTACK' || pose.action === 'WEAPON_SKILL')
        ? { weaponSkill: pose.action === 'WEAPON_SKILL', ageSeconds: pose.ageSeconds } : null;
      const elapsedSeconds = Math.max(0, (Date.now() - weatherClockSyncedAtMs) / 1000);
      sampleWeatherState(weatherClockBaseSeconds + elapsedSeconds, currentWeather);
      syncWeatherHud(currentWeather);
      const rendered = renderer.draw({ ...position, heading: drawHeading, moving, fishing,
        locked: Boolean(lockedTargetId), combatEffect, weather: currentWeather, animate: !motionPreference?.matches }, yaw, state,
        others.map(other => ({ ...other, x: other.drawX, z: other.drawZ })), timestamp / 1000,
        wildlife.map(animal => ({ ...animal, x: animal.drawX, z: animal.drawZ })), enemy, pose, cameraZoom, counter,
        fall ? { ...defeatedEnemy, fall } : null, fieldTargetId);
      worldFeedback.draw(rendered.project, enemy);
      minimap.draw({ position, yaw, state, others, wildlife, enemy: state.status === 'COMBAT' ? enemy : null });
      if (fishingCue) {
        const float = fishing ? rendered.project(fishingFloat(position.x, position.z)) : null;
        fishingCue.hidden = !float?.visible;
        const message = fishing === 'bite' ? 'Bite! Reel in' : 'Line cast';
        if (float) {
          if (fishingCue.textContent !== message) fishingCue.textContent = message;
          fishingCue.style.left = `${(float.x + 1) * 50}%`;
          fishingCue.style.top = `${(1 - float.y) * 50}%`;
        }
      }
      for (const label of desiredNameLabels) {
        const animal = wildlife.find(candidate => candidate.id === label.id);
        const x = animal?.drawX ?? label.x;
        const z = animal?.drawZ ?? label.z;
        const y = groundHeight(x, z) + (label.landmark ? 4 : label.npc ? 2.25
          : ['BEAR', 'RAIDER'].includes(animal?.kind) ? 3 : animal ? 2 : 3);
        const projected = rendered.project([x, y, z]);
        label.element.hidden = !projected.visible || ((animal || label.npc) && Math.hypot(position.x - x, position.z - z) > 32);
        if (animal || label.npc) label.element.dataset.selected = String(label.id === fieldTargetId);
        label.element.style.left = `${(projected.x + 1) * 50}%`;
        label.element.style.top = `${(1 - projected.y) * 50}%`;
      }
      if (connected && mapSection.open) {
        mapPlayer.removeAttribute('hidden');
        mapPlayer.setAttribute('transform',
          `translate(${position.x.toFixed(1)} ${position.z.toFixed(1)}) rotate(${-position.heading * 180 / Math.PI})`);
      } else if (!connected) {
        mapPlayer.setAttribute('hidden', '');
      }
      const nearest = [...LANDMARKS].sort((a, b) => Math.hypot(a.x - position.x, a.z - position.z) - Math.hypot(b.x - position.x, b.z - position.z))[0];
      locationLabel.textContent = `${nearest.name} · ${Math.round(Math.hypot(nearest.x - position.x, nearest.z - position.z))} m`;
      updateActions();
      if (Date.now() >= nextPulseAt) void sendPulse();
    }
    frameId = view.requestAnimationFrame(animate);
  }

  function encounterPosition(player, cameraYaw, timestamp) {
    if (!encounter) return combatPosition(player, cameraYaw);
    if (encounter.claimed) return encounter;
    if (state.nextStrikeAt) approachStartedAt ??= timestamp;
    const dx = player.x - encounter.x;
    const dz = player.z - encounter.z;
    const distance = Math.hypot(dx, dz);
    if (approachStartedAt === null || distance <= 2.1) return encounter;
    const progress = Math.min(1, (timestamp - approachStartedAt) / 1700);
    const fraction = (1 - 2.1 / distance) * progress;
    return { ...encounter, x: encounter.x + dx * fraction, z: encounter.z + dz * fraction,
      moving: progress < 1 && !motionPreference?.matches };
  }
  frameId = view.requestAnimationFrame(animate);
  function dispose() {
    if (disposed) return;
    disposed = true;
    requestGeneration++;
    controller?.abort();
    view.cancelAnimationFrame(frameId);
    for (const remove of listeners) remove();
    renderer.dispose();
    audio.dispose();
    mapPlayer.setAttribute('hidden', '');
    worldFeedback.dispose();
    minimap.dispose();
    labels.replaceChildren();
  }
  return {
    setState(nextState, isBusy = false) {
      if (disposed) return;
      worldFeedback.acceptState(nextState);
      const sameSurvivor = state?.survivorId === nextState?.survivorId;
      const confirmedStrike = acceptRemoteStrike(sameSurvivor ? observedStrike : null, nextState?.strike, 0);
      if (enemyCountered(state, nextState)) {
        enemyCounter = { at: Date.now(), landed: nextState.health < state.health };
        audio.play('hit');
      }
      if (lastCombatEnemy && enemyDefeated(state, nextState) && !motionPreference?.matches) {
        defeatedEnemy = { ...lastCombatEnemy, at: Date.now() };
      }
      if (sameSurvivor && enemyDefeated(state, nextState)) audio.play('victory');
      if (nextState?.status !== 'COMBAT') lastCombatEnemy = null;
      if (sameSurvivor && confirmedStrike && confirmedStrike !== observedStrike) {
        gesture = { action: confirmedStrike.weaponSkill ? 'WEAPON_SKILL' : 'ATTACK', at: Date.now() };
        audio.play(confirmedStrike.weaponSkill ? 'weaponSkill' : 'attack');
      } else if (nextState && !Object.hasOwn(nextState, 'strike') && sameSurvivor && state.nextStrikeAt
          && nextState.revision > state.revision && nextState.enemyHealth < state.enemyHealth
          && (nextState.status === 'COMBAT' || nextState.combatOutcome?.startsWith('You defeated '))) {
        gesture = { action: 'ATTACK', at: Date.now() };
        audio.play('attack');
      }
      observedStrike = confirmedStrike;
      if (nextState?.status !== 'COMBAT' || state?.survivorId !== nextState.survivorId || state?.enemy !== nextState.enemy) {
        enemyCounter = null;
        targetSelected = false;
        target.setAttribute('aria-pressed', 'false');
      }
      if (nextState?.fieldEncounter || nextState?.nextStrikeAt) {
        targetSelected = true;
        target.setAttribute('aria-pressed', 'true');
      }
      if (nextState?.status !== 'EXPLORING') fieldTargetId = null;
      const nextTargetId = nextState?.status === 'COMBAT' ? (nextState.fieldEncounter ?? encounter)?.id : fieldTargetId;
      if (!sameSurvivor || lockedTargetId !== nextTargetId) lockedTargetId = null;
      if (state?.survivorId !== nextState?.survivorId) {
        requestGeneration++;
        controller?.abort();
        connected = false;
        sequence = 0;
        position = { x: 0, z: 0, heading: 0 };
        drawHeading = 0;
        confirmed = { ...position };
        others = [];
        wildlife = [];
        fieldTargetId = null;
        encounter = null;
        cameraZoom = 1;
        yaw = 0;
        approachStartedAt = null;
        gesture = null;
        enemyCounter = null;
        lastCombatEnemy = null;
        defeatedEnemy = null;
        stopWalking();
        nextPulseAt = 0;
      }
      if (nextState?.status !== 'COMBAT') {
        encounter = null;
        approachStartedAt = null;
      } else if (nextState.fieldEncounter) {
        if (encounter?.id !== nextState.fieldEncounter.id) approachStartedAt = null;
        encounter = nextState.fieldEncounter;
        if (wildlife.some(animal => animal.id === encounter.id)) {
          wildlife = wildlife.filter(animal => animal.id !== encounter.id);
          syncNameLabels();
        }
      }
      if (state !== nextState) {
        const now = Date.now();
        if (nextState?.fishing && !state?.fishing && connected) {
          yaw = Math.atan2(position.x, position.z) + Math.PI;
          stopWalking();
        }
        fishingDeadlines = nextState?.fishing ? {
          biteAt: now + nextState.fishing.millisecondsUntilBite,
          escapeAt: now + nextState.fishing.millisecondsUntilEscape,
        } : null;
      }
      state = nextState;
      if (nextState?.phase) {
        audio.setPhase(nextState.phase);
        weatherClockBaseSeconds = worldClockSeconds(nextState);
        weatherClockSyncedAtMs = Date.now();
        sampleWeatherState(weatherClockBaseSeconds, currentWeather);
        syncWeatherHud(currentWeather);
      }
      busy = isBusy;
      if (busy || state?.status !== 'EXPLORING') stopWalking();
    },
    animateAction(action) {
      gesture = { action, at: Date.now() };
      if (['GATHER', 'GATHER_STONE', 'BUILD_SHELTER', 'BUILD_BOAT', 'CRAFT_CLUB', 'CRAFT_AXE', 'CRAFT_SPEAR'].includes(action)) {
        audio.play('gather');
      }
    },
    setControllerAxes(right, forward, camera, zoom = 0) { controllerAxes = { right, forward, camera, zoom }; },
    stopInput() {
      stopWalking();
      controllerAxes = { right: 0, forward: 0, camera: 0, zoom: 0 };
    },
    dispose,
  };
}

function fieldAnimalStatus(animal) {
  if (animal.claimed) return animal.joinable ? 'party fight' : 'claimed';
  return animal.aggroMetres ? 'hostile' : 'passive';
}
