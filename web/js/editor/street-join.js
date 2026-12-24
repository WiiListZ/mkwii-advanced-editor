// Joining a road of the street creator to the track: its end A, or both ends, put on places of the
// track (or on the ends of roads added before), and the track's walls that would stand on it.
import { sampleSpline } from './trackgen.js';
import { applyMatrix, isStreet, streetMatrix } from './primitive-store.js';
import { isWallType, isDriveableType } from '../data/defs.js';

const yaw = (v) => Math.atan2(v[0], v[1]);
const unit = (v) => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };

// The two ends of an open road in its own space: where they are and the way into the road from them
// (X/Z, unit), measured over its first and last few hundred units.
export function roadEnds(points) {
  const { samples } = sampleSpline(points, 100, 32768, true);
  const n = samples.length;
  if (n < 2) throw new Error('A road needs at least 2 points.');
  const reach = Math.min(n - 1, 4), a = points[0], b = points[points.length - 1];
  const into = (from, to) => unit([samples[to][0] - samples[from][0], samples[to][2] - samples[from][2]]);
  return {
    a: { pos: [a.x, a.y || 0, a.z], into: into(0, reach) },
    b: { pos: [b.x, b.y || 0, b.z], into: into(n - 1, n - 1 - reach) },
  };
}

// The matrix that puts end A at `target`, the road going into `into` (X/Z, world) from there.
export function joinEndA(points, target, into) {
  const { a } = roadEnds(points), turn = yaw(into) - yaw(a.into);
  return streetMatrix(target, [Math.sin(turn), Math.cos(turn)], a.pos);
}

// The road reaching from `from` (end A) to `to` (end B): its points stretched or shortened in X/Z
// around A, as much as the straight line between its ends must change (its width stays), and its
// heights eased along it so that B meets `to`; and the matrix that puts it there.
export function fitBetween(points, from, to) {
  const a = points[0], b = points[points.length - 1];
  const local = [b.x - a.x, b.z - a.z], world = [to[0] - from[0], to[2] - from[2]];
  const span = Math.hypot(...local), reach = Math.hypot(...world);
  if (span < 1) throw new Error('The two ends of the road are at the same place: it cannot reach from one place to another.');
  if (reach < 1) throw new Error('The two places clicked are the same.');
  const stretch = reach / span;
  const moved = points.map((p) => ({ ...p, x: a.x + (p.x - a.x) * stretch, z: a.z + (p.z - a.z) * stretch }));
  // Distance along the points, to share the height difference out.
  const along = [0];
  for (let i = 1; i < moved.length; i++) along.push(along[i - 1] + Math.hypot(moved[i].x - moved[i - 1].x, moved[i].z - moved[i - 1].z));
  const total = along[along.length - 1] || 1, ya = a.y || 0;
  const missing = (to[1] - from[1]) - ((b.y || 0) - ya);
  const eased = moved.map((p, i) => ({ ...p, y: Math.round(((p.y || 0) + missing * along[i] / total) * 100) / 100 }));
  const turn = yaw(world) - yaw(local);
  return { points: eased, stretch, matrix: streetMatrix(from, [Math.sin(turn), Math.cos(turn)], [a.x, ya, a.z]) };
}

// The way out of the road at each open end of the roads already in the track (world).
export function streetEnds(primitives) {
  const ends = [];
  for (const entry of primitives || []) {
    const points = entry.spec?.points, m = entry.matrix;
    if (!isStreet(entry) || !m || !points || points.length < 2 || entry.spec.params?.open === false) continue;
    let local;
    try { local = roadEnds(points); } catch { continue; }
    for (const [end, info] of Object.entries(local)) {
      const x = -info.into[0], z = -info.into[1];
      ends.push({ id: entry.id, end, pos: applyMatrix(m, info.pos), out: unit([m[0] * x + m[2] * z, m[8] * x + m[10] * z]), width: entry.spec.params?.roadWidth || 0 });
    }
  }
  return ends;
}

// The end of a road nearest to `point`, if it is within `reach` across and 1500 up or down.
export function nearestEnd(ends, point, reach = 3000) {
  let best = null, distance = Infinity;
  for (const e of ends) {
    const d = Math.hypot(e.pos[0] - point[0], e.pos[2] - point[2]);
    if (d < distance && d <= Math.max(reach, e.width) && Math.abs(e.pos[1] - point[1]) < 1500) { best = e; distance = d; }
  }
  return best;
}

// The wall triangles of the collision (indices) that stand on the road: some part of them is over
// one of its drivable triangles (`floor`, world, nine numbers each), between `low` and `high` units
// above it, inside the road's outer edges by `margin` (the edges two of its triangles share are
// inside the road). `skip`: triangles not to count (other roads' own).
export function wallsOnRoad(kcl, floor, { skip = new Set(), low = 30, high = 1500, margin = 20 } = {}) {
  if (!kcl?.count || !floor.length) return [];
  const cell = 2000, grid = new Map(), key = (i, j) => `${i},${j}`;
  const prepared = floor.map((t) => {
    const ax = t[0], az = t[2], bx = t[3], bz = t[5], cx = t[6], cz = t[8];
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    return { t, ax, az, bx, bz, cx, cz, area, minX: Math.min(ax, bx, cx), maxX: Math.max(ax, bx, cx), minZ: Math.min(az, bz, cz), maxZ: Math.max(az, bz, cz), minY: Math.min(t[1], t[4], t[7]), maxY: Math.max(t[1], t[4], t[7]) };
  }).filter((f) => Math.abs(f.area) > 1);
  // Edges shared by two triangles, by their rounded ends.
  const corner = (x, z) => `${Math.round(x)},${Math.round(z)}`;
  const edgeKey = (x0, z0, x1, z1) => [corner(x0, z0), corner(x1, z1)].sort().join('|');
  const edges = new Map();
  for (const f of prepared) {
    f.keys = [edgeKey(f.bx, f.bz, f.cx, f.cz), edgeKey(f.cx, f.cz, f.ax, f.az), edgeKey(f.ax, f.az, f.bx, f.bz)];
    for (const k of f.keys) edges.set(k, (edges.get(k) || 0) + 1);
  }
  for (const f of prepared) f.inner = f.keys.map((k) => edges.get(k) > 1);
  prepared.forEach((f, k) => {
    for (let i = Math.floor(f.minX / cell); i <= Math.floor(f.maxX / cell); i++) for (let j = Math.floor(f.minZ / cell); j <= Math.floor(f.maxZ / cell); j++) {
      const id = key(i, j);
      if (!grid.has(id)) grid.set(id, []);
      grid.get(id).push(k);
    }
  });
  // Where (x, z) is over floor triangle f, inside its edges by margin: its height there, else null.
  const heightOver = (f, x, z) => {
    const s = Math.sign(f.area);
    const w0 = ((f.bx - x) * (f.cz - z) - (f.cx - x) * (f.bz - z)) * s, w1 = ((f.cx - x) * (f.az - z) - (f.ax - x) * (f.cz - z)) * s, w2 = ((f.ax - x) * (f.bz - z) - (f.bx - x) * (f.az - z)) * s;
    const edge = (x0, z0, x1, z1) => Math.hypot(x1 - x0, z1 - z0) || 1;
    const inside = (w, k, length) => w / length >= (f.inner[k] ? -0.01 : margin);
    if (!inside(w0, 0, edge(f.bx, f.bz, f.cx, f.cz)) || !inside(w1, 1, edge(f.cx, f.cz, f.ax, f.az)) || !inside(w2, 2, edge(f.ax, f.az, f.bx, f.bz))) return null;
    const total = Math.abs(f.area);
    return (w0 * f.t[1] + w1 * f.t[4] + w2 * f.t[7]) / total;
  };
  const found = [], v = kcl.verts;
  for (let t = 0; t < kcl.count; t++) {
    if (skip.has(t) || !isWallType(kcl.flags[t] & 0x1f)) continue;
    const o = t * 9, p = [[v[o], v[o + 1], v[o + 2]], [v[o + 3], v[o + 4], v[o + 5]], [v[o + 6], v[o + 7], v[o + 8]]];
    const minX = Math.min(p[0][0], p[1][0], p[2][0]), maxX = Math.max(p[0][0], p[1][0], p[2][0]);
    const minZ = Math.min(p[0][2], p[1][2], p[2][2]), maxZ = Math.max(p[0][2], p[1][2], p[2][2]);
    const minY = Math.min(p[0][1], p[1][1], p[2][1]), maxY = Math.max(p[0][1], p[1][1], p[2][1]);
    const near = new Set();
    for (let i = Math.floor(minX / cell); i <= Math.floor(maxX / cell); i++) for (let j = Math.floor(minZ / cell); j <= Math.floor(maxZ / cell); j++) for (const k of grid.get(key(i, j)) || []) near.add(k);
    const candidates = [...near].map((k) => prepared[k]).filter((f) => f.maxX >= minX && f.minX <= maxX && f.maxZ >= minZ && f.minZ <= maxZ && maxY > f.minY + low && minY < f.maxY + high);
    if (!candidates.length) continue;
    // Points over the whole triangle, at most 150 units apart.
    const size = Math.max(Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]), Math.hypot(p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]), Math.hypot(p[2][0] - p[1][0], p[2][1] - p[1][1], p[2][2] - p[1][2]));
    const steps = Math.min(200, Math.max(2, Math.ceil(size / 150)));
    let hit = false;
    for (let i = 0; i <= steps && !hit; i++) for (let j = 0; j <= steps - i && !hit; j++) {
      const u = i / steps, w = j / steps, r = 1 - u - w;
      const x = p[0][0] * r + p[1][0] * u + p[2][0] * w, y = p[0][1] * r + p[1][1] * u + p[2][1] * w, z = p[0][2] * r + p[1][2] * u + p[2][2] * w;
      for (const f of candidates) {
        const h = heightOver(f, x, z);
        if (h !== null && y > h + low && y < h + high) { hit = true; break; }
      }
    }
    if (hit) found.push(t);
  }
  return found;
}

// The drivable triangles of a road's collision (world), from its triangles and flags.
export const drivableTriangles = (tris, flags) => tris.filter((_, t) => isDriveableType(flags[t] & 0x1f));
