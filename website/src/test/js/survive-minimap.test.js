import assert from 'node:assert/strict';
import test from 'node:test';
import { cardinalHeading, createSurviveMinimap, formatWorldCoords, projectToRadar, worldToGridSquare } from '../../main/resources/static/js/survive-minimap.js';
import { blendPhaseLighting, PHASE_LIGHTING } from '../../main/resources/static/js/survive-three-renderer.js';

test('worldToGridSquare maps island bounds into A-1..H-8 with camp near E-5', () => {
  assert.equal(worldToGridSquare(0, 0), 'E-5');
  assert.equal(worldToGridSquare(-80, -80), 'A-1');
  assert.equal(worldToGridSquare(79.9, 79.9), 'H-8');
  assert.equal(worldToGridSquare(-120, 120), 'A-8');
  assert.equal(worldToGridSquare(120, -120), 'H-1');
});

test('formatWorldCoords formats integer metres and safely defaults non-finite inputs', () => {
  assert.equal(formatWorldCoords(0, 0), '0, 0 m');
  assert.equal(formatWorldCoords(-0.2, 0.2), '0, 0 m');
  assert.equal(formatWorldCoords(-24.4, 38.6), '-24, 39 m');
  assert.equal(formatWorldCoords(Number.NaN, Number.POSITIVE_INFINITY), '0, 0 m');
});

test('cardinalHeading treats -Z as North across the compass', () => {
  assert.equal(cardinalHeading(0), 'N');
  assert.equal(cardinalHeading(-Math.PI / 2), 'E');
  assert.equal(cardinalHeading(Math.PI), 'S');
  assert.equal(cardinalHeading(Math.PI / 2), 'W');
  assert.equal(cardinalHeading(-Math.PI / 4), 'NE');
  assert.equal(cardinalHeading(Math.PI / 4), 'NW');
});

test('projectToRadar scales nearby targets and clamps distant coordinates to the rim', () => {
  const near = projectToRadar(0, 0, 20, -10, 40, 40);
  assert.equal(near.x, 20);
  assert.equal(near.y, -10);
  assert.equal(near.clamped, false);

  const far = projectToRadar(0, 0, 100, 0, 40, 40);
  assert.equal(far.x, 40);
  assert.equal(far.y, 0);
  assert.equal(far.clamped, true);
});

test('blendPhaseLighting preserves endpoints and returns integer RGB colors at midpoints', () => {
  const start = blendPhaseLighting(PHASE_LIGHTING.DAY, PHASE_LIGHTING.NIGHT, 0);
  assert.deepEqual(start.sunDir, PHASE_LIGHTING.DAY.sunDir);
  assert.equal(start.skyTop, PHASE_LIGHTING.DAY.skyTop);
  assert.equal(start.fogDensity, PHASE_LIGHTING.DAY.fogDensity);

  const end = blendPhaseLighting(PHASE_LIGHTING.DAY, PHASE_LIGHTING.NIGHT, 1);
  assert.deepEqual(end.sunDir, PHASE_LIGHTING.NIGHT.sunDir);
  assert.equal(end.skyTop, PHASE_LIGHTING.NIGHT.skyTop);
  assert.equal(end.stars, PHASE_LIGHTING.NIGHT.stars);

  const reusable = { sunDir: [0, 0, 0] };
  const mid = blendPhaseLighting(PHASE_LIGHTING.DAY, PHASE_LIGHTING.NIGHT, 0.5, reusable);
  assert.equal(mid, reusable);
  for (const field of ['skyTop', 'skyHorizon', 'cloudColor', 'sunColor', 'hemiSky', 'hemiGround', 'fogColor']) {
    assert.ok(Number.isInteger(mid[field]), `${field} must be an integer 0xRRGGBB color`);
    assert.ok(mid[field] >= 0 && mid[field] <= 0xffffff, `${field} must stay in RGB bounds`);
  }
  assert.equal(mid.stars, 0.5);
  assert.equal(mid.sunDir.length, 3);
  assert.ok(mid.sunDir[0] > 0.52 && mid.sunDir[0] < 0.58);
});

test('createSurviveMinimap highlights party members by state.party.name and toggles cleanly', () => {
  const nodes = new Map();
  function makeNode() {
    const attrs = new Map();
    return {
      hidden: false,
      dataset: {},
      textContent: '',
      children: [],
      setAttribute(name, value) { attrs.set(name, value); },
      getAttribute(name) { return attrs.get(name) ?? null; },
      replaceChildren(...items) { this.children = items; },
    };
  }
  const documentRoot = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, makeNode());
      return nodes.get(id);
    },
    createElementNS() { return makeNode(); },
  };
  const minimap = createSurviveMinimap(documentRoot);
  minimap.draw({
    position: { x: 0, z: -20, heading: Math.PI },
    yaw: 0,
    state: {
      status: 'EXPLORING',
      party: { state: 'MEMBER', name: 'Shantotto' },
      waystationKeeper: { id: 'waystation-keeper', name: 'Waystation Keeper', x: 2, z: -35 },
    },
    others: [
      { survivorId: 'p1', name: 'Shantotto', x: 5, z: -5 },
      { survivorId: 'p2', name: 'Kupipi', x: -5, z: -5 },
    ],
    wildlife: [],
    enemy: null,
  });
  assert.equal(documentRoot.getElementById('surviveMinimapGrid').textContent, 'E-4');
  assert.equal(documentRoot.getElementById('surviveMinimapCoords').textContent, '0, -20 m');
  assert.equal(documentRoot.getElementById('surviveMinimapHeading').textContent, 'N');
  const blips = documentRoot.getElementById('surviveMinimapBlips').children;
  assert.ok(blips.some(node => node.getAttribute('class').includes('is-party')));
  assert.ok(blips.some(node => node.getAttribute('class').includes('is-player')));
  assert.ok(blips.some(node => node.getAttribute('class').includes('is-waystation')));
  assert.ok(blips.some(node => node.getAttribute('class').includes('is-keeper')));

  minimap.toggle();
  assert.equal(documentRoot.getElementById('surviveMinimapBody').hidden, true);
  assert.equal(documentRoot.getElementById('surviveMinimapToggle').getAttribute('aria-expanded'), 'false');
  minimap.dispose();
  assert.equal(documentRoot.getElementById('surviveMinimapBlips').children.length, 0);
});
