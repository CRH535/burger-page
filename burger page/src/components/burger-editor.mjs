import { Box3, Group, MathUtils, Matrix3, Quaternion, Vector3 } from 'three';
import { prepareBurgerMaterials } from './burger-materials.mjs';
import { shapeSoftServing } from './burger-soft-layers.mjs';
import { burgerPhysicsBounds, createBurgerPhysics, physicsStats, stepBurgerPhysics } from './burger-physics.mjs';

export const BURGER_INGREDIENTS = [
  { id: 'meat', label: 'Carne', detail: '2 hambúrgueres' },
  { id: 'cheese', label: 'Queijo', detail: 'Uma fatia de cheddar' },
  { id: 'lettuce', label: 'Alface', detail: 'Uma camada de frescor' },
  { id: 'bacon', label: 'Bacon', detail: '2 fatias do modelo original' },
  { id: 'tomato', label: 'Tomate', detail: '3 rodelas' },
];
export const DEFAULT_QUANTITIES = { meat: 2, cheese: 1, lettuce: 1, bacon: 2, tomato: 3 };
const definitions = [
  { id: 'bottom', nodes: ['Cylinder'] },
  { id: 'meat', nodes: ['Cylinder.003'] },
  { id: 'cheese', nodes: ['Plane.001'] },
  { id: 'meat', nodes: ['Cylinder.004'] },
  { id: 'lettuce', nodes: ['Plane.002'] },
  { id: 'bacon', nodes: ['Plane.004', 'Plane.005'] },
  { id: 'tomato', nodes: ['Cylinder.005', 'Cylinder.007', 'Cylinder.008'] },
  { id: 'top', nodes: ['Cylinder.001'] },
];
const rigs = new WeakMap();

function contactLevels(group, radius) {
  const up = [], down = [], all = [];
  const point = new Vector3(), normal = new Vector3(), matrix = new Matrix3();
  group.updateMatrixWorld(true);
  group.traverse(mesh => {
    if (!mesh.isMesh || mesh.material.name === 'pit') return;
    const positions = mesh.geometry.attributes.position;
    const normals = mesh.geometry.attributes.normal;
    matrix.getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      if (Math.hypot(point.x, point.z) > radius) continue;
      all.push(point.y);
      if (!normals) continue;
      normal.fromBufferAttribute(normals, i).applyNormalMatrix(matrix);
      if (normal.y > 0.45) up.push(point.y);
      if (normal.y < -0.45) down.push(point.y);
    }
  });
  const quantile = (values, fraction) => {
    const sorted = (values.length ? values : all).sort((a, b) => a - b);
    return sorted[Math.floor((sorted.length - 1) * fraction)];
  };
  // Use the broad central faces, not hanging cheese corners or a leaf's peak.
  return {
    bottom: quantile(down, 0.15), top: quantile(up, 0.85),
    seatedBottom: quantile(down, 0.9), seatedTop: quantile(up, 0.1),
  };
}

function deformationFor(mesh, minimum, maximum) {
  const original = mesh.geometry;
  const inverse = mesh.matrixWorld.clone().invert();
  const target = Float32Array.from(original.attributes.position.array);
  const point = new Vector3();
  let minY = Infinity, maxY = -Infinity;
  const bounds = new Box3();
  for (let i = 0; i < original.attributes.position.count; i++) {
    point.fromBufferAttribute(original.attributes.position, i).applyMatrix4(mesh.matrixWorld);
    point.y = Math.max(minimum, Math.min(maximum, point.y));
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
    bounds.expandByPoint(point);
    point.applyMatrix4(inverse).toArray(target, i * 3);
  }
  return { mesh, original, target, minY, maxY, bounds, matrix: mesh.matrixWorld.clone(), geometry: null };
}

function applyDeformation(records, blend, meatFree) {
  for (const record of records) {
    if (blend === 0 && !record.displayTarget) {
      record.mesh.geometry = record.original;
      continue;
    }
    record.geometry ??= record.original.clone();
    const positions = record.geometry.attributes.position;
    const base = record.rest ?? record.original.attributes.position.array;
    const target = record.displayTarget ?? (meatFree && record.meatFreeTarget ? record.meatFreeTarget : record.target);
    const amount = record.displayTarget ? 1 : blend;
    const settling = Math.sin(amount * Math.PI * 3) * Math.sin(amount * Math.PI);
    for (let i = 0; i < positions.array.length; i++) positions.array[i] = MathUtils.lerp(base[i], target[i], amount)
      + (record.settle?.[i] ?? 0) * settling;
    positions.needsUpdate = true;
    record.geometry.computeVertexNormals();
    // Canonical normals are reused by the deformation Jacobian during physics;
    // do not traverse all mesh triangles again for every animation frame.
    record.restNormals = Float32Array.from(record.geometry.attributes.normal.array);
    record.isCanonical = amount === 1;
    record.geometry.computeBoundingBox();
    record.geometry.computeBoundingSphere();
    record.mesh.geometry = record.geometry;
  }
}

function prepareEditorLayout(rig, courses) {
  // Physics can store settling inside vertex positions, not only group.y.
  // Measure the displayed meshes in burger space and remove just group.y;
  // authored bounds no longer describe these accommodated servings.
  rig.pivot.updateWorldMatrix(true, true);
  const inversePivot = rig.pivot.matrixWorld.clone().invert();
  const point = new Vector3();
  const offsets = new Map();
  const gap = (rig.layers[0].box.max.x - rig.layers[0].box.min.x) * 0.1;
  let cursor = 0;
  for (const course of courses) {
    let height = 0;
    for (const layer of course) {
      const box = new Box3();
      layer.group.traverse(mesh => {
        if (!mesh.isMesh) return;
        const matrix = inversePivot.clone().multiply(mesh.matrixWorld);
        matrix.elements[13] -= layer.group.position.y;
        const positions = mesh.geometry.attributes.position;
        for (let i = 0; i < positions.count; i++) {
          point.fromBufferAttribute(positions, i).applyMatrix4(matrix);
          box.expandByPoint(point);
        }
      });
      offsets.set(layer.group, cursor - box.min.y);
      height = Math.max(height, box.max.y - box.min.y);
    }
    cursor += height + gap;
  }
  const height = cursor - gap;
  const center = rig.centerY - height / 2;
  for (const [group, offset] of offsets) offsets.set(group, offset + center);
  return { offsets, height };
}

export function prepareBurgerEditor(scene) {
  prepareBurgerMaterials(scene);
  const bounds = new Box3().setFromObject(scene);
  const centerY = (bounds.min.y + bounds.max.y) / 2;
  const originalNodes = [...scene.children];
  const pivot = new Group();
  pivot.name = 'Burger editor';
  scene.add(pivot);
  const layers = definitions.map((definition, index) => {
    const group = new Group();
    group.name = `burger-layer-${index}-${definition.id}`;
    group.userData.ingredient = definition.id;
    pivot.add(group);
    for (const node of originalNodes) {
      // GLTFLoader sanitizes object names (e.g. Cylinder.003 -> Cylinder003),
      // but preserves the original source names in the exported material names.
      let matches = false;
      node.traverse(mesh => {
        if (!mesh.isMesh) return;
        const name = mesh.material.name;
        if (definition.nodes.some(source => name.endsWith(` | ${source}`)) || (definition.id === 'top' && name === 'pit')) matches = true;
      });
      if (matches) group.attach(node);
    }
    if (!group.children.length) throw new Error(`Missing burger layer: ${definition.id}`);
    const box = new Box3().setFromObject(group);
    const contacts = contactLevels(group, (bounds.max.x - bounds.min.x) * 0.3);
    const rigid = ['bottom', 'top', 'meat'].includes(definition.id);
    let seated = rigid ? {
      bottom: definition.id === 'bottom' ? contacts.bottom : contacts.seatedBottom,
      top: definition.id === 'top' ? contacts.top : contacts.seatedTop,
    } : null;
    if (!rigid) {
      // Thin garnishes can have overlapping upper/lower samples because their
      // folds were sculpted around the full sandwich. Give each a positive,
      // measured serving thickness and a pair of consistent contact planes.
      const width = bounds.max.x - bounds.min.x;
      const thickness = Math.min(box.max.y - box.min.y, MathUtils.clamp(contacts.top - contacts.bottom, width * 0.006, width * 0.05));
      const center = (contacts.bottom + contacts.top) / 2;
      const bottom = MathUtils.clamp(center - thickness / 2, box.min.y, box.max.y - thickness);
      seated = { bottom, top: bottom + thickness };
    }
    return { id: definition.id, group, box, contacts, seated };
  });
  const contactFaces = [];
  for (const layer of layers) {
    layer.records = [];
    layer.group.traverse(mesh => {
      if (!mesh.isMesh || mesh.material.name === 'pit') return;
      const record = deformationFor(mesh,
        layer.id === 'bottom' ? -Infinity : layer.seated.bottom,
        layer.id === 'top' ? Infinity : layer.seated.top);
      if (layer.id === 'cheese') record.meatFreeTarget = deformationFor(mesh, layer.seated.bottom + 0.003, layer.seated.top).target;
      contactFaces.push(record);
      layer.records.push(record);
    });
    layer.canonicalRecords = layer.records.map(record => ({ ...record,
      target: Float32Array.from(record.original.attributes.position.array), geometry: null }));
  }
  // The initial/authored-quantity path must use the same full bacon profile
  // as customized servings, including before the first editor interaction.
  const bacon = layers.find(layer => layer.id === 'bacon');
  const baconSeats = [];
  bacon.records.forEach((record, index) => {
    baconSeats.push(shapeSoftServing([record], {
      id: 'bacon', width: layers[0].box.max.x - layers[0].box.min.x,
      bottom: record.minY, variation: index, placement: new Vector3(),
      orientation: new Quaternion(), burgerCenter: layers[0].box.getCenter(new Vector3()),
    }));
    record.displayTarget = record.target;
  });
  bacon.seated = { bottom: Math.min(...baconSeats.map(seat => seat.bottom)), top: Math.max(...baconSeats.map(seat => seat.top)) };
  applyDeformation(bacon.records, 1, false);
  const displayBounds = new Box3().setFromObject(scene);
  rigs.set(scene, { pivot, layers, centerY, center: displayBounds.getCenter(new Vector3()), radius: displayBounds.min.distanceTo(displayBounds.max) / 2,
    frameCenter: new Vector3(), contactFaces, height: bounds.max.y - bounds.min.y, quantityKey: '', customLayers: [], customFaces: [], faceBlend: 0, meatFree: false, physics: null });
  return scene;
}

function quantityLayers(rig, quantities, arrangement) {
  const key = JSON.stringify([quantities, arrangement]);
  if (key === rig.quantityKey) return;
  rig.physics = null;
  rig.editorLayout = null;
  for (const layer of rig.customLayers) if (!['bottom', 'top'].includes(layer.id)) rig.pivot.remove(layer.group);
  for (const record of rig.customFaces) record.geometry?.dispose();
  rig.customLayers = [];
  rig.customFaces = [];
  // Keep the authored scene intact. Additional servings share immutable source
  // buffers and textures; only their contact geometry belongs to this editor.
  for (const item of BURGER_INGREDIENTS) {
    let previousAngle = null;
    const sources = rig.layers.filter(layer => layer.id === item.id);
    const templates = sources.flatMap(layer => ['bacon', 'tomato'].includes(item.id)
      ? layer.group.children.map(child => ({ layer, child }))
      : [{ layer, child: null }]);
    for (let i = 0; i < quantities[item.id]; i++) {
      const { layer, child } = templates[i % templates.length];
      const group = new Group();
      group.name = `burger-serving-${item.id}-${i}`;
      group.userData.ingredient = item.id;
      const perCourse = child ? 3 : 1;
      const course = Math.floor(i / perCourse);
      const courseSize = Math.min(perCourse, quantities[item.id] - course * perCourse);
      group.userData.course = `${item.id}-${course}`;
      const nodes = child ? [child] : layer.group.children;
      let bottom = Infinity, top = -Infinity;
      const servingBounds = new Box3();
      const records = [];
      for (const node of nodes) {
        const copy = node.clone(true);
        const originalMeshes = [];
        node.traverse(mesh => { if (mesh.isMesh) originalMeshes.push(mesh); });
        let index = 0;
        copy.traverse(mesh => {
          if (!mesh.isMesh) return;
          const originalMesh = originalMeshes[index++];
          const source = rig.contactFaces.find(record => record.mesh === originalMesh);
          bottom = Math.min(bottom, source.minY);
          top = Math.max(top, source.maxY);
          servingBounds.union(source.bounds);
          mesh.geometry = source.original;
          const record = { ...source, mesh, target: Float32Array.from(source.original.attributes.position.array), displayTarget: null, meatFreeTarget: null, geometry: null };
          rig.customFaces.push(record);
          records.push(record);
        });
        group.add(copy);
      }
      if (child) {
        // Garnishes share a course instead of becoming a narrow vertical tower.
        // Normalize their folds into a shallow serving, keeping UVs intact.
        const width = rig.layers[0].box.max.x - rig.layers[0].box.min.x;
        const thickness = width * (item.id === 'bacon' ? 0.05 : 0.022);
        const originalBottom = bottom;
        const originalHeight = Math.max(top - bottom, 0.00001);
        const center = servingBounds.getCenter(new Vector3());
        const tomatoScale = width * 0.44 / Math.max(servingBounds.max.x - servingBounds.min.x, servingBounds.max.z - servingBounds.min.z);
        top = bottom + thickness;
        for (const record of records) {
          record.target = Float32Array.from(record.target);
          const inverse = record.matrix.clone().invert();
          const point = new Vector3();
          for (let v = 0; v < record.target.length; v += 3) {
            point.fromArray(record.target, v).applyMatrix4(record.matrix);
            if (item.id === 'bacon') point.y = bottom + (point.y - originalBottom) / originalHeight * thickness;
            if (item.id === 'tomato') {
              point.x = center.x + (point.x - center.x) * tomatoScale;
              point.z = center.z + (point.z - center.z) * tomatoScale;
            }
            point.applyMatrix4(inverse).toArray(record.target, v);
          }
        }
        const layerCenter = (item.id === 'tomato' ? rig.layers[0].box : layer.box).getCenter(new Vector3());
        group.position.x = layerCenter.x - center.x;
        group.position.z = layerCenter.z - center.z;
        const slot = i % perCourse;
        if (item.id === 'tomato' && courseSize > 1) {
          const angle = slot * Math.PI * 2 / courseSize - Math.PI / 2;
          const radius = width * (courseSize === 2 ? 0.23 : 0.255);
          group.position.x += Math.cos(angle) * radius;
          group.position.z += Math.sin(angle) * radius;
        } else if (item.id === 'bacon') {
          const spread = (slot - (courseSize - 1) / 2) * width * 0.18;
          if (servingBounds.max.x - servingBounds.min.x > servingBounds.max.z - servingBounds.min.z) group.position.z += spread;
          else group.position.x += spread;
        }
      }
      // Turn each serving around its own center, preserving its place in the
      // course. Rotating around the scene origin would throw toppings outward.
      let angle = arrangement ? Math.random() * Math.PI * 2 : 0;
      if (arrangement && item.id === 'bacon' && previousAngle !== null) {
        // A strip also looks parallel after a half turn. Avoid that alignment
        // while drawing a fresh, independent heading for every bacon slice.
        const parallelDistance = value => Math.abs(Math.atan2(Math.sin((value - previousAngle) * 2), Math.cos((value - previousAngle) * 2))) / 2;
        for (let attempt = 0; attempt < 6 && parallelDistance(angle) < 0.35; attempt++) angle = Math.random() * Math.PI * 2;
        if (parallelDistance(angle) < 0.35) angle = (previousAngle + 0.45 + Math.random() * 0.8) % (Math.PI * 2);
      } else if (arrangement && previousAngle !== null && Math.abs(Math.atan2(Math.sin(angle - previousAngle), Math.cos(angle - previousAngle))) < 0.45) {
        angle = (previousAngle + 0.6 + Math.random() * 1.8) % (Math.PI * 2);
      }
      previousAngle = angle;
      group.rotation.set(item.id === 'bacon' && arrangement ? (Math.random() - 0.5) * 0.16 : 0,
        angle, item.id === 'bacon' && arrangement ? (Math.random() - 0.5) * 0.2 : 0, 'YXZ');
      const center = servingBounds.getCenter(new Vector3());
      const turned = center.clone().applyQuaternion(group.quaternion);
      group.position.x += center.x - turned.x;
      group.position.z += center.z - turned.z;
      let seated = { bottom: servingBounds.min.y, top: servingBounds.max.y };
      if (item.id === 'bacon') {
        seated = shapeSoftServing(records, {
          id: item.id,
          width: rig.layers[0].box.max.x - rig.layers[0].box.min.x,
          bottom: seated.bottom,
          variation: i,
          placement: group.position,
          orientation: group.quaternion,
          burgerCenter: rig.layers[0].box.getCenter(new Vector3()),
        });
      }
      rig.pivot.add(group);
      rig.customLayers.push({ ...layer, group, seated, records });
    }
  }
  // Distribute cheddar between patties instead of making a separate block.
  const meat = rig.customLayers.filter(layer => layer.id === 'meat');
  const cheese = rig.customLayers.filter(layer => layer.id === 'cheese');
  const filling = [];
  const supports = Math.max(1, meat.length);
  const cheeseSlots = Math.max(1, cheese.length < meat.length ? meat.length - 1 : meat.length);
  for (let i = 0; i < supports; i++) {
    if (meat[i]) filling.push(meat[i]);
    if (i < cheeseSlots) filling.push(...cheese.slice(Math.round(i * cheese.length / cheeseSlots), Math.round((i + 1) * cheese.length / cheeseSlots)));
  }
  rig.customLayers = [rig.layers[0], ...filling,
    ...rig.customLayers.filter(layer => !['meat', 'cheese'].includes(layer.id)), rig.layers.at(-1)];
  rig.quantityKey = key;
  rig.quantitiesChanged = true;
}

export function updateBurgerEditor(scene, state, delta, reducedMotion = false) {
  const rig = rigs.get(scene);
  if (!rig) return false;
  const quantities = state?.quantities;
  const ingredients = quantities ? BURGER_INGREDIENTS.filter(item => quantities[item.id] > 0).map(item => item.id)
    : state?.ingredients ?? BURGER_INGREDIENTS.map(item => item.id);
  const editing = Boolean(state?.editing);
  const arrangement = state?.arrangement ?? 0;
  const full = !quantities && BURGER_INGREDIENTS.every(item => ingredients.includes(item.id));
  // Quantities always use the serving/physics path, including the first paint
  // and restoring the default amounts. Defaults must not bypass accommodation.
  const custom = Boolean(quantities);
  if (!editing) rig.editorLayout = null;
  if (editing || !custom) rig.physics = null;
  if (custom) quantityLayers(rig, quantities, arrangement);
  else rig.quantityKey = '';
  const layers = custom ? rig.customLayers : rig.layers;
  const courses = [];
  for (const layer of layers) {
    const previous = courses.at(-1);
    if (custom && previous && previous[0].group.userData.course === layer.group.userData.course && layer.group.userData.course) previous.push(layer);
    else courses.push([layer]);
  }
  for (const layer of rig.layers) layer.group.visible = !custom || ['bottom', 'top'].includes(layer.id);
  for (const layer of rig.customLayers) if (!['bottom', 'top'].includes(layer.id)) layer.group.visible = Boolean(custom);
  let moving = false;
  const approach = (current, target) => {
    const value = reducedMotion ? target : MathUtils.damp(current, target, 10, Math.min(delta, 0.05));
    if (Math.abs(value - target) < 0.0001) return target;
    moving = true;
    return value;
  };
  // One canonical mesh per serving in both modes. Only the separation changes;
  // closing no longer swaps lettuce, cheddar or tomato for flattened models.
  const faceBlend = custom ? 1 : approach(rig.faceBlend, !editing && !full ? 1 : 0);
  const meatFree = !ingredients.includes('meat');
  if (faceBlend !== rig.faceBlend || meatFree !== rig.meatFree || rig.quantitiesChanged) {
    const records = custom ? [...rig.layers.filter(layer => ['bottom', 'top'].includes(layer.id)).flatMap(layer => layer.canonicalRecords), ...rig.customFaces]
      : rig.contactFaces;
    applyDeformation(records, faceBlend, meatFree);
    rig.faceBlend = faceBlend;
    rig.meatFree = meatFree;
    rig.quantitiesChanged = false;
  }
  if (custom && editing) rig.editorLayout ??= prepareEditorLayout(rig, courses);
  const height = courses.reduce((sum, course) => sum + Math.max(...course.map(layer => layer.seated.top - layer.seated.bottom)), 0);
  const scale = editing ? Math.min(0.7, rig.height / (rig.editorLayout?.height ?? (height + courses.length * 0.26)))
    : Math.min(1, rig.height / height);
  if (!custom || editing) {
    rig.pivot.scale.setScalar(approach(rig.pivot.scale.x, scale));
    rig.pivot.position.y = approach(rig.pivot.position.y, rig.centerY * (1 - rig.pivot.scale.x));
    rig.pivot.position.x = approach(rig.pivot.position.x, 0);
    rig.pivot.position.z = approach(rig.pivot.position.z, 0);
  }
  if (custom && editing) {
    for (const [group, offset] of rig.editorLayout.offsets) group.position.y = approach(group.position.y, offset);
    return moving;
  }
  if (custom && !editing) {
    rig.physics ??= createBurgerPhysics(layers.map(layer => ['bottom', 'top'].includes(layer.id)
      ? { ...layer, records: layer.canonicalRecords } : layer), rig.layers[0].box.max.x - rig.layers[0].box.min.x,
      rig.layers[0].box.getCenter(new Vector3()));
    const active = stepBurgerPhysics(rig.physics, delta, reducedMotion);
    const bounds = burgerPhysicsBounds(rig.physics);
    const radius = bounds.min.distanceTo(bounds.max) / 2;
    const targetScale = Math.min(1, rig.radius * 0.9 / Math.max(radius, 0.00001));
    // Shrink immediately to contain the very first falling frame; only grow
    // smoothly as the pile compacts. Center from the currently displayed pose.
    const fittedScale = targetScale < rig.pivot.scale.x ? targetScale : approach(rig.pivot.scale.x, targetScale);
    rig.pivot.scale.setScalar(fittedScale);
    bounds.getCenter(rig.frameCenter);
    rig.pivot.position.copy(rig.center).addScaledVector(rig.frameCenter, -fittedScale);
    return active || moving;
  }
  let cursor = rig.layers[0].contacts.bottom;
  for (let i = 0; i < courses.length; i++) {
    const start = cursor;
    let next = cursor;
    for (const layer of courses[i]) {
      const included = layer.id === 'bottom' || layer.id === 'top' || ingredients.includes(layer.id);
      layer.group.visible = included;
      let assembledOffset = 0;
      if (included) {
        // Re-seat remaining whole pieces when an ingredient is removed. All-on
        // restores the exact authored pose rather than repacking the original.
        const bottom = MathUtils.lerp(layer.contacts.bottom, layer.seated.bottom, rig.faceBlend);
        const top = MathUtils.lerp(layer.contacts.top, layer.seated.top, rig.faceBlend);
        if (!full) assembledOffset = start - bottom;
        next = Math.max(next, top + assembledOffset);
      }
      const offset = editing ? (i - (courses.length - 1) / 2) * 0.26 + (custom ? assembledOffset : 0) : assembledOffset;
      layer.group.position.y = approach(layer.group.position.y, offset);
    }
    cursor = next;
  }
  return moving;
}

export function getBurgerPhysicsState(scene) {
  const world = rigs.get(scene)?.physics;
  return world ? physicsStats(world) : null;
}
