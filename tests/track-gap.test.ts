import { describe, expect, test } from "bun:test";
import { PRESETS, generateTrack, gapRuns, jumpRamps, jumpZone, layoutIssues, segmentZones } from "../web/js/editor/trackgen.js";
import { trackMaterials } from "../web/js/editor/track-styles.js";
import { generatedSurface } from "../src/generated-textures.ts";

const oval = () => PRESETS.Oval().map((p: any) => ({ ...p, w: p.w ?? 1 }));
const base = { trickable: false, boostPads: 0, itemRows: 0, scenery: "none" };
const floor = (t: any) => {
  const tris: number[][] = [];
  for (let k = 0; k < t.flags.length; k++) if ((t.flags[k] & 0x1f) <= 0x07 || (t.flags[k] & 0x1f) === 0x17) tris.push(Array.from(t.verts.subarray(k * 9, k * 9 + 9)));
  return tris;
};
// Whether a drivable triangle lies under (x, z).
const over = (tris: number[][], x: number, z: number) => tris.some((t) => {
  const s = (ax: number, az: number, bx: number, bz: number) => (bx - ax) * (z - az) - (bz - az) * (x - ax);
  const a = s(t[0], t[2], t[3], t[5]), b = s(t[3], t[5], t[6], t[8]), c = s(t[6], t[8], t[0], t[2]);
  return (a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0);
});

describe("gaps, trick ramps and filled sides in the track creator", () => {
  test("runs of cut segments, also across the start of a closed road", () => {
    expect(gapRuns([false, true, true, false, true], false)).toEqual([[1, 2], [4, 1]]);
    expect(gapRuns([true, false, false, true], true)).toEqual([[3, 2]]);
    expect(gapRuns([false, false], true)).toEqual([]);
  });

  test("a gap has no road, its run-up is trickable, and nothing respawns or floats over it", () => {
    const whole = generateTrack(oval(), base);
    const zones = [{ kind: "gap", from: 0.45, to: 0.5 }];
    const cut = generateTrack(oval(), { ...base, zones, itemBoxPositions: [{ t: 0.475, offset: 0 }, { t: 0.2, offset: 0 }] });
    const road = floor(cut);
    expect(road.length).toBeLessThan(floor(whole).length);
    // The middle of the gap: no road under it; the road goes on after it.
    const middle = cut.kmp.ENPT[0].points.find((p: any) => !over(road, p.pos[0], p.pos[2]));
    expect(middle).toBeTruthy();
    // Trickable only on the run-up (tricks are off for the rest of the road here).
    expect([...cut.flags].some((f) => (f & 0x2000) !== 0)).toBe(true);
    expect([...whole.flags].some((f) => (f & 0x2000) !== 0)).toBe(false);
    // Every respawn point has road under it; the box over the gap is left out.
    for (const j of cut.kmp.JGPT) expect(over(road, j.pos[0], j.pos[2])).toBe(true);
    expect(cut.kmp.GOBJ.filter((o: any) => o.objectId === 0x65).length).toBe(1);
  });

  test("a trick ramp zone is trickable road", () => {
    const t = generateTrack(oval(), { ...base, zones: [{ kind: "trick", from: 0.3, to: 0.32 }] });
    expect([...t.flags].filter((f) => (f & 0x2000) !== 0).length).toBeGreaterThan(0);
    expect([...t.flags].every((f) => (f & 0x2000) === 0 || (f & 0x1f) === 0)).toBe(true);
  });

  test("a raised road is filled down to the ground in place of pillars", () => {
    const raised = oval().map((p: any, i: number) => ({ ...p, y: i >= 3 && i <= 8 ? 2500 : 0 }));
    const pillars = generateTrack(raised, base), filled = generateTrack(raised, { ...base, fillSides: true });
    const walls = (t: any) => [...t.flags].filter((f) => (f & 0x1f) === 0x0c).length;
    expect(pillars.model.tris.some((m: any) => m.mat === "support")).toBe(true);
    expect(filled.model.tris.some((m: any) => m.mat === "support")).toBe(false);
    expect(walls(filled)).toBeGreaterThan(walls(pillars));
    // The filled sides reach the ground under the raised part (about 2500 below its deck).
    const tallest = (t: any) => Math.max(...t.model.tris.filter((m: any) => m.mat === "foundation").map((m: any) => Math.max(m.v[1], m.v[4], m.v[7]) - Math.min(m.v[1], m.v[4], m.v[7])));
    expect(tallest(filled)).toBeGreaterThan(2000);
    expect(tallest(pillars)).toBeLessThan(1000);
  });

  test("the Check stops a gap on the start and warns about a far side higher than the jump", () => {
    const onStart = layoutIssues(oval(), { ...base, zones: [{ kind: "gap", from: 0, to: 0.02 }] });
    expect(onStart.some((i: any) => i.level === "error" && /starting grid/.test(i.message))).toBe(true);
    const up = oval().map((p: any, i: number) => ({ ...p, y: i >= 6 && i <= 8 ? 1500 : 0 }));
    const issues = layoutIssues(up, { ...base, zones: [{ kind: "gap", from: 0.44, to: 0.47 }] });
    expect(issues.some((i: any) => i.level === "warning" && /far side of a gap is higher/.test(i.message))).toBe(true);
    const fine = layoutIssues(oval(), { ...base, zones: [{ kind: "gap", from: 0.45, to: 0.46 }] });
    expect(fine.some((i: any) => /gap/i.test(i.message))).toBe(false);
  });
});

test("a jump placed with a click is whole segments around it, never long enough for Check to complain", () => {
  for (const closed of [true, false]) for (const samples of [40, 97, 250, 401]) for (const step of [150, 380, 401, 700, 2000]) {
    const segments = closed ? samples : samples - 1;
    for (const t of [0, .001, .25, .4999, .77, .999, 1]) {
      const zone = jumpZone(t, samples, segments * step, closed), { gap } = segmentZones([{ ...zone, kind: "gap" }], segments, closed);
      const runs = gapRuns(gap, closed), length = runs[0]?.[1] * step;
      expect(runs.length).toBe(1);
      expect(runs[0][1] === 1 || length <= 1200).toBe(true);
      const at = Math.min(segments - 1, Math.floor(t * segments)), near = [-1, 0, 1].some((k) => gap[(at + k + segments) % segments]);
      expect(near).toBe(true);
    }
  }
});

describe("ramps", () => {
  // The faces of the collision with their normals.
  const faces = (t: any) => Array.from(t.flags as Uint16Array, (flag, k) => {
    const v = Array.from(t.verts.subarray(k * 9, k * 9 + 9) as Float32Array), a = [v[3] - v[0], v[4] - v[1], v[5] - v[2]], b = [v[6] - v[0], v[7] - v[1], v[8] - v[2]];
    const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...c) || 1;
    return { flag, v, normal: c.map((x) => x / l), middle: [0, 1, 2].map((q) => (v[q] + v[q + 3] + v[q + 6]) / 3) };
  });
  const flatOval = { ...base, walls: false };

  test("a trick ramp rises from the road to its height, with solid sides and end facing out", () => {
    // At 50% of the oval the road is straight and level (point 6), driven towards -x.
    const zones = [{ kind: "trick", from: .5, to: .5104 }], plain = faces(generateTrack(oval(), flatOval)), t = generateTrack(oval(), { ...flatOval, zones, rampHeight: 300 }), all = faces(t);
    const road = Math.max(...plain.filter((f) => (f.flag & 0x1f) === 0).map((f) => Math.max(f.v[1], f.v[4], f.v[7])));
    const ramp = all.filter((f) => f.flag === 0x2000);
    expect(ramp.length).toBeGreaterThan(1);
    expect(Math.max(...ramp.flatMap((f) => [f.v[1], f.v[4], f.v[7]])) - road).toBeCloseTo(300, 0);
    expect(Math.min(...ramp.flatMap((f) => [f.v[1], f.v[4], f.v[7]])) - road).toBeCloseTo(0, 0);
    expect(ramp.every((f) => f.normal[1] > .9)).toBe(true); // drivable, not a wall
    // New walls: the sides look away from the middle of the ramp, the end looks forward (-x).
    const center = [0, 1, 2].map((q) => ramp.reduce((s, f) => s + f.middle[q], 0) / ramp.length);
    const walls = all.filter((f) => (f.flag & 0x1f) === 0x0c);
    expect(plain.some((f) => (f.flag & 0x1f) === 0x0c)).toBe(false);
    expect(walls.length).toBeGreaterThan(4);
    for (const w of walls) expect((w.middle[0] - center[0]) * w.normal[0] + (w.middle[2] - center[2]) * w.normal[2]).toBeGreaterThan(0);
    expect(walls.some((w) => w.normal[0] < -.9)).toBe(true);
    expect(walls.some((w) => w.normal[2] > .9) && walls.some((w) => w.normal[2] < -.9)).toBe(true);
  });

  test("a gap has a ramp before it, the routes go over it, and karts respawn with room to jump again", () => {
    const zones = [{ kind: "gap", from: .5, to: .5104 }];
    const t = generateTrack(oval(), { ...flatOval, zones, rampHeight: 400 }), plain = generateTrack(oval(), flatOval);
    const ramp = faces(t).filter((f) => f.flag === 0x2000), ys = ramp.flatMap((f) => [f.v[1], f.v[4], f.v[7]]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(400, 0);
    const lifted = t.kmp.ENPT[0].points.filter((p: any, i: number) => p.pos[1] > plain.kmp.ENPT[0].points[i].pos[1] + 1);
    expect(lifted.length).toBeGreaterThan(0);
    // The gap begins at x = 0 on the far straight, driven towards -x: nothing respawns just before it.
    const edge = Math.min(...ramp.flatMap((f) => [f.v[0], f.v[3], f.v[6]]));
    for (const j of t.kmp.JGPT) if (j.pos[2] > 5000 && j.pos[0] > edge) expect(j.pos[0] - edge).toBeGreaterThan(3000);
  });

  test("ramps stay off the start line, join a trick zone to the gap after it, and are capped in slope", () => {
    const segs = (list: any[], n = 40) => segmentZones(list, n, true), lengths = new Array(40).fill(400);
    const joined = jumpRamps(segs([{ kind: "trick", from: .4, to: .5 }, { kind: "gap", from: .5, to: .55 }]), lengths, 300);
    expect([...joined.on].sort((a, b) => a - b)).toEqual([17, 18, 19]);
    expect(joined.high[19]).toBeCloseTo(300);
    expect(joined.low[18]).toBeCloseTo(joined.high[17]);
    // A gap right after the start line: only what is after the line rises, no steeper than 1 in 2.
    const short = jumpRamps(segs([{ kind: "gap", from: 2 / 40, to: 4 / 40 }]), lengths, 600, true, new Set([0]));
    expect([...short.on]).toEqual([1]);
    expect(short.high[1]).toBe(200);
    expect(jumpRamps(segs([{ kind: "ice", from: .2, to: .4 }]), lengths, 300).on.size).toBe(0);
    const issues = layoutIssues(oval(), { ...base, zones: [{ kind: "trick", from: .97, to: .985 }] });
    expect(issues.some((i: any) => i.level === "error" && /ramp is on the starting grid/.test(i.message))).toBe(true);
  });

  test("ramps have textures of their own, one picture over the whole ramp with its top at the high end", () => {
    const zones = [{ kind: "trick", from: .5, to: .5104 }], ramp = (params: any) => generateTrack(oval(), { ...flatOval, zones, ...params }).model;
    const model = ramp({}), top = model.tris.filter((t: any) => t.mat === "ramp"), sides = model.tris.filter((t: any) => t.mat === "rampside");
    expect(top.length).toBeGreaterThan(1);
    expect(sides.length).toBeGreaterThan(6);
    const corners = (tris: any[]) => tris.flatMap((t: any) => [0, 1, 2].map((k) => ({ y: t.v[k * 3 + 1], u: t.uv[k * 2], v: t.uv[k * 2 + 1] })));
    const points = corners(top), ys = points.map((p: any) => p.y), low = Math.min(...ys), high = Math.max(...ys);
    for (const p of points) expect(p.v).toBeCloseTo((p.y - low) / (high - low), 3);
    expect([Math.min(...points.map((p: any) => p.u)), Math.max(...points.map((p: any) => p.u))]).toEqual([0, 1]);
    // The rails stand a little above the ramp; the sides' picture never goes past its edges.
    expect(Math.max(...corners(sides).map((p: any) => p.y))).toBeCloseTo(high + 45, 0);
    for (const p of corners(sides)) { expect(p.v).toBeGreaterThan(-.001); expect(p.v).toBeLessThan(1.001); }
    // Another surface keeps its proportions, a picture of one's own covers the ramp.
    const reach = (m: any) => Math.max(...corners(m.tris.filter((t: any) => t.mat === "ramp")).map((p: any) => p.v));
    expect(reach(ramp({ textures: { ramp: { surface: "dirt" } } }))).toBeLessThan(.6);
    expect(reach(ramp({ textures: { ramp: { image: "data:image/png;base64,AA==" } } }))).toBeCloseTo(1, 5);
    expect(model.materials.ramp.surface).toBe("ramp");
    expect(ramp({ style: "rally" }).materials.ramp.surface).toBe("woodramp");
    expect(generateTrack(oval(), flatOval).model.materials.ramp).toBeUndefined();
    expect(trackMaterials({ textures: { ramp: { surface: "ice" } } }).curb.surface).toBe("curb");
    for (const surface of ["ramp", "woodramp", "rampside", "planks"] as const) {
      const tile = generatedSurface(surface);
      expect(tile.rgba.length).toBe(tile.width * tile.height * 4);
      expect(Math.log2(tile.width) % 1).toBe(0);
    }
  });

  test("Check compares a gap with how far its ramp throws a slow kart", () => {
    const at = (to: number, rampHeight: number) => layoutIssues(oval(), { ...base, rampHeight, zones: [{ kind: "gap", from: .5, to }] }).filter((i: any) => /too long for its ramp/.test(i.message)).length;
    expect(at(.5104, 300)).toBe(0);
    expect(at(.56, 300)).toBe(1);
    expect(at(.522, 100)).toBe(1);
    expect(at(.522, 600)).toBe(0);
  });
});
