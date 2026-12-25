/** The target HUD reflects current combat state. Command results belong in the chat log. */
import { groundHeight } from './survive-world-art.js';

const ENEMIES = { HOG: 'Wild hog', WOLF: 'Grey wolf', BEAR: 'Brown bear', RAIDER: 'Camp raider' };
const ENEMY_HEALTH = { HOG: 5, WOLF: 8, BEAR: 14, RAIDER: 6 };
const DAMAGE_POPUP_MS = 1100;

export function createWorldFeedback(documentRoot) {
  const combat = documentRoot.getElementById('surviveWorldCombat');
  const marker = documentRoot.getElementById('surviveWorldEnemyMarker');
  const title = documentRoot.getElementById('surviveWorldCombatTitle');
  const enemyName = documentRoot.getElementById('surviveWorldEnemyName');
  const meter = documentRoot.getElementById('surviveWorldEnemyMeter');
  const damageLayer = documentRoot.getElementById('surviveWorldDamageLayer');
  let targetHeight = 2;
  let lastEncounterKey = null;
  let lastEnemyHealth = null;
  let lastStateRef = null;
  const popups = [];

  function clearPopups() {
    while (popups.length) {
      const item = popups.pop();
      item.element.remove?.();
    }
    damageLayer?.replaceChildren?.();
  }

  function spawnDamagePopup(amount) {
    if (!(amount > 0) || !damageLayer?.appendChild || typeof documentRoot.createElement !== 'function') return;
    const element = documentRoot.createElement('span');
    element.className = 'survive-damage-popup';
    element.textContent = `-${amount}`;
    damageLayer.appendChild(element);
    popups.push({ element, expiresAt: Date.now() + DAMAGE_POPUP_MS, offsetIndex: popups.length % 3 });
  }

  function hideTarget() {
    combat.hidden = true;
    marker.hidden = true;
    lastEncounterKey = null;
    lastEnemyHealth = null;
    lastStateRef = null;
    clearPopups();
  }

  return {
    acceptState(state) {
      if (state?.status !== 'COMBAT') {
        hideTarget();
        return;
      }
      const encounterKey = `${state.survivorId || ''}:${state.fieldEncounter?.id || state.enemy || ''}`;
      if (encounterKey !== lastEncounterKey) {
        clearPopups();
        lastEncounterKey = encounterKey;
        lastEnemyHealth = Number.isFinite(state.enemyHealth) ? state.enemyHealth : null;
        lastStateRef = state;
      } else if (state !== lastStateRef && Number.isFinite(state.enemyHealth)) {
        if (lastEnemyHealth !== null && state.enemyHealth < lastEnemyHealth) {
          spawnDamagePopup(lastEnemyHealth - state.enemyHealth);
        }
        lastEnemyHealth = state.enemyHealth;
        lastStateRef = state;
      }
      combat.hidden = false;
      marker.hidden = false;
      const heading = state.nextStrikeAt ? 'In combat' : 'Ready to engage';
      targetHeight = state.enemy === 'BEAR' ? 3.1 : state.enemy === 'RAIDER' ? 2.8 : 2;
      const label = `${ENEMIES[state.enemy] || 'Wild animal'} · ${state.enemyHealth} health`;
      if (title.textContent !== heading) title.textContent = heading;
      if (enemyName.textContent !== label) enemyName.textContent = label;
      if (marker.textContent !== label) marker.textContent = label;
      meter.max = ENEMY_HEALTH[state.enemy] || state.enemyHealth;
      meter.value = state.enemyHealth;
    },
    draw(project, enemy) {
      if (combat.hidden) return;
      const projected = project([enemy.x, groundHeight(enemy.x, enemy.z) + targetHeight, enemy.z]);
      marker.hidden = !projected.visible;
      const left = `${(projected.x + 1) * 50}%`;
      const top = `${(1 - projected.y) * 50}%`;
      marker.style.left = left;
      marker.style.top = top;
      const now = Date.now();
      for (let index = popups.length - 1; index >= 0; index--) {
        const popup = popups[index];
        if (now >= popup.expiresAt) {
          popup.element.remove?.();
          popups.splice(index, 1);
          continue;
        }
        popup.element.hidden = !projected.visible;
        popup.element.style.left = left;
        popup.element.style.top = top;
        if (popup.offsetIndex) {
          popup.element.style.marginLeft = `${(popup.offsetIndex - 1) * 14}px`;
        }
      }
    },
    dispose: hideTarget,
  };
}
