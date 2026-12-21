import { DEFAULT_SLOPE, roadFrames, sampleSpline, trackSamples } from './trackgen.js';
import { uncoveredStartGrid } from './start-grid.js';
import { startBlocksShortcut } from './track-branches.js';

// Rounds the curves of a layout already drawn, in plan only: heights, widths and curve radii stay
// on their points. Taubin's two steps do not shrink the track as it smooths. Level 1 to 10.
// An open road (open) keeps its two ends where they are.
export function smoothLayout(points, level = 5, open = false) {
  const n = points.length;
  if (n < (open ? 3 : 4)) return points;
  const amount = Math.max(1, Math.min(10, level)) / 10, cycles = Math.round(1 + 40 * amount * amount);
  const grow = .6, shrink = 1 / (.01 - 1 / grow);
  let xs = points.map((p) => p.x), zs = points.map((p) => p.z);
  for (let pass = 0; pass < cycles * 2; pass++) {
    const weight = pass % 2 ? shrink : grow;
    const step = (v) => v.map((value, i) => open && (i === 0 || i === n - 1) ? value : value + ((v[(i + n - 1) % n] + v[(i + 1) % n]) / 2 - value) * weight);
    xs = step(xs); zs = step(zs);
  }
  return points.map((p, i) => ({ ...p, x: xs[i], z: zs[i] }));
}

// The layout turned about its middle by `degrees` (clockwise seen from above, as on the map).
export function rotateLayout(points, degrees) {
  const { cx, cz } = layoutBounds(points), a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return points.map((p) => ({ ...p, x: Math.round(cx + (p.x - cx) * c - (p.z - cz) * s), z: Math.round(cz + (p.x - cx) * s + (p.z - cz) * c) }));
}

// The layout seen in a mirror (left and right swapped): its bends turn the other way and its tilts
// across with them; it is still driven from the same start.
export function mirrorLayout(points) {
  const { cx } = layoutBounds(points);
  return points.map((p) => ({ ...p, x: Math.round(2 * cx - p.x), ...(p.bank ? { bank: -p.bank } : {}) }));
}

// A point added halfway along every stretch, on the curve as it is drawn: finer control without
// changing the shape. Its height, width, slope and tilt are those of the road there.
export function subdivideLayout(points, open = false) {
  const n = points.length, curve = sampleSpline(points, 100, undefined, open);
  if (!curve.samples.length) return points;
  const at = (parameter) => {
    let best = 0;
    curve.parameters.forEach((p, i) => { if (Math.abs(p - parameter) < Math.abs(curve.parameters[best] - parameter)) best = i; });
    return curve.samples[best];
  };
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(points[i]);
    if (open && i === n - 1) break;
    const a = points[i], b = points[(i + 1) % n], s = at(i + .5);
    const mean = (key, usual) => Number.isFinite(a[key]) || Number.isFinite(b[key]) ? { [key]: Math.round(((a[key] ?? usual) + (b[key] ?? usual)) / 2) } : {};
    out.push({ x: Math.round(s[0]), y: Math.round(s[1]), z: Math.round(s[2]), w: Math.round(s[3] * 100) / 100, ...mean('slope', DEFAULT_SLOPE), ...mean('bank', 0) });
  }
  return out;
}

export function layoutBounds(points) {
  if (!points.length) return { cx: 0, cz: 0, width: 0, depth: 0 };
  const xs = points.map((p) => p.x), zs = points.map((p) => p.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  return { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, width: maxX - minX, depth: maxZ - minZ };
}

// Resize the plan in world units. Road widths, point heights and placements
// along the lap remain independent of the overall map dimensions.
export function resizeLayout(points, width, depth) {
  const bounds = layoutBounds(points);
  if (![width, depth].every((n) => Number.isFinite(n) && n > 0) || bounds.width <= 0 || bounds.depth <= 0)
    throw new Error('The layout needs a positive width and depth');
  return points.map((p) => ({ ...p,
    x: bounds.cx + (p.x - bounds.cx) * width / bounds.width,
    z: bounds.cz + (p.z - bounds.cz) * depth / bounds.depth,
  }));
}

// Hit the curve the person actually sees, including the closing segment.
// A chord between control points can be far away or belong to another bend.
// On an open road (open) there is no segment from its end back to its beginning.
export function nearestLayoutSegment(points, x, z, open = false) {
  const curve = sampleSpline(points, 200, undefined, open), count = curve.samples.length;
  if (!count) return null;
  let best = null;
  for (let i = 0; i < (open ? count - 1 : count); i++) {
    const j = (i + 1) % count, a = curve.samples[i], b = curve.samples[j];
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz || 1)));
    const px = a[0] + dx * t, pz = a[2] + dz * t, distance = Math.hypot(px - x, pz - z);
    if (best && best.distance <= distance) continue;
    const parameter = curve.parameters[i] * (1 - t) + (j ? curve.parameters[j] : points.length) * t;
    const segment = Math.min(points.length - 1, Math.floor(parameter));
    best = { segment, fraction: parameter - segment, distance, at: [px, pz], height: a[1] + (b[1] - a[1]) * t, width: a[3] + (b[3] - a[3]) * t };
  }
  return best;
}

// Move the lap origin explicitly, retaining manually placed boxes/panels.
export function startLayoutAt(points, params, index) {
  if (!Number.isInteger(index) || index < 0 || index >= points.length) throw new Error('Invalid start point');
  const curve = sampleSpline(points, params.step || 400);
  let fraction = 0;
  if (index) {
    const at = curve.parameters.findIndex((t) => t >= index);
    const i = at < 0 ? curve.parameters.length : at;
    const before = curve.parameters[i - 1], after = i === curve.parameters.length ? points.length : curve.parameters[i];
    fraction = (i - 1 + (index - before) / (after - before)) / curve.samples.length;
  }
  const shift = (t) => ((t - fraction) % 1 + 1) % 1;
  return {
    points: [...points.slice(index), ...points.slice(0, index)].map((p) => ({ ...p })),
    params: { ...params,
      ...(params.boostPositions ? { boostPositions: params.boostPositions.map(shift) } : {}),
      ...(params.itemBoxPositions ? { itemBoxPositions: params.itemBoxPositions.map((p) => ({ ...p, t: shift(p.t) })) } : {}),
      // Kept even where the new start line cuts across one: the check says so, and nothing is lost.
      ...(params.shortcuts?.length ? { shortcuts: params.shortcuts.map((s) => ({ ...s, from: shift(s.from), to: shift(s.to) })) } : {}),
    },
  };
}

// Whether a shortcut of the layout skips the start line or has an end too close to it, so the
// generator would leave it out.
export function startInShortcut(points, params) {
  if (!params.shortcuts?.length || points.length < 3) return false;
  const { samples, sampleStep } = trackSamples(points, params);
  return params.shortcuts.some((s) => startBlocksShortcut(s, samples.length, { ...params, step: sampleStep }));
}

// The twelve karts line up straight behind the start line, so a start on a bend leaves some of
// them off the road; and a shortcut must not skip the start line nor end right at it. This finds
// the place nearest the current start, along the lap either way, where the grid fits outside every
// shortcut: a road point, or else a new point halfway between two. Null if none does.
// allowCramped: with no such place, the place outside every shortcut where the fewest karts of the
// grid are off the road, with `cramped` set to how many are.
export function moveStartToFit(points, params, { allowCramped = false } = {}) {
  const n = points.length;
  if (n < 3) return null;
  let best = null;
  const fits = (candidate) => {
    const { samples, sampleStep } = trackSamples(candidate.points, candidate.params);
    if (!samples.length) return false;
    const settings = { ...candidate.params, step: sampleStep };
    if ((candidate.params.shortcuts || []).some((s) => startBlocksShortcut(s, samples.length, settings))) return false;
    const off = uncoveredStartGrid(roadFrames(samples, settings)).length;
    if (allowCramped && off && (!best || off < best.cramped)) best = { ...candidate, cramped: off };
    return !off;
  };
  const curve = sampleSpline(points, 200);
  const placeAt = (parameter) => {
    let best = 0;
    curve.parameters.forEach((t, i) => { if (Math.abs(t - parameter) < Math.abs(curve.parameters[best] - parameter)) best = i; });
    const [x, y, z, w] = curve.samples[best];
    return { x: Math.round(x / 50) * 50, y: Math.round(y), z: Math.round(z / 50) * 50, w: Math.max(.5, Math.min(2.5, w)) };
  };
  const candidates = [];
  for (let i = 1; i < n; i++) candidates.push({ parameter: i, index: i });
  for (let k = 0; k < n; k++) candidates.push({ parameter: k + .5, insertAfter: k });
  candidates.sort((a, b) => Math.min(a.parameter, n - a.parameter) - Math.min(b.parameter, n - b.parameter) || (a.index ? -1 : 1));
  for (const candidate of candidates) {
    let layout = points, index = candidate.index;
    if (candidate.insertAfter !== undefined) {
      layout = [...points.slice(0, candidate.insertAfter + 1), placeAt(candidate.parameter), ...points.slice(candidate.insertAfter + 1)];
      index = candidate.insertAfter + 1;
    }
    const moved = startLayoutAt(layout, params, index);
    if (fits(moved)) return moved;
  }
  return best;
}
