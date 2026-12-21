// Every model format the editor takes, with and without animation, imported into a game track and converted
// to a standalone BRRES: the size and the posed shape in the middle of each animation must come out the same
// whatever the file was. Blender makes the models. Needs the game files, Blender and the included tools.
// MKWII_GAME_DIR=<game>/files bun run tests/model-formats.smoke.ts [formats and kinds, e.g. glb fbx rig]
import * as THREE from "three";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convert3DToBRRES, import3DModel, listModelAnimations, previewModel } from "../src/model-operations.ts";
import { parseBRRES } from "../web/js/formats/brres.js";
import { findFile, parseU8 } from "../web/js/formats/u8.js";
import { yaz0Decompress } from "../web/js/formats/yaz0.js";
import { applyCHRFrame, bindCHR, BrresModelBuilder } from "../web/js/editor/brresmodel.js";

const game = process.env.MKWII_GAME_DIR, track = game && join(game, "Race", "Course", "castle_course.szs");
if (!track || !existsSync(track)) { console.log("MKWII_GAME_DIR not set (or no castle_course.szs): skipped"); process.exit(0); }
const blender = process.env.MKWII_BLENDER || "C:\\Program Files\\Blender Foundation\\Blender 4.4\\blender.exe";
const course = findFile(parseU8(yaz0Decompress(new Uint8Array(readFileSync(track)))), "course_model.brres")!.data;
const before = parseBRRES(course), old = new Set(before.models.find((m: any) => m.name === "course").objects.map((o: any) => o.name));

type Box = number[]; // min x y z, max x y z, in fractions of the model's height
const STILL: Box = [-.2, 0, -.4, .2, 1, .4];
const RIG: Box = [-.2222, 0, -.1111, .2222, 1, .1111];
const NESTED: Box = [-.1111, 0, -.2222, .1111, 1, .2222];
const SHAPE: Box = [-.5, 0, -.5, .5, 1, .5];
// The rest shape, and the shape in the middle of each animation.
const expected: Record<string, { rest: Box; middle: Box[] }> = {
  still: { rest: STILL, middle: [] },
  loose: { rest: STILL, middle: [] },
  heavystill: { rest: STILL, middle: [] },
  rig: { rest: RIG, middle: [[-.2222, 0, -.1111, .2222, .5556, .5556], [-.2222, 0, -.4321, .2222, .8766, .1111]] },
  // With that many points the bent corner of the post is round, and stands out a little more.
  heavy: { rest: RIG, middle: [[-.2222, 0, -.1111, .2222, .5556, .5556], [-.2222, 0, -.4321, .2222, .8766, .1235]] },
  nested: { rest: NESTED, middle: [[-.1111, 0, -.2222, .5556, .5556, .2222], [-.4321, 0, -.2222, .1111, .8766, .2222]] },
  moving: { rest: STILL, middle: [[.8, 0, -.4, 1.2, 1, .4]] },
  empty: { rest: STILL, middle: [[-.4, 0, -.2, .4, 1, .2]] },
  shapes: { rest: SHAPE, middle: [] },
};
const all = ["glb", "gltf", "fbx", "dae", "blend", "obj", "stl", "ply"], chosen = process.argv.slice(2);
const formats = all.filter((format) => chosen.includes(format) || !chosen.some((word) => all.includes(word)));
const kinds = Object.keys(expected).filter((kind) => chosen.includes(kind) || !chosen.some((word) => word in expected));

function bounds(group: THREE.Object3D, skip: Set<unknown>): Box {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3(), v = new THREE.Vector3();
  group.traverse((o: any) => {
    if (!o.isMesh || skip.has(o.name)) return;
    o.skeleton?.update();
    for (let i = 0; i < o.geometry.attributes.position.count; i++) box.expandByPoint(o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld));
  });
  return [...box.min.toArray(), ...box.max.toArray()];
}
// The shape of the first pose is brought to height 1 with its foot on zero, and the others with it.
function measure(data: Uint8Array, imported: boolean) {
  const brres = parseBRRES(data), model = imported ? brres.models.find((m: any) => m.name === "course") : brres.models[0];
  const skip = imported ? old : new Set<unknown>();
  const group = new BrresModelBuilder(brres, { tev: false }).build(model, { skinned: true, lit: null } as any);
  const rest = bounds(group, skip), height = rest[4] - rest[1], foot = rest[1];
  const scaled = (box: Box) => box.map((value, i) => (i % 3 === 1 ? value - foot : value) / height);
  const middle = [...brres.chr.values()].filter((chr: any) => !imported || !before.chr.has(chr.name)).map((chr: any) => {
    const binding = bindCHR(chr, group);
    if (!binding) throw new Error(`${chr.name} moves no bone`);
    applyCHRFrame(binding, chr.frames / 2);
    return scaled(bounds(group, skip));
  });
  return { height, rest: scaled(rest), middle, shapes: Buffer.from(data).includes("SHP0") && !(imported && Buffer.from(course).includes("SHP0")) ? 1 : 0, textures: brres.textures.size - (imported ? before.textures.size : 0) };
}
// ABMatt stores the points of very small meshes in bytes: one step is under 1% of the model.
const same = (a: Box, b: Box) => a.every((value, i) => Math.abs(value - b[i]) < .012);

const dir = mkdtempSync(join(tmpdir(), "mkwii-model-formats-"));
let failed = 0, passed = 0;
const check = (ok: boolean, what: string) => { if (ok) passed++; else failed++; console.log(ok ? "ok:" : "FAILED:", what); };
try {
  const made = Bun.spawnSync([blender, "-b", "--factory-startup", "--python", join(import.meta.dir, "model-samples.py"), "--", dir], { stdout: "pipe", stderr: "pipe", windowsHide: true });
  if (!existsSync(join(dir, "shapes.blend"))) throw new Error(made.stdout.toString().slice(-1500));
  for (const [kind, want] of Object.entries(expected)) for (const format of kinds.includes(kind) ? formats : []) {
    const file = join(dir, `${kind}.${format}`);
    if (!existsSync(file)) continue;
    // Collada keeps neither shape keys nor the parent bone of an object, and one animation of a rig.
    if (format === "dae" && kind === "nested") continue;
    const middle = format === "dae" ? want.middle.slice(0, 1) : want.middle;
    const animations = await listModelAnimations(file), names = animations.map((a) => a.name);
    const count = kind === "shapes" ? (format === "dae" ? 0 : 1) : middle.length;
    check(names.length === count, `${kind}.${format}: ${count} animation(s) listed (${names.join(", ")})`);
    const run = async (what: string, poses: Box[], shapes: number, make: (warnings: string[]) => Promise<Uint8Array>, imported: boolean) => {
      try {
        const got = measure(await make([]), imported);
        const right = Math.abs(got.height - 500) < 3 && same(got.rest, want.rest) && got.middle.length === poses.length && poses.every((box, i) => got.middle.some((other) => same(other, box)) && same(got.middle[i], box));
        check(right && got.shapes === shapes && (["stl", "ply"].includes(format) || got.textures > 0), `${kind}.${format}: ${what}${right ? "" : " " + JSON.stringify(got)}`);
      } catch (error: any) { check(false, `${kind}.${format}: ${what}: ${error.message.slice(-400)}`); }
    };
    const into = (animation: string) => (warnings: string[]) => import3DModel(course, file, [0, 0, 0], animation, warnings);
    const alone = (animation: string) => (warnings: string[]) => convert3DToBRRES(file, animation, "converted", warnings);
    await run("imported into a track without animation", [], 0, into("-"), true);
    await run("converted without animation", [], 0, alone("-"), false);
    for (const [i, name] of names.entries()) await run(`imported with ${name}`, middle.slice(i, i + 1), kind === "shapes" ? 1 : 0, into(name), true);
    if (!names.length) continue;
    await run(`converted with ${names[0]}`, middle.slice(0, 1), 0, alone(names[0]), false);
    await run("converted with every animation", middle, 0, alone("*"), false);
    const glb = await previewModel(file), length = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
    const clips = (JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))).animations || []).map((clip: any) => clip.name);
    check(names.every((name) => clips.includes(name)), `${kind}.${format}: the preview has ${clips.join(", ")}`);
  }
  console.log(`model formats smoke: ${passed} passed, ${failed} failed`);
} finally { rmSync(dir, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
