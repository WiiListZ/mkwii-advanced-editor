import { expect, test } from "bun:test";
import { BoxGeometry, DoubleSide, FrontSide, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry } from "three";
import { appendCollisionTriangles, buildCollisionShape, collisionNormal, collisionOfModel, flipCollisionTriangles, isFloorTriangle, modelCollisionTriangles, reversedTwins, simplifyCollisionTriangles, withOtherSides } from "../web/js/editor/collision.js";
import { flatWalls, solidBothSides, solidTowards, wallsFacingAway, withTwins } from "../web/js/editor/collision-sides.js";
import { buildKCL, parseKCL } from "../web/js/formats/kcl.js";
import { buildPrimitive } from "../web/js/editor/primitives.js";
import { composeMove, entryCollision, matchTrianglePairs, matchTriangles, moveTriangles, placedTriangles, translation } from "../web/js/editor/primitive-store.js";

const WALL = 0x0c, ROAD = 0;
const wall = (a: number[], b: number[], height: number, eye: number[]) => buildCollisionShape("wall", [a, b], { height, eye } as any);
const make = (tris: number[][][], flag: number | number[] = WALL) => appendCollisionTriangles(null, tris, flag) as any;
const saved = (kcl: any) => parseKCL(buildKCL(kcl.verts, kcl.flags)) as any;
const facing = (kcl: any, t: number, eye: number[]) => { const n = collisionNormal(kcl.verts, t)!; return n[0] * (eye[0] - kcl.verts[t * 9]) + n[1] * (eye[1] - kcl.verts[t * 9 + 1]) + n[2] * (eye[2] - kcl.verts[t * 9 + 2]) > 0; };

test("finds the other side of a wall, also after a save", () => {
  const front = wall([0, 0, 0], [3000, 0, 700], 800, [0, 400, 5000]);
  const kcl = saved(make(withOtherSides(front)));
  expect(kcl.count).toBe(4);
  const twins = reversedTwins(kcl);
  for (let t = 0; t < 4; t++) { expect(twins[t]).toBeGreaterThanOrEqual(0); expect(twins[twins[t]]).toBe(t); }
  expect([...reversedTwins(make(front))]).toEqual([-1, -1]);
  // The same triangle twice, facing the same way, is not a wall with two sides.
  expect([...reversedTwins(make([...front, ...front]))]).toEqual([-1, -1, -1, -1]);
  expect(withTwins(kcl, [0]).length).toBe(2);
});

test("solid on both sides adds only what is missing and keeps the flags", () => {
  const kcl = make(wall([0, 0, 0], [3000, 0, 0], 800, [0, 400, 5000]), 0x2c);
  const once = solidBothSides(kcl, [0]);
  expect(once).toMatchObject({ added: 1, tris: [0, 2] });
  expect(once.kcl.flags[2]).toBe(0x2c);
  const all = solidBothSides(once.kcl, [0, 1]);
  expect(all.added).toBe(1);
  expect(all.tris.length).toBe(4);
  expect(solidBothSides(all.kcl, [0, 1, 2, 3])).toMatchObject({ added: 0 });
});

test("solid on this side turns a wall to the view, whichever way its triangles face", () => {
  const eye = [1500, 400, 5000], behind = [1500, 400, -5000];
  const kcl = make(wall([0, 0, 0], [3000, 0, 0], 800, eye));
  expect(solidTowards(kcl, [0, 1], eye)).toMatchObject({ turned: 0, removed: 0 });
  const turned = solidTowards(kcl, [0, 1], behind);
  expect(turned.turned).toBe(2);
  expect([0, 1].every((t) => facing(turned.kcl, t, behind))).toBe(true);
  // One triangle of it facing the wrong way.
  const mixed = solidTowards(flipCollisionTriangles(kcl, [1]), [0, 1], eye);
  expect(mixed.turned).toBe(1);
  expect([0, 1].every((t) => facing(mixed.kcl, t, eye))).toBe(true);
  // Solid from both sides: the other side goes, and the rest of the collision keeps its place.
  const more = make([...withOtherSides(wall([0, 0, 0], [3000, 0, 0], 800, eye)), ...wall([0, 0, 9000], [3000, 0, 9000], 800, eye)]);
  const one = solidTowards(more, [0, 1, 2, 3], behind);
  expect(one).toMatchObject({ removed: 2 });
  expect(one.kcl.count).toBe(4);
  expect(one.tris.every((t: number) => facing(one.kcl, t, behind))).toBe(true);
  expect([...one.kcl.verts.subarray(18)]).toEqual([...more.verts.subarray(36)]);
});

test("a wall round a corner keeps one solid side, a closed solid faces outwards", () => {
  const inside = [500, 300, 500];
  // Two sides of a yard, seen from inside it; the view is nearly in line with the second.
  const kcl = make([...wall([0, 0, 0], [3000, 0, 0], 800, inside), ...wall([0, 0, 0], [0, 0, 3000], 800, inside)]);
  const broken = flipCollisionTriangles(kcl, [0, 3]), fixed = solidTowards(broken, [0, 1, 2, 3], inside);
  expect([0, 1, 2, 3].every((t) => facing(fixed.kcl, t, inside))).toBe(true);
  const box = buildCollisionShape("box", [[0, 0, 0], [2000, 0, 2000]], { height: 1000 } as any), solid = make(box), all = box.map((_: any, i: number) => i);
  const far = [9000, 3000, 9000];
  expect(solidTowards(solid, all, far).turned).toBe(0);
  const out = solidTowards(flipCollisionTriangles(solid, all), all, far);
  expect(out.turned).toBe(12);
  expect([...out.kcl.verts]).toEqual([...solid.verts]);
  // From within, its walls are those of a room.
  expect(solidTowards(solid, all, [1000, 500, 1000]).turned).toBe(12);
});

test("the whole flat wall is found from one triangle of it", () => {
  const eye = [0, 400, 5000];
  const tris = [...wall([0, 0, 0], [1000, 0, 0], 800, eye), ...wall([1000, 0, 0], [2000, 0, 0], 800, [0, 400, -5000]), ...wall([2000, 0, 0], [2000, 0, 1000], 800, eye), ...wall([5000, 0, 0], [6000, 0, 0], 800, eye)];
  expect(flatWalls(make(tris), [0]).sort()).toEqual([0, 1, 2, 3]);
});

// A straight road between two walls, driven along x.
const road = [[[-6000, 0, -1500], [-6000, 0, 1500], [6000, 0, 1500]], [[-6000, 0, -1500], [6000, 0, 1500], [6000, 0, -1500]]];
const route = [{ points: [-5000, 0, 5000].map((x) => ({ pos: [x, 50, 0] })), next: [] }];
test("walls facing away from the enemy route are found, with the rest of the same wall", () => {
  const middle = [0, 400, 0], left = wall([-6000, 0, -1500], [6000, 0, -1500], 800, middle), right = wall([-6000, 0, 1500], [6000, 0, 1500], 800, middle);
  const flags = [ROAD, ROAD, WALL, WALL, WALL, WALL];
  const good = make([...road, ...left, ...right], flags);
  expect(wallsFacingAway(good, route)).toMatchObject({ away: [], met: 0 });
  const bad = flipCollisionTriangles(good, [4, 5]);
  expect(wallsFacingAway(bad, route).away).toEqual([4, 5]);
  expect(wallsFacingAway(solidBothSides(bad, [4, 5]).kcl, route).away).toEqual([]);
  // What karts drive through anyway (an effect trigger), and a wall behind another, do not count.
  expect(wallsFacingAway({ ...bad, flags: Uint16Array.from([ROAD, ROAD, WALL, WALL, 0x1a, 0x1a]) }, route).away).toEqual([]);
  const outer = make([...road, ...left, ...right, ...wall([-6000, 0, 2500], [6000, 0, 2500], 800, [0, 400, 9000])], [...flags, WALL, WALL]);
  expect(wallsFacingAway(outer, route).away).toEqual([]);
  expect(wallsFacingAway(good, [])).toMatchObject({ away: [] });
});

test("collision from a model gets its other side where the material shows both", () => {
  const sheet = (side: any) => new Mesh(new PlaneGeometry(1000, 1000), new MeshBasicMaterial({ side }));
  for (const [side, both] of [[DoubleSide, true], [FrontSide, false]] as const) {
    const doubled: boolean[] = [], tris = modelCollisionTriangles(sheet(side), { doubled } as any);
    expect(doubled).toEqual([both, both]);
    expect(withOtherSides(tris, doubled as any).length).toBe(both ? 4 : 2);
  }
  // Floors stay as they are; a face looking down gets the floor on its other side.
  const floor = modelCollisionTriangles(sheet(DoubleSide), { transform: new Matrix4().makeRotationX(-Math.PI / 2) } as any);
  expect(withOtherSides(floor).length).toBe(2);
  const ceiling = withOtherSides(floor.map(([a, b, c]: number[][]) => [a, c, b]));
  expect(ceiling.length).toBe(4);
  expect(ceiling.filter(isFloorTriangle).length).toBe(2);
});

test("simplifying never turns a triangle over", () => {
  const tris = modelCollisionTriangles(new Mesh(new BoxGeometry(4000, 300, 4000, 12, 3, 12), new MeshBasicMaterial()));
  const simple = simplifyCollisionTriangles(tris, 60);
  const volume = (list: number[][][]) => list.reduce((sum, [a, b, c]) => sum + a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]), 0);
  expect(volume(simple)).toBeGreaterThan(0);
});

test("removing or moving a model's collision takes both sides, and walls turned round since", () => {
  const model = wall([0, 0, 0], [2000, 0, 0], 800, [0, 400, 5000]);
  const both = make([...withOtherSides(model), ...road.map((t) => t)], [WALL, WALL, WALL, WALL, ROAD, ROAD]);
  expect(collisionOfModel(both, model).sort()).toEqual([0, 1, 2, 3]);
  expect(collisionOfModel(flipCollisionTriangles(make(model), [0, 1]), model).sort()).toEqual([0, 1]);
});

test("a flat panel with both sides, and strongly bent blocks, have no face turned in", () => {
  const flat = buildPrimitive({ shape: "plane", slices: 2, both: true });
  expect(flat.length).toBe(16);
  expect(buildPrimitive({ shape: "plane", slices: 2 }).length).toBe(8);
  expect(buildPrimitive({ shape: "box", slices: 2, both: true }).length).toBe(buildPrimitive({ shape: "box", slices: 2 }).length);
  // The volume of the shape made of the signed volumes of its faces: what folds over counts against it.
  const volume = (tris: number[][]) => tris.reduce((sum, t) => sum + (t[0] * (t[4] * t[8] - t[5] * t[7]) + t[1] * (t[5] * t[6] - t[3] * t[8]) + t[2] * (t[3] * t[7] - t[4] * t[6])) / 6, 0);
  for (const bend of [90, -90, 200]) {
    const spec = { shape: "box", width: 2000, height: 1000, depth: 1000, bend, slices: 12 };
    expect(volume(buildPrimitive(spec))).toBeGreaterThan(volume(buildPrimitive(spec, { folded: true })));
  }
});

test("a primitive's collision keeps its sides when it moves", () => {
  const spec = { shape: "plane", width: 2000, depth: 2000, slices: 1, both: true };
  const entry = { id: 1, rev: 2, model: "course", parts: ["p"], spec, color: "#fff", collision: WALL, matrix: translation([500, 100, 0]) };
  const asTris = (list: number[][]) => list.map((t) => [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)]);
  const kcl = make(asTris(entryCollision(entry)));
  const move = { center: [500, 100, 0], translation: [0, 900, 0], rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], scale: [1, 1, 1] };
  const after = { ...entry, matrix: composeMove(entry.matrix, move) };
  const moved = { ...kcl, ...moveTriangles(kcl, matchTrianglePairs(kcl, entryCollision(entry)), entryCollision(after)) };
  expect([...reversedTwins(moved)].every((t) => t >= 0)).toBe(true);

  // One made solid from both sides by hand, or turned round: that is kept too.
  const single = { ...entry, spec: { ...spec, both: false } }, one = make(asTris(entryCollision(single)));
  const byHand = solidBothSides(one, [0, 1]).kcl;
  expect(matchTriangles(byHand, entryCollision(single)).length).toBe(4);
  const next = { ...byHand, ...moveTriangles(byHand, matchTrianglePairs(byHand, entryCollision(single)), entryCollision({ ...single, matrix: after.matrix })) };
  expect([...reversedTwins(next)].every((t) => t >= 0)).toBe(true);
  const flipped = flipCollisionTriangles(one, [0, 1]);
  const stays = { ...flipped, ...moveTriangles(flipped, matchTrianglePairs(flipped, entryCollision(single)), entryCollision({ ...single, matrix: translation([500, 900, 0]) })) };
  expect(collisionNormal(stays.verts, 0)![1]).toBeLessThan(-0.9);

  // A mirrored placement does not turn the shape inside out.
  const up = placedTriangles(buildPrimitive({ shape: "plane", slices: 1 }), [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  expect(up.every((t: number[]) => collisionNormal(t as any, 0)![1] > 0.9)).toBe(true);
});
