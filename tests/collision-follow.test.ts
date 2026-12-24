// The collision taking the shape the track model was given (Sculpt, Vertices and UVs): it follows the
// model's surface even where its own triangles are much larger, without opening gaps.
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { followModelChange, modelMovement, modelTriangles } from "../web/js/editor/collision-follow.js";
import { liftTrackPoints, readSculptModel, sculptPositions, writeSculptModel } from "../web/js/editor/model-sculpt.js";
import { buildKCL, parseKCL } from "../web/js/formats/kcl.js";
import { findFile, parseU8 } from "../web/js/formats/u8.js";
import { yaz0Decompress } from "../web/js/formats/yaz0.js";

// A flat square of `cells` × `cells` quads from 0 to `size`, at height y.
function ground(size: number, cells: number, y = 0) {
  const out: number[] = [], s = size / cells;
  for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
    const x = i * s, z = j * s;
    out.push(x, y, z, x, y, z + s, x + s, y, z, x + s, y, z, x, y, z + s, x + s, y, z + s);
  }
  return Float32Array.from(out);
}
const kclOf = (verts: Float32Array, flag = 0) => ({ verts, flags: new Uint16Array(verts.length / 9).fill(flag), count: verts.length / 9 });
const raised = (model: Float32Array, center: number[], radius: number, strength: number) => { const out = model.slice(); sculptPositions(out, center, { mode: "raise", radius, strength }); return out; };

// Height of the triangles at x, z (the highest), or null in a gap.
function heightAt(verts: Float32Array, x: number, z: number) {
  let best: number | null = null;
  for (let t = 0; t < verts.length; t += 9) {
    const ax = verts[t], az = verts[t + 2], bx = verts[t + 3] - ax, bz = verts[t + 5] - az, cx = verts[t + 6] - ax, cz = verts[t + 8] - az, area = bx * cz - bz * cx;
    if (Math.abs(area) < 1e-6) continue;
    const px = x - ax, pz = z - az, v = (px * cz - pz * cx) / area, w = (bx * pz - bz * px) / area;
    if (v < -1e-6 || w < -1e-6 || v + w > 1 + 1e-6) continue;
    const y = verts[t + 1] * (1 - v - w) + verts[t + 4] * v + verts[t + 7] * w;
    if (best === null || y > best) best = y;
  }
  return best;
}

test("two large collision triangles follow a hill raised in their middle, with no gap", () => {
  const model = ground(20000, 40), after = raised(model, [10000, 0, 10000], 3000, 800);
  const floor = ground(20000, 1);
  const next: any = followModelChange(kclOf(floor, 5), model, after);
  expect(next.added).toBeGreaterThan(10);
  expect(next.added).toBeLessThan(4000);
  expect([...next.flags].every((f: number) => f === 5)).toBe(true);
  let worst = 0;
  for (let x = 130; x < 20000; x += 370) for (let z = 170; z < 20000; z += 370) {
    const want = heightAt(after, x, z)!, got = heightAt(next.verts, x, z);
    expect(got).not.toBeNull();
    worst = Math.max(worst, Math.abs(got! - want));
  }
  expect(worst).toBeLessThan(45);
  expect(heightAt(next.verts, 10000, 10000)!).toBeGreaterThan(760);
  expect(Math.abs(heightAt(next.verts, 1000, 1000)!)).toBeLessThan(1e-3);
  // Every inner edge still belongs to two triangles: nothing to fall through.
  const edges = new Map<string, number>();
  for (let t = 0; t < next.verts.length; t += 9) for (const [a, b] of [[0, 3], [3, 6], [6, 0]]) {
    const p = [a, b].map((c) => [0, 1, 2].map((k) => next.verts[t + c + k].toFixed(2)).join(",")).sort().join("|");
    edges.set(p, (edges.get(p) || 0) + 1);
  }
  for (const [edge, count] of edges) if (count !== 2) {
    const [a, b] = edge.split("|").map((p) => p.split(",").map(Number));
    expect([0, 2].some((k) => a[k] === b[k] && (a[k] === 0 || a[k] === 20000))).toBe(true);
  }
  expect(parseKCL(buildKCL(next.verts, next.flags)).count).toBe(next.flags.length);
});

test("collision finer than the model follows the model's own triangles, not the brush", () => {
  const model = ground(8000, 2), after = raised(model, [4000, 0, 4000], 3000, 500);
  const next: any = followModelChange(kclOf(ground(8000, 16)), model, after);
  expect(next.added).toBe(0);
  for (let x = 250; x < 8000; x += 750) for (let z = 310; z < 8000; z += 750) expect(heightAt(next.verts, x, z)!).toBeCloseTo(heightAt(after, x, z)!, 0);
});

test("a road under a raised bridge stays, and a wall goes up with its ground", () => {
  const low = ground(6000, 12), high = ground(6000, 12, 5000), model = new Float32Array([...low, ...high]);
  const after = new Float32Array([...low, ...raised(high, [3000, 0, 3000], 2000, 300)]);
  const next: any = followModelChange(kclOf(new Float32Array([...ground(6000, 2), ...ground(6000, 2, 5000)])), model, after);
  for (let t = 0; t < next.verts.length; t += 3) if (next.verts[t + 1] < 2500) expect(next.verts[t + 1]).toBe(0);
  expect(heightAt(next.verts, 3000, 3000)!).toBeGreaterThan(5280);
  // A wall across the hill, in two triangles.
  const wall = Float32Array.from([0, 0, 3000, 6000, 0, 3000, 6000, 600, 3000, 0, 0, 3000, 6000, 600, 3000, 0, 600, 3000]);
  const moved: any = followModelChange(kclOf(wall), low, raised(low, [3000, 0, 3000], 2000, 300));
  const middle = [];
  for (let t = 0; t < moved.verts.length; t += 3) if (Math.abs(moved.verts[t] - 3000) < 1) middle.push(Math.round(moved.verts[t + 1]));
  expect(Math.min(...middle)).toBe(300);
  expect(Math.max(...middle)).toBe(900);
});

test("nothing to move: no change, or no collision there", () => {
  const model = ground(6000, 6);
  expect(modelMovement(model, model.slice())).toBeNull();
  expect(followModelChange(kclOf(ground(6000, 2)), model, model.slice())).toBeNull();
  const away = ground(1000, 1).map((v, i) => i % 3 === 0 ? v + 50000 : v);
  expect(followModelChange(kclOf(away), model, raised(model, [3000, 0, 3000], 1500, 100))).toBeNull();
});

const track = join(process.env.MKWII_GAME_DIR || "", "Race", "Course", "beginner_course.szs");
test.skipIf(!process.env.MKWII_GAME_DIR || !existsSync(track))("on a track of the game, its collision stays on the sculpted ground", async () => {
  const tree = parseU8(yaz0Decompress(new Uint8Array(await Bun.file(track).arrayBuffer())));
  const data = findFile(tree, "course_model.brres").data, kcl = parseKCL(findFile(tree, "course.kcl").data);
  const sculpt = readSculptModel(data), before = modelTriangles(sculpt);
  const floor: number[] = [...Array(kcl.count).keys()].filter((t) => (kcl.flags[t] & 31) === 0);
  const t = floor[Math.floor(floor.length / 2)] * 9, center = [0, 1, 2].map((k) => (kcl.verts[t + k] + kcl.verts[t + 3 + k] + kcl.verts[t + 6 + k]) / 3);
  for (const array of sculpt.arrays.values()) sculptPositions((array as any).positions, center, { mode: "raise", radius: 2500, strength: 400 });
  const after = modelTriangles(readSculptModel(writeSculptModel(data, sculpt)));
  const start = performance.now(), next: any = followModelChange(kcl, before, after);
  console.log(`${next.moved} moved, ${next.added} added of ${kcl.count}, ${Math.round(performance.now() - start)} ms`);
  expect(next.moved).toBeGreaterThan(5);
  // At the middle of each flat collision triangle, some collision lies where the model's surface went.
  const movement: any = modelMovement(before, after), errors: number[] = [];
  for (const id of floor) {
    const v = kcl.verts.subarray(id * 9, id * 9 + 9), p = [0, 1, 2].map((k) => (v[k] + v[3 + k] + v[6 + k]) / 3);
    if (Math.abs((v[3] - v[0]) * (v[8] - v[2]) - (v[5] - v[2]) * (v[6] - v[0])) < 1e4) continue; // upright
    const move = movement.at(...p);
    if (!move || Math.abs(move[1]) < 1) continue;
    let nearest = Infinity;
    for (let k = 0; k < next.verts.length; k += 9) { const y = heightAt(next.verts.subarray(k, k + 9), p[0], p[2]); if (y !== null) nearest = Math.min(nearest, Math.abs(y - p[1] - move[1])); }
    errors.push(nearest);
  }
  errors.sort((a, b) => a - b);
  expect(errors.length).toBeGreaterThan(20);
  expect(errors[Math.floor(errors.length * .9)]).toBeLessThan(20);
  expect(parseKCL(buildKCL(next.verts, next.flags)).count).toBeGreaterThan(kcl.count * .99);
}, 60000);

test("routes, objects and starts on the sculpted ground go up with it; cameras and far points stay", () => {
  const from = ground(4000, 8), to = from.slice();
  // A hill raised by 600 over the middle of the square.
  for (let i = 0; i < to.length; i += 3) to[i + 1] += Math.max(0, 600 - Math.hypot(to[i] - 2000, to[i + 2] - 2000) * .6);
  const kmp: any = {
    KTPT: [{ pos: [2000, 0, 2000] }],
    ENPT: [{ points: [{ pos: [2000, 20, 2000] }, { pos: [9000, 0, 9000] }] }],
    ITPT: [{ points: [{ pos: [2000, 3000, 2000] }] }], // far above: out of reach
    GOBJ: [{ pos: [2500, 0, 2000] }],
    POTI: [{ points: [{ pos: [2000, 0, 1500] }] }],
    CAME: [{ pos: [2000, 50, 2000] }],
  };
  const moved = liftTrackPoints(kmp, modelMovement(from, to));
  expect(moved).toEqual({ KTPT: 1, ENPT: 1, GOBJ: 1, POTI: 1 });
  expect(kmp.KTPT[0].pos[1]).toBeCloseTo(600, 0);
  expect(kmp.ENPT[0].points[0].pos[1]).toBeCloseTo(620, 0);
  expect(kmp.ENPT[0].points[1].pos).toEqual([9000, 0, 9000]);
  expect(kmp.ITPT[0].points[0].pos[1]).toBe(3000);
  expect(kmp.GOBJ[0].pos[1]).toBeGreaterThan(250);
  expect(kmp.GOBJ[0].pos[1]).toBeLessThan(600);
  expect(kmp.CAME[0].pos[1]).toBe(50);
  // Nothing reshaped: nothing moves.
  expect(liftTrackPoints(kmp, modelMovement(from, from.slice()))).toEqual({});
});
