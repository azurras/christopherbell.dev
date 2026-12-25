import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldFeedback } from '../../main/resources/static/js/survive-world-feedback.js';
import { combatPosition, cameraMatrix, projectPoint } from '../../main/resources/static/js/survive-world-model.js';

test('combat placement stays in front of the follow camera regardless of survivor heading', () => {
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const position = { x: 2, z: 5, heading: yaw + Math.PI };
    const enemy = combatPosition(position, yaw);
    const projected = projectPoint(cameraMatrix(position, yaw, 16 / 9), [enemy.x, 1, enemy.z]);
    assert.equal(projected.visible, true);
    assert.ok(projected.x > 0.1 && projected.x < 0.5, 'enemy must be visible beside the survivor silhouette');
  }
});

test('the combat HUD shows current target state and clears when the encounter ends', () => {
  const nodes = new Map();
  const documentRoot = { getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, { hidden: true, style: {}, textContent: '' });
    return nodes.get(id);
  } };
  const feedback = createWorldFeedback(documentRoot);
  const combat = documentRoot.getElementById('surviveWorldCombat');
  const marker = documentRoot.getElementById('surviveWorldEnemyMarker');
  feedback.acceptState({ status: 'COMBAT', enemy: 'HOG', enemyHealth: 3, nextStrikeAt: 'scheduled' });
  assert.equal(combat.hidden, false);
  assert.equal(marker.textContent, 'Wild hog · 3 health');
  assert.equal(documentRoot.getElementById('surviveWorldCombatTitle').textContent, 'In combat');
  assert.equal(documentRoot.getElementById('surviveWorldEnemyMeter').value, 3);
  feedback.draw(() => ({ x: 0, y: 0, visible: true }), { x: 0, z: -3 });
  assert.equal(marker.style.left, '50%');
  feedback.acceptState({ status: 'COMBAT', enemy: 'RAIDER', enemyHealth: 4, nextStrikeAt: 'scheduled' });
  assert.equal(marker.textContent, 'Camp raider · 4 health');
  assert.equal(documentRoot.getElementById('surviveWorldEnemyMeter').max, 6);
  feedback.acceptState({ status: 'COMBAT', enemy: 'RAIDER', enemyHealth: 4, nextStrikeAt: null });
  assert.equal(documentRoot.getElementById('surviveWorldCombatTitle').textContent, 'Ready to engage');
  assert.equal(combat.hidden, false);
  feedback.acceptState({ status: 'EXPLORING' });
  assert.equal(combat.hidden, true);
  assert.equal(marker.hidden, true);
});

test('floating damage popups spawn once per enemyHealth drop and clear on combat end or dispose', context => {
  let now = 5000;
  context.mock.method(Date, 'now', () => now);
  const nodes = new Map();
  function createNode() {
    const node = {
      hidden: false,
      style: {},
      textContent: '',
      className: '',
      children: [],
      appendChild(child) { this.children.push(child); },
      replaceChildren(...items) { this.children = items; },
      remove() {
        const layer = nodes.get('surviveWorldDamageLayer');
        if (layer) layer.children = layer.children.filter(item => item !== node);
      },
    };
    return node;
  }
  const documentRoot = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, createNode());
      return nodes.get(id);
    },
    createElement: createNode,
  };
  const feedback = createWorldFeedback(documentRoot);
  const layer = documentRoot.getElementById('surviveWorldDamageLayer');

  feedback.acceptState({ status: 'COMBAT', survivorId: 's1', enemy: 'WOLF', enemyHealth: 8, nextStrikeAt: 'scheduled' });
  assert.equal(layer.children.length, 0);

  const hitState = { status: 'COMBAT', survivorId: 's1', enemy: 'WOLF', enemyHealth: 5, nextStrikeAt: 'scheduled' };
  feedback.acceptState(hitState);
  assert.equal(layer.children.length, 1);
  assert.equal(layer.children[0].textContent, '-3');

  feedback.acceptState(hitState);
  feedback.acceptState({ ...hitState });
  assert.equal(layer.children.length, 1, 'repeated identical health updates must not duplicate popups');

  feedback.draw(() => ({ x: 0.2, y: 0.1, visible: true }), { x: 0, z: -3 });
  assert.equal(layer.children[0].style.left, '60%');

  now += 1200;
  feedback.draw(() => ({ x: 0.2, y: 0.1, visible: true }), { x: 0, z: -3 });
  assert.equal(layer.children.length, 0);

  feedback.acceptState({ status: 'COMBAT', survivorId: 's1', enemy: 'WOLF', enemyHealth: 2, nextStrikeAt: 'scheduled' });
  assert.equal(layer.children.length, 1);
  feedback.dispose();
  assert.equal(layer.children.length, 0);
});
