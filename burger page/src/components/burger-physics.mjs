import { Box3, Matrix3, Matrix4, Sphere, Vector3 } from 'three';

// A vertical particle/contact solver. X/Z and yaw stay constrained so editing
// remains predictable; soft layers bend locally rather than collide as boxes.
const SIZE = 30;
const CELLS = SIZE * SIZE;
const STEP = 1 / 90;
const PLAYBACK_SPEED = 3;
const SOFT = new Set(['lettuce', 'bacon', 'cheese', 'tomato', 'meat', 'top']);

function surface(body, record, width, center) {
  const transform = new Matrix4().compose(body.layer.group.position.clone().setY(0), body.layer.group.quaternion, body.layer.group.scale).multiply(record.matrix);
  const positions = record.target;
  const points = new Float32Array(positions.length);
  const localBounds = new Box3();
  const grid = width * 1.35;
  const matrix = transform.elements;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let rigMinX = Infinity, rigMinY = Infinity, rigMinZ = Infinity, rigMaxX = -Infinity, rigMaxY = -Infinity, rigMaxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
    points[i] = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
    points[i + 1] = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
    points[i + 2] = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
    rigMinX = Math.min(rigMinX, points[i]); rigMaxX = Math.max(rigMaxX, points[i]);
    rigMinY = Math.min(rigMinY, points[i + 1]); rigMaxY = Math.max(rigMaxY, points[i + 1]);
    rigMinZ = Math.min(rigMinZ, points[i + 2]); rigMaxZ = Math.max(rigMaxZ, points[i + 2]);
  }
  localBounds.min.set(minX, minY, minZ); localBounds.max.set(maxX, maxY, maxZ);
  body.visualBounds.min.min(new Vector3(rigMinX, rigMinY, rigMinZ));
  body.visualBounds.max.max(new Vector3(rigMaxX, rigMaxY, rigMaxZ));
  const indices = record.geometry?.index.array ?? record.original.index.array;
  const coordinate = (value, origin) => (value - origin) / grid * (SIZE - 1) + (SIZE - 1) / 2;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ax = coordinate(points[a], center.x), az = coordinate(points[a + 2], center.z);
    const bx = coordinate(points[b], center.x), bz = coordinate(points[b + 2], center.z);
    const cx = coordinate(points[c], center.x), cz = coordinate(points[c + 2], center.z);
    const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(denominator) < 1e-9) continue;
    for (let z = Math.max(0, Math.ceil(Math.min(az, bz, cz))); z <= Math.min(SIZE - 1, Math.floor(Math.max(az, bz, cz))); z++) {
      for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= Math.min(SIZE - 1, Math.floor(Math.max(ax, bx, cx))); x++) {
        const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denominator;
        const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denominator;
        if (u < -1e-5 || v < -1e-5 || u + v > 1.00001) continue;
        const y = u * points[a + 1] + v * points[b + 1] + (1 - u - v) * points[c + 1];
        const cell = z * SIZE + x;
        body.bottom[cell] = Math.min(body.bottom[cell], y);
        body.top[cell] = Math.max(body.top[cell], y);
      }
    }
  }
  if (!body.soft) return;
  const mapping = new Int32Array(positions.length / 3);
  mapping.fill(-1);
  const sourceNormals = record.restNormals ?? record.original.attributes.normal.array;
  const normalMatrix = new Matrix3().getNormalMatrix(transform);
  const restNormals = new Float32Array(sourceNormals.length);
  const nm = normalMatrix.elements;
  for (let i = 0; i < sourceNormals.length; i += 3) {
    const x = sourceNormals[i], y = sourceNormals[i + 1], z = sourceNormals[i + 2];
    const nx = nm[0] * x + nm[3] * y + nm[6] * z;
    const ny = nm[1] * x + nm[4] * y + nm[7] * z;
    const nz = nm[2] * x + nm[5] * y + nm[8] * z;
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    restNormals[i] = nx / length; restNormals[i + 1] = ny / length; restNormals[i + 2] = nz / length;
  }
  body.skins.push({ record, points, mapping, coordinate, center,
    neighbors: new Int32Array(mapping.length * 4).fill(-1), weights: new Float32Array(mapping.length * 4),
    restNormals, localBounds, normalToLocal: new Matrix3().setFromMatrix4(transform).transpose(),
    deformationWeight: new Float32Array(mapping.length).fill(1),
    axis: new Vector3(0, 1, 0).applyMatrix3(new Matrix3().setFromMatrix4(transform.clone().invert())) });
}

export function createBurgerPhysics(layers, width, center) {
  const bodies = layers.map((layer, index) => {
    const fixed = layer.id === 'bottom';
    const body = { layer, index, fixed, soft: SOFT.has(layer.id), visualBounds: new Box3(), renderMin: 0, renderMax: 0,
      inverseMass: fixed ? 0 : layer.id === 'top' || layer.id === 'meat' ? 0.5 : 1,
      offset: 0, velocity: 0, oldOffset: 0,
      bottom: new Float32Array(CELLS).fill(Infinity), top: new Float32Array(CELLS).fill(-Infinity),
      d: new Float32Array(CELLS), old: new Float32Array(CELLS), v: new Float32Array(CELLS),
      gradientX: new Float32Array(CELLS), gradientZ: new Float32Array(CELLS), skins: [], cells: [], links: [] };
    for (const record of layer.records) surface(body, record, width, center);
    for (let i = 0; i < CELLS; i++) if (Number.isFinite(body.bottom[i])) body.cells.push(i);
    for (const i of body.cells) for (const neighbor of [i % SIZE < SIZE - 1 ? i + 1 : -1, i + SIZE,
      i % SIZE < SIZE - 1 ? i + SIZE + 1 : -1, i % SIZE > 0 ? i + SIZE - 1 : -1]) {
      if (neighbor >= 0 && neighbor < CELLS && Number.isFinite(body.bottom[neighbor])) body.links.push(i, neighbor);
    }
    body.links = Int32Array.from(body.links);
    // Associate rendered boundary vertices with their nearest collision sample.
    for (const skin of body.skins) for (let v = 0; v < skin.mapping.length; v++) {
      const x = skin.coordinate(skin.points[v * 3], center.x), z = skin.coordinate(skin.points[v * 3 + 2], center.z);
      let best = Infinity, nearest = -1;
      let total = 0;
      const fx = Math.floor(x), fz = Math.floor(z);
      for (let corner = 0; corner < 4; corner++) {
        const nx = fx + corner % 2, nz = fz + Math.floor(corner / 2);
        const cell = nz * SIZE + nx;
        if (nx < 0 || nx >= SIZE || nz < 0 || nz >= SIZE || !Number.isFinite(body.bottom[cell])) continue;
        const weight = (1 - Math.abs(nx - x)) * (1 - Math.abs(nz - z));
        skin.neighbors[v * 4 + corner] = cell;
        skin.weights[v * 4 + corner] = weight;
        total += weight;
        const distance = (nx - x) ** 2 + (nz - z) ** 2;
        if (distance < best) { best = distance; nearest = cell; }
      }
      if (total > 0) for (let corner = 0; corner < 4; corner++) skin.weights[v * 4 + corner] /= total;
      else {
        // Interior vertices already have valid bilinear samples. Only sparse
        // boundary vertices need the wider nearest-sample search.
        for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
          const nx = Math.round(x) + dx, nz = Math.round(z) + dz;
          if (nx < 0 || nx >= SIZE || nz < 0 || nz >= SIZE) continue;
          const cell = nz * SIZE + nx;
          if (!Number.isFinite(body.bottom[cell])) continue;
          const distance = (nx - x) ** 2 + (nz - z) ** 2;
          if (distance < best) { best = distance; nearest = cell; }
        }
        if (nearest >= 0) { skin.neighbors[v * 4] = nearest; skin.weights[v * 4] = 1; }
      }
      skin.mapping[v] = nearest;
      for (let corner = 0; corner < 4; corner++) if (skin.neighbors[v * 4 + corner] < 0) skin.neighbors[v * 4 + corner] = 0;
      if (layer.id === 'top' && nearest >= 0) {
        skin.deformationWeight[v] = Math.max(0, Math.min(1, 1 - (skin.points[v * 3 + 1] - body.bottom[nearest]) / (width * 0.12)));
      }
    }
    return body;
  });
  let ceiling = Math.max(...bodies[0].cells.map(i => bodies[0].top[i]));
  for (let i = 1; i < bodies.length; i++) {
    const body = bodies[i];
    const minimum = Math.min(...body.cells.map(cell => body.bottom[cell]));
    const maximum = Math.max(...body.cells.map(cell => body.top[cell]));
    const sameCourse = body.layer.group.userData.course && body.layer.group.userData.course === bodies[i - 1].layer.group.userData.course;
    body.offset = sameCourse ? bodies[i - 1].offset + Math.min(...bodies[i - 1].cells.map(cell => bodies[i - 1].bottom[cell])) - minimum
      : ceiling + width * 0.025 - minimum;
    ceiling = Math.max(ceiling, maximum + body.offset);
  }
  const contacts = [];
  for (let cell = 0; cell < CELLS; cell++) {
    let lower = null;
    for (const body of bodies) {
      if (!Number.isFinite(body.bottom[cell])) continue;
      if (lower) {
        const a = lower.inverseMass * (lower.soft ? 1 : 1 / lower.cells.length);
        const b = body.inverseMass * (body.soft ? 1 : 1 / body.cells.length);
        contacts.push({ lower, upper: body, cell, lowerWeight: a / (a + b), upperWeight: b / (a + b) });
      }
      lower = body;
    }
  }
  contacts.sort((a, b) => a.upper.index - b.upper.index);
  const floor = Math.min(...bodies[0].cells.map(i => bodies[0].bottom[i]));
  for (const body of bodies) {
    body.renderedD = new Float32Array(CELLS);
    body.drawn = body.skins.every(skin => skin.record.isCanonical);
    body.lastShapeAt = 0;
  }
  return { bodies, contacts, width, floor, bounds: new Box3(), time: 0, drawTime: 0, quiet: 0, sleeping: false, accumulator: 0 };
}

function integrate(world) {
  const gravity = world.width * 5;
  for (const body of world.bodies) {
    if (body.fixed) continue;
    body.oldOffset = body.offset;
    if (body.soft) for (const i of body.cells) {
      body.old[i] = body.d[i];
      body.v[i] = (body.v[i] - gravity * STEP) * 0.96;
      body.d[i] += body.v[i] * STEP;
    } else {
      body.velocity = (body.velocity - gravity * STEP) * 0.98;
      body.offset += body.velocity * STEP;
    }
  }
  for (let iteration = 0; iteration < 12; iteration++) {
    for (const body of world.bodies) if (body.soft) {
      const stiffness = body.layer.id === 'meat' ? 0.48 : body.layer.id === 'top' ? 0.4 : body.layer.id === 'cheese' ? 0.28
        : body.layer.id === 'tomato' ? 0.18 : body.layer.id === 'lettuce' ? 0.055 : 0.12;
      for (let link = 0; link < body.links.length; link += 2) {
        const a = body.links[link], b = body.links[link + 1];
        const correction = (body.d[b] - body.d[a]) * stiffness;
        body.d[a] += correction;
        body.d[b] -= correction;
      }
    }
    for (const { lower, upper, cell, lowerWeight, upperWeight } of world.contacts) {
      const lowerY = lower.top[cell] + lower.offset + (lower.soft ? lower.d[cell] : 0);
      const upperY = upper.bottom[cell] + upper.offset + (upper.soft ? upper.d[cell] : 0);
      const penetration = lowerY - upperY;
      if (penetration <= 0) continue;
      // A rigid body's mass is shared by all its contact samples. A leaf's
      // samples respond locally, allowing upper layers to press its folds down.
      if (lower.soft) lower.d[cell] -= penetration * lowerWeight;
      else lower.offset -= penetration * lowerWeight;
      if (upper.soft) upper.d[cell] += penetration * upperWeight;
      else upper.offset += penetration * upperWeight;
    }
  }
  // Finish in support order. This unilateral projection removes the residual
  // penetration left by simultaneous compression constraints without using
  // bounding-box heights or leaving a reserved air layer around each leaf.
  // Edge samples outside the bread still have a floor; a disconnected tip
  // must not keep falling forever and prevent the entire stack from sleeping.
  for (const body of world.bodies) {
    if (body.fixed) continue;
    if (body.soft) for (const cell of body.cells) body.d[cell] = Math.max(body.d[cell], world.floor - body.bottom[cell] - body.offset);
    else body.offset = Math.max(body.offset, world.floor - Math.min(...body.cells.map(i => body.bottom[i])));
  }
  for (const { lower, upper, cell } of world.contacts) {
    const penetration = lower.top[cell] + lower.offset + (lower.soft ? lower.d[cell] : 0)
      - upper.bottom[cell] - upper.offset - (upper.soft ? upper.d[cell] : 0);
    if (penetration > 0) {
      if (upper.soft) upper.d[cell] += penetration;
      else upper.offset += penetration;
    }
  }
  let movement = 0;
  for (const body of world.bodies) {
    if (body.fixed) continue;
    if (body.soft) for (const i of body.cells) {
      const delta = body.d[i] - body.old[i];
      body.v[i] = delta / STEP * 0.8;
      movement = Math.max(movement, Math.abs(delta));
    } else {
      const delta = body.offset - body.oldOffset;
      body.velocity = delta / STEP * 0.8;
      movement = Math.max(movement, Math.abs(delta));
    }
    if (body.soft) {
      // Put common falling motion on the group. Vertex buffers then only
      // need updating for local bending, not for every millimetre of descent.
      const mean = body.cells.reduce((sum, i) => sum + body.d[i], 0) / body.cells.length;
      body.offset += mean;
      for (const i of body.cells) body.d[i] -= mean;
    }
  }
  world.time += STEP;
  world.quiet = movement < world.width * 0.00004 ? world.quiet + 1 : 0;
  world.sleeping = world.quiet >= 24;
}

function draw(world, force) {
  const spacing = world.width * 1.35 / (SIZE - 1);
  for (const body of world.bodies) {
    body.layer.group.position.y = body.offset;
    if (!body.soft) continue;
    const d = body.d, gx = body.gradientX, gz = body.gradientZ;
    let change = 0;
    for (const i of body.cells) change = Math.max(change, Math.abs(d[i] - body.renderedD[i]));
    if (!force && body.drawn && (change < world.width * 0.0005 || world.drawTime - body.lastShapeAt < 1 / 30)) continue;
    let minimum = Infinity, maximum = -Infinity;
    for (const i of body.cells) {
      const left = i % SIZE > 0 && Number.isFinite(body.bottom[i - 1]) ? i - 1 : i;
      const right = i % SIZE < SIZE - 1 && Number.isFinite(body.bottom[i + 1]) ? i + 1 : i;
      const front = i >= SIZE && Number.isFinite(body.bottom[i - SIZE]) ? i - SIZE : i;
      const back = i + SIZE < CELLS && Number.isFinite(body.bottom[i + SIZE]) ? i + SIZE : i;
      gx[i] = (d[right] - d[left]) / (spacing * ((right !== i) + (left !== i)) || 1);
      gz[i] = (d[back] - d[front]) / (spacing * ((back !== i) + (front !== i)) || 1);
      minimum = Math.min(minimum, d[i]);
      maximum = Math.max(maximum, d[i]);
    }
    for (const { record, mapping, neighbors, weights, axis, restNormals, normalToLocal, localBounds, deformationWeight } of body.skins) {
      record.geometry ??= record.original.clone();
      const positions = record.geometry.attributes.position;
      const normals = record.geometry.attributes.normal;
      const p = positions.array, n = normals.array, target = record.target;
      const ax = axis.x, ay = axis.y, az = axis.z;
      const m = normalToLocal.elements;
      for (let v = 0; v < mapping.length; v++) {
        const k = v * 4, i = v * 3;
        const a = neighbors[k], b = neighbors[k + 1], c = neighbors[k + 2], e = neighbors[k + 3];
        const wa = weights[k], wb = weights[k + 1], wc = weights[k + 2], we = weights[k + 3];
        const weight = deformationWeight[v];
        const dy = (d[a] * wa + d[b] * wb + d[c] * wc + d[e] * we) * weight;
        p[i] = target[i] + ax * dy;
        p[i + 1] = target[i + 1] + ay * dy;
        p[i + 2] = target[i + 2] + az * dy;
        // Inverse-transpose of the vertical displacement Jacobian. Preserve
        // the canonical normal rather than resumming every triangle per frame.
        const dx = (gx[a] * wa + gx[b] * wb + gx[c] * wc + gx[e] * we) * weight;
        const dz = (gz[a] * wa + gz[b] * wb + gz[c] * wc + gz[e] * we) * weight;
        const ny = restNormals[i + 1];
        const nx = restNormals[i] - ny * dx, nz = restNormals[i + 2] - ny * dz;
        const lx = m[0] * nx + m[3] * ny + m[6] * nz;
        const ly = m[1] * nx + m[4] * ny + m[7] * nz;
        const lz = m[2] * nx + m[5] * ny + m[8] * nz;
        const length = Math.sqrt(lx * lx + ly * ly + lz * lz) || 1;
        n[i] = lx / length; n[i + 1] = ly / length; n[i + 2] = lz / length;
      }
      positions.needsUpdate = true;
      normals.needsUpdate = true;
      // Conservative bounds from the grid's displacement range; no full
      // vertex scans for a bounding box and sphere on every animation frame.
      const min = Math.min(0, minimum), max = Math.max(0, maximum);
      const box = record.geometry.boundingBox ??= new Box3();
      box.copy(localBounds);
      box.min.x += Math.min(ax * min, ax * max); box.max.x += Math.max(ax * min, ax * max);
      box.min.y += Math.min(ay * min, ay * max); box.max.y += Math.max(ay * min, ay * max);
      box.min.z += Math.min(az * min, az * max); box.max.z += Math.max(az * min, az * max);
      box.expandByScalar(world.width * 0.000001);
      box.getBoundingSphere(record.geometry.boundingSphere ??= new Sphere());
      record.mesh.geometry = record.geometry;
      record.isCanonical = false;
    }
    body.renderedD.set(d);
    body.renderMin = Math.min(0, minimum);
    body.renderMax = Math.max(0, maximum);
    body.drawn = true;
    body.lastShapeAt = world.drawTime;
  }
}

export function burgerPhysicsBounds(world) {
  const bounds = world.bounds.makeEmpty();
  for (const body of world.bodies) {
    const box = body.visualBounds;
    bounds.min.x = Math.min(bounds.min.x, box.min.x);
    bounds.min.y = Math.min(bounds.min.y, box.min.y + body.offset + body.renderMin);
    bounds.min.z = Math.min(bounds.min.z, box.min.z);
    bounds.max.x = Math.max(bounds.max.x, box.max.x);
    bounds.max.y = Math.max(bounds.max.y, box.max.y + body.offset + body.renderMax);
    bounds.max.z = Math.max(bounds.max.z, box.max.z);
  }
  // Include sesame and small source details outside the collider surfaces.
  return bounds.expandByScalar(world.width * 0.015);
}

export function stepBurgerPhysics(world, delta, reducedMotion = false) {
  if (world.sleeping) return false;
  world.drawTime += Math.min(delta, 0.05);
  if (reducedMotion) {
    for (let i = 0; i < 1080 && !world.sleeping; i++) integrate(world);
  } else {
    world.accumulator = Math.min(world.accumulator + Math.min(delta, 0.05) * PLAYBACK_SPEED, STEP * 9);
    while (world.accumulator + 1e-10 >= STEP && !world.sleeping) {
      integrate(world);
      world.accumulator = Math.max(0, world.accumulator - STEP);
    }
  }
  draw(world, reducedMotion || world.sleeping);
  return !world.sleeping;
}

export function physicsStats(world) {
  let penetration = 0, touching = 0, bunTouching = 0;
  for (const { lower, upper, cell } of world.contacts) {
    const gap = upper.bottom[cell] + upper.offset + (upper.soft ? upper.d[cell] : 0)
      - lower.top[cell] - lower.offset - (lower.soft ? lower.d[cell] : 0);
    penetration = Math.max(penetration, -gap);
    if (Math.abs(gap) < world.width * 0.003) {
      touching++;
      if (upper.layer.id === 'top') bunTouching++;
    }
  }
  return { sleeping: world.sleeping, time: world.time, elapsed: world.drawTime, speed: PLAYBACK_SPEED, penetration, touching, bunTouching, contacts: world.contacts.length };
}
