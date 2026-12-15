// Moves the collision the way the track model was reshaped. Model and collision are separate meshes
// whose triangles seldom match: a wide, flat piece of collision can have no corner at all under a hill
// raised in the model. So the movement is read off the model's own surface (each of its triangles
// before and after), and collision triangles are split where they are too large to follow it.

const REACH = 1500; // how far above or below the model's surface collision still belongs to it
const OVERHANG = 400; // how far past the model's edge collision still follows that edge
const WELD = 1; // corners this close are one: a KCL stores its triangles apart, with rounding
const MIN_EDGE = 120; // never split finer than about a kart
const WALL_EDGE = 600, WALL_SLACK = 3; // walls reach above and below the ground: they need not follow it closely

// The triangles of a model read by readSculptModel, nine numbers each.
export function modelTriangles(model) {
  const { corners, arrays } = model, count = corners.length / 2, out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const { positions } = arrays.get(corners[i * 2]), at = corners[i * 2 + 1] * 3;
    out[i * 3] = positions[at]; out[i * 3 + 1] = positions[at + 1]; out[i * 3 + 2] = positions[at + 2];
  }
  return out;
}

function grid(box, across) {
  const size = Math.max(200, (box[2] - box[0]) / across, (box[3] - box[1]) / across);
  const nx = Math.floor((box[2] - box[0]) / size) + 1, nz = Math.floor((box[3] - box[1]) / size) + 1;
  const cells = new Map();
  const ix = (x) => Math.max(0, Math.min(nx - 1, Math.floor((x - box[0]) / size)));
  const iz = (z) => Math.max(0, Math.min(nz - 1, Math.floor((z - box[1]) / size)));
  return {
    add(x0, z0, x1, z1, value) {
      for (let j = iz(z0); j <= iz(z1); j++) for (let i = ix(x0); i <= ix(x1); i++) {
        const key = j * nx + i, cell = cells.get(key);
        if (cell) cell.push(value); else cells.set(key, [value]);
      }
    },
    at: (x, z) => cells.get(iz(z) * nx + ix(x)) || [],
    *within(x0, z0, x1, z1) {
      for (let j = iz(z0); j <= iz(z1); j++) for (let i = ix(x0); i <= ix(x1); i++) yield* cells.get(j * nx + i) || [];
    },
  };
}

// How the model moved at any place: the movement of the surface nearest in height, or null away from
// what changed. `from` and `to`: the same triangles before and after (modelTriangles).
export function modelMovement(from, to) {
  const changed = [];
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const bounds = (t) => [
    Math.min(from[t], from[t + 3], from[t + 6]), Math.min(from[t + 2], from[t + 5], from[t + 8]),
    Math.max(from[t], from[t + 3], from[t + 6]), Math.max(from[t + 2], from[t + 5], from[t + 8]),
  ];
  for (let t = 0; t + 8 < from.length; t += 9) {
    let moved = false;
    for (let k = 0; k < 9 && !moved; k++) moved = Math.abs(to[t + k] - from[t + k]) > 1e-3;
    if (!moved) continue;
    changed.push(t);
    const b = bounds(t);
    box[0] = Math.min(box[0], b[0]); box[1] = Math.min(box[1], b[1]); box[2] = Math.max(box[2], b[2]); box[3] = Math.max(box[3], b[3]);
  }
  if (!changed.length) return null;
  box[0] -= OVERHANG; box[1] -= OVERHANG; box[2] += OVERHANG; box[3] += OVERHANG;
  const surfaces = grid(box, 128);
  for (let t = 0; t + 8 < from.length; t += 9) {
    const b = bounds(t);
    if (b[2] < box[0] - 2 || b[0] > box[2] + 2 || b[3] < box[1] - 2 || b[1] > box[3] + 2) continue;
    surfaces.add(b[0] - 2, b[1] - 2, b[2] + 2, b[3] + 2, t);
  }
  // The corners of what changed: between them the movement is even, so it is checked there.
  const points = grid(box, 128), seen = new Set();
  for (const t of changed) for (let c = 0; c < 9; c += 3) {
    const x = from[t + c], z = from[t + c + 2], key = `${Math.round(x)},${Math.round(z)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    points.add(x, z, x, z, [x, z]);
  }
  const at = (x, y, z) => {
    if (x < box[0] - 2 || x > box[2] + 2 || z < box[1] - 2 || z > box[3] + 2) return null;
    let best = null, near = REACH, size = 0;
    const take = (height, move) => {
      const distance = Math.abs(height - y), length = Math.hypot(...move);
      // Two surfaces at the same height (a road drawn over the ground): the one that moved most.
      if (distance > near + 2 || (distance > near - 2 && best && length <= size)) return;
      best = move; size = length; near = Math.min(near, distance);
    };
    for (const t of surfaces.at(x, z)) {
      const ax = from[t], az = from[t + 2], bx = from[t + 3] - ax, bz = from[t + 5] - az, cx = from[t + 6] - ax, cz = from[t + 8] - az;
      const area = bx * cz - bz * cx;
      if (Math.abs(area) < 1) { // upright: only its corners say something about this place
        for (let c = 0; c < 9; c += 3) if (Math.abs(from[t + c] - x) < 2 && Math.abs(from[t + c + 2] - z) < 2) take(from[t + c + 1], [0, 1, 2].map((k) => to[t + c + k] - from[t + c + k]));
        continue;
      }
      const px = x - ax, pz = z - az, v = (px * cz - pz * cx) / area, w = (bx * pz - bz * px) / area, u = 1 - v - w;
      if (u < -.01 || v < -.01 || w < -.01) continue;
      take(u * from[t + 1] + v * from[t + 4] + w * from[t + 7],
        [0, 1, 2].map((k) => u * (to[t + k] - from[t + k]) + v * (to[t + 3 + k] - from[t + 3 + k]) + w * (to[t + 6 + k] - from[t + 6 + k])));
    }
    if (best) return best;
    // Past the edge of the model (a barrier standing outside it): the nearest place on that edge.
    let closest = OVERHANG;
    for (const t of new Set(surfaces.within(x - OVERHANG, z - OVERHANG, x + OVERHANG, z + OVERHANG))) for (let c = 0; c < 9; c += 3) {
      const a = t + c, b = t + (c + 3) % 9, ex = from[b] - from[a], ez = from[b + 2] - from[a + 2], length = ex * ex + ez * ez;
      const f = length ? Math.max(0, Math.min(1, ((x - from[a]) * ex + (z - from[a + 2]) * ez) / length)) : 0;
      const away = Math.hypot(from[a] + ex * f - x, from[a + 2] + ez * f - z);
      if (away >= closest || Math.abs(from[a + 1] + (from[b + 1] - from[a + 1]) * f - y) > REACH) continue;
      closest = away;
      best = [0, 1, 2].map((k) => (to[a + k] - from[a + k]) * (1 - f) + (to[b + k] - from[b + k]) * f);
    }
    return best;
  };
  return { box, at, points };
}

const NONE = [0, 0, 0];
const INSIDE = [[1 / 3, 1 / 3, 1 / 3], [.5, .5, 0], [0, .5, .5], [.5, 0, .5]];

// The collision after the model's change, or null when none of it is there to move:
// { verts, flags, moved (triangles whose place changed), added (triangles made by splitting) }.
// `tolerance`: how far the collision may stay from the model's movement; it grows by itself when
// following so closely would take more than `maxAdded` triangles.
export function followModelChange(kcl, from, to, { tolerance = 10, maxAdded = 12000, maxTriangles = 0xFFFE } = {}) {
  const movement = modelMovement(from, to);
  if (!movement || !kcl?.flags?.length) return null;
  const budget = Math.min(maxAdded, Math.max(0, maxTriangles - kcl.flags.length));
  for (let allowed = tolerance; ; allowed *= 2) {
    const result = follow(kcl, movement, allowed, allowed > 5000 ? Infinity : budget);
    if (result !== false) return result;
  }
}

function follow(kcl, { box, at, points }, tolerance, budget) {
  const { verts, flags } = kcl;
  const spots = [], moves = []; // welded corners and how each one moves
  const cells = new Map();
  const corner = (x, y, z) => {
    const cx = Math.floor(x / WELD), cy = Math.floor(y / WELD), cz = Math.floor(z / WELD);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++)
      for (const id of cells.get(`${cx + i},${cy + j},${cz + k}`) || []) if (Math.hypot(spots[id][0] - x, spots[id][1] - y, spots[id][2] - z) <= WELD) return id;
    const id = spots.length, key = `${cx},${cy},${cz}`;
    spots.push([x, y, z]); moves.push(at(x, y, z) || NONE);
    cells.has(key) ? cells.get(key).push(id) : cells.set(key, [id]);
    return id;
  };
  let active = [];
  const untouched = [];
  for (let t = 0; t < flags.length; t++) {
    const v = t * 9;
    if (Math.max(verts[v], verts[v + 3], verts[v + 6]) < box[0] || Math.min(verts[v], verts[v + 3], verts[v + 6]) > box[2]
      || Math.max(verts[v + 2], verts[v + 5], verts[v + 8]) < box[1] || Math.min(verts[v + 2], verts[v + 5], verts[v + 8]) > box[3]) { untouched.push(t); continue; }
    active.push({ ids: [corner(verts[v], verts[v + 1], verts[v + 2]), corner(verts[v + 3], verts[v + 4], verts[v + 5]), corner(verts[v + 6], verts[v + 7], verts[v + 8])], source: t, fits: false, split: false });
  }
  const start = active.length;
  const edge = (a, b) => a < b ? `${a},${b}` : `${b},${a}`;
  const across = (a, b) => Math.hypot(spots[b][0] - spots[a][0], spots[b][2] - spots[a][2]);
  const off = (x, y, z, move, slack = 1) => { const want = at(x, y, z) || NONE; return Math.hypot(want[0] - move[0], want[1] - move[1], want[2] - move[2]) > tolerance * slack; };

  // The edge to split for this triangle to follow the model, or null when it already does.
  const tooStiff = ({ ids }) => {
    const [a, b, c] = ids.map((id) => spots[id]), [ma, mb, mc] = ids.map((id) => moves[id]);
    const bx = b[0] - a[0], bz = b[2] - a[2], cx = c[0] - a[0], cz = c[2] - a[2], area = bx * cz - bz * cx;
    const sides = [[0, 1], [1, 2], [2, 0]].map(([i, j]) => [across(ids[i], ids[j]), ids[i], ids[j]]).sort((p, q) => q[0] - p[0]);
    if (sides[0][0] < MIN_EDGE) return null;
    if (Math.abs(area) < sides[0][0] * 2) { // a wall: what is under its edges
      for (const [length, p, q] of sides) {
        if (length < WALL_EDGE) break;
        const steps = Math.min(64, Math.ceil(length / (WALL_EDGE / 4)));
        for (let s = 1; s < steps; s++) {
          const f = s / steps, mix = (u, v) => [0, 1, 2].map((k) => u[k] + (v[k] - u[k]) * f), [x, y, z] = mix(spots[p], spots[q]);
          if (off(x, y, z, mix(moves[p], moves[q]), WALL_SLACK)) return edge(p, q);
        }
      }
      return null;
    }
    // Its own middle and the middles of its sides first, where an edge of the model can cross it.
    for (const [u, v, w] of INSIDE) {
      const mix = (k) => u * a[k] + v * b[k] + w * c[k];
      if (off(mix(0), mix(1), mix(2), [0, 1, 2].map((k) => u * ma[k] + v * mb[k] + w * mc[k]))) return edge(sides[0][1], sides[0][2]);
    }
    for (const [x, z] of points.within(Math.min(a[0], b[0], c[0]), Math.min(a[2], b[2], c[2]), Math.max(a[0], b[0], c[0]), Math.max(a[2], b[2], c[2]))) {
      const px = x - a[0], pz = z - a[2], v = (px * cz - pz * cx) / area, w = (bx * pz - bz * px) / area, u = 1 - v - w;
      if (u < 0 || v < 0 || w < 0) continue;
      if (off(x, u * a[1] + v * b[1] + w * c[1], z, [0, 1, 2].map((k) => u * ma[k] + v * mb[k] + w * mc[k]))) return edge(sides[0][1], sides[0][2]);
    }
    return null;
  };

  const middles = new Map();
  for (let pass = 0; pass < 60; pass++) {
    const marked = new Set();
    for (const tri of active) {
      if (tri.fits) continue;
      const key = tooStiff(tri);
      if (key) marked.add(key); else tri.fits = true;
    }
    if (!marked.size) break;
    const middle = (a, b) => {
      const key = edge(a, b);
      if (!marked.has(key)) return -1;
      if (!middles.has(key)) middles.set(key, corner((spots[a][0] + spots[b][0]) / 2, (spots[a][1] + spots[b][1]) / 2, (spots[a][2] + spots[b][2]) / 2));
      return middles.get(key);
    };
    // Both triangles of an edge are split at the same place, so no gap opens between them.
    const next = [];
    for (const tri of active) {
      let [a, b, c] = tri.ids, ab = middle(a, b), bc = middle(b, c), ca = middle(c, a);
      const count = (ab >= 0) + (bc >= 0) + (ca >= 0);
      if (!count) { next.push(tri); continue; }
      // A sliver whose middle falls on its own third corner leaves triangles with no surface: dropped.
      const add = (p, q, s) => { if (p !== q && q !== s && s !== p) next.push({ ids: [p, q, s], source: tri.source, fits: false, split: true }); };
      if (count === 3) { add(a, ab, ca); add(ab, b, bc); add(ca, bc, c); add(ab, bc, ca); continue; }
      // Turned so that a-b is split, and with two splits c-a is the whole one.
      while (ab < 0 || (count === 2 && ca >= 0)) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab];
      if (count === 1) { add(a, ab, c); add(ab, b, c); } else { add(ab, b, bc); add(a, ab, bc); add(a, bc, c); }
    }
    active = next;
    if (active.length - start > budget) return false;
  }

  let moved = 0;
  const shifts = (tri) => tri.ids.some((id) => moves[id].some((v) => Math.abs(v) > 1e-3));
  for (const tri of active) if (shifts(tri)) moved++;
  if (!moved) return null;
  const total = untouched.length + active.length, outVerts = new Float32Array(total * 9), outFlags = new Uint16Array(total);
  let n = 0;
  const all = [...untouched.map((source) => ({ source })), ...active].sort((p, q) => p.source - q.source);
  for (const tri of all) {
    outFlags[n] = flags[tri.source];
    // What does not move keeps its exact numbers.
    if (!tri.ids || (!tri.split && !shifts(tri))) outVerts.set(verts.subarray(tri.source * 9, tri.source * 9 + 9), n * 9);
    else tri.ids.forEach((id, c) => { for (let k = 0; k < 3; k++) outVerts[n * 9 + c * 3 + k] = spots[id][k] + moves[id][k]; });
    n++;
  }
  return { verts: outVerts, flags: outFlags, moved, added: active.length - start };
}
