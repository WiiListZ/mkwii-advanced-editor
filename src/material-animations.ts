import { changeBRRESResources, type BRRESChange } from "./brres-resources.ts";
// @ts-ignore Shared BRRES reader.
import { parseBRRES } from "../web/js/formats/brres.js";
// @ts-ignore Shared with the editor.
import { writeCLR0, writeSRT0 } from "../web/js/formats/anim-write.js";

export type MaterialAnimation = {
  name: string;
  frames: number;
  materials: { name: string; uv?: { scaleX: number; scaleY: number; rotation: number; transX: number; transY: number }[]; color?: number[][] }[];
};

const safeName = (name: string) => name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 28) || "Imported";
const changed = (samples: number[]) => samples.some((value) => Math.abs(value - samples[0]) > 1e-6);
const track = (values: number[]) => changed(values) ? { linear: values } : { const: values[0] };
// An imported material doubles its colour after multiplying the texture by it: half is the texture as it is.
const halved = ([r, g, b, a = 1]: number[]) => [r * 128 / 255, g * 128 / 255, b * 128 / 255, a];

export async function attachMaterialAnimations(brres: Uint8Array, animation: MaterialAnimation) {
  if (!animation.materials?.length) return brres;
  if (!Number.isInteger(animation.frames) || animation.frames < 1 || animation.frames > 65534) throw new Error("Invalid material animation length");
  const before = parseBRRES(brres), model = before.models.find((m: any) => m.name === "course") || before.models[0];
  if (!model) throw new Error("The course has no model");
  const materialNames = new Set<string>(model.materials.map((m: any) => m.name));
  const srts = new Map<string, any>(), clrs = new Map<string, any>();
  for (const material of animation.materials) {
    const name = materialNames.has(material.name) ? material.name : [...materialNames].find((n: string) => n.endsWith("_" + material.name));
    if (!name) throw new Error(`Imported material ${material.name} was not found in the course model`);
    if (material.uv?.length === animation.frames + 1) {
      const axes = ["scaleX", "scaleY", "rotation", "transX", "transY"] as const;
      const values = axes.map((axis) => material.uv!.map((frame) => frame[axis]));
      const [scaleX, scaleY, rot, transX, transY] = values.map(track);
      if (values.some(changed)) srts.set(name, [{ index: 0, scale: [scaleX, scaleY], rot, trans: [transX, transY] }]);
    }
    if (material.color?.length === animation.frames + 1 && material.color.some((frame) => frame.some((v, i) => Math.abs(v - material.color![0][i]) > 1 / 255))) {
      clrs.set(name, [{ target: 0, mask: 0, colors: material.color.map(halved) }]);
    }
  }
  if (!srts.size && !clrs.size) return brres;
  const name = safeName(animation.name);
  let srtName = `${name}_SRT`, clrName = `${name}_CLR`;
  for (let i = 1; before.srt.has(srtName); i++) srtName = `${name.slice(0, 22)}_${i}_SRT`;
  for (let i = 1; before.clr.has(clrName); i++) clrName = `${name.slice(0, 22)}_${i}_CLR`;
  const changes: BRRESChange[] = [];
  if (srts.size) changes.push({ folder: "AnmTexSrt(NW4R)", name: srtName, data: writeSRT0({ name: srtName, frames: animation.frames, loop: true, texMtxMode: 0, materials: srts }) });
  if (clrs.size) changes.push({ folder: "AnmClr(NW4R)", name: clrName, data: writeCLR0({ name: clrName, frames: animation.frames, loop: true, materials: clrs }) });
  const result = await changeBRRESResources(brres, changes), after = parseBRRES(result);
  const resultModel = after.models.find((m: any) => m.name === model.name);
  if (!resultModel || resultModel.objects.length !== model.objects.length || after.textures.size !== before.textures.size
    || [...before.chr.keys()].some((n) => !after.chr.has(n)) || [...before.srt.keys()].some((n) => !after.srt.has(n))
    || (srts.size && !after.srt.has(srtName)) || (clrs.size && !after.clr.has(clrName)))
    throw new Error("Material animation import changed existing model resources");
  return result;
}
