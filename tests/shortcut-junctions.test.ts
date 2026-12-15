// Track generator: where a shortcut leaves and rejoins the main road. One surface at every place,
// also on hills and tilted bends, and walls that meet without standing across a road.
import { expect, test } from "bun:test";
import { DEFAULT_PARAMS, PRESETS, generateTrack, roadFrames, trackSamples } from "../web/js/editor/trackgen.js";
import { Footprint, wallSpans } from "../web/js/editor/road-junctions.js";

const WALL = 12, FALL = 16;
const oval = () => PRESETS.Oval().map((p: any) => ({ ...p, w: 1 }));
const rolling = () => oval().map((p: any, i: number) => ({ ...p, y: i ? [0, 1200, 2400, 900][i % 4] : 0, ...(i % 3 === 2 ? { bank: 15 } : {}) }));
const heightAt = (v: ArrayLike<number>, x: number, z: number) => {
  const d = (v[3] - v[0]) * (v[8] - v[2]) - (v[6] - v[0]) * (v[5] - v[2]);
  const s = ((x - v[0]) * (v[8] - v[2]) - (v[6] - v[0]) * (z - v[2])) / d, t = ((v[3] - v[0]) * (z - v[2]) - (x - v[0]) * (v[5] - v[2])) / d;
  return s > .001 && t > .001 && s + t < .999 ? v[1] + s * (v[4] - v[1]) + t * (v[7] - v[1]) : null;
};
const faces = (track: any, want: (kind: number) => boolean) => {
  const found: number[][] = [];
  for (let i = 0; i < track.flags.length; i++) if (want(track.flags[i] & 31)) found.push([...track.verts.slice(i * 9, i * 9 + 9)]);
  return found;
};

// Places within the shortcut's road where a second surface lies just over or under the first.
function doubled(track: any, branch: any[]) {
  const floors = faces(track, (kind) => kind !== WALL && kind !== FALL);
  let count = 0, looked = 0;
  for (const f of branch) for (const across of [-1.2, -.95, -.5, .03, .5, .95, 1.2]) {
    const x = f.c[0] + f.left[0] * f.half * across + 3.7, z = f.c[2] + f.left[1] * f.half * across + 5.3;
    const heights = floors.map((v) => heightAt(v, x, z)).filter((y): y is number => y !== null).sort((a, b) => a - b);
    looked++;
    if (heights.some((y, i) => i > 0 && y - heights[i - 1] < 500)) count++;
  }
  expect(looked).toBeGreaterThan(100);
  return count;
}
// The shortcut's own centre line, found again from the track that was built.
async function branchFrames(points: any[], params: any) {
  const { buildShortcuts } = await import("../web/js/editor/track-branches.js");
  const { samples, sampleStep, heightOffset } = trackSamples(points, params);
  const P = { ...params, step: sampleStep, heightOffset }, frames = roadFrames(samples, P);
  return { frames, shortcuts: buildShortcuts(frames, P).shortcuts };
}

const LAYOUTS: [string, () => any[], any[]][] = [
  ["flat", oval, [{ from: .3, to: .45, via: [{ x: 11000, z: 6000 }] }]],
  ["hills and tilted bends", rolling, [{ from: .3, to: .45, via: [{ x: 11000, z: 6000 }] }]],
  ["two leaving from one place", rolling, [{ from: .3, to: .45, via: [] }, { from: .3, to: .6, via: [] }]],
];
for (const [name, points, shortcuts] of LAYOUTS) {
  test(`a shortcut and the main road never lie on each other: ${name}`, async () => {
    const params = { ...DEFAULT_PARAMS, scenery: "none", shortcuts };
    const track = generateTrack(points(), params), built = await branchFrames(points(), params);
    expect(track.shortcuts).toHaveLength(shortcuts.length);
    for (const s of built.shortcuts) expect(doubled(track, s.frames)).toBe(0);
  });
}

test("a shortcut starts and ends on the main road's surface, and its ramps can be climbed", async () => {
  const params = { ...DEFAULT_PARAMS, shortcuts: LAYOUTS[0][2] };
  const { frames, shortcuts: [s] } = await branchFrames(rolling(), params);
  for (const [end, main] of [[s.frames[0], frames[s.i]], [s.frames.at(-1), frames[s.j]]]) {
    expect(Math.abs(end.c[1] - main.c[1])).toBeLessThan(30);
  }
  for (let i = 1; i < s.frames.length; i++) {
    const a = s.frames[i - 1].c, b = s.frames[i].c;
    expect(Math.abs(b[1] - a[1]) / Math.hypot(b[0] - a[0], b[2] - a[2])).toBeLessThan(.4);
  }
});

test("walls open exactly across the shortcut and close at its corners", () => {
  const params = { ...DEFAULT_PARAMS, scenery: "none", wallHeight: 300 };
  for (const shortcuts of [LAYOUTS[0][2], []]) {
    const track = generateTrack(rolling(), { ...params, shortcuts });
    const floors = faces(track, (kind) => kind !== WALL && kind !== FALL), walls = faces(track, (kind) => kind === WALL);
    expect(walls.length).toBeGreaterThan(0);
    // The foot of each wall: the side of the triangle whose third corner stands right above one end.
    const feet: number[][][] = [];
    for (const v of walls) {
      const corner = [0, 1, 2].map((k) => v.slice(k * 3, k * 3 + 3));
      const same = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[2] - q[2]) < .01;
      for (let k = 0; k < 3; k++) {
        const a = corner[k], b = corner[(k + 1) % 3], c = corner[(k + 2) % 3];
        if (same(a, b) || !(same(a, c) || same(b, c))) continue;
        const under = same(a, c) ? a : b, other = same(a, c) ? b : a;
        if (c[1] > under[1] + 1 && Math.abs(other[1] - under[1]) < Math.abs(other[1] - c[1])) feet.push([a, b]);
      }
    }
    expect(feet.length).toBeGreaterThan(0);
    const ends = feet.flat();
    for (const p of ends) expect(ends.filter((q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 8).length).toBeGreaterThan(1);
    // No road on both sides of a wall.
    let across = 0;
    for (const [a, b] of feet) {
      const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2, z = (a[2] + b[2]) / 2, length = Math.hypot(b[0] - a[0], b[2] - a[2]);
      const road = (k: number) => floors.some((v) => { const h = heightAt(v, x + (b[2] - a[2]) / length * k, z - (b[0] - a[0]) / length * k); return h !== null && Math.abs(h - y) < 120; });
      if (length > 100 && road(40) && road(-40)) across++;
    }
    expect(across).toBe(0);
  }
});

test("the low edge of a tilted road stays above the ground", () => {
  const points = oval();
  for (const p of points.slice(3, 10)) p.bank = 30;
  const track = generateTrack(points, { ...DEFAULT_PARAMS, scenery: "none" });
  const frames = roadFrames(trackSamples(points, DEFAULT_PARAMS).samples, DEFAULT_PARAMS);
  const ground = Math.min(...faces(track, () => true).map((v) => Math.min(v[1], v[4], v[7])));
  expect(Math.min(...frames.flatMap((f: any) => [f.LO[1], f.RO[1]]))).toBeGreaterThan(ground);
});

// Drives along a shortcut in five lanes: places where the ground is not the shortcut's own surface
// (a step), and places where another road lies just over it.
async function drive(points: any[], params: any) {
  const { frameAcross } = await import("../web/js/editor/track-branches.js");
  const track = generateTrack(points, params), { shortcuts } = await branchFrames(points, params);
  const cells = new Map<string, number[][]>();
  for (const v of faces(track, (kind) => kind !== WALL && kind !== FALL)) {
    const xs = [v[0], v[3], v[6]], zs = [v[2], v[5], v[8]];
    if (Math.max(...xs) - Math.min(...xs) > 20000) continue; // the ground
    for (let x = Math.floor(Math.min(...xs) / 500); x <= Math.max(...xs) / 500; x++) for (let z = Math.floor(Math.min(...zs) / 500); z <= Math.max(...zs) / 500; z++) {
      const key = `${x},${z}`; if (!cells.has(key)) cells.set(key, []); cells.get(key)!.push(v);
    }
  }
  let steps = 0, buried = 0, folds = 0, looked = 0, steepest = 0;
  for (const { frames } of shortcuts) for (let i = 0; i + 1 < frames.length; i++) {
    const a = frames[i], b = frames[i + 1];
    steepest = Math.max(steepest, Math.abs(b.c[1] - a.c[1]) / Math.hypot(b.c[0] - a.c[0], b.c[2] - a.c[2]));
    for (const edge of ["L", "R"]) if ((b[edge][0] - a[edge][0]) * a.t[0] + (b[edge][2] - a[edge][2]) * a.t[1] < 0) folds++;
    for (const u of [.08, .28, .51, .72, .92]) for (const f of [.13, .61]) {
      const p = frameAcross(a, u), q = frameAcross(b, u), [x, y, z] = p.map((v: number, k: number) => v + (q[k] - v) * f);
      const heights = (cells.get(`${Math.floor(x / 500)},${Math.floor(z / 500)}`) || []).map((v) => heightAt(v, x, z)).filter((h): h is number => h !== null);
      if (!heights.length) continue; // on the line between two faces
      looked++;
      if (Math.min(...heights.map((h) => Math.abs(h - y))) > 25) steps++;
      if (heights.some((h) => h > y + 30 && h < y + 300)) buried++;
    }
  }
  expect(looked).toBeGreaterThan(200);
  return { built: shortcuts.length, steps, buried, folds, steepest };
}

test("a shortcut with its own height climbs off the main road, or goes down under it, without steps", async () => {
  const raised = () => oval().map((p: any) => ({ ...p, y: 2500 }));
  for (const [points, height, sign] of [[oval, 1500, "up"], [raised, 0, "down"]] as const) {
    const params = { ...DEFAULT_PARAMS, scenery: "none", autoBridges: false, shortcuts: [{ from: .18, to: .42, via: [], height }] };
    const driven = await drive(points(), params);
    expect(driven).toMatchObject({ built: 1, steps: 0, buried: 0, folds: 0 });
    expect(driven.steepest).toBeLessThan(.4);
    const { shortcuts: [s] } = await branchFrames(points(), params);
    expect(s.frames.some((f: any) => f.meets === sign)).toBe(true);
    // It starts and ends on the road.
    expect(s.frames[0].meets).toBe("level");
    expect(s.frames.at(-2).meets).toBe("level");
  }
});

test("a shortcut with its own height drawn over the road runs beside it: its ramps take none of it", async () => {
  // Straight from end to end, these follow the bend of the main road.
  for (const [height, reached] of [[700, true], [1500, true], [6000, false]] as const) for (const [from, to] of [[.18, .42], [.3, .48]]) {
    const params = { ...DEFAULT_PARAMS, scenery: "none", shortcuts: [{ from, to, via: [], height }] };
    const track = generateTrack(oval(), params), { frames, shortcuts } = await branchFrames(oval(), params);
    if (!shortcuts.length) { expect(track.shortcutProblems[0]).toMatch(/too short to reach height/); continue; }
    const [{ frames: branch }] = shortcuts;
    for (const f of branch) for (const p of [f.L, f.c, f.R]) {
      const under = frames.find((g: any) => Math.abs((p[0] - g.c[0]) * g.t[0] + (p[2] - g.c[2]) * g.t[1]) <= DEFAULT_PARAMS.step * .6
        && Math.abs((p[0] - g.c[0]) * g.left[0] + (p[2] - g.c[2]) * g.left[1]) < g.half - 60);
      if (under) expect(Math.abs(p[1] - under.c[1])).toBeLessThan(25);
    }
    // As high as it fits, and said so when that is less than asked.
    const { heightOffset } = trackSamples(oval(), params), top = Math.max(...branch.map((f: any) => f.c[1])) - heightOffset;
    if (reached && !track.shortcutNotes.length) expect(top).toBeCloseTo(height, 0);
    else { expect(track.shortcutNotes[0]).toMatch(/^S1 reaches height \d+ instead of/); expect(top).toBeLessThan(height); expect(top).toBeGreaterThan(200); }
  }
});

test("a sharp bend in a shortcut is rounded, so its road never folds over itself", async () => {
  for (const via of [[{ x: 0, z: 0 }], [{ x: 2000, z: 2000 }, { x: 2500, z: 5000 }]]) {
    const driven = await drive(oval(), { ...DEFAULT_PARAMS, scenery: "none", shortcuts: [{ from: .3, to: .45, via }] });
    expect(driven).toMatchObject({ built: 1, steps: 0, buried: 0, folds: 0 });
  }
});

test("shortcuts that part or cross meet at one height", async () => {
  for (const shortcuts of [
    [{ from: .3, to: .45, via: [] }, { from: .3, to: .6, via: [] }],
    [{ from: .25, to: .45, via: [{ x: 9000, z: 4000 }] }, { from: .35, to: .6, via: [{ x: 3000, z: 5000 }] }],
  ]) {
    const driven = await drive(rolling(), { ...DEFAULT_PARAMS, scenery: "none", shortcuts });
    expect(driven).toMatchObject({ built: 2, folds: 0 });
    // Crossing on a steep hill may leave a small edge where the ramp just fits.
    expect(driven.steps + driven.buried).toBeLessThan(4);
  }
});

test("a road cuts only what lies at its height", () => {
  const road = new Footprint();
  road.addStretch([-100, 0, 0], [100, 0, 0], [-100, 0, 1000], [100, 0, 1000]);
  const square = (y: number) => [[-500, y, 200], [500, y, 200], [500, y, 800], [-500, y, 800]];
  const size = (polys: number[][][]) => polys.reduce((sum, p) => sum + Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[2] - b[0] * a[2]; }, 0)) / 2, 0);
  expect(size(road.cut(square(0)))).toBeCloseTo(1000 * 600 - 200 * 600, 0);
  expect(road.cut(square(900))).toEqual([square(900)]);
  const spans = wallSpans([-500, 0, 500], [500, 0, 500], [road], 100);
  expect(spans).toHaveLength(2);
  expect(spans[0][1]).toBeCloseTo(.4, 5);
  expect(spans[1][0]).toBeCloseTo(.6, 5);
});
