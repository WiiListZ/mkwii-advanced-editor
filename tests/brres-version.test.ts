// Files saved in versions for other games (MDL0 version 9…): found, converted without losing anything, reported.
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clashingNames, oldResources, rewrite, separateNames, upgradeBRRES } from "../web/js/formats/brres-version.js";
import { parseBRRES, writeTEX0 } from "../web/js/formats/brres.js";
import { writeCHR0, writeCLR0, writeSHP0, writeSRT0, writeVIS0 } from "../web/js/formats/anim-write.js";
import { writePAT0 } from "../web/js/formats/pat0.js";
import { changeBRRESResources } from "../src/brres-resources.ts";
import { prepareBundledTools } from "../src/bundled-tools.ts";
import { newSzsTree, setFilePath, findFile } from "../web/js/formats/u8.js";
import { TrackDocument } from "../web/js/editor/document.js";
import { Ops } from "../web/js/editor/ops.js";
import { validate } from "../web/js/editor/validate.js";
import { oldBRRES } from "./old-brres.ts";

const plain = (value: any) => JSON.stringify(value, (k, x) => (["offset", "headerOffset", "dataOffset", "headerSize", "version", "displayList", "boundsOffset", "reader", "_rgba"].includes(k) ? undefined : x instanceof Map || x instanceof Set ? [...x] : ArrayBuffer.isView(x) ? Array.from(x as any) : x));

test("a version 9 model becomes version 11 with the same bones, materials and polygons", () => {
  const before = oldBRRES(), after = upgradeBRRES(before), a: any = parseBRRES(before).models[0], b: any = parseBRRES(after).models[0];
  expect(oldResources(before)).toEqual([{ kind: "MDL0", name: "course", version: 9 }]);
  expect(oldResources(after)).toEqual([]);
  expect(b.version).toBe(11);
  expect(a.objects[0].triangles).toBe(1);
  expect(a.materials[0].srt[0].scale).toEqual([2, 3]);
  expect(a.materials[0].gx.blend.enabled).toBe(b.materials[0].gx.blend.enabled);
  for (const key of ["name", "bones", "materials", "objects", "draws", "min", "max"]) expect(plain(b[key])).toBe(plain(a[key]));
  // Where the game looks: sizes, the display list on 32 bytes, no fur.
  const v = new DataView(after.buffer), mat = b.materials[0].offset, model = 0x80;
  expect(v.getUint32(8)).toBe(after.length);
  expect(after.length % 32).toBe(0);
  expect(v.getUint32(model + 4)).toBe(0xC00 + after.length - before.length);
  expect((mat + v.getInt32(mat + 0x3C)) % 32).toBe(0);
  expect(v.getInt32(mat + 0x34)).toBe(0);
  expect(upgradeBRRES(after)).toBe(after);
});

test("Check says that the game crashes with it, and converts it in one undoable step", () => {
  const doc: any = new TrackDocument(), data = oldBRRES();
  doc.szs = newSzsTree(); setFilePath(doc.szs, "course_model.brres", data);
  const ops = new Ops(doc, { viewCenter: () => [0, 0, 0] } as any), found = () => (validate(doc, ops, null) as any[]).find((i) => /version 9,/.test(i.msg));
  const issue = found();
  expect(issue.crash).toBe(true);
  issue.fix.run();
  expect(found()).toBeUndefined();
  expect(oldResources(findFile(doc.szs, "course_model.brres")!.data)).toEqual([]);
  doc.undo();
  expect(found()).toBeDefined();
});

const PARTS = ["textures", "palettes", "chr", "srt", "pat", "clr", "vis", "shp"];
const contents = (data: Uint8Array) => { const file: any = parseBRRES(data); return Object.fromEntries([...PARTS.map((key) => [key, plain([...file[key]])]), ...["bones", "materials", "objects", "draws"].map((key) => [key, plain(file.models.map((m: any) => m[key]))])]); };

test("every offset of every kind of resource is followed: a file with room put in reads the same", async () => {
  const tools = await mkdtemp(join(tmpdir(), "mkwii-versions-"));
  await prepareBundledTools(tools);
  const wave = { keys: [{ f: 0, v: 0, t: 0 }, { f: 30, v: 50, t: 0 }, { f: 60, v: 0, t: 0 }] }, rgba = (n: number) => Uint8Array.from({ length: 8 * 8 * 4 }, (_, i) => (i * n) % 256);
  const change = (folder: string, name: string, data: Uint8Array) => ({ folder, name, data });
  const data = await changeBRRESResources(upgradeBRRES(oldBRRES()), [
    change("Textures(NW4R)", "picture", writeTEX0("picture", rgba(3), 8, 8, 6)), change("Textures(NW4R)", "second", writeTEX0("second", rgba(7), 8, 8, 6)),
    change("AnmChr(NW4R)", "move", writeCHR0({ name: "move", frames: 60, loop: true, scalingRule: 0, bones: new Map([["TopN", { code: 1, scale: null, rot: [{ const: 0 }, wave, { const: 0 }], trans: null }]]) })),
    change("AnmTexSrt(NW4R)", "slide", writeSRT0({ name: "slide", frames: 60, loop: true, texMtxMode: 0, materials: new Map([["paint", [{ index: 0, scale: null, rot: null, trans: [wave, { const: 0 }] }]]]) })),
    change("AnmTexPat(NW4R)", "swap", writePAT0({ name: "swap", frames: 20, loop: true, materials: new Map([["paint", [{ index: 0, keys: [{ frame: 0, texture: "picture" }, { frame: 10, texture: "second" }] }]]]) })),
    change("AnmClr(NW4R)", "tint", writeCLR0({ name: "tint", frames: 2, loop: true, materials: new Map([["paint", [{ target: 0, mask: 0, colors: [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]] }]]]) })),
    change("AnmVis(NW4R)", "blink", writeVIS0({ name: "blink", frames: 3, loop: true, bones: new Map([["TopN", [true, false, true, false]]]) })),
    change("AnmShp(NW4R)", "bend", writeSHP0({ name: "bend", frames: 60, loop: true, entries: new Map([["points", { flags: 3, targets: [{ name: "points", track: wave }, { name: "bent", track: { const: 1 } }] }]]) })),
  ]);
  const before = contents(data);
  for (const key of ["chr", "srt", "pat", "clr", "vis", "shp"]) expect(before[key].length).toBeGreaterThan(20);
  expect(contents(rewrite(data, { room: 32 }))).toEqual(before);
  expect(upgradeBRRES(data)).toBe(data);
  // As another program wrote it: a texture of version 1 is only marked, version 2 has its fields later.
  const old = data.slice(), v = new DataView(old.buffer), at = parseBRRES(data).textures.get("picture").offset;
  old.copyWithin(at + 0x14, at + 0x10, at + 0x30); v.setInt32(at + 0x10, 0); v.setUint32(at + 8, 2);
  expect(oldResources(old)).toEqual([]);
  expect(contents(old).textures).toBe(before.textures);
  expect(contents(upgradeBRRES(old))).toEqual(before);
  expect(oldResources(upgradeBRRES(old), { all: true })).toEqual([]);
});

test("textures whose names differ only in capitals stay two when the tools change the file", async () => {
  await prepareBundledTools(await mkdtemp(join(tmpdir(), "mkwii-versions-")));
  const flat = (n: number) => writeTEX0("wall", new Uint8Array(8 * 8 * 4).fill(n), 8, 8, 6), change = (name: string, data: Uint8Array) => ({ folder: "Textures(NW4R)", name, data });
  const data = await changeBRRESResources(upgradeBRRES(oldBRRES()), [change("wall", flat(10)), change("picture", flat(200))]);
  const renamed = rewrite(data, { rename: { TEX0: new Map([["picture", "Wall"]]), PLT0: new Map() } }), file: any = parseBRRES(renamed);
  expect([...file.textures.keys()].sort()).toEqual(["Wall", "wall"]);
  expect(file.models[0].materials[0].layers[0].texture).toBe("Wall");
  expect([...clashingNames(renamed).TEX0].flat().map((n) => n.toLowerCase())).toEqual(["wall", "wall_2"]);
  const apart: any = parseBRRES(separateNames(renamed)), changed: any = parseBRRES(await changeBRRESResources(renamed, [change("third", flat(90))]));
  expect(apart.textures.size).toBe(2);
  expect(apart.textures.has(apart.models[0].materials[0].layers[0].texture)).toBe(true);
  expect(changed.textures.size).toBe(3);
  const pixels = [...changed.textures.values()].map((t: any) => t.reader.d[t.dataOffset]).sort((a, b) => a - b);
  expect(pixels).toEqual([10, 90, 200]);
  // Each keeps its name, and one of the two can be replaced.
  expect([...changed.textures.keys()].sort()).toEqual(["Wall", "third", "wall"]);
  const one: any = parseBRRES(await changeBRRESResources(renamed, [change("Wall", flat(60))]));
  expect(["Wall", "wall"].map((n) => one.textures.get(n).reader.d[one.textures.get(n).dataOffset])).toEqual([60, 10]);
  expect(one.models[0].materials[0].layers[0].texture).toBe("Wall");
});

// The game's disc keeps objects from its early development, with models of version 8, animations of
// version 3 and textures of version 1, which it never loads.
const early = process.env.MKWII_GAME_DIR && join(process.env.MKWII_GAME_DIR, "Race", "Course", "Object");
test.skipIf(!early || !existsSync(early))("the early objects on the game's disc come to its final versions unchanged", () => {
  let converted = 0;
  for (const name of readdirSync(early!).filter((n) => n.endsWith(".brres"))) {
    const data = new Uint8Array(readFileSync(join(early!, name)));
    if (!oldResources(data).length) continue;
    const next = upgradeBRRES(data);
    expect(oldResources(next, { all: true })).toEqual([]);
    expect(contents(next)).toEqual(contents(data));
    converted++;
  }
  expect(converted).toBeGreaterThan(0);
});
