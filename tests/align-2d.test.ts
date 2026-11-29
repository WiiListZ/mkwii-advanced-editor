import { expect, test } from "bun:test";
import { alignMove } from "../web/js/editor/align-2d.js";

test("a dragged element lines up with the nearest X and Z within reach", () => {
  const align = { x: 0, z: 0, xs: [1000, 1040, 5000], zs: [300] };
  // Near 1000 on X (within 50), far from 300 on Z: X snaps, Z stays free.
  expect(alignMove(align, [1010, 900], 50)).toEqual({ delta: [1000, 900], x: 1000, z: null });
  // Between 1000 and 1040: the nearest one.
  expect(alignMove(align, [1030, 290], 50)).toEqual({ delta: [1040, 300], x: 1040, z: 300 });
  // Out of reach: the move as dragged.
  expect(alignMove(align, [3000, 3000], 50)).toEqual({ delta: [3000, 3000], x: null, z: null });
});
