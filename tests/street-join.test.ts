import { describe, expect, test } from "bun:test";
import { drivableTriangles, fitBetween, joinEndA, nearestEnd, roadEnds, streetEnds, wallsOnRoad } from "../web/js/editor/street-join.js";
import { applyMatrix, buildStreet, streetMatrix } from "../web/js/editor/primitive-store.js";

const straight = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 5000 }, { x: 0, y: 0, z: 10000 }];
const bend = [{ x: 0, y: 0, z: 0, w: 1.2 }, { x: 2000, y: 300, z: 6000 }, { x: 8000, y: 600, z: 9000, w: 0.9 }, { x: 14000, y: 200, z: 9000 }];
const near = (a: number[], b: number[], tolerance = 1) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);

describe("joining a road of the street creator to the track", () => {
  test("the ends of a road and the way into it from each", () => {
    const { a, b } = roadEnds(straight);
    expect(near(a.into, [0, 1], 1e-6)).toBe(true);
    expect(near(b.into, [0, -1], 1e-6)).toBe(true);
    expect(a.pos).toEqual([0, 0, 0]);
    expect(b.pos).toEqual([0, 0, 10000]);
  });

  test("end A goes on the place clicked, at its height, the road leaving the way asked", () => {
    const m = joinEndA(straight, [5000, 120, 5000], [1, 0]);
    expect(near(applyMatrix(m, [0, 0, 0]), [5000, 120, 5000])).toBe(true);
    expect(near(applyMatrix(m, [0, 0, 10000]), [15000, 120, 5000])).toBe(true);
    // A raised end A still meets the place: the rest of the road keeps its heights from there.
    const raised = straight.map((p, i) => ({ ...p, y: i === 0 ? 400 : 700 }));
    const r = joinEndA(raised, [0, 50, 0], [0, -1]);
    expect(near(applyMatrix(r, [0, 400, 0]), [0, 50, 0])).toBe(true);
    expect(near(applyMatrix(r, [0, 700, 10000]), [0, 350, -10000])).toBe(true);
  });

  test("a road between two places reaches both, with its widths as they were", () => {
    const from = [1000, 200, -3000], to = [-6000, 900, 12000];
    const { points, matrix, stretch } = fitBetween(bend, from, to);
    const first = points[0], last = points[points.length - 1];
    expect(near(applyMatrix(matrix, [first.x, first.y, first.z]), from)).toBe(true);
    expect(near(applyMatrix(matrix, [last.x, last.y, last.z]), to)).toBe(true);
    expect(points.map((p: any) => p.w)).toEqual(bend.map((p) => p.w));
    expect(stretch).toBeCloseTo(Math.hypot(-7000, 15000) / Math.hypot(14000, 9000), 6);
    expect(() => fitBetween([{ x: 0, y: 0, z: 0 }, { x: 4000, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }], from, to)).toThrow();
  });

  test("the ends of the roads already added, and the one near a click", () => {
    const entry = { id: 3, parts: [], spec: { shape: "street", points: straight, params: { open: true, roadWidth: 2800 } }, matrix: streetMatrix([1000, 50, 0], [1, 0]) };
    const ends = streetEnds([entry, { id: 4, parts: [], spec: { shape: "street", points: straight, params: { open: false } }, matrix: entry.matrix }]);
    expect(ends.length).toBe(2);
    const b = ends.find((e: any) => e.end === "b")!;
    expect(near(b.pos, [11000, 50, 0])).toBe(true);
    expect(near(b.out, [1, 0], 1e-6)).toBe(true);
    expect(nearestEnd(ends, [12500, 0, 800])?.end).toBe("b");
    expect(nearestEnd(ends, [20000, 0, 0])).toBe(null);
    expect(nearestEnd(ends, [11000, 3000, 0])).toBe(null);
  });

  test("only the walls standing on the road are found", () => {
    // The road: 3000 wide (x 0–3000), 10000 long, at height 0.
    const floor = [[0, 0, 0, 3000, 0, 0, 3000, 0, 10000], [0, 0, 0, 3000, 0, 10000, 0, 0, 10000]];
    const tris: number[][] = [
      [-1000, -100, 5000, 4000, -100, 5000, 1500, 800, 5000], // across the road: found
      [-500, -100, 2000, -500, -100, 8000, -500, 800, 5000], // beside it: kept
      [-1000, -1000, 5000, 4000, -1000, 5000, 1500, -100, 5000], // under it: kept
      [-1000, 3000, 5000, 4000, 3000, 5000, 1500, 4000, 5000], // high above: kept
      [500, 10, 500, 2500, 10, 500, 1500, 10, 2500], // a road surface over it: not a wall
      [-1000, -100, 7000, 4000, -100, 7000, 1500, 800, 7000], // another one across: skipped when asked
    ];
    const flags = [0x0c, 0x0c, 0x0c, 0x0d, 0x00, 0x0f];
    const kcl = { count: tris.length, verts: new Float32Array(tris.flat()), flags: new Uint16Array(flags) };
    expect(wallsOnRoad(kcl, floor)).toEqual([0, 5]);
    expect(wallsOnRoad(kcl, floor, { skip: new Set([5]) })).toEqual([0]);
    expect(drivableTriangles(tris, flags)).toEqual([tris[4]]);
    // A thin wall right over the edge the road's two triangles share is on the road too.
    const post = { count: 1, verts: new Float32Array([1500, -100, 5000, 1500, 800, 5000, 1501, 800, 5000.3]), flags: new Uint16Array([0x0c]) };
    expect(wallsOnRoad(post, floor)).toEqual([0]);
    // At the road's outer edge it is beside the road.
    const side = { count: 1, verts: new Float32Array([5, -100, 5000, 5, 800, 5000, 6, 800, 5000]), flags: new Uint16Array([0x0c]) };
    expect(wallsOnRoad(side, floor)).toEqual([]);
  });

  test("a joined end has no end cap", () => {
    const params = { open: true, roadWidth: 2800, offroadWidth: 400, walls: true, wallHeight: 500, step: 400, scenery: "none", boostPads: 0, itemRows: 0 };
    const count = (join: string) => buildStreet(straight, { ...params, join }).model.tris.length;
    const free = count("none"), one = count("a"), both = count("ab");
    expect(one).toBe(free - 4);
    expect(both).toBe(free - 8);
  });
});
