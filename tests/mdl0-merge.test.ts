// A model taken apart and written again: as it was, with another one put into it, with a bone above others.
import { expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyImages, mergeModels, addBoneAbove, dropUnusedMixes, modelsOf, readModel, writeModel } from "../web/js/formats/mdl0-merge.js";
import { parseBRRES, writeTEX0 } from "../web/js/formats/brres.js";
import { changeBRRESResources } from "../src/brres-resources.ts";
import { addParentBones, mergeWeightedModel } from "../src/weighted-model.ts";
import { prepareBundledTools } from "../src/bundled-tools.ts";
import { oldBRRES } from "./old-brres.ts";

const MODELS = "3DModels(NW4R)";
const course = async (model: any) => changeBRRESResources(oldBRRES(), [{ folder: MODELS, name: "course", data: writeModel(model) }]);
const corners = (part: any) => Array.from(part.posed as Float32Array, (n) => Math.round(n * 1000) / 1000);
// The model taken apart, with the instruction to work out its bone, which the file leaves out.
const taken = () => { const model: any = readModel(oldBRRES(), "course"); model.tree.push({ bone: model.bones[0], parent: null }); return model; };
// Moves a bone of a model taken apart, and says so in its matrices.
function move(bone: any, x: number) {
  const v = new DataView(bone.bytes.buffer);
  v.setFloat32(0x38, x); v.setFloat32(0x7C, x); v.setFloat32(0xAC, -x); v.setUint32(0x14, v.getUint32(0x14) & ~7);
}

test("a model written again is the same", async () => {
  await prepareBundledTools(await mkdtemp(join(tmpdir(), "mkwii-merge-")));
  const before: any = parseBRRES(oldBRRES()).models[0], file = await course(taken()), after: any = parseBRRES(file).models[0];
  expect(modelsOf(file).map((model: any) => model.name)).toEqual(["course"]);
  expect(after.bones.map((bone: any) => [bone.name, bone.parent, bone.world])).toEqual(before.bones.map((bone: any) => [bone.name, bone.parent, bone.world]));
  expect(corners(after.objects[0])).toEqual(corners(before.objects[0]));
  expect(after.materials[0].name).toBe("paint");
  expect(after.materials[0].layers.map((layer: any) => layer.texture)).toEqual(before.materials[0].layers.map((layer: any) => layer.texture));
  expect(after.draws).toEqual(before.draws);
});

test("another model is put into a track's, with names of its own", async () => {
  const model: any = taken(), added: any = taken();
  // The added triangle hangs from its bone, 500 to the side.
  move(added.bones[0], 500);
  const view = new DataView(added.objects[0].bytes.buffer);
  expect(view.getInt32(8)).toBe(0);
  const after: any = parseBRRES(await course(mergeModels(model, added))).models[0];
  expect(after.bones.map((bone: any) => bone.name)).toEqual(["TopN", "TopN_2"]);
  expect(after.objects.map((part: any) => part.name)).toEqual(["polygon", "polygon_2"]);
  expect(after.materials.map((material: any) => material.name)).toEqual(["paint", "paint_2"]);
  expect(corners(after.objects[0]).filter((_, i) => i % 3 === 0).sort((a, b) => a - b)).toEqual([0, 0, 100]);
  expect(corners(after.objects[1]).map((n, i) => (i % 3 ? n : n - 500))).toEqual(corners(after.objects[0]));
  expect(after.draws.length).toBe(2);
});

test("a bone added above others carries them, and changes nothing until it is moved", async () => {
  const model: any = taken(), bone: any = addBoneAbove(model, [...model.bones], "Place");
  const still: any = parseBRRES(await course(model)).models[0];
  expect(still.bones.map((entry: any) => [entry.name, entry.parent])).toEqual([["Place", -1], ["TopN", 0]]);
  expect(corners(still.objects[0])).toEqual(corners(parseBRRES(oldBRRES()).models[0].objects[0]));
  new DataView(bone.bytes.buffer).setFloat32(0x38, 40);
  const moved: any = parseBRRES(await course(model)).models[0];
  expect(moved.bones[0].trans[0]).toBe(40);
  const file = await addParentBones(await course(taken()), "course", ["TopN"]);
  expect((parseBRRES(file).models[0] as any).bones.map((entry: any) => entry.name)).toEqual(["TopN_Placement", "TopN"]);
});

test("mixes of matrices that no face uses are left out", () => {
  const model: any = taken(), mix = { bone: null }, kept = { bone: null }, one = model.matrices[0];
  model.matrices.push(mix, kept);
  model.mix.push({ matrix: mix, terms: [{ matrix: one, weight: 1 }] }, { matrix: kept, terms: [{ matrix: one, weight: 1 }] });
  model.objects[0].matrix = kept;
  dropUnusedMixes(model);
  expect(model.matrices).toEqual([one, kept]);
  expect(model.mix.length).toBe(1);
});

test("an imported model brings its textures as they are, and one named like a track's is refused", async () => {
  const track = await course(taken());
  const pixels = new Uint8Array(8 * 8 * 4).fill(200), donor = await changeBRRESResources(track, [{ folder: "Textures(NW4R)", name: "brick", data: writeTEX0("brick", pixels, 8, 8, 5) }]);
  const [copy] = copyImages(donor, "Textures(NW4R)", () => true);
  expect([copy.folder, copy.name]).toEqual(["Textures(NW4R)", "brick"]);
  const merged = await mergeWeightedModel(track, donor, undefined, [], undefined, "Import_Placement"), after: any = parseBRRES(merged);
  expect([after.textures.get("brick").width, after.textures.get("brick").format]).toEqual([8, 5]);
  expect(after.models[0].bones.map((bone: any) => bone.name)).toEqual(["TopN", "Import_Placement", "TopN_2"]);
  await expect(mergeWeightedModel(donor, donor)).rejects.toThrow("conflicts");
});
