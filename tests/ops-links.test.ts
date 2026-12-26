// Links between the elements of a KMP survive every edit: areas keep their enemy point, copies keep
// (or bring) their route, IDs stay equal to the index, turning a route round leaves a track that works.
import { expect, test } from "bun:test";
import { TrackDocument } from "../web/js/editor/document.js";
import { Ops } from "../web/js/editor/ops.js";
import { validate } from "../web/js/editor/validate.js";
import { make } from "../web/js/formats/kmp.js";
import { followTriangles } from "../web/js/editor/collision.js";

function track() {
  const doc: any = new TrackDocument(), k = doc.kmp;
  const ring = (n: number) => Array.from({ length: n }, (_, i) => [Math.round(Math.sin((i / n) * Math.PI * 2) * 10000), 0, Math.round(Math.cos((i / n) * Math.PI * 2) * 10000)]);
  k.KTPT = [make.KTPT([0, 0, 10000])];
  for (const kind of ["ENPT", "ITPT"]) { const g = make.group(ring(12).map((p) => make[kind](p))); g.next = [0]; g.prev = [0]; k[kind] = [g]; }
  const g = make.group(ring(8).map((p) => make.CKPT([p[0] * 1.2, p[2] * 1.2], [p[0] * .8, p[2] * .8])));
  g.next = [0]; g.prev = [0]; k.CKPT = [g];
  g.points.forEach((c: any, i: number) => { c.type = [0, 0xFF, 1, 0xFF, 2, 0xFF, 3, 0xFF][i]; c.respawn = 0; });
  k.JGPT = ring(3).map((p, i) => ({ ...make.JGPT(p, [0, 0, 0]), id: i }));
  doc.invalidate();
  const ops: any = new Ops(doc, { iconSize: 150, checkpointWidth: 3000, viewCenter: () => [0, 0, 0] } as any);
  return { doc, ops, get k() { return doc.kmp; } } as any;
}
const linked = (k: any) => k.ENPT.flatMap((g: any) => g.points)[k.AREA[0].enemyPoint];
function withArea(t: any, at = 6) {
  const a = make.AREA([0, 0, 0]); a.type = 4; a.enemyPoint = at; t.k.AREA.push(a); t.doc.invalidate();
  return linked(t.k).uid;
}

test("an area keeps its enemy point when points are added, pasted, filled in or turned round", () => {
  for (const edit of ["add", "paste", "fill", "reverse"]) {
    const t = track(), uid = withArea(t), p = t.k.ENPT[0].points;
    if (edit === "add") { t.doc.select(p[1].uid); t.ops.add("ENPT", [0, 0, 0]); }
    if (edit === "paste") { t.doc.select([p[1].uid, p[2].uid]); t.ops.duplicateSelection(100); }
    if (edit === "fill") { t.doc.select([p[2].uid, p[3].uid]); expect(t.ops.fillBetween(3)).toBeNull(); }
    if (edit === "reverse") t.ops.reverseRoute("ENPT");
    expect([edit, linked(t.k).uid]).toEqual([edit, uid]);
    t.doc.undo();
    expect(t.k.AREA[0].enemyPoint).toBe(6);
  }
  const t = track(); withArea(t);
  const pos = linked(t.k).pos;
  t.ops.enemyRouteFromItem();
  expect(linked(t.k).pos).toEqual(pos);
});

test("filling in between turns the short way", () => {
  const t = track(), a = make.GOBJ(0x65, [0, 0, 0]), b = make.GOBJ(0x65, [1000, 0, 0]);
  a.rot = [0, 170, 0]; b.rot = [0, -170, 0];
  t.k.GOBJ.push(a, b); t.doc.invalidate(); t.doc.select([a.uid, b.uid]);
  t.ops.fillBetween(1);
  expect(Math.abs(t.k.GOBJ[2].rot[1])).toBeCloseTo(180);
});

test("respawn, cannon and end point IDs follow the index", () => {
  const t = track();
  t.doc.select(t.k.JGPT[0].uid); t.ops.duplicateSelection();
  t.doc.select([t.k.JGPT[0].uid, t.k.JGPT[1].uid]); t.ops.fillBetween(2);
  expect(t.k.JGPT.map((j: any) => j.id)).toEqual([0, 1, 2, 3, 4, 5]);
  t.doc.select(t.k.JGPT[1].uid); t.ops.deleteSelection();
  expect(t.k.JGPT.map((j: any) => j.id)).toEqual([0, 1, 2, 3, 4]);
});

test("pasted elements keep their route, or bring it to another track", () => {
  const t = track(), k = t.k;
  k.POTI.push(make.route([make.routePoint([1, 0, 0]), make.routePoint([2, 0, 0])]), make.route([make.routePoint([5, 0, 0]), make.routePoint([9, 0, 0])]));
  const o = make.GOBJ(0x65, [0, 0, 0]); o.route = 1; k.GOBJ.push(o); t.doc.invalidate();
  t.doc.select(o.uid);
  const copied = t.ops.copySelection();
  // The route it follows moves down when another one is deleted between copy and paste.
  t.doc.select(k.POTI[0].uid); t.ops.deleteSelection();
  t.ops.pasteCopies(copied, [0, 0, 0]);
  expect(t.k.GOBJ[1].route).toBe(0);
  expect(t.k.POTI.length).toBe(1);

  const other = track();
  other.k.POTI.push(make.route([make.routePoint([77, 0, 0])]));
  other.ops.pasteCopies([...copied, structuredClone(copied[0])], [100, 0, 0]);
  expect(other.k.POTI.length).toBe(2);
  expect(other.k.GOBJ.map((g: any) => g.route)).toEqual([1, 1]);
  expect(other.k.POTI[1].points.map((p: any) => p.pos[0])).toEqual([105, 109]);
  other.doc.undo();
  expect(other.k.POTI.length).toBe(1);

  // An object copied together with its route follows the copy.
  t.doc.select([t.k.POTI[0].uid, t.k.GOBJ[0].uid]);
  t.ops.duplicateSelection(50);
  expect(t.k.GOBJ[2].route).toBe(1);
});

test("a camera and a respawn that the other track does not have are not linked by number", () => {
  const t = track();
  t.k.CAME.push(make.CAME([0, 0, 0]), make.CAME([1, 0, 0]));
  const a = make.AREA([0, 0, 0]); a.type = 0; a.camera = 1; t.k.AREA.push(a);
  t.k.CKPT[0].points[3].respawn = 2; t.doc.invalidate();
  t.doc.select([a.uid, t.k.CKPT[0].points[3].uid]);
  const copied = t.ops.copySelection(), other = track();
  other.k.JGPT.length = 1; other.k.CAME.push(make.CAME([5, 0, 0]), make.CAME([6, 0, 0])); other.doc.invalidate();
  other.ops.pasteCopies(copied, [0, 0, 0]);
  expect(other.k.AREA[0].camera).toBe(0xFF);
  expect(other.k.CKPT[0].points.at(-1).respawn).toBe(0);
  t.ops.pasteCopies(copied, [10, 0, 0]);
  expect(t.k.AREA[1].camera).toBe(1);
  expect(t.k.CKPT[0].points[4].respawn).toBe(2);
});

test("turning checkpoints round keeps the lap line first and the key checkpoints in order", () => {
  const t = track(), lap = t.k.CKPT[0].points[0].uid;
  const errors = () => (validate(t.doc, t.ops, null) as any[]).filter((i) => /heckpoint/.test(i.msg) && i.level !== "info").map((i) => i.msg);
  const before = errors();
  t.ops.reverseRoute("ENPT"); t.ops.reverseRoute("CKPT");
  const points = t.k.CKPT.flatMap((g: any) => g.points);
  expect(points[0].uid).toBe(lap);
  expect(points.map((c: any) => c.type).filter((v: number) => v !== 0xFF)).toEqual([0, 1, 2, 3]);
  expect(errors()).toEqual(before);
});

test("turning forked routes round starts with the group that leads out of the start", () => {
  const t = track(), at = (x: number) => make.ENPT([x, 0, 0]);
  const groups = [make.group([at(0), at(1)]), make.group([at(2), at(3)]), make.group([at(4), at(5)]), make.group([at(6), at(7)])];
  const links = [[[3], [1, 2]], [[0], [3]], [[0], [3]], [[1, 2], [0]]];
  groups.forEach((g: any, i) => { [g.prev, g.next] = links[i].map((l) => [...l]); });
  t.k.ENPT = groups; t.doc.invalidate();
  t.ops.reverseRoute("ENPT");
  expect(t.k.ENPT[0].points.map((p: any) => p.pos[0])).toEqual([7, 6]);
  t.k.ENPT.forEach((g: any, i: number) => { for (const n of g.next) expect(t.k.ENPT[n].prev).toContain(i); });
});

test("nothing to delete, or a drag called off, leaves the track as saved", () => {
  const t = track();
  t.doc.select(t.k.STGI[0]?.uid ?? -1);
  expect(t.ops.deleteSelection()).toBe(0);
  t.doc.dirty = false;
  t.doc.beginEdit(); t.k.KTPT[0].pos[0] += 5; t.doc.cancelEdit();
  expect(t.k.KTPT[0].pos[0]).toBe(0);
  expect(t.doc.dirty).toBe(false);
});

test("a tool with nothing to do leaves no step to undo, and one with no source leaves the section alone", () => {
  const t = track(), steps = () => t.doc.undoStack.length;
  t.ops.renumberIds(); t.ops.autoLinkGroups("ENPT"); t.ops.addMissingObjectRoutes(); t.doc.clearSelection(); t.ops.swapCheckpointSides(true); t.ops.alignSelectionToRoute();
  expect(steps()).toBe(0);
  t.k.ITPT = []; t.doc.invalidate();
  expect(t.ops.enemyRouteFromItem()).toContain("no item route");
  expect(t.k.ENPT[0].points.length).toBe(12);
  t.doc.select(t.k.ENPT[0].points[0].uid);
  expect(t.ops.itemRouteFromEnemy()).toBeUndefined();
  expect(steps()).toBe(1);
  t.doc.select(t.k.CKPT[0].points[0].uid);
  t.ops.checkpointsFromEnemy({ auto: false });
  expect(t.doc.selection.size).toBe(0);
});

test("selected collision triangles are found again when others come or go", () => {
  const tri = (x: number) => [x, 0, 0, x + 100, 0, 0, x, 0, 100];
  const from = new Float32Array([1, 2, 3, 4].flatMap((n) => tri(n * 1000))), to = new Float32Array([2, 4, 5, 6, 7].flatMap((n) => tri(n * 1000)));
  expect(followTriangles(from, to, [3, 1, 0])).toEqual([1, 0]);
  expect(followTriangles(from, from, [2, 0, 9])).toEqual([2, 0]);
});

test("a click that moves nothing is no edit, and undo in the middle of one takes it back", () => {
  const t = track();
  t.doc.dirty = false;
  t.doc.beginEdit(); t.doc.endEdit("Move");
  expect([t.doc.undoStack.length, t.doc.dirty]).toEqual([0, false]);
  t.doc.beginEdit(); t.k.KTPT[0].pos = [5, 0, 0];
  expect(t.doc.undo()).toBe("Edit");
  expect(t.k.KTPT[0].pos[0]).toBe(0);
  t.doc.endEdit("Move");
  expect(t.doc.undoStack.length).toBe(0);
  t.doc.redo();
  expect(t.k.KTPT[0].pos[0]).toBe(5);
});
