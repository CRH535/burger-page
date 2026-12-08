import { Box3, BufferAttribute, MathUtils, Matrix3, Vector3 } from 'three';

function giveLeafThickness(record, target, settle, width) {
  const source = record.original;
  const count = source.attributes.position.count;
  const vertexIds = new Map(), welded = [];
  const positions = source.attributes.position;
  for (let v = 0; v < count; v++) {
    const key = [positions.getX(v), positions.getY(v), positions.getZ(v)].map(value => Math.round(value * 100000)).join(',');
    if (!vertexIds.has(key)) vertexIds.set(key, vertexIds.size);
    welded[v] = vertexIds.get(key);
  }
  const geometry = source.clone();
  geometry.setAttribute('position', new BufferAttribute(target.slice(), 3));
  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal;
  const normalMatrix = new Matrix3().getNormalMatrix(record.matrix);
  const inverse = new Matrix3().setFromMatrix4(record.matrix.clone().invert());
  const normal = new Vector3();
  const smooth = new Float64Array(vertexIds.size * 3);
  for (let v = 0; v < count; v++) {
    smooth[welded[v] * 3] += normals.getX(v);
    smooth[welded[v] * 3 + 1] += normals.getY(v);
    smooth[welded[v] * 3 + 2] += normals.getZ(v);
  }
  const solidTarget = new Float32Array(target.length * 2);
  const rest = new Float32Array(target.length * 2);
  const solidSettle = new Float32Array(settle.length * 2);
  const original = source.attributes.position.array;
  rest.set(original); rest.set(original, original.length);
  solidSettle.set(settle); solidSettle.set(settle, settle.length);
  for (let v = 0; v < count; v++) {
    normal.fromArray(smooth, welded[v] * 3).normalize().applyNormalMatrix(normalMatrix).multiplyScalar(width * 0.0025).applyMatrix3(inverse);
    for (let axis = 0; axis < 3; axis++) {
      solidTarget[v * 3 + axis] = target[v * 3 + axis] + normal.getComponent(axis);
      solidTarget[target.length + v * 3 + axis] = target[v * 3 + axis] - normal.getComponent(axis);
    }
  }
  // Match UV seams by position when finding the open perimeter, then close it
  // with side faces. Two offset sheets alone would still have paper edges.
  const edges = new Map();
  const originalIndices = source.index.array;
  const indices = [];
  for (let i = 0; i < originalIndices.length; i += 3) {
    const [a, b, c] = originalIndices.subarray(i, i + 3);
    indices.push(a, b, c, c + count, b + count, a + count);
    for (const [v, w] of [[a, b], [b, c], [c, a]]) {
      const key = welded[v] < welded[w] ? `${welded[v]},${welded[w]}` : `${welded[w]},${welded[v]}`;
      const edge = edges.get(key);
      if (edge) edge.count++;
      else edges.set(key, { v, w, count: 1 });
    }
  }
  for (const edge of edges.values()) if (edge.count === 1) {
    const { v, w } = edge;
    indices.push(v, v + count, w, w, v + count, w + count);
  }
  for (const [name, attribute] of Object.entries(source.attributes)) {
    const array = new attribute.array.constructor(attribute.array.length * 2);
    array.set(attribute.array); array.set(attribute.array, attribute.array.length);
    geometry.setAttribute(name, new BufferAttribute(array, attribute.itemSize, attribute.normalized));
  }
  geometry.setIndex(indices);
  record.geometry = geometry;
  record.rest = rest;
  record.target = solidTarget;
  record.settle = solidSettle;
}

// Shape copies in the author's world coordinates. Original buffers and UVs
// remain untouched, so opening the editor can recover the authored folds.
export function shapeSoftServing(records, { id, width, bottom, variation, placement, orientation, burgerCenter }) {
  const bounds = new Box3();
  const point = new Vector3();
  for (const record of records) {
    for (let v = 0; v < record.original.attributes.position.count; v++) {
      point.fromBufferAttribute(record.original.attributes.position, v).applyMatrix4(record.matrix);
      bounds.expandByPoint(point);
    }
  }
  const center = bounds.getCenter(new Vector3());
  const size = bounds.getSize(new Vector3());
  const thickness = width * (id === 'lettuce' ? 0.12 : id === 'bacon' ? 0.06 : 0.012);
  const cheeseFace = [];
  if (id === 'cheese') for (const record of records) for (let v = 0; v < record.original.attributes.position.count; v++) {
    point.fromBufferAttribute(record.original.attributes.position, v).applyMatrix4(record.matrix);
    if (Math.hypot((point.x - center.x) / size.x, (point.z - center.z) / size.z) < 0.25) cheeseFace.push(point.y);
  }
  cheeseFace.sort((a, b) => a - b);
  const cheeseSurface = cheeseFace[Math.floor(cheeseFace.length / 2)] ?? center.y;
  const phase = variation * 1.7;
  let lowest = Infinity, highest = -Infinity;
  const normal = new Vector3();
  const shaped = records.map(record => {
    const normalMatrix = new Matrix3().getNormalMatrix(record.matrix);
    const values = Float32Array.from(record.original.attributes.position.array);
    for (let v = 0; v < values.length; v += 3) {
      point.fromArray(values, v).applyMatrix4(record.matrix);
      const x = (point.x - center.x) / (size.x / 2);
      const z = (point.z - center.z) / (size.z / 2);
      const radius = Math.hypot(x, z);
      const angle = Math.atan2(z, x);
      const native = (point.y - bounds.min.y) / Math.max(size.y, 0.00001);
      if (id === 'lettuce') {
        const edge = MathUtils.smoothstep(radius, 0.4, 1);
        const ruffle = 0.52 + 0.26 * Math.sin(angle * 7 + phase + radius * 2)
          + 0.1 * Math.sin(angle * 12 - radius * 3 + phase);
        point.y = 0.24 * native + edge * ruffle + 0.08 * Math.sin(x * 3 + z * 3);
        const curl = width * 0.012 * edge * Math.sin(angle * 7 + phase);
        point.x += Math.cos(angle) * curl;
        point.z += Math.sin(angle) * curl;
      } else if (id === 'bacon') {
        const along = size.x > size.z ? x : z;
        const across = size.x > size.z ? z : x;
        normal.fromBufferAttribute(record.original.attributes.normal, v / 3).applyNormalMatrix(normalMatrix);
        point.y = 0.5 + 0.2 * Math.sin(along * Math.PI * 1.4 + phase)
          + 0.06 * Math.sin(along * Math.PI * 2.7 - across + phase) + 0.22 * normal.y;
        // Preserve the closed source mesh's upper/lower surfaces and round
        // its side walls, instead of compressing both faces onto one ribbon.
        if (size.x > size.z) point.z = center.z + (point.z - center.z) * 1.6;
        else point.x = center.x + (point.x - center.x) * 1.6;
        point.x += normal.x * width * 0.004;
        point.z += normal.z * width * 0.004;
      } else {
        // Retain the sculpted cheddar: its creases, thickness and hanging
        // corners are geometry, not a flat sheet with an artificial rim.
        // Surface collisions will lift supported areas during accommodation.
        point.y = bottom + thickness * 0.5 + (point.y - cheeseSurface) * 0.9;
      }
      lowest = Math.min(lowest, point.y);
      highest = Math.max(highest, point.y);
      point.toArray(values, v);
    }
    return values;
  });
  records.forEach((record, index) => {
    const target = shaped[index];
    const inverse = record.matrix.clone().invert();
    const inverseLinear = new Matrix3().setFromMatrix4(inverse);
    const settle = new Float32Array(target.length);
    const offset = new Vector3();
    const inverseOrientation = orientation?.clone().invert();
    for (let v = 0; v < target.length; v += 3) {
      point.fromArray(target, v);
      if (id !== 'cheese') point.y = bottom + (point.y - lowest) / Math.max(highest - lowest, 0.00001) * thickness;
      if (id === 'bacon') {
        // Fit the fully tilted serving, not just its horizontal projection
        // before pitching/rolling. Physics subsequently moves it vertically.
        point.applyQuaternion(orientation).add(placement);
        const dx = point.x - burgerCenter.x, dz = point.z - burgerCenter.z;
        const distance = Math.hypot(dx, dz), edge = width * 0.51;
        if (distance > edge) {
          point.x = burgerCenter.x + dx * edge / distance;
          point.z = burgerCenter.z + dz * edge / distance;
        }
        point.sub(placement).applyQuaternion(inverseOrientation);
      }
      const flex = Math.sin((point.x - center.x) / width * 9 + (point.z - center.z) / width * 7 + phase);
      offset.set(0, flex * width * (id === 'lettuce' ? 0.018 : 0.009), 0).applyMatrix3(inverseLinear).toArray(settle, v);
      point.applyMatrix4(inverse).toArray(target, v);
    }
    record.target = target;
    record.meatFreeTarget = null;
    record.settle = settle;
    if (id === 'lettuce') giveLeafThickness(record, target, settle, width);
  });
  if (id === 'lettuce') {
    let min = Infinity, max = -Infinity;
    for (const record of records) for (let v = 0; v < record.target.length; v += 3) {
      point.fromArray(record.target, v).applyMatrix4(record.matrix);
      min = Math.min(min, point.y); max = Math.max(max, point.y);
    }
    return { bottom: min, top: max };
  }
  return { bottom, top: id === 'cheese' ? Math.max(bottom + thickness, highest) : bottom + thickness };
}
