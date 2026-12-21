import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { wszstPath } from "./chr0-import.ts";
import type { ImportedShape, ShapeController } from "./weighted-model.ts";
// @ts-ignore Shared JavaScript BRRES reader.
import { parseBRRES } from "../web/js/formats/brres.js";
// @ts-ignore Shared JavaScript animation writer.
import { writeSHP0 } from "../web/js/formats/anim-write.js";

const safeName = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 28) || "Imported";
const weight = (value: number) => Math.max(0, Math.min(1, value));

async function run(exe: string, cwd: string, ...args: string[]) {
  const child = Bun.spawn([exe, ...args], { cwd, env: process.env, stdout: "pipe", stderr: "pipe", windowsHide: true });
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if (code) throw new Error(`SHP0 import failed: ${(stdout + "\n" + stderr).trim().slice(-900)}`);
}

export async function attachSHP0(brres: Uint8Array, animation: ImportedShape, controllers: ShapeController[], dir: string) {
  if (!controllers.length) return brres;
  const wszst = wszstPath();
  if (!wszst) throw new Error("Shape key import requires Wiimm's wszst tool");
  const source = join(dir, "shapes-source.brres"), extracted = join(dir, "shapes-extracted"), output = join(dir, "shapes-result.brres");
  await writeFile(source, brres);
  await run(wszst, dir, "EXTRACT", source, "--dest", extracted);
  const folder = join(extracted, "AnmShp(NW4R)");
  await mkdir(folder, { recursive: true });
  const existing = new Set(await readdir(folder));
  // All of them in one animation: the game shows the last one of several (see anim-merge.js). The shape they
  // start from is one of those the game adds up, with the weight the others leave.
  const entries = new Map([...Map.groupBy(controllers, (controller) => controller.base)].map(([base, targets]) => {
    if (targets.some((target) => target.values.length !== animation.frames + 1)) throw new Error("Invalid SHP0 frame count");
    const rest = Array.from({ length: animation.frames + 1 }, (_, frame) => 1 - targets.reduce((sum, target) => sum + weight(target.values[frame]), 0));
    return [base, { flags: 3, targets: [{ name: base, track: { linear: rest } }, ...targets.map((target) => ({ name: target.target, track: { linear: target.values.map(weight) } }))] }];
  }));
  let name = `${safeName(animation.name)}_SHP`;
  for (let suffix = 1; existing.has(name); suffix++) name = `${safeName(animation.name)}_${suffix}_SHP`;
  existing.add(name);
  await writeFile(join(folder, name), writeSHP0({ name, frames: animation.frames, loop: true, entries }));
  await run(wszst, dir, "CREATE", "--brres", extracted, "--dest", output);
  const result = new Uint8Array(await readFile(output));
  const before = parseBRRES(brres), after = parseBRRES(result);
  if (before.models.length !== after.models.length || before.models[0].objects.length !== after.models[0].objects.length
    || before.textures.size !== after.textures.size || before.chr.size !== after.chr.size || before.srt.size !== after.srt.size)
    throw new Error("SHP0 import changed other resources");
  const verify = join(dir, "shapes-verify");
  await run(wszst, dir, "EXTRACT", output, "--dest", verify);
  const files = new Set(await readdir(join(verify, "AnmShp(NW4R)")));
  for (const name of existing) if (!files.has(name)) throw new Error(`SHP0 animation ${name} was not retained`);
  return result;
}
