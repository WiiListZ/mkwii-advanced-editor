import { expect, test } from "bun:test";
import { PRESETS, SURFACE_ZONES, generateTrack, layoutIssues, pointsFromStroke, sampleSpline, segmentZones, trackSamples } from "../web/js/editor/trackgen.js";
import { layoutBounds, mirrorLayout, nearestLayoutSegment, rotateLayout, smoothLayout, subdivideLayout } from "../web/js/editor/layout-points.js";
import { buildKCL, parseKCL } from "../web/js/formats/kcl.js";

const road = [{ x: 0, y: 500, z: 0 }, { x: 8000, y: 900, z: 2000 }, { x: 16000, y: 2000, z: -3000 }, { x: 24000, y: 2000, z: 0 }];
const street = { street: true, open: true, boostPads: 0, itemRows: 0 };
const types = (flags: Uint16Array) => new Set([...flags].map((f) => f & 0x1F));

test("an open road runs from its first point to its last, at their own heights", () => {
  const { samples } = sampleSpline(road, 400, undefined, true);
  expect(samples[0].slice(0, 3)).toEqual([0, 500, 0]);
  expect(samples.at(-1)!.slice(0, 3).map(Math.round)).toEqual([24000, 2000, 0]);
  const built = trackSamples(road, street);
  expect(built.heightOffset).toBe(0);
  expect(Math.round(built.samples[0][1])).toBe(500);
  expect(Math.round(built.samples.at(-1)![1])).toBe(2000);
});

test("a road added to a track has no start, checkpoints, routes, cameras, ground or fall boundary", () => {
  const out = generateTrack(road, street);
  for (const section of ["KTPT", "CKPT", "ENPT", "ITPT", "JGPT", "CAME", "POTI"]) expect(out.kmp[section].length).toBe(0);
  expect(out.kmp.GOBJ.length).toBe(0);
  const kinds = types(out.flags);
  expect(kinds.has(0x10)).toBe(false);
  expect(out.model.tris.some((t: any) => t.mat === "startline" || t.mat === "terrain")).toBe(false);
  expect(Object.keys(out.model.materials).sort()).toEqual([...new Set(out.model.tris.map((t: any) => t.mat))].sort());
  // Its two ends are closed by the side of its deck.
  const upright = (t: any) => { const v = t.v, a = [v[3] - v[0], v[4] - v[1], v[5] - v[2]], b = [v[6] - v[0], v[7] - v[1], v[8] - v[2]]; const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; return Math.abs(n[1]) < .05 * Math.hypot(...n); };
  const near = (t: any, x: number, z: number) => Math.hypot((t.v[0] + t.v[3] + t.v[6]) / 3 - x, (t.v[2] + t.v[5] + t.v[8]) / 3 - z) < 2000;
  for (const [x, z] of [[0, 0], [24000, 0]]) expect(out.model.tris.filter((t: any) => t.mat === "foundation" && upright(t) && near(t, x, z)).length).toBe(4);
  expect(layoutIssues(road, street)).toEqual([]);
  expect(layoutIssues(road.slice(0, 1), street)[0].level).toBe("error");
});

test("a street keeps a closed ring as a loop without a start line", () => {
  const ring = PRESETS.Oval();
  const out = generateTrack(ring, { street: true, open: false });
  expect(out.kmp.KTPT.length).toBe(0);
  expect(out.model.tris.some((t: any) => t.mat === "startline")).toBe(false);
  expect(out.model.tris.filter((t: any) => t.mat === "road").length).toBeGreaterThan(100);
});

test("surface zones change the road's collision and look where they are", () => {
  const zones = segmentZones([{ from: .2, to: .4, kind: "ice" }, { from: .9, to: .1, kind: "mud" }, { from: .5, to: .6, kind: "tunnel" }, { from: .3, to: .35, kind: "lava" }], 100, true);
  expect(zones.road[25]).toBe(SURFACE_ZONES.ice);
  expect(zones.road[95]).toBe(SURFACE_ZONES.mud);
  expect(zones.road[5]).toBe(SURFACE_ZONES.mud);
  expect(zones.road[50]).toBe(null);
  expect(zones.tunnel[55]).toBe(true);
  expect(zones.verges[32]).toBe(SURFACE_ZONES.lava);
  // On an open road, from > to is the same stretch the other way round.
  expect(segmentZones([{ from: .4, to: .2, kind: "ice" }], 100, false).road.filter(Boolean).length).toBe(20);

  const out = generateTrack(road, { ...street, zones: [{ from: .1, to: .3, kind: "ice" }, { from: .4, to: .5, kind: "ramp" }, { from: .6, to: .9, kind: "tunnel" }, { from: .1, to: .3, kind: "lava" }] });
  const kinds = types(out.flags);
  for (const type of [0x05, 0x07, 0x0A, 0x0C]) expect(kinds.has(type)).toBe(true);
  for (const mat of ["ice", "lava"]) expect(out.model.tris.some((t: any) => t.mat === mat)).toBe(true);
  // The tunnel's roof: collision facing down, high above the road.
  const top = Math.max(...out.model.tris.filter((t: any) => t.mat === "road").flatMap((t: any) => [t.v[1], t.v[4], t.v[7]]));
  expect(out.verts.some((v: number, i: number) => i % 3 === 1 && v > top + 1500)).toBe(true);
  // The collision is valid for the game.
  expect(parseKCL(buildKCL(out.verts, out.flags)).count).toBe(out.flags.length);
});

test("a closed track keeps its start line out of a zone and its laps", () => {
  const out = generateTrack(PRESETS.Oval(), { zones: [{ from: .95, to: .05, kind: "mud" }] });
  expect(out.kmp.KTPT.length).toBe(1);
  expect(out.model.tris.some((t: any) => t.mat === "startline")).toBe(true);
  expect(out.model.tris.some((t: any) => t.mat === "mud")).toBe(true);
});

test("street lamps stand on the edges and karts bump into their poles", () => {
  const some = generateTrack(road, { ...street, lamps: "some" }), many = generateTrack(road, { ...street, lamps: "many" });
  expect(some.lamps).toBeGreaterThan(2);
  expect(many.lamps).toBeGreaterThan(some.lamps);
  expect(some.model.tris.some((t: any) => t.mat === "lamp")).toBe(true);
  expect(some.flags.filter((f: number) => f === 0x0C).length).toBeGreaterThan(generateTrack(road, street).flags.filter((f: number) => f === 0x0C).length);
  expect(generateTrack(road, street).lamps).toBe(0);
});

test("weather places the game's own effect objects", () => {
  const snow = generateTrack(road, { ...street, weather: "snow" }).kmp.GOBJ;
  expect(snow.map((o: any) => o.objectId)).toEqual([0x2ef]);
  expect(snow[0].pos).toEqual([0, 0, 0]);
  expect(generateTrack(road, { ...street, weather: "embers" }).kmp.GOBJ.map((o: any) => o.objectId)).toEqual([0x2ee]);
  const leaves = generateTrack(road, { ...street, weather: "leaves" }).kmp.GOBJ;
  expect(leaves.length).toBeGreaterThan(0);
  expect(leaves.every((o: any) => o.objectId === 0x175 && o.scale[0] === 4)).toBe(true);
  expect(generateTrack(PRESETS.Oval(), { weather: "snow" }).kmp.GOBJ.some((o: any) => o.objectId === 0x2ef)).toBe(true);
});

test("pillars under a road added to a track go down to the track's own ground", () => {
  const high = road.map((p) => ({ ...p, y: 6000 }));
  const out = generateTrack(high, { ...street, groundAt: () => 4000 });
  const supports = out.model.tris.filter((t: any) => t.mat === "support");
  expect(supports.length).toBeGreaterThan(0);
  expect(Math.min(...supports.flatMap((t: any) => [t.v[1], t.v[4], t.v[7]]))).toBe(4000);
});

test("item boxes along an open road stay on it", () => {
  const out = generateTrack(road, { ...street, itemBoxPositions: [{ t: 0, offset: 0 }, { t: .999, offset: .5 }] });
  expect(out.itemBoxes.length).toBe(2);
  expect(Math.round(out.itemBoxes[0].pos[0])).toBe(0);
  expect(out.itemBoxes[1].pos[0]).toBeGreaterThan(23000);
});

test("layout tools keep an open road's ends", () => {
  const points = [...road, { x: 30000, y: 2000, z: 4000 }];
  const smooth = smoothLayout(points, 8, true);
  expect(smooth[0]).toEqual(points[0]);
  expect(smooth.at(-1)).toEqual(points.at(-1));
  // No segment from the last point back to the first.
  const hit = nearestLayoutSegment(points, 15000, 2000, true)!;
  expect(hit.segment).toBeLessThan(points.length - 1);
  expect(nearestLayoutSegment(points, 15000, 2000, false)!.segment).toBe(points.length - 1);
});

test("a centre line is painted along the road, and kerbs can be left out", () => {
  const plain = generateTrack(road, street), marking = (out: any) => out.model.tris.filter((t: any) => t.mat === "marking");
  expect(marking(plain).length).toBe(0);
  const solid = marking(generateTrack(road, { ...street, centreLine: "solid" })), dashed = marking(generateTrack(road, { ...street, centreLine: "dashed" }));
  const double = marking(generateTrack(road, { ...street, centreLine: "double" }));
  expect(solid.length).toBeGreaterThan(0);
  const area = (tris: any[]) => tris.reduce((sum, t) => { const v = t.v, a = [v[3] - v[0], v[5] - v[2]], b = [v[6] - v[0], v[8] - v[2]]; return sum + Math.abs(a[0] * b[1] - a[1] * b[0]) / 2; }, 0);
  expect(area(dashed) / area(solid)).toBeGreaterThan(.4);
  expect(area(dashed) / area(solid)).toBeLessThan(.6);
  expect(area(double) / area(solid)).toBeCloseTo(2, 1);
  expect(generateTrack(road, { ...street, kerbs: false }).model.tris.some((t: any) => t.mat === "curb")).toBe(false);
  expect(plain.model.tris.some((t: any) => t.mat === "curb")).toBe(true);
});

test("layout tools: rotate, mirror and more points keep the shape", () => {
  const oval = PRESETS.Oval().map((p: any) => ({ ...p, w: 1 }));
  const turned = rotateLayout(oval, 90);
  expect(Math.round(layoutBounds(turned).width)).toBe(Math.round(layoutBounds(oval).depth));
  const back = rotateLayout(rotateLayout(oval, 30), -30);
  back.forEach((p: any, i: number) => { expect(Math.abs(p.x - oval[i].x)).toBeLessThan(3); expect(Math.abs(p.z - oval[i].z)).toBeLessThan(3); });
  const mirrored = mirrorLayout([{ x: 0, y: 0, z: 0, bank: 10 }, { x: 1000, y: 0, z: 0 }]);
  expect(mirrored.map((p: any) => p.x)).toEqual([1000, 0]);
  expect(mirrored[0].bank).toBe(-10);
  const more = subdivideLayout(oval);
  expect(more.length).toBe(oval.length * 2);
  expect(Math.abs(trackSamples(more).length - trackSamples(oval).length) / trackSamples(oval).length).toBeLessThan(.02);
  expect(subdivideLayout(road, true).length).toBe(road.length * 2 - 1);
});

test("a road kept in the track builds the same collision again, where its matrix put it", async () => {
  const { buildStreet, entryCollision, editTriangles, matchTriangles, streetMatrix, turnedYaw, primitiveName, composeMove } = await import("../web/js/editor/primitive-store.js");
  const params = { ...street, itemRows: 1, walls: true };
  // Its first build looks for the ground under it; the answers are kept and played back.
  const ground: (number | null)[] = [];
  const first = buildStreet(road, params, (_x: number, _z: number, top: number) => top - 3000, ground);
  expect(ground.length).toBeGreaterThan(0);
  const again = buildStreet(road, params, ground);
  expect([...again.verts]).toEqual([...first.verts]);
  expect([...again.flags]).toEqual([...first.flags]);
  // Turned along +X and put at (1000, 200, -500): A's direction (+Z) becomes +X.
  const matrix = streetMatrix([1000, 200, -500], [1, 0]);
  expect(matrix.map((v) => Math.round(v * 1000) / 1000)).toEqual([0, 0, 1, 1000, 0, 1, 0, 200, -1, 0, 0, -500]);
  expect(turnedYaw(matrix, 0)).toBe(90);
  const entry = { id: 3, parts: [], spec: { shape: "street", points: road, params, ground }, collision: 0, matrix };
  expect(primitiveName(entry)).toBe("Road 3");
  const placed = entryCollision(entry);
  expect(placed.length).toBe(first.flags.length);
  expect(placed[0].slice(0, 3).map(Math.round)).toEqual([Math.round(1000 + first.verts[2]), Math.round(200 + first.verts[1]), Math.round(-500 - first.verts[0])]);
  // Put in a collision with each triangle's own flag, then found again there, and after a move.
  const both = editTriangles({ count: 0 }, [], placed, first.flags);
  expect([...both.flags]).toEqual([...first.flags]);
  const kcl = parseKCL(buildKCL(both.verts, both.flags));
  expect(matchTriangles(kcl, placed).length).toBeGreaterThan(placed.length * .95);
  const moved = { ...entry, matrix: composeMove(matrix, { center: [0, 0, 0], translation: [0, 0, 4000] }) };
  expect(entryCollision(moved)[0][2] - placed[0][2]).toBeCloseTo(4000, 3);
});

test("a road drawn by hand stays open: it starts and ends where the stroke does and follows it", () => {
  // An S drawn from bottom to top, with the wobble of a hand.
  const stroke = Array.from({ length: 400 }, (_, i) => { const t = i / 399; return { x: Math.sin(t * Math.PI * 2) * 4000 + Math.sin(i * 1.7) * 20, z: t * 20000 }; });
  const points = pointsFromStroke(stroke, { tolerance: 60, open: true, maxPoints: 120 })!;
  expect(points).not.toBeNull();
  expect(points.length).toBeGreaterThanOrEqual(4);
  expect(points.length).toBeLessThanOrEqual(120);
  expect(Math.hypot(points[0].x - stroke[0].x, points[0].z - stroke[0].z)).toBeLessThan(100);
  expect(Math.hypot(points.at(-1)!.x - stroke.at(-1)!.x, points.at(-1)!.z - stroke.at(-1)!.z)).toBeLessThan(100);
  // Every part of the drawn line is near the road, and the road does not go back to its start.
  const curve = sampleSpline(points, 50, undefined, true).samples.map((p: number[]) => ({ x: p[0], z: p[2] }));
  const far = Math.max(...stroke.map((p) => Math.min(...curve.map((c: any) => Math.hypot(c.x - p.x, c.z - p.z)))));
  expect(far).toBeLessThan(400);
  expect(curve.at(-1)!.z).toBeGreaterThan(19000);
  // Too short a stroke is refused.
  expect(pointsFromStroke(stroke.slice(0, 15), { tolerance: 60, open: true })).toBeNull();
});
