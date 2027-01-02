import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createThreeScenery } from '../../main/resources/static/js/survive-three-scenery.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const RONFAURE_ASSET_DIR = path.resolve(TEST_DIR, '../../main/resources/static/images/survive/ronfaure');
const SCENERY_SOURCE_PATH = path.resolve(TEST_DIR, '../../main/resources/static/js/survive-three-scenery.js');

const MIN_TRIANGLES = 6000;
const MAX_GLB_BYTES = 850 * 1024;

const NATURE_AND_PROP_GLBS = [
  {
    filename: 'ronfaure-pine.glb',
    requiredNodes: ['PineTrunk', 'PineFoliage'],
    requiredMaterials: ['mat_bark', 'mat_pine_foliage'],
    requireVertexAo: false,
  },
  {
    filename: 'ronfaure-oak.glb',
    requiredNodes: ['OakTrunk', 'OakFoliage'],
    requiredMaterials: ['mat_bark', 'mat_oak_foliage'],
    requireVertexAo: false,
  },
  {
    filename: 'mossy-boulder.glb',
    requiredNodes: ['MossyBoulder'],
    requiredMaterials: ['mat_cliff'],
    requireVertexAo: true,
  },
  {
    filename: 'ruined-pillar.glb',
    requiredNodes: ['RuinedPillarBase', 'RuinedPillarShaft'],
    requiredMaterials: ['mat_stone', 'mat_moss_stone'],
    requireVertexAo: true,
  },
  {
    filename: 'supply-barrel.glb',
    requiredNodes: ['SupplyBarrelBody', 'SupplyBarrelLid', 'SupplyBarrelHoops'],
    requiredMaterials: ['mat_barrel_wood', 'mat_barrel_lid', 'mat_iron'],
    requireVertexAo: true,
  },
  {
    filename: 'campfire-ring.glb',
    requiredNodes: ['CampfireStones', 'CampfireLogs', 'CampfireEmberBed'],
    requiredMaterials: ['mat_cliff', 'mat_charred_log', 'mat_ember_bed'],
    requireVertexAo: true,
  },
  {
    filename: 'camp-supplies.glb',
    requiredNodes: ['CampWorkbench', 'CampSupplyCrate', 'CampFirewoodStack'],
    requiredMaterials: ['mat_timber', 'mat_bark', 'mat_barrel_wood', 'mat_iron'],
    requireVertexAo: true,
  },
];

function parseGlbSummary(buffer) {
  assert.ok(buffer.byteLength >= 20, 'GLB must contain a 20-byte header');
  const magic = buffer.subarray(0, 4).toString('ascii');
  assert.equal(magic, 'glTF', 'GLB header magic must be glTF');
  const version = buffer.readUInt32LE(4);
  assert.equal(version, 2, 'GLB must be glTF 2.0');

  const jsonChunkLength = buffer.readUInt32LE(12);
  const jsonText = buffer.subarray(20, 20 + jsonChunkLength).toString('utf8');
  const gltf = JSON.parse(jsonText);

  let triangles = 0;
  const attributes = new Set();
  for (const mesh of gltf.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      for (const attr of Object.keys(primitive.attributes ?? {})) {
        attributes.add(attr);
      }
      if (primitive.indices !== undefined) {
        triangles += Math.floor(gltf.accessors[primitive.indices].count / 3);
      } else if (primitive.attributes?.POSITION !== undefined) {
        triangles += Math.floor(gltf.accessors[primitive.attributes.POSITION].count / 3);
      }
    }
  }

  return {
    byteLength: buffer.byteLength,
    triangles,
    nodes: (gltf.nodes ?? []).map(node => node.name),
    materials: (gltf.materials ?? []).map(mat => mat.name),
    attributes,
  };
}

test('all seven Blender nature and camp prop GLBs meet the 6,000-triangle floor, byte limit, and schema contracts', async () => {
  for (const spec of NATURE_AND_PROP_GLBS) {
    const filePath = path.join(RONFAURE_ASSET_DIR, spec.filename);
    const raw = await fs.readFile(filePath);
    const summary = parseGlbSummary(raw);

    assert.ok(
      summary.triangles >= MIN_TRIANGLES,
      `${spec.filename} must have at least ${MIN_TRIANGLES} triangles (found ${summary.triangles})`,
    );
    assert.ok(
      summary.byteLength < MAX_GLB_BYTES,
      `${spec.filename} must stay under ${MAX_GLB_BYTES} bytes (found ${summary.byteLength})`,
    );
    assert.ok(summary.attributes.has('POSITION'), `${spec.filename} must include POSITION`);
    assert.ok(summary.attributes.has('NORMAL'), `${spec.filename} must include NORMAL`);
    assert.ok(summary.attributes.has('TEXCOORD_0'), `${spec.filename} must include TEXCOORD_0`);

    if (spec.requireVertexAo) {
      assert.ok(summary.attributes.has('COLOR_0'), `${spec.filename} must include baked COLOR_0 vertex AO`);
    }
    for (const nodeName of spec.requiredNodes) {
      assert.ok(summary.nodes.includes(nodeName), `${spec.filename} must contain node ${nodeName}`);
    }
    for (const matName of spec.requiredMaterials) {
      assert.ok(summary.materials.includes(matName), `${spec.filename} must contain material ${matName}`);
    }
  }
});

test('survive-three-scenery.js references all new Blender camp prop GLBs', async () => {
  const source = await fs.readFile(SCENERY_SOURCE_PATH, 'utf8');
  assert.match(source, /loadGlb\('supply-barrel\.glb'/);
  assert.match(source, /loadGlb\('campfire-ring\.glb'/);
  assert.match(source, /loadGlb\('camp-supplies\.glb'/);
  assert.match(source, /mat_barrel_wood:/);
  assert.match(source, /mat_charred_log:/);
  assert.match(source, /mat_ember_bed:/);
});

test('createThreeScenery keeps procedural camp fallbacks and animated campfire flames when GLB fetches fail', async t => {
  const originalFetch = globalThis.fetch;
  const originalDocument = globalThis.document;
  const requestedUrls = [];
  t.after(() => {
    globalThis.fetch = originalFetch;
    globalThis.document = originalDocument;
  });
  globalThis.fetch = url => {
    requestedUrls.push(String(url));
    return Promise.reject(new Error('offline test fetch'));
  };
  globalThis.document = {
    createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
  };

  const mockDocument = { defaultView: {} };
  const scenery = createThreeScenery(mockDocument);
  try {
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(requestedUrls.some(u => u.endsWith('/supply-barrel.glb')), 'must request supply-barrel.glb');
    assert.ok(requestedUrls.some(u => u.endsWith('/campfire-ring.glb')), 'must request campfire-ring.glb');
    assert.ok(requestedUrls.some(u => u.endsWith('/camp-supplies.glb')), 'must request camp-supplies.glb');
    assert.equal(scenery.campBarrels.length, 3, 'fallback barrels remain active when fetch rejects');
    assert.ok(scenery.group.getObjectByName('FallbackCampfireRing'), 'fallback campfire ring remains active');
    assert.ok(scenery.group.getObjectByName('FallbackCampWorkbench'), 'fallback workbench remains active');
    assert.equal(scenery.campfireFlames.length, 6, 'layered campfire flame cards remain active');
    assert.ok(scenery.emberPool.object && scenery.smokePool.object, 'campfire embers and smoke pools remain active');
  } finally {
    scenery.dispose();
  }
});
