// Animations put together so that the game plays all of them, and the entry codes it reads them by.
import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { prepareBundledTools } from "../src/bundled-tools.ts";
import { changeBRRESResources } from "../src/brres-resources.ts";
import { buildGeneratedTrackModels } from "../src/generated-track-models.ts";
import { commonLength, joinAnimations, joinedMotion, motionProblems } from "../web/js/formats/anim-merge.js";
import { writeCHR0, writeSHP0, writeSRT0 } from "../web/js/formats/anim-write.js";
import { evalTrack, parseBRRES } from "../web/js/formats/brres.js";
import { findFile, parseU8 } from "../web/js/formats/u8.js";

const FOLDER = { chr: "AnmChr(NW4R)", shp: "AnmShp(NW4R)", srt: "AnmTexSrt(NW4R)" };
const wave = (frames: number, size: number) => ({ keys: [{ f: 0, v: 0, t: 0 }, { f: frames / 2, v: size, t: 0 }, { f: frames, v: 0, t: 0 }] });
const turning = (name: string, frames: number, bone: string, size = 90) => ({ name, frames, loop: true, scalingRule: 0,
  bones: new Map([[bone, { code: 1, scale: null, rot: [{ const: 0 }, wave(frames, size), { const: 0 }], trans: null }]]) });

describe("commonLength", () => {
  const plan = (...frames: number[]) => commonLength(frames.map((f) => ({ frames: f, loop: true })));
  test("equal lengths stay, and one that fits in the other is repeated", () => {
    expect(plan(60, 60)).toEqual({ length: 60, plan: [{ times: 1, stretch: 1 }, { times: 1, stretch: 1 }] });
    expect(plan(120, 40)).toEqual({ length: 120, plan: [{ times: 1, stretch: 1 }, { times: 3, stretch: 1 }] });
    expect(plan(1350, 60)).toEqual({ length: 2700, plan: [{ times: 2, stretch: 1 }, { times: 45, stretch: 1 }] });
  });
  test("lengths without a common multiple change speed by a little at most, within a file's frames", () => {
    for (const frames of [[61, 100], [977, 1013, 61], [40000, 39999]]) {
      const { length, plan: parts } = plan(...frames);
      expect(length).toBeLessThanOrEqual(65534);
      parts.forEach((part, i) => { expect(part.times * frames[i] * part.stretch).toBeCloseTo(length, 6); expect(Math.abs(part.stretch - 1)).toBeLessThan(.03); });
    }
  });
});

test("joined bone animations play the same as each one did", () => {
  const a = turning("A", 60, "Tail"), b = turning("B", 90, "Head", 45), joined = joinAnimations("chr", [a, b], "course");
  expect([joined.name, joined.frames, joined.bones.size]).toEqual(["course", 180, 2]);
  for (let f = 0; f < 180; f++) {
    expect(evalTrack(joined.bones.get("Tail").rot[1], f)).toBeCloseTo(evalTrack(a.bones.get("Tail")!.rot[1], f % 60), 3);
    expect(evalTrack(joined.bones.get("Head").rot[1], f)).toBeCloseTo(evalTrack(b.bones.get("Head")!.rot[1], f % 90), 3);
  }
});

// The codes every animation of the game has: bit 5 rotation zero, bit 6 translation zero, never with a track.
test("a bone with the same rotation on every axis keeps its three tracks", () => {
  const same = wave(30, 10), data = writeCHR0({ name: "Same", frames: 30, loop: true, bones: new Map<string, any>([
    ["all", { code: 1, scale: [same, same, same], rot: [same, same, same], trans: [same, same, same] }],
    ["still", { code: 1, scale: [{ const: 2 }, { const: 2 }, { const: 2 }], rot: [{ const: 0 }, { const: 0 }, { const: 0 }], trans: null }]]) });
  const v = new DataView(data.buffer), group = v.getInt32(0x10), code = (i: number) => v.getUint32(group + v.getInt32(group + 24 + i * 16 + 12) + 4);
  expect(code(0) & 0x7F).toBe(0x11); // one track only for the scale
  expect((code(0) >>> 13) & 0x1FF).toBe(0);
  expect(code(1) & 0x7F).toBe(0x51); // no translation
  expect((code(1) >>> 13) & 0x1FF).toBe(0x1FF);
});

test("SRT0 entries without a part say that it is fixed", () => {
  const data = writeSRT0({ name: "Flow", frames: 30, loop: true, texMtxMode: 0, materials: new Map([["road", [{ index: 0, scale: null, rot: null, trans: [wave(30, 1), { const: 0 }] }]]]) });
  const v = new DataView(data.buffer), group = v.getInt32(0x10), material = group + v.getInt32(group + 24 + 12);
  expect(v.getUint32(material + v.getInt32(material + 12))).toBe(0b1011110111); // as in Luigi Circuit's course2
});

async function withTools(run: (base: Uint8Array) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "mkwii-merge-test-")), old = { a: process.env.MKWII_ABMATT, w: process.env.MKWII_WSZST, p: process.env.PATH };
  try {
    await prepareBundledTools(dir);
    const models = await buildGeneratedTrackModels({ materials: { road: { color: [1, 0, 0] } }, tris: [{ mat: "road", v: [0, 0, 0, 1000, 0, 0, 0, 0, 1000], uv: [0, 0, 1, 0, 0, 1] }] });
    await run(findFile(parseU8(models), "course_model.brres")!.data);
  } finally {
    for (const [key, value] of [["MKWII_ABMATT", old.a], ["MKWII_WSZST", old.w], ["PATH", old.p]] as const) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (resolve(dir).startsWith(resolve(tmpdir()) + sep)) await rm(dir, { recursive: true, force: true });
  }
}

describe.skipIf(process.platform !== "win32")("in a track model", () => {
  test("five skeletons and two shapes become one animation each, with the data each entry leads to", async () => {
    await withTools(async (base) => {
      const shape = (name: string, mesh: string) => ({ name, frames: 60, loop: true, entries: new Map([[mesh, { flags: 3, targets: [{ name: mesh, track: wave(60, -1) }, { name: `${mesh}_big`, track: wave(60, 1) }] }]]) });
      const many = await changeBRRESResources(base, [
        ...[1, 2, 3, 4, 5].map((i) => ({ folder: FOLDER.chr, name: `Move${i}`, data: writeCHR0(turning(`Move${i}`, 60, `Bone${i}`)) })),
        ...["one", "two"].map((mesh) => ({ folder: FOLDER.shp, name: `Grow_${mesh}`, data: writeSHP0(shape(`Grow_${mesh}`, mesh)) })),
        // After the bones in the file: their place must not move with the new, only file of the folder before.
        { folder: FOLDER.srt, name: "course", data: writeSRT0({ name: "course", frames: 30, loop: true, texMtxMode: 0, materials: new Map([["road", [{ index: 0, scale: null, rot: null, trans: [wave(30, 1), { const: 0 }] }]]]) }) },
      ]);
      expect(motionProblems(parseBRRES(many)).map((p: any) => [p.kind, p.count])).toEqual([["chr", 5], ["shp", 2]]);
      const after = parseBRRES(await changeBRRESResources(many, joinedMotion(parseBRRES(many))));
      expect([...after.chr.keys()]).toEqual(["course"]);
      expect([...after.chr.get("course")!.bones.keys()].sort()).toEqual([1, 2, 3, 4, 5].map((i) => `Bone${i}`));
      expect([...after.shp.values()].map((s: any) => [...s.entries.keys()].sort())).toEqual([["one", "two"]]);
      expect(after.shp.get("course")!.entries.get("two").targets.map((t: any) => t.name)).toEqual(["two", "two_big"]);
      expect([...after.srt.keys()]).toEqual(["course"]);
      expect(motionProblems(after)).toEqual([]);
      expect(joinedMotion(after)).toEqual([]);
      // An object's own model keeps its animations apart.
      expect(joinedMotion(parseBRRES(many), { limits: false })).toEqual([]);
    });
  }, 120000);

  test("a bone animation an earlier version wrote with one track for three axes is written again", async () => {
    await withTools(async (base) => {
      const same = wave(30, 10), data = writeCHR0({ name: "Old", frames: 30, loop: true, bones: new Map<string, any>([["Arm", { code: 1, scale: null, rot: [same, same, same], trans: null }]]) });
      // As it was: bit 5 and a single offset.
      const v = new DataView(data.buffer), group = v.getInt32(0x10), entry = group + v.getInt32(group + 24 + 12);
      v.setUint32(entry + 4, v.getUint32(entry + 4) | 0x20);
      const old = parseBRRES(await changeBRRESResources(base, [{ folder: FOLDER.chr, name: "Old", data }]));
      expect(old.chr.get("Old")!.legacy).toBe(true);
      for (const options of [{}, { limits: false }]) {
        const [change, ...rest] = joinedMotion(old, options);
        expect([change.name, rest.length]).toEqual(["Old", 0]);
        const next = parseBRRES(await changeBRRESResources(base, [change])).chr.get("Old")!;
        expect(next.legacy).toBe(false);
        for (const track of next.bones.get("Arm").rot) expect(evalTrack(track, 15)).toBeCloseTo(10, 3);
      }
    });
  }, 120000);
});
