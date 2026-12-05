import { expect, test } from "bun:test";
import { frameStarts, frameTextureNames, patternWithFrames, textureLayers } from "../web/js/editor/animated-texture.js";
import { readPAT0, writePAT0 } from "../web/js/formats/pat0.js";

test("GIF frame times become game frames, at the chosen speed", () => {
  // 100 ms = 6 game frames; a frame without a delay plays for 100 ms; nothing lasts under one frame.
  expect(frameStarts([100, 0, 5])).toEqual({ starts: [0, 6, 12], length: 13 });
  expect(frameStarts([100, 100], 2)).toEqual({ starts: [0, 3], length: 6 });
  expect(frameStarts([100, 100], 0.5)).toEqual({ starts: [0, 12], length: 24 });
  expect(() => frameStarts([100], 0)).toThrow();
});

test("frame textures get their own names beside the texture", () => {
  expect(frameTextureNames("screen", 3)).toEqual(["screen", "screen_f1", "screen_f2"]);
  expect(frameTextureNames("screen", 2, new Set(["screen_f1"]))).toEqual(["screen", "screen_f1_2"]);
});

test("the pattern swaps every layer of the texture and keeps what the animation had", () => {
  const model = { materials: [
    { name: "m_screen", layers: [{ texture: "glow" }, { texture: "screen" }] },
    { name: "m_other", layers: [{ texture: "screen" }] },
    { name: "m_wall", layers: [{ texture: "wall" }] },
  ] };
  const layers = textureLayers(model, "screen");
  expect(layers).toEqual([{ material: "m_screen", slot: 1 }, { material: "m_other", slot: 0 }]);
  const timing = frameStarts([100, 100]);
  // New: one cycle.
  const fresh = patternWithFrames(null, "course", layers, ["screen", "screen_f1"], timing);
  expect(fresh.frames).toBe(12);
  expect(fresh.materials.get("m_screen")![0].keys).toEqual([{ frame: 0, texture: "screen" }, { frame: 6, texture: "screen_f1" }]);
  // Into an existing animation of 30 frames: its other material stays, and both loop whole over 60
  // frames, the least common multiple of 30 and 12.
  const existing = { name: "course", frames: 30, loop: true, materials: new Map([["m_wall", [{ index: 0, keys: [{ frame: 0, texture: "wall" }, { frame: 15, texture: "wall2" }] }]]]) };
  const merged = patternWithFrames(existing, "course", layers, ["screen", "screen_f1"], timing);
  expect(merged.frames).toBe(60);
  expect(merged.materials.get("m_wall")![0].keys).toEqual([{ frame: 0, texture: "wall" }, { frame: 15, texture: "wall2" }, { frame: 30, texture: "wall" }, { frame: 45, texture: "wall2" }]);
  expect(merged.materials.get("m_other")![0].keys.map((k: any) => k.frame)).toEqual([0, 6, 12, 18, 24, 30, 36, 42, 48, 54]);
  // A length that divides the animation's keeps it as it is.
  expect(patternWithFrames(existing, "course", layers, ["screen", "screen_f1"], frameStarts([250, 250])).frames).toBe(30);
  // An animation that plays once (a driver's expression) keeps its length; the cycle repeats within it.
  const once = { ...existing, loop: false };
  const inOnce = patternWithFrames(once, "1st", layers, ["screen", "screen_f1"], timing);
  expect(inOnce.frames).toBe(30);
  expect(inOnce.loop).toBe(false);
  expect(inOnce.materials.get("m_other")![0].keys.map((k: any) => k.frame)).toEqual([0, 6, 12, 18, 24]);
  // An image put again on the same texture: its earlier animation goes, with its length.
  const again = patternWithFrames(fresh, "course", layers, ["screen", "screen_f1"], frameStarts([100, 100], 2));
  expect(again.frames).toBe(6);
  // It writes and reads back as the game's format.
  const back = readPAT0(writePAT0(merged));
  expect(back.frames).toBe(60);
  expect(back.materials.get("m_screen")![0]).toMatchObject({ index: 1 });
  expect(back.materials.get("m_screen")![0].keys.map((k: any) => k.texture)).toEqual(Array.from({ length: 10 }, (_, i) => i % 2 ? "screen_f1" : "screen"));
});

test("whether the game plays a texture animation on an object", async () => {
  const { objectTextureAnimationPlayback } = await import("../web/js/data/object-texture-animations.js");
  // Its own file in the game has one by the model's name: its code plays them.
  expect(objectTextureAnimationPlayback("MiiSignWario", ["MiiSignWario"])).toMatchObject({ status: "plays", where: "Wario's Gold Mine" });
  // Its animations have other names (a colour chosen by the object): not this one.
  expect(objectTextureAnimationPlayback("poihana", ["poihana-shadow", "poihana"])).toMatchObject({ status: "other", animations: ["body_color"] });
  // Never one in the game's files.
  expect(objectTextureAnimationPlayback("dokan_sfc", ["dokan_sfc"]).status).toBe("none");
});

test("a heavy GIF is cut: a range, one frame every N, keeping its timing", async () => {
  const { keepFrames, everyToFit } = await import("../web/js/editor/animated-texture.js");
  const d = [100, 100, 100, 100, 100, 100, 100];
  // One every 3: frames 0, 3, 6; each shows for the frames it stands for.
  expect(keepFrames(d, { every: 3 })).toEqual({ indices: [0, 3, 6], durations: [300, 300, 100] });
  // A range only.
  expect(keepFrames(d, { from: 2, to: 4 })).toEqual({ indices: [2, 3, 4], durations: [100, 100, 100] });
  // 50 frames of 256 KB under 1 MB: 5 frames at most (4 extra), so one every 10.
  expect(everyToFit(50, 256 * 1024)).toBe(10);
  expect(everyToFit(4, 1024)).toBe(1);
});
