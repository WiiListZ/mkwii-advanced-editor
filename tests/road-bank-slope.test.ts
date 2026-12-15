// Track generator: each control point's steepest slope and tilt across.
import { expect, test } from "bun:test";
import { DEFAULT_PARAMS, PRESETS, TEMPLATES, generateTrack, layoutIssues, reverseLayout, roadFrames, trackSamples } from "../web/js/editor/trackgen.js";

const oval = () => PRESETS.Oval().map((p: any) => ({ ...p, w: 1 }));
const hill = (extra: any = {}) => oval().map((p: any, i: number, all: any[]) => {
  const k = Math.floor(all.length / 2);
  return i === k ? { ...p, y: 3000, ...extra } : Math.abs(i - k) === 1 ? { ...p, ...extra } : p;
});
const steepest = (points: any[]) => {
  const { samples } = trackSamples(points, DEFAULT_PARAMS);
  let most = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = samples[i], b = samples[(i + 1) % samples.length];
    most = Math.max(most, Math.abs(b[1] - a[1]) / Math.hypot(b[0] - a[0], b[2] - a[2]));
  }
  return most;
};
const top = (points: any[]) => { const { samples, heightOffset } = trackSamples(points, DEFAULT_PARAMS); return Math.max(...samples.map((s: any) => s[1])) - heightOffset; };

test("a point's steepest slope sets how steep the road climbs there", () => {
  expect(steepest(hill())).toBeCloseTo(.2, 2);
  expect(steepest(hill({ slope: 20 }))).toBeCloseTo(.2, 2);
  expect(steepest(hill({ slope: 40 }))).toBeGreaterThan(.3);
  expect(steepest(hill({ slope: 40 }))).toBeLessThanOrEqual(.401);
  expect(steepest(hill({ slope: 5 }))).toBeLessThan(.2);
  // Steeper reaches higher over the same distance, gentler less high.
  expect(top(hill({ slope: 40 }))).toBeGreaterThan(top(hill()));
  expect(top(hill({ slope: 5 }))).toBeLessThan(top(hill()));
  // Out of range values are kept within 5–40%.
  expect(steepest(hill({ slope: 90 }))).toBeLessThanOrEqual(.401);
});

test("a height the road cannot reach is pointed out", () => {
  const issue = layoutIssues(hill({ slope: 5 }), DEFAULT_PARAMS).find((i: any) => /not reach/.test(i.message));
  expect(issue?.level).toBe("info");
  expect(issue?.at.length).toBeGreaterThan(0);
  expect(layoutIssues(oval(), DEFAULT_PARAMS).some((i: any) => /not reach/.test(i.message))).toBe(false);
});

test("a point's tilt banks the road across, and the start grid stays flat", () => {
  const points = oval();
  const k = Math.floor(points.length / 2);
  points[k].bank = 20;
  const frames = roadFrames(trackSamples(points, DEFAULT_PARAMS).samples, DEFAULT_PARAMS);
  const most = frames.reduce((b: any, f: any) => Math.abs(f.tilt) > Math.abs(b.tilt) ? f : b);
  expect(Math.atan(most.tilt) * 180 / Math.PI).toBeCloseTo(20, 0);
  // Positive raises the left edge, by the tilt over the road's width.
  expect(most.L[1] - most.R[1]).toBeCloseTo((most.hl + most.hr) * most.tilt, 0);
  expect(most.L[1]).toBeGreaterThan(most.c[1]);
  expect(frames[0].tilt).toBe(0);
  // A flat layout stays exactly flat.
  expect(roadFrames(trackSamples(oval(), DEFAULT_PARAMS).samples, DEFAULT_PARAMS).every((f: any) => f.tilt === 0)).toBe(true);
  // Driven the other way, the other edge is the high one.
  expect(reverseLayout(points).find((p: any) => p.bank)?.bank).toBe(-20);
});

test("item boxes on a banked road sit on its surface", () => {
  const points = oval();
  for (const p of points.slice(3, 10)) p.bank = -15;
  const track = generateTrack(points, { ...DEFAULT_PARAMS, itemRows: 2 });
  const frames = roadFrames(trackSamples(points, DEFAULT_PARAMS).samples, DEFAULT_PARAMS);
  const tilted = frames.filter((f: any) => f.tilt);
  expect(tilted.length).toBeGreaterThan(0);
  const boxes = track.kmp.GOBJ.filter((o: any) => o.objectId === 0x65);
  expect(boxes.length).toBeGreaterThan(0);
  for (const box of boxes) {
    const f = frames.reduce((b: any, g: any) => Math.hypot(g.c[0] - box.pos[0], g.c[2] - box.pos[2]) < Math.hypot(b.c[0] - box.pos[0], b.c[2] - box.pos[2]) ? g : b);
    const across = (box.pos[0] - f.c[0]) * f.left[0] + (box.pos[2] - f.c[2]) * f.left[1];
    expect(Math.abs(box.pos[1] - (f.c[1] + across * f.tilt))).toBeLessThan(120);
  }
});

test("templates and Random vary widths, slopes and tilts, and only where they make sense", () => {
  const layouts: [string, any[], any][] = Object.entries(TEMPLATES).map(([name, t]: [string, any]) => [name, t.points(), t.params]);
  for (let i = 0; i < 8; i++) layouts.push([`Random ${i}`, PRESETS.Random(), DEFAULT_PARAMS]);
  for (const [name, points, params] of layouts) {
    const differ = (key: string) => new Set(points.map((p: any) => p[key] ?? 0)).size;
    expect(`${name}: ${differ("w") > 1} ${differ("slope") > 1} ${differ("bank") > 1}`).toBe(`${name}: true true true`);
    for (const p of points) { expect(p.w).toBeGreaterThanOrEqual(.7); expect(p.w).toBeLessThanOrEqual(1.5); expect(Math.abs(p.bank || 0)).toBeLessThanOrEqual(20); }
    // The start line is flat across and at least at full width.
    expect(points[0].bank || 0).toBe(0);
    expect(points[0].w).toBeGreaterThanOrEqual(1);
    // Tilts raise the outside edge: the left one (positive) where the road turns right.
    points.forEach((p: any, i: number) => {
      if (Math.abs(p.bank || 0) < 6) return;
      const a = points[(i - 1 + points.length) % points.length], b = points[(i + 1) % points.length];
      const right = (b.x - p.x) * (p.z - a.z) - (b.z - p.z) * (p.x - a.x);
      expect(Math.sign(p.bank)).toBe(-Math.sign(right) || 0);
    });
    expect(layoutIssues(points, params).filter((i: any) => i.level !== "info")).toEqual([]);
    expect(generateTrack(points, params).model.tris.length).toBeGreaterThan(100);
  }
});
