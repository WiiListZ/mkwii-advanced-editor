import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
// @ts-ignore Shared reader used by the editor.
import { parseBRRES, evalTrack, signedNormalArrays } from "../web/js/formats/brres.js";
// @ts-ignore Shared with the editor.
import { separateNames } from "../web/js/formats/brres-version.js";

export type ImportedAnimation = {
  name: string;
  frames: number;
  bones: Record<string, { frames: number[][] }>;
};

export const rszstPath = () => [
  process.env.MKWII_RSZST,
  join(homedir(), "Documents", "RiiStudio", "rszst.exe"),
  Bun.which("rszst"),
].filter(Boolean).find((path) => existsSync(path!));

// Wiimm's SZS tools: MKWII_WSZST, PATH, or the installer's default folder.
export const wszstPath = () => [
  process.env.MKWII_WSZST,
  Bun.which("wszst"),
  join(process.env.ProgramW6432 || "C:\\Program Files", "Wiimm", "SZS", "wszst.exe"),
  join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Wiimm", "SZS", "wszst.exe"),
].filter(Boolean).find((path) => existsSync(path!)) || null;

async function run(exe: string, cwd: string, ...args: string[]) {
  const child = Bun.spawn([exe, ...args], { cwd, env: process.env, stdout: "pipe", stderr: "pipe", windowsHide: true });
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (code) throw new Error(`RiiStudio failed: ${(out + "\n" + err).trim().slice(-900)}`);
}

const align = (n: number) => (n + 63) & ~63;
function unpackBuffers(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.slice(0, 4)) !== "RBUF" || v.getUint32(4) !== 100) throw new Error("Invalid RiiStudio buffer");
  return Array.from({ length: v.getUint32(8) }, (_, i) => {
    const start = v.getUint32(16 + i * 8), length = v.getUint32(20 + i * 8);
    if (start + length > bytes.length) throw new Error("Invalid RiiStudio buffer offset");
    return bytes.slice(start, start + length);
  });
}
function packBuffers(buffers: Uint8Array[]) {
  const size = align(16 + buffers.length * 8) + buffers.reduce((sum, b) => sum + align(b.length), 0);
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  out.set([82, 66, 85, 70]);
  v.setUint32(4, 100); v.setUint32(8, buffers.length); v.setUint32(12, size);
  let at = align(16 + buffers.length * 8);
  buffers.forEach((buffer, i) => {
    v.setUint32(16 + i * 8, at); v.setUint32(20 + i * 8, buffer.length);
    out.set(buffer, at); at = align(at + buffer.length);
  });
  return out;
}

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

const flags = ((1 << 0) | (1 << 22) | (1 << 23) | (1 << 24) | (3 << 25) | (3 << 27) | (3 << 30)) >>> 0;

/** Removes one CHR0 animation from a BRRES, rebuilding only the archive container (wszst). */
export async function removeCHR0(brres: Uint8Array, name: string, dir: string) {
  const wszst = wszstPath();
  if (!wszst) throw new Error("Removing an animation requires Wiimm's SZS tools (wszst).");
  brres = separateNames(brres);
  const before = parseBRRES(brres);
  if (!before.chr.has(name)) throw new Error(`Animation ${name} not found`);
  const source = join(dir, "source.brres"), extracted = join(dir, "extracted"), output = join(dir, "result.brres");
  await writeFile(source, brres);
  await run(wszst, dir, "EXTRACT", source, "--dest", extracted);
  const folder = join(extracted, "AnmChr(NW4R)");
  const files = existsSync(folder) ? await readdir(folder) : [];
  const file = files.find((f) => f.replace(/\.chr0$/i, "") === name);
  if (!file) throw new Error(`wszst did not extract ${name}`);
  await rm(join(folder, file));
  if (files.length === 1) await rm(folder, { recursive: true });
  await run(wszst, dir, "CREATE", "--brres", extracted, "--dest", output);
  const result = new Uint8Array(await readFile(output));
  const after = parseBRRES(result);
  if (after.chr.has(name) || after.chr.size !== before.chr.size - 1 || after.models.length !== before.models.length || after.textures.size !== before.textures.size
    || after.srt.size !== before.srt.size || after.pat.size !== before.pat.size || after.clr.size !== before.clr.size)
    throw new Error("Removing the animation changed other parts of the BRRES");
  return result;
}

/**
 * The conversion tools work out again, from where the bones are now, the matrices that tell where they
 * were when the vertices were bound to them. For a model moved by its bones that is another place, and
 * its vertices would be moved twice: the matrices the bones had are written back into `data`. So are the
 * ones that tell where they are, which the tools round. before: the file they were given, parsed.
 */
export function keepBindMatrices(before: any, data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (const model of parseBRRES(data).models) {
    const old = new Map<string, any>(before.models.find((entry: any) => entry.name === model.name)?.bones.map((bone: any) => [bone.name, bone]));
    for (const bone of model.bones) {
      const own = old.get(bone.name);
      if (!own || ["scale", "rot", "trans"].some((key) => own[key].some((value: number, i: number) => Math.abs(value - bone[key][i]) > Math.max(1e-3, Math.abs(value) * 1e-4)))) continue;
      own.world.forEach((value: number, i: number) => view.setFloat32(bone.offset + 0x70 + i * 4, value));
      own.inverse.forEach((value: number, i: number) => view.setFloat32(bone.offset + 0xa0 + i * 4, value));
    }
  }
  return data;
}

/**
 * A BRRES as RiiStudio's JSON (its buffers go in a .bin beside jsonPath).
 *
 * RiiStudio reads as many matrices as the faces use, but numbers them as if it had read them all: once an
 * animated model was deleted, or a piece of one, the faces of the others would follow the wrong bones or
 * none. Its list is made again from the file, with the ones in use only.
 */
export async function readWithRiiStudio(exe: string, source: string, jsonPath: string, dir: string) {
  // Unsigned normals (a flat road converted from OBJ) are refused: the same values, signed.
  const signed = signedNormalArrays(new Uint8Array(await readFile(source)));
  if (signed) await writeFile(source, signed);
  await run(exe, dir, "brres-to-json", source, jsonPath);
  const data = JSON.parse(await readFile(jsonPath, "utf8"));
  let file: any = null;
  for (const model of data.models) {
    const primitives = model.meshes.flatMap((mesh: any) => mesh.mprims);
    const used: number[] = [...new Set<number>([...model.meshes.map((mesh: any) => mesh.current_matrix), ...primitives.flatMap((primitive: any) => primitive.matrices)])].filter((id) => id >= 0).sort((a, b) => a - b);
    if (!used.length || used.at(-1)! < model.matrices.length) continue;
    file ||= parseBRRES(new Uint8Array(await readFile(source)));
    const own = file.models.find((entry: any) => entry.name === model.name);
    const bone = (id: number) => {
      const index = own?.boneMatrix.get(id) ?? own?.envBone.get(id);
      if (index === undefined) throw new Error(`The bones of model ${model.name} could not be read`);
      return index;
    };
    model.matrices = used.map((id) => ({ weights: own?.weights.has(id)
      ? own.weights.get(id).map((entry: any) => ({ bone_id: bone(entry.id), weight: entry.w })) : [{ bone_id: bone(id), weight: 1 }] }));
    const place = new Map(used.map((id, index) => [id, index])), next = (id: number) => place.get(id) ?? id;
    for (const mesh of model.meshes) mesh.current_matrix = next(mesh.current_matrix);
    for (const primitive of primitives) primitive.matrices = primitive.matrices.map(next);
  }
  return data;
}

/** Adds sampled Blender bone transforms as CHR0 animations (one per entry) inside a course BRRES. */
export async function attachCHR0(brres: Uint8Array, animations: ImportedAnimation | ImportedAnimation[], dir: string) {
  const exe = rszstPath();
  if (!exe) throw new Error("Animated model import requires RiiStudio rszst.exe in Documents\\RiiStudio, or MKWII_RSZST.");
  const list = Array.isArray(animations) ? animations : [animations];
  const before = parseBRRES(brres), model = before.models.find((m: any) => m.name === "course") || before.models[0];
  if (!model || !list.length || list.some((animation) => !Number.isInteger(animation.frames) || animation.frames < 1 || animation.frames > 65534)) throw new Error("Invalid imported animation");
  const source = join(dir, "animated-source.brres"), jsonPath = join(dir, "animated.json"), output = join(dir, "animated-result.brres");
  await writeFile(source, brres);
  let convertible = source;
  let existingCHRDirectory: string | null = null;
  const wszst = before.chr.size ? wszstPath() : null;
  if (before.chr.size) {
    if (!wszst) throw new Error("Adding an animation to a course with existing CHR0 requires Wiimm's wszst tool.");
    const extracted = join(dir, "original-brres"), stripped = join(dir, "without-original-chr");
    await run(wszst, dir, "EXTRACT", source, "--dest", extracted);
    existingCHRDirectory = join(extracted, "AnmChr(NW4R)");
    await mkdir(stripped);
    for (const name of await readdir(extracted)) {
      if (name !== "AnmChr(NW4R)") await cp(join(extracted, name), join(stripped, name), { recursive: true });
    }
    convertible = join(dir, "without-original-chr.brres");
    await run(wszst, dir, "CREATE", "--brres", stripped, "--dest", convertible);
  }
  const data = await readWithRiiStudio(exe, convertible, jsonPath, dir);
  const bufferPath = join(dir, "animated.bin"), buffers = unpackBuffers(new Uint8Array(await readFile(bufferPath)));
  const added: { name: string; frames: number; nodes: any[] }[] = [];
  for (const animation of list) {
    const tracks: any[] = [], nodes: any[] = [];
    // Positions are kept to a small part of the skeleton's own size, whatever unit it is in.
    let reach = 0;
    for (const { frames } of Object.values(animation.bones)) for (const values of frames) for (let i = 6; i < 9; i++) reach = Math.max(reach, Math.abs(values[i]));
    const tolerances = [.0005, .05, Math.max(1e-6, reach * 1e-4)];
    for (const [sourceName, boneData] of Object.entries(animation.bones)) {
      const normalized = sourceName.replace(/\.(\d+)/g, "_$1");
      const candidates = model.bones.filter((b: any) => b.name === normalized);
      if (candidates.length !== 1) throw new Error(`Imported animation bone ${sourceName} cannot be matched to one model bone`);
      const bone = candidates[0];
      if (boneData.frames.length !== animation.frames + 1) throw new Error(`Invalid frame count for bone ${sourceName}`);
      boneData.frames.forEach((values, frame) => { if (values.length !== 9 || !values.every(Number.isFinite)) throw new Error(`Invalid transform for ${sourceName}, frame ${frame}`); });
      const frames = continuousAngles(boneData.frames);
      const indices = Array.from({ length: 9 }, (_, axis) => {
        const keys = reduceKeys(frames.map((values) => values[axis]), tolerances[Math.floor(axis / 3)]);
        const bytes = new Uint8Array(keys.length * 24), view = new DataView(bytes.buffer);
        keys.forEach((key, i) => key.forEach((value, part) => view.setFloat64(i * 24 + part * 8, value, true)));
        const framesDataBufferId = buffers.push(bytes) - 1;
        tracks.push({ quant: "Track96", scale: 1, offset: 0, framesDataBufferId, numKeyFrames: keys.length });
        return tracks.length - 1;
      });
      nodes.push({ name: bone.name, flags, tracks: indices });
    }
    if (!nodes.length) throw new Error("Animated model has no bones");
    // "Rig|Walk" is the animation "Walk" of that rig.
    const baseName = (animation.name.split("|").pop() || "").replace(/[^a-zA-Z0-9_-]/g, "_") || "Imported";
    let chrName = `${baseName.slice(0, 24)}_CHR`;
    for (let i = 1; before.chr.has(chrName) || data.chrs.some((c: any) => c.name === chrName); i++) chrName = `${baseName.slice(0, 20)}_${i}_CHR`;
    data.chrs.push({ name: chrName, sourcePath: "", frameDuration: animation.frames, wrapMode: 1, scaleRule: 0, nodes, tracks });
    added.push({ name: chrName, frames: animation.frames, nodes });
  }
  await writeFile(jsonPath, JSON.stringify(data));
  await writeFile(bufferPath, packBuffers(buffers));
  await run(exe, dir, "json-to-brres", jsonPath, output);
  let resultPath = output;
  if (existingCHRDirectory && wszst) {
    const extracted = join(dir, "with-new-chr");
    await run(wszst, dir, "EXTRACT", output, "--dest", extracted);
    await cp(existingCHRDirectory, join(extracted, "AnmChr(NW4R)"), { recursive: true });
    resultPath = join(dir, "animated-preserved.brres");
    await run(wszst, dir, "CREATE", "--brres", extracted, "--dest", resultPath);
  }
  const result = keepBindMatrices(before, new Uint8Array(await readFile(resultPath)));
  const after = parseBRRES(result), next = after.models.find((m: any) => m.name === model.name);
  if (!next || next.objects.length !== model.objects.length || after.textures.size !== before.textures.size || [...before.chr.keys()].some((name) => !after.chr.has(name)))
    throw new Error("The saved BRRES did not preserve the model and CHR0 animations");
  for (const { name, frames, nodes } of added) {
    const chr = after.chr.get(name);
    if (!chr || chr.frames !== frames) throw new Error(`The saved BRRES lost the CHR0 animation ${name}`);
    for (const node of nodes) {
      const parsed = chr.bones.get(node.name);
      if (!parsed || !Number.isFinite(evalTrack(parsed.trans[0], 0))) throw new Error(`Saved CHR0 bone ${node.name} is invalid (${[...chr.bones.keys()].join(", ")})`);
    }
  }
  return result;
}
