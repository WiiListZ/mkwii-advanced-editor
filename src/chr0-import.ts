import { existsSync } from "node:fs";
import { join } from "node:path";
import { changeBRRESResources } from "./brres-resources.ts";
// @ts-ignore Shared reader used by the editor.
import { parseBRRES, evalTrack } from "../web/js/formats/brres.js";
// @ts-ignore Shared with the editor.
import { writeCHR0 } from "../web/js/formats/anim-write.js";

export type ImportedAnimation = {
  name: string;
  frames: number;
  bones: Record<string, { frames: number[][] }>;
};

// Wiimm's SZS tools: MKWII_WSZST, PATH, or the installer's default folder.
export const wszstPath = () => [
  process.env.MKWII_WSZST,
  Bun.which("wszst"),
  join(process.env.ProgramW6432 || "C:\\Program Files", "Wiimm", "SZS", "wszst.exe"),
  join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Wiimm", "SZS", "wszst.exe"),
].filter(Boolean).find((path) => existsSync(path!)) || null;

/**
 * The same rotations with each angle as near as it can be to the frame before. A matrix gives angles
 * between -180 and 180, and two sets of them for one rotation: taken frame by frame they jump, and the
 * game would turn the bone all the way round between two frames.
 */
export function continuousAngles(frames: number[][]) {
  const near = (value: number, to: number) => value + Math.round((to - value) / 360) * 360;
  let last: number[] | null = null;
  return frames.map((values) => {
    const angles = values.slice(3, 6);
    if (last) {
      const previous = last;
      const ways = [angles, [angles[0] + 180, 180 - angles[1], angles[2] + 180]].map((way) => way.map((value, i) => near(value, previous[i])));
      const distance = (way: number[]) => way.reduce((sum, value, i) => sum + Math.abs(value - previous[i]), 0);
      last = distance(ways[1]) < distance(ways[0]) - 1e-6 ? ways[1] : ways[0];
    } else last = angles;
    return [...values.slice(0, 3), ...last, ...values.slice(6)];
  });
}

/**
 * The keyframes (frame, value, slope) that redraw a sampled curve within `tolerance`. One key per frame
 * on every track of a detailed skeleton would take tens of megabytes, more than a BRRES can hold.
 */
export function reduceKeys(samples: number[], tolerance: number): [number, number, number][] {
  const end = samples.length - 1;
  const slope = (f: number) => end ? (samples[Math.min(end, f + 1)] - samples[Math.max(0, f - 1)]) / (f > 0 && f < end ? 2 : 1) : 0;
  const kept = new Set([0, end]), open: [number, number][] = [[0, end]];
  while (open.length) {
    const [a, b] = open.pop()!, span = b - a;
    if (span < 2) continue;
    const va = samples[a], vb = samples[b], sa = slope(a) * span, sb = slope(b) * span;
    let worst = tolerance, at = -1;
    for (let f = a + 1; f < b; f++) {
      const t = (f - a) / span, t2 = t * t, t3 = t2 * t;
      const error = Math.abs((2 * t3 - 3 * t2 + 1) * va + (t3 - 2 * t2 + t) * sa + (3 * t2 - 2 * t3) * vb + (t3 - t2) * sb - samples[f]);
      if (error > worst) { worst = error; at = f; }
    }
    if (at >= 0) { kept.add(at); open.push([a, at], [at, b]); }
  }
  return [...kept].sort((a, b) => a - b).map((f) => [f, samples[f], slope(f)]);
}

/** Removes one CHR0 animation from a BRRES. */
export async function removeCHR0(brres: Uint8Array, name: string) {
  const before = parseBRRES(brres);
  if (!before.chr.has(name)) throw new Error(`Animation ${name} not found`);
  const result = await changeBRRESResources(brres, [{ folder: "AnmChr(NW4R)", name, data: null }]), after = parseBRRES(result);
  if (after.chr.has(name) || after.chr.size !== before.chr.size - 1 || after.models.length !== before.models.length || after.textures.size !== before.textures.size
    || after.srt.size !== before.srt.size || after.pat.size !== before.pat.size || after.clr.size !== before.clr.size)
    throw new Error("Removing the animation changed other parts of the BRRES");
  return result;
}

/** Adds sampled Blender bone transforms as CHR0 animations (one per entry) inside a course BRRES. */
export async function attachCHR0(brres: Uint8Array, animations: ImportedAnimation | ImportedAnimation[]) {
  const list = Array.isArray(animations) ? animations : [animations];
  const before = parseBRRES(brres), model = before.models.find((m: any) => m.name === "course") || before.models[0];
  if (!model || !list.length || list.some((animation) => !Number.isInteger(animation.frames) || animation.frames < 1 || animation.frames > 65534)) throw new Error("Invalid imported animation");
  const added: { name: string; frames: number; bones: string[]; data: Uint8Array }[] = [], names = new Set<string>(before.chr.keys());
  for (const animation of list) {
    const bones = new Map<string, any>();
    // Positions are kept to a small part of the skeleton's own size, whatever unit it is in.
    let reach = 0;
    for (const { frames } of Object.values(animation.bones)) for (const values of frames) for (let i = 6; i < 9; i++) reach = Math.max(reach, Math.abs(values[i]));
    const tolerances = [.0005, .05, Math.max(1e-6, reach * 1e-4)];
    for (const [sourceName, boneData] of Object.entries(animation.bones)) {
      const normalized = sourceName.replace(/\.(\d+)/g, "_$1");
      const candidates = model.bones.filter((b: any) => b.name === normalized);
      if (candidates.length !== 1) throw new Error(`Imported animation bone ${sourceName} cannot be matched to one model bone`);
      if (boneData.frames.length !== animation.frames + 1) throw new Error(`Invalid frame count for bone ${sourceName}`);
      boneData.frames.forEach((values, frame) => { if (values.length !== 9 || !values.every(Number.isFinite)) throw new Error(`Invalid transform for ${sourceName}, frame ${frame}`); });
      const frames = continuousAngles(boneData.frames);
      const track = (axis: number) => {
        const keys = reduceKeys(frames.map((values) => values[axis]), tolerances[Math.floor(axis / 3)]);
        return keys.every(([, value]) => value === keys[0][1]) ? { const: keys[0][1] } : { keys: keys.map(([f, v, t]) => ({ f, v, t })) };
      };
      bones.set(candidates[0].name, { scale: [0, 1, 2].map(track), rot: [3, 4, 5].map(track), trans: [6, 7, 8].map(track) });
    }
    if (!bones.size) throw new Error("Animated model has no bones");
    // "Rig|Walk" is the animation "Walk" of that rig.
    const baseName = (animation.name.split("|").pop() || "").replace(/[^a-zA-Z0-9_-]/g, "_") || "Imported";
    let name = `${baseName.slice(0, 24)}_CHR`;
    for (let i = 1; names.has(name); i++) name = `${baseName.slice(0, 20)}_${i}_CHR`;
    names.add(name);
    added.push({ name, frames: animation.frames, bones: [...bones.keys()], data: writeCHR0({ name, frames: animation.frames, loop: true, scalingRule: 0, bones }) });
  }
  const result = await changeBRRESResources(brres, added.map(({ name, data }) => ({ folder: "AnmChr(NW4R)", name, data })));
  const after = parseBRRES(result), next = after.models.find((m: any) => m.name === model.name);
  if (!next || next.objects.length !== model.objects.length || after.textures.size !== before.textures.size || [...before.chr.keys()].some((name) => !after.chr.has(name)))
    throw new Error("The saved BRRES did not preserve the model and CHR0 animations");
  for (const { name, frames, bones } of added) {
    const chr = after.chr.get(name);
    if (!chr || chr.frames !== frames) throw new Error(`The saved BRRES lost the CHR0 animation ${name}`);
    for (const bone of bones) {
      const parsed = chr.bones.get(bone);
      if (!parsed || !Number.isFinite(evalTrack(parsed.trans?.[0] ?? { const: 0 }, 0))) throw new Error(`Saved CHR0 bone ${bone} is invalid (${[...chr.bones.keys()].join(", ")})`);
    }
  }
  return result;
}
