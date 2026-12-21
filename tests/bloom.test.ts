// What the 3D view takes from a track's bloom file, as the game's code works it out.
import { expect, test } from "bun:test";
import { bloomSettings } from "../web/js/editor/bloom.js";

// Luigi Circuit.
const values = { thresholdAmount: .15, thresholdColor: [255, 255, 255, 255], compositeColor: [138, 128, 96, 255], blurFlags: 11, blur0Radius: 2, blur0Intensity: .8, blur1Radius: 3, blur1Intensity: .05,
  compositeBlendMode: 1, blur1NumPasses: 2, bokehColorScale0: .1, bokehColorScale1: .5 };

test("the settings of a track's glow", () => {
  const s = bloomSettings(values)!;
  expect(s.threshold[0]).toBeCloseTo((16 + 219 * .15) / 255, 6);
  expect(s.near).toEqual({ radius: 2, strength: 204 / 255 });
  expect(s.far).toEqual([{ samples: 8, radius: 3, strength: 12 / 255 }, { samples: 16, radius: 6, strength: 6 / 255 }]);
  expect([s.divide, s.additive, s.amounts]).toEqual([4, false, [.1, .5]]);
});

test("no file, or a black glow, draws nothing; flag 1 off leaves out the second blur", () => {
  expect(bloomSettings(null)).toBeNull();
  expect(bloomSettings({ ...values, compositeColor: [0, 0, 0, 255] })).toBeNull();
  expect(bloomSettings({ ...values, blurFlags: 10 })!.far).toEqual([]);
  expect(bloomSettings({ ...values, blurFlags: 15 })!.divide).toBe(2);
});
