// Where two roads of the track generator run into each other: surfaces cut exactly along the edge of
// the other road, seen from above, so one never pokes through the other and no wall stands across it.

// The triangles of a road, looked up by place (X/Z).
const CELL = 1500;
const MIN_AREA = 30, MIN_WIDTH = .5; // smaller pieces are dropped: nothing to see or to drive on

const area = (poly) => {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; sum += (a[0] - poly[0][0]) * (b[2] - poly[0][2]) - (b[0] - poly[0][0]) * (a[2] - poly[0][2]); }
  return Math.abs(sum) / 2;
};
const worthKeeping = (poly) => {
  if (poly.length < 3) return false;
  const size = area(poly);
  let longest = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; longest = Math.max(longest, Math.hypot(a[0] - b[0], a[2] - b[2])); }
  return size > MIN_AREA && 2 * size / longest > MIN_WIDTH;
};
// The parts of a convex polygon on each side of the line a -> b (inside: the positive side). Every
// value of a corner (height, texture) is carried to the cut.
function split(poly, a, b) {
  const side = (p) => (b[0] - a[0]) * (p[2] - a[2]) - (b[2] - a[2]) * (p[0] - a[0]);
  const inside = [], outside = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], sp = side(p), sq = side(q);
    if (sp >= 0) inside.push(p);
    if (sp <= 0) outside.push(p);
    if ((sp > 0 && sq < 0) || (sp < 0 && sq > 0)) { const t = sp / (sp - sq), m = p.map((v, k) => v + (q[k] - v) * t); inside.push(m); outside.push(m); }
  }
  return { inside, outside };
}
const heightOn = ([a, b, c], x, z) => {
  const d = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
  const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / d, v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / d;
  return a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]);
};

function visit(points, run) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
  for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) for (let z = Math.floor(z0 / CELL); z <= Math.floor(z1 / CELL); z++) run(`${x},${z}`);
}

export class Footprint {
  constructor() { this.cells = new Map(); this.size = 0; this.keep = null; this.reach = null; }
  // A stretch of road: its left and right edge at one end, then at the other. `index`: its place
  // along the road, for `only`.
  addStretch(l0, r0, l1, r1, index = 0) { this.add(l0, r0, r1, index); this.add(l0, r1, l1, index); }
  // The same road with only the stretches whose index passes `keep`, or with a `reach` of its own
  // instead of the one asked for.
  view(keep, reach = null) { const part = new Footprint(); part.cells = this.cells; part.size = this.size; part.keep = keep; part.reach = reach; return part; }
  add(a, b, c, index = 0) {
    const turn = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
    if (Math.abs(turn) < 1e-3) return;
    const t = turn > 0 ? [a, b, c] : [a, c, b];
    t.index = index;
    this.size++;
    visit(t, (key) => { if (!this.cells.has(key)) this.cells.set(key, []); this.cells.get(key).push(t); });
  }
  near(points) {
    const found = new Set();
    if (this.size) visit(points, (key) => { for (const t of this.cells.get(key) || []) if (!this.keep || this.keep(t.index)) found.add(t); });
    return found;
  }

  // What is left of a convex polygon (corners [x, y, z, …]) outside this road, as convex polygons.
  // Only where the two are at the same height, within `reach`: a bridge does not cut the road under it.
  cut(poly, reach = 60) {
    reach = this.reach ?? reach;
    let pieces = [poly];
    for (const t of this.near(poly)) {
      const next = [];
      for (const piece of pieces) {
        let inside = piece;
        const outside = [];
        for (let e = 0; e < 3 && inside.length >= 3; e++) {
          const parts = split(inside, t[e], t[(e + 1) % 3]);
          inside = parts.inside;
          if (parts.outside.length >= 3) outside.push(parts.outside);
        }
        // Not touching, or above or below: left in one piece.
        if (!worthKeeping(inside)) { next.push(piece); continue; }
        const [x, y, z] = [0, 1, 2].map((k) => inside.reduce((sum, p) => sum + p[k], 0) / inside.length);
        if (Math.abs(heightOn(t, x, z) - y) > reach) { next.push(piece); continue; }
        next.push(...outside.filter(worthKeeping));
      }
      pieces = next;
      if (!pieces.length) break;
    }
    return pieces;
  }

  // The parts of a line from a to b on this road, within `reach` of its height, as
  // [from, to, road height at from, road height at to], from and to as fractions.
  covers(a, b, reach) {
    reach = this.reach ?? reach;
    const spans = [];
    for (const t of this.near([a, b])) {
      let from = 0, to = 1;
      for (let e = 0; e < 3 && from < to; e++) {
        const p = t[e], q = t[(e + 1) % 3];
        const side = (v) => (q[0] - p[0]) * (v[2] - p[2]) - (q[2] - p[2]) * (v[0] - p[0]);
        const sa = side(a), sb = side(b);
        if (sa < 0 && sb < 0) to = from;
        else if (sa < 0) from = Math.max(from, sa / (sa - sb));
        else if (sb < 0) to = Math.min(to, sa / (sa - sb));
      }
      if (to - from < 1e-6) continue;
      const m = (from + to) / 2, at = a.map((v, k) => v + (b[k] - v) * m);
      if (Math.abs(heightOn(t, at[0], at[2]) - at[1]) > reach) continue;
      const [yf, yt] = [from, to].map((f) => heightOn(t, a[0] + (b[0] - a[0]) * f, a[2] + (b[2] - a[2]) * f));
      spans.push([from, to, yf, yt]);
    }
    return spans;
  }
}

// The parts of the line a -> b (a wall's foot) that stay when every road in `roads` is open, as
// [from, to] fractions.
export function wallSpans(a, b, roads, reach) {
  const open = roads.flatMap((road) => road.covers(a, b, reach)).sort((p, q) => p[0] - q[0]);
  const length = Math.hypot(a[0] - b[0], a[2] - b[2]) || 1, spans = [];
  let at = 0;
  for (const [from, to] of open) {
    if ((from - at) * length > 1) spans.push([at, from]);
    at = Math.max(at, to);
  }
  if ((1 - at) * length > 1) spans.push([at, 1]);
  return spans;
}
