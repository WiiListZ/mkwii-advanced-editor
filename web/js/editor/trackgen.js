// Track generator: turns a closed spline of control points into a drivable track
// (collision triangles, visual model, and a complete KMP with routes, checkpoints and respawns).

import { emptyKMP, make } from '../formats/kmp.js';
import { trackMaterials, MATERIAL_ROLES, RAMP_SURFACES } from './track-styles.js';
import { smoothRoadGrades } from './road-grades.js';
import { startGridWidths, uncoveredStartGrid } from './start-grid.js';
import { fitFreehand } from './freehand.js';
import { centrelineCrossings, crossingPairs, lowCrossings } from './road-crossings.js';
import { curveCorner, roundedSegmentXZ } from './curve-radius.js';
import { limitRoadClearance } from './road-clearance.js';
import { smoothRoadWidths } from './road-widths.js';
import { addReplayCameras } from './cameras.js';
import { buildShortcuts, linkSections, placeScenery, roadJunctions, frameAcross, stretchStrips } from './track-branches.js';
import { wallSpans } from './road-junctions.js';

// MKW forces a respawn whenever the kart's world Y is below zero, regardless
// of KCL. Generator heights are relative to this safe world-space baseline.
export const TRACK_BASE_HEIGHT = 10000;
// Keep large hand-drawn layouts within a manageable mesh and the KCL triangle
// budget. Control points are retained; only the spacing of generated samples grows.
export const MAX_TRACK_SAMPLES = 4096;

export const DEFAULT_PARAMS = {
  style: 'circuit',
  textureSource: 'game',
  roadWidth: 3600,
  offroadWidth: 1400,
  wallHeight: 700,
  step: 400,            // distance between samples along the centerline
  checkpointSpacing: 1600,
  enemySpacing: 1200,
  respawnEvery: 3,      // one respawn every N checkpoints
  keyCheckpoints: 3,
  itemRows: 2,
  boostPads: 1,
  boostLength: 1200,
  scenery: 'none',
  shortcuts: [],
  laps: 3,
  walls: true,
  autoBridges: false,
  trickable: true,
  fallDepth: 4000,
  zones: [],            // stretches of another surface: { from, to, kind } (SURFACE_ZONES)
  rampHeight: 300,      // how high the trick ramps and the ramps before gaps rise (RAMP_HEIGHTS)
  weather: 'none',      // WEATHER
  lamps: 'none',        // LAMP_SPACING
  centreLine: 'none',   // CENTRE_LINES: a line painted along the middle of the road
  kerbs: true,          // painted kerbs along the edges of the road
};

export const CENTRE_LINES = { none: 'None', dashed: 'Dashed', solid: 'Solid', double: 'Double' };

// Ready-made shapes (control points in world units; y = height).
export const PRESETS = {
  // A racing oval: the grid belongs in the middle of a long straight,
  // rather than on the tight end of an ellipse.
  Oval: () => {
    const r = 13000, cx = 9000, q = r / Math.sqrt(2);
    return [[0, -r], [cx, -r], [cx + q, -q], [cx + r, 0], [cx + q, q], [cx, r],
      [0, r], [-cx, r], [-cx - q, q], [-cx - r, 0], [-cx - q, -q], [-cx, -r]]
      .map(([x, z]) => ({ x, y: 0, z }));
  },
  'Figure eight': () => {
    const pts = [];
    for (let i = 0; i < 16; i++) {
      const t = (i / 16) * Math.PI * 2;
      pts.push({ x: Math.sin(t) * 24000, y: 0, z: Math.sin(t) * Math.cos(t) * 26000 });
    }
    // The branch crossing at t = 0 goes over a bridge; the one at t = PI stays on the ground.
    pts[0].y = 2400; pts[1].y = 2000; pts[15].y = 2000; pts[2].y = 1000; pts[14].y = 1000;
    return pts;
  },
  Kidney: () => ring(10, 20000, 14000, () => 0, (t) => 1 - 0.35 * Math.max(0, Math.cos(t)) ** 2),
  Hilly: () => ring(12, 24000, 18000, (t) => 1500 + Math.sin(t * 3) * 1500),
  // Another one when the layout has something to point out (a start on a bend, a slope too steep).
  Random: () => {
    let points;
    for (let attempt = 0; attempt < 12; attempt++) {
      const heights = Math.random() < .5 ? 300 : 200;
      points = dressRoad(ring(10, 22000, 18000, () => Math.round(Math.random() * 6) * heights, () => 0.7 + Math.random() * 0.45),
        { narrow: .8 + Math.random() * .15, wide: 1.1 + Math.random() * .3, bank: 5 + Math.random() * 15, vary: .12 });
      if (!layoutIssues(points).length) break;
    }
    return points;
  },
};

// Complete starts for a track: a shape with the look, road and scenery that go with it. All of it can
// still be changed afterwards.
export const TEMPLATES = {
  'Grand Prix circuit': {
    help: 'A fast oval on asphalt: wide road, boost pads, trees.',
    points: () => dressRoad(PRESETS.Oval().map((p) => ({ ...p, y: p.z > 0 ? 900 : p.z === 0 ? 450 : 0 })), { narrow: 1, wide: 1.2, bank: 14 }),
    params: { style: 'circuit', roadWidth: 3800, offroadWidth: 1800, wallHeight: 700, itemRows: 2, boostPads: 2, scenery: 'light', laps: 3 },
  },
  'Mountain rally': {
    help: 'Up and down on dirt: a narrower road, wide verges, thick woods.',
    points: () => dressRoad(ring(12, 24000, 18000, (t) => 1000 + Math.sin(t * 3) * 900), { narrow: .85, wide: 1.2, bank: 9 }),
    params: { style: 'rally', roadWidth: 3200, offroadWidth: 2400, wallHeight: 500, itemRows: 2, boostPads: 1, scenery: 'dense', laps: 3 },
  },
  'Desert dunes': {
    help: 'Sand everywhere with one tight turn and palm trees.',
    points: () => dressRoad(PRESETS.Kidney().map((p, i) => ({ ...p, y: [0, 0, 500, 1100, 400, 900, 200, 700, 300, 0][i] })), { narrow: .9, wide: 1.3, bank: 11 }),
    params: { style: 'desert', roadWidth: 3400, offroadWidth: 3000, wallHeight: 500, itemRows: 2, boostPads: 2, scenery: 'light', laps: 3 },
  },
  'Snow valley': {
    help: 'A snowy road with barriers, going up and down through pines.',
    points: () => dressRoad(ring(12, 26000, 17000, (t) => 800 + Math.sin(t * 2) * 750), { narrow: .9, wide: 1.15, bank: 6 }),
    params: { style: 'snow', roadWidth: 3600, offroadWidth: 1600, wallHeight: 700, itemRows: 2, boostPads: 1, scenery: 'light', laps: 3 },
  },
  'Castle crossing': {
    help: 'Stone paving and a road that crosses itself over a bridge.',
    points: () => dressRoad(PRESETS['Figure eight'](), { narrow: .9, wide: 1.15, bank: 8 }),
    params: { style: 'castle', roadWidth: 3400, offroadWidth: 1400, wallHeight: 900, itemRows: 2, boostPads: 1, scenery: 'light', laps: 3 },
  },
};

// Road widths, slopes and tilts that go with a layout, as a real track has them: the tighter a bend,
// the wider the road there (up to `wide`) and the more it is banked into the turn (up to `bank`
// degrees); straights are `narrow` and flat across. Each point's steepest slope follows how much the
// road climbs to its neighbours: a short climb is steep, a long one gentle. The starting grid stays
// flat across and at the full width. `vary`: a random part in each width.
function dressRoad(points, { narrow, wide, bank, vary = 0 }) {
  const n = points.length, { samples, length, parameters } = sampleSpline(points, 400);
  const bends = turns(samples, { step: length / samples.length });
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  return points.map((p, i) => {
    const at = parameters.reduce((best, t, k) => Math.abs(t - i) < Math.abs(parameters[best] - i) ? k : best, 0);
    const { radius, side } = bends[at], bend = clamp((1 / radius - 1 / 22000) / (1 / 8000 - 1 / 22000), 0, 1);
    const behind = length - at * length / samples.length, ahead = at * length / samples.length;
    const grid = i === 0 || behind < 8000 || ahead < 3000;
    let w = narrow + (wide - narrow) * bend + (Math.random() * 2 - 1) * vary;
    if (grid) w = Math.max(1, w);
    const climb = Math.max(...[points[(i + n - 1) % n], points[(i + 1) % n]].map((q) => Math.abs(q.y - p.y) / Math.hypot(q.x - p.x, q.z - p.z)));
    const slope = Math.round(clamp(climb * 170 + 6, 8, 32)), 
      // `side` is the inside of the bend: the outside edge is the one raised.
      tilt = grid ? 0 : -side * Math.round(bank * bend);
    return { ...p, w: Math.round(clamp(w, .7, 1.5) * 20) / 20, slope, ...(tilt ? { bank: tilt } : {}) };
  });
}

function ring(n, rx, rz, height, radius = () => 1) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const r = radius(t);
    pts.push({ x: Math.cos(t) * rx * r, y: height(t), z: Math.sin(t) * rz * r });
  }
  return pts;
}

// Centripetal Catmull-Rom avoids loops and cusps between unevenly spaced
// control points (common when drawing by hand), then resamples by distance.
// open: a road with two ends (the street creator), from the first point to the last; its samples
// include both ends.
export function sampleSpline(points, step, maxSamples = 32768, open = false) {
  const n = points.length;
  if (n < (open ? 2 : 3)) return { samples: [], length: 0 };
  // Past an end of an open road, its last stretch goes on straight.
  const beyond = (a, b) => ({ ...a, x: 2 * a.x - b.x, y: 2 * a.y - b.y, z: 2 * a.z - b.z });
  const P = open ? (i) => i < 0 ? beyond(points[0], points[1]) : i >= n ? beyond(points[n - 1], points[n - 2]) : points[i] : (i) => points[(i + n) % n];
  const dense = [], denseParameters = [], corners = points.map((_, i) => open && (i === 0 || i === n - 1) ? null : curveCorner(points, i));
  for (let i = 0; i < (open ? n - 1 : n); i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const interval = (a, b) => Math.max(.001, Math.sqrt(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)));
    const d0 = interval(p0, p1), d1 = interval(p1, p2), d2 = interval(p2, p3);
    const a = corners[i], b = corners[(i + 1) % n];
    const marks = Array.from({ length: open && i === n - 2 ? 41 : 40 }, (_, s) => s / 40);
    // Keep small requested arcs round as well as long ones. Include both joins
    // explicitly rather than letting uniform subdivisions cut across them.
    if (a) for (let s = 1; s <= 32; s++) marks.push(a.after * s / 32);
    if (b) for (let s = 0; s < 32; s++) marks.push(1 - b.before + b.before * s / 32);
    marks.sort((x, y) => x - y);
    const tangent = (a, b, c, d) => [
      ((b - a) / d0 - (c - a) / (d0 + d1) + (c - b) / d1) * d1,
      ((c - b) / d1 - (d - b) / (d1 + d2) + (d - c) / d2) * d1,
    ];
    const tx = tangent(p0.x, p1.x, p2.x, p3.x), tz = tangent(p0.z, p1.z, p2.z, p3.z);
    for (const t of new Set(marks)) {
      const t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => {
        const m1 = ((b - a) / d0 - (c - a) / (d0 + d1) + (c - b) / d1) * d1;
        const m2 = ((c - b) / d1 - (d - b) / (d1 + d2) + (d - c) / d2) * d1;
        return (2 * t3 - 3 * t2 + 1) * b + (-2 * t3 + 3 * t2) * c + (t3 - 2 * t2 + t) * m1 + (t3 - t2) * m2;
      };
      const s = [f(p0.x, p1.x, p2.x, p3.x), f(p0.y, p1.y, p2.y, p3.y), f(p0.z, p1.z, p2.z, p3.z),
        f(p0.w ?? 1, p1.w ?? 1, p2.w ?? 1, p3.w ?? 1)];
      if (a || b) { const xz = roundedSegmentXZ(p1, p2, [[tx[0], tz[0]], [tx[1], tz[1]]], a, b, t); s[0] = xz[0]; s[2] = xz[1]; }
      dense.push(s); denseParameters.push(i + t);
    }
  }
  if (!open) {
    dense.push(dense[0]);
    denseParameters.push(n);
  }
  let total = 0;
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    total += Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1], dense[i][2] - dense[i - 1][2]);
    cum.push(total);
  }
  const count = Math.min(maxSamples, Math.max(open ? 2 : 8, Math.round(total / step)));
  const out = [], parameters = [];
  let j = 1;
  // An open road's last sample is its end.
  for (let i = 0; i < (open ? count + 1 : count); i++) {
    const d = Math.min(total, (i / count) * total);
    while (j < cum.length - 1 && cum[j] < d) j++;
    const t = (d - cum[j - 1]) / (cum[j] - cum[j - 1] || 1);
    const a = dense[j - 1], b = dense[j];
    out.push([0, 1, 2, 3].map((k) => a[k] + (b[k] - a[k]) * t));
    parameters.push(denseParameters[j - 1] + (denseParameters[j] - denseParameters[j - 1]) * t);
  }
  return { samples: out, length: total, parameters };
}

// The UI supplies a tolerance in world units corresponding to three screen pixels.
export function pointsFromStroke(stroke, options = {}) {
  return fitFreehand(stroke, options, sampleSpline);
}

// Same layout driven the other way round (the start point stays first).
export function reverseLayout(points, open = false) {
  // Driven the other way, the edge on the left is the one that was on the right. An open road
  // starts from its other end.
  return (open ? [...points].reverse() : [points[0], ...points.slice(1).reverse()]).map((p) => ({ ...p, ...(p.bank ? { bank: -p.bank } : {}) }));
}

// What was placed along the lap, for the layout after reverseLayout: the same places on the road,
// counted from the start the other way round. Left and right swap for the item boxes, and each
// shortcut is driven from its other end.
export function reversePlacements(params) {
  const back = (t) => (((1 - t) % 1) + 1) % 1;
  return {
    ...(Array.isArray(params.boostPositions) ? { boostPositions: params.boostPositions.map(back) } : {}),
    ...(Array.isArray(params.itemBoxPositions) ? { itemBoxPositions: params.itemBoxPositions.map((p) => ({ ...p, t: back(p.t), offset: -p.offset })) } : {}),
    ...(params.shortcuts?.length ? { shortcuts: params.shortcuts.map((s) => ({ ...s, from: back(s.to), to: back(s.from), ...(s.via ? { via: [...s.via].reverse() } : {}) })) } : {}),
  };
}

// Layout grown or shrunk around its centre (heights are kept).
export function scaleLayout(points, factor) {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length, cz = points.reduce((s, p) => s + p.z, 0) / points.length;
  return points.map((p) => ({ ...p, x: Math.round((cx + (p.x - cx) * factor) / 50) * 50, z: Math.round((cz + (p.z - cz) * factor) / 50) * 50 }));
}

// The centreline the track is built on: the spline of the control points, made drivable.
// - Slopes steeper than karts can climb are spread out (MAX_SLOPE).
// - Where the road runs into itself at nearly the same height, one branch is lifted into a bridge
//   high enough to drive under, with gentle ramps (the branch that is already higher, or else the
//   later one in the lap).
// Returns { samples, length, bridges: [[x, z]], flattened: [[x, z]] }.
const MAX_SLOPE = 0.4, RAMP_SLOPE = 0.2;
// Turns no tighter than this many road widths (radius of the centre line): tighter bends are eased.
export const MIN_TURN_RADIUS = 1.4;
// Item boxes' height above the road (GOBJ 0x65).
export const ITEM_BOX_HEIGHT = 0;
// Width of the strips the road's model is cut into across (see generateTrack).
const ROAD_STRIP = 600;

// Eases the bends tighter than `minRadius` (X/Z only). The road turns at each sample by the change
// of direction between its two segments; a turn sharper than the radius allows gives its excess to
// the samples beside it, until every turn fits: the bend becomes an arc of that radius, spread over
// a longer stretch, with the same total turn (the road leaves the bend in the same direction). Each
// eased bend is rebuilt from its first sample, and the small gap left at its end is spread along it,
// so the road before and after it stays as drawn, and so does the start line (the samples near 0:
// a bend right at the start is the starting grid's problem, pointed out by layoutIssues). Returns
// whether it changed.
function easeTurns(samples, minRadius, open = false) {
  const n = samples.length, keep = 3;
  if (n < 12) return false;
  const x = Float64Array.from(samples, (p) => p[0]), z = Float64Array.from(samples, (p) => p[2]);
  const len = new Float64Array(n), heading = new Float64Array(n), turn = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    // An open road's last sample goes on the way it came.
    const j = open && i === n - 1 ? i : (i + 1) % n;
    if (j === i) { len[i] = len[i - 1]; heading[i] = heading[i - 1]; continue; }
    len[i] = Math.hypot(x[j] - x[i], z[j] - z[i]);
    heading[i] = Math.atan2(z[j] - z[i], x[j] - x[i]);
  }
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  for (let i = 0; i < n; i++) turn[i] = wrap(heading[i] - heading[(i - 1 + n) % n]);
  const before = Float64Array.from(turn);
  const free = (i) => i >= keep && i < n - keep;
  let changed = false;
  for (let pass = 0; pass < 20000; pass++) {
    let worst = 0;
    for (let i = keep; i < n - keep; i++) {
      const limit = (len[i] + len[i - 1]) / 2 / minRadius, excess = Math.abs(turn[i]) - limit;
      if (excess <= 1e-7) continue;
      const give = Math.sign(turn[i]) * excess, left = free(i - 1), right = free(i + 1);
      if (!left && !right) continue;
      turn[i] -= give;
      if (left) turn[i - 1] += right ? give / 2 : give;
      if (right) turn[i + 1] += left ? give / 2 : give;
      worst = Math.max(worst, excess);
      changed = true;
    }
    if (worst < 1e-6) break;
  }
  if (!changed) return false;
  // Rebuild each eased stretch [a, b] (the samples whose turn changed) from sample a.
  for (let a = keep; a < n - keep; a++) {
    if (Math.abs(turn[a] - before[a]) < 1e-9) continue;
    let b = a;
    while (b + 1 < n - keep && Math.abs(turn[b + 1] - before[b + 1]) >= 1e-9) b++;
    let h = heading[a - 1], px = x[a], pz = z[a];
    const nx = [x[a]], nz = [z[a]];
    for (let j = a; j <= b; j++) {
      h += turn[j];
      px += Math.cos(h) * len[j]; pz += Math.sin(h) * len[j];
      nx.push(px); nz.push(pz);
    }
    // The end of the stretch back onto the road as drawn: the gap spread along the stretch.
    const ex = nx[nx.length - 1] - x[b + 1], ez = nz[nz.length - 1] - z[b + 1], count = b + 1 - a;
    for (let j = a + 1; j <= b; j++) {
      const t = (j - a) / count;
      x[j] = nx[j - a] - ex * t; z[j] = nz[j - a] - ez * t;
    }
    a = b;
  }
  for (let i = 0; i < n; i++) { samples[i][0] = x[i]; samples[i][2] = z[i]; }
  if (!changed) return false;
  // Even spacing again, from the same first sample (the start line; both ends of an open road).
  const last = open ? n - 1 : n, distance = [0];
  for (let i = 1; i <= last; i++) {
    const a = samples[i - 1], b = samples[i % n];
    distance.push(distance[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  const total = distance[last], copy = samples.map((s) => [...s]);
  let j = 1;
  for (let i = 1; i < (open ? n - 1 : n); i++) {
    const d = (i / last) * total;
    while (distance[j] < d) j++;
    const a = copy[j - 1], b = copy[j % n], t = (d - distance[j - 1]) / (distance[j] - distance[j - 1] || 1);
    samples[i] = a.map((value, c) => value + (b[c] - value) * t);
  }
  return true;
}
const sampleCache = new Map();
const copySamples = (result) => ({ ...result, samples: result.samples.map((s) => [...s]), bridges: result.bridges.map((p) => [...p]), crossings: result.crossings.map((p) => [...p]), flattened: result.flattened.map((p) => [...p]), unreached: result.unreached.map((p) => [...p]) });

// VS races place twelve karts in a straight 2000 × 5300 area behind KTPT,
// all at the same height. Flatten the height and reserve width without
// forcing the person's drawn curve into a different horizontal shape.
function prepareStartGrid(samples, P) {
  const n = samples.length, origin = [...samples[0]];
  const distance = [0];
  for (let i = 1; i <= n; i++) {
    const a = samples[i - 1], b = samples[i % n];
    distance.push(distance[i - 1] + Math.hypot(b[0] - a[0], b[2] - a[2]));
  }
  const length = distance[n];
  const signedDistance = (i) => distance[i] <= length / 2 ? distance[i] : distance[i] - length;
  const blend = Math.min(3500, Math.max(400, (length - 11500) / 2));
  const guard = [];
  for (let i = 0; i < n; i++) {
    const d = signedDistance(i);
    const outside = Math.max(0, -9500 - d, d - 2000);
    const weight = outside >= blend ? 0 : (1 + Math.cos(Math.PI * outside / blend)) / 2;
    const s = samples[i];
    s[1] += (origin[1] - s[1]) * weight;
    s[6] *= 1 - weight; // the twelve karts start on a road that is flat across too
    s[3] = Math.max(s[3], 1 + (3200 / P.roadWidth - 1) * weight);
    // Mark the flat part used by the actual grid and its width transition.
    // X/Z remain exactly as drawn; roadFrames provides room for the karts.
    const gridOutside = Math.max(0, -6200 - d, d - 200);
    s[4] = gridOutside >= 1700 ? 0 : (1 + Math.cos(Math.PI * gridOutside / 1700)) / 2;
    guard.push(1 - weight);
  }
  return guard;
}

// Each control point's own road settings, blended along the lap between it and the next point
// (eased in and out, so a change does not start with a kink): the steepest grade the road may
// have there (`slope`, in percent; 20 when not set) and how far it tilts across (`bank`, in
// degrees; positive raises the left edge, as seen driving).
export const DEFAULT_SLOPE = 20, MIN_SLOPE = 5, MAX_POINT_SLOPE = 40, MAX_BANK = 30;
const pointSlope = (p) => Math.max(MIN_SLOPE, Math.min(MAX_POINT_SLOPE, Number.isFinite(p.slope) ? p.slope : DEFAULT_SLOPE)) / 100;
const pointBank = (p) => Math.max(-MAX_BANK, Math.min(MAX_BANK, Number.isFinite(p.bank) ? p.bank : 0));
function pointSettings(points, parameter) {
  const n = points.length, k = Math.floor(parameter), t = parameter - k, u = t * t * (3 - 2 * t);
  const a = points[((k % n) + n) % n], b = points[(((k + 1) % n) + n) % n];
  return [pointSlope(a) + (pointSlope(b) - pointSlope(a)) * u, pointBank(a) + (pointBank(b) - pointBank(a)) * u];
}

export function trackSamples(points, params = {}) {
  const P = { ...DEFAULT_PARAMS, ...params };
  // Drawing, 3D/model building and layout checks share the same geometry.
  // Item/texture edits must not repeat the vertical constraint solver.
  const open = !!P.open, street = !!P.street;
  const cacheKey = JSON.stringify([points, P.roadWidth, P.offroadWidth, P.wallHeight, P.step, P.autoBridges, open, street]);
  if (sampleCache.has(cacheKey)) return copySamples(sampleCache.get(cacheKey));
  const { samples: raw, length, parameters } = sampleSpline(points, P.step, MAX_TRACK_SAMPLES, open);
  const n = raw.length;
  const sampleStep = Math.round(length / P.step) > MAX_TRACK_SAMPLES ? length / Math.max(1, open ? n - 1 : n) : P.step;
  P.step = sampleStep;
  if (!n) return { samples: raw, length, bridges: [], crossings: [], flattened: [], unreached: [] };
  // [x, y, z, width, start grid, steepest grade, bank]
  const samples = raw.map((s, i) => [...s, 0, ...pointSettings(points, parameters[i])]);
  // Each round leaves smaller gaps to spread: a few rounds bring the bends close to the radius.
  for (let round = 0; round < 6 && easeTurns(samples, MIN_TURN_RADIUS * P.roadWidth, open); round++);
  // The sample closest to each control point, and the height asked for there.
  const asked = points.map((p, k) => {
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(parameters[i] - k) < Math.abs(parameters[best] - k)) best = i;
    return { i: best, y: p.y };
  });
  // A road added to a track has no starting grid. The ends of an open one stay at the height asked
  // for there (s[4] = 1 keeps a sample's height): where it meets the track.
  const startGuard = street ? samples.map((s, i) => { s[4] = open && (i === 0 || i === n - 1) ? 1 : 0; return 1; }) : prepareStartGrid(samples, P);
  if (street && open) for (const end of [0, n - 1]) samples[end][1] = points[end === 0 ? 0 : points.length - 1].y;
  const run = (i) => Math.hypot(samples[(i + 1) % n][0] - samples[i][0], samples[(i + 1) % n][2] - samples[i][2]) || P.step;
  const flattened = [];
  // Steep slopes: heights relaxed forwards and backwards until no step is steeper than MAX_SLOPE.
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (let k = 0; k < 2 * n; k++) {
      const forward = k < n, i = forward ? k : 2 * n - 1 - k, j = forward ? (i + 1) % n : (i - 1 + n) % n;
      if (open && (forward ? i === n - 1 : i === 0)) continue;
      if (samples[j][4] === 1 && street) continue;
      const limit = MAX_SLOPE * run(forward ? i : j);
      const dy = samples[j][1] - samples[i][1];
      if (Math.abs(dy) > limit + 1e-6) {
        flattened.push([samples[j][0], samples[j][2]]);
        samples[j][1] = samples[i][1] + Math.sign(dy) * limit;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const intersections = centrelineCrossings(samples, P);
  // Bridges lift whole stretches round the loop: not on a road with ends.
  const bridging = P.autoBridges && !open;
  const bridges = bridging ? liftCrossings(samples, P, startGuard, intersections) : [];
  const clearancePairs = bridging ? crossingPairs(samples, P, new Float64Array(n), intersections, false) : [];
  smoothRoadGrades(samples, P, clearancePairs);
  const crossings = thin(lowCrossings(samples, P, intersections), P.roadWidth * 2);
  // Points whose height the road does not reach: the slope allowed there is too gentle for the
  // distance to the next points (not at the start, which is kept flat, nor where a bridge lifts it).
  const unreached = asked.filter(({ i, y }) => startGuard[i] === 1 && Math.abs(samples[i][1] - y) > 300 && !(P.autoBridges && samples[i][1] > y))
    .map(({ i }) => [samples[i][0], samples[i][2]]);
  // A road added to a track is where it is drawn, in the track's own heights.
  const heightOffset = street ? 0 : Math.max(TRACK_BASE_HEIGHT, 1000 - samples.reduce((lowest, s) => Math.min(lowest, s[1]), Infinity));
  for (const s of samples) s[1] += heightOffset;
  const result = { samples, length, sampleStep, bridges, crossings, heightOffset, flattened: thin(flattened, P.roadWidth), unreached };
  if (sampleCache.size >= 4) sampleCache.delete(sampleCache.keys().next().value);
  sampleCache.set(cacheKey, result);
  return copySamples(result);
}

// Lifts one branch of every crossing into a bridge (changes `samples` in place). Returns where.
function liftCrossings(samples, P, startGuard, intersections) {
  const n = samples.length, step = P.step;
  const clearance = P.wallHeight + 800;
  const skip = Math.ceil((P.roadWidth * 2.5) / step) + 2;
  const gap = (a, b) => { const d = Math.abs(a - b); return Math.min(d, n - d); };
  const lift = new Float64Array(n);
  const bridges = [];
  for (let pass = 0; pass < 6; pass++) {
    const pairs = crossingPairs(samples, P, lift, intersections);
    if (!pairs.length) break;
    // Pairs of one place of the layout belong together.
    const groups = [];
    for (const pair of pairs) {
      const group = groups.find((g) => g.some(([i, j]) => gap(i, pair[0]) <= skip && gap(j, pair[1]) <= skip));
      if (group) group.push(pair); else groups.push([pair]);
    }
    for (const group of groups) {
      const is = group.map((q) => q[0]), js = group.map((q) => q[1]);
      const y = (k) => samples[k][1] + lift[k];
      const mean = (list) => list.reduce((s, k) => s + y(k), 0) / list.length;
      const protectedStart = (list) => list.some((i) => startGuard[i] === 0);
      const liftFirst = protectedStart(js) ? !protectedStart(is) : !protectedStart(is) && mean(is) > mean(js);
      const [upper, lower] = liftFirst ? [is, js] : [js, is];
      const top = Math.max(...lower.map(y)) + clearance + 150;
      // The span of the upper branch over the crossing, as a start and a number of steps (it may wrap).
      const sorted = [...new Set(upper)].sort((a, b) => a - b);
      let start = sorted[0], bigGap = -1;
      for (let k = 0; k < sorted.length; k++) {
        const next = sorted[(k + 1) % sorted.length], d = (next - sorted[k] + n) % n || n;
        if (d > bigGap) { bigGap = d; start = next; }
      }
      const span = (sorted.length === 1 ? 0 : n - bigGap);
      const rise = Math.max(0, ...sorted.map((k) => top - y(k)));
      if (rise <= 0) continue;
      const ramp = Math.ceil(rise / RAMP_SLOPE / step);
      for (let d = -ramp; d <= span + ramp; d++) {
        const k = ((start + d) % n + n) % n;
        const out = d < 0 ? -d : d > span ? d - span : 0;
        const w = out === 0 ? 1 : 0.5 * (1 + Math.cos(Math.PI * out / ramp));
        const need = (top - samples[k][1]) * w * startGuard[k];
        if (need > lift[k]) lift[k] = need;
      }
      const mid = samples[((start + Math.round(span / 2)) % n + n) % n];
      if (!bridges.some((b) => Math.hypot(b[0] - mid[0], b[1] - mid[2]) < P.roadWidth * 2)) bridges.push([mid[0], mid[2]]);
    }
  }
  for (let k = 0; k < n; k++) samples[k][1] += lift[k];
  return bridges;
}

// The radius of the turn at each sample and the side it turns to (1 left, -1 right), from the
// samples `k` steps before and after; the smallest radius nearby is used, so edges stay smooth.
function turns(samples, P) {
  const n = samples.length, k = Math.max(1, Math.round(1200 / P.step));
  // On an open road, the samples near an end are measured with what there is on their side.
  const at = (i) => P.open ? samples[Math.max(0, Math.min(n - 1, i))] : samples[((i % n) + n) % n];
  const raw = samples.map((b, i) => {
    const a = at(i - k), c = at(i + k);
    const ab = Math.hypot(b[0] - a[0], b[2] - a[2]), bc = Math.hypot(c[0] - b[0], c[2] - b[2]), ca = Math.hypot(a[0] - c[0], a[2] - c[2]);
    const cross = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
    return { radius: Math.abs(cross) > 1e-6 ? (ab * bc * ca) / (2 * Math.abs(cross)) : Infinity, side: cross < 0 ? 1 : -1 };
  });
  return raw.map((t, i) => {
    let radius = t.radius;
    for (let d = -3; d <= 3; d++) radius = Math.min(radius, raw[P.open ? Math.max(0, Math.min(n - 1, i + d)) : (i + d + n) % n].radius);
    return { radius, side: t.side };
  });
}

// What the generator does by itself with a layout, and what is left to the person. Each issue has
// a level ('info': handled when the track is built, 'warning', 'error'), a message and the
// positions (x, z) to mark on the drawing:
// - the road crossing itself at nearly the same height: built as a bridge (info);
// - turns tighter than the road is wide: the inside of the turn is narrowed so it does not fold (info);
// - slopes steeper than karts can climb: spread out (info);
// - a very short track (warning).
export function layoutIssues(points, params = {}) {
  const P = { ...DEFAULT_PARAMS, ...params };
  if (P.open ? points.length < 2 : points.length < 3) return [{ level: 'error', message: P.open ? 'A road needs at least 2 points.' : 'A track needs at least 3 points.', at: [] }];
  const { samples, length, sampleStep, bridges, crossings, flattened, unreached } = trackSamples(points, P);
  P.step = sampleStep;
  const issues = [];
  if (bridges.length) issues.push({ level: 'info', message: `The road crosses itself ${bridges.length === 1 ? 'once' : `${bridges.length} times`} (blue marks): ${bridges.length === 1 ? 'it is' : 'they are'} built as a bridge, high enough to drive under, with gentle ramps. Raise a point there (Height) to choose which way goes over.`, at: bridges });
  if (crossings.length) issues.push({ level: 'warning', message: 'Track sections cross at similar heights. Use Height to separate them, or enable Automatic bridges in Road.', at: crossings });
  const tight = [];
  turns(samples, P).forEach((t, i) => { if (t.radius < (P.roadWidth * samples[i][3]) / 2 * 1.15) tight.push([samples[i][0], samples[i][2]]); });
  if (tight.length) issues.push({ level: 'info', message: 'Some turns are tighter than the road is wide (blue marks): the inside of the turn is made narrower there so the road does not fold over. Spread the points of the turn for a wider road.', at: thin(tight, P.roadWidth) });
  if (flattened.length) issues.push({ level: 'info', message: 'Some slopes are too steep to climb (blue marks): the height change is spread over a longer stretch.', at: flattened });
  if (unreached.length) issues.push({ level: 'info', message: `${unreached.length === 1 ? 'A point does' : 'Some points do'} not reach ${unreached.length === 1 ? 'its' : 'their'} height (blue marks): the steepest slope allowed there is too gentle for the distance to the next points. Raise Steepest slope, or move the points further apart.`, at: thin(unreached, P.roadWidth) });
  issues.push(...gapIssues(samples, P));
  if (P.street) {
    if (length < 1000) issues.push({ level: 'error', message: 'The road is too short. Make it at least 1000 units long.', at: [] });
    return issues;
  }
  const missingGrid = uncoveredStartGrid(roadFrames(samples, P));
  if (missingGrid.length) issues.push({ level: 'error', fix: 'start', message: 'The start line is on a bend: the starting grid of twelve karts lines up straight behind it, and some would be off the road (red marks). Move the start to a straighter part; the shape stays as drawn.', at: thin(missingGrid.map((p) => [p[0], p[2]]), P.roadWidth) });
  if (length < 20000) issues.push({ level: 'error', message: 'The layout is too short for the twelve-kart starting straight. Make it larger (at least 20000 units long).', at: [] });
  return issues;
}

// CKPT links and each route group's point count use byte-sized fields. Keep
// unsupported extreme layouts editable instead of exporting wrapped indices.
export function generatedTrackIssues(track) {
  const checkpoints = track?.kmp.CKPT.reduce((count, group) => count + group.points.length, 0) || 0;
  // Shortcuts left out: with the rest, so a missing one is not missed. One skipping the start line
  // is fixed by moving the start.
  const shortcuts = (track?.shortcutProblems || []).map((message) => ({ level: 'warning', message, at: [], ...(/skips the start line/.test(message) ? { fix: 'start' } : {}) }));
  return [...shortcuts, ...(checkpoints > 255 ? [{ level: 'error', message: `This layout needs ${checkpoints} checkpoints, beyond the game's 255-checkpoint limit. Simplify the tight bends before generating the track.`, at: [] }] : [])];
}

// Gaps karts cannot jump: on the start line or the starting grid behind it (error), a far side
// higher than where they jump, or a long gap with no climb before it nor drop after it (warnings:
// a rough guide; only the game shows whether karts make the jump).
// About how far a slow kart (50cc) flies off a slope before it is `drop` lower: an estimate from its
// speed and fall per frame, without tricks, boosts or gliding.
function jumpReach(climb, drop, speed = 64, gravity = 1.3) {
  const level = speed / Math.hypot(1, climb), up = level * climb, under = up * up + 2 * gravity * drop;
  return under < 0 ? 0 : level * (up + Math.sqrt(under)) / gravity;
}
function gapIssues(samples, P) {
  const n = samples.length, open = !!P.open, segments = open ? n - 1 : n;
  if (segments < 1 || !Array.isArray(P.zones) || !P.zones.some((z) => z?.kind === 'gap' || z?.kind === 'trick')) return [];
  const zones = segmentZones(P.zones, segments, !open), { gap } = zones, issues = [];
  const run = (i) => Math.hypot(samples[(i + 1) % n][0] - samples[i][0], samples[(i + 1) % n][2] - samples[i][2]);
  const ramps = jumpRamps(zones, Array.from({ length: segments }, (_, i) => run(i)), P.rampHeight, !open, new Set(P.street ? [] : [0]));
  if (!P.street && !open) {
    // The start line and the twelve karts' grid, about 6000 units behind it.
    let behind = 0, onGrid = gap[0], ramped = false;
    for (let k = 1; k < segments && behind < 6000; k++) { const i = segments - k; behind += run(i); onGrid ||= gap[i]; ramped ||= ramps.on.has(i); }
    if (ramped && !onGrid) issues.push({ level: 'error', message: 'A ramp is on the starting grid: karts would start on it. Move the trick ramp or the gap after it (Effects), or the start.', at: [[samples[0][0], samples[0][2]]] });
    if (onGrid) issues.push({ level: 'error', message: 'A gap is on the start line or the starting grid behind it: karts would start over it. Move the gap (Effects) or the start.', at: [[samples[0][0], samples[0][2]]] });
  }
  const unreachable = [], higher = [];
  for (const [first, count] of gapRuns(gap, !open)) {
    const last = first + count;
    if (open && (first === 0 || last >= segments)) continue; // At an end of a road: it is only shorter.
    let length = 0;
    for (let k = 0; k < count; k++) length += run((first + k) % segments);
    const take = samples[first], land = samples[last % n], middle = samples[(first + Math.floor(count / 2)) % n];
    let back = 0, k = 0;
    while (back < 800 && k < segments - count) { k++; back += run((first - k + n) % n); }
    // Off the end of the ramp, as high as it is and as steep as it and the road under it are.
    const s = (first - 1 + segments) % segments, lip = ramps.high[s];
    const climb = (back > 0 ? (take[1] - samples[(first - k + n) % n][1]) / back : 0) + (lip - ramps.low[s]) / Math.max(1, run(s)), drop = take[1] + lip - land[1];
    if (drop < -100) higher.push([middle[0], middle[2]]);
    else if (length > jumpReach(climb, drop) * .85) unreachable.push([middle[0], middle[2]]);
  }
  if (higher.length) issues.push({ level: 'warning', message: 'The far side of a gap is higher than where karts jump: they would hit its edge. Lower the far side, raise the road before the gap (Height), or make the ramp higher.', at: higher });
  if (unreachable.length) issues.push({ level: 'warning', message: 'A gap may be too long for its ramp: slower karts can fall short. Make the ramp higher (Ramp height), the far side lower, or the gap shorter, and try it in the game.', at: unreachable });
  return issues;
}

// One mark per area, so a long overlap is not drawn as dozens of circles.
// The segments (frame i to i + 1) where the road throws the kart into the air: the end of a climb
// or a crest, where the road's slope drops away. The game's trickable flag (0x2000) lets the kart
// trick whenever it leaves a trickable floor, even over the smallest bump, so the game's own tracks
// put it only on ramps; a road trickable everywhere allowed tricks at every point. A crest is where
// the mean slope over the ~1200 units after a point is lower than over the ~1200 before by
// TRICK_SLOPE_DROP (about 7 degrees: a kart at about 85 units a frame, or faster on a mushroom, leaves the road there); its trickable part is that run-up and the first segment after.
export const TRICK_SLOPE_DROP = 0.12;
export function trickSegments(frames, step, closed = true) {
  const n = frames.length, out = new Set();
  const segments = closed ? n : n - 1;
  if (segments < 2) return out;
  const slope = [];
  for (let i = 0; i < segments; i++) {
    const f = frames[i].c, g = frames[(i + 1) % n].c;
    slope.push((g[1] - f[1]) / Math.max(1, Math.hypot(g[0] - f[0], g[2] - f[2])));
  }
  const k = Math.max(1, Math.round(1200 / step));
  const at = (i) => closed ? slope[((i % segments) + segments) % segments] : slope[Math.max(0, Math.min(segments - 1, i))];
  const mean = (from, count) => { let sum = 0; for (let j = 0; j < count; j++) sum += at(from + j); return sum / count; };
  for (let j = closed ? 0 : 1; j < segments; j++) {
    if (mean(j - k, k) - mean(j, k) < TRICK_SLOPE_DROP) continue;
    for (let d = -k; d <= 0; d++) {
      const s = j + d;
      if (closed) out.add(((s % segments) + segments) % segments); else if (s >= 0) out.add(s);
    }
  }
  return out;
}

function thin(list, spacing) {
  const out = [];
  for (const p of list) if (!out.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < spacing)) out.push(p);
  return out;
}

// Shared by the preview and the exported model/collision. Each strip stays
// forward-facing even when the control points or widths change abruptly.
export function roadFrames(samples, params = {}) {
  const P = { ...DEFAULT_PARAMS, ...params };
  const n = samples.length;
  const tilts = bankTilts(samples, P), open = !!P.open;
  let frames = samples.map((s, i) => {
    // The ends of an open road point the way its first and last stretches go.
    const a = open && i === 0 ? s : samples[(i - 1 + n) % n], b = open && i === n - 1 ? s : samples[(i + 1) % n];
    const incoming = Math.hypot(s[0] - a[0], s[2] - a[2]) || 1, outgoing = Math.hypot(b[0] - s[0], b[2] - s[2]) || 1;
    let tx = (s[0] - a[0]) / incoming + (b[0] - s[0]) / outgoing, tz = (s[2] - a[2]) / incoming + (b[2] - s[2]) / outgoing;
    if (Math.hypot(tx, tz) < 1e-6) { tx = b[0] - s[0]; tz = b[2] - s[2]; }
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    const half = (P.roadWidth * Math.max(.1, s[3])) / 2;
    const left = [tz, -tx], tilt = tilts[i];
    const at = (d) => [s[0] + left[0] * d, s[1] + d * tilt, s[2] + left[1] * d];
    // Start with the requested width. Actual offset geometry below determines
    // its limits, rather than a neighbourhood radius with an unstable side.
    const hl = half, hr = half, ol = P.offroadWidth, or = P.offroadWidth;
    return {
      c: [s[0], s[1], s[2]], t: [tx, tz], left, tilt, half: (hl + hr) / 2, hl, hr, ol, or,
      L: at(hl), R: at(-hr), LO: at(hl + ol), RO: at(-hr - or),
    };
  });
  // A road added to a track has no starting grid to make room for.
  const grid = P.street ? frames.map(() => [0, 0]) : startGridWidths(frames, samples);
  frames = frames.map((f, i) => {
    const hl = Math.max(f.hl, grid[i][0]), hr = Math.max(f.hr, grid[i][1]);
    return { ...f, hl, hr, half: (hl + hr) / 2 };
  });
  const widths = frames.map((f) => [f.hl + f.ol, f.hr + f.or]);
  limitRoadClearance(frames, widths, P);
  for (let i = 0; i < (open ? n - 1 : n); i++) {
    const j = (i + 1) % n, f = frames[i], g = frames[j], dx = g.c[0] - f.c[0], dz = g.c[2] - f.c[2];
    const forwardF = Math.max(0, dx * f.t[0] + dz * f.t[1]), forwardG = Math.max(0, dx * g.t[0] + dz * g.t[1]);
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? 1 : -1;
      const atG = -side * (g.left[0] * f.t[0] + g.left[1] * f.t[1]);
      const atF = side * (f.left[0] * g.t[0] + f.left[1] * g.t[1]);
      if (atG > 1e-8) widths[j][k] = Math.min(widths[j][k], .8 * forwardF / atG);
      if (atF > 1e-8) widths[i][k] = Math.min(widths[i][k], .8 * forwardG / atF);
    }
  }
  const safeWidths = P.offroadWidth > 0 ? null : widths.map((w) => [...w]);
  smoothRoadWidths(frames, widths, { open });
  // Without a shoulder, the asphalt itself must retain the safe grid apron.
  if (safeWidths) for (let i = 0; i < n; i++) for (let side = 0; side < 2; side++)
    widths[i][side] = Math.max(widths[i][side], Math.min(safeWidths[i][side], grid[i][side]));
  // Prefer narrowing the shoulder, then smooth the asphalt independently.
  // Otherwise switching between the two limits makes the road/grass seam kink.
  const asphalt = samples.map((s) => [P.roadWidth * Math.max(.1, s[3]) / 2, P.roadWidth * Math.max(.1, s[3]) / 2]);
  if (P.offroadWidth > 0) smoothRoadWidths(frames, asphalt, { open, limits: widths.map((w) => [w[0] * .96, w[1] * .96]), floors: grid });
  else for (let i = 0; i < n; i++) asphalt[i] = [...widths[i]];
  return frames.map((f, i) => {
    const at = (d) => [f.c[0] + f.left[0] * d, f.c[1] + d * f.tilt, f.c[2] + f.left[1] * d];
    // Give up shoulder space before narrowing the asphalt. Keep a small
    // shoulder when enabled so its surface/kerb triangles remain nondegenerate.
    const [hl, hr] = asphalt[i];
    const ol = widths[i][0] - hl, or = widths[i][1] - hr;
    return { ...f, hl, hr, ol, or, half: (hl + hr) / 2, L: at(hl), R: at(-hr), LO: at(hl + ol), RO: at(-hr - or) };
  });
}

// How much the road rises across, per unit to the left, at each sample (tan of its bank). A
// shortcut's road is flat across, so the bank fades out around the places where one leaves or joins.
function bankTilts(samples, P) {
  const n = samples.length, tilts = samples.map((s) => Math.tan((s[6] || 0) * Math.PI / 180));
  const ends = (P.shortcuts || []).flatMap((s) => [s.from, s.to]).filter(Number.isFinite);
  if (!ends.length || !tilts.some(Boolean)) return tilts;
  let length = 0;
  for (let i = 0; i < n; i++) length += Math.hypot(samples[(i + 1) % n][0] - samples[i][0], samples[(i + 1) % n][2] - samples[i][2]);
  const flat = P.roadWidth, blend = P.roadWidth * 2;
  return tilts.map((tilt, i) => {
    if (!tilt) return 0;
    const away = Math.min(...ends.map((t) => { const d = Math.abs(i / n - t) % 1; return Math.min(d, 1 - d) * length; }));
    const w = away <= flat ? 0 : away >= flat + blend ? 1 : (1 - Math.cos(Math.PI * (away - flat) / blend)) / 2;
    return tilt * w;
  });
}

// Stretches of the road with another surface, as { from, to, kind } (from and to: 0..1 along the
// road; on a closed road from > to goes on past the start). The game's own collision types.
export const SURFACE_ZONES = {
  ice: { label: 'Ice', flag: 0x0005, mat: 'ice' },
  dirt: { label: 'Dirt road', flag: 0x0001, mat: 'dirtroad' },
  sand: { label: 'Sand', flag: 0x0002, mat: 'sandroad', noTrick: true },
  mud: { label: 'Mud', flag: 0x0004, mat: 'mud', noTrick: true },
  ramp: { label: 'Boost ramp', flag: 0x0007, mat: 'boost', noTrick: true },
  // A ramp on the road, trickable: karts leave its high end into the air (jumpRamps).
  trick: { label: 'Trick ramp', flag: 0x0000, mat: 'road', trick: true },
  // A cut in the road, jumped over: no road, collision or walls there. The road just before it is a
  // trick ramp; a kart falling short drops to the fall boundary below and Lakitu brings it back.
  gap: { label: 'Gap (jump over it)', gap: true },
  lava: { label: 'Lava beside the road', flag: 0x000A, mat: 'lava', verges: true },
  tunnel: { label: 'Tunnel', tunnel: true },
};

// Which zone each segment (frame i to i + 1) is in: the road's surface, its verges', whether it
// runs in a tunnel and whether it is cut out (a gap). A later zone wins where two overlap.
export function segmentZones(list, segments, closed = true) {
  const road = new Array(segments).fill(null), verges = new Array(segments).fill(null), tunnel = new Array(segments).fill(false), gap = new Array(segments).fill(false);
  const unit = (v) => Math.max(0, Math.min(1, v));
  for (const zone of Array.isArray(list) ? list : []) {
    const kind = SURFACE_ZONES[zone?.kind];
    if (!kind || !Number.isFinite(zone.from) || !Number.isFinite(zone.to)) continue;
    let a = unit(zone.from), b = unit(zone.to);
    if (!closed && a > b) [a, b] = [b, a];
    const first = Math.round(a * segments), span = a <= b ? Math.round(b * segments) - first : Math.round((1 - a + b) * segments);
    for (let k = 0; k < Math.min(segments, span); k++) {
      const i = (first + k) % segments;
      if (kind.tunnel) tunnel[i] = true;
      else if (kind.gap) gap[i] = true;
      else if (kind.verges) verges[i] = kind;
      else road[i] = kind;
    }
  }
  return { road, verges, tunnel, gap };
}

// Where a gap or a trick ramp placed at `t` (0-1 along the road) begins and ends: whole segments, about
// JUMP_LENGTH units and never longer than that when more than one segment, so that rounding does not
// turn it into a gap Check calls long. samples: how many the road has; length: in units.
export const JUMP_LENGTH = 1200;
export function jumpZone(t, samples, length, closed = true) {
  const segments = Math.max(1, closed ? samples : samples - 1), step = Math.max(1, length) / segments;
  const count = Math.min(segments, Math.max(1, Math.floor(JUMP_LENGTH / step + 1e-6)));
  let first = Math.round(t * segments - count / 2);
  if (!closed) { first = Math.max(0, Math.min(segments - count, first)); return { from: first / segments, to: (first + count) / segments }; }
  first = ((first % segments) + segments) % segments;
  return { from: first / segments, to: ((first + count) % segments) / segments };
}

// The ramps of a road: before each gap, and on each trick ramp zone. The road itself rises evenly over
// RAMP_LENGTH units (a longer zone is flat before that) to `height`, never steeper than one in two.
// `lengths`: of each segment; `flat`: segments that must stay level (the start line, junctions).
// Returns the height above the road where each segment begins and ends, 0 away from ramps, the
// segments of the ramps, and for each of these where it is in its ramp (from, to: 0..1 along it).
export const RAMP_LENGTH = 1200, RAMP_HEIGHTS = [100, 600];
export function jumpRamps(zones, lengths, height = 300, closed = true, flat = new Set()) {
  const segments = lengths.length, low = new Array(segments).fill(0), high = new Array(segments).fill(0), on = new Set(), part = new Map();
  const top = Math.max(RAMP_HEIGHTS[0], Math.min(RAMP_HEIGHTS[1], Number.isFinite(height) ? height : 300));
  // Where ramps end: at a gap, or at the end of a trick ramp zone.
  const ends = new Set();
  for (const [first] of gapRuns(zones.gap, closed)) if (closed || first > 0) ends.add((first - 1 + segments) % segments);
  const tricks = zones.road.map((zone, i) => !!zone?.trick && !zones.gap[i]);
  for (const [first, count] of gapRuns(tricks, closed)) ends.add((first + count - 1) % segments);
  for (const end of ends) {
    // A trick ramp zone right before a gap is that gap's ramp.
    const next = (end + 1) % segments, gapAfter = (closed || end + 1 < segments) && zones.gap[next];
    const run = [];
    let length = 0;
    for (let k = 0; k < segments && length < RAMP_LENGTH * .9; k++) {
      const i = end - k;
      if (!closed && i < 0) break;
      const s = (i + segments) % segments;
      if (zones.gap[s] || flat.has(s) || on.has(s) || (!gapAfter && !tricks[s])) break;
      run.unshift(s); length += lengths[s];
    }
    if (!run.length || !(length > 0)) continue;
    const rise = Math.min(top, length / 2);
    let along = 0;
    for (const s of run) {
      const from = along / length;
      along += lengths[s]; on.add(s); low[s] = rise * from; high[s] = rise * along / length;
      part.set(s, { from, to: along / length, length, rise });
    }
  }
  return { low, high, on, part };
}

// The gaps of a road as runs of segments [first, count] (on a closed road one can wrap past the start).
export function gapRuns(gap, closed = true) {
  const n = gap.length, runs = [];
  if (!n || gap.every(Boolean)) return gap.every(Boolean) && n ? [[0, n]] : runs;
  // Start counting after a segment that is not cut, so a run across the start stays whole.
  const begin = closed ? gap.findIndex((g) => !g) : 0;
  for (let k = 0; k < n; k++) {
    const i = (begin + k) % n;
    if (!gap[i]) continue;
    const previous = (i - 1 + n) % n;
    if (k > 0 && gap[previous] && (closed || i > 0)) { runs[runs.length - 1][1]++; continue; }
    runs.push([i, 1]);
  }
  return runs;
}

export const LAMP_SPACING = { none: 0, some: 4500, many: 2600 };

// Street lamps on the road's edge: a pole the karts bump into and a bright head leaning over the
// road. 'some': one side then the other; 'many': both sides. None in a tunnel.
function streetLamps(frames, segments, P, zones) {
  const every = LAMP_SPACING[P.lamps] || 0, tris = [];
  let count = 0;
  if (!every) return { tris, count };
  const n = frames.length, both = P.lamps === 'many';
  // A box from y0 to y1 around center, its sides along t and left; each face turned outward.
  const box = (center, t, left, along, across, y0, y1, flag, mat) => {
    const corner = (a, b, y) => [center[0] + t[0] * a + left[0] * b, y, center[2] + t[1] * a + left[1] * b];
    const ring = [[-along, -across], [along, -across], [along, across], [-along, across]];
    const out = (a, b, c, normal, uv) => {
      const e1 = b.map((v, k) => v - a[k]), e2 = c.map((v, k) => v - a[k]);
      const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const flip = cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] < 0;
      tris.push(flip ? { a, b: c, c: b, flag, mat, uv: [uv[0], uv[1], uv[4], uv[5], uv[2], uv[3]] } : { a, b, c, flag, mat, uv });
    };
    const h = (y1 - y0) / 600;
    for (let s = 0; s < 4; s++) {
      const [a0, b0] = ring[s], [a1, b1] = ring[(s + 1) % 4];
      const mid = [(a0 + a1) / 2, (b0 + b1) / 2], normal = [t[0] * mid[0] + left[0] * mid[1], 0, t[1] * mid[0] + left[1] * mid[1]];
      const p = corner(a0, b0, y0), q = corner(a1, b1, y0), pu = corner(a0, b0, y1), qu = corner(a1, b1, y1);
      out(p, q, qu, normal, [0, h, 1, h, 1, 0]); out(p, qu, pu, normal, [0, h, 1, 0, 0, 0]);
    }
    for (const [y, normal] of [[y1, [0, 1, 0]], [y0, [0, -1, 0]]]) {
      const [p, q, r, u] = ring.map(([a, b]) => corner(a, b, y));
      out(p, q, r, normal, [0, 0, 1, 0, 1, 1]); out(p, r, u, normal, [0, 0, 1, 1, 0, 1]);
    }
  };
  let dist = 0, next = every / 2, side = 1;
  for (let i = 0; i < segments; i++) {
    const f = frames[i], g = frames[(i + 1) % n];
    dist += Math.hypot(g.c[0] - f.c[0], g.c[2] - f.c[2]);
    if (dist < next) continue;
    next += every;
    if (zones.tunnel[i]) continue;
    for (const s of both ? [1, -1] : [side]) {
      const edge = s > 0 ? f.LO : f.RO, inward = [-f.left[0] * s, -f.left[1] * s];
      const base = [edge[0] + inward[0] * 70, edge[1], edge[2] + inward[1] * 70], top = base[1] + 1500;
      box(base, f.t, f.left, 45, 45, base[1] - 20, top, 0x000C, 'support');
      const reach = Math.min(520, (s > 0 ? f.hl + f.ol : f.hr + f.or) * .4);
      const head = [base[0] + inward[0] * reach / 2, 0, base[2] + inward[1] * reach / 2];
      box(head, f.t, f.left, 60, reach / 2 + 45, top - 70, top, null, 'support');
      const lamp = [base[0] + inward[0] * (reach - 40), 0, base[2] + inward[1] * (reach - 40)];
      box(lamp, f.t, f.left, 90, 60, top - 120, top - 60, null, 'lamp');
      count++;
    }
    side = -side;
  }
  return { tris, count };
}

// Weather: falling snow or embers over the whole track (one object at the origin, as the game's
// own tracks place them) or leaves blowing down from above the road.
export const WEATHER = { none: 'None', snow: 'Snow', embers: 'Embers', leaves: 'Falling leaves' };
function weatherObjects(frames, segments, P) {
  if (P.weather === 'snow') return [make.GOBJ(0x2ef, [0, 0, 0])];
  if (P.weather === 'embers') return [make.GOBJ(0x2ee, [0, 0, 0])];
  if (P.weather !== 'leaves') return [];
  const out = [];
  let dist = 0, next = 3000;
  for (let i = 0; i < segments && out.length < 40; i++) {
    const f = frames[i], g = frames[(i + 1) % frames.length];
    dist += Math.hypot(g.c[0] - f.c[0], g.c[2] - f.c[2]);
    if (dist < next) continue;
    next += 6000;
    out.push({ ...make.GOBJ(0x175, [f.c[0], f.c[1] + 2500, f.c[2]]), scale: [4, 4, 4] });
  }
  return out;
}

export const GOAL_VIEW = { zoomStart: 85, zoomEnd: 40, zoomSpeed: 30, viewStart: [-30, -1, 550], viewEnd: [-5, 1, 0] };

export function generateTrack(points, params = {}) {
  const P = { ...DEFAULT_PARAMS, ...params };
  // street: a road added to an open track (the street creator): no start line, checkpoints, routes or
  // cameras, no ground or fall boundary of its own, heights as they are in the track. open: with two ends.
  const open = !!P.open, street = !!P.street;
  if (street) { P.shortcuts = []; P.scenery = 'none'; }
  const { samples, length, sampleStep, heightOffset } = trackSamples(points, P);
  P.step = sampleStep;
  const n = samples.length, frames = roadFrames(samples, P), segments = open ? n - 1 : n;
  const { shortcuts, problems: shortcutProblems, notes: shortcutNotes = [], crossesStart: shortcutCrossesStart } = buildShortcuts(frames, { ...P, heightOffset });
  const junctions = roadJunctions(frames, shortcuts, (P.wallHeight || 0) + 800), openReach = Math.max(400, P.wallHeight || 0);
  const yaw = (dx, dz) => Math.round((Math.atan2(dx, dz) * 180) / Math.PI * 100) / 100;

  // Boost pads: samples on the straightest parts of the track.
  const boost = new Set();
  if (Array.isArray(P.boostPositions)) {
    for (const t of P.boostPositions.slice(0, 32).filter(Number.isFinite)) boost.add(Math.max(1, Math.min(n - 1, Math.round((((t % 1) + 1) % 1) * n))));
  } else if (P.boostPads > 0) {
    // Not into a tight turn: a boost there throws karts into the wall. Where no place is clear of
    // one, the straightest parts are used as before.
    const bends = turns(samples, P), ahead = Math.max(1, Math.round(5000 / P.step));
    const intoTurn = (i) => { for (let k = 0; k <= ahead; k++) if (bends[(i + k) % n].radius < P.roadWidth * 2.5) return true; return false; };
    const clear = frames.some((_, i) => !intoTurn(i));
    const straight = frames.map((f, i) => {
      let s = 0;
      for (let k = -3; k <= 3; k++) { const g = frames[(i + k + n) % n]; s += g.t[0] * f.t[0] + g.t[1] * f.t[1]; }
      return { i, s };
    }).sort((a, b) => b.s - a.s);
    const used = [];
    for (const { i } of straight) {
      if (used.length >= P.boostPads) break;
      if (i < n * 0.1 || (clear && intoTurn(i)) || used.some((u) => Math.min(Math.abs(u - i), n - Math.abs(u - i)) < n / (P.boostPads + 1) / 2)) continue;
      used.push(i);
      boost.add(i);
    }
  }
  const boostSegments = new Map();
  const panelSegments = Math.max(1, Math.min(Math.floor(n / 4), Math.round((P.boostLength || 1200) / P.step)));
  for (const center of boost) {
    const begin = Math.max(1, Math.min(segments - panelSegments, center - Math.floor(panelSegments / 2)));
    for (let offset = 0; offset < panelSegments; offset++) if (!boostSegments.has(begin + offset)) boostSegments.set(begin + offset, [offset / panelSegments, (offset + 1) / panelSegments]);
  }

  const verts = [], flags = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, minZ = Infinity, maxZ = -Infinity;
  const model = []; // { mat, v: [9], uv: [6] }
  const tri = (a, b, c, flag, mat, uv) => {
    for (const p of [a, b, c]) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]); }
    verts.push(...a, ...b, ...c);
    flags.push(flag);
    if (mat) model.push({ mat, v: [...a, ...b, ...c], uv });
  };
  const face = (a, b, c, mat, uv) => model.push({ mat, v: [...a, ...b, ...c], uv });
  const depth = Math.max(300, Math.min(600, P.roadWidth * .16));
  const groundY = [...frames, ...shortcuts.flatMap((s) => s.frames)].reduce((lowest, f) => Math.min(lowest, f.LO[1], f.RO[1]), Infinity) - depth - 40, groundBelow = groundY;
  // A triangle without the parts on other roads: what is left of it, in the model, the collision or both.
  const cutFace = (roads, a, b, c, flag, mat, uv) => {
    let pieces = [[a, b, c].map((p, k) => [...p, ...(uv ? uv.slice(k * 2, k * 2 + 2) : [0, 0])])];
    for (const road of roads) pieces = pieces.flatMap((piece) => road.cut(piece));
    for (const piece of pieces) for (let k = 1; k + 1 < piece.length; k++) {
      const [p, q, r] = [piece[0], piece[k], piece[k + 1]].map((v) => v.slice(0, 3));
      const map = mat ? [piece[0], piece[k], piece[k + 1]].flatMap((v) => v.slice(3)) : undefined;
      if (Math.abs((q[0] - p[0]) * (r[2] - p[2]) - (r[0] - p[0]) * (q[2] - p[2])) < 2) continue;
      if (flag === null) face(p, q, r, mat, map); else tri(p, q, r, flag, mat, map);
    }
  };
  // What opens the main road's verges and walls.
  const mainOpen = [junctions.roads, junctions.down];
  // A wall from a to b, open where the other roads pass. `left`: on the left of its road.
  const wall = (a, b, roads, v0, v1, left, height = P.wallHeight) => {
    for (const [from, to] of wallSpans(a, b, roads, openReach)) {
      const at = (t) => a.map((v, k) => v + (b[k] - v) * t), up = (p) => [p[0], p[1] + height, p[2]];
      const p = at(from), q = at(to), vp = v0 + (v1 - v0) * from, vq = v0 + (v1 - v0) * to;
      if (left) {
        tri(p, q, up(q), 0x000C, 'wall', [vp, 0, vq, 0, vq, 1]);
        tri(p, up(q), up(p), 0x000C, 'wall', [vp, 0, vq, 1, vp, 1]);
      } else {
        tri(p, up(q), q, 0x000C, 'wall', [vp, 0, vq, 1, vq, 0]);
        tri(p, up(p), up(q), 0x000C, 'wall', [vp, 0, vp, 1, vq, 1]);
      }
    }
  };
  // The side of a cutting in the main road: from the edge a -> b of a shortcut going down into it up
  // to the surface of the roads `over` it.
  const cuttingSide = (over, a, b, v0, v1, left) => {
    for (const [from, to, yFrom, yTo] of over.flatMap((road) => road.covers(a, b))) {
      const at = (t) => a.map((v, k) => v + (b[k] - v) * t), p = at(from), q = at(to), vp = v0 + (v1 - v0) * from, vq = v0 + (v1 - v0) * to;
      const pt = [p[0], Math.max(p[1], yFrom), p[2]], qt = [q[0], Math.max(q[1], yTo), q[2]], hp = (pt[1] - p[1]) / 600, hq = (qt[1] - q[1]) / 600;
      if (hq > .01) { if (left) tri(p, q, qt, 0x000C, 'foundation', [0, vp, 0, vq, hq, vq]); else tri(p, qt, q, 0x000C, 'foundation', [0, vp, hq, vq, 0, vq]); }
      if (hp > .01) { if (left) tri(p, qt, pt, 0x000C, 'foundation', [0, vp, hq, vq, hp, vp]); else tri(p, pt, qt, 0x000C, 'foundation', [0, vp, hp, vp, hq, vq]); }
    }
  };
  // The end of a cutting, where the shortcut passes under the main road: the side of the road's deck
  // across it. `facing`: seen from along the shortcut's direction (1) or against it (-1).
  const cuttingEnd = (over, f, facing) => {
    for (const [from, to, yFrom, yTo] of over.flatMap((road) => road.covers(f.L, f.R))) {
      const at = (t, y) => [f.L[0] + (f.R[0] - f.L[0]) * t, y, f.L[2] + (f.R[2] - f.L[2]) * t], w = Math.hypot(f.R[0] - f.L[0], f.R[2] - f.L[2]) / 900;
      const a = at(from, yFrom), b = at(to, yTo), c = at(to, yTo - depth), d = at(from, yFrom - depth);
      const quad = [[a, [0, from * w]], [b, [0, to * w]], [c, [1, to * w]], [d, [1, from * w]]];
      for (const order of facing > 0 ? [[0, 1, 2], [0, 2, 3]] : [[0, 2, 1], [0, 3, 2]]) face(...order.map((k) => quad[k][0]), 'foundation', order.flatMap((k) => quad[k][1]));
    }
  };
  // The side of a deck under its edge from a to b, not drawn inside another road's deck.
  const deckSide = (a, b, down, roads, u0, u1, left) => {
    for (const [from, to] of wallSpans(a, b, roads, 60)) {
      const at = (t) => a.map((v, k) => v + (b[k] - v) * t), p = at(from), q = at(to), up = u0 + (u1 - u0) * from, uq = u0 + (u1 - u0) * to;
      if (left) {
        face(p, q, down(q), 'foundation', [up, 0, uq, 0, uq, 1]);
        face(p, down(q), down(p), 'foundation', [up, 0, uq, 1, up, 1]);
      } else {
        face(p, down(q), q, 'foundation', [up, 0, uq, 1, uq, 0]);
        face(p, down(p), down(q), 'foundation', [up, 0, up, 1, uq, 1]);
      }
    }
  };
  const lower = (p) => [p[0], p[1] - depth, p[2]];
  const raised = (p) => [p[0], p[1] + 6, p[2]];
  const support = (center, top) => {
    const width = 240, half = width / 2;
    // Under a road added to a track, down to the track's own ground (P.groundAt) where there is one.
    const groundY = Math.min(top - 100, P.groundAt?.(center[0], center[2], top) ?? groundBelow);
    const corners = [[-half, -half], [half, -half], [half, half], [-half, half]];
    for (let s = 0; s < 4; s++) {
      const a = corners[s], b = corners[(s + 1) % 4];
      const lowA = [center[0] + a[0], groundY, center[2] + a[1]], lowB = [center[0] + b[0], groundY, center[2] + b[1]];
      const highA = [lowA[0], top, lowA[2]], highB = [lowB[0], top, lowB[2]], h = (top - groundY) / 600;
      face(lowA, highB, lowB, 'support', [0, h, 1, 0, 1, h]);
      face(lowA, highA, highB, 'support', [0, h, 0, 0, 1, 0]);
    }
  };
  const trickable = P.trickable ? trickSegments(frames, P.step, !open) : new Set();
  const zones = segmentZones(P.zones, segments, !open);
  // The ramps: the road rises, trickable, before each gap and on trick ramp zones. Level where a
  // shortcut meets the road, which would not meet it any more, and on the start line.
  const level = new Set(street ? [] : [0]), beside = Math.ceil(P.roadWidth / P.step);
  for (const s of shortcuts) for (const at of [s.i, s.j]) for (let k = -beside; k <= beside; k++) level.add(((at + k) % segments + segments) % segments);
  const ramps = jumpRamps(zones, Array.from({ length: segments }, (_, i) => Math.hypot(frames[(i + 1) % n].c[0] - frames[i].c[0], frames[(i + 1) % n].c[2] - frames[i].c[2])), P.rampHeight, !open, level);
  const lift = (p, height) => [p[0], p[1] + height, p[2]];
  // A ramp is framed by a rail outside each edge of the road, where the shoulder has room for it:
  // only drawn, as wide as RAIL, its outer side the solid side of the ramp.
  const RAIL = 70, RAIL_HEIGHT = 45;
  const rail = (frame, side, height) => {
    const edge = side > 0 ? frame.L : frame.R, out = (side > 0 ? frame.ol : frame.or) > RAIL ? RAIL : 0;
    return [edge[0] + frame.left[0] * side * out, edge[1] + side * out * (frame.tilt || 0) + height, edge[2] + frame.left[1] * side * out];
  };
  // The high end of a ramp, from its top down to the road; solid unless a gap follows.
  const rampEnd = (f, height, solid) => {
    const full = height + RAIL_HEIGHT, top = 1 - RAIL_HEIGHT / full, width = Math.max(1, Math.round((f.hl + f.hr) / full));
    const quad = [rail(f, 1, height), rail(f, -1, height), rail(f, -1, 0), rail(f, 1, 0)], uv = [[0, top], [width, top], [width, 0], [0, 0]];
    for (const order of [[0, 1, 2], [0, 2, 3]]) {
      if (solid) tri(...order.map((k) => quad[k]), 0x000C, 'rampside', order.flatMap((k) => uv[k]));
      else face(...order.map((k) => quad[k]), 'rampside', order.flatMap((k) => uv[k]));
    }
    // The ends of the rails, above it.
    for (const [a, b] of [[rail(f, 1, height), lift(f.L, height)], [lift(f.R, height), rail(f, -1, height)]]) {
      const w = Math.hypot(b[0] - a[0], b[2] - a[2]) / full;
      if (w < .001) continue;
      face(lift(a, RAIL_HEIGHT), lift(b, RAIL_HEIGHT), b, 'rampside', [0, 1, w, 1, w, top]);
      face(lift(a, RAIL_HEIGHT), b, a, 'rampside', [0, 1, w, top, 0, top]);
    }
  };
  const materials = trackMaterials(P), rampPicture = !!materials.ramp.image || RAMP_SURFACES.includes(materials.ramp.surface);
  // Whether a stretch of road (or a shortcut) passes under the deck near `center` (its underside at
  // `top`): pillars and filled sides stay out of its way.
  const skipNear = Math.ceil((P.roadWidth + P.offroadWidth * 2) * 2 / P.step);
  const passesUnder = (i, center, top) => frames.some((other, j) => {
    const delta = Math.min(Math.abs(i - j), n - Math.abs(i - j));
    return delta > skipNear && other.c[1] < top + 250 && Math.hypot(other.c[0] - center[0], other.c[2] - center[2]) < other.half + P.offroadWidth + 350;
  }) || shortcuts.some((s) => s.frames.some((other) => other.c[1] < top + depth + 60 && Math.hypot(other.c[0] - center[0], other.c[2] - center[2]) < other.half + 300));
  // The deck cut across at frame f, seen from both sides (the edges of a gap); with `solid`, a wall
  // of the collision too, so a kart arriving short hits it.
  const cutAcross = (f, solid) => {
    const quad = [f.LO, f.RO, lower(f.RO), lower(f.LO)], width = Math.hypot(f.RO[0] - f.LO[0], f.RO[2] - f.LO[2]) / 900, h = depth / 600;
    const uv = [[0, 0], [width, 0], [width, h], [0, h]];
    for (const order of [[0, 1, 2], [0, 2, 3], [0, 2, 1], [0, 3, 2]]) {
      if (solid) tri(...order.map((k) => quad[k]), 0x000C, 'foundation', order.flatMap((k) => uv[k]));
      else face(...order.map((k) => quad[k]), 'foundation', order.flatMap((k) => uv[k]));
    }
  };
  const tunnelHeight = Math.max(1600, (P.wallHeight || 0) + 900);
  let dist = 0;
  for (let i = 0; i < segments; i++) {
    const f = frames[i], g = frames[(i + 1) % n];
    const v0 = dist / P.roadWidth;
    const previousDist = dist;
    dist += Math.hypot(g.c[0] - f.c[0], g.c[1] - f.c[1], g.c[2] - f.c[2]);
    const v1 = dist / P.roadWidth;
    if (zones.gap[i]) {
      // A gap: nothing of the road here, only its edges where it stops and goes on.
      const before = (i - 1 + segments) % segments, after = (i + 1) % segments;
      if ((!open || i > 0) && !zones.gap[before]) cutAcross(f, false);
      if ((!open || i + 1 < segments) && !zones.gap[after]) cutAcross(g, true);
      continue;
    }
    const isBoost = boostSegments.has(i), zone = i === 0 && !street ? null : zones.road[i], verge = zones.verges[i], tunnel = zones.tunnel[i];
    const roadFlag = (isBoost ? 0x0006 : zone ? zone.flag : 0x0000) | ((trickable.has(i) || ramps.on.has(i) || zone?.trick) && !zone?.noTrick ? 0x2000 : 0);
    const onRamp = ramps.on.has(i), rise0 = ramps.low[i], rise1 = ramps.high[i];
    const roadMat = isBoost ? 'boost' : i === 0 && !street ? 'startline' : zone && !zone.trick ? zone.mat : onRamp ? 'ramp' : 'road';
    const striped = roadMat !== 'boost' && roadMat !== 'startline';
    // One picture covers a ramp, its top at the high end; a tiled surface keeps its proportions.
    const part = roadMat === 'ramp' ? ramps.part.get(i) : null, rampV = part && (rampPicture ? 1 : part.length / P.roadWidth);
    const roadV0 = isBoost ? boostSegments.get(i)[0] : part ? part.from * rampV : striped ? v0 : 0, roadV1 = isBoost ? boostSegments.get(i)[1] : part ? part.to * rampV : striped ? v1 : roadMat === 'boost' ? 1 : .125;
    // The road's corners, up on a ramp.
    const fL = lift(f.L, rise0), fR = lift(f.R, rise0), gL = lift(g.L, rise1), gR = lift(g.R, rise1);
    // A start line on a bend can be a trapezoid. Mapping each triangle to a rectangle
    // bends the checker stripes into a chevron along the diagonal; project both from
    // the same road plane instead, keeping the checks square and continuous.
    const startUV = (...points) => points.flatMap((p) => [
      ((f.L[0] - p[0]) * f.left[0] + (f.L[2] - p[2]) * f.left[1]) / (f.hl + f.hr),
      ((p[0] - f.c[0]) * f.t[0] + (p[2] - f.c[2]) * f.t[1]) / (f.hl + f.hr),
    ]);
    // Open over a cutting; under a ramp going up, the road goes on but is not drawn just below it.
    const roadOpen = [junctions.down, junctions.up];
    if (striped) {
      // On a bend the road's piece is a trapezoid (its outer edge longer). Two triangles mapped
      // straight onto the texture bend its lines at their diagonal, so the edge line of the road
      // zigzags: the model is cut into strips across the road, each nearly a parallelogram. The
      // collision keeps its two triangles.
      cutFace([junctions.down], fL, fR, gR, roadFlag, null);
      cutFace([junctions.down], fL, gR, gL, roadFlag, null);
      const strips = Math.max(1, Math.round((f.hl + f.hr) / ROAD_STRIP));
      const across = (frame, u) => [0, 1, 2].map((k) => frame.L[k] + (frame.R[k] - frame.L[k]) * u + (k === 1 ? frame === f ? rise0 : rise1 : 0));
      for (let c = 0; c < strips; c++) {
        const u0 = c / strips, u1 = (c + 1) / strips;
        const fa = across(f, u0), fb = across(f, u1), ga = across(g, u0), gb = across(g, u1);
        cutFace(roadOpen, fa, fb, gb, null, roadMat, [u0, roadV0, u1, roadV0, u1, roadV1]);
        cutFace(roadOpen, fa, gb, ga, null, roadMat, [u0, roadV0, u1, roadV1, u0, roadV1]);
      }
    } else {
      cutFace([junctions.down], fL, fR, gR, roadFlag, roadMat, roadMat === 'startline' ? startUV(f.L, f.R, g.R) : [0, roadV0, 1, roadV0, 1, roadV1]);
      cutFace([junctions.down], fL, gR, gL, roadFlag, roadMat, roadMat === 'startline' ? startUV(f.L, g.R, g.L) : [0, roadV0, 1, roadV1, 0, roadV1]);
    }
    if (onRamp) {
      // Its sides, down to the road's edges, and its high end.
      // The picture of the sides follows their top edge: its top there, its bottom at the road under
      // the high end.
      const { from, to, length: long, rise } = ramps.part.get(i), full = rise + RAIL_HEIGHT, tiles = Math.max(1, Math.round(long / full));
      const s0 = from * tiles, s1 = to * tiles, r0 = from > 0 ? RAIL_HEIGHT : 0, r1 = RAIL_HEIGHT;
      const b0 = 1 - (rise0 + r0) / full, b1 = 1 - (rise1 + r1) / full, t0 = 1 - r0 / full, t1 = 1 - r1 / full;
      for (const side of [1, -1]) {
        const p = rail(f, side, 0), q = rail(g, side, 0), pt = rail(f, side, rise0), qt = rail(g, side, rise1), pi = side > 0 ? fL : fR, qi = side > 0 ? gL : gR;
        // Seen from outside on either side of the road, or from above.
        const put = (add, a, b, c, uv) => side > 0 ? add(a, b, c, uv) : add(a, c, b, [uv[0], uv[1], uv[4], uv[5], uv[2], uv[3]]);
        const solid = (a, b, c, uv) => tri(a, b, c, 0x000C, 'rampside', uv), drawn = (a, b, c, uv) => face(a, b, c, 'rampside', uv);
        put(solid, pt, qt, q, [s0, t0, s1, t1, s1, b1]);
        if (rise0 > 0) put(solid, pt, q, p, [s0, t0, s1, b1, s0, b0]);
        if (Math.hypot(pt[0] - pi[0], pt[2] - pi[2]) < 1 || Math.hypot(qt[0] - qi[0], qt[2] - qi[2]) < 1) continue;
        const pr = lift(pt, r0), qr = lift(qt, r1), pn = lift(pi, r0), qn = lift(qi, r1);
        // The rail: its outer side over the solid one, its top and its inner side.
        put(drawn, pr, qr, qt, [s0, 1, s1, 1, s1, t1]); if (r0) put(drawn, pr, qt, pt, [s0, 1, s1, t1, s0, t0]);
        put(drawn, pn, qn, qr, [s0, 1, s1, 1, s1, t1]); put(drawn, pn, qr, pr, [s0, 1, s1, t1, s0, t1]);
        put(drawn, pi, qi, qn, [s0, t0, s1, t1, s1, 1]); if (r0) put(drawn, pi, qn, pn, [s0, t0, s1, 1, s0, 1]);
      }
      const after = (i + 1) % segments;
      if (!ramps.on.has(after) || ramps.low[after] < rise1 - 1) rampEnd(g, rise1, !((!open || i + 1 < segments) && zones.gap[after]));
    }
    if (P.offroadWidth > 0) {
      // Planar mapping keeps grass/sand at a constant scale when a shoulder
      // narrows, rather than stretching a full tile across a tiny inner edge.
      const offUV = (...points) => points.flatMap((p) => [p[0] / 1800, p[2] / 1800]);
      const offFlag = verge ? verge.flag : 0x0003, offMat = verge ? verge.mat : 'offroad';
      cutFace(mainOpen, f.LO, f.L, g.L, offFlag, offMat, offUV(f.LO, f.L, g.L));
      cutFace(mainOpen, f.LO, g.L, g.LO, offFlag, offMat, offUV(f.LO, g.L, g.LO));
      cutFace(mainOpen, f.R, f.RO, g.RO, offFlag, offMat, offUV(f.R, f.RO, g.RO));
      cutFace(mainOpen, f.R, g.RO, g.R, offFlag, offMat, offUV(f.R, g.RO, g.R));
    }
    const lb0 = P.offroadWidth > 0 ? f.LO : f.L, lb1 = P.offroadWidth > 0 ? g.LO : g.L;
    const rb0 = P.offroadWidth > 0 ? f.RO : f.R, rb1 = P.offroadWidth > 0 ? g.RO : g.R;
    if (tunnel) {
      // A tunnel: its walls up to the roof, and the roof seen from inside and from above.
      wall(lb0, lb1, mainOpen, v0, v1, true, tunnelHeight);
      wall(rb0, rb1, mainOpen, v0, v1, false, tunnelHeight);
      const top = (p) => [p[0], Math.max(lb0[1], rb0[1], lb1[1], rb1[1]) + tunnelHeight, p[2]];
      const a = top(lb0), b = top(lb1), c = top(rb1), d = top(rb0), u = (q) => [q[0] / 1800, q[2] / 1800];
      tri(a, c, b, 0x000C, 'foundation', [...u(a), ...u(c), ...u(b)]); tri(a, d, c, 0x000C, 'foundation', [...u(a), ...u(d), ...u(c)]);
      face(a, b, c, 'foundation', [...u(a), ...u(b), ...u(c)]); face(a, c, d, 'foundation', [...u(a), ...u(c), ...u(d)]);
    } else if (P.walls && P.wallHeight > 0) {
      wall(lb0, lb1, mainOpen, v0, v1, true);
      wall(rb0, rb1, mainOpen, v0, v1, false);
    }
    // The track is a solid deck rather than a zero-thickness ribbon. Side
    // faces and its underside make the actual spline heights readable.
    const lf = lower(f.LO), lg = lower(g.LO), rf = lower(f.RO), rg = lower(g.RO);
    const u0 = previousDist / 900, u1 = dist / 900;
    deckSide(f.LO, g.LO, lower, mainOpen, u0, u1, true);
    deckSide(f.RO, g.RO, lower, mainOpen, u0, u1, false);
    // Filled under a raised road (P.fillSides): its sides go on down to the ground, textured like
    // the deck's side and solid, in place of pillars; not where another road passes under.
    if (P.fillSides) for (const leftSide of [true, false]) {
      const p = lower(leftSide ? f.LO : f.RO), q = lower(leftSide ? g.LO : g.RO);
      const middle = [(p[0] + q[0]) / 2, 0, (p[2] + q[2]) / 2];
      const groundAtPoint = (pt) => Math.min(pt[1], P.groundAt?.(pt[0], pt[2], pt[1]) ?? groundBelow);
      const gp = groundAtPoint(p), gq = groundAtPoint(q);
      if (p[1] - gp < 30 && q[1] - gq < 30) continue;
      if (passesUnder(i, middle, Math.min(p[1], q[1]))) continue;
      const pb = [p[0], gp, p[2]], qb = [q[0], gq, q[2]], hp = (p[1] - gp) / 600, hq = (q[1] - gq) / 600;
      if (leftSide) {
        tri(p, q, qb, 0x000C, 'foundation', [u0, 0, u1, 0, u1, hq]);
        tri(p, qb, pb, 0x000C, 'foundation', [u0, 0, u1, hq, u0, hp]);
      } else {
        tri(p, qb, q, 0x000C, 'foundation', [u0, 0, u1, hq, u1, 0]);
        tri(p, pb, qb, 0x000C, 'foundation', [u0, 0, u0, hp, u1, hq]);
      }
    }
    cutFace([junctions.down], lf, lg, rg, null, 'foundation', [0, u0, 0, u1, 1, u1]);
    cutFace([junctions.down], lf, rg, rf, null, 'foundation', [0, u0, 1, u1, 1, u0]);
    // Painted kerbs sit just above the shoulder, avoiding coincident faces.
    const kerb = (frame, side) => {
      const edge = side > 0 ? frame.L : frame.R;
      const shoulder = side > 0 ? frame.ol : frame.or;
      const offset = shoulder > 0 ? Math.min(120, shoulder) : -Math.min(120, frame.half * .08);
      return [edge[0] + frame.left[0] * side * offset, edge[1] + side * offset * (frame.tilt || 0), edge[2] + frame.left[1] * side * offset];
    };
    const cl0 = raised(kerb(f, 1)), cl1 = raised(kerb(g, 1)), cr0 = raised(kerb(f, -1)), cr1 = raised(kerb(g, -1));
    const vl0 = previousDist / 600, vl1 = dist / 600;
    const aL = raised(f.L), bL = raised(g.L), aR = raised(f.R), bR = raised(g.R);
    const left = P.offroadWidth > 0 ? [cl0, aL, bL, cl1] : [aL, cl0, cl1, bL];
    const right = P.offroadWidth > 0 ? [aR, cr0, cr1, bR] : [cr0, aR, bR, cr1];
    if (P.kerbs !== false) for (const [a, b, c, d] of [left, right]) {
      cutFace(mainOpen, a, b, c, null, 'curb', [0, vl0, 1, vl0, 1, vl1]); cutFace(mainOpen, a, c, d, null, 'curb', [0, vl0, 1, vl1, 0, vl1]);
    }
    // A line painted along the middle (none on the start line or a boost panel): dashes 1200 long
    // every 2400, a solid line, or two lines side by side.
    if (P.centreLine && P.centreLine !== 'none' && striped && !onRamp) {
      const offsets = P.centreLine === 'double' ? [-70, 70] : [0], half = 35;
      const paint = (frame, across, along) => [frame.c[0] + frame.left[0] * across + frame.t[0] * along, frame.c[1] + across * (frame.tilt || 0) + 8, frame.c[2] + frame.left[1] * across + frame.t[1] * along];
      const pieces = [];
      if (P.centreLine === 'dashed') {
        const first = Math.floor(previousDist / 2400) * 2400;
        for (let start = first; start < dist; start += 2400) if (start + 1200 > previousDist) pieces.push([Math.max(previousDist, start), Math.min(dist, start + 1200)]);
      } else pieces.push([previousDist, dist]);
      const span = Math.max(1e-6, dist - previousDist);
      for (const [from, to] of pieces) {
        if (to - from < 1) continue;
        const a = (from - previousDist) / span, b = (to - previousDist) / span;
        for (const offset of offsets) {
          const at = (t, across) => paint(f, across, 0).map((v, k) => v + (paint(g, across, 0)[k] - v) * t);
          const p = at(a, offset + half), q = at(a, offset - half), r = at(b, offset - half), s = at(b, offset + half);
          face(p, q, r, 'marking', [0, from / 600, 1, from / 600, 1, to / 600]); face(p, r, s, 'marking', [0, from / 600, 1, to / 600, 0, to / 600]);
        }
      }
    }
    if (Math.floor(dist / 6000) !== Math.floor(previousDist / 6000) && f.c[1] - depth - Math.min(groundY, P.groundAt?.(f.c[0], f.c[2], f.c[1] - depth) ?? groundY) > 700) {
      const skip = Math.ceil((P.roadWidth + P.offroadWidth * 2) * 2 / P.step);
      for (const side of [1, -1]) {
        const edge = side > 0 ? f.LO : f.RO;
        const center = [edge[0] - f.left[0] * side * 230, f.c[1], edge[2] - f.left[1] * side * 230];
        // Under a road tilted across, the pillar stops under the deck where it stands.
        const across = side > 0 ? f.hl + f.ol - 230 : -(f.hr + f.or - 230), top = f.c[1] + across * (f.tilt || 0) - depth;
        const blocked = frames.some((other, j) => {
          const delta = Math.min(Math.abs(i - j), n - Math.abs(i - j));
          return delta > skip && other.c[1] < f.c[1] - depth + 250
            && Math.hypot(other.c[0] - center[0], other.c[2] - center[2]) < other.half + P.offroadWidth + 350;
        });
        // Nor through a shortcut passing under the road.
        const through = shortcuts.some((s) => s.frames.some((other) => other.c[1] < top + depth + 60 && Math.hypot(other.c[0] - center[0], other.c[2] - center[2]) < other.half + 300));
        if (!blocked && !through && !P.fillSides) support(center, top);
      }
    }
  }

  // Shortcuts: road with its underside and walls, open where they meet the main road.
  for (const [index, { frames: branch }] of shortcuts.entries()) {
    // Its road without what the main road, or a shortcut before it, already covers. A ramp starting
    // on another road goes over it instead, from the very surface it leaves: no step to climb.
    const own = junctions.branches[index], far = Math.ceil(P.roadWidth * 1.3 / P.step);
    const other = junctions.branches.filter((_, k) => k !== index), otherRamps = junctions.ramps.filter((_, k) => k !== index).flat();
    const over = junctions.over.filter((_, k) => k !== index + 1);
    const covers = {
      road: [junctions.asphalt, ...junctions.branches.slice(0, index), ...junctions.ramps.slice(index + 1).flat()],
      ramp: junctions.ramps.slice(0, index).flat(),
    };
    // Its deck a little thinner than the main road's, so the two undersides never share a plane.
    const lower = (p) => [p[0], p[1] - depth + 12, p[2]];
    const branchTricks = P.trickable ? trickSegments(branch, P.step, false) : new Set();
    let along = 0;
    for (let i = 0; i + 1 < branch.length; i++) {
      const f = branch[i], g = branch[i + 1], step = Math.hypot(g.c[0] - f.c[0], g.c[2] - f.c[2]);
      const v0 = along / P.roadWidth, v1 = (along + step) / P.roadWidth, u0 = along / 900, u1 = (along + step) / 900;
      // A shortcut raised above the ground stands on pillars, like the main road. Not where it
      // passes over the main road.
      if (Math.floor((along + step) / 6000) !== Math.floor(along / 6000) && f.c[1] - depth - groundY > 700
        && !shortcuts.some((s) => s.frames !== branch && s.frames.some((other) => other.c[1] < f.c[1] + 60 && Math.hypot(other.c[0] - f.c[0], other.c[2] - f.c[2]) < other.half + 300))
        && !frames.some((other) => other.c[1] < f.c[1] - depth && Math.hypot(other.c[0] - f.c[0], other.c[2] - f.c[2]) < other.half + Math.max(other.ol, other.or) + 350)) support(f.c, f.c[1] - depth);
      along += step;
      const flag = branchTricks.has(i) ? 0x2000 : 0, ramp = f.meets === 'up' || f.meets === 'down';
      // Where it crosses itself, its earlier stretch stays.
      const covered = [...(ramp ? covers.ramp : covers.road), own.view((k) => k < i - far)], itself = own.view((k) => Math.abs(k - i) > far);
      for (let s = 0, floors = stretchStrips(f, g); s < floors; s++) {
        const fa = frameAcross(f, s / floors), fb = frameAcross(f, (s + 1) / floors), ga = frameAcross(g, s / floors), gb = frameAcross(g, (s + 1) / floors);
        cutFace(covered, fa, fb, gb, flag, null);
        cutFace(covered, fa, gb, ga, flag, null);
      }
      // The model in strips across, as the main road's (its edge line stays straight on bends).
      const strips = Math.max(stretchStrips(f, g), Math.round(Math.hypot(f.R[0] - f.L[0], f.R[2] - f.L[2]) / ROAD_STRIP));
      for (let c = 0; c < strips; c++) {
        const s0 = c / strips, s1 = (c + 1) / strips;
        const fa = frameAcross(f, s0), fb = frameAcross(f, s1), ga = frameAcross(g, s0), gb = frameAcross(g, s1);
        cutFace(covered, fa, fb, gb, null, 'road', [s0, v0, s1, v0, s1, v1]);
        cutFace(covered, fa, gb, ga, null, 'road', [s0, v0, s1, v1, s0, v1]);
      }
      const lf = lower(f.L), lg = lower(g.L), rf = lower(f.R), rg = lower(g.R);
      const beside = [...(ramp ? [] : [junctions.deck]), ...other, itself];
      deckSide(f.L, g.L, lower, beside, u0, u1, true);
      deckSide(f.R, g.R, lower, beside, u0, u1, false);
      if (f.meets === 'down') {
        cuttingSide(over, f.L, g.L, u0, u1, true);
        cuttingSide(over, f.R, g.R, u0, u1, false);
        if (!g.meets && i + 2 < branch.length) cuttingEnd(over, g, -1);
        if (i > 0 && !branch[i - 1].meets) cuttingEnd(over, f, 1);
      }
      face(lf, lg, rg, 'foundation', [0, u0, 0, u1, 1, u1]);
      face(lf, rg, rf, 'foundation', [0, u0, 1, u1, 1, u0]);
      if (P.walls && P.wallHeight > 0) {
        const open = [...(f.meets === 'down' ? over : [junctions.deck]), ...other, ...otherRamps, itself];
        wall(f.L, g.L, open, v0, v1, true);
        wall(f.R, g.R, open, v0, v1, false);
      }
    }
  }

  // The two ends of an open road: its deck cut across, seen from both sides. An end joined to the
  // track (P.join: 'a' or 'ab') runs on into it and has none.
  const joined = new Set(P.join === 'ab' ? [0, n - 1] : P.join === 'a' ? [0] : []);
  if (open) for (const f of [frames[0], frames[n - 1]].filter((_, k) => !joined.has(k ? n - 1 : 0))) {
    const quad = [f.LO, f.RO, lower(f.RO), lower(f.LO)], width = Math.hypot(f.RO[0] - f.LO[0], f.RO[2] - f.LO[2]) / 900, h = depth / 600;
    const uv = [[0, 0], [width, 0], [width, h], [0, h]];
    for (const order of [[0, 1, 2], [0, 2, 3], [0, 2, 1], [0, 3, 2]]) face(...order.map((k) => quad[k]), 'foundation', order.flatMap((k) => uv[k]));
  }

  const lamps = streetLamps(frames, segments, P, zones);
  for (const lamp of lamps.tris) if (lamp.flag === null) face(lamp.a, lamp.b, lamp.c, lamp.mat, lamp.uv); else tri(lamp.a, lamp.b, lamp.c, lamp.flag, lamp.mat, lamp.uv);

  // A track of its own stands on ground, above a fall boundary; a road added to one has the track's.
  if (!street) {
  // A textured reference level makes ramps and overpasses visible from any
  // camera angle. Landing off the deck still causes a fall/respawn.
  let gx0 = Infinity, gx1 = -Infinity, gz0 = Infinity, gz1 = -Infinity;
  for (const f of frames) for (const p of [f.LO, f.RO]) { gx0 = Math.min(gx0, p[0]); gx1 = Math.max(gx1, p[0]); gz0 = Math.min(gz0, p[2]); gz1 = Math.max(gz1, p[2]); }
  gx0 -= 10000; gx1 += 10000; gz0 -= 10000; gz1 += 10000;
  const ground = [[gx0, groundY, gz0], [gx0, groundY, gz1], [gx1, groundY, gz1], [gx1, groundY, gz0]];
  const groundUV = ground.map((p) => [p[0] / 1800, p[2] / 1800]);
  // This is only scenery. A fall trigger just 400–600 units below the road
  // can be hit through the deck by the game's extended collision checks.
  face(ground[0], ground[1], ground[2], 'terrain', [...groundUV[0], ...groundUV[1], ...groundUV[2]]);
  face(ground[0], ground[2], ground[3], 'terrain', [...groundUV[0], ...groundUV[2], ...groundUV[3]]);

  // Fall boundary below everything.
  const m = 20000;
  const x0 = minX - m, x1 = maxX + m, z0 = minZ - m, z1 = maxZ + m;
  const fy = minY - P.fallDepth;
  tri([x0, fy, z0], [x0, fy, z1], [x1, fy, z1], 0x0010, null);
  tri([x0, fy, z0], [x1, fy, z1], [x1, fy, z0], 0x0010, null);
  }

  // ---- KMP --------------------------------------------------------------------
  const kmp = emptyKMP();
  kmp.STGI[0].laps = P.laps;
  // A road added to a track keeps the track's start, checkpoints, routes and cameras.
  if (!street) {

  // Start: a little behind the finish line, facing forward.
  const s0 = frames[0];
  // Initial kart placement probes a sphere of radius 100. Staying 10 units
  // above the road lets it find the floor and apply the vehicle's own offset.
  kmp.KTPT.push(make.KTPT([s0.c[0] - s0.t[0] * 200, s0.c[1] + 10, s0.c[2] - s0.t[1] * 200], [0, yaw(s0.t[0], s0.t[1]), 0]));

  // Points of one kind on each shortcut, `every` samples apart, and the most a stretch between two
  // shortcut ends can add when it is too short for one of its own.
  const branchCount = (branch, every) => Math.max(1, Math.ceil((branch.length - 1 - Math.max(1, every >> 1)) / every));
  const ends = new Set([0, ...shortcuts.flatMap((s) => [s.i, s.j])]).size;
  const onShortcuts = (every) => shortcuts.reduce((sum, s) => sum + branchCount(s.frames, every), 0) + ends;

  // Checkpoints (first one is the finish line).
  let cpStep = Math.max(1, Math.ceil(n / 200), Math.round(P.checkpointSpacing / P.step));
  const cps = [];
  const cpAt = (i) => {
    const f = frames[i];
    const wl = f.hl + f.ol, wr = f.hr + f.or;
    const cp = make.CKPT([f.c[0] + f.left[0] * wl, f.c[2] + f.left[1] * wl], [f.c[0] - f.left[0] * wr, f.c[2] - f.left[1] * wr]);
    cp._i = i;
    return cp;
  };
  const convex = (a, b) => {
    const q = [a.left, a.right, b.right, b.left];
    return q.every((p, i) => {
      const next = q[(i + 1) % 4], after = q[(i + 2) % 4];
      return (next[0] - p[0]) * (after[1] - next[1]) - (next[1] - p[1]) * (after[0] - next[0]) < -1e-4;
    });
  };
  // A wide checkpoint on a tight bend can produce a concave sector even
  // though the road itself is sound. Add intermediate gates there.
  const gates = frames.map((_, i) => cpAt(i));
  const appendGates = (a, b) => {
    if (b - a > 1 && !convex(gates[a % n], gates[b % n])) {
      const middle = Math.floor((a + b) / 2);
      appendGates(a, middle); appendGates(middle, b);
    } else if (b < n) cps.push(gates[b]);
  };
  // The game takes at most 255 checkpoints, shortcuts included: with many shortcuts they are
  // spaced further apart.
  for (;;) {
    cps.length = 0;
    cps.push(gates[0]);
    for (let i = 0; i < n; i += cpStep) appendGates(i, Math.min(n, i + cpStep));
    if (!shortcuts.length || cps.length + onShortcuts(cpStep) <= 255 || cpStep >= n) break;
    cpStep++;
  }
  cps[0].type = 0;
  // Key checkpoints only where every driver passes: a shortcut must not skip one.
  const shared = shortcuts.length ? cps.filter((cp) => !shortcuts.some((s) => cp._i >= s.i && cp._i < s.j)) : cps;
  for (let k = 1; k <= P.keyCheckpoints && shared.length > P.keyCheckpoints + 1; k++) shared[Math.round((k * shared.length) / (P.keyCheckpoints + 1))].type = k;

  // Respawns every N checkpoints (placed slightly after the checkpoint so they are "behind" the next ones).
  cps.forEach((cp, ci) => {
    if (ci % P.respawnEvery !== 0) return;
    // Not over a gap, on a ramp or too close before one to gather speed for the jump: back along the
    // road, but not past the start line, which would count the lap again.
    const free = (i) => {
      if (zones.gap[i] || ramps.on.has(i) || (i > 0 && zones.gap[i - 1])) return false;
      for (let k = 1; k * P.step <= RAMP_LENGTH + 2400; k++) if (zones.gap[(i + k) % segments]) return false;
      return true;
    };
    let at = cp._i;
    while (at > 0 && !free(at)) at--;
    // No such place since the start: at least on whole road.
    if (!free(at)) { at = cp._i; while (at > 0 && (zones.gap[at] || zones.gap[at - 1] || ramps.on.has(at))) at--; }
    const f = frames[at];
    const j = make.JGPT([f.c[0], f.c[1] + 10, f.c[2]], [0, yaw(f.t[0], f.t[1]), 0]);
    j.id = kmp.JGPT.length;
    kmp.JGPT.push(j);
  });
  cps.forEach((cp, ci) => { cp.respawn = Math.floor(ci / P.respawnEvery); });
  if (shortcuts.length) {
    // Each shortcut has its own gates and respawn point.
    const branchGates = shortcuts.map((shortcut) => {
      const { frames: branch } = shortcut, every = cpStep;
      const middle = branch[branch.length >> 1];
      const respawn = make.JGPT([middle.c[0], middle.c[1] + 10, middle.c[2]], [0, yaw(middle.t[0], middle.t[1]), 0]);
      respawn.id = kmp.JGPT.length;
      kmp.JGPT.push(respawn);
      const gates = [];
      // At least one, however short the shortcut: a group cannot be empty.
      const places = [];
      for (let b = Math.max(1, every >> 1); b < branch.length - 1; b += every) places.push(b);
      if (!places.length) places.push(branch.length >> 1);
      for (const b of places) {
        const f = branch[b], wide = f.half + 300;
        const gate = make.CKPT([f.c[0] + f.left[0] * wide, f.c[2] + f.left[1] * wide], [f.c[0] - f.left[0] * wide, f.c[2] - f.left[1] * wide]);
        gate.respawn = respawn.id;
        gates.push(gate);
      }
      return gates;
    });
    // A stretch between two shortcut ends too short for a gate of its own gets one where it begins.
    const fillGate = (low) => {
      const gate = cpAt(low), before = cps.filter((cp) => cp._i <= low).at(-1);
      gate.respawn = before ? before.respawn : 0;
      return gate;
    };
    const linked = linkSections(make.group, cps, (cp) => cp._i, shortcuts, (s) => branchGates[s], fillGate);
    for (const group of linked) { for (const point of group.points) delete point._i; kmp.CKPT.push(group); }
  } else {
    cps.forEach((cp) => { delete cp._i; });
    const ckGroup = make.group(cps);
    ckGroup.prev = [0]; ckGroup.next = [0];
    kmp.CKPT.push(ckGroup);
  }

  // Enemy and item routes along the centerline.
  // The game takes at most 255 points per route kind, shortcuts included: with many shortcuts the
  // points are spaced further apart, on the main road and on the shortcuts alike.
  const routePoints = (step) => Math.ceil(n / step) + onShortcuts(step);
  let enStep = Math.max(1, Math.ceil(n / 255), Math.round(P.enemySpacing / P.step));
  while (routePoints(enStep) > 255 && enStep < n) enStep++;
  const en = [], it = [];
  for (let i = 0; i < n; i += enStep) {
    const f = frames[i], g = frames[(i + 1) % n];
    // Stay inside the checkpoint sector rather than exactly on its border,
    // where the game's float precision can classify the point as out of bounds.
    const pos = f.c.map((v, k) => v + (g.c[k] - v) * .1);
    pos[1] += ramps.low[i] + (ramps.high[i] - ramps.low[i]) * .1;
    en.push({ ...make.ENPT(pos), width: Math.max(8, Math.round(f.half / 100)), _i: i });
    it.push({ ...make.ITPT([...pos]), width: Math.max(8, Math.round(f.half / 100)), _i: i });
  }
  if (shortcuts.length) {
    const branchPoints = (makePoint) => (s) => {
      const { frames: branch } = shortcuts[s], every = enStep, out = [];
      for (let b = Math.max(1, every >> 1); b < branch.length - 1; b += every) out.push({ ...makePoint([...branch[b].c]), width: Math.max(8, Math.round(branch[b].half / 100)) });
      if (!out.length) { const middle = branch[branch.length >> 1]; out.push({ ...makePoint([...middle.c]), width: Math.max(8, Math.round(middle.half / 100)) }); }
      return out;
    };
    for (const [list, section, makePoint] of [[en, kmp.ENPT, make.ENPT], [it, kmp.ITPT, make.ITPT]]) {
      const fillPoint = (low) => {
        const f = frames[low], g = frames[(low + 1) % n], pos = f.c.map((v, k) => v + (g.c[k] - v) * .1);
        return { ...makePoint(pos), width: Math.max(8, Math.round(f.half / 100)), _i: low };
      };
      for (const group of linkSections(make.group, list, (p) => p._i, shortcuts, branchPoints(makePoint), fillPoint)) {
        for (const point of group.points) delete point._i;
        section.push(group);
      }
    }
  } else {
    for (const point of [...en, ...it]) delete point._i;
    const eg = make.group(en); eg.prev = [0]; eg.next = [0];
    const ig = make.group(it); ig.prev = [0]; ig.next = [0];
    kmp.ENPT.push(eg);
    kmp.ITPT.push(ig);
  }
  }

  // Store positions along/across the road, so boxes follow height and width edits.
  const itemPositions = Array.isArray(P.itemBoxPositions) ? P.itemBoxPositions :
    Array.from({ length: P.itemRows }, (_, row) => [-.75, -.25, .25, .75].map((offset) => ({ t: Math.round((row + 1) / (P.itemRows + 1) * n) / n, offset }))).flat();
  const itemBoxes = [];
  for (const box of itemPositions) {
    if (!Number.isFinite(box?.t) || !Number.isFinite(box?.offset)) continue;
    const t = ((box.t % 1) + 1) % 1, offset = Math.max(-.9, Math.min(.9, box.offset));
    const at = t * segments, i = Math.min(segments - 1, Math.floor(at)), blend = Math.min(1, at - i), f = frames[i], g = frames[(i + 1) % n];
    if (zones.gap[i]) continue; // No box floating over a gap.
    const d = (offset < 0 ? f.hr : f.hl) * offset, e = (offset < 0 ? g.hr : g.hl) * offset;
    // On the road, like Luigi Circuit's, Bowser's Castle's and most of the game's: the game itself
    // floats the box above its position (an extra 60, as on a few tracks, left them too high).
    const a = [f.c[0] + f.left[0] * d, f.c[1] + d * (f.tilt || 0) + ITEM_BOX_HEIGHT, f.c[2] + f.left[1] * d];
    const b = [g.c[0] + g.left[0] * e, g.c[1] + e * (g.tilt || 0) + ITEM_BOX_HEIGHT, g.c[2] + g.left[1] * e];
    const pos = a.map((v, k) => v + (b[k] - v) * blend);
    pos[1] += ramps.low[i] + (ramps.high[i] - ramps.low[i]) * blend;
    kmp.GOBJ.push(make.GOBJ(0x65, pos)); itemBoxes.push({ t, offset, pos });
  }

  // Scenery beside the road, standing on the ground the model lays out.
  const scenery = placeScenery(frames, P, groundY);
  for (const { kind, pos, yaw: turn } of scenery) kmp.GOBJ.push({ ...make.GOBJ(kind.id, pos), rot: [0, turn, 0] });
  for (const effect of weatherObjects(frames, segments, P)) kmp.GOBJ.push(effect);

  if (!street) {
  // Cameras: an opening shot of the start and a goal camera.
  const start = frames[0];
  const opPos = [start.c[0] - start.t[0] * 6000 + start.left[0] * 3000, start.c[1] + 2500, start.c[2] - start.t[1] * 6000 + start.left[1] * 3000];
  const op = make.CAME(opPos);
  op.type = 5; op.time = 400; op.zoomStart = 45; op.zoomEnd = 35; op.viewStart = [...start.c]; op.viewEnd = [...start.c]; op.start = 1;
  // Type 5 is route-controlled in the game. A preview can draw its fixed position
  // without POTI, but the real camera constructor dereferences the missing route.
  const introRoute = make.route([make.routePoint([...opPos]), make.routePoint([opPos[0] + start.t[0] * 2000, opPos[1], opPos[2] + start.t[1] * 2000])]);
  introRoute.loop = 1; introRoute.smooth = 0;
  introRoute.points.forEach((point) => { point.setting1 = 5; });
  op.route = kmp.POTI.length; op.zoomSpeed = 3;
  kmp.POTI.push(introRoute);
  const goalPos = [start.c[0] + start.t[0] * 3000, start.c[1] + 800, start.c[2] + start.t[1] * 3000];
  const goal = make.CAME(goalPos);
  // The view of a goal camera is near the kart, not a place on the track: every original track has
  // these small values. World coordinates aim it far away, and the finishing kart leaves the picture.
  Object.assign(goal, GOAL_VIEW, { type: 0, viewStart: [...GOAL_VIEW.viewStart], viewEnd: [...GOAL_VIEW.viewEnd] });
  kmp.CAME.push(op, goal);
  kmp.extras.CAME = 0;
  addReplayCameras(kmp);
  }

  return {
    verts: Float32Array.from(verts),
    flags: Uint16Array.from(flags),
    kmp,
    model: { tris: model, materials: usedMaterials(materials, model, street) },
    lamps: lamps.count,
    boosts: [...boost].map((i) => ({ t: i / n, pos: [...frames[i].c], yaw: yaw(...frames[i].t) })),
    itemBoxes,
    length,
    shortcuts: shortcuts.map(({ i, j, length: size }) => ({ from: i / n, to: j / n, length: size })),
    shortcutProblems, shortcutNotes,
    shortcutCrossesStart,
    sceneryFiles: [...new Map(scenery.map(({ kind }) => [kind.file, { file: kind.file, track: kind.track, id: kind.id }])).values()],
  };
}

export const MODEL_MATERIALS = trackMaterials();

// The materials the model uses: those only some tracks have (ice, lamps...) are left out of the others.
function usedMaterials(materials, tris, all = false) {
  const used = new Set(tris.map((t) => t.mat));
  return Object.fromEntries(Object.entries(materials).filter(([role]) => used.has(role) || (!all && !MATERIAL_ROLES[role]?.optional)));
}
