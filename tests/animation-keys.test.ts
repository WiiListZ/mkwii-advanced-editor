// The numbers of an imported bone animation: angles without jumps, few keys, and the bone each track goes to.
import { describe, expect, test } from "bun:test";
import { continuousAngles, reduceKeys } from "../src/chr0-import.ts";
import { boneNamed } from "../src/model-operations.ts";

const turn = (x: number, y: number, z: number) => [1, 1, 1, x, y, z, 0, 0, 0];

describe("continuousAngles", () => {
  test("a full turn goes on past 180° instead of jumping back", () => {
    const wrapped = Array.from({ length: 37 }, (_, i) => turn(0, 0, ((i * 10 + 180) % 360) - 180));
    expect(continuousAngles(wrapped).map((values) => values[5])).toEqual(Array.from({ length: 37 }, (_, i) => i * 10));
  });
  test("the other three angles of the same rotation are followed back", () => {
    // (170, 80, 170) is the same rotation as (-10, 100, -10).
    const [, second] = continuousAngles([turn(-10, 95, -10), turn(170, 80, 170)]);
    expect(second.slice(3, 6)).toEqual([-10, 100, -10]);
  });
  test("scale and position are left alone", () => {
    expect(continuousAngles([[2, 3, 4, 0, 0, 0, 5, 6, 7]])).toEqual([[2, 3, 4, 0, 0, 0, 5, 6, 7]]);
  });
});

describe("reduceKeys", () => {
  const redraw = (keys: [number, number, number][], frame: number) => {
    const i = Math.max(1, keys.findIndex(([f]) => f >= frame)), [a, va, sa] = keys[i - 1], [b, vb, sb] = keys[i] ?? keys[i - 1];
    const span = b - a || 1, t = (frame - a) / span, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * va + (t3 - 2 * t2 + t) * sa * span + (3 * t2 - 2 * t3) * vb + (t3 - t2) * sb * span;
  };
  test("a still track keeps its two ends", () => {
    expect(reduceKeys(Array(500).fill(3), .01)).toEqual([[0, 3, 0], [499, 3, 0]]);
  });
  test("a wave is redrawn within the tolerance with far fewer keys", () => {
    const samples = Array.from({ length: 1000 }, (_, i) => 40 * Math.sin(i / 60) + 5 * Math.sin(i / 13));
    const keys = reduceKeys(samples, .05);
    expect(keys.length).toBeLessThan(250);
    samples.forEach((value, frame) => expect(Math.abs(redraw(keys, frame) - value)).toBeLessThanOrEqual(.0501));
  });
  test("a single frame is a single key", () => {
    expect(reduceKeys([7], .05)).toEqual([[0, 7, 0]]);
  });
});

test("a bone is not mistaken for one whose name ends the same", () => {
  const bones = [{ name: "Converted_Rig0_L_Head" }, { name: "Converted_Rig0_Head" }, { name: "Converted_Rig0_Bone_001" }];
  expect(boneNamed(bones, "Head")?.name).toBe("Converted_Rig0_Head");
  expect(boneNamed(bones, "L_Head")?.name).toBe("Converted_Rig0_L_Head");
  expect(boneNamed(bones, "Bone.001")?.name).toBe("Converted_Rig0_Bone_001");
  expect(boneNamed(bones, "Tail")).toBeUndefined();
});
