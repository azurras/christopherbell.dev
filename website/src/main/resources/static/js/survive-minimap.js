/** Pure radar math and FFXI-style corner minimap controller for Survive's 3D island. */
import { LANDMARKS } from './survive-world-model.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ISLAND_HALF_SPAN = 80;
const GRID_CELLS = 8;
const CELL_SIZE = (ISLAND_HALF_SPAN * 2) / GRID_CELLS;
const COLUMNS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const DEFAULT_RANGE = 45;
const DEFAULT_RADIUS = 46;

/** Map island metres (-80..80) to an 8x8 FFXI grid square (A-1..H-8); camp (0,0) is E-5. */
export function worldToGridSquare(x, z) {
  const safeX = Number.isFinite(x) ? x : 0;
  const safeZ = Number.isFinite(z) ? z : 0;
  const col = Math.max(0, Math.min(GRID_CELLS - 1, Math.floor((safeX + ISLAND_HALF_SPAN) / CELL_SIZE)));
  const row = Math.max(0, Math.min(GRID_CELLS - 1, Math.floor((safeZ + ISLAND_HALF_SPAN) / CELL_SIZE)));
  return `${COLUMNS[col]}-${row + 1}`;
}

/** Format rounded island coordinates in metres, defaulting non-finite values to 0, 0 m. */
export function formatWorldCoords(x, z) {
  const safeX = Number.isFinite(x) ? Math.round(x) : 0;
  const safeZ = Number.isFinite(z) ? Math.round(z) : 0;
  return `${Object.is(safeX, -0) ? 0 : safeX}, ${Object.is(safeZ, -0) ? 0 : safeZ} m`;
}

/** Return 8-wind cardinal label for camera yaw radians where -Z is North. */
export function cardinalHeading(yawRadians) {
  const safeYaw = Number.isFinite(yawRadians) ? yawRadians : 0;
  const degrees = ((Math.atan2(-Math.sin(safeYaw), Math.cos(safeYaw)) * 180) / Math.PI + 360) % 360;
  return CARDINALS[Math.round(degrees / 45) % CARDINALS.length];
}

/** Project a world coordinate onto radar space relative to origin, clamped to radius. */
export function projectToRadar(originX, originZ, targetX, targetZ, range = DEFAULT_RANGE, radius = DEFAULT_RADIUS) {
  if (!(range > 0) || !(radius > 0)) return { x: 0, y: 0, clamped: false };
  const dx = targetX - originX;
  const dz = targetZ - originZ;
  const distance = Math.hypot(dx, dz);
  if (!(distance > 0)) return { x: 0, y: 0, clamped: false };
  const clamped = distance > range;
  const scale = clamped ? radius / distance : radius / range;
  return { x: dx * scale, y: dz * scale, clamped };
}

function createSvgNode(documentRoot, tag, attributes) {
  const node = documentRoot.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) {
    node.setAttribute?.(key, String(value));
  }
  return node;
}

function isPartyMember(state, other) {
  return state?.party?.state === 'MEMBER' && Boolean(state.party.name) && other.name === state.party.name;
}

/** Mount optional corner radar DOM bindings while staying safe on minimal test mocks. */
export function createSurviveMinimap(documentRoot) {
  const root = documentRoot.getElementById('surviveMinimap');
  const gridLabel = documentRoot.getElementById('surviveMinimapGrid');
  const coordsLabel = documentRoot.getElementById('surviveMinimapCoords');
  const headingLabel = documentRoot.getElementById('surviveMinimapHeading');
  const toggleButton = documentRoot.getElementById('surviveMinimapToggle');
  const body = documentRoot.getElementById('surviveMinimapBody');
  const blipsLayer = documentRoot.getElementById('surviveMinimapBlips');
  const playerArrow = documentRoot.getElementById('surviveMinimapPlayer');
  let collapsed = false;
  let lastGrid = '';
  let lastCoords = '';
  let lastHeading = '';
  let lastAngle = '';
  let lastBlipsKey = '';

  function setCollapsed(next) {
    collapsed = Boolean(next);
    if (root?.dataset) root.dataset.collapsed = String(collapsed);
    if (body) body.hidden = collapsed;
    toggleButton?.setAttribute?.('aria-expanded', String(!collapsed));
    if (toggleButton) toggleButton.textContent = collapsed ? 'Show' : 'Radar';
  }

  function clearBlips() {
    lastBlipsKey = '';
    blipsLayer?.replaceChildren?.();
  }

  function buildBlipEntries(position, state, others, wildlife, enemy) {
    const entries = [];
    for (const landmark of LANDMARKS) {
      const point = projectToRadar(position.x, position.z, landmark.x, landmark.z);
      const isWaystation = landmark.name === 'Waystation';
      if (point.clamped && landmark.name !== 'Camp' && !isWaystation) continue;
      entries.push({
        kind: landmark.name === 'Camp' ? 'camp' : isWaystation ? 'waystation' : 'landmark',
        x: point.x,
        y: point.y,
        r: landmark.name === 'Camp' ? 2.6 : isWaystation ? 2.8 : 1.9,
      });
    }
    const keeper = state?.waystationKeeper;
    if (keeper && Number.isFinite(keeper.x) && Number.isFinite(keeper.z)) {
      const point = projectToRadar(position.x, position.z, keeper.x, keeper.z);
      if (!point.clamped) {
        entries.push({ kind: 'keeper', x: point.x, y: point.y, r: 2.3 });
      }
    }
    for (const animal of wildlife || []) {
      const point = projectToRadar(position.x, position.z, animal.drawX ?? animal.x, animal.drawZ ?? animal.z);
      entries.push({
        kind: animal.aggroMetres ? 'hostile' : 'passive',
        x: point.x,
        y: point.y,
        r: animal.aggroMetres ? 2.7 : 2.1,
      });
    }
    for (const other of others || []) {
      const point = projectToRadar(position.x, position.z, other.drawX ?? other.x, other.drawZ ?? other.z);
      entries.push({
        kind: isPartyMember(state, other) ? 'party' : 'player',
        x: point.x,
        y: point.y,
        r: isPartyMember(state, other) ? 3.5 : 2.7,
      });
    }
    if (state?.status === 'COMBAT' && enemy && Number.isFinite(enemy.x) && Number.isFinite(enemy.z)) {
      const point = projectToRadar(position.x, position.z, enemy.x, enemy.z);
      entries.push({ kind: 'enemy', x: point.x, y: point.y, r: 3.6 });
    }
    return entries;
  }

  setCollapsed(false);

  return {
    toggleButton,
    isCollapsed: () => collapsed,
    setCollapsed,
    toggle() {
      setCollapsed(!collapsed);
    },
    draw({ position, yaw, state, others, wildlife, enemy }) {
      if (!position) return;
      const grid = worldToGridSquare(position.x, position.z);
      if (gridLabel && grid !== lastGrid) {
        lastGrid = grid;
        gridLabel.textContent = grid;
      }
      const coords = formatWorldCoords(position.x, position.z);
      if (coordsLabel && coords !== lastCoords) {
        lastCoords = coords;
        coordsLabel.textContent = coords;
      }
      const heading = cardinalHeading(yaw);
      if (headingLabel && heading !== lastHeading) {
        lastHeading = heading;
        headingLabel.textContent = heading;
      }
      if (collapsed) return;
      const angle = Math.round((180 - ((position.heading ?? 0) * 180) / Math.PI));
      const angleText = `${angle}`;
      if (playerArrow?.setAttribute && angleText !== lastAngle) {
        lastAngle = angleText;
        playerArrow.setAttribute('transform', `rotate(${angleText})`);
      }
      if (!blipsLayer?.replaceChildren || typeof documentRoot.createElementNS !== 'function') return;
      const entries = buildBlipEntries(position, state, others, wildlife, enemy);
      const key = entries.map(item => `${item.kind}:${item.x.toFixed(1)},${item.y.toFixed(1)}`).join('|');
      if (key === lastBlipsKey) return;
      lastBlipsKey = key;
      const nodes = entries.map(item => {
        if (item.kind === 'waystation') {
          const x = item.x;
          const y = item.y;
          const size = item.r;
          return createSvgNode(documentRoot, 'polygon', {
            points: `${x.toFixed(1)},${(y - size).toFixed(1)} ${(x + size).toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${(y + size).toFixed(1)} ${(x - size).toFixed(1)},${y.toFixed(1)}`,
            class: 'survive-minimap-blip is-waystation',
          });
        }
        return createSvgNode(documentRoot, 'circle', {
          cx: item.x.toFixed(1),
          cy: item.y.toFixed(1),
          r: item.r,
          class: `survive-minimap-blip is-${item.kind}`,
        });
      });
      blipsLayer.replaceChildren(...nodes);
    },
    dispose() {
      clearBlips();
      lastGrid = '';
      lastCoords = '';
      lastHeading = '';
      lastAngle = '';
    },
  };
}
