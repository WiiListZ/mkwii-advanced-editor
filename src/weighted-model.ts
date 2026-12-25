import { changeBRRESResources } from "./brres-resources.ts";
// @ts-ignore Shared JavaScript BRRES reader.
import { parseBRRES, signedNormalArrays } from "../web/js/formats/brres.js";
// @ts-ignore Shared with the editor.
import { addBoneAbove, copyImages, dropUnusedMixes, mergeModels, readModel, writeModel } from "../web/js/formats/mdl0-merge.js";

export type ImportedShape = { name: string; frames: number; shapes: {
  mesh: string; base: number[][]; targets: { name: string; positions: number[][]; values: number[] }[];
}[] };
export type ShapeController = { base: string; target: string; values: number[] };

const MODELS = "3DModels(NW4R)", TEXTURES = "Textures(NW4R)", PALETTES = "Palettes(NW4R)";

// Adds a bone above each of these bones of a model, for a file whose skeleton has none to be moved by
// (imported before there was one). Nothing looks different until that bone is moved.
export async function addParentBones(data: Uint8Array, modelName: string, bones: string[]) {
  const model: any = readModel(data, modelName), used = new Set(model.bones.map((bone: any) => bone.name.toLowerCase()));
  for (const name of bones) {
    const bone = model.bones.find((entry: any) => entry.name === name);
    if (!bone) throw new Error(`Bone ${name} not found`);
    let above = `${name}_Placement`;
    for (let n = 2; used.has(above.toLowerCase()); n++) above = `${name}_Placement_${n}`;
    used.add(above.toLowerCase());
    addBoneAbove(model, [bone], above);
  }
  const result = await changeBRRESResources(data, [{ folder: MODELS, name: modelName, data: writeModel(model) }]);
  const before = parseBRRES(data), after = parseBRRES(result);
  const old = before.models.find((entry: any) => entry.name === modelName), next = after.models.find((entry: any) => entry.name === modelName);
  const same = (a: any, b: any) => a.name === b.name && a.triangles === b.triangles && a.posed.every((value: number, i: number) => Math.abs(value - b.posed[i]) <= Math.max(.5, Math.abs(value) * 1e-4));
  if (!next || next.bones.length !== old.bones.length + bones.length || next.objects.length !== old.objects.length || !old.objects.every((part: any, i: number) => same(part, next.objects[i]))
    || after.models.length !== before.models.length || after.textures.size !== before.textures.size || after.chr.size !== before.chr.size)
    throw new Error("Preparing the skeleton to be moved changed the model");
  return result;
}

// The vertices of the imported model in the shape of each of its keys, as arrays of their own that the
// shape animation blends.
function addShapes(added: any, animation: ImportedShape) {
  const made: { base: any; target: any; values: number[] }[] = [];
  for (const shape of animation.shapes) {
    const arrays = added.pos.filter((entry: any) => entry.name === shape.mesh);
    if (!arrays.length) throw new Error(`Cannot match shape key mesh ${shape.mesh} to imported vertices`);
    for (const array of arrays) {
      const view = new DataView(array.bytes.buffer), start = view.getInt32(8), count = view.getUint16(0x1e);
      if (view.getUint32(0x14) !== 1 || view.getUint32(0x18) !== 4 || view.getUint8(0x1d) !== 12) throw new Error(`Shape key mesh ${shape.mesh} needs float position vertices`);
      if (start + count * 12 > array.bytes.length) throw new Error("Invalid position buffer for shape keys");
      const indices = Array.from({ length: count }, (_, i) => {
        const point = [0, 4, 8].map((offset) => view.getFloat32(start + i * 12 + offset));
        let match = -1, best = 0.0001;
        for (let j = 0; j < shape.base.length; j++) {
          const distance = point.reduce((sum, value, axis) => sum + (value - shape.base[j][axis]) ** 2, 0);
          if (distance < best) { best = distance; match = j; }
        }
        if (match < 0) throw new Error(`Cannot match shape key vertex in ${shape.mesh}`);
        return match;
      });
      for (const target of shape.targets) {
        if (target.positions.length !== shape.base.length || target.values.length !== animation.frames + 1) throw new Error("Invalid shape key frame or vertex count");
        const name = `${array.name}_${target.name}`.replace(/[^a-zA-Z0-9_-]/g, "_");
        if (added.pos.some((entry: any) => entry.name === name)) throw new Error(`Shape key name ${name} already exists`);
        const bytes = array.bytes.slice(), out = new DataView(bytes.buffer);
        for (let axis = 0; axis < 3; axis++) {
          const values = indices.map((index) => target.positions[index][axis]);
          values.forEach((value, i) => out.setFloat32(start + i * 12 + axis * 4, value));
          // The box around the vertices.
          out.setFloat32(0x20 + axis * 4, values.reduce((a, b) => Math.min(a, b), Infinity)); out.setFloat32(0x2c + axis * 4, values.reduce((a, b) => Math.max(a, b), -Infinity));
        }
        const copy = { ...array, name, bytes };
        added.pos.push(copy);
        made.push({ base: array, target: copy, values: target.values });
      }
    }
  }
  return made;
}

// ABMatt converts a rigged DAE, including multiple bone weights, into a separate BRRES. Its model is put
// into the track's; every other resource keeps its original bytes, and so do the textures that come with it.
// shapeControllers: filled with the vertex arrays each shape key moves. sharedTextures: those the track has
// already, checked by the caller. placement: the name of a bone added above the imported skeleton, that
// places the whole of it in the track.
export async function mergeWeightedModel(original: Uint8Array, imported: Uint8Array,
  shapeAnimation?: ImportedShape, shapeControllers: ShapeController[] = [], sharedTextures: ReadonlySet<string> = new Set(), placement = "") {
  // Unsigned normals (a flat road converted from OBJ) are not something the graphics chip reads.
  original = signedNormalArrays(original) || original;
  imported = signedNormalArrays(imported) || imported;
  const before = parseBRRES(original), donor = parseBRRES(imported);
  const old = before.models.find((entry: any) => entry.name === "course") || before.models[0];
  if (!old || donor.models.length !== 1) throw new Error("Weighted model import needs a target model and one imported model");
  const model: any = dropUnusedMixes(readModel(original, old.name)), added: any = readModel(imported, donor.models[0].name);
  const wanted = (name: string) => !sharedTextures.has(name);
  for (const kind of ["textures", "palettes"] as const) {
    const names = new Set([...before[kind].keys()].map((name: string) => name.toLowerCase()));
    if ([...donor[kind].keys()].some((name: string) => wanted(name) && names.has(name.toLowerCase()))) throw new Error("Imported texture name conflicts with a course texture");
  }
  const shapes = shapeAnimation ? addShapes(added, shapeAnimation) : [];
  if (placement) addBoneAbove(added, added.bones.filter((bone: any) => !bone.parent), placement);
  const counts = { objects: model.objects.length + added.objects.length, bones: model.bones.length + added.bones.length };
  mergeModels(model, added);
  for (const { base, target, values } of shapes) shapeControllers.push({ base: base.name, target: target.name, values });
  const result = await changeBRRESResources(original, [{ folder: MODELS, name: old.name, data: writeModel(model) }, ...copyImages(imported, TEXTURES, wanted), ...copyImages(imported, PALETTES, wanted)]);

  const after = parseBRRES(result), next = after.models.find((item: any) => item.name === old.name);
  if (!next || next.objects.length !== counts.objects || next.bones.length !== counts.bones || next.weights.size < model.matrices.filter((entry: any) => !entry.bone).length)
    throw new Error("Weighted model merge did not retain imported geometry, bones and weights");
  for (const object of old.objects) {
    const matching = next.objects.find((entry: any) => entry.name === object.name);
    if (!matching || matching.triangles !== object.triangles) throw new Error(`Weighted merge changed existing object ${object.name}`);
  }
  for (const other of before.models.filter((item: any) => item.name !== old.name)) {
    const retained = after.models.find((item: any) => item.name === other.name);
    if (!retained || retained.objects.length !== other.objects.length) throw new Error(`Weighted merge changed another model ${other.name}`);
  }
  for (const name of before.textures.keys()) if (!after.textures.has(name)) throw new Error(`Weighted merge removed texture ${name}`);
  for (const kind of ["chr", "srt", "pat", "clr", "shp", "vis"])
    for (const name of before[kind]?.keys?.() || []) if (!after[kind]?.has(name)) throw new Error(`Weighted merge removed ${kind} ${name}`);
  return result;
}
