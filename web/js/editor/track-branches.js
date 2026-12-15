// Shortcuts of the track generator, and the scenery it can place beside the road.
//
// A shortcut leaves the road at one point and rejoins it further on. Routes and checkpoints split
// there into groups, the way the game's own branching tracks do it. The places where shortcuts
// leave or rejoin cut the main road into stretches; each stretch and each shortcut is a group,
// linked to every group that starts where it ends. So shortcuts can overlap, share an end, or
// follow one another:
//   A0 -> (main stretch | shortcut) -> A1 -> ... -> A0
// Lap and key checkpoints stay where every driver goes through.

import { Footprint } from './road-junctions.js';

const SHORTCUT_WIDTH = .8; // of the road's width

// Stretch of road between two points, leaving and arriving along the road's own direction.
function hermite(a, ta, b, tb, t) {
  const t2 = t * t, t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
  return [0, 1].map((k) => h00 * a[k] + h10 * ta[k] + h01 * b[k] + h11 * tb[k]);
}

// How steep a shortcut's ramps are: their steepest part, in the middle, is 1.5 times this, under
// the 0.4 karts can still climb.
const SHORTCUT_RAMP = .25;

// Ramp lengths up to (or down to) a chosen height from the two ends, or null when the shortcut is
// too short to reach it.
function shortcutRamps(startY, endY, top, length) {
  const rise = Math.abs(top - startY) / SHORTCUT_RAMP, fall = Math.abs(top - endY) / SHORTCUT_RAMP;
  return rise + fall <= length ? { rise, fall } : null;
}

// Height along a shortcut: from one end to the other, or up or down to `top` in between.
function shortcutHeight(startY, endY, top, ramps, distance, length) {
  const base = startY + (endY - startY) * (distance / (length || 1));
  if (top === null || !ramps) return base;
  const smooth = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
  if (distance < ramps.rise) return startY + (top - startY) * smooth(distance / (ramps.rise || 1));
  if (distance > length - ramps.fall) return endY + (top - endY) * smooth((length - distance) / (ramps.fall || 1));
  return top;
}

// The main road's surface at (x, z), from its stretch between frames k and k + 1 carried on
// sideways: its height there, and whether the point is on it (road and verges).
function surfaceFrom(frames, k, x, z) {
  const n = frames.length, f = frames[((k % n) + n) % n], g = frames[(((k + 1) % n) + n) % n];
  // Where the point lies between the two frames' cross lines, which is how the mesh is built.
  const past = (x - f.c[0]) * f.t[0] + (z - f.c[2]) * f.t[1], short = (g.c[0] - x) * g.t[0] + (g.c[2] - z) * g.t[1];
  const between = past >= -1e-6 && short >= -1e-6 && past + short > 1e-6;
  const t = between ? past / (past + short) : Math.abs(past) < Math.abs(short) ? 0 : 1;
  const mix = (a, b) => a + (b - a) * t;
  const lx = mix(f.left[0], g.left[0]), lz = mix(f.left[1], g.left[1]), l = Math.hypot(lx, lz) || 1;
  const across = ((x - mix(f.c[0], g.c[0])) * lx + (z - mix(f.c[2], g.c[2])) * lz) / l;
  const off = between ? 0 : Math.min(Math.abs(past), Math.abs(short));
  return {
    k: ((k % n) + n) % n, y: mix(f.c[1], g.c[1]) + across * mix(f.tilt || 0, g.tilt || 0), distance: Math.abs(across) + off * 4,
    on: between && across <= mix(f.hl + f.ol, g.hl + g.ol) && across >= -mix(f.hr + f.or, g.hr + g.or),
  };
}
// The closest of the stretches `reach` either side of k.
function surfaceNear(frames, k, reach, x, z) {
  let best = null;
  for (let d = -reach; d <= reach; d++) { const s = surfaceFrom(frames, k + d, x, z); if (!best || s.distance < best.distance) best = s; }
  return best;
}

// A curve from height a (leaving at slope ma) to b (arriving at mb) over `length`, or a straight
// ramp when the curve would be steeper than karts can climb.
function easedHeight(a, ma, b, mb, length) {
  const at = (d) => { const t = d / length, t2 = t * t, t3 = t2 * t; return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * ma * length + (3 * t2 - 2 * t3) * b + (t3 - t2) * mb * length; };
  let steepest = 0;
  for (let i = 0; i < 24; i++) steepest = Math.max(steepest, Math.abs(at(length * (i + 1) / 24) - at(length * i / 24)) / (length / 24));
  return steepest <= .38 ? at : (d) => a + (b - a) * d / length;
}

// A path (evenly spaced [x, z]) with the bends tighter than `radius` rounded out: their points are
// drawn towards the middle of their neighbours until the bend is wide enough. The ends stay.
function roundBends(points, radius, step) {
  const last = points.length - 1;
  if (last < 6) return points;
  const tight = new Set();
  for (let pass = 0; pass < 600; pass++) {
    const moved = [];
    for (let i = 1; i < last; i++) {
      const [a, b, c] = [points[i - 1], points[i], points[i + 1]], ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1];
      const turn = Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz));
      if (turn * radius > (Math.hypot(ux, uz) + Math.hypot(vx, vz)) / 2) tight.add(i);
      if (tight.has(i)) moved.push([i, (a[0] + c[0]) / 4 + b[0] / 2, (a[1] + c[1]) / 4 + b[1] / 2, turn]);
    }
    if (!tight.size) return points;
    let still = false;
    for (const [i, , , turn] of moved) if (turn * radius > step) still = true;
    if (!still) break;
    for (const [i, x, z] of moved) points[i] = [x, z];
    // Every so often spaced evenly again, as the points of a bend being rounded crowd together.
    if (pass % 10 === 9) { points = spaced(points, last); tight.clear(); }
  }
  return spaced(points, last);
}
// `count` + 1 points evenly spaced along a path.
function spaced(path, count) {
  const along = [0];
  for (let q = 1; q < path.length; q++) along.push(along[q - 1] + Math.hypot(path[q][0] - path[q - 1][0], path[q][1] - path[q - 1][1]));
  const total = along.at(-1), points = [];
  for (let q = 0, j = 1; q <= count; q++) {
    const d = total * q / count;
    while (j < path.length - 1 && along[j] < d) j++;
    const f = (d - along[j - 1]) / (along[j] - along[j - 1] || 1);
    points.push([path[j - 1][0] + (path[j][0] - path[j - 1][0]) * f, path[j - 1][1] + (path[j][1] - path[j - 1][1]) * f]);
  }
  return points;
}
// A shortcut with a height of its own, drawn over the main road, moved beside it: its ramps would
// otherwise take up part of the road everyone else drives on. From each end it turns off the
// asphalt and stays next to it until the path leaves the road by itself. The path as drawn where it
// does, or when there is no room beside the road.
function besideRoad(points, frames, i, j, half) {
  const n = frames.length, total = pathLength(points), last = points.length - 1, margin = 120;
  const smooth = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
  // Where a point lies across the main road, between the shortcut's two ends: on the side of the
  // closest stretch, by how much, and how far to its side the shortcut is clear of the asphalt.
  const across = ([x, z]) => {
    let best = null;
    for (let k = Math.max(0, i - 8); k < Math.min(n - 1, j + 8); k++) {
      const f = frames[k], g = frames[k + 1];
      const past = (x - f.c[0]) * f.t[0] + (z - f.c[2]) * f.t[1], short = (g.c[0] - x) * g.t[0] + (g.c[2] - z) * g.t[1];
      if (past < -1e-6 || short < -1e-6 || past + short < 1e-6) continue;
      const t = past / (past + short), mix = (a, b) => a + (b - a) * t;
      const lx = mix(f.left[0], g.left[0]), lz = mix(f.left[1], g.left[1]), l = Math.hypot(lx, lz) || 1, c = [mix(f.c[0], g.c[0]), mix(f.c[2], g.c[2])];
      const off = ((x - c[0]) * lx + (z - c[1]) * lz) / l;
      if (!best || Math.abs(off) < Math.abs(best.off)) best = { k, off, c, left: [lx / l, lz / l], clear: (side) => mix(side > 0 ? f.hl : f.hr, side > 0 ? g.hl : g.hr) + half + margin };
    }
    return best;
  };
  const found = points.map(across), away = (q) => { const s = found[q]; return !s || Math.abs(s.off) >= s.clear(Math.sign(s.off)); };
  const turn = Math.min(found[0].clear(1) * 1.8, total * .3);
  // The first place from each end where the path is off the road by itself.
  const at = (q) => total * q / last;
  let a = 0, z = last;
  while (a < last && !away(a)) a++;
  while (z > 0 && !away(z)) z--;
  if (a >= z) { a = last + 1; z = -1; }
  // On the side it leaves by, or where most of it is, or inside the bend.
  const sideOf = (q) => {
    if (q > 0 && q < last) return Math.sign(found[q]?.off || found[q - 1]?.off || found[q + 1]?.off || 1);
    const most = found.reduce((m, s) => s && Math.abs(s.off) > Math.abs(m) ? s.off : m, 0);
    if (Math.abs(most) > 200) return Math.sign(most);
    const f = frames[i], g = frames[Math.min(n - 1, i + Math.max(1, Math.round((j - i) / 3)))];
    return Math.sign((g.c[0] - f.c[0]) * f.left[0] + (g.c[2] - f.c[2]) * f.left[1]) || 1;
  };
  const build = (sides) => {
    const moved = points.map((p, q) => {
      const d = at(q), s = found[q];
      if (!s || (q >= a && q <= z)) return p;
      const end = q < a && (z < 0 ? d <= total / 2 : true) ? 0 : 1, side = sides[end];
      const off = Math.max(side * s.off, s.clear(side) * Math.min(smooth(d / turn), smooth((total - d) / turn))) * side;
      return [s.c[0] + s.left[0] * off, s.c[1] + s.left[1] * off];
    });
    // Not into another part of the main road.
    const blocked = moved.some((p, q) => p !== points[q] && frames.some((f, k) => Math.abs(k - found[q].k) > 24
      && Math.hypot(f.c[0] - p[0], f.c[2] - p[1]) < f.half + half && Math.hypot(f.c[0] - points[q][0], f.c[2] - points[q][1]) > Math.hypot(f.c[0] - p[0], f.c[2] - p[1])));
    return blocked ? null : moved;
  };
  const sides = [sideOf(a), sideOf(z)];
  return build(sides) || (z < 0 && build(sides.map((side) => -side))) || points;
}
const pathLength = (path) => path.reduce((sum, p, q) => q ? sum + Math.hypot(p[0] - path[q - 1][0], p[1] - path[q - 1][1]) : 0, 0);

// The frames of one shortcut: centre, direction, left normal and edges.
// As long as it lies on the main road where it leaves and rejoins it, the shortcut has the main
// road's own surface (its hills and its tilt across), so the two are one road; then it goes on to
// its own height: to the other end, or up or down to `top` in between. Where it crosses the main
// road on the way without a height of its own, it meets it at its level.
// Heights are kept at ACROSS + 1 places from the left edge to the right one (a frame's `profile`):
// where a shortcut leaves across a hill, the road under it is not flat from edge to edge.
const ACROSS = 6, MIDDLE = ACROSS / 2;
function shortcutFrames(mainFrames, i, j, via, step, fullHalf, top, clearance, earlier = []) {
  const start = mainFrames[i], end = mainFrames[j];
  const nodes = [[start.c[0], start.c[2]], ...via.map((p) => [p.x, p.z]), [end.c[0], end.c[2]]];
  const dense = [];
  for (let s = 0; s < nodes.length - 1; s++) {
    const a = nodes[s], b = nodes[s + 1], span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const before = s ? [(b[0] - nodes[s - 1][0]) / 2, (b[1] - nodes[s - 1][1]) / 2] : [start.t[0] * span, start.t[1] * span];
    const after = s + 2 < nodes.length ? [(nodes[s + 2][0] - a[0]) / 2, (nodes[s + 2][1] - a[1]) / 2] : [end.t[0] * span, end.t[1] * span];
    const count = Math.max(8, Math.ceil(span / 100));
    for (let q = 0; q < count; q++) dense.push(hermite(a, before, b, after, q / count));
  }
  dense.push(nodes.at(-1));
  // A bend tighter than the road is wide would fold the road over itself.
  const pieces = (path) => Math.max(4, Math.round(pathLength(path) / step)), round = (path) => roundBends(spaced(path, pieces(path)), fullHalf * 2, step);
  let rounded = round(dense);
  if (top !== null) rounded = round(besideRoad(rounded, mainFrames, i, j, fullHalf));
  const count = pieces(rounded), points = spaced(rounded, count), total = pathLength(points);
  const smooth = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
  const at = (b) => total * b / count;
  // Never wider than the main road where it starts and ends.
  const room = Math.min(4000, total / 2), limit = (f) => Math.min(fullHalf, Math.min(f.hl, f.hr) * .9);
  const sections = points.map((p, b) => {
    const a = points[Math.max(0, b - 1)], c = points[Math.min(count, b + 1)], length = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    const t = [(c[0] - a[0]) / length, (c[1] - a[1]) / length], left = [t[1], -t[0]];
    const half = Math.min(limit(start) + (fullHalf - limit(start)) * smooth(at(b) / room), limit(end) + (fullHalf - limit(end)) * smooth((total - at(b)) / room));
    return { p, t, left, half, places: Array.from({ length: ACROSS + 1 }, (_, u) => half * (1 - u / MIDDLE)).map((d) => [p[0] + left[0] * d, p[1] + left[1] * d]) };
  });
  // The surface of a shortcut built before at a place, when near the height `y`.
  const onShortcut = ([x, z], y, tolerance = step * .45) => {
    for (const branch of earlier) for (let k = 0; k + 1 < branch.length; k++) {
      if (Math.hypot(branch[k].c[0] - x, branch[k].c[2] - z) > fullHalf * 2 + step) continue;
      const s = surfaceFrom(branch, k, x, z);
      if (s.on && Math.abs(s.y - y) < tolerance) return s.y;
    }
    return null;
  };
  // Heights of the main road under a section (its places from left to right), found from stretch k; null once
  // no part of the section is on it.
  const under = (b, k) => {
    const middle = surfaceNear(mainFrames, k, 6, ...sections[b].places[MIDDLE]);
    const all = sections[b].places.map((q) => surfaceNear(mainFrames, middle.k, 6, ...q));
    return all.some((s) => s.on) ? { k: middle.k, heights: all.map((s, u) => s.on ? s.y : onShortcut(sections[b].places[u], s.y) ?? s.y) } : null;
  };
  // Off the main road, the surface of a shortcut built before that leaves or rejoins with this one,
  // while the two still lie on each other at about the same height.
  const beside = (b, last, tolerance = step * .3, among = earlier) => {
    for (const branch of among) {
      const all = sections[b].places.map(([x, z]) => {
        let best = null;
        for (let k = 0; k + 1 < branch.length; k++) {
          if (Math.hypot(branch[k].c[0] - x, branch[k].c[2] - z) > fullHalf * 4) continue;
          const s = surfaceFrom(branch, k, x, z);
          if (!best || s.distance < best.distance) best = s;
        }
        return best;
      });
      if (all.every(Boolean) && all.some((s) => s.on) && all.every((s, side) => Math.abs(s.y - last[side]) < tolerance)) return { branch, heights: all.map((s) => s.y) };
    }
    return null;
  };
  const follow = (from, direction, k, ends = false) => {
    const found = [];
    for (let b = from; b >= 0 && b <= count; b += direction) {
      const u = k === null ? null : under(b, k);
      if (u) { k = u.k; found.push(u.heights); continue; }
      k = null;
      const other = ends && found.length ? beside(b, found.at(-1)) : null;
      if (!other) break;
      found.push(other.heights);
    }
    return found;
  };
  // Whether a section is on the main road's verges only, clear of its asphalt.
  const onVerge = (b) => {
    let on = false;
    for (const [x, z] of sections[b].places) for (let k = 0; k < mainFrames.length; k++) {
      const f = mainFrames[k];
      if (Math.hypot(f.c[0] - x, f.c[2] - z) > step * 2 + f.half + Math.max(f.ol, f.or)) continue;
      const s = surfaceFrom(mainFrames, k, x, z);
      if (s.on && s.distance <= f.half + 50) return false;
      on ||= s.on;
    }
    return on;
  };
  // With a height of its own, the ramps start as soon as the shortcut is clear of the asphalt.
  const onAsphalt = (b) => sections[b].places.some(([x, z]) => mainFrames.some((f, k) => {
    if (Math.hypot(f.c[0] - x, f.c[2] - z) > step * 2 + f.half) return false;
    const s = surfaceFrom(mainFrames, k, x, z);
    return s.on && s.distance <= f.half;
  }));
  const untilClear = (list, place) => { if (top === null) return list; const q = list.findIndex((_, k) => k > 0 && !onAsphalt(place(k))); return q < 0 ? list : list.slice(0, q + 1); };
  const flat = (y) => new Array(ACROSS + 1).fill(y);
  const leaving = untilClear(follow(0, 1, i, true), (k) => k), arriving = untilClear(follow(count, -1, j, true), (k) => count - k);
  const surface = new Array(count + 1).fill(null);
  if (leaving.length > count && top === null) leaving.forEach((h, b) => { surface[b] = h; });
  else {
    // With little room in between, the road is left earlier, so its ramps stay climbable.
    const last = (list, share) => Math.max(0, Math.round((list.length - 1) * share));
    let a = 0, z = count;
    // Too short for its height beside the road: as high (or as low) as it gets there, rather than
    // ramps on the road. Not when it crosses the road, which it has to clear.
    if (top !== null) {
      const first = leaving.length - 1, last = count - arriving.length + 1, ya = leaving.at(-1)?.[MIDDLE], yz = arriving.at(-1)?.[MIDDLE];
      const climb = (at(last) - at(first)) * SHORTCUT_RAMP, up = top > (ya + yz) / 2, reach = (ya + yz + (up ? climb : -climb)) / 2;
      let crosses = false;
      for (let b = first + 1; b < last && !crosses; b++) crosses = onAsphalt(b);
      if (last - first > 4 && !crosses && shortcutRamps(start.c[1], end.c[1], top, total) && !shortcutRamps(ya, yz, top, at(last) - at(first)) && climb > Math.abs(yz - ya)) top = up ? Math.floor(reach) : Math.ceil(reach);
    }
    for (let q = 20; q >= 0; q--) {
      const share = q / 20;
      a = last(leaving, share); z = count - last(arriving, share);
      const span = at(z) - at(a), ya = leaving[a]?.[MIDDLE] ?? start.c[1], yz = arriving[count - z]?.[MIDDLE] ?? end.c[1];
      if (z - a < 2) continue;
      if (top === null ? Math.abs(yz - ya) <= span * .25 : shortcutRamps(ya, yz, top, span)) break;
    }
    if (z <= a) { a = 0; z = count; }
    for (let b = 0; b <= a; b++) surface[b] = leaving[b] || flat(start.c[1]);
    for (let b = z; b <= count; b++) surface[b] = arriving[count - b] || flat(end.c[1]);
    if (top === null) {
      // Crossing the main road on the way: at its level, if the ramps to it can be climbed.
      const ya = surface[a][MIDDLE], yz = surface[z][MIDDLE], n = mainFrames.length;
      let anchor = a;
      for (let b = a + 1; b < z; b++) {
        const base = ya + (yz - ya) * (at(b) - at(a)) / (at(z) - at(a) || 1), [x, zz] = sections[b].places[MIDDLE];
        let best = null;
        for (let k = 0; k < n; k++) {
          const f = mainFrames[k];
          if (Math.hypot(f.c[0] - x, f.c[2] - zz) > step * 2 + f.half + Math.max(f.ol, f.or)) continue;
          const s = surfaceFrom(mainFrames, k, x, zz);
          if (s.on && Math.abs(s.y - base) < clearance && (!best || Math.abs(s.y - base) < Math.abs(best.y - base))) best = s;
        }
        // Or a shortcut built before.
        const other = best ? null : beside(b, flat(base), clearance);
        if (!best && !other) continue;
        // The whole stretch on it, from its first section to its last.
        const along = (direction) => {
          if (best) return follow(b, direction, best.k);
          const found = [other.heights];
          for (let q = b + direction; q >= 0 && q <= count; q += direction) { const next = beside(q, found.at(-1), step * .45, [other.branch]); if (!next) break; found.push(next.heights); }
          return found;
        };
        const back = along(-1), ahead = along(1);
        const found = [...back.reverse(), ...ahead.slice(1)], first = b - back.length + 1, final = first + found.length - 1;
        // The part of it with room for ramps karts can climb on each side.
        const climbable = (p, q, yp, yq) => q > p && Math.abs(yq - yp) <= (at(q) - at(p)) * .3;
        let p = Math.max(first, anchor + 1), q = Math.min(final, z - 1);
        if (p > q) continue;
        // First by starting the ramp earlier, on the main road's verges, then by meeting it later.
        const before = surface.slice(), wasAnchor = anchor, wasEnd = z;
        while (anchor > 0 && surface[anchor - 1] && onVerge(anchor) && !climbable(anchor, p, surface[anchor][MIDDLE], found[p - first][MIDDLE])) surface[anchor--] = null;
        while (z < count && surface[z + 1] && onVerge(z) && !climbable(q, z, found[q - first][MIDDLE], surface[z][MIDDLE])) surface[z++] = null;
        while (p <= q && !climbable(anchor, p, surface[anchor][MIDDLE], found[p - first][MIDDLE])) p++;
        while (q >= p && !climbable(q, z, found[q - first][MIDDLE], surface[z][MIDDLE])) q--;
        if (p > q) { before.forEach((heights, k) => { surface[k] = heights; }); anchor = wasAnchor; z = wasEnd; } else {
          for (let k = p; k <= q; k++) surface[k] = found[k - first];
          anchor = q;
        }
        b = Math.max(b, final);
      }
    }
  }
  // Between two places on the main road: its own height, level across after a short while.
  let reaches = true;
  const heights = surface.slice();
  const slopeAt = (b, side) => { const q = surface[b + side] ? b + side : surface[b - side] ? b - side : b; return q === b ? 0 : (surface[q][MIDDLE] - surface[b][MIDDLE]) / (at(q) - at(b)); };
  for (let b = 0; b < count; b++) {
    if (surface[b + 1]) continue;
    let z = b + 1;
    while (!surface[z]) z++;
    const length = at(z) - at(b), from = surface[b], to = surface[z], level = Math.min(2500, length / 2);
    let height;
    if (top === null) height = easedHeight(from[MIDDLE], slopeAt(b, -1), to[MIDDLE], slopeAt(z, 1), length);
    else {
      const ramps = shortcutRamps(from[MIDDLE], to[MIDDLE], top, length);
      if (!ramps) reaches = false;
      height = (d) => shortcutHeight(from[MIDDLE], to[MIDDLE], top, ramps, d, length);
    }
    for (let q = b + 1; q < z; q++) {
      const d = at(q) - at(b), y = height(d), wa = 1 - smooth(d / level), wz = 1 - smooth((length - d) / level);
      heights[q] = from.map((_, side) => y + (from[side] - from[MIDDLE]) * wa + (to[side] - to[MIDDLE]) * wz);
      // Almost at the height of a shortcut built before: on its surface there, a slope instead of an edge.
      heights[q] = heights[q].map((h, u) => onShortcut(sections[q].places[u], h, step * .3) ?? h);
    }
    b = z - 1;
  }
  // How far each section is above the main road, or a shortcut built before (below: negative), at its lowest and highest, or
  // null when off it; then how each stretch lies on it: one with it ('level'), on a ramp that starts on it going
  // 'up' or 'down', or clear of it (null), being off it or far enough above or below.
  const gaps = sections.map(({ places }, b) => {
    if (surface[b]) return { low: 0, high: 0 };
    let low = null, high = null;
    places.forEach(([x, z], side) => {
      let gap = null;
      for (const road of [mainFrames, ...earlier]) for (let k = 0; k < road.length - (road === mainFrames ? 0 : 1); k++) {
        const f = road[k];
        if (Math.hypot(f.c[0] - x, f.c[2] - z) > step * 2 + f.half + Math.max(f.ol, f.or)) continue;
        const s = surfaceFrom(road, k, x, z), d = heights[b][side] - s.y;
        if (s.on && (gap === null || Math.abs(d) < Math.abs(gap))) gap = d;
      }
      if (gap !== null) { low = low === null ? gap : Math.min(low, gap); high = high === null ? gap : Math.max(high, gap); }
    });
    return low === null ? null : { low, high };
  });
  const meets = new Array(count + 1).fill(null);
  for (let b = 0; b < count; b++) if (surface[b] && surface[b + 1]) meets[b] = 'level';
  // Each ramp from where it leaves the road's surface (section b), stretch by stretch.
  const ramp = (b, direction) => {
    for (let q = b + direction; q >= 0 && q <= count && !surface[q]; q += direction) {
      const stretch = Math.min(q, q - direction), was = gaps[q - direction];
      if (meets[stretch]) break;
      // The stretch that leaves the road is still partly on it.
      if (gaps[q] === null) { meets[stretch] = Math.min(was.low, heights[q][MIDDLE] - heights[q - direction][MIDDLE]) < -2 ? 'down' : 'up'; break; }
      // Below it on one side is enough: the road and its verges would cover that side.
      meets[stretch] = Math.min(gaps[q].low, gaps[q - direction].low) < -2 ? 'down' : 'up';
      if (gaps[q].low > clearance || gaps[q].high < -clearance) break;
    }
  };
  for (let b = 0; b <= count; b++) if (surface[b]) { ramp(b, 1); ramp(b, -1); }
  return {
    length: total, reaches, top,
    frames: sections.map(({ p, t, left, half, places }, b) => {
      const profile = heights[b], yl = profile[0], yr = profile[ACROSS];
      const L = [places[0][0], yl, places[0][1]], R = [places[ACROSS][0], yr, places[ACROSS][1]];
      return { c: [p[0], profile[MIDDLE], p[1]], t, left, half, hl: half, hr: half, ol: 0, or: 0, tilt: (yl - yr) / (2 * half), L, R, LO: L, RO: R, profile, meets: meets[b] };
    }),
  };
}

// A frame's section at `u` across, from its left edge (0) to its right one (1).
export function frameAcross(frame, u) {
  const p = [0, 1, 2].map((k) => frame.L[k] + (frame.R[k] - frame.L[k]) * u);
  if (frame.profile) { const at = Math.min(ACROSS - 1, Math.floor(u * ACROSS + 1e-6)); p[1] = frame.profile[at] + (frame.profile[at + 1] - frame.profile[at]) * (u * ACROSS - at); }
  return p;
}
// How many strips across the stretch between two frames of a shortcut needs: one when both are
// straight from edge to edge.
export function stretchStrips(f, g) {
  return [f, g].some(({ profile }) => profile.some((y, u) => Math.abs(y - profile[0] - (profile[ACROSS] - profile[0]) * u / ACROSS) > 2)) ? ACROSS : 1;
}

// How close (in road samples) two ways meeting count as one place, and how far a shortcut's ends
// must stay from the start line.
export const shortcutNear = (params) => Math.max(2, Math.round(params.roadWidth / params.step));

// Whether the start line is where a shortcut cannot leave it: skipped by one, or with one's end
// too close to it. n: road samples around the lap.
export function startBlocksShortcut(shortcut, n, params) {
  const span = shortcutSpan(shortcut), near = shortcutNear(params);
  return span.crossesStart || Math.round(span.from * n) < near || Math.round(span.to * n) > n - near;
}

// The stretch of the main road a shortcut skips: the shorter way round between its two ends, in
// whichever order they were clicked. `crossesStart` when that stretch holds the start line.
export function shortcutSpan(shortcut) {
  const low = Math.min(shortcut.from, shortcut.to), high = Math.max(shortcut.from, shortcut.to);
  return high - low <= .5 ? { from: low, to: high, crossesStart: false } : { from: high, to: low, crossesStart: true };
}

// How much the surfaces of shortcuts lying on each other differ: edges too small to pass under, and
// too big to drive over.
function mismatch(shortcuts) {
  let sum = 0;
  shortcuts.forEach(({ frames }, a) => shortcuts.forEach(({ frames: other }, b) => {
    if (a === b) return;
    for (const f of frames) for (let u = 0; u <= ACROSS; u++) {
      const [x, y, z] = frameAcross(f, u / ACROSS);
      for (let k = 0; k + 1 < other.length; k++) {
        if (Math.hypot(other[k].c[0] - x, other[k].c[2] - z) > other[k].half * 1.5 + 600) continue;
        const s = surfaceFrom(other, k, x, z), gap = s.on ? Math.abs(s.y - y) : 0;
        if (gap > 15 && gap < 500) sum += Math.min(gap, 200);
      }
    }
  }));
  return sum;
}

// Shortcuts from their settings: { from, to, via, height } with from and to as fractions of the lap
// and height, if set, as the road points' Height (above the track's baseline, `params.heightOffset`
// in the world). Those that cannot work are left out, and said why, by their number (S1 is the
// first in `params.shortcuts`). `crossesStart` tells that one skips the start line.
export function buildShortcuts(frames, params) {
  const n = frames.length, problems = [], chosen = [];
  let crossesStart = false;
  const list = (params.shortcuts || []).map((shortcut, index) => ({ shortcut, name: `S${index + 1}` }))
    .filter(({ shortcut }) => Number.isFinite(shortcut?.from) && Number.isFinite(shortcut?.to));
  const valid = [];
  for (const entry of list) {
    const span = shortcutSpan(entry.shortcut);
    // A lap counts only across the start line, so every driver must cross it.
    if (span.crossesStart) { crossesStart = true; problems.push(`${entry.name} skips the start line, and was left out: a lap only counts when it is crossed. Move the start out of the shortcut, or the shortcut away from the start.`); continue; }
    valid.push({ ...entry, span });
  }
  // Ends this close (in samples) are one place where several ways meet: the road between them
  // would hold nothing, and the game needs at least a checkpoint on every stretch.
  const near = shortcutNear(params);
  const places = [];
  const placeOf = (index) => {
    const found = places.find((p) => Math.abs(p - index) <= near);
    if (found !== undefined) return found;
    places.push(index);
    return index;
  };
  // The game links at most 6 groups after or before one.
  const leaving = new Map(), joining = new Map(), builders = [];
  const ways = (map, place) => map.get(place) || 0;
  valid.sort((a, b) => a.span.from - b.span.from);
  for (const { shortcut, name, span } of valid) {
    const reversed = shortcut.from > shortcut.to;
    const rawI = Math.round(span.from * n), rawJ = Math.round(span.to * n);
    // Every driver crosses the start line on the main road, with a stretch of it on each side.
    if (rawI < near || rawJ > n - near) { problems.push(`${name} leaves or rejoins the road too close to the start line, and was left out. Keep its ends a little further from the start.`); continue; }
    const i = placeOf(rawI), j = placeOf(rawJ);
    if (j - i < near) { problems.push(`${name} leaves and rejoins the road at almost the same place, and was left out. Make its ends further apart.`); continue; }
    if (ways(leaving, i) >= 5 || ways(joining, j) >= 5) { problems.push(`${name} was left out: the game allows at most 6 ways out of or into one place, and other shortcuts already use them there.`); continue; }
    const via = (shortcut.via || []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.z));
    const half = params.roadWidth * SHORTCUT_WIDTH / 2;
    const top = Number.isFinite(shortcut.height) ? shortcut.height + (params.heightOffset || 0) : null;
    const build = (others) => shortcutFrames(frames, i, j, reversed ? [...via].reverse() : via, params.step, half, top, (params.wallHeight || 0) + 800, others.map((other) => other.frames));
    const built = build(chosen);
    if (!built.reaches) { problems.push(`${name} is too short to reach height ${Math.round(shortcut.height)} with ramps karts can climb, and was left out. Lower its height or make it longer.`); continue; }
    // Without a height of its own, the two ends alone decide how steep it is.
    if (top === null && Math.abs(frames[j].c[1] - frames[i].c[1]) > built.length * .4) { problems.push(`${name} is too steep for its length, and was left out.`); continue; }
    chosen.push({ i, j, name, ...built }); builders.push({ build, asked: top });
    leaving.set(i, ways(leaving, i) + 1); joining.set(j, ways(joining, j) + 1);
  }
  // Each was fitted to the ones before it only. Where two meet on a hill and do not quite match, each
  // is fitted again to all the others, in turn, so both give way; the best fit is kept.
  if (chosen.length > 1) {
    let least = mismatch(chosen), best = chosen.slice(), now = chosen.slice();
    for (let round = 0; round < 6 && least > 0; round++) {
      for (let q = 0; q < now.length; q++) {
        const k = round % 2 ? q : now.length - 1 - q, again = builders[k].build(now.filter((_, other) => other !== k));
        if (!again.reaches) continue;
        now[k] = { ...now[k], ...again };
        const left = mismatch(now);
        if (left < least) { least = left; best = now.slice(); }
      }
    }
    chosen.splice(0, chosen.length, ...best);
  }
  const notes = chosen.flatMap(({ name, top }, k) => top === builders[k].asked ? []
    : [`${name} reaches height ${Math.round(top - (params.heightOffset || 0))} instead of ${Math.round(builders[k].asked - (params.heightOffset || 0))}: there is no room for longer ramps beside the road. Make it longer, or bend it away from the road.`]);
  return { shortcuts: chosen, problems, notes, crossesStart };
}

// Where the main road and its shortcuts meet. `asphalt` and `deck` (with its verges) are the main
// road's, `branches` the road of each shortcut: what each of them cuts out of the others, and where
// their walls stay open. A wall ends exactly where its foot meets the edge of the other road, which
// is where that road's own wall begins: the corner is closed, and nothing stands across a road.
// `up` and `down` are the ramps that start on the main road: over the first the road goes on, hidden
// under the ramp; the second open it, as a cutting the shortcut goes down into.
export function roadJunctions(frames, shortcuts, clearance = 1500) {
  const asphalt = new Footprint(), deck = new Footprint(), roads = new Footprint(), up = new Footprint(), down = new Footprint();
  // A cutting opens everything above it, down to where the shortcut passes under the road.
  const reach = clearance * 1.5 + 400;
  const branches = shortcuts.map(({ frames: branch }) => {
    const own = new Footprint();
    for (let i = 0; i + 1 < branch.length; i++) for (const road of [own, roads, ...(branch[i].meets === 'up' ? [up] : branch[i].meets === 'down' ? [down] : [])]) {
      const f = branch[i], g = branch[i + 1], strips = stretchStrips(f, g);
      for (let s = 0; s < strips; s++) road.addStretch(frameAcross(f, s / strips), frameAcross(f, (s + 1) / strips), frameAcross(g, s / strips), frameAcross(g, (s + 1) / strips), i);
    }
    return own;
  });
  if (shortcuts.length) frames.forEach((f, i) => {
    const g = frames[(i + 1) % frames.length];
    asphalt.addStretch(f.L, f.R, g.L, g.R); deck.addStretch(f.LO, f.RO, g.LO, g.RO);
  });
  // The ramps of each shortcut, which go over (or open) the other shortcuts too.
  const ramps = shortcuts.map(({ frames: branch }, k) => [branches[k].view((i) => branch[i].meets === 'up'), branches[k].view((i) => branch[i].meets === 'down', reach)]);
  return { asphalt, deck, roads, branches, up, down: down.view(null, reach), over: [deck, ...branches].map((road) => road.view(null, reach)), ramps };
}

// The groups of one kind of point (checkpoints, enemy or item route): a stretch of the main road
// between two places where shortcuts leave or rejoin, then the shortcuts leaving where it begins,
// and so on round the lap. Group 0 is the stretch from the start line. Each group goes on to every
// group starting where it ends, the main road first. `fill(index)` makes a point at a sample of the
// main road, for a stretch too short to hold one of its own: a group cannot be empty.
export function linkSections(makeGroup, items, indexOf, shortcuts, branchItems, fill = null) {
  const n = Infinity;
  const places = [...new Set([0, ...shortcuts.flatMap((s) => [s.i, s.j])])].sort((a, b) => a - b);
  const groups = [], startsAt = new Map(), endsAt = new Map();
  const add = (map, place, group) => { if (!map.has(place)) map.set(place, []); map.get(place).push(group); };
  const push = (points, from, to) => {
    const group = makeGroup(points);
    groups.push(group);
    add(startsAt, from, groups.length - 1); add(endsAt, to, groups.length - 1);
    return group;
  };
  places.forEach((low, k) => {
    const high = k + 1 < places.length ? places[k + 1] : n;
    let points = items.filter((item) => indexOf(item) >= low && indexOf(item) < high);
    if (!points.length && fill) points = [fill(low)];
    // The last stretch ends at the start line, where group 0 begins.
    push(points, low, high === n ? 0 : high);
    shortcuts.forEach((shortcut, s) => { if (shortcut.i === low) push(branchItems(s), shortcut.i, shortcut.j); });
  });
  groups.forEach((group, g) => {
    const end = [...endsAt].find(([, list]) => list.includes(g))[0];
    const start = [...startsAt].find(([, list]) => list.includes(g))[0];
    group.next = [...(startsAt.get(end) || [])];
    group.prev = [...(endsAt.get(start) || [])];
  });
  return groups;
}

// ---- Scenery -----------------------------------------------------------------------------------
// Objects of the game that stand still and have no collision, by track style, with a track that
// holds their model. Checked against the game's ObjFlow.bin and those tracks' files.
export const SCENERY = {
  circuit: [{ id: 0x12F, file: 'castletree1', track: 'castle_course.szs' }, { id: 0x132, file: 'castleflower1', track: 'castle_course.szs' }],
  rally: [{ id: 0x135, file: 'donkytree1GC', track: 'old_donkey_gc.szs' }, { id: 0x136, file: 'donkytree2GC', track: 'old_donkey_gc.szs' }],
  desert: [{ id: 0x145, file: 'PalmTree', track: 'shopping_course.szs' }],
  snow: [{ id: 0x163, file: 'TownTreeDS', track: 'old_town_ds.szs' }],
  castle: [{ id: 0x150, file: 'gardentreeDS', track: 'old_garden_ds.szs' }, { id: 0x154, file: 'FlagB1', track: 'truck_course.szs' }],
};
const SCENERY_SPACING = { light: 5000, dense: 2500 };
const SCENERY_LIMIT = 80; // objects cost the game memory and time

// Positions beside the road, clear of every part of it, on the ground the generator lays out.
export function placeScenery(frames, params, groundY) {
  const spacing = SCENERY_SPACING[params.scenery];
  const kinds = SCENERY[params.style] || SCENERY.circuit;
  if (!spacing || !kinds.length) return [];
  const placed = [];
  let seed = 1234567;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  let distance = 0;
  for (let i = 0; i < frames.length && placed.length < SCENERY_LIMIT; i++) {
    const f = frames[i], g = frames[(i + 1) % frames.length];
    distance += Math.hypot(g.c[0] - f.c[0], g.c[2] - f.c[2]);
    if (distance < spacing) continue;
    distance = 0;
    const side = placed.length % 2 ? 1 : -1, reach = (side > 0 ? f.hl + f.ol : f.hr + f.or) + 1500 + random() * 4000;
    const x = f.c[0] + f.left[0] * side * reach, z = f.c[2] + f.left[1] * side * reach;
    // Not on a stretch of road the other side of a bend brings close.
    if (frames.some((other) => Math.hypot(other.c[0] - x, other.c[2] - z) < other.half + Math.max(other.ol, other.or) + 900)) continue;
    const kind = kinds[placed.length % kinds.length];
    placed.push({ kind, pos: [x, groundY, z], yaw: Math.round(random() * 360) });
  }
  return placed;
}
