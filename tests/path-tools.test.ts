import { expect, test } from "bun:test";
import { TrackDocument } from "../web/js/editor/document.js";
import { Ops } from "../web/js/editor/ops.js";
import { make } from "../web/js/formats/kmp.js";
import { checkpointProgress } from "../web/js/editor/checkpoint-progress.js";
import { kclHighlightTest } from "../web/js/editor/kcl-highlight.js";

const setup = () => {
  const doc = new TrackDocument(), ops = new Ops(doc, { iconSize: 150 });
  return { doc, ops, k: doc.kmp };
};
const route = (kind: "ENPT" | "ITPT", xs: number[]) => make.group(xs.map((x) => make[kind]([x, 0, 0])));
const uids = (g: any) => g.points.map((p: any) => p.pos[0]);

test("make first point turns a one-group loop round", () => {
  const { doc, ops, k } = setup();
  const g = route("ENPT", [0, 1, 2, 3]); g.prev = [0]; g.next = [0];
  k.ENPT.push(g); doc.loaded();
  doc.select(String(g.points[2].uid));
  expect(ops.makeFirstPoint()).toBeNull();
  expect(uids(k.ENPT[0])).toEqual([2, 3, 0, 1]);
  expect(k.ENPT[0].next).toEqual([0]);
  doc.undo(); expect(uids(doc.kmp.ENPT[0])).toEqual([0, 1, 2, 3]);
});

test("make first point splits a group, moves the tail to the front and keeps links and areas", () => {
  const { doc, ops, k } = setup();
  const a = route("ENPT", [0, 1, 2]), b = route("ENPT", [10, 11]);
  a.next = [1]; a.prev = [1]; b.prev = [0]; b.next = [0];
  k.ENPT.push(a, b);
  const area = make.AREA(); area.type = 4; area.enemyPoint = 3; // the point at x=10
  k.AREA.push(area); doc.loaded();
  doc.select(String(b.points[1].uid));
  expect(ops.makeFirstPoint()).toBeNull();
  expect(k.ENPT.map(uids)).toEqual([[11], [0, 1, 2], [10]]);
  // tail (11) -> a -> b head (10) -> tail
  expect(k.ENPT[0].next).toEqual([1]); expect(k.ENPT[0].prev).toEqual([2]);
  expect(k.ENPT[1].next).toEqual([2]); expect(k.ENPT[1].prev).toEqual([0]);
  expect(k.ENPT[2].next).toEqual([0]); expect(k.ENPT[2].prev).toEqual([1]);
  expect(k.AREA[0].enemyPoint).toBe(4);
});

test("make first start moves the start to index 0", () => {
  const { doc, ops, k } = setup();
  k.KTPT.push(make.KTPT([0, 0, 0]), make.KTPT([5, 0, 0])); doc.loaded();
  doc.select(String(k.KTPT[1].uid));
  expect(ops.makeFirstPoint()).toBeNull();
  expect(k.KTPT[0].pos[0]).toBe(5);
  doc.select(String(k.KTPT[0].uid));
  expect(ops.makeFirstPoint()).toBe("It is the first already.");
});

test("Bullet Bill route puts the chosen way first at the fork", () => {
  const { doc, ops, k } = setup();
  const fork = route("ITPT", [0]), left = route("ITPT", [1]), right = route("ITPT", [2]);
  fork.next = [1, 2]; left.prev = [0]; right.prev = [0];
  k.ITPT.push(fork, left, right); doc.loaded();
  doc.select(String(right.points[0].uid));
  expect(ops.makeDefaultBillRoute()).toBeNull();
  expect(k.ITPT[0].next).toEqual([2, 1]);
  expect(ops.makeDefaultBillRoute()).toContain("already");
});

test("unlink removes the links between the selected groups only", () => {
  const { doc, ops, k } = setup();
  const a = route("ENPT", [0]), b = route("ENPT", [1]), c = route("ENPT", [2]);
  a.next = [1]; b.prev = [0]; b.next = [2]; c.prev = [1];
  k.ENPT.push(a, b, c); doc.loaded();
  doc.select([String(a.points[0].uid), String(b.points[0].uid)]);
  expect(ops.unlinkSelection()).toBeNull();
  expect(k.ENPT[0].next).toEqual([]); expect(k.ENPT[1].prev).toEqual([]);
  expect(k.ENPT[1].next).toEqual([2]); expect(k.ENPT[2].prev).toEqual([1]);
  doc.select(String(c.points[0].uid));
  expect(ops.unlinkSelection()).toBeNull();
  expect(k.ENPT[1].next).toEqual([]); expect(k.ENPT[2].prev).toEqual([]);
});

test("fill in between spaces copies evenly and selects them", () => {
  const { doc, ops, k } = setup();
  k.GOBJ.push(make.GOBJ(0x65, [0, 0, 0]), make.GOBJ(0x65, [400, 100, 0])); doc.loaded();
  doc.select([String(k.GOBJ[0].uid), String(k.GOBJ[1].uid)]);
  expect(ops.fillBetween(3)).toBeNull();
  expect(k.GOBJ.slice(2).map((o: any) => o.pos)).toEqual([[100, 25, 0], [200, 50, 0], [300, 75, 0]]);
  expect(doc.selection.size).toBe(3);
  doc.undo(); expect(doc.kmp.GOBJ).toHaveLength(2);
});

test("fill in between inserts route points in order and refuses far-apart points", () => {
  const { doc, ops, k } = setup();
  const g = route("ENPT", [0, 300, 600]); g.points[1].width = 30;
  k.ENPT.push(g); doc.loaded();
  doc.select([String(g.points[1].uid), String(g.points[0].uid)]);
  expect(ops.fillBetween(2)).toBeNull();
  expect(uids(k.ENPT[0])).toEqual([0, 100, 200, 300, 600]);
  expect(k.ENPT[0].points[1].width).toBeCloseTo(10 + 20 / 3);
  doc.select([String(g.points[0].uid), String(g.points[4].uid)]);
  expect(ops.fillBetween(2)).toContain("neighbouring");
});

test("select same type picks every area of that type", () => {
  const { doc, ops, k } = setup();
  const areas = [0, 3, 0, 1].map((t) => { const a = make.AREA(); a.type = t; return a; });
  k.AREA.push(...areas); doc.loaded();
  doc.select(String(areas[0].uid));
  expect(ops.selectSameType()).toBe(true);
  expect([...doc.selection].sort()).toEqual([String(areas[0].uid), String(areas[2].uid)].sort());
});

test("lap progress follows the lap checkpoint and layers forks together", () => {
  const ck = (type = 0xFF) => { const c = make.CKPT(); c.type = type; return c; };
  const g0 = make.group([ck(1), ck(0), ck(), ck()]), g1 = make.group([ck(), ck()]), g2 = make.group([ck()]), g3 = make.group([ck()]);
  g0.next = [1, 2]; g1.next = [3]; g2.next = [3]; g3.next = [0];
  const groups = [g0, g1, g2, g3];
  expect(checkpointProgress(groups, 0, 1)!.percent).toBe(0);
  expect(checkpointProgress(groups, 0, 0)!.percent).toBeCloseTo((3 / 4) / 3 * 100);
  expect(checkpointProgress(groups, 1, 1)!.layer).toBe(1);
  expect(checkpointProgress(groups, 2, 0)!.layer).toBe(1);
  expect(checkpointProgress(groups, 3, 0)!.percent).toBeCloseTo(2 / 3 * 100);
  expect(checkpointProgress([make.group([ck(0)]), make.group([ck()])], 1, 0)).toBeNull();
});

test("collision highlight matches flags and wall orientation", () => {
  const flat = Float32Array.from([0, 0, 0, 0, 0, 100, 100, 0, 0]); // normal up
  const upright = Float32Array.from([0, 0, 0, 0, 100, 0, 100, 0, 0]);
  expect(kclHighlightTest({ mode: "none" })).toBeNull();
  expect(kclHighlightTest({ mode: "trickable" })!(0x2000, 0, flat)).toBe(true);
  expect(kclHighlightTest({ mode: "horizontalWalls" })!(0x0C, 0, flat)).toBe(true);
  expect(kclHighlightTest({ mode: "horizontalWalls" })!(0x0C, 0, upright)).toBe(false);
  expect(kclHighlightTest({ mode: "horizontalWalls" })!(0x00, 0, flat)).toBe(false);
  expect(kclHighlightTest({ mode: "barrelRoll" })!(0x800C, 0, flat)).toBe(true);
  const custom = kclHighlightTest({ mode: "custom", type: 0x11, variant: 2, light: -1, depth: -1, effect: -1 })!;
  expect(custom(0x11 | (2 << 5), 0, flat)).toBe(true);
  expect(custom(0x11 | (3 << 5), 0, flat)).toBe(false);
  const range = kclHighlightTest({ mode: "triangles", min: 2, max: 4 })!;
  expect([1, 2, 4, 5].map((t) => range(0, t, flat))).toEqual([false, true, true, false]);
});

test("deleting enemy points keeps force-recalculation areas on the same point", () => {
  const { doc, ops, k } = setup();
  const g = route("ENPT", [0, 1, 2, 3]);
  k.ENPT.push(g);
  const onKept = make.AREA(), onGone = make.AREA();
  onKept.type = 4; onKept.enemyPoint = 3; onGone.type = 4; onGone.enemyPoint = 1;
  k.AREA.push(onKept, onGone); doc.loaded();
  doc.select(String(g.points[1].uid));
  ops.deleteSelection();
  expect(doc.kmp.AREA[0].enemyPoint).toBe(2);
  expect(doc.kmp.AREA[1].enemyPoint).toBe(1); // moved on to the next point that is left
});
