// Which side of the collision is solid: walls facing away from the road are found, shown and fixed,
// Generate collision makes both sides where the model shows both, and flat panels stop karts from both.
// Usage: MKWII_GAME_DIR=<extracted game>/files bun run tests/solid-sides.smoke.ts
import puppeteer from "puppeteer-core";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findFile, parseU8 } from "../web/js/formats/u8.js";
import { yaz0Decompress } from "../web/js/formats/yaz0.js";
import { parseKCL } from "../web/js/formats/kcl.js";
import { reversedTwins } from "../web/js/editor/collision.js";

const game = process.env.MKWII_GAME_DIR;
if (!game) throw new Error("Set MKWII_GAME_DIR to the extracted game's files folder");
const shots = process.env.MKWII_SIDES_SCREENSHOTS || "";
const temp = mkdtempSync(join(tmpdir(), "mkwii-solid-sides-")), settings = mkdtempSync(join(tmpdir(), "mkwii-solid-sides-settings-"));
const trackDir = join(temp, "Race", "Course");
mkdirSync(trackDir, { recursive: true });
const track = join(trackDir, "beginner_course.szs");
copyFileSync(join(game, "Race", "Course", "beginner_course.szs"), track);
await Bun.write(join(settings, "settings.json"), JSON.stringify({ tourDone: true, discordActivity: false }));
const worker = new Worker(new URL("../src/server.ts", import.meta.url).href);
const port: number = await new Promise((resolve) => { worker.onmessage = (event) => event.data?.type === "ready" && resolve(event.data.port); worker.postMessage({ type: "start", token: "sides", settingsDir: settings }); });
const browser = await puppeteer.launch({ executablePath: process.env.MKWII_TEST_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"], protocolTimeout: 240000 });
const check = (ok: unknown, what: string) => { if (!ok) throw new Error(what); };
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error: any) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && /shader|program/i.test(message.text())) errors.push(message.text()); });
  await page.setViewport({ width: 1600, height: 950 });
  await page.goto(`http://127.0.0.1:${port}/?t=sides`, { waitUntil: "networkidle0" });
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const shot = async (name: string) => { if (shots) { await wait(500); await page.screenshot({ path: join(shots, `${name}.png`) as any }); } };
  const press = (text: string) => page.evaluate((text) => {
    const button = [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === text && !b.disabled).pop();
    if (!button) throw new Error(`No button "${text}"`);
    button.click();
  }, text);
  const state = () => page.evaluate(() => {
    const app = (window as any).app;
    return { count: app.doc.kcl.count as number, selected: (app.geometrySelection?.type === "collision" ? app.geometrySelection.tris : []) as number[], away: app.wallsFacingAway().length as number, side: document.querySelector("[data-solid-side]")?.getAttribute("data-solid-side") || "" };
  });

  await page.evaluate(async (common, path) => {
    const app = (window as any).app;
    await app.loadCommonFrom(common, true);
    await app.openPath(path);
    await app.loadTrackAssets();
    app.setTab("collision");
  }, join(game, "Race", "Common.szs"), track);
  const before = await state();
  check(before.away === 0, `The original track has ${before.away} walls facing away`);

  // Walls seen from the start, turned away from the road as a badly made model would have them.
  const turned = await page.evaluate(async () => {
    const app = (window as any).app, vp = app.viewport, kcl = app.doc.kcl, v = kcl.verts;
    const start = app.doc.kmp.KTPT[0].pos;
    const near: { t: number; d: number }[] = [];
    for (let t = 0; t < kcl.count; t++) {
      if ((kcl.flags[t] & 31) !== 0x0c) continue;
      const c = [0, 1, 2].map((a) => (v[t * 9 + a] + v[t * 9 + 3 + a] + v[t * 9 + 6 + a]) / 3);
      near.push({ t, d: Math.hypot(c[0] - start[0], c[2] - start[2]) });
    }
    const tris = near.sort((a, b) => a.d - b.d).slice(0, 120).map((n) => n.t);
    app.selectCollisionTriangles(tris);
    app.flipCollisionTriangle();
    vp.selectGeometry(null);
    app.runValidate();
    return tris.length;
  });
  const wrong = await state();
  check(wrong.away > 10 && wrong.away <= before.count, `${turned} walls turned, ${wrong.away} found facing away`);
  const issue = await page.evaluate(() => { const i = (window as any).app.issues.find((x: any) => /face away from the road/.test(x.msg)); return i ? { level: i.level, fix: i.fix?.label } : null; });
  check(issue?.fix === "Make them solid from both sides", `The check says ${JSON.stringify(issue)}`);

  // Highlight, then one of them selected: the arrow, this side, both sides.
  await page.evaluate(() => { const app = (window as any).app; app.setSetting("displayMode", "collision"); app.viewport.setKCLHighlight({ mode: "facingAway" }); });
  await page.waitForSelector("[data-facing-away]");
  await press("Select them");
  await wait(400);
  check((await state()).selected.length === wrong.away, "Select them does not select the walls that were found");
  await shot("highlight");
  const one = await page.evaluate(() => {
    const app = (window as any).app, vp = app.viewport, tri = app.wallsFacingAway()[0], v = app.doc.kcl.verts.subarray(tri * 9, tri * 9 + 9);
    vp.setKCLHighlight({ mode: "none" });
    const e1 = [0, 1, 2].map((a) => v[3 + a] - v[a]), e2 = [0, 1, 2].map((a) => v[6 + a] - v[a]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(...n);
    const c = [0, 1, 2].map((a) => (v[a] + v[3 + a] + v[6 + a]) / 3);
    // Looked at from behind, the side that is not solid.
    vp.camAnim = null;
    vp.camera.position.set(c[0] - n[0] / l * 1500, c[1] - n[1] / l * 1500 + 300, c[2] - n[2] / l * 1500);
    vp.controls.target.set(...(c as [number, number, number]));
    vp.controls.update();
    app.selectCollisionTriangles([tri]);
    return tri;
  });
  await wait(400);
  check((await state()).side === "one", "A single wall is not shown as solid from one side");
  await shot("one-side");
  await press("Solid on this side");
  await wait(400);
  const facing = await page.evaluate((tri) => {
    const app = (window as any).app, v = app.doc.kcl.verts.subarray(tri * 9, tri * 9 + 9), eye = app.viewport.camera.position;
    const e1 = [0, 1, 2].map((a) => v[3 + a] - v[a]), e2 = [0, 1, 2].map((a) => v[6 + a] - v[a]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    return n[0] * (eye.x - v[0]) + n[1] * (eye.y - v[1]) + n[2] * (eye.z - v[2]) > 0;
  }, one);
  check(facing, "Solid on this side did not turn the wall to the view");
  await press("Solid on both sides");
  await wait(400);
  let now = await state();
  check(now.count === before.count + 1 && now.side === "both" && now.selected.length === 2, `Both sides: ${JSON.stringify({ ...now, was: before.count })}`);
  await shot("both-sides");
  // A click on a wall solid from both sides takes its two triangles, a Ctrl click takes both out.
  const spot = await page.evaluate(() => { const box = (window as any).app.viewport.canvas.getBoundingClientRect(); return [box.left + box.width / 2, box.top + box.height / 2]; });
  await page.evaluate(() => (window as any).app.viewport.selectGeometry(null));
  await wait(300);
  await page.mouse.click(spot[0], spot[1]);
  await wait(300);
  now = await state();
  check(now.selected.length === 2 && now.selected.includes(one), `The click selected ${JSON.stringify(now.selected)}`);
  await page.evaluate((tri) => { const app = (window as any).app; app.selectCollisionTriangles([tri === 0 ? 1 : 0], { mode: "add" }); }, one);
  check((await state()).selected.length === 3, "Adding from the list does not keep the selection");
  await page.evaluate((tris) => (window as any).app.selectCollisionTriangles(tris, { mode: "toggle" }), now.selected);
  check((await state()).selected.length === 1, "Toggling from the list does not take triangles out");
  await page.evaluate(() => { const app = (window as any).app; app.doc.undo(); app.doc.undo(); app.viewport.selectGeometry(null); });

  // The check's fix.
  await page.evaluate(() => { const app = (window as any).app; app.setTab("validate"); app.runValidate(); });
  await wait(400);
  await shot("check");
  await press("Make them solid from both sides");
  await wait(600);
  now = await state();
  check(now.away === 0 && now.count === before.count + wrong.away, `After the fix: ${JSON.stringify({ away: now.away, count: now.count })}`);

  // Generate collision from a part whose material shows both sides, and Remove finds all of it.
  const part = await page.evaluate(() => {
    const app = (window as any).app;
    app.stopTool();
    app.setTab("outline");
    app.setSetting("displayMode", "visual");
    const found: any[] = [];
    app.viewport.courseGroup.traverse((m: any) => { if (m.isMesh && m.userData.modelPart?.triangles && m.material?.side === 2) found.push(m); });
    const mesh = found.sort((a, b) => a.userData.modelPart.triangles - b.userData.modelPart.triangles)[0];
    if (!mesh) return null;
    app.viewport.selectModelPiece(mesh.userData.partIndex, 0);
    return { triangles: app.geometrySelection.vertexIndices.length / 3, count: app.doc.kcl.count };
  });
  check(part, "This track has no material seen from both sides");
  void page.evaluate(() => { void (window as any).app.generateCollisionForSelection(); });
  await page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"]')].some((dialog) => dialog.textContent?.includes("Walls solid from")));
  await shot("generate");
  await page.evaluate(() => document.querySelector<HTMLButtonElement>('[role="dialog"] button[role="switch"][aria-checked="true"]')?.click());
  await press("Generate");
  await page.waitForFunction((count) => (window as any).app.doc.kcl.count > count, {}, part!.count);
  const made = await page.evaluate(() => { const app = (window as any).app; return { kcl: { count: app.doc.kcl.count, verts: Array.from(app.doc.kcl.verts as Float32Array) }, selected: app.geometrySelection.tris as number[] }; });
  const twins = reversedTwins({ count: made.kcl.count, verts: Float32Array.from(made.kcl.verts) }), v = made.kcl.verts;
  for (const t of made.selected) {
    const o = t * 9, a = [v[o + 3] - v[o], v[o + 4] - v[o + 1], v[o + 5] - v[o + 2]], b = [v[o + 6] - v[o], v[o + 7] - v[o + 1], v[o + 8] - v[o + 2]];
    const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    if (n[1] / Math.hypot(...n) < 0.45) check(twins[t] >= 0, `Generated wall ${t} is solid from one side only`);
  }
  check(made.selected.length > part!.triangles, "No other side was generated");

  // A flat panel: seen from both sides, and its collision stops karts from both.
  await page.evaluate(() => { const app = (window as any).app; app.stopTool(); app.setTab("outline"); app.cmd("primitive"); });
  await page.waitForSelector("[data-primitive-preview]");
  await press("Flat panel");
  await page.waitForSelector("[data-primitive-both]");
  const both = await page.evaluate(() => document.querySelector("[data-primitive-both]")?.getAttribute("data-state"));
  check(both === "checked", `A new flat panel has Both sides ${both}`);
  await shot("panel");
  await page.keyboard.press("Escape");
  await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.getAttribute("aria-label") === "Close primitive editor")?.click());
  // Placed as Wall and stood upright: the model is there from both sides, and so is the collision,
  // which follows it.
  const placed = await page.evaluate(async () => {
    const app = (window as any).app, count = app.doc.kcl.count;
    const quad = [[-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000], [-1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]];
    const tris = [...quad, ...quad.map((t) => [...t.slice(0, 3), ...t.slice(6, 9), ...t.slice(3, 6)])];
    app.pickPoint = async () => [0, 5000, 0];
    await app.addPrimitive(tris, "#ff8800", 12, { editable: true, spec: { shape: "plane", width: 2000, depth: 2000, slices: 1, both: true } });
    const piece = app.geometrySelection, vp = app.viewport;
    const triangles = vp.modelSelections().reduce((n: number, p: any) => n + p.vertexIndices.length / 3, 0);
    return { added: app.doc.kcl.count - count, model: piece?.name, triangles, count };
  });
  check(placed.added === 4, `The panel added ${placed.added} collision triangles`);
  const turn = await page.evaluate(async (count) => {
    const app = (window as any).app, vp = app.viewport;
    const targets = new Map<number, any>();
    for (const p of vp.modelSelections()) targets.set(p.partIndex, { mesh: p.mesh, partIndex: p.partIndex, modelName: p.modelName, vertexIndices: new Set(p.vertexIndices), positionIndices: new Set(p.positionIndices) });
    app.doc.beginEdit();
    vp.emit("move-model-parts", { targets: [...targets.values()], mode: "rotate", restore() {}, center: [0, 5000, 0], translation: [0, 0, 0], rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], scale: [1, 1, 1] });
    await new Promise((resolve) => setTimeout(resolve, 2500));
    return Array.from(app.doc.kcl.verts.slice(count * 9) as Float32Array);
  }, placed.count);
  const upright = [0, 1, 2, 3].map((t) => { const u = [0, 1, 2].map((a) => turn[t * 9 + 3 + a] - turn[t * 9 + a]), w = [0, 1, 2].map((a) => turn[t * 9 + 6 + a] - turn[t * 9 + a]); return Math.sign(Math.round((u[0] * w[1] - u[1] * w[0]) / 1000)); });
  check(upright.filter((z) => z > 0).length === 2 && upright.filter((z) => z < 0).length === 2, `Turned upright, the panel's collision faces ${upright}`);

  await page.evaluate(() => { void (window as any).app.save(false, { check: false }); });
  await page.waitForFunction(() => !(window as any).app.doc.dirty && !(window as any).app.busy, { timeout: 60000 });
  const saved = parseKCL(findFile(parseU8(yaz0Decompress(new Uint8Array(await Bun.file(track).arrayBuffer()))), "course.kcl").data);
  const pairs = reversedTwins(saved).filter((t: number) => t >= 0).length;
  check(pairs >= wrong.away * 2, `The saved file has ${pairs} triangles with another side`);
  check(!errors.length, errors.join("\n"));
  console.log(`OK: ${wrong.away} walls facing away found and fixed, ${made.selected.length} triangles generated from ${part!.triangles}, ${pairs} with another side in the saved file`);
} finally {
  await browser.close();
  worker.terminate();
  for (const dir of [temp, settings]) try { rmSync(dir, { recursive: true, force: true }); } catch { /* still open */ }
}
process.exit(0);
