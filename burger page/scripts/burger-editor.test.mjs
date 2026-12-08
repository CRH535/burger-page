import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Box3, Vector3 } from 'three';
import { BURGER_INGREDIENTS, DEFAULT_QUANTITIES, getBurgerPhysicsState, prepareBurgerEditor, updateBurgerEditor } from '../src/components/burger-editor.mjs';

// Real asset and real GLTFLoader, including its object-name sanitization.
// Textures are omitted in memory so the geometry tests run without a browser.
const source = readFileSync(new URL('../public/models/burger-original.glb', import.meta.url));
const length = source.readUInt32LE(12);
const json = JSON.parse(source.subarray(20, 20 + length));
for (const material of json.materials) {
  delete material.normalTexture;
  delete material.pbrMetallicRoughness.baseColorTexture;
  delete material.pbrMetallicRoughness.metallicRoughnessTexture;
}
delete json.images;
delete json.textures;
const encoded = Buffer.from(JSON.stringify(json));
const padded = Buffer.alloc(Math.ceil(encoded.length / 4) * 4, 32);
encoded.copy(padded);
const tail = source.subarray(20 + length);
const header = Buffer.from(source.subarray(0, 20));
header.writeUInt32LE(20 + padded.length + tail.length, 8);
header.writeUInt32LE(padded.length, 12);
const data = Buffer.concat([header, padded, tail]);
const { scene } = await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.length), '');
scene.updateMatrixWorld(true);
const originals = new Map();
scene.traverse(node => { if (node.isMesh) originals.set(node, { matrix: [...node.matrixWorld.elements], geometry: node.geometry, positions: Buffer.from(node.geometry.attributes.position.array.buffer).toString('base64') }); });
prepareBurgerEditor(scene);
// The requested display baseline keeps authored transforms and source buffers,
// but intentionally uses the fuller bacon even at the original quantities.
for (const [node, before] of originals) if (/ \| Plane\.00[45]$/.test(node.material.name)) {
  before.assetGeometry = before.geometry;
  before.assetPositions = before.positions;
  before.geometry = node.geometry;
  before.positions = Buffer.from(node.geometry.attributes.position.array.buffer).toString('base64');
}
const layers = scene.getObjectByName('Burger editor').children;
const all = BURGER_INGREDIENTS.map(item => item.id);
const originalLayers = [...layers];

test('all original ingredients and all sesame seeds are assigned to eight layers', () => {
  assert.equal(layers.length, 8);
  assert.deepEqual(layers.map(layer => layer.children.length), [1, 1, 1, 1, 1, 2, 3, 301]);
});

test('edit opens every layer; restoring all returns the exact original transforms', () => {
  for (let i = 0; i < 240; i++) updateBurgerEditor(scene, { editing: true, ingredients: all }, 1 / 60);
  assert.equal(new Set(layers.map(layer => layer.position.y)).size, 8);
  for (let i = 0; i < 240; i++) updateBurgerEditor(scene, { editing: false, ingredients: all }, 1 / 60);
  scene.updateMatrixWorld(true);
  for (const [node, before] of originals) {
    assert.equal(node.geometry, before.geometry);
    assert.equal(Buffer.from(node.geometry.attributes.position.array.buffer).toString('base64'), before.positions);
    node.matrixWorld.elements.forEach((value, i) => assert.ok(Math.abs(value - before.matrix[i]) < 1e-7, node.name));
  }
});

test('all 32 selections hide the correct pieces and always keep both buns', () => {
  for (let mask = 0; mask < 32; mask++) {
    const ingredients = all.filter((_, i) => mask & (1 << i));
    updateBurgerEditor(scene, { editing: false, ingredients }, 1 / 60, true);
    for (const layer of layers) {
      const id = layer.userData.ingredient;
      assert.equal(layer.visible, id === 'bottom' || id === 'top' || ingredients.includes(id), `${id}: ${mask}`);
      assert.ok(Number.isFinite(layer.position.y));
    }
  }
  assert.deepEqual(readFileSync(new URL('../public/models/burger-original.glb', import.meta.url)), source);
});

test('cheese folds stay above the bread in every meat-free combination', () => {
  const cheese = layers.find(layer => layer.userData.ingredient === 'cheese');
  const bread = layers.find(layer => layer.userData.ingredient === 'bottom');
  const others = ['lettuce', 'bacon', 'tomato'];
  for (let mask = 0; mask < 8; mask++) {
    const ingredients = ['cheese', ...others.filter((_, i) => mask & (1 << i))];
    updateBurgerEditor(scene, { editing: false, ingredients }, 1 / 60, true);
    scene.updateMatrixWorld(true);
    const cheeseBox = new Box3().setFromObject(cheese, true);
    const breadBox = new Box3().setFromObject(bread, true);
    assert.ok(cheeseBox.min.y >= breadBox.max.y + 0.0025, `cheese crosses bread: ${mask}`);
    cheese.traverse(mesh => {
      if (!mesh.isMesh) return;
      const original = originals.get(mesh).geometry;
      assert.deepEqual(mesh.geometry.attributes.uv.array, original.attributes.uv.array);
      assert.equal(mesh.geometry.index.count, original.index.count);
    });
  }
  // All-on must also undo the correction, including after interrupted motion.
  updateBurgerEditor(scene, { editing: true, ingredients: ['cheese'] }, 1 / 60);
  for (let i = 0; i < 240; i++) updateBurgerEditor(scene, { editing: false, ingredients: all }, 1 / 60);
  scene.updateMatrixWorld(true);
  for (const [node, before] of originals) {
    assert.equal(node.geometry, before.geometry, node.name);
    node.matrixWorld.elements.forEach((value, i) => assert.ok(Math.abs(value - before.matrix[i]) < 1e-7, node.name));
  }
});

test('meat-only has no vertical gaps between the buns and both patties', () => {
  updateBurgerEditor(scene, { editing: false, ingredients: ['meat'] }, 1 / 60, true);
  scene.updateMatrixWorld(true);
  const boxes = layers.filter(layer => layer.visible).map(layer => {
    const box = new Box3();
    // Contact is between the bread body and patty, not a sesame seed sitting
    // on the outside of the bun's rim.
    layer.traverse(mesh => {
      if (mesh.isMesh && mesh.material.name !== 'pit') box.union(new Box3().setFromObject(mesh, true));
    });
    return box;
  });
  assert.equal(boxes.length, 4);
  for (let i = 1; i < boxes.length; i++) {
    const gap = boxes[i].min.y - boxes[i - 1].max.y;
    assert.ok(Math.abs(gap) < 0.00001, `gap at contact ${i}: ${gap}`);
  }
  updateBurgerEditor(scene, { editing: false, ingredients: all }, 1 / 60, true);
  for (const [node, before] of originals) assert.equal(node.geometry, before.geometry);
});

test('all customized combinations have contact between every neighboring layer', () => {
  for (let mask = 0; mask < 31; mask++) {
    const ingredients = all.filter((_, i) => mask & (1 << i));
    updateBurgerEditor(scene, { editing: false, ingredients }, 1 / 60, true);
    scene.updateMatrixWorld(true);
    const boxes = layers.filter(layer => layer.visible).map(layer => {
      const box = new Box3();
      layer.traverse(mesh => {
        if (mesh.isMesh && mesh.material.name !== 'pit') box.union(new Box3().setFromObject(mesh, true));
      });
      return box;
    });
    for (let i = 1; i < boxes.length; i++) {
      const gap = boxes[i].min.y - boxes[i - 1].max.y;
      assert.ok(gap >= -0.00001 && gap <= 0.004, `combination ${mask}, contact ${i}: ${gap}`);
    }
  }
  updateBurgerEditor(scene, { editing: false, ingredients: all }, 1 / 60, true);
  scene.updateMatrixWorld(true);
  for (const [node, before] of originals) {
    assert.equal(node.geometry, before.geometry);
    node.matrixWorld.elements.forEach((value, i) => assert.ok(Math.abs(value - before.matrix[i]) < 1e-7));
  }
});

test('individual quantities create exact piece counts, stay seated and restore original buffers', () => {
  const pivot = scene.getObjectByName('Burger editor');
  const cases = [
    { meat: 0, cheese: 0, lettuce: 0, bacon: 0, tomato: 0 },
    ...all.map(id => ({ meat: 0, cheese: 0, lettuce: 0, bacon: 0, tomato: 0, [id]: 5 })),
    { meat: 4, cheese: 3, lettuce: 2, bacon: 5, tomato: 4 },
    { meat: 1, cheese: 1, lettuce: 1, bacon: 1, tomato: 1 },
    { meat: 0, cheese: 0, lettuce: 0, bacon: 5, tomato: 4 },
  ];
  for (const quantities of cases) {
    updateBurgerEditor(scene, { quantities }, 1 / 60, true);
    scene.updateMatrixWorld(true);
    const active = pivot.children.filter(layer => layer.visible);
    for (const id of all) assert.equal(active.filter(layer => layer.userData.ingredient === id).length, quantities[id], id);
    assert.ok(originalLayers[0].parent === pivot && originalLayers.at(-1).parent === pivot);
    const courseBoxes = new Map();
    for (const layer of active) {
      const box = new Box3();
      layer.traverse(mesh => { if (mesh.isMesh && mesh.material.name !== 'pit') box.union(new Box3().setFromObject(mesh, true)); });
      if (layer.userData.ingredient === 'cheese' && quantities.meat > 0) {
        // Hanging corners may overlap the support's Y range outside its sides.
        // Test contact at the supported center instead of the corner's tip.
        const center = box.getCenter(new Vector3());
        const radius = (box.max.x - box.min.x) * 0.2;
        const contact = new Box3();
        layer.traverse(mesh => {
          if (!mesh.isMesh) return;
          const point = new Vector3();
          for (let v = 0; v < mesh.geometry.attributes.position.count; v++) {
            point.fromBufferAttribute(mesh.geometry.attributes.position, v).applyMatrix4(mesh.matrixWorld);
            if (Math.hypot(point.x - center.x, point.z - center.z) < radius) contact.expandByPoint(point);
          }
        });
        assert.ok(box.min.y < contact.min.y - 0.01, 'cheddar must drape at the perimeter');
        box.copy(contact);
      }
      const key = layer.userData.course ?? layer.uuid;
      if (courseBoxes.has(key)) courseBoxes.get(key).union(box);
      else courseBoxes.set(key, box);
    }
    for (const id of ['bacon', 'tomato']) {
      const servings = active.filter(layer => layer.userData.ingredient === id);
      assert.equal(new Set(servings.map(layer => layer.userData.course)).size, Math.ceil(quantities[id] / 3));
      if (servings.length > 1) {
        assert.ok(Math.hypot(servings[0].position.x - servings[1].position.x, servings[0].position.z - servings[1].position.z) > 0.01, 'garnishes must spread across the bread');
      }
    }
    const boxes = [...courseBoxes.values()].sort((a, b) => a.min.y - b.min.y);
    if (quantities.meat === 4 && quantities.cheese === 3) {
      const filling = [...courseBoxes.entries()].filter(([key]) => /^(meat|cheese)-/.test(key))
        .sort((a, b) => a[1].min.y - b[1].min.y).map(([key]) => key.split('-')[0]);
      assert.deepEqual(filling, ['meat', 'cheese', 'meat', 'cheese', 'meat', 'cheese', 'meat']);
    }
    const physics = getBurgerPhysicsState(scene);
    assert.ok(physics.sleeping, `physics did not settle: ${JSON.stringify(quantities)}`);
    assert.ok(physics.penetration < 0.00001, `surface penetration: ${physics.penetration}`);
    assert.ok(physics.touching > 0);
    assert.ok(boxes.every(box => Number.isFinite(box.min.y) && Number.isFinite(box.max.y)));
  }
  updateBurgerEditor(scene, { ingredients: all }, 1 / 60, true);
  scene.updateMatrixWorld(true);
  assert.equal(pivot.children.filter(layer => layer.visible).length, 8);
  for (const [node, before] of originals) {
    assert.equal(node.geometry, before.geometry);
    node.matrixWorld.elements.forEach((value, i) => assert.ok(Math.abs(value - before.matrix[i]) < 1e-7));
  }
});

test('soft servings flex during closing, retain ruffles, settle and respect reduced motion', () => {
  const quantities = { meat: 1, cheese: 1, lettuce: 1, bacon: 3, tomato: 2 };
  const pivot = scene.getObjectByName('Burger editor');
  updateBurgerEditor(scene, { quantities, editing: true }, 1 / 60, true);
  const soft = pivot.children.filter(layer => layer.visible && ['lettuce', 'bacon', 'cheese'].includes(layer.userData.ingredient));
  const meshes = soft.flatMap(layer => {
    const result = [];
    layer.traverse(mesh => { if (mesh.isMesh) result.push(mesh); });
    return result;
  });
  const open = meshes.map(mesh => mesh.geometry);
  for (let frame = 0; frame < 8; frame++) updateBurgerEditor(scene, { quantities }, 1 / 60);
  const halfway = meshes.map(mesh => Float32Array.from(mesh.geometry.attributes.position.array));
  for (let i = 0; i < meshes.length; i++) assert.equal(meshes[i].geometry, open[i], 'closing must accommodate the existing mesh instead of swapping models');
  updateBurgerEditor(scene, { quantities }, 1 / 60, true);
  scene.updateMatrixWorld(true);
  const settled = meshes.map(mesh => Float32Array.from(mesh.geometry.attributes.position.array));
  for (let i = 0; i < meshes.length; i++) {
    assert.notDeepEqual(halfway[i], settled[i]);
    assert.ok(settled[i].every(Number.isFinite));
  }
  const leaf = soft.find(layer => layer.userData.ingredient === 'lettuce');
  const leafBox = new Box3().setFromObject(leaf, true);
  assert.ok((leafBox.max.y - leafBox.min.y) / (leafBox.max.x - leafBox.min.x) > 0.07, 'lettuce must keep visible folds');
  const leafMesh = meshes.find(mesh => leaf.children.includes(mesh));
  const sourceLeaf = [...originals.entries()].find(([mesh]) => mesh.material.name === leafMesh.material.name)[1].geometry;
  assert.equal(leafMesh.geometry.attributes.position.count, sourceLeaf.attributes.position.count);
  assert.equal(leafMesh.geometry.index.count, sourceLeaf.index.count);
  assert.deepEqual(leafMesh.geometry.attributes.uv.array, sourceLeaf.attributes.uv.array);
  assert.equal(updateBurgerEditor(scene, { quantities }, 1 / 60, true), false);
  meshes.forEach((mesh, i) => assert.deepEqual(mesh.geometry.attributes.position.array, settled[i]));
  updateBurgerEditor(scene, { ingredients: all }, 1 / 60, true);
  for (const [node, before] of originals) assert.equal(node.geometry, before.geometry);
});

test('quantity edits randomize individual yaw, keep it stable and restore the authored pose', () => {
  const pivot = scene.getObjectByName('Burger editor');
  const quantities = { meat: 5, cheese: 5, lettuce: 1, bacon: 5, tomato: 4 };
  const state = { quantities, arrangement: 1 };
  const servings = () => pivot.children.filter(layer => layer.visible && layer.name.startsWith('burger-serving-'));
  const angles = () => servings().map(layer => layer.rotation.y);
  updateBurgerEditor(scene, state, 1 / 60, true);
  const first = angles();
  assert.equal(first.length, 20);
  assert.ok(first.every(value => value >= 0 && value < Math.PI * 2));
  const cheeses = servings().filter(layer => layer.userData.ingredient === 'cheese');
  const bacon = servings().filter(layer => layer.userData.ingredient === 'bacon');
  const baconRotations = bacon.map(layer => layer.rotation.toArray());
  assert.ok(bacon.some(layer => Math.abs(layer.rotation.x) + Math.abs(layer.rotation.z) > 0.001), 'bacon should also vary its pitch and roll');
  for (let i = 0; i < bacon.length; i++) {
    assert.ok(Math.abs(bacon[i].rotation.x) <= 0.08 && Math.abs(bacon[i].rotation.z) <= 0.1);
    if (i > 0) {
      const diff = (bacon[i].rotation.y - bacon[i - 1].rotation.y) * 2;
      assert.ok(Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff))) / 2 >= 0.34, 'consecutive bacon strips should not be parallel');
    }
  }
  for (let i = 1; i < cheeses.length; i++) {
    const diff = cheeses[i].rotation.y - cheeses[i - 1].rotation.y;
    assert.ok(Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff))) >= 0.44);
  }
  updateBurgerEditor(scene, { ...state, editing: true }, 1 / 60, true);
  assert.deepEqual(angles(), first);
  assert.deepEqual(bacon.map(layer => layer.rotation.toArray()), baconRotations);
  updateBurgerEditor(scene, state, 1 / 60, true);
  assert.deepEqual(angles(), first);
  updateBurgerEditor(scene, { quantities: { ...quantities, cheese: 6 }, arrangement: 2 }, 1 / 60, true);
  updateBurgerEditor(scene, { quantities, arrangement: 3 }, 1 / 60, true);
  assert.notDeepEqual(angles(), first, 'removing a serving must generate a new arrangement');
  scene.updateMatrixWorld(true);
  const bread = new Box3().setFromObject(originalLayers[0], true);
  const center = bread.getCenter(new Vector3());
  const radius = (bread.max.x - bread.min.x) * 0.515;
  for (const layer of servings().filter(layer => layer.userData.ingredient === 'bacon')) {
    layer.traverse(mesh => {
      if (!mesh.isMesh) return;
      const point = new Vector3();
      for (let v = 0; v < mesh.geometry.attributes.position.count; v++) {
        point.fromBufferAttribute(mesh.geometry.attributes.position, v).applyMatrix4(mesh.matrixWorld);
        assert.ok(Math.hypot(point.x - center.x, point.z - center.z) <= radius, 'rotated bacon must fit the bread');
      }
    });
  }
  updateBurgerEditor(scene, { quantities: DEFAULT_QUANTITIES, arrangement: 4 }, 1 / 60, true);
  assert.ok(servings().length > 0, 'returning to original counts keeps the randomized arrangement');
  updateBurgerEditor(scene, { quantities: DEFAULT_QUANTITIES, arrangement: 0 }, 1 / 60, true);
  assert.ok(getBurgerPhysicsState(scene)?.sleeping, 'default quantities must also accommodate physically');
  assert.equal(servings().length, Object.values(DEFAULT_QUANTITIES).reduce((sum, count) => sum + count, 0));
  updateBurgerEditor(scene, { ingredients: all }, 1 / 60, true);
  scene.updateMatrixWorld(true);
  for (const [node, before] of originals) {
    assert.equal(node.geometry, before.geometry);
    node.matrixWorld.elements.forEach((value, i) => assert.ok(Math.abs(value - before.matrix[i]) < 1e-7));
  }
});

test('stacked leaves settle into contact and cheddar keeps sculpted corners', () => {
  const pivot = scene.getObjectByName('Burger editor');
  for (const leafCount of [3, 5]) {
    const quantities = { meat: 2, cheese: 2, lettuce: leafCount, bacon: 2, tomato: 3 };
    updateBurgerEditor(scene, { quantities, arrangement: leafCount }, 1 / 60, true);
    scene.updateMatrixWorld(true);
    const state = getBurgerPhysicsState(scene);
    assert.ok(state.sleeping && state.penetration < 0.00001);
    const leaves = pivot.children.filter(layer => layer.visible && layer.userData.ingredient === 'lettuce');
    const boxes = leaves.map(layer => new Box3().setFromObject(layer, true));
    const combined = boxes.reduce((box, leaf) => box.union(leaf), new Box3());
    const separateHeights = boxes.reduce((sum, box) => sum + box.max.y - box.min.y, 0);
    assert.ok(combined.max.y - combined.min.y < separateHeights * 0.8, 'leaves must nest instead of reserving each full bounding-box height');
    const cheeses = pivot.children.filter(layer => layer.visible && layer.userData.ingredient === 'cheese');
    for (const cheese of cheeses) {
      const box = new Box3().setFromObject(cheese, true);
      assert.ok((box.max.y - box.min.y) / (box.max.x - box.min.x) > 0.025, 'cheddar must retain a sculpted silhouette');
      cheese.traverse(mesh => {
        if (!mesh.isMesh) return;
        const source = [...originals.entries()].find(([original]) => original.material.name === mesh.material.name)[1].geometry;
        assert.equal(mesh.geometry.index.count, source.index.count);
        assert.deepEqual(mesh.geometry.attributes.uv.array, source.attributes.uv.array);
      });
    }
  }
  updateBurgerEditor(scene, { quantities: DEFAULT_QUANTITIES }, 1 / 60, true);
});

test('tomato rounds have uniform diameter, spread across the bun and support its underside', () => {
  updateBurgerEditor(scene, { quantities: { meat: 1, cheese: 1, lettuce: 1, bacon: 2, tomato: 3 }, arrangement: 1 }, 1 / 60, true);
  scene.updateMatrixWorld(true);
  const pivot = scene.getObjectByName('Burger editor');
  const tomatoes = pivot.children.filter(layer => layer.visible && layer.userData.ingredient === 'tomato');
  const boxes = tomatoes.map(layer => new Box3().setFromObject(layer, true));
  const diameters = boxes.map(box => Math.max(box.max.x - box.min.x, box.max.z - box.min.z));
  assert.ok(Math.max(...diameters) / Math.min(...diameters) < 1.05);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i].getCenter(new Vector3()), b = boxes[j].getCenter(new Vector3());
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > Math.max(diameters[i], diameters[j]) * 0.97, 'rounds must spread instead of forming an overlapping staircase');
  }
  const physics = getBurgerPhysicsState(scene);
  assert.ok(physics.sleeping && physics.penetration < 0.00001 && physics.bunTouching > 10);
  updateBurgerEditor(scene, { quantities: DEFAULT_QUANTITIES }, 1 / 60, true);
});

test('tomato flesh bends locally while retaining its editor mesh, UVs and thickness', () => {
  const state = { quantities: { meat: 2, cheese: 2, lettuce: 2, bacon: 2, tomato: 3 }, arrangement: 1 };
  updateBurgerEditor(scene, { ...state, editing: true }, 1 / 60, true);
  const tomatoes = scene.getObjectByName('Burger editor').children.filter(layer => layer.visible && layer.userData.ingredient === 'tomato');
  const meshes = [];
  for (const tomato of tomatoes) tomato.traverse(mesh => { if (mesh.isMesh) meshes.push(mesh); });
  const editor = meshes.map(mesh => ({ geometry: mesh.geometry,
    positions: Float32Array.from(mesh.geometry.attributes.position.array),
    uv: Float32Array.from(mesh.geometry.attributes.uv.array), count: mesh.geometry.index.count }));
  updateBurgerEditor(scene, state, 1 / 60, true);
  let bent = 0;
  meshes.forEach((mesh, index) => {
    const before = editor[index];
    assert.equal(mesh.geometry, before.geometry, 'tomato must keep the same geometry object');
    assert.equal(mesh.geometry.index.count, before.count);
    assert.deepEqual(mesh.geometry.attributes.uv.array, before.uv);
    const after = mesh.geometry.attributes.position.array;
    assert.ok(after.every(Number.isFinite));
    if (after.some((value, i) => Math.abs(value - before.positions[i]) > 0.0001)) bent++;
  });
  assert.ok(bent > 0, 'tomatoes must deform instead of moving only as rigid discs');
  scene.updateMatrixWorld(true);
  for (const tomato of tomatoes) {
    const box = new Box3().setFromObject(tomato, true);
    assert.ok((box.max.y - box.min.y) / (box.max.x - box.min.x) > 0.025, 'tomato must retain visible thickness');
  }
  const physics = getBurgerPhysicsState(scene);
  assert.ok(physics.sleeping && physics.penetration < 0.00001 && physics.bunTouching > 10);
  updateBurgerEditor(scene, { quantities: DEFAULT_QUANTITIES }, 1 / 60, true);
});

test('patties accommodate contacts without losing their mesh, texture coordinates or volume', () => {
  const state = { quantities: { meat: 3, cheese: 2, lettuce: 1, bacon: 2, tomato: 3 }, arrangement: 1 };
  updateBurgerEditor(scene, { ...state, editing: true }, 1 / 60, true);
  const patties = scene.getObjectByName('Burger editor').children.filter(layer => layer.visible && layer.userData.ingredient === 'meat');
  const meshes = patties.flatMap(layer => layer.children.filter(mesh => mesh.isMesh));
  const volume = geometry => {
    const p = geometry.attributes.position.array, indices = geometry.index.array;
    let sum = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
      sum += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
        + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2])
        + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    return Math.abs(sum / 6);
  };
  const before = meshes.map(mesh => ({ geometry: mesh.geometry, volume: volume(mesh.geometry),
    positions: Float32Array.from(mesh.geometry.attributes.position.array), uv: Float32Array.from(mesh.geometry.attributes.uv.array) }));
  updateBurgerEditor(scene, state, 1 / 60, true);
  meshes.forEach((mesh, index) => {
    const original = before[index], after = mesh.geometry.attributes.position.array;
    assert.equal(mesh.geometry, original.geometry);
    assert.deepEqual(mesh.geometry.attributes.uv.array, original.uv);
    const ratio = volume(mesh.geometry) / original.volume;
    assert.ok(ratio > 0.85 && ratio < 1.15, `patty volume changed: ${ratio}`);
    const minimum = [Infinity, Infinity, Infinity], maximum = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < after.length; i++) {
      const delta = after[i] - original.positions[i];
      minimum[i % 3] = Math.min(minimum[i % 3], delta);
      maximum[i % 3] = Math.max(maximum[i % 3], delta);
    }
    assert.ok(maximum.some((value, axis) => value - minimum[axis] > 0.0001), 'patty must bend locally, not only translate');
  });
  const physics = getBurgerPhysicsState(scene);
  assert.ok(physics.sleeping && physics.penetration < 0.00001);
  updateBurgerEditor(scene, { ingredients: all }, 1 / 60, true);
  for (const [node, original] of originals) assert.equal(node.geometry, original.geometry);
});

test('cold load, unchanged conclude and default reset all initialize full bacon and physics', async () => {
  const { scene: fresh } = await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.length), '');
  const assetBacon = new Map();
  fresh.traverse(mesh => { if (mesh.isMesh && / \| Plane\.00[45]$/.test(mesh.material.name)) {
    assetBacon.set(mesh.material.name, { geometry: mesh.geometry, positions: Float32Array.from(mesh.geometry.attributes.position.array) });
  } });
  prepareBurgerEditor(fresh);
  fresh.updateMatrixWorld(true);
  const pivot = fresh.getObjectByName('Burger editor');
  const bread = new Box3().setFromObject(pivot.children[0], true);
  const width = bread.max.x - bread.min.x;
  const nativeBacon = pivot.children.find(layer => layer.userData.ingredient === 'bacon');
  nativeBacon.traverse(mesh => {
    if (!mesh.isMesh) return;
    const asset = assetBacon.get(mesh.material.name);
    assert.notEqual(mesh.geometry, asset.geometry);
    assert.notDeepEqual(mesh.geometry.attributes.position.array, asset.positions);
    const box = new Box3().setFromObject(mesh, true);
    assert.ok(box.max.y - box.min.y >= width * 0.055, 'bacon must be full before the first update');
  });
  const state = { quantities: { ...DEFAULT_QUANTITIES }, arrangement: 0 };
  updateBurgerEditor(fresh, state, 1 / 60);
  assert.ok(getBurgerPhysicsState(fresh), 'the very first frame must start physics');
  const check = () => {
    const bacon = pivot.children.filter(layer => layer.visible && layer.userData.ingredient === 'bacon');
    assert.equal(bacon.length, 2);
    for (const layer of bacon) layer.traverse(mesh => {
      if (!mesh.isMesh) return;
      const asset = assetBacon.get(mesh.material.name);
      assert.notEqual(mesh.geometry, asset.geometry);
      assert.equal(mesh.geometry.index.count, asset.geometry.index.count);
      assert.deepEqual(asset.geometry.attributes.position.array, asset.positions);
    });
  };
  updateBurgerEditor(fresh, state, 1 / 60, true);
  assert.ok(getBurgerPhysicsState(fresh).sleeping);
  check();
  updateBurgerEditor(fresh, { ...state, editing: true }, 1 / 60, true);
  check();
  updateBurgerEditor(fresh, state, 1 / 60, true);
  assert.ok(getBurgerPhysicsState(fresh).sleeping, 'concluding unchanged must restart accommodation');
  updateBurgerEditor(fresh, { quantities: { ...DEFAULT_QUANTITIES, bacon: 3 }, arrangement: 1, editing: true }, 1 / 60, true);
  updateBurgerEditor(fresh, state, 1 / 60, true);
  assert.ok(getBurgerPhysicsState(fresh).sleeping, 'restoring default counts must retain physics');
  check();
  assert.deepEqual(readFileSync(new URL('../public/models/burger-original.glb', import.meta.url)), source);
});

test('editor separates every accommodated course evenly without changing its meshes', () => {
  const pivot = scene.getObjectByName('Burger editor');
  const point = new Vector3();
  const inspect = () => {
    pivot.updateWorldMatrix(true, true);
    const inverse = pivot.matrixWorld.clone().invert();
    const courses = new Map();
    const meshes = new Map();
    for (const layer of pivot.children.filter(layer => layer.visible)) {
      const key = layer.userData.course ?? layer.userData.ingredient;
      const box = courses.get(key) ?? new Box3();
      layer.traverse(mesh => {
        if (!mesh.isMesh) return;
        meshes.set(mesh, mesh.geometry);
        const transform = inverse.clone().multiply(mesh.matrixWorld);
        for (let v = 0; v < mesh.geometry.attributes.position.count; v++) {
          point.fromBufferAttribute(mesh.geometry.attributes.position, v).applyMatrix4(transform);
          box.expandByPoint(point);
        }
      });
      courses.set(key, box);
    }
    return { courses, meshes };
  };
  for (const quantities of [DEFAULT_QUANTITIES, { meat: 3, cheese: 2, lettuce: 3, bacon: 5, tomato: 6 }]) {
    const state = { quantities, arrangement: 0 };
    for (let cycle = 0; cycle < 3; cycle++) {
      updateBurgerEditor(scene, state, 1 / 60, cycle > 0);
      assert.ok(getBurgerPhysicsState(scene));
      if (cycle > 0) assert.ok(getBurgerPhysicsState(scene).sleeping);
      const before = inspect().meshes;
      // The view can already be turned by the user when editing is opened.
      scene.rotation.set(0.4, 0.6, 0.1);
      updateBurgerEditor(scene, { ...state, editing: true }, 1 / 60, true);
      const { courses, meshes } = inspect();
      for (const [mesh, geometry] of meshes) assert.equal(geometry, before.get(mesh));
      const expectedGap = (courses.get('bottom').max.x - courses.get('bottom').min.x) * 0.1;
      const boxes = [...courses.values()].sort((a, b) => a.min.y - b.min.y);
      for (let i = 1; i < boxes.length; i++) {
        const gap = boxes[i].min.y - boxes[i - 1].max.y;
        assert.ok(Math.abs(gap - expectedGap) < 0.00001, `course ${i} did not separate: gap ${gap}, expected ${expectedGap}`);
      }
      assert.equal(updateBurgerEditor(scene, { ...state, editing: true }, 1 / 60, true), false);
      scene.rotation.set(0, 0, 0);
    }
  }
  updateBurgerEditor(scene, { ingredients: all }, 1 / 60, true);
});

test('falling runs at triple speed with valid deformed normals and conservative bounds', () => {
  const state = { quantities: { meat: 3, cheese: 2, lettuce: 3, bacon: 5, tomato: 6 }, arrangement: 0 };
  updateBurgerEditor(scene, { ...state, editing: true }, 1 / 60, true);
  updateBurgerEditor(scene, state, 1 / 60);
  updateBurgerEditor(scene, state, 1 / 60);
  const clock = getBurgerPhysicsState(scene);
  assert.equal(clock.speed, 3);
  assert.ok(Math.abs(clock.time - clock.elapsed * 3) < 1 / 90 + 0.00001);
  assert.ok(clock.time > clock.elapsed * 2.8);
  for (let frame = 0; frame < 14; frame++) updateBurgerEditor(scene, state, 1 / 60);
  const pivot = scene.getObjectByName('Burger editor');
  const point = new Vector3();
  for (const layer of pivot.children.filter(layer => layer.visible)) layer.traverse(mesh => {
    if (!mesh.isMesh) return;
    const { position, normal } = mesh.geometry.attributes;
    for (let v = 0; v < position.count; v += 137) {
      point.fromBufferAttribute(position, v);
      assert.ok(point.toArray().every(Number.isFinite));
      assert.ok(mesh.geometry.boundingBox.containsPoint(point), 'moving vertices must stay inside their culling bounds');
      const length = Math.hypot(normal.getX(v), normal.getY(v), normal.getZ(v));
      assert.ok(Number.isFinite(length) && (length < 0.00001 || Math.abs(length - 1) < 0.0001));
    }
  });
  updateBurgerEditor(scene, state, 1 / 60, true);
  assert.ok(getBurgerPhysicsState(scene).sleeping);
  updateBurgerEditor(scene, { ingredients: all }, 1 / 60, true);
});

test('large stacks stay inside the original framing sphere from the first closing frame', async () => {
  const { scene: fresh } = await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.length), '');
  prepareBurgerEditor(fresh);
  fresh.updateMatrixWorld(true);
  // Match ModelViewer.measure, which fits the original object bounding box.
  const originalBox = new Box3().setFromObject(fresh);
  const center = originalBox.getCenter(new Vector3());
  const radius = originalBox.min.distanceTo(originalBox.max) / 2;
  const pivot = fresh.getObjectByName('Burger editor');
  const point = new Vector3();
  for (const quantities of [
    { meat: 3, cheese: 2, lettuce: 3, bacon: 5, tomato: 6 },
    { meat: 6, cheese: 5, lettuce: 5, bacon: 8, tomato: 9 },
  ]) {
    const state = { quantities, arrangement: 0 };
    updateBurgerEditor(fresh, { ...state, editing: true }, 1 / 60, true);
    for (let frame = 0; frame < 20; frame++) {
      updateBurgerEditor(fresh, state, 1 / 60);
      fresh.updateMatrixWorld(true);
      for (const layer of pivot.children.filter(layer => layer.visible)) layer.traverse(mesh => {
        if (!mesh.isMesh) return;
        const positions = mesh.geometry.attributes.position;
        for (let v = 0; v < positions.count; v += 97) {
          point.fromBufferAttribute(positions, v).applyMatrix4(mesh.matrixWorld);
          assert.ok(point.distanceTo(center) <= radius * 0.95, `${mesh.name} escaped the framing sphere at frame ${frame}: ${point.distanceTo(center)} > ${radius * 0.95}`);
        }
      });
    }
  }
});
