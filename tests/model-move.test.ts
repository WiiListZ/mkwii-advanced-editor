// Where bones put the vertices of a model, and what moving parts of it has to move: model-pose.js and
// model-move.js on a small model made by hand. The whole way through a track is in model-move.smoke.ts.
import { expect, test } from "bun:test";
import * as THREE from "three";
// @ts-ignore Shared JavaScript model code.
import { boneWorlds, invert34, mul34, point34, posedPositions, srt34, vertexMatrix } from "../web/js/formats/model-pose.js";
// @ts-ignore Shared JavaScript model code.
import { moveMatrix, planModelMove } from "../web/js/editor/model-move.js";

const close = (a: ArrayLike<number>, b: ArrayLike<number>) => { expect(a.length).toBe(b.length); for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i], 3); };
const evalTrack = (track: any, frame: number) => track.values[Math.min(frame, track.values.length - 1)];

// 0 track (still), 1 placement, 2 root (animated), 3 tip. Polygon 0 belongs to the track, 1 to the tip
// alone, 2 is shared by root and tip, 3 is another still part of the track.
function model() {
  const srt = [[[1, 1, 1], [0, 0, 0], [0, 0, 0]], [[1, 1, 1], [0, 0, 0], [0, 0, 0]], [[10, 10, 10], [0, 90, 0], [100, 0, 0]], [[1, 1, 1], [0, 0, 0], [0, 2, 0]]];
  const parents = [-1, -1, 1, 2], worlds: number[][] = [];
  const bones = srt.map(([scale, rot, trans], index) => {
    const local = srt34(scale, rot, trans);
    worlds[index] = parents[index] < 0 ? local : mul34(worlds[parents[index]], local);
    return { name: ["track", "place", "root", "tip"][index], index, parent: parents[index], matrixId: index, scale, rot, trans, world: worlds[index], inverse: invert34(worlds[index]) };
  });
  const part = (name: string, mtx: number, positions: number[]) => ({ name, triangles: 1, positions: Float32Array.from(positions), positionIds: Int32Array.from([0, 1, 2]), positionIndices: [0, 1, 2], positionArrayId: name, mtx: Int32Array.from([mtx, mtx, mtx]) });
  const triangle = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  return {
    bones, boneMatrix: new Map(bones.map((bone) => [bone.matrixId, bone.index])), envBone: new Map(), weights: new Map([[9, [{ id: 2, w: .5 }, { id: 3, w: .5 }]]]),
    objects: [part("road", 0, triangle), part("horn", 3, triangle), part("body", 9, [100, 5, 0, 100, 15, 0, 110, 5, 0]), part("wall", 0, triangle)],
    arrays: { pos: new Map(["road", "horn", "body", "wall"].map((name) => [name, { name }])) },
  };
}
// The root turns round and slides in its animation.
const animation = { bones: new Map([["root", { scale: null, rot: null, trans: [{ values: [100, 130] }, { values: [0, 40] }, { values: [0, 0] }] }]]) };
const brres = (...shapes: string[]) => ({ chr: new Map([["walk", animation]]), shp: new Map(shapes.length ? [["grow", { shapes: new Set(shapes) }]] : []) });
const all = (...parts: number[]) => new Map(parts.map((index) => [index, new Set([0, 1, 2])]));

test("bone matrices are the ones Three.js makes", () => {
  const euler = new THREE.Euler(.4, -1.1, 2.3, "ZYX"), m = new THREE.Matrix4().compose(new THREE.Vector3(4, 5, 6), new THREE.Quaternion().setFromEuler(euler), new THREE.Vector3(1, 2, 3)).elements;
  const own = srt34([1, 2, 3], [.4, -1.1, 2.3].map((v) => v * 180 / Math.PI), [4, 5, 6]);
  close(own, [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]]);
  close(mul34(own, invert34(own)), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
});

test("vertices of one bone and of several are placed by their bones", () => {
  const m = model(), rest = boneWorlds(m, [], evalTrack);
  expect(posedPositions(m, m.objects[0], rest)).toBe(m.objects[0].positions);
  // The horn is stored around the tip: 10 times larger, a quarter turn, 20 above the root.
  close(posedPositions(m, m.objects[1], rest), [100, 20, 0, 100, 20, -10, 100, 30, 0]);
  close(posedPositions(m, m.objects[2], rest), m.objects[2].positions);
  const later = boneWorlds(m, [animation], evalTrack, 1);
  close(posedPositions(m, m.objects[1], later), [130, 60, 0, 130, 60, -10, 130, 70, 0]);
  close(posedPositions(m, m.objects[2], later), [130, 45, 0, 130, 55, 0, 140, 45, 0]);
});

test("a whole skeleton is moved by the bone above it, still parts by their vertices", () => {
  const m = model();
  let plan = planModelMove(brres(), m, all(1, 2));
  expect(plan.bones).toEqual([1]);
  expect(plan.vertices.size).toBe(0);
  plan = planModelMove(brres(), m, all(1, 2, 3));
  expect(plan.bones).toEqual([1]);
  expect([...plan.vertices.keys()]).toEqual([3]);
  plan = planModelMove(brres(), m, all(0, 3));
  expect(plan.bones).toEqual([]);
  expect([...plan.vertices.keys()]).toEqual([0, 3]);
});

test("a piece of a skeleton leaves the bones that others follow alone", () => {
  const m = model();
  for (const part of [1, 2]) {
    const plan = planModelMove(brres(), m, all(part));
    expect(plan.bones).toEqual([]);
    expect([...plan.vertices.keys()]).toEqual([part]);
  }
  const half = planModelMove(brres(), m, new Map([[1, new Set([0, 1, 2])], [2, new Set([0])]]));
  expect(half.bones).toEqual([]);
  expect([...half.vertices.get(2)!]).toEqual([0]);
});

test("a shape animation moves only with the whole model", () => {
  const m = model();
  expect(planModelMove(brres("body"), m, all(1, 2)).bones).toEqual([1]);
  expect(() => planModelMove(brres("body"), m, all(2))).toThrow("select all of it");
});

test("a vertex moved inside its bones ends where the move puts it", () => {
  const m = model(), worlds = boneWorlds(m, [animation], evalTrack, 1);
  const move = moveMatrix({ center: [100, 0, 0], translation: [5, 6, 7], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 2, 2] });
  close(point34(move, 101, 1, 0), [105, 8, 5]);
  for (const [part, id] of [[1, 3], [2, 9]]) {
    const place = vertexMatrix(m, id, worlds), before = point34(place, ...Array.from(m.objects[part].positions.slice(3, 6)) as [number, number, number]);
    const stored = point34(invert34(place), ...point34(move, ...before as [number, number, number]) as [number, number, number]);
    close(point34(place, ...stored as [number, number, number]), point34(move, ...before as [number, number, number]));
  }
});
